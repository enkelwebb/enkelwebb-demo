// The one-time call-list clean-up (STOP_CALLS_SQL) and salons that said nej tack on the phone (EW-CALLLIST-NEJ, 2026-12-24).
// Same hole as EW-NEJ-MINIMAL-c, one step earlier: the clean-up deleted every non-SCB row that had not asked for something,
// so also an OSM/Google/manual row marked "nej tack" or "ring inte". That row is the only thing that keeps the same salon
// out of the SCB refill (scb.js matches an SCB company to an existing lead by phone or name + ort, L.findDuplicate) and it
// has no org.nr, so the spärrlista holds at most its own domain. Deleted, the salon came back from SCB by its AB number with
// a free mailbox (gmail) and was picked for a first mail. Opted-out rows now stay through the clean-up (the 6-month job
// keeps only name, phone and ort of them, leads.js RETENTION_SQL); everything else on the call list still goes.
// Run: node tests/calllist-nej.test.mjs   (against another tree: EW_SRC=<dir with src/> node tests/calllist-nej.test.mjs)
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
const L = await import(SRC + 'src/leads.js');
console.error = () => {};
const SITE = 'https://enkelwebben.se', TOKEN = 'atlas-stats-token-0123456789';

function makeEnv() {
  const db = new DatabaseSync(':memory:');
  function stmt(sql, args = []) {
    return {
      sql, bind: (...a) => stmt(sql, a),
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

// Fake SCB (code tables, one page, the fresh block check: no blocks) and fake DNS (every domain has mail).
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
    for (const o of objs.filter(x => x.type === 'table')) {
      for (const r of first.prepare(`SELECT * FROM "${o.name}"`).all()) { const k = Object.keys(r); db.prepare(`INSERT INTO "${o.name}" (${k.map(x => `"${x}"`).join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map(x => r[x])); }
    }
    db.exec('DELETE FROM leads; DELETE FROM calls; DELETE FROM demos; DELETE FROM mail_log; DELETE FROM login_fail;' + (objs.some(o => o.name === 'suppress') ? ' DELETE FROM suppress;' : ''));
  }
  // The clean-up has not run yet (the first night after 19 Dec on a database where it never ran).
  db.exec("DELETE FROM meta WHERE k = 'call_list_emptied'");
  const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }) }), env, {});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const admin = async (path, body) => {
    const r = await worker.fetch(new Request(SITE + '/api/admin/' + path, body === undefined ? { headers: { cookie } }
      : { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-ew': '1' }, body: JSON.stringify(body) }), env, {});
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const picks = async n => (await (await worker.fetch(new Request(SITE + '/api/stats/handsend?n=' + n, { headers: { authorization: 'Bearer ' + TOKEN } }), env, {})).json());
  const refill = () => admin('scb/page', { sni: '96210', kommun: '2181' });
  const mailable = () => db.prepare("UPDATE leads SET web_status = 'none', web_checked_at = datetime('now') WHERE source = 'scb'").run();
  const night = () => worker.scheduled({ cron: '17 3 * * *' }, env, {});
  const osm = (sid, name, phone, email, extra = '') => db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, phone, phone_display, email, city, area${extra ? ', ' + extra.split('=')[0] : ''})
    VALUES ('osm', ?, ?, ?, ?, ?, ?, 'Sandviken', 'Sandviken'${extra ? ', ' + extra.split('=')[1] : ''}) RETURNING id`).get(sid, name, L.normName(name), L.normPhone(phone), L.fmtPhone(L.normPhone(phone)), email).id;
  const has = id => !!db.prepare('SELECT 1 FROM leads WHERE id = ?').get(id);
  return { db, env, admin, picks, refill, mailable, night, osm, has };
}

test('a phone nej tack on an OSM row survives the call-list clean-up, so SCB cannot bring the salon back', async () => {
  const t = await start();
  const idG = t.osm('n1', 'Gamma Hår', '026-111 11 11', 'info@gammahar.se');
  const plain = t.osm('n2', 'Zeta Klipp', '026-222 22 22', null);   // called, never asked for anything: goes as before
  await t.admin(`leads/${idG}`, { outcome: 'no_contact', do_not_call: true });
  await t.night();
  assert.ok(t.db.prepare("SELECT v FROM meta WHERE k = 'call_list_emptied'").get(), 'the clean-up ran this night');
  assert.ok(!t.has(plain), 'the rest of the call list is still emptied');
  assert.ok(t.has(idG), 'the nej tack row is kept: it is the block that holds the salon by phone and name + ort');

  // SCB has the same salon: its AB number, the same phone, a free mailbox the spärrlista cannot hold.
  PAGE = [co('559100-1009', 'Gamma Hår AB', 'gammahar@gmail.com', '026-111 11 11')];
  const r = (await t.refill()).body;
  assert.equal(r.added, 0, 'not added again from SCB: ' + JSON.stringify(r));
  t.mailable();
  const p = await t.picks(5);
  assert.ok(!(p.picks || []).some(x => /gamma/i.test(x.name || '')), 'never picked for a first mail: ' + JSON.stringify(p).slice(0, 300));
});

test('rows marked before the spärrlista existed (not_interested, or only "ring inte") are kept too', async () => {
  const t = await start();
  const a = t.osm('n3', 'Eta Hårdesign', '026-333 33 33', null, "outcome='not_interested'");
  const b = t.osm('n4', 'Theta Frisör', '026-444 44 44', null, 'do_not_call=1');
  await t.night();
  assert.ok(t.has(a) && t.has(b), 'both opted-out rows survive the clean-up');
  PAGE = [co('559100-1010', 'Eta Hårdesign AB', 'etahar@gmail.com', '026-333 33 33'), co('559100-1011', 'Theta Frisör AB', 'theta.frisor@hotmail.com', '026-444 44 44')];
  const r = (await t.refill()).body;
  assert.equal(r.added, 0, 'neither comes back from SCB: ' + JSON.stringify(r));
});
