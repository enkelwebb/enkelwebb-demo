// Review of EW-GATE-ISOLATE (23261f5, run 0336): the per-isolate cache in gateListRows must give exactly what staticGate gives
// for the same row and lists (staticGate itself is checked against the code as at 796b588 in tests/gate-isolate.test.mjs).
// Cases the main test does not make on purpose: many rows sharing one id in the same list and across lists (an id is only a
// slot, a hit needs all seven own fields ===), odd org.nr forms around the tenDigits shortcut, and lists that change between
// requests in every combination (nej tack by org/domain/site, block by domain/name, already mailed, clock).
// Made-up companies; no network. Run: node --test tests/gate-isolate-review.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Q from '../src/sequence.js';
import * as S from '../src/suppress.js';

let seed = 1;
// Math.imul: a plain * loses low bits past 2^53, so the sequence looped after 10 466 steps (S-TEST-RNG-LOWBITS).
const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 2147483648; };
const pick = a => a[Math.floor(rnd() * a.length)];
const ORG = ['5591234567', '9691234567', '0000000000', '+5591234567', '5591234567\n', ' 5591234567', '５５９１２３４５６７', 5591234567, -0, 0, NaN,
  null, undefined, '', '559123-4567', '165591234567', 'SE559123456701', '55912345678', '5501234567', '٥٥٩١٢٣٤٥٦٧', '5591234567​', true];
const EMAIL = ['info@a.se', 'INFO@A.SE', ' info@a.se ', 'info@held.se', 'info@sub.held.se', 'İnfo@a.se', 'info@nej.se', 'info@xn--frisr-qua.se',
  'info@frisör.se', 'info@www.a.se', 'anna@a.se', 'anna.svensson@a.se', 'info@a', '', null, undefined, 0, NaN, 'info@a.se\n', 'x@y@z.se',
  'hej@contacted.se', 'info+nej@nej.se', 'info@NEJ.se.', 'info@a.se '];
const SITE = ['https://a.se', 'https://nej.se/', 'nej.se', 'www.nej.se', 'https://www.facebook.com/x', null, '', undefined, 0, NaN, 'https://sub.nej.se',
  'https://linktr.ee/x', 'HTTPS://NEJ.SE', 'not a url', 42];
const NAME = ['Salong A AB', 'EKA Solceller AB', 'Aurora Event AB', null, '', undefined, 0, NaN, 'SALONG HELD', 'Kabel-TV AB', 'Hår & Event'];
const KIND = ['salon', 'trades', 'beauty', 'plumbing', null, undefined, '', 'other', NaN, 0];
const COLS = ['id', ...Q.GATE_FIELDS];
const lead = id => ({ id, source: pick(['scb', 'scb', 'scb', 'SCB', null, undefined, '', NaN]), emailed: pick([null, null, 0, '']), email_ok: 0,
  interested: 0, ordered: 0, do_not_call: pick([0, null]), chain: pick([0, 0, null, undefined, '', false, NaN, -0]), wrong_reason: null, outcome: null,
  web_status: pick(['none', 'none', 'social', 'parked', 'ok']), org_nr: pick(ORG), email: pick(EMAIL), website: pick(SITE), kind: pick(KIND),
  name: pick(NAME), norm_name: pick(['salong a', 'salong held', null, '', undefined]), mail_host: pick(['mx', null, 'none', undefined]),
  mail_host_at: pick(['2026-12-23 10:00:00', null, 'garbage']) });
function ctx(k) {
  const supp = [];
  if (k & 1) supp.push({ kind: 'org', key: '5591234567' });
  if (k & 2) supp.push({ kind: 'domain', key: 'nej.se' });
  if (k & 4) supp.push({ kind: 'domain', key: 'a.se' });
  const block = [];
  if (k & 8) block.push({ kind: 'domain', pattern: 'held.se' });
  if (k & 16) block.push({ kind: 'name', pattern: 'salong a' });
  return { blocklist: Object.freeze([...block, ...S.asGate(supp)]), contacted: new Set(k & 32 ? ['5591234567', 'hej@contacted.se'] : []),
    now: k & 64 ? undefined : new Date('2026-12-24T03:00:00Z') };
}
// What gateLeadRows puts in r.gate (false where it leaves the field out), worked out with no cache.
const fresh = (a, c) => { const r = {}; COLS.forEach((k, i) => { r[k] = a[i]; }); Q.gateLeadRows([r], c); return 'gate' in r ? r.gate : false; };

test('many rows per id, odd values, lists changing every request: the cache gives staticGate\'s answer', () => {
  seed = 42;
  Q.ownCache.clear();
  const pool = Array.from({ length: 300 }, (_, i) => lead(i % 100));   // three rows per id, in the same list
  let compared = 0, mailable = 0;
  for (let req = 0; req < 150; req++) {
    for (let c = 0; c < 40; c++) {
      const i = Math.floor(rnd() * pool.length);
      const f = pick(['org_nr', 'email', 'website', 'name', 'kind', 'chain', 'source', 'norm_name']);
      pool[i][f] = lead(0)[f];
    }
    if (rnd() < 0.3) pool.reverse();
    const c = ctx(Math.floor(rnd() * 128));
    const rows = pool.map(l => COLS.map(k => l[k]));
    const got = Q.gateListRows(COLS, rows.map(a => a.slice()), c);
    for (let j = 0; j < rows.length; j++) {
      const want = fresh(rows[j], c);
      assert.equal(got[j], want, `request ${req} row ${j}`);
      if (want === null) mailable++;
      compared++;
    }
  }
  assert.equal(compared, 45000);
  assert.ok(mailable > 500, 'some rows really were mailable: ' + mailable);
});

test('the tenDigits shortcut: orgTen gives the old answer for every odd org.nr form', () => {
  const oldOrgTen = v => {
    const s = String(v == null ? '' : v).trim(), d = s.replace(/\D/g, '');
    if (d.length === 12 && /^se/i.test(s) && d.endsWith('01')) return d.slice(0, 10);
    return d.length === 12 && d.startsWith('16') ? d.slice(2) : d;
  };
  for (const v of ORG) assert.equal(S.orgTen(v), oldOrgTen(v), JSON.stringify(String(v)));
  assert.equal(S.tenDigits('５５９１２３４５６７'), false);
  assert.equal(S.tenDigits('٥٥٩١٢٣٤٥٦٧'), false);
  assert.equal(S.tenDigits('+559123456'), false);
});

test('a kept mailable company is held the moment a nej tack, block or sent mail for it appears', () => {
  Q.ownCache.clear();
  const ok = { id: 12, source: 'scb', emailed: null, email_ok: 0, interested: 0, ordered: 0, do_not_call: 0, chain: 0, wrong_reason: null, outcome: null,
    web_status: 'none', org_nr: '559123-4567', email: ' INFO@Sub.A.se ', website: 'https://www.site-a.se/', kind: 'salon', name: 'Salong A AB',
    norm_name: 'salong a', mail_host: 'mx', mail_host_at: '2026-12-23 10:00:00' };
  const run = c => Q.gateListRows(COLS, [COLS.map(k => ok[k])], c)[0];
  const c0 = ctx(0);
  assert.equal(run(c0), null);
  assert.equal(run(c0), null, 'kept');
  const add = rows => ({ ...c0, blocklist: Object.freeze(S.asGate(rows)) });
  assert.equal(run(add([{ kind: 'org', key: '5591234567' }])), 'nej tack sparat (org.nr)');
  assert.equal(run(add([{ kind: 'domain', key: 'a.se' }])), 'nej tack sparat (domän)');
  assert.equal(run(add([{ kind: 'domain', key: 'site-a.se' }])), 'nej tack sparat (hemsida)');
  assert.equal(run({ ...c0, blocklist: Object.freeze([{ kind: 'domain', pattern: 'a.se' }]) }), 'spärrad domän');
  assert.equal(run({ ...c0, contacted: new Set(['5591234567']) }), 'företaget har redan fått mejl');
  assert.equal(run({ ...c0, contacted: new Set(['info@sub.a.se']) }), 'företaget har redan fått mejl');
  assert.equal(run(c0), null, 'and free again when the list is');
});
