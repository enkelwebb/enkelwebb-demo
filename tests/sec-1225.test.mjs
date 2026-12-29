// EW-SEC-1225 (2026-12-25): cold security review of the held mailbox-day release (atlas/sender-oliver b9de23b).
// Findings in the vault: projects/enkelwebben/sec-review-2026-12-25.md. SQLite as D1, made-up companies, no network.
// Run: node --test tests/sec-1225.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const worker = (await import('../src/worker.js')).default;
console.error = () => {};

const db = new DatabaseSync(':memory:');
// lag > 0: every query waits that many ms first, like a D1 round trip, so requests sent at once interleave as they do live.
let lag = 0;
const wait = () => lag ? new Promise(r => setTimeout(r, lag)) : null;
function stmt(sql, args = []) {
  return {
    bind: (...a) => stmt(sql, a),
    all: async () => { await wait(); return { results: db.prepare(sql).all(...args) }; },
    first: async col => { await wait(); const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => { await wait(); const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };

const SITE = 'https://enkelwebben.se';
const template = p => { try { return /^\/mall[\w-]*$/.test(p) ? new Response(readFileSync(new URL('..' + p + '.html', import.meta.url), 'utf8')) : null; } catch { return null; } };
const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123',
  ASSETS: { fetch: async req => template(new URL(req.url).pathname) || new Response('nf', { status: 404 }) } };
const call = req => worker.fetch(req, env, { waitUntil() {} });

await call(new Request(SITE + '/admin'));   // schema
const login = await call(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }) }));
const cookie = login.headers.get('set-cookie').split(';')[0];
const admin = async (path, body) => {
  const r = await call(new Request(SITE + '/api/admin/' + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-ew': '1' }, body: JSON.stringify(body || {}) }));
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const addLead = (id, name, city) => db.prepare("INSERT INTO leads (id, source, source_id, name, norm_name, city, org_nr, email) VALUES (?, 'scb', ?, ?, ?, ?, ?, ?)")
  .run(id, String(5590000000 + id), name, name.toLowerCase(), city, String(5590000000 + id), `info${id}@example${id}.se`);
const page = async slug => (await call(new Request(SITE + '/demo/' + slug))).text();

// S1: a demo whose name slug is taken by another company gets '<slug>-<id>'. That address was written with INSERT OR REPLACE
// without looking whether it is free, so when another company's own name gives exactly '<slug>-<id>' ("Studio 54" next to
// "Studio" with lead id 54), its demo row was overwritten: the link already mailed to that company now showed another
// company's name, town and order link, and its own demo was gone.
test('S1: a demo address taken by another company is never overwritten by the -<id> fallback', async () => {
  db.exec('DELETE FROM demos; DELETE FROM leads');
  addLead(7, 'Studio', 'Gävle');
  addLead(9, 'Studio 54', 'Umeå');
  addLead(54, 'Studio', 'Luleå');
  const a = await admin('leads/7/demo');
  assert.equal(a.status, 200); assert.equal(a.body.slug, 'studio');
  const b = await admin('leads/9/demo');
  assert.equal(b.status, 200); assert.equal(b.body.slug, 'studio-54');
  const before = await page('studio-54');
  assert.match(before, /Umeå/, 'control: Studio 54 shows its own town');
  const c = await admin('leads/54/demo');
  assert.equal(c.status, 200);
  assert.notEqual(c.body.slug, 'studio-54', 'lead 54 must not take the address of Studio 54');
  assert.notEqual(c.body.slug, 'studio');
  const row = db.prepare("SELECT lead_id FROM demos WHERE slug = 'studio-54'").get();
  assert.equal(row.lead_id, 9, 'Studio 54 keeps its demo row');
  const after = await page('studio-54');
  assert.match(after, /Umeå/, 'the mailed link still shows Studio 54 in Umeå');
  assert.doesNotMatch(after, /Luleå/);
  assert.match(await page(c.body.slug), /Luleå/, 'lead 54 gets its own working address');
  // the same company asked again gets the same address
  assert.equal((await admin('leads/54/demo')).body.slug, c.body.slug);
});

// S2: the login stop (8 wrong passwords per 15 minutes per connection) counted the failures, then checked the password, then
// wrote the failure. Requests sent at the same time all counted before any of them wrote, so one connection could try as many
// passwords as it sent at once (here 40 at once: all 40 were checked). Now each try claims its place with one conditional
// INSERT before the password is checked, so at most 8 tries per 15 minutes are checked whatever the timing.
const loginFrom = (pwd, ip) => call(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: pwd }),
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE, 'cf-connecting-ip': ip } }));
test('S2: forty wrong passwords sent at once from one connection: at most 8 are checked', async () => {
  db.exec('DELETE FROM login_fail');
  lag = 1;
  const all = await Promise.all(Array.from({ length: 40 }, (_, i) => loginFrom('fel-' + i, '203.0.113.40')));
  lag = 0;
  const texts = await Promise.all(all.map(r => r.text()));
  const checked = texts.filter(t => t.includes('Fel lösenord')).length;
  assert.ok(checked <= 8, `${checked} passwords were checked, at most 8 allowed`);
  assert.equal(texts.filter(t => t.includes('För många försök')).length, 40 - checked);
  // then even the right password waits
  const r = await loginFrom(env.ADMIN_PASSWORD, '203.0.113.40');
  assert.equal(r.status, 401); assert.ok(!r.headers.get('set-cookie'));
  // control: another connection logs in, and a right password after a few wrong ones clears the count
  assert.equal((await loginFrom(env.ADMIN_PASSWORD, '203.0.113.41')).status, 303);
  for (let i = 0; i < 3; i++) assert.equal((await loginFrom('fel', '203.0.113.42')).status, 401);
  assert.equal((await loginFrom(env.ADMIN_PASSWORD, '203.0.113.42')).status, 303);
  assert.equal(db.prepare("SELECT count(*) n FROM login_fail").get().n, 8, 'only the locked connection keeps its rows');
});

// S3: the order form's 5-a-day limit per connection had the same gap: count, then insert. 30 different orders sent at once
// from one connection were all saved. Now the insert itself carries the count (one statement), so at most 5 are saved.
const form = { foretagsnamn: 'Salong Samtidig AB', villkor_godkanda: 'ja', bestallning_bekraftad: 'ja', gdpr_godkand: 'ja', epost: 'info@samtidig.se', paket: 'Grundpaket' };
const orderFrom = (body, ip) => call(new Request(SITE + '/api/order', { method: 'POST', body: new URLSearchParams(body),
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE, 'cf-connecting-ip': ip } }));
test('S3: thirty orders sent at once from one connection: at most 5 are saved', async () => {
  db.exec('DELETE FROM orders');
  lag = 1;
  const all = await Promise.all(Array.from({ length: 30 }, (_, i) => orderFrom({ ...form, ovrigt: 'nr ' + i }, '203.0.113.50')));
  lag = 0;
  const saved = db.prepare('SELECT count(*) n FROM orders').get().n;
  assert.ok(saved <= 5, `${saved} orders saved, at most 5 allowed`);
  assert.equal(all.filter(r => r.status === 200).length, saved, 'every 200 is a saved order');
  assert.equal(all.filter(r => r.status === 429).length, 30 - saved);
  // control: one at a time still gives 5 and then 429; another connection is fine; a resend of the same order is still ok
  db.exec('DELETE FROM orders');
  for (let i = 0; i < 5; i++) assert.equal((await orderFrom({ ...form, ovrigt: 'en ' + i }, '203.0.113.51')).status, 200);
  assert.equal((await orderFrom({ ...form, ovrigt: 'en 5' }, '203.0.113.51')).status, 429);
  const again = await orderFrom({ ...form, ovrigt: 'en 0' }, '203.0.113.51');
  assert.equal(again.status, 200, 'the same order sent again counts once');
  assert.equal((await orderFrom({ ...form, ovrigt: 'annan' }, '203.0.113.52')).status, 200);
  const r = await (await orderFrom({ ...form, ovrigt: 'id' }, '203.0.113.53')).json();
  assert.ok(Number.isInteger(r.id) && r.id > 0, 'the answer carries the new order id');
});

// Cold review of S1 (EW-SEC-COLDREV, 2026-12-25): the free address was looked up first and written later with INSERT OR
// REPLACE, so two companies with the same name given a demo at the same moment (the admin's button while the 5-minute job
// sends) both found 'studio' free and the second write took the first company's row: its mailed link showed the other one.
test('S1 review: two same-name companies given a demo at once never share or overwrite one address', async () => {
  db.exec('DELETE FROM demos; DELETE FROM leads');
  addLead(11, 'Studio', 'Gävle');
  addLead(12, 'Studio', 'Luleå');
  lag = 1;
  const [a, b] = await Promise.all([admin('leads/11/demo'), admin('leads/12/demo')]);
  lag = 0;
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.notEqual(a.body.slug, b.body.slug, 'each company gets its own address');
  assert.equal(db.prepare('SELECT lead_id FROM demos WHERE slug = ?').get(a.body.slug).lead_id, 11);
  assert.equal(db.prepare('SELECT lead_id FROM demos WHERE slug = ?').get(b.body.slug).lead_id, 12);
  assert.match(await page(a.body.slug), /Gävle/);
  assert.match(await page(b.body.slug), /Luleå/);
});
