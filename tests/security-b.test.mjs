// EW-SEC-b (2026-12-23): security review of the mailbox-day release (EW-SUPPRESS, booking, form https, a11y).
// SQLite as D1 with a budget of 50 D1 queries per invocation (a batch() counts as one query). That is a guard against
// queries growing per row, not D1's limit: D1 allows 1 000 queries per invocation on Workers Free
// (developers.cloudflare.com/d1/platform/limits/, page of 2026-12-23); 50 is Free's external subrequests (fetch). A stub Google on 127.0.0.1. Nothing goes to the net.
// Run: node tests/security-b.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { test, after } from 'node:test';

registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const worker = (await import('../src/worker.js')).default;
console.error = () => {};

const LIMIT = 50;
let queries = 0;
const count = () => { if (++queries > LIMIT) throw new Error('Too many API requests by single Worker invocation'); };
const db = new DatabaseSync(':memory:');
function stmt(sql, args = []) {
  return {
    bind: (...a) => stmt(sql, a),
    all: async () => { count(); return { results: db.prepare(sql).all(...args) }; },
    first: async col => { count(); const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => { count(); const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => { count(); db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };

const calls = [];
const srv = createServer((req, res) => {
  calls.push(req.url);
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ regularOpeningHours: { weekdayDescriptions: ['måndag: 09:00 – 18:00', 'tisdag: 09:00 – 18:00', 'onsdag: 09:00 – 18:00',
    'torsdag: 09:00 – 18:00', 'fredag: 09:00 – 18:00', 'lördag: Stängt', 'söndag: Stängt'] } }));
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
after(() => srv.close());

const SITE = 'https://enkelwebben.se';
const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123', GOOGLE_MAPS_KEY: 'g-test-key', GOOGLE_API_BASE: `http://127.0.0.1:${srv.address().port}`,
  ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };
const call = (req) => { queries = 0; return worker.fetch(req, env, { waitUntil() {} }); };

await call(new Request(SITE + '/admin'));   // schema
const login = await call(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }) }));
const cookie = login.headers.get('set-cookie').split(';')[0];
const admin = async (path, body) => {
  const r = await call(new Request(SITE + '/api/admin/' + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-ew': '1' }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

test('Spärrlista: a long optout.csv is kept whole within D1 limits (was one query per row)', async () => {
  db.exec('DELETE FROM suppress');
  const rows = Array.from({ length: 300 }, (_, i) => ({ domain: `firma${i}.se`, reason: 'nej tack' }));
  rows.push({ email: 'anna@gmail.com', reason: 'nej tack' }, { orgnr: '5591009999', reason: 'klagomal', note: 'svar 2026-12-23 radering' }, { domain: 'studs.se', reason: 'studs' });
  const r = await admin('suppress/add', { rows });
  assert.equal(r.status, 200, 'saved, not "Too many API requests": ' + JSON.stringify(r.body));
  assert.deepEqual({ rows: r.body.rows, keys: r.body.keys, skipped: r.body.skipped, total: r.body.total }, { rows: 303, keys: 301, skipped: 2, total: 301 });
  assert.equal(db.prepare("SELECT reason FROM suppress WHERE kind = 'org' AND key = '5591009999'").get().reason, 'erasure');
  assert.equal(db.prepare("SELECT count(*) n FROM suppress WHERE key LIKE '%gmail%' OR key = 'studs.se'").get().n, 0, 'no free mailbox, no bounce');
  // An erasure is still never weakened by a later opt-out row in the same paste.
  const again = await admin('suppress/add', { rows: [{ orgnr: '5591009999', reason: 'nej tack' }] });
  assert.equal(again.status, 200);
  assert.equal(db.prepare("SELECT reason FROM suppress WHERE kind = 'org' AND key = '5591009999'").get().reason, 'erasure');
});

test('release-day copy of old nej tack fits in D1 limits, or every DB route fails until it does', async () => {
  // A fresh module instance runs ensureSchema again; its database already has the tables but no backfill flag.
  const fresh = (await import('../src/worker.js?backfill=' + Date.now())).default;
  db.exec("DELETE FROM suppress; DELETE FROM leads; DELETE FROM meta WHERE k = 'suppress_backfill'");
  const ins = db.prepare("INSERT INTO leads (source, source_id, name, norm_name, city, org_nr, email, outcome) VALUES ('scb', ?, ?, ?, 'Gävle', ?, ?, 'no_contact')");
  db.exec('BEGIN');
  for (let i = 0; i < 1300; i++) { const org = String(5591100000 + i); ins.run(org, 'Firma ' + i, 'firma ' + i, org, `info@firma-b${i}.se`); }
  db.exec('COMMIT');
  queries = 0;
  const page = await fresh.fetch(new Request(SITE + '/demo/finns-inte'), env, { waitUntil() {} });
  assert.equal(page.status, 404, 'demo route answers (schema ready), not 500');
  assert.equal(db.prepare('SELECT count(*) n FROM suppress').get().n, 2600, '1300 org.nr + 1300 domains copied');
  assert.ok(db.prepare("SELECT v FROM meta WHERE k = 'suppress_backfill'").get(), 'runs once');
});

test('demo facts and the nightly cleanup use the same do-not-contact check as the demo page', async () => {
  db.exec("DELETE FROM suppress; DELETE FROM demos; DELETE FROM leads; DELETE FROM meta WHERE k LIKE 'google%'");
  // 1: address at a subdomain of a suppressed company domain (the SQL compares the domain exactly). 2: same, by website.
  // 3: control, not on the list.
  db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city, place_id, email) VALUES (1, 'scb', 's1', 'Sub Salong AB', 'sub salong', 'Gävle', 'ChIJtest_place_11111', 'info@salong.firma.se')`).run();
  db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city, place_id, website) VALUES (2, 'google', 'g2', 'Webb Salong', 'webb salong', 'Gävle', 'ChIJtest_place_22222', 'https://www.firma2.se/boka')`).run();
  db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city, place_id, email) VALUES (3, 'scb', 's3', 'Fri Salong AB', 'fri salong', 'Gävle', 'ChIJtest_place_33333', 'info@fri.se')`).run();
  db.prepare(`INSERT INTO demos (slug, lead_id, name, city) VALUES ('sub-salong-ab', 1, 'Sub Salong AB', 'Gävle'), ('webb-salong', 2, 'Webb Salong', 'Gävle'), ('fri-salong-ab', 3, 'Fri Salong AB', 'Gävle')`).run();
  db.prepare("INSERT INTO suppress (kind, key, reason) VALUES ('domain', 'firma.se', 'optout'), ('domain', 'firma2.se', 'optout')").run();

  for (const s of ['sub-salong-ab', 'webb-salong']) assert.equal((await call(new Request(`${SITE}/demo/${s}`))).status, 404, s + ' page already gone');
  calls.length = 0;
  for (const s of ['sub-salong-ab', 'webb-salong']) assert.equal((await call(new Request(`${SITE}/demo/${s}/fakta`))).status, 204, s + ' facts');
  assert.equal(calls.length, 0, 'no Google call (and no use of the daily cap) for a company on the list');
  assert.equal((await call(new Request(`${SITE}/demo/fri-salong-ab/fakta`))).status, 200, 'control: facts still work');
  assert.equal(calls.length, 1);

  queries = 0;
  await worker.scheduled({ cron: '17 2 * * *', scheduledTime: Date.now() }, env, { waitUntil() {} });
  assert.deepEqual(db.prepare('SELECT slug FROM demos ORDER BY slug').all().map(r => r.slug), ['fri-salong-ab'], 'nightly job deletes demos the list refuses');
});
