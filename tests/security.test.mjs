// Security review EW-SEC (Atlas, 2026-12-23): the public endpoints hold up against an attacker, through the real Worker.
// SQLite as D1, nothing goes to the net. Run: node tests/security.test.mjs
// Findings and fixes: vault projects/enkelwebben/security-review-2026-12-23.md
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
console.error = () => {};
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
const D1 = { prepare: sql => stmt(sql), batch: async list => list.map(s => s.exec()) };
const SITE = 'https://enkelwebben.se', PW = 'test-losenord-123';
// Templates for demo pages come from the repo's own files (/mall1 -> mall1.html).
const ASSETS = { fetch: async req => { try { return new Response(readFileSync(new URL('..' + new URL(req.url).pathname + '.html', import.meta.url), 'utf8')); } catch { return new Response('nf', { status: 404 }); } } };
const env = { DB: D1, ADMIN_PASSWORD: PW, ASSETS };
const pending = [];
const ctx = { waitUntil: p => pending.push(p) };
const settle = () => Promise.all(pending.splice(0));
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }; const ok = (v, m) => { assert.ok(v, m); n++; };

// A request body that counts how much of it the Worker actually pulled (no Content-Length, like a chunked upload).
function bigBody(total, chunk = 16384) {
  let sent = 0;
  const stream = new ReadableStream({
    pull(c) { if (sent >= total) { c.close(); return; } const k = Math.min(chunk, total - sent); sent += k; c.enqueue(new Uint8Array(k).fill(0x61)); },
  }, { highWaterMark: 0 });
  return { stream, sent: () => sent };
}

const loginReq = (body, ip, origin = SITE) => worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body, duplex: 'half',
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'cf-connecting-ip': ip } }), env, ctx);
const pw = p => new URLSearchParams({ password: p });

// Schema from the worker itself.
await worker.fetch(new Request(SITE + '/demo/nothing-here'), env, ctx);

// 1. Login: the 8-failures-per-15-minutes stop counts per IPv6 /64, not per address. One home connection holds a whole /64
//    (2^64 addresses), so counting per address let one attacker guess the password without limit.
for (let i = 1; i <= 8; i++) eq((await loginReq(pw('fel-losenord-' + i), `2001:db8:1:2::${i.toString(16)}`)).status, 401, 'wrong password ' + i);
let r = await loginReq(pw(PW), '2001:0db8:0001:0002:0000:0000:0000:0099');
eq(r.status, 401, 'ninth try from another address in the same /64 is stopped, also with the right password');
ok(!r.headers.get('set-cookie'), 'no session cookie');
ok((await r.text()).includes('För många försök'), 'told to wait');
eq((await loginReq(pw(PW), '2001:db8:1:3::1')).status, 303, 'another /64 is not affected');
eq((await loginReq(pw(PW), '198.51.100.7')).status, 303, 'IPv4 logs in as before');
const cookie = ((await loginReq(pw(PW), '198.51.100.7')).headers.get('set-cookie') || '').split(';')[0];
ok(/=\d+\./.test(cookie), 'session cookie');

// 2. Login reads at most a few kB of body: a huge chunked body is not read into memory.
let big = bigBody(4 * 1024 * 1024);
r = await loginReq(big.stream, '198.51.100.8');
ok(r.status !== 303, 'huge body does not log in');
ok(big.sent() <= 64 * 1024, `login stopped reading early (read ${big.sent()} bytes)`);

// 3. Logout only from the site itself (a cross-site form could otherwise log Oliver out).
r = await worker.fetch(new Request(SITE + '/admin/logout', { method: 'POST', headers: { origin: 'https://evil.example', cookie } }), env, ctx);
eq(r.status, 403, 'logout from another site refused');
ok(!r.headers.get('set-cookie'), 'cookie not cleared from another site');
r = await worker.fetch(new Request(SITE + '/admin/logout', { method: 'POST', headers: { origin: SITE, cookie } }), env, ctx);
eq(r.status, 303, 'logout from the admin works');
ok(/Max-Age=0/.test(r.headers.get('set-cookie') || ''), 'cookie cleared');

// 4. Order form: the 5-a-day limit per connection counts IPv6 per /64 too.
const form = { foretagsnamn: 'Salong Säker AB', villkor_godkanda: 'ja', bestallning_bekraftad: 'ja', gdpr_godkand: 'ja', epost: 'info@saker.se', paket: 'Grundpaket' };
const order = (body, ip) => worker.fetch(new Request(SITE + '/api/order', { method: 'POST', body: new URLSearchParams(body),
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE, 'cf-connecting-ip': ip } }), env, ctx);
for (let i = 1; i <= 5; i++) eq((await order({ ...form, ovrigt: 'nr ' + i }, `2001:db8:5:6::${i}`)).status, 200, 'order ' + i);
eq((await order({ ...form, ovrigt: 'nr 6' }, '2001:db8:5:6:ffff::6')).status, 429, 'sixth from the same /64 refused');
eq((await order({ ...form, ovrigt: 'nr 7' }, '2001:db8:5:7::1')).status, 200, 'another /64 fine');

// 5. Order form: a huge body without Content-Length is refused after 64 kB, not read whole.
big = bigBody(4 * 1024 * 1024);
r = await worker.fetch(new Request(SITE + '/api/order', { method: 'POST', body: big.stream, duplex: 'half',
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE, 'cf-connecting-ip': '198.51.100.9' } }), env, ctx);
eq(r.status, 413, 'too big');
ok(big.sent() <= 128 * 1024, `order stopped reading early (read ${big.sent()} bytes)`);
ok(r.headers.get('x-content-type-options') === 'nosniff', 'JSON answers carry nosniff');

// 6. Visitor counter: a huge body is not read whole, and one connection cannot flood the hits table (D1's daily writes
//    are shared with the order form and the admin).
big = bigBody(4 * 1024 * 1024);
await worker.fetch(new Request(SITE + '/api/hit', { method: 'POST', body: big.stream, duplex: 'half', headers: { origin: SITE, 'cf-connecting-ip': '198.51.100.10' } }), env, ctx);
await settle();
ok(big.sent() <= 64 * 1024, `hit stopped reading early (read ${big.sent()} bytes)`);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
const hit = (ip, p = '/') => worker.fetch(new Request(SITE + '/api/hit', { method: 'POST', body: JSON.stringify({ p, r: '', e: 'pv' }),
  headers: { origin: SITE, 'user-agent': UA, 'cf-connecting-ip': ip } }), env, ctx);
for (let i = 0; i < 100; i++) eq((await hit('203.0.113.50', '/flood')).status, 204, 'beacon always answers 204');
await settle();
const flood = db.prepare("SELECT COUNT(*) AS n FROM hits WHERE path = '/flood'").get().n;
ok(flood >= 1 && flood <= 30, `one connection: at most 30 hits a minute stored (stored ${flood})`);
await hit('203.0.113.51', '/flood'); await settle();
eq(db.prepare("SELECT COUNT(*) AS n FROM hits WHERE path = '/flood'").get().n, flood + 1, 'another visitor still counted');

// 7. Demo pages and their 404 cannot be framed by another site; no MIME sniffing.
db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city) VALUES (1, 'scb', 's1', 'Hårstudio Åsa AB', 'harstudio asa', 'Gävle')`).run();
db.prepare(`INSERT INTO demos (slug, lead_id, name, city) VALUES ('harstudio-asa-ab', 1, 'Hårstudio Åsa AB', 'Gävle')`).run();
r = await worker.fetch(new Request(SITE + '/demo/harstudio-asa-ab'), env, ctx);
eq(r.status, 200, 'demo page');
ok((await r.text()).includes('Hårstudio Åsa'), 'demo shows the company');
eq([r.headers.get('x-frame-options'), r.headers.get('x-content-type-options')], ['SAMEORIGIN', 'nosniff'], 'demo page headers');
r = await worker.fetch(new Request(SITE + '/demo/finns-inte'), env, ctx);
eq([r.status, r.headers.get('x-frame-options'), r.headers.get('x-content-type-options')], [404, 'SAMEORIGIN', 'nosniff'], 'demo 404 headers');

// 8. Excel export: a cell that starts with a tab or carriage return before a formula is defused like one starting with '='.
db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city, notes) VALUES (2, 'manual', 'm2', 'Salong Två', 'salong tva', 'Gävle', ?)`).run('\t=HYPERLINK("https://evil.example","klicka")');
r = await worker.fetch(new Request(SITE + '/api/admin/export.csv', { headers: { cookie } }), env, ctx);
const csv = await r.text();
const line = csv.split('\r\n').find(l => l.startsWith('2;'));
ok(line && line.includes(`"'\t=HYPERLINK(""https://evil.example"",""klicka"")"`), 'tab-led formula quoted with a leading apostrophe');

console.log(`ok security: ${n} checks`);
