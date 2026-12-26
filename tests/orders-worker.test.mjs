// Order forms through the Worker (card ew-legal A, 2026-12-18): SQLite as D1, nothing goes to the net.
// Run: node tests/orders-worker.test.mjs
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
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
const SITE = 'https://enkelwebben.se', TOKEN = 'atlas-stats-token-0123456789';
const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123', STATS_TOKEN: TOKEN, ASSETS: { fetch: async () => new Response('asset') } };
const ctx = { waitUntil() {} };
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }; const ok = (v, m) => { assert.ok(v, m); n++; };

const form = { foretagsnamn: 'Salong Test AB', villkor_godkanda: 'ja', bestallning_bekraftad: 'ja', gdpr_godkand: 'ja', epost: 'info@test.se', telefon: '070-1', paket: 'Grundpaket — 3 000 kr', beskrivning: 'Klipp', _gotcha: '', _replyto: 'info@test.se' };
const post = (body, headers = {}, ip = '1.2.3.4') => worker.fetch(new Request(SITE + '/api/order', { method: 'POST', body: new URLSearchParams(body),
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE, 'cf-connecting-ip': ip, ...headers } }), env, ctx);

// 1. A real order is stored and answered with ok.
let r = await post(form);
eq(r.status, 200, 'order accepted'); const d = await r.json(); ok(d.ok && d.id === 1, 'id returned');
const row = db.prepare('SELECT * FROM orders WHERE id = 1').get();
eq([row.company, row.email, row.package, row.status], ['Salong Test AB', 'info@test.se', 'Grundpaket — 3 000 kr', 'ny']);
ok(!row.fields.includes('_replyto') && !row.fields.includes('_gotcha'), 'Formspree fields not stored');
ok(row.ip_key && !row.ip_key.includes('1.2.3.4'), 'IP not stored in clear');

// 2. Spam (honeypot) answers ok but stores nothing; other sites, wrong format and GET are refused.
r = await post({ ...form, _gotcha: 'x' }); eq(r.status, 200); eq(db.prepare('SELECT COUNT(*) n FROM orders').get().n, 1, 'spam not stored');
eq((await post(form, { origin: 'https://evil.example' })).status, 403, 'other origin refused');
eq((await worker.fetch(new Request(SITE + '/api/order', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', origin: SITE } }), env, ctx)).status, 415);
eq((await worker.fetch(new Request(SITE + '/api/order'), env, ctx)).status, 405, 'GET not allowed');
eq((await post({ ...form, foretagsnamn: '' })).status, 400, 'missing company name');
// EW-ORDER-REQUIRED: a direct POST without the binding-order or GDPR box (or with "nej") is refused and not stored.
for (const k of ['bestallning_bekraftad', 'gdpr_godkand', 'villkor_godkanda']) {
  const { [k]: _, ...without } = form;
  r = await post({ ...without, ovrigt: 'utan ' + k }); eq(r.status, 400, 'missing ' + k + ' refused');
  ok(/Kryssa i/.test((await r.json()).error), 'Swedish error for ' + k);
  eq((await post({ ...form, [k]: 'nej', ovrigt: 'nej ' + k })).status, 400, k + '=nej refused');
}
eq(db.prepare('SELECT COUNT(*) n FROM orders').get().n, 1, 'no order stored without all three boxes');

// 3. At most 5 a day from one connection; another connection still gets through.
for (let i = 0; i < 4; i++) eq((await post({ ...form, ovrigt: 'nr ' + i })).status, 200);
eq((await post({ ...form, ovrigt: 'nr 5' })).status, 429, 'sixth from the same IP refused');
eq((await post({ ...form, ovrigt: 'nr 6' }, {}, '5.6.7.8')).status, 200, 'other IP fine');

// 3b. The same order sent again (no answer the first time, maybe on another network): one row, the same id, also past the limit.
r = await post(form, {}, '9.9.9.9'); eq([r.status, (await r.json()).id], [200, 1], 'a resend gets the first order\'s id');
eq((await post(form)).status, 200, 'a resend is not stopped by the daily limit');
eq(db.prepare('SELECT COUNT(*) n FROM orders').get().n, 6, 'no double order');

// 4. Admin sees them only when logged in, and can mark one read/done.
eq((await worker.fetch(new Request(SITE + '/api/admin/orders'), env, ctx)).status, 401, 'not logged in');
const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }),
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE } }), env, ctx);
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
ok(/=\d+\./.test(cookie), 'logged in');
const list = await (await worker.fetch(new Request(SITE + '/api/admin/orders', { headers: { cookie } }), env, ctx)).json();
eq(list.orders.length, 6); eq(list.orders[0].id, 6, 'newest first'); ok(Array.isArray(list.orders[0].fields), 'fields parsed');
const mark = (id, status) => worker.fetch(new Request(SITE + '/api/admin/orders/' + id, { method: 'POST', body: JSON.stringify({ status }),
  headers: { cookie, origin: SITE, 'x-ew': '1', 'content-type': 'application/json' } }), env, ctx);
eq((await mark(1, 'klar')).status, 200); eq(db.prepare('SELECT status FROM orders WHERE id = 1').get().status, 'klar');
eq((await mark(1, 'raderad')).status, 400, 'unknown status refused');

// 5. Atlas's stats endpoint: counts only, needs the token.
eq((await worker.fetch(new Request(SITE + '/api/stats/orders'), env, ctx)).status, 401, 'no token');
const st = await (await worker.fetch(new Request(SITE + '/api/stats/orders', { headers: { authorization: 'Bearer ' + TOKEN } }), env, ctx)).json();
eq([st.total, st.new], [6, 5]); ok(!JSON.stringify(st).includes('Salong'), 'no names in stats');
eq((await worker.fetch(new Request(SITE + '/api/stats/orders', { headers: { authorization: 'Bearer ' + TOKEN } }), { ...env, STATS_TOKEN: '' }, ctx)).status, 404, 'hidden without a token on the Worker');

// Full new orders for Atlas's delivery (2026-12-19): token only, status 'ny' only, all form fields kept.
const full = p => worker.fetch(new Request(SITE + '/api/stats/orders/new', p ? { headers: { authorization: 'Bearer ' + p } } : {}), env, ctx);
eq((await full()).status, 401, 'full orders: no token');
eq((await full('wrong-token-0123456789abcdef')).status, 401, 'full orders: wrong token');
const fr = await full(TOKEN); eq(fr.headers.get('cache-control'), 'no-store');
const fo = (await fr.json()).orders;
eq(fo.length, 5, 'only status ny'); ok(fo.every(o => o.status === 'ny'), 'all ny');
ok(fo[0].fields.some(([k, v]) => k === 'beskrivning' && v === 'Klipp'), 'form fields kept');
ok(fo[0].company.length > 0 && 'email' in fo[0], 'company and contact for the delivery');
eq((await worker.fetch(new Request(SITE + '/api/stats/orders/new', { headers: { authorization: 'Bearer ' + TOKEN } }), { ...env, STATS_TOKEN: '' }, ctx)).status, 404, 'full orders hidden without a token on the Worker');
eq((await worker.fetch(new Request(SITE + '/api/stats/orders/new', { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN } }), env, ctx)).status === 200, false, 'GET only');

// Row counts per table for Atlas's mass-delete check (H-EW-DB-COUNTS, 2026-12-26): token only, numbers only, no names.
db.prepare("INSERT INTO leads (source, source_id, name, email, do_not_call) VALUES ('scb', 'a', 'Salong Ett', 'ett@test.se', 0), ('scb', 'b', 'Salong Två', NULL, 1)").run();
db.prepare("INSERT INTO blocklist (pattern, kind) VALUES ('nej@test.se', 'email')").run();
const tab = p => worker.fetch(new Request(SITE + '/api/stats/tables', p ? { headers: { authorization: 'Bearer ' + p } } : {}), env, ctx);
eq((await tab()).status, 401, 'tables: no token');
eq((await tab('wrong-token-0123456789abcdef')).status, 401, 'tables: wrong token');
const tr = await tab(TOKEN); eq(tr.status, 200, 'tables: ok'); eq(tr.headers.get('cache-control'), 'no-store');
const tc = await tr.json();
eq([tc.leads, tc.do_not_call, tc.blocklist, tc.orders], [2, 1, 1, 6], 'tables: counts');
ok(['demos', 'mail_log', 'outreach_events', 'calls'].every(k => Number.isInteger(tc[k])), 'tables: the other counts are numbers');
ok(typeof tc.at === 'string' && tc.at.length >= 19, 'tables: database time');
ok(!/Salong|@test\.se/.test(JSON.stringify(tc)), 'tables: no names or addresses');
eq((await worker.fetch(new Request(SITE + '/api/stats/tables', { headers: { authorization: 'Bearer ' + TOKEN } }), { ...env, STATS_TOKEN: '' }, ctx)).status, 404, 'tables hidden without a token on the Worker');
eq((await worker.fetch(new Request(SITE + '/api/stats/tables', { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN } }), env, ctx)).status === 200, false, 'tables: GET only');

console.log(n + ' order checks passed');
