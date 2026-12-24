// Cold review of EW-NEJ-MINIMAL(-b) (2026-12-24, EW-NEJ-MINIMAL-c). The night prune deleted any nej tack row whose keys are all on
// the list, also a row from OpenStreetMap, Google or a manual add. Those rows are never mailed, but they are what kept the same
// salon out of the SCB refill: the refill matches an SCB company to an existing lead by phone or name + ort (scb.js findDuplicate)
// and then only writes the org.nr onto it. With the row gone, the same salon came back from SCB as a fresh lead by its org.nr,
// with an address on another domain (or a free mailbox), and went into the first-mail queue. Only SCB rows are pruned now:
// they come back only through SCB, and SCB holds them by org.nr (every SCB row has an AB/HB/KB number).
// Run: node tests/nej-minimal-c.test.mjs   (against another tree: EW_SRC=<dir with src/> node tests/nej-minimal-c.test.mjs)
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

function makeEnv() {
  const db = new DatabaseSync(':memory:');
  function stmt(sql, args = []) {
    return {
      bind: (...a) => stmt(sql, a),
      all: async () => ({ results: db.prepare(sql).all(...args) }),
      first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
      run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
      exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
    };
  }
  const D1 = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
  const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123', STATS_TOKEN: TOKEN, OUTREACH_MODE: 'trial', SCB_API_KEY: 'k', SCB_API_BASE: 'https://scb.test/v1',
    ASSETS: { fetch: async req => { const p = new URL(req.url).pathname; try { return /^\/mall[\w-]*$/.test(p) ? new Response(readFileSync(new URL('..' + p + '.html', import.meta.url), 'utf8')) : new Response('nf', { status: 404 }); } catch { return new Response('nf', { status: 404 }); } } } };
  return { db, env };
}
const SITE = 'https://enkelwebben.se', TOKEN = 'atlas-stats-token-0123456789';

// Fake SCB: code tables, one page of hair salons, and the fresh block check (no blocks). Fake DNS: every domain has mail.
const co = (org, namn, epost) => ({ orgNr: org, namn, jurform: '49', kommunSate: '2181', anstKl: '1', reklamSparrTyp: 1, epostSparrTyp: 1, telefonSparrTyp: 1,
  slutDat: null, aeAnt: 1, tel: null, epost, postAdress: { gatuAdress: 'Storgatan 1', postNr: '81130', postOrt: 'SANDVIKEN' },
  naringsgrenar: [{ rangordning: 1, naringsgren: '96210', andelProcent: 100 }] });
const A = co('559100-1001', 'Alfa Hår AB', 'info@alfa.se');
const B = co('559100-1002', 'Beta Frisör AB', 'info@beta.se');
const C = co('559100-1003', 'Beta Barber HB', 'kontakt@beta.se');        // another company at B's domain
const D = co('559100-1004', 'Delta Salong AB', 'deltasalong@gmail.com');  // free mailbox
const E = co('559100-1005', 'Epsilon Klipp AB', 'info@epsilon.se');
const F = co('559100-1006', 'Fi Frisyr AB', 'info@fi-frisyr.se');         // opted out before it was ever imported
let PAGE = [A, B, C, D, E];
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

// The Worker makes its schema once per process (schemaReady), so later databases get the first one's tables and rows.
let first = null;
async function start() {
  const { db, env } = makeEnv();
  if (!first) { await worker.fetch(new Request(SITE + '/admin'), env, {}); first = db; }   // schema
  else {
    const objs = first.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type = 'index'").all();
    for (const o of objs) db.exec(o.sql);
    for (const o of objs.filter(x => x.type === 'table')) {
      const rows = first.prepare(`SELECT * FROM "${o.name}"`).all();
      for (const r of rows) { const k = Object.keys(r); db.prepare(`INSERT INTO "${o.name}" (${k.map(x => `"${x}"`).join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map(x => r[x])); }
    }
    db.exec('DELETE FROM leads; DELETE FROM demos; DELETE FROM mail_log; DELETE FROM login_fail;' + (objs.some(o => o.name === 'suppress') ? ' DELETE FROM suppress;' : ''));
  }
  const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }) }), env, {});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const admin = async (path, body) => {
    const r = await worker.fetch(new Request(SITE + '/api/admin/' + path, body === undefined ? { headers: { cookie } }
      : { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-ew': '1' }, body: JSON.stringify(body) }), env, {});
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const picks = async n => (await (await worker.fetch(new Request(SITE + '/api/stats/handsend?n=' + n, { headers: { authorization: 'Bearer ' + TOKEN } }), env, {})).json());
  const refill = () => admin('scb/page', { sni: '96210', kommun: '2181' });
  const leads = () => db.prepare('SELECT id, org_nr, email FROM leads ORDER BY id').all();
  const idOf = org => db.prepare('SELECT id FROM leads WHERE org_nr = ?').get(org.replace(/\D/g, ''))?.id;
  const mailable = () => db.prepare("UPDATE leads SET web_status = 'none', web_checked_at = datetime('now') WHERE source = 'scb'").run();
  return { db, env, admin, picks, refill, leads, idOf, mailable };
}

const supRows = db => db.prepare('SELECT kind, key, reason FROM suppress ORDER BY kind, key').all().map(r => ({ ...r }));
const night = t => worker.scheduled({}, t.env, {});
const age = (t, ids) => t.db.prepare(`UPDATE leads SET created_at = datetime('now', '-2 days'), updated_at = datetime('now', '-2 days') WHERE id IN (${ids.join(',')})`).run();

test('a non-SCB nej tack row stays: it is what keeps the same salon (same phone) out of the SCB refill', async () => {
  const t = await start();
  t.db.exec("INSERT OR IGNORE INTO meta (k, v) VALUES ('call_list_emptied', '2026-12-19')");   // as live: the one-time call-list cleanup has run
  // A salon added by hand (or from OSM) with its own site's address and a phone; no org.nr. Nej tack keeps gammahar.se.
  t.db.prepare("INSERT INTO leads (source, source_id, name, norm_name, phone, phone_display, email, city, area) VALUES ('osm', 'n1', 'Gamma Hår', 'gamma har', '+46261111111', '026-111 11 11', 'info@gammahar.se', 'Sandviken', 'Sandviken')").run();
  const idG = t.db.prepare("SELECT id FROM leads WHERE source_id = 'n1'").get().id;
  await t.admin(`leads/${idG}`, { outcome: 'no_contact', do_not_call: true });
  assert.ok(supRows(t.db).some(r => r.key === 'gammahar.se'), 'nej tack kept the domain');
  age(t, [idG]);
  await night(t);
  assert.ok(t.db.prepare('SELECT 1 FROM leads WHERE id = ?').get(idG), 'the non-SCB nej tack row is not deleted');

  // SCB has the same salon: its AB number, the same phone, a free mailbox. It must be matched to the nej row, not added.
  PAGE = [{ ...co('559100-1009', 'Gamma Hår AB', 'gammahar@gmail.com'), tel: '026-111 11 11' }];
  const r = (await t.refill()).body;
  assert.equal(r.added, 0, 'the same salon is not added again from SCB: ' + JSON.stringify(r));
  assert.equal(t.db.prepare("SELECT count(*) n FROM leads WHERE source = 'scb'").get().n, 0);
  t.mailable();
  const p = await t.picks(5);
  assert.ok(!(p.picks || []).some(x => /gamma/i.test(x.name || '')), 'never picked for a first mail');
});

test('an SCB nej tack row is still deleted once its keys are held, and SCB holds it by org.nr', async () => {
  const t = await start();
  PAGE = [B];
  await t.refill();
  const idB = t.idOf(B.orgNr);
  await t.admin(`leads/${idB}`, { outcome: 'no_contact', do_not_call: true });
  age(t, [idB]);
  await night(t);
  assert.ok(!t.db.prepare('SELECT 1 FROM leads WHERE id = ?').get(idB), 'SCB row deleted');
  PAGE = [{ ...B, epost: 'betafrisor@gmail.com' }];
  const r = (await t.refill()).body;
  assert.equal(r.added, 0); assert.equal(r.dropped.suppressed, 1, 'held by org.nr whatever address SCB gives');
});
