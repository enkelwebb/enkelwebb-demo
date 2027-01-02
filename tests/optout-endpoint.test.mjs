// EW-OPTOUT-ENDPOINT (Oliver, card ew-outbound-block answer 2A, 2027-01-02): a "nej tack" reply reaches the site's lasting
// block list by itself. POST /api/stats/optout with the STATS_TOKEN: it can only add (same keys as the admin's Spärrlista,
// same "kontakta inte" as its Markera matchande), never remove, never an erasure, at most 50 rows.
// The real Worker router on in-memory SQLite. Run: node --test tests/optout-endpoint.test.mjs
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
const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123', STATS_TOKEN: TOKEN, OUTREACH_MODE: 'trial', ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };
await worker.fetch(new Request(SITE + '/admin'), env, {});   // schema

function reset() {
  db.exec('DELETE FROM leads; DELETE FROM suppress;');
  const add = db.prepare(`INSERT INTO leads (id, source, source_id, name, email, website, org_nr, outcome, ordered, do_not_call, notes, follow_up)
    VALUES (?, 'scb', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  add.run(1, 's1', 'Alfa Hår AB', 'info@alfa.se', null, '5591001001', null, 0, 0, null, '2027-01-10');
  add.run(2, 's2', 'Beta Frisör AB', 'beta.salong@gmail.com', null, '5591001002', 'interested', 0, 0, 'ringde', null);
  add.run(3, 's3', 'Gamma Klipp AB', 'info@gamma.se', null, '5591001003', 'ordered', 1, 0, null, null);
  add.run(4, 's4', 'Delta Salong AB', 'info@delta.se', null, '5591001004', null, 0, 0, null, null);
}
const call = (body, { token = TOKEN, method = 'POST', raw } = {}) => worker.fetch(new Request(SITE + '/api/stats/optout', {
  method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
  ...(method === 'GET' ? {} : { body: raw ?? JSON.stringify(body) }) }), env, {});
const count = () => db.prepare('SELECT count(*) n FROM suppress').get().n;
const lead = id => db.prepare('SELECT do_not_call, outcome, interested, ordered, follow_up, notes FROM leads WHERE id = ?').get(id);

test('refused without the key or with a wrong one, and nothing is written', async () => {
  reset();
  const row = { rows: [{ email: 'info@alfa.se', reason: 'nej tack' }] };
  assert.equal((await call(row, { token: null })).status, 401);
  assert.equal((await call(row, { token: 'wrong-token-wrong-token-xx' })).status, 401);
  const weak = { ...env, STATS_TOKEN: 'short' };
  const r = await worker.fetch(new Request(SITE + '/api/stats/optout', { method: 'POST', headers: { authorization: 'Bearer short' }, body: JSON.stringify(row) }), weak, {});
  assert.equal(r.status, 404);
  assert.equal(count(), 0);
  assert.equal(lead(1).do_not_call, 0);
});

test('only POST: GET, PUT and DELETE are refused and the list stays', async () => {
  reset();
  assert.equal((await call({ rows: [{ orgnr: '5591001004', reason: 'nej tack' }] })).status, 200);
  const before = count();
  for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await call({ rows: [{ orgnr: '5591001004' }] }, { method })).status, 405, method);
  assert.equal(count(), before);
});

test('anything but an add is refused whole: erasure, other fields, bad shapes, over 50 rows', async () => {
  reset();
  const bad = [
    { rows: [{ email: 'info@alfa.se', reason: 'nej tack' }, { email: 'info@delta.se', reason: 'radera' }] },
    { rows: [{ email: 'info@alfa.se', reason: 'nej tack', kind: 'org', key: '5591001001', action: 'delete' }] },
    { rows: [{ email: 'info@alfa.se', do_not_call: 0 }] },
    { rows: [{ email: ['info@alfa.se'] }] },
    { rows: ['info@alfa.se'] },
    { rows: [] },
    { kind: 'org', key: '5591001001' },
    { rows: Array.from({ length: 51 }, (_, i) => ({ email: `a${i}@x${i}.se`, reason: 'nej tack' })) },
  ];
  for (const b of bad) { const r = await call(b); assert.ok(r.status >= 400 && r.status < 500, JSON.stringify(b).slice(0, 60) + ' -> ' + r.status); }
  assert.equal((await call(null, { raw: 'not json' })).status, 400);
  assert.equal(count(), 0);
  for (const id of [1, 2, 3, 4]) assert.equal(lead(id).do_not_call, 0);
});

test('a nej tack by e-mail keeps the company for good and marks its lead kontakta inte', async () => {
  reset();
  const r = await call({ rows: [{ email: 'beta.salong@gmail.com', reason: 'nej tack', note: 'svar' }] });
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.equal(out.ok, true); assert.equal(out.marked, 1); assert.ok(out.total >= 1);
  assert.ok(db.prepare("SELECT 1 FROM suppress WHERE kind = 'org' AND key = '5591001002'").get(), 'the org.nr of the gmail lead is kept');
  const b = lead(2);
  assert.equal(b.do_not_call, 1); assert.equal(b.outcome, 'no_contact'); assert.equal(b.interested, 0);
  assert.match(b.notes, /^ringde\nSpärrlista \d{4}-\d{2}-\d{2} \(Atlas, mejlsvar\)$/);
  assert.equal(lead(1).do_not_call, 0, 'other companies untouched');
  // the same reply again changes nothing more
  const again = await (await call({ rows: [{ email: 'beta.salong@gmail.com', reason: 'nej tack' }] })).json();
  assert.equal(again.marked, 0); assert.equal(lead(2).notes.split('Spärrlista').length, 2);
});

test('an org.nr row for a company not in the list yet is kept, a bounce row adds no key but its lead is not mailed again (as the admin), a customer keeps ordered', async () => {
  reset();
  const out = await (await call({ rows: [{ orgnr: '5599999999', reason: 'nej tack' }, { email: 'info@delta.se', reason: 'studs' }, { orgnr: '5591001003', reason: 'nej tack' }] })).json();
  assert.ok(db.prepare("SELECT 1 FROM suppress WHERE kind = 'org' AND key = '5599999999'").get());
  assert.equal(out.skipped, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM suppress WHERE key IN ('5591001004', 'delta.se')").get().n, 0, 'a bounce keeps no key');
  assert.equal(lead(4).do_not_call, 1, 'the bounced address is not mailed again');
  const g = lead(3);
  assert.equal(g.do_not_call, 1); assert.equal(g.outcome, 'ordered'); assert.equal(g.ordered, 1);
  // the send gate's own test now refuses the company
  const held = db.prepare(`SELECT id FROM leads WHERE org_nr IN (SELECT key FROM suppress WHERE kind = 'org')`).all().map(x => x.id);
  assert.ok(held.includes(3));
});

test('a follow-up date is cleared so no call or mail is planned', async () => {
  reset();
  await call({ rows: [{ email: 'info@alfa.se', reason: 'nej tack' }] });
  const a = lead(1);
  assert.equal(a.do_not_call, 1); assert.equal(a.follow_up, null); assert.equal(a.outcome, 'no_contact');
});
