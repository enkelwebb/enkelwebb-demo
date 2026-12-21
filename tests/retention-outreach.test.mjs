// The nightly clean-up through the real Worker (SQLite as D1, nothing goes to the net): a company that never answered
// is deleted after 6 months together with its outreach rows (privacy page promise), and the same company found again
// in SCB later is a NEW lead with no history, so it gets one fresh first mail (Oliver, 2026-12-18).
// Run: node tests/retention-outreach.test.mjs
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
const Q = await import('../src/sequence.js');
const db = new DatabaseSync(':memory:');
function stmt(sql, args = []) {
  return {
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
const env = { DB: D1, ADMIN_PASSWORD: 'x-test-123456', ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }; const ok = (v, m) => { assert.ok(v, m); n++; };
const night = () => worker.scheduled({ cron: '0 2 * * *' }, env);

await night();   // creates the tables
const old = "datetime('now', '-7 months')", recent = "datetime('now', '-10 days')";
const add = (sid, when) => db.prepare(`INSERT INTO leads (source, source_id, name, email, org_nr, emailed, created_at, updated_at)
  VALUES ('scb', ?, ?, ?, '5591234567', date(${when}), ${when}, ${when}) RETURNING id`).get(sid, 'Salong ' + sid + ' AB', `info@${sid}.se`).id;
const A = add('a', old), B = add('b', recent);
for (const id of [A, B]) {
  db.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, subject, body, day) VALUES (?, 'first', 'sent', ?, 'Hej', 'text', '2026-05-01')").run(id, `info@${id}.se`);
  db.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status) VALUES (?, 0, '2026-05-01', '2026-05-01T07:00:00Z', 'sent')").run(id);
  db.prepare("INSERT INTO outreach_events (lead_id, kind, step, detail) VALUES (?, 'sent', 0, 'info@x.se')").run(id);
}
db.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, subject, body, day) VALUES (NULL, 'test', 'sent', 'enkelwebb@outlook.com', 'Test', 't', '2026-05-01')").run();

await night();
const count = (t, w = '1') => db.prepare(`SELECT count(*) c FROM ${t} WHERE ${w}`).get().c;
eq(count('leads', `id = ${A}`), 0, 'no answer for 6 months: the lead is deleted');
eq([count('mail_log', `lead_id = ${A}`), count('outreach_queue', `lead_id = ${A}`), count('outreach_events', `lead_id = ${A}`)], [0, 0, 0], "its mail rows go with it (address and text)");
eq(count('outreach_events', "lead_id IS NULL AND kind = 'sent' AND detail IS NULL"), 1, 'the event stays for the weekly numbers, without who or what');
eq([count('leads', `id = ${B}`), count('mail_log', `lead_id = ${B}`), count('outreach_queue', `lead_id = ${B}`), count('outreach_events', `lead_id = ${B}`)], [1, 1, 1, 1], 'a recent lead keeps everything');
eq(count('mail_log', 'lead_id IS NULL'), 1, 'our own test mail row is kept');

// The same company found in SCB again: a new id, no history, so the sequence starts at the first mail again.
const C = add('a', recent);
ok(C > A, 'ids are never reused (AUTOINCREMENT)');
const history = db.prepare("SELECT step, day FROM outreach_queue WHERE lead_id = ? AND status = 'sent'").all(C);
eq(Q.nextStep(history), { step: 0, due: null }, 'one fresh first mail');
eq(Q.nextStep([{ step: 0, day: '2027-07-01' }]), null, 'and again only one');
// Orders: the form data goes 12 months after the order came in (privacy page), whatever its status.
const order = (c, age, st) => db.prepare(`INSERT INTO orders (created, company, email, fields, status) VALUES (datetime('now', ?), ?, 'info@x.se', '[]', ?)`).run(age, c, st);
order('gammal klar', '-13 months', 'klar'); order('gammal ny', '-13 months', 'ny'); order('elva', '-11 months', 'klar'); order('i dag', '-1 hour', 'ny');
await night();
eq(db.prepare('SELECT company FROM orders ORDER BY id').all().map(r => r.company), ['elva', 'i dag'], 'orders older than 12 months are deleted, younger ones stay');
console.log(`retention-outreach: ${n} checks passed`);
