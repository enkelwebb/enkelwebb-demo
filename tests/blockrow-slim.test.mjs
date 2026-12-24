// EW-BLOCKROW-SLIM (2026-12-24). A salon from OpenStreetMap, Google or a manual add that said no on the phone stays as a block
// row: it is what keeps the same salon out of the SCB refill (scb.js findDuplicate matches by phone or name + ort, EW-NEJ-MINIMAL-c,
// EW-CALLLIST-NEJ). After 6 months RETENTION_SQL keeps only what that block needs; /integritet says name, phone number and ort.
// Before this change the 6-month UPDATE left web_host, place_id, why, unsure, chain_reason, brand, has_bokadirekt and the
// mail-server note on the row, and KEEP_AS_BLOCK left out outcome 'no_contact' ("vill inte bli kontaktad"), so such a row
// without do_not_call was deleted whole and the salon came back from SCB.
// Run: node --test tests/blockrow-slim.test.mjs   (against another tree: EW_SRC=<dir with src/> node --test tests/blockrow-slim.test.mjs)
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const SRC = process.env.EW_SRC ? pathToFileURL(process.env.EW_SRC.replace(/[\\/]?$/, '/')).href : new URL('../', import.meta.url).href;
const worker = (await import(SRC + 'src/worker.js')).default;
console.error = () => {};
const SITE = 'https://enkelwebben.se', TOKEN = 'atlas-stats-token-0123456789';

function makeEnv() {
  const db = new DatabaseSync(':memory:');
  function stmt(sql, args = []) {
    return {
      bind: (...a) => stmt(sql, a),
      all: async () => ({ results: db.prepare(sql).all(...args) }),
      raw: async () => db.prepare(sql).all(...args).map(r => Object.values(r)),
      first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
      run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
      exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
    };
  }
  const D1 = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
  const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123', STATS_TOKEN: TOKEN, OUTREACH_MODE: 'trial', SCB_API_KEY: 'k', SCB_API_BASE: 'https://scb.test/v1',
    ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };
  return { db, env };
}

const co = (org, namn, epost, tel = null) => ({ orgNr: org, namn, jurform: '49', kommunSate: '2181', anstKl: '1', reklamSparrTyp: 1, epostSparrTyp: 1, telefonSparrTyp: 1,
  slutDat: null, aeAnt: 1, tel, epost, postAdress: { gatuAdress: 'Storgatan 1', postNr: '81130', postOrt: 'SANDVIKEN' },
  naringsgrenar: [{ rangordning: 1, naringsgren: '96210', andelProcent: 100 }] });
let PAGE = [];
globalThis.fetch = async url => {
  const u = new URL(url);
  if (u.host === 'cloudflare-dns.com') { const name = u.searchParams.get('name'); return Response.json({ Status: 0, Answer: [{ name, type: 15, data: '10 mx.' + name + '.' }] }); }
  if (u.host !== 'scb.test') throw new Error('unexpected fetch ' + url);
  if (u.pathname.endsWith('/jurformkoder')) return Response.json([{ kod: '10', klartext: 'Fysiska personer' }, { kod: '31', klartext: 'Handelsbolag, kommanditbolag' }, { kod: '49', klartext: 'Övriga aktiebolag' }]);
  if (u.pathname.endsWith('/anstklkoder')) return Response.json([{ kod: 0, klartext: '0 anställda' }, { kod: 1, klartext: '1-4 anställda' }]);
  if (/naringsgren\/\d+\/full/.test(u.pathname)) return Response.json({ jes: PAGE, pagination: { hasMore: false, nextCursorId: null } });
  if (u.pathname.includes('/juridiskaenheter/')) return Response.json({ reklamSparrTyp: 1, epostSparrTyp: 1 });
  return Response.json([{ reklamSparrTyp: 1, epostSparrTyp: 1 }]);
};

// The Worker makes its schema once per process (schemaReady): later databases copy the first one's tables.
let first = null;
async function start() {
  const { db, env } = makeEnv();
  if (!first) { await worker.fetch(new Request(SITE + '/admin'), env, {}); first = db; }
  else {
    const objs = first.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type = 'index'").all();
    for (const o of objs) db.exec(o.sql);
    for (const o of objs.filter(x => x.type === 'table' && x.name === 'meta')) {
      for (const r of first.prepare(`SELECT * FROM "${o.name}"`).all()) db.prepare('INSERT INTO meta (k, v) VALUES (?, ?)').run(r.k, r.v);
    }
  }
  db.exec("INSERT OR IGNORE INTO meta (k, v) VALUES ('call_list_emptied', '2026-12-19')");   // as live: the one-time call-list clean-up has run
  const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }) }), env, {});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const admin = async (path, body) => {
    const r = await worker.fetch(new Request(SITE + '/api/admin/' + path, body === undefined ? { headers: { cookie } }
      : { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-ew': '1' }, body: JSON.stringify(body) }), env, {});
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const picks = async n => (await (await worker.fetch(new Request(SITE + '/api/stats/handsend?n=' + n, { headers: { authorization: 'Bearer ' + TOKEN } }), env, {})).json());
  const refill = () => admin('scb/page', { sni: '96210', kommun: '2181' });
  return { db, env, admin, picks, refill };
}
const night = t => worker.scheduled({}, t.env, {});
const ageMonths = (t, id, m) => t.db.prepare(`UPDATE leads SET created_at = datetime('now', '-${m} months'), updated_at = datetime('now', '-${m} months'),
  last_call = datetime('now', '-${m} months') WHERE id = ?`).run(id);

// Everything a lead row can say about a salon, filled in (as an OSM import, a web check and a Google check leave it).
function addFull(t, extra = {}) {
  const row = { source: 'osm', source_id: 'node/77', name: 'Gamma Hår AB', norm_name: 'gamma har ab', phone: '+46261111111', phone_display: '026-111 11 11',
    has_phone: 1, email: 'info@gammahar.se', website: 'https://gammahar.se', facebook: 'https://facebook.com/gammahar', instagram: 'https://instagram.com/gammahar',
    street: 'Storgatan 9', postcode: '81130', city: 'Sandviken', area: 'Sandviken', lat: 60.62, lon: 16.77, kind: 'salon', brand: 'Gamma', chain: 0,
    chain_reason: 'Hemsidan tillhör en kedja (gammahar.se)', unsure: 'Namnet tyder på annan verksamhet än frisör', web_status: 'ok',
    web_url: 'https://gammahar.se/', web_host: 'gammahar.se', web_info: '{"v":3}', web_checked_at: '2026-01-01 00:00:00', has_bokadirekt: 1,
    bokadirekt_url: 'https://www.bokadirekt.se/places/gamma-1', score: 40, why: 'har hemsida (gammahar.se), har Bokadirekt', notes: 'Ägaren heter Kim',
    place_id: 'ChIJgammaGammaGamma123', google_checked_at: '2026-01-01 00:00:00', mail_host: 'google', mail_host_at: '2026-01-01 00:00:00',
    attempts: 2, reviewed: 1, answered: 1, ...extra };
  const k = Object.keys(row);
  return Number(t.db.prepare(`INSERT INTO leads (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map(x => row[x])).lastInsertRowid);
}
const DROPPED = ['email', 'website', 'facebook', 'instagram', 'street', 'postcode', 'lat', 'lon', 'web_url', 'web_host', 'web_info', 'bokadirekt_url',
  'has_bokadirekt', 'notes', 'place_id', 'mail_host', 'mail_host_at', 'why', 'unsure', 'chain_reason', 'brand'];
const KEPT = { source: 'osm', source_id: 'node/77', name: 'Gamma Hår AB', norm_name: 'gamma har ab', phone: '+46261111111', phone_display: '026-111 11 11',
  city: 'Sandviken', area: 'Sandviken', do_not_call: 1, outcome: 'no_contact', web_checked_at: '2026-01-01 00:00:00', google_checked_at: '2026-01-01 00:00:00' };

test('6 months after a phone nej, the block row keeps only what blocking needs and nothing else about the salon', async () => {
  const t = await start();
  const id = addFull(t);
  assert.equal((await t.admin(`leads/${id}`, { outcome: 'no_contact', do_not_call: true })).status, 200);
  ageMonths(t, id, 7);
  await night(t);
  const r = t.db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  assert.ok(r, 'the phone-nej row is kept as a block row');
  for (const c of DROPPED) assert.equal(r[c], null, `${c} is gone after 6 months`);
  for (const [c, v] of Object.entries(KEPT)) assert.equal(r[c], v, `${c} stays: blocking, the admin or the next checks read it`);
  const before = { ...r };
  await night(t);
  assert.deepEqual({ ...t.db.prepare('SELECT * FROM leads WHERE id = ?').get(id) }, before, 'a second night changes nothing (no updated_at bump, so it never stops being stale)');

  // The admin still reads the slimmed row: the list, the drawer and the CSV export answer 200.
  assert.equal((await t.admin('leads')).status, 200, 'lead list');
  const one = await t.admin(`leads/${id}`);
  assert.equal(one.status, 200, 'one lead');
  assert.equal(one.body.lead && one.body.lead.name, 'Gamma Hår AB', 'the drawer shows the name');
  const csv = await t.admin('export.csv');
  assert.equal(csv.status, 200, 'CSV export');
});

test('the slimmed block row still keeps the same salon out of the SCB refill, by phone and by name + ort', async () => {
  const t = await start();
  const id = addFull(t);
  await t.admin(`leads/${id}`, { outcome: 'no_contact', do_not_call: true });
  ageMonths(t, id, 7);
  await night(t);
  assert.ok(t.db.prepare('SELECT 1 FROM leads WHERE id = ?').get(id), 'block row kept');
  // By phone: SCB has the salon under its AB number with the same number and a free mailbox.
  PAGE = [co('559100-2001', 'Gamma Frisering AB', 'gammahar@gmail.com', '026-111 11 11')];
  let out = (await t.refill()).body;
  assert.equal(out.added, 0, 'same phone: not added again ' + JSON.stringify(out));
  // By name + ort: no phone at SCB, same name, same ort.
  PAGE = [co('559100-2002', 'Gamma Hår AB', 'gamma.har@gmail.com')];
  out = (await t.refill()).body;
  assert.equal(out.added, 0, 'same name + ort: not added again ' + JSON.stringify(out));
  assert.equal(t.db.prepare("SELECT count(*) n FROM leads WHERE source = 'scb'").get().n, 0, 'no SCB copy of the salon');
  t.db.prepare("UPDATE leads SET web_status = 'none' WHERE source = 'scb'").run();
  const p = await t.picks(5);
  assert.ok(!(p.picks || []).some(x => /gamma/i.test(x.name || '')), 'never picked for a first mail');
});

test('"vill inte bli kontaktad" without do_not_call is a block row too (was: deleted whole after 6 months, then back from SCB)', async () => {
  const t = await start();
  const id = addFull(t, { source_id: 'node/78', outcome: 'no_contact', do_not_call: 0 });
  ageMonths(t, id, 7);
  await night(t);
  const r = t.db.prepare('SELECT name, phone, city, email, notes FROM leads WHERE id = ?').get(id);
  assert.ok(r, 'outcome no_contact keeps the row as a block');
  assert.deepEqual([r.name, r.phone, r.city, r.email, r.notes], ['Gamma Hår AB', '+46261111111', 'Sandviken', null, null]);
  PAGE = [co('559100-2003', 'Gamma Hår AB', 'gammahar@gmail.com', '026-111 11 11')];
  const out = (await t.refill()).body;
  assert.equal(out.added, 0, 'the salon does not come back from SCB ' + JSON.stringify(out));
});

test('a salon that said nothing is still deleted whole after 6 months (control)', async () => {
  const t = await start();
  const id = addFull(t, { source_id: 'node/79', attempts: 1, reviewed: 0, answered: 0 });
  ageMonths(t, id, 7);
  await night(t);
  assert.equal(t.db.prepare('SELECT count(*) n FROM leads WHERE id = ?').get(id).n, 0);
});
