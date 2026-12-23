// The one-time call-list clean-up (STOP_CALLS_SQL, Oliver chose B on 2026-12-16) through the real Worker, SQLite as D1,
// nothing goes to the net: it runs even when the nightly retention batch throws, a failing clean-up does not stop the
// retention, and /api/stats/outreach shows that it ran (a timestamp and how many leads the same WHERE still finds).
// Run: node tests/call-list-proof.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const worker = (await import('../src/worker.js')).default;
const db = new DatabaseSync(':memory:');
function stmt(sql, args = []) {
  return {
    sql, bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
// A D1 whose batch throws for the batch that starts with `first` (the retention batch starts with the salts delete).
const breaking = first => ({ ...D1, batch: async list => { if (list[0]?.sql?.startsWith(first)) throw new Error('D1 batch failed: ' + first.slice(0, 20)); return D1.batch(list); } });
const TOKEN = 'atlas-stats-token-0123456789';
const env = { DB: D1, ADMIN_PASSWORD: 'x-test-123456', STATS_TOKEN: TOKEN, ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }; const ok = (v, m) => { assert.ok(v, m); n++; };
const logged = []; console.error = (...a) => logged.push(a);
const night = (e = env) => worker.scheduled({ cron: '17 3 * * *' }, e);
const count = (t, w = '1') => db.prepare(`SELECT count(*) c FROM ${t} WHERE ${w}`).get().c;
const statsRes = (tok = TOKEN, e = env) => worker.fetch(new Request('https://enkelwebben.se/api/stats/outreach', { headers: { authorization: 'Bearer ' + tok } }), e, {});
const stats = async () => (await statsRes()).json();
const addSalon = (sid, outcome = null) => {
  const id = db.prepare("INSERT INTO leads (source, source_id, name, phone, outcome) VALUES ('osm', ?, ?, '+4654123456', ?) RETURNING id").get(sid, 'Salong ' + sid, outcome).id;
  db.prepare("INSERT INTO calls (lead_id, result) VALUES (?, 'answered')").run(id);
  return id;
};
const sinceClean = s => typeof s === 'string' && s >= '2026-12-19';

await night();   // creates the tables (and, from 19 Dec, runs the clean-up once on the empty list)
db.prepare("DELETE FROM meta WHERE k = 'call_list_emptied'").run();

// 1. Stats before the clean-up: no timestamp, and the leftover count uses the clean-up's own WHERE.
const A = addSalon('a'), keep = addSalon('b', 'callback');
db.prepare("INSERT INTO leads (source, source_id, name, email) VALUES ('scb', '5591234567', 'Firma AB', 'info@firma.se')").run();
eq((await statsRes('wrong-token-wrong-token-xx')).status, 401, 'auth unchanged: wrong token refused');
eq((await statsRes(TOKEN, { ...env, STATS_TOKEN: undefined })).status, 404, 'auth unchanged: off without a token secret');
let s = await stats();
eq([s.callListEmptied, s.leftoverCallLeads], [null, 1], 'before: null and one salon the clean-up would take');
ok(!/Salong|4654123456|@/.test(JSON.stringify(s)), 'numbers only: no names, phones or addresses');

// 2. The retention batch throws: the clean-up still runs, and the night still reports the error as before.
await assert.rejects(night({ ...env, DB: breaking('DELETE FROM salts') }), /D1 batch failed/, 'the retention error still surfaces'); n++;
eq([count('leads', `id = ${A}`), count('calls', `lead_id = ${A}`)], [0, 0], 'the call list was emptied anyway');
eq([count('leads', `id = ${keep}`), count('leads', "source = 'scb'")], [1, 1], 'callback and SCB leads kept');
s = await stats();
ok(sinceClean(s.callListEmptied), 'stats show when it ran: ' + s.callListEmptied);
eq(s.leftoverCallLeads, 0, 'and that nothing is left');

// 3. Runs only once: a salon added after the clean-up stays (and shows up in the count).
const later = addSalon('c');
await night();
eq(count('leads', `id = ${later}`), 1, 'one-time only: not run again');
eq((await stats()).leftoverCallLeads, 1);
db.prepare('DELETE FROM leads WHERE id = ?').run(later);

// 4. The clean-up throws: it is logged, and the retention batch still runs (an old salt goes).
db.prepare("DELETE FROM meta WHERE k = 'call_list_emptied'").run();
db.prepare("INSERT INTO salts (day, salt) VALUES ('2000-01-01', 'x')").run();
const before = logged.length;
await night({ ...env, DB: breaking('DELETE FROM leads WHERE coalesce(source') });
ok(logged.slice(before).some(a => a[0] === 'call list clean-up'), 'clean-up error logged');
eq(count('salts', "day = '2000-01-01'"), 0, 'retention ran anyway');
eq((await stats()).callListEmptied, null, 'and the stats say it has not run yet');
await night();
ok(sinceClean((await stats()).callListEmptied), 'the next good night runs it');

ok(logged.every(a => a[0] === 'call list clean-up'), 'no other errors: ' + JSON.stringify(logged).slice(0, 300));
console.log(`call-list-proof: ${n} checks passed`);
