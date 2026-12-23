// EW-TESTGAP (2026-12-23): the admin's locks on the paths no test reached before: expired, forged and malformed session
// cookies, a cookie from before a password change, a login posted from another site, the fail-closed set-up pages
// (no database, a short password) and the generic error answer. Run: node --test tests/testgap-admin-auth.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { makeWorld, SITE, PW } from './testgap-world.mjs';

const w = await makeWorld();
const { worker, env } = w;
const COOKIE = w.cookie.split('=')[0];
const sign = (pw, exp) => `${exp}.${createHmac('sha256', pw).update('session:' + exp).digest('hex')}`;
const get = (path, cookie, e = env) => worker.fetch(new Request(SITE + path, cookie ? { headers: { cookie: `${COOKIE}=${cookie}` } } : {}), e, {});

test('the real login cookie works, and our signer makes the same cookie (so the checks below test the lock, not the signer)', async () => {
  assert.equal((await get('/api/admin/leads', w.cookie.split('=').slice(1).join('='))).status, 200);
  const exp = Number(w.cookie.split('=')[1].split('.')[0]);
  assert.equal(sign(PW, exp), w.cookie.split('=').slice(1).join('='), 'same HMAC as the Worker');
  assert.equal((await get('/api/admin/leads', sign(PW, Date.now() + 60000))).status, 200, 'a fresh self-signed cookie is accepted');
});

test('expired, forged, malformed and old-password cookies are refused', async () => {
  const bad = {
    expired: sign(PW, Date.now() - 1000),
    forged: `${Date.now() + 86400000}.${'0'.repeat(64)}`,
    'wrong key': sign('some-other-password-1', Date.now() + 86400000),
    'not a number': sign(PW, 'abc'),
    'no signature': String(Date.now() + 86400000),
    empty: '',
    'extra part': sign(PW, Date.now() + 86400000) + '.x',
  };
  for (const [why, c] of Object.entries(bad)) {
    assert.equal((await get('/api/admin/leads', c)).status, 401, why);
    const page = await get('/admin', c);
    assert.equal(page.status, 200, why);
    assert.match(await page.text(), /password/i, why + ': the login page, not the admin');
  }
  // After a password change every old session ends.
  const old = sign(PW, Date.now() + 86400000);
  assert.equal((await get('/api/admin/leads', old, { ...env, ADMIN_PASSWORD: 'a-brand-new-password-2' })).status, 401, 'old-password cookie');
});

test('a login posted from another site is refused and sets no cookie', async () => {
  const r = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: PW }), headers: { origin: 'https://evil.example' } }), env, {});
  assert.equal(r.status, 401);
  assert.equal(r.headers.get('set-cookie'), null);
  assert.match(await r.text(), /Ogiltig förfrågan/);
  const r2 = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: PW }), headers: { origin: 'not a url' } }), env, {});
  assert.equal(r2.status, 401, 'an unreadable Origin counts as another site');
  assert.equal(r2.headers.get('set-cookie'), null);
});

test('admin writes need the same origin and the x-ew header', async () => {
  const c = w.cookie;
  const post = headers => worker.fetch(new Request(SITE + '/api/admin/suppress/add', { method: 'POST', headers: { cookie: c, 'content-type': 'application/json', ...headers }, body: JSON.stringify({ rows: [{ orgnr: '5591999001', reason: 'nej tack' }] }) }), env, {});
  assert.equal((await post({ origin: SITE })).status, 403, 'no x-ew header');
  assert.equal((await post({ origin: 'https://evil.example', 'x-ew': '1' })).status, 403, 'other origin');
  assert.equal(w.db.prepare('SELECT count(*) n FROM suppress').get().n, 0, 'nothing written');
  assert.equal((await post({ origin: SITE, 'x-ew': '1' })).status, 200, 'control: the right request works');
});

test('fail closed: no database or a short password = no admin at all', async () => {
  const noDb = { ...env, DB: undefined };
  let r = await get('/api/admin/leads', null, noDb);
  assert.equal(r.status, 503); assert.deepEqual(await r.json(), { error: 'Databasen är inte kopplad.' });
  r = await get('/admin', null, noDb);
  assert.equal(r.status, 503); const t = await r.text();
  assert.match(t, /Databasen är inte kopplad/); assert.ok(!/<form/i.test(t), 'no login form on the set-up page');

  for (const pw of ['', 'kort-11-tkn']) {
    const e = { ...env, ADMIN_PASSWORD: pw };
    r = await get('/api/admin/leads', sign(pw || 'x', Date.now() + 60000), e);
    assert.equal(r.status, 503, `password "${pw}"`); assert.deepEqual(await r.json(), { error: 'Lösenord saknas.' });
    r = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: pw }), headers: { origin: SITE } }), e, {});
    assert.equal(r.status, 503, 'no login with a short or missing password'); assert.equal(r.headers.get('set-cookie'), null);
    r = await get('/admin', null, e);
    assert.equal(r.status, 503); assert.match(await r.text(), /ADMIN_PASSWORD \(minst 12 tecken\)/);
  }
});

test('other paths: unknown admin pages redirect, unknown API paths are 404, errors say nothing about the inside', async () => {
  const r = await get('/admin/whatever');
  assert.equal(r.status, 302); assert.equal(r.headers.get('location'), SITE + '/admin');
  assert.equal((await get('/api/nothing-here')).status, 404);
  assert.equal((await get('/api/admin/nothing-here', w.cookie.split('=').slice(1).join('='))).status, 404);
  // A database fault inside an admin call: a plain 500 without the SQL or the stack.
  w.failOn(/FROM leads ORDER BY score/);
  const e = await get('/api/admin/leads', w.cookie.split('=').slice(1).join('='));
  w.failOn(null);
  assert.equal(e.status, 500);
  const body = await e.text();
  assert.deepEqual(JSON.parse(body), { error: 'Något gick fel på servern.' });
  assert.ok(w.errors.some(x => /D1 test failure/.test(x)), 'the real error is in the Worker log');
  // The page form of the same fault (the admin page reads login_fail? no: the session check is pure, so break the schema step).
  w.failOn(/FROM login_fail/);
  const p = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: PW }), headers: { origin: SITE } }), env, {});
  w.failOn(null);
  assert.equal(p.status, 500); assert.equal(await p.text(), 'Något gick fel på servern.');
  assert.equal(p.headers.get('set-cookie'), null, 'no session when the lockout check fails');
});
