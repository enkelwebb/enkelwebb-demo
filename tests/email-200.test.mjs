// EW-EMAIL-200 (2026-12-25): parseOrder accepts an e-mail address up to EMAIL_MAX (254, RFC 5321) since
// EW-ORDERS-EMAIL-REDOS, but stored email.slice(0, 200): an address of 201-254 characters was accepted and then saved
// cut off, so the admin's "Mejla kunden" link and the order list pointed at an address that does not exist.
// Now the address is stored whole. Checked from parseOrder through the Worker into SQLite (as D1) and back out through
// the admin list and Atlas's /api/stats/orders/new.
// Run: node --test tests/email-200.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import * as ORD from '../src/orders.js';

const base = { foretagsnamn: 'Salong Test AB', villkor_godkanda: 'ja', bestallning_bekraftad: 'ja', gdpr_godkand: 'ja' };
const body = o => new URLSearchParams(o).toString();
const addr = n => { const tail = '@test.se'; return 'a'.repeat(n - tail.length) + tail; };

test('parseOrder keeps an accepted address whole at every length up to EMAIL_MAX', () => {
  assert.equal(ORD.EMAIL_MAX, 254);
  for (const n of [199, 200, 201, 230, 253, 254]) {
    const epost = addr(n);
    assert.equal(epost.length, n);
    const r = ORD.parseOrder(body({ ...base, epost }));
    assert.ok(r.order, `${n} chars accepted`);
    assert.equal(r.order.email, epost, `${n}-char address stored whole`);
    assert.equal(r.order.email.length, n);
  }
  const spaced = '  ' + addr(254) + '  ';
  assert.equal(ORD.parseOrder(body({ ...base, epost: spaced })).order.email, addr(254), 'spaces around are trimmed, nothing else');
  assert.equal(ORD.parseOrder(body({ ...base, epost: addr(255) })).status, 400, '255 is still refused, never cut');
});

test('a 254-char address survives the Worker: stored, listed in the admin and in /api/stats/orders/new', async () => {
  registerHooks({
    load(url, ctx, next) {
      if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
      return next(url, ctx);
    },
  });
  const worker = (await import('../src/worker.js')).default;
  const db = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  });
  const D1 = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
  const SITE = 'https://enkelwebben.se', TOKEN = 'atlas-stats-token-0123456789', PW = 'test-losenord-123';
  const env = { DB: D1, ADMIN_PASSWORD: PW, STATS_TOKEN: TOKEN, ASSETS: { fetch: async () => new Response('asset') } };
  const ctx = { waitUntil() {} };

  const epost = addr(254);
  const r = await worker.fetch(new Request(SITE + '/api/order', { method: 'POST', body: new URLSearchParams({ ...base, epost, telefon: '070-1' }),
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE, 'cf-connecting-ip': '1.2.3.4' } }), env, ctx);
  assert.equal(r.status, 200, 'order accepted');
  const { id } = await r.json();
  assert.equal(db.prepare('SELECT email FROM orders WHERE id = ?').get(id).email, epost, 'D1 row has the whole address');

  const fresh = await worker.fetch(new Request(SITE + '/api/stats/orders/new', { headers: { authorization: 'Bearer ' + TOKEN } }), env, ctx);
  assert.equal(fresh.status, 200);
  assert.equal((await fresh.json()).orders.find(o => o.id === id).email, epost, 'Atlas gets the whole address');

  // The admin list (/api/admin/orders) after a real sign-in, as orders-worker.test.mjs does it.
  const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: PW }),
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE, 'cf-connecting-ip': '1.2.3.4' } }), env, ctx);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie, 'signed in');
  const list = await worker.fetch(new Request(SITE + '/api/admin/orders', { headers: { cookie } }), env, ctx);
  assert.equal(list.status, 200);
  assert.equal((await list.json()).orders.find(o => o.id === id).email, epost, 'the admin shows the whole address');
});
