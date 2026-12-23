// EW-TESTGAP (2026-12-23): small guards in the pure modules that no test reached before: the mail sender's own recipient
// check and set-up check, the fresh SCB check when SCB answers oddly, the stop reason for a closed company, the mail-host
// lookup's address-record branch, and the refill's off switch. Run: node --test tests/testgap-units.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as O from '../src/outreach.js';
import * as Q from '../src/sequence.js';
import * as MH from '../src/mailhost.js';
import * as R from '../src/refill.js';
import * as SUP from '../src/suppress.js';
import { ScbError, scbPage } from '../src/scb.js';

const ENV = { MAIL_API_KEY: 'k', MAIL_FROM: 'EnkelWebben <hej@enkelwebben.se>', MAIL_REPLY_TO: 'hej@enkelwebben.se', MAIL_API_URL: 'https://mail.test/send' };

test('mail sender: no sender without key, from or a valid reply-to', () => {
  assert.equal(O.mailSender({ ...ENV, MAIL_API_KEY: '' }), null);
  assert.equal(O.mailSender({ ...ENV, MAIL_FROM: 'EnkelWebben' }), null, 'from without an address');
  assert.equal(O.mailSender({ ...ENV, MAIL_REPLY_TO: 'inte en adress' }), null, 'the nej tack address must be real');
  assert.equal(O.mailSender({ ...ENV, MAIL_REPLY_TO: '' }), null);
  assert.equal(typeof O.mailSender(ENV), 'function');
});

test('mail sender: a bad recipient never reaches the mail service; service errors are thrown with the reason', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push(JSON.parse(init.body)); return new Response(JSON.stringify(calls.length === 2 ? { message: 'domain not verified' } : { id: 'abc' }), { status: calls.length === 2 ? 403 : 200 }); };
  try {
    const send = O.mailSender(ENV);
    for (const to of ['', 'info@', 'a b@x.se', 'x@y.se, z@w.se', '<x@y.se>', 'x@y']) {
      await assert.rejects(send({ to, subject: 's', body: 'b', messageId: '<m@x>' }), /ogiltig mottagare/, JSON.stringify(to));
    }
    assert.equal(calls.length, 0, 'nothing sent to a bad address');
    assert.deepEqual(await send({ to: 'info@salong.se', subject: 's', body: 'b', messageId: '<m@x>' }), { id: 'abc' });
    assert.equal(calls[0].headers['List-Unsubscribe'], '<mailto:hej@enkelwebben.se?subject=nej%20tack>');
    assert.equal(calls[0].reply_to, 'hej@enkelwebben.se');
    await assert.rejects(send({ to: 'info@salong.se', subject: 's', body: 'b', messageId: '<m@x>' }), /mail-API 403: domain not verified/);
  } finally { globalThis.fetch = realFetch; }
});

test('fresh SCB check: no key, no org.nr, empty or unreadable answers all mean "do not send" (ok !== true)', async () => {
  assert.deepEqual(await Q.scbFreshCheck({}, '5591000001'), { ok: null, reason: 'SCB-nyckel saknas: kan inte kontrollera spärr' });
  assert.deepEqual(await Q.scbFreshCheck({ SCB_API_KEY: 'k' }, '123'), { ok: null, reason: 'org.nr saknas' });
  const env = { SCB_API_KEY: 'k', SCB_API_BASE: 'https://scb.test' };
  assert.deepEqual(await Q.scbFreshCheck(env, '5591000001', async () => Response.json([])), { ok: null, reason: 'SCB gav inget svar' });
  assert.deepEqual(await Q.scbFreshCheck(env, '5591000001', async () => new Response('<html>', { status: 200 })), { ok: null, reason: 'SCB svarade inte (nät)' });
  assert.deepEqual(await Q.scbFreshCheck(env, '5591000001', async () => new Response('', { status: 500 })), { ok: null, reason: 'SCB svarade inte (500)' });
  const wp = async u => u.includes('/juridiskaenheter/') ? Response.json({ reklamSparrTyp: 1, epostSparrTyp: 1 }) : new Response('', { status: 503 });
  assert.deepEqual(await Q.scbFreshCheck(env, '5591000001', wp), { ok: null, reason: 'SCB svarade inte om arbetsställen (503)' });
  const gone = async u => u.includes('/juridiskaenheter/') ? Response.json({ reklamSparrTyp: 1, epostSparrTyp: 1, slutDat: '2026-11-30' }) : Response.json([]);
  assert.deepEqual(await Q.scbFreshCheck(env, '5591000001', gone), { ok: false, reason: 'företaget är avregistrerat' });
});

test('stop reasons: a company with any outcome gets no more mail', () => {
  for (const o of ['has_site', 'callback', 'email_info', 'no_contact']) assert.equal(Q.stopReason({ outcome: o }), 'avslutad: ' + o);
  assert.equal(Q.stopReason({}), null);
  const d = Q.decide({ outcome: 'callback', email: 'info@x.se' }, 0, { history: [], events: [], today: '2027-01-05', settings: {} });
  assert.deepEqual([d.send, d.final], [false, true]);
});

test('mail host lookup: address records, missing domain and a failing DNS service', async () => {
  const dns = map => async url => { const u = new URL(url); const r = map[u.searchParams.get('type')]; if (r instanceof Error) throw r; return Response.json(r); };
  assert.deepEqual(await MH.lookup('salong.se', { fetchFn: dns({ MX: { Status: 0 }, A: { Status: 0, Answer: [{ type: 1, data: '1.2.3.4' }] } }) }), { host: 'a' });
  assert.deepEqual(await MH.lookup('salong.se', { fetchFn: dns({ MX: { Status: 0 }, A: { Status: 0 }, AAAA: { Status: 0, Answer: [{ type: 28, data: '::1' }] } }) }), { host: 'a' });
  assert.deepEqual(await MH.lookup('salong.se', { fetchFn: dns({ MX: { Status: 0 }, A: { Status: 3 } }) }), { host: 'no_domain' });
  assert.deepEqual(await MH.lookup('salong.se', { fetchFn: dns({ MX: { Status: 0 }, A: { Status: 2 } }) }), { host: 'dns_fail' });
  const failA = await MH.lookup('salong.se', { fetchFn: dns({ MX: { Status: 0 }, A: new Error('down') }) });
  assert.equal(failA.host, null); assert.match(failA.error, /nät: down/);
  assert.deepEqual(await MH.lookup('', {}), { host: 'no_domain' });
  assert.deepEqual(await MH.lookup('localhost', {}), { host: 'no_domain' });
  assert.equal(MH.holdReason({ mail_host: 'none' }), MH.HOLD.none, 'without a clock any cached hold counts');
});

test('refill: switched off = idle; empty niche or group lists fall back to the defaults', () => {
  assert.deepEqual(R.nextAction(R.freshState(), { time: '01:00', unverified: 5 }, { ...R.REFILL_DEFAULTS, on: false }), { action: 'idle', why: 'avstängd' });
  const s = R.refillSettings({ niches: [], groups: 'x' });
  assert.deepEqual([s.niches, s.groups], [R.REFILL_DEFAULTS.niches, R.REFILL_DEFAULTS.groups]);
  assert.deepEqual(R.refillSettings(null).niches, R.REFILL_DEFAULTS.niches);
});

test('lasting list: domains that cannot be parsed are no key (never a block on everything)', () => {
  for (const bad of ['http://[::1', 'xn--', '...', 'a', 'http://', 'x@', 'exa mple.se']) assert.equal(SUP.normDomain(bad), null, bad);
  assert.equal(SUP.normDomain('https://www.Salong.se/om?x=1'), 'salong.se');
});

test('SCB page: kommun codes are checked before anything is fetched', async () => {
  const env = { SCB_API_KEY: 'k' };
  const nofetch = async () => { throw new Error('fetched'); };
  await assert.rejects(scbPage(env, { sni: '96210', kommuner: { abc: 'X', 12: 'Y' } }, { fetch: nofetch }), e => e instanceof ScbError && e.status === 400 && /fyra siffror/.test(e.message));
  await assert.rejects(scbPage(env, { sni: '96210', kommun: '21' }, { fetch: nofetch }), e => e instanceof ScbError && e.status === 400);
  await assert.rejects(scbPage({}, { sni: '96210', kommun: '2180' }, { fetch: nofetch }), e => e instanceof ScbError && e.status === 503);
  await assert.rejects(scbPage(env, { sni: '96210', kommun: '2180' }, { fetch: async () => new Response('', { status: 403 }) }), e => e instanceof ScbError && /får använda API:t/.test(e.message));
});
