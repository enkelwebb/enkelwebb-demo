// Mail-host check (src/mailhost.js, Atlas EW-MXGATE 2026-12-23): DNS over HTTPS answers -> hold or pass, the cache's age,
// and the send gate's reason. Fake DNS service, nothing goes to the net. Run: node tests/mailhost.test.mjs
import assert from 'node:assert/strict';
import * as MH from '../src/mailhost.js';
import * as Q from '../src/sequence.js';

let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }; const ok = (v, m) => { assert.ok(v, m); n++; };

// Fake DoH: zone = { 'name TYPE': json answer }; missing = NOERROR, no answer. Records every question and its headers.
function dns(zone, { throws = false, status = 200, body } = {}) {
  const asked = [];
  const fetchFn = async (url, init) => {
    const u = new URL(url);
    asked.push({ q: u.searchParams.get('name') + ' ' + u.searchParams.get('type'), host: u.host, accept: init && init.headers && init.headers.accept });
    if (throws) throw new Error('offline');
    if (body !== undefined) return new Response(body, { status });
    return Response.json(zone[u.searchParams.get('name') + ' ' + u.searchParams.get('type')] || { Status: 0 }, { status });
  };
  return { fetchFn, asked };
}
const mx = (...data) => ({ Status: 0, Answer: data.map(d => ({ type: 15, data: d })) });

// ---- domainOf ----
eq(MH.domainOf(' Info@Salong.SE '), 'salong.se');
eq(MH.domainOf('info@salong.se.'), 'salong.se', 'trailing dot');
eq(MH.domainOf('ingen-adress'), '');
eq(MH.domainOf(null), '');

// ---- lookup: what holds and what passes ----
let f = dns({ 'salong.se MX': mx('10 mx1.loopia.se.', '20 mx2.loopia.se.') });
eq(await MH.lookup('salong.se', f), { host: 'mx' }, 'MX found');
eq(f.asked.length, 1, 'one question when there is an MX');
eq(f.asked[0].host, 'cloudflare-dns.com', 'default DoH service');
eq(f.asked[0].accept, 'application/dns-json', 'JSON answer asked for');
f = dns({ 'cname.se MX': { Status: 0, Answer: [{ type: 5, data: 'alias.example.net.' }, { type: 15, data: '10 mx.example.net.' }] } });
eq(await MH.lookup('cname.se', f), { host: 'mx' }, 'MX behind a CNAME');
f = dns({ 'borta.se MX': { Status: 3 } });
eq(await MH.lookup('borta.se', f), { host: 'no_domain' }, 'NXDOMAIN');
eq(f.asked.length, 1, 'no A question after NXDOMAIN');
eq(await MH.lookup('nullmx.se', dns({ 'nullmx.se MX': mx('0 .') })), { host: 'null_mx' }, 'null MX (RFC 7505)');
eq(await MH.lookup('halv.se', dns({ 'halv.se MX': mx('0 .', '10 mx.halv.se.') })), { host: 'mx' }, 'a real exchange beside "." still takes mail');
f = dns({ 'webb.se A': { Status: 0, Answer: [{ type: 1, data: '192.0.2.1' }] } });
eq(await MH.lookup('webb.se', f), { host: 'a' }, 'only an A record = implicit MX (RFC 5321)');
eq(f.asked.map(a => a.q), ['webb.se MX', 'webb.se A']);
eq(await MH.lookup('v6.se', dns({ 'v6.se AAAA': { Status: 0, Answer: [{ type: 28, data: '2001:db8::1' }] } })), { host: 'a' }, 'only AAAA = implicit MX');
f = dns({});
eq(await MH.lookup('tom.se', f), { host: 'none' }, 'no MX, no A, no AAAA');
eq(f.asked.map(a => a.q), ['tom.se MX', 'tom.se A', 'tom.se AAAA']);
eq(await MH.lookup('trasig.se', dns({ 'trasig.se MX': { Status: 2 } })), { host: 'dns_fail' }, 'SERVFAIL = the domain is broken: wait');
eq(await MH.lookup('trasig2.se', dns({ 'trasig2.se A': { Status: 2 } })), { host: 'dns_fail' }, 'SERVFAIL on the A question too');

// ---- the DNS service itself fails: fail open (host null, with the error) ----
eq((await MH.lookup('x.se', dns({}, { throws: true }))).host, null, 'network error');
eq((await MH.lookup('x.se', dns({}, { status: 503, body: 'down' }))).host, null, 'HTTP 503');
eq((await MH.lookup('x.se', dns({}, { body: '<html>' }))).host, null, 'not JSON');
eq((await MH.lookup('x.se', dns({}, { body: '{"foo":1}' }))).host, null, 'no Status');
eq((await MH.lookup('x.se', dns({ 'x.se MX': { Status: 5 } }))).host, null, 'REFUSED = the service, not the domain');
ok((await MH.lookup('x.se', dns({}, { throws: true }))).error, 'the error is given for the log');

// ---- no lookup needed ----
f = dns({});
for (const d of ['gmail.com', 'hotmail.se', 'outlook.com', 'live.se', 'icloud.com', 'telia.com']) eq(await MH.lookup(d, f), { host: 'skip' }, d);
eq(await MH.lookup('provharet.invalid', f), { host: 'skip' }, 'special-use test names (rehearsal companies)');
eq(f.asked.length, 0, 'none of them asked');
eq(await MH.lookup('', f), { host: 'no_domain' }); eq(await MH.lookup('localhost', f), { host: 'no_domain' }, 'no dot');
eq((await MH.lookup('salong.se', { ...dns({ 'salong.se MX': mx('10 mx.salong.se.') }), base: 'https://dns.test/q' })).host, 'mx', 'base can be changed (local tests)');

// ---- the cache's age: found 30 days, held 7 ----
const now = new Date('2027-01-10T12:00:00Z');
const row = (mail_host, at) => ({ mail_host, mail_host_at: at });
eq(MH.holdReason(row('none', '2027-01-05 12:00:00'), now), MH.HOLD.none, '5 days old hold: holds');
eq(MH.holdReason(row('none', '2027-01-02 12:00:00'), now), null, '8 days old hold: look again');
eq(MH.holdReason(row('null_mx', '2027-01-09 00:00:00'), now), 'ingen e-postserver (domänen tar inte emot mejl)');
eq(MH.holdReason(row('no_domain', '2027-01-09 00:00:00'), now), 'ingen e-postserver (domänen finns inte)');
eq(MH.holdReason(row('none', '2026-01-01 00:00:00')), MH.HOLD.none, 'no now given (admin without time): any age holds');
eq(MH.holdReason(row('mx', '2027-01-09 00:00:00'), now), null, 'a mail server never holds');
eq(MH.holdReason({}, now), null); eq(MH.holdReason(null, now), null);
ok(MH.fresh(row('mx', '2026-12-15 12:00:00'), now), '26 days old MX: still trusted');
ok(!MH.fresh(row('mx', '2026-12-10 11:00:00'), now), '31 days old MX: look again');
ok(MH.fresh(row('a', '2027-01-10T11:00:00Z'), now), 'ISO time with Z');
ok(!MH.fresh(row('mx', null), now) && !MH.fresh(row('mx', 'nonsense'), now), 'missing or broken time: look again');

// ---- the send gate (sequence.js staticGate) shows the cached reason ----
const lead = (o = {}) => ({ id: 1, source: 'scb', org_nr: '5591234567', name: 'Salong Ett AB', email: 'info@salongett.se', kind: 'salon', ...o });
eq(Q.staticGate(lead()), null);
eq(Q.staticGate(lead({ mail_host: 'none', mail_host_at: '2027-01-09 00:00:00' }), { now }), 'ingen e-postserver (ingen MX- eller A-post)');
eq(Q.staticGate(lead({ mail_host: 'none', mail_host_at: '2026-12-01 00:00:00' }), { now }), null, 'an old hold is not trusted');
eq(Q.staticGate(lead({ mail_host: 'a', mail_host_at: '2027-01-09 00:00:00' }), { now }), null, 'A-only passes');
const d = Q.decide(lead({ mail_host: 'null_mx', mail_host_at: '2027-01-09 00:00:00' }), 0, { blocklist: [], contacted: new Set(), events: [], history: [], today: '2027-01-10', now, msg: { subject: 'x', body: 'Oliver Norr Wass enkelwebben.se nej tack SCB' } });
eq([d.send, d.reason], [false, 'ingen e-postserver (domänen tar inte emot mejl)'], 'decide passes now on to the gate');

console.log(`mailhost: ${n} checks ok`);
