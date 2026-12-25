// EW-GATE-CPU (2026-12-23): the send gate (sequence.js staticGate) costs less CPU and gives exactly the same answers.
// The admin's lead list runs it for up to 5 000 rows in one request on Workers Free (10 ms CPU per request [assumption:
// the plan; vault note projects/enkelwebben/sec-d-2026-12-23.md]). At 6219e2f that took about 22 ms cold at 5 000 leads.
// What changed: fold in one pass, personalAddress with Sets, the gate list's lookup read in place, normDomain's fast path
// in one regex, and the e-mail domain taken straight from a plain address. Each old function is copied below word for
// word as at 6219e2f (only the shared lists are read from the source), and every path is compared old against new:
// a matrix of more than 2 000 gate cases, random and odd leads, every BMP character, and long texts against slow regexes.
// Made-up companies; no network.
// Run: node --test tests/gate-cpu.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Q from '../src/sequence.js';
import * as O from '../src/outreach.js';
import * as S from '../src/suppress.js';
import * as L from '../src/leads.js';
import * as MH from '../src/mailhost.js';
import { seededRnd } from './seeded-rnd.mjs';

// ---- the old code (6219e2f), word for word ----
const oldFold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' och ').replace(/[^a-z0-9]+/g, ' ').trim();

const OLD_GENERIC = new RegExp('^(' + [...Q.GENERIC_WORDS].join('|') + ')$', 'i');
function oldFirstNameAddress(parts) {
  const first = parts[0] ? parts[0].replace(/\d+/g, '') : '', all = parts.join('');
  if (!first || Q.WORK_WORD.test(all)) return false;
  return Q.FIRST_NAMES.some(n => first === n || (n.length > 3 && first.startsWith(n)));
}
function oldPersonalAddress(email) {
  const local = String(email || '').split('@')[0].toLowerCase();
  const parts = local.split(/[._-]/).filter(Boolean);
  if (!parts.some(p => OLD_GENERIC.test(p)) && oldFirstNameAddress(parts)) return true;
  return parts.length === 2 && parts.every(p => /^[a-zåäöéü]{2,}$/.test(p)) && !parts.some(p => OLD_GENERIC.test(p));
}

const lastBreak = s => { for (let i = s.length - 1; i >= 0; i--) { const c = s.charCodeAt(i); if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) return i; } return -1; };
const cutFrom = (s, signs) => { for (let i = lastBreak(s) + 1; i < s.length; i++) if (signs.includes(s[i])) return s.slice(0, i); return s; };
const trimRun = (s, ch) => { let e = s.length; while (e && s[e - 1] === ch) e--; return s.slice(0, e); };
const PLAIN_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z0-9-]{2,}$/;
function oldNormDomain(v) {
  let s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return null;
  if (s.includes('@')) s = s.slice(s.lastIndexOf('@') + 1);
  let h = s.startsWith('https://') ? s.slice(8) : s.startsWith('http://') ? s.slice(7) : s;
  const cut = h.search(/[/?#]/);
  if (cut >= 0) h = h.slice(0, cut);
  if (PLAIN_HOST.test(h) && !h.includes('xn--')) {
    if (h.startsWith('www.')) h = h.slice(4);
    return PLAIN_HOST.test(h) ? h : null;
  }
  s = trimRun(cutFrom(s.replace(/^[a-z][a-z0-9+.-]*:\/\//, ''), '/?#').replace(/:\d+$/, ''), '.');
  if (!s || /[\s@<>"'`,;()\\]/.test(s)) return null;
  if (!/^[a-z0-9.-]+$/.test(s) || s.includes('xn--')) { try { s = new URL('http://' + s).hostname; } catch { return null; } }
  s = trimRun(s, '.').replace(/^www\./, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z0-9-]{2,}$/.test(s) ? s : null;
}
const oldMailDomain = v => {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return oldNormDomain(s) || (s.includes('@') ? trimRun(s.slice(s.lastIndexOf('@') + 1), '.') || null : null);
};
const isPlatform = S.isPlatformHost, isFree = S.isFreeHost;   // unchanged
const oldOwnKeyUnder = (set, d) => { if (d && d.length > 253) return false; for (let x = d; x; x = x.includes('.') ? x.slice(x.indexOf('.') + 1) : '') if (set.has(x) && !isPlatform(x)) return true; return false; };
function oldSuppressMatcher(list) {
  const orgs = new Set(), doms = new Set();
  for (const r of list || []) { if (r.kind === 'org') orgs.add(r.key); else if (r.kind === 'domain') doms.add(r.key); }
  if (!orgs.size && !doms.size) return () => null;
  return lead => {
    if (orgs.size) {
      const ten = S.orgTen(lead && (lead.org_nr ?? lead.orgNr ?? lead.orgnr));
      if (orgs.has(ten) && ten.length === 10 && L.isLegalEntityNr(ten)) return 'org';
    }
    if (!doms.size) return null;
    if (oldOwnKeyUnder(doms, oldMailDomain(lead && (lead.email ?? lead.epost)))) return 'domain';
    const site = lead && lead.website ? oldNormDomain(lead.website) : null;
    return site && oldOwnKeyUnder(doms, site) && !isPlatform(site) && !isFree(site) ? 'site' : null;
  };
}

const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
const SUPP_WHY = { org: 'nej tack sparat (org.nr)', domain: 'nej tack sparat (domän)', site: 'nej tack sparat (hemsida)' };
function oldCompileGate(list) {
  const dom = new Map(), name = new Map();
  list.forEach((b, i) => {
    if (b.kind === 'domain' && !dom.has(b.pattern)) dom.set(b.pattern, i);
    else if (b.kind === 'name' && !name.has(b.pattern)) name.set(b.pattern, i);
  });
  return { dom, name, supp: oldSuppressMatcher(S.fromGate(list)) };
}
function oldBlocked(lead, blocklist) {
  const email = String(lead.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return 'ogiltig e-post';
  const dom = email.split('@')[1];
  const g = oldCompileGate(Array.isArray(blocklist) ? blocklist : []);
  let first = Infinity, hit = null;
  for (let x = dom; x; x = x.includes('.') ? x.slice(x.indexOf('.') + 1) : '') {
    const i = g.dom.get(x);
    if (i !== undefined && i < first) { first = i; hit = 'spärrad domän'; }
  }
  const n = lead.norm_name ? g.name.get(lead.norm_name) : undefined;
  if (n !== undefined && n < first) hit = 'spärrat namn';
  if (hit) return hit;
  const why = g.supp({ org_nr: lead.org_nr, email, website: lead.website });
  return why ? SUPP_WHY[why] : null;
}
// wrongTrade's only change is fold (compared on its own below) and match -> exec, so the new one stands in here.
function oldStaticGate(lead, ctx = {}) {
  if (lead.source !== 'scb') return 'inte från SCB:s register (ingen registrerad företagsadress)';
  const org = String(lead.org_nr || '').replace(/\D/g, '').slice(-10);
  if (!L.isLegalEntityNr(org)) return 'inte en juridisk person (enskild firma)';
  if (!['5', '9'].includes(org[0])) return 'inte AB, HB eller KB';
  if (!lead.email) return 'ingen e-post';
  if (oldPersonalAddress(lead.email)) return 'personlig e-postadress (bara allmänna företagsadresser)';
  const b = oldBlocked(lead, ctx.blocklist || []);
  if (b) return b;
  const email = String(lead.email).trim().toLowerCase();
  if ((ctx.step || 0) === 0 && ctx.contacted && (ctx.contacted.has(org) || ctx.contacted.has(email))) return 'företaget har redan fått mejl';
  if (Number(lead.chain)) return 'kedja';
  if (L.wrongTrade(lead)) return 'namnet tyder på annan bransch';
  const mh = MH.holdReason(lead, ctx.now);
  if (mh) return mh;
  return null;
}

// ---- helpers ----
function org(i, pre = '559') {
  const base = pre + String(100000 + (i % 900000)).padStart(6, '0');
  let s = 0; for (let k = 0; k < 9; k++) { const d = +base[k] * (k % 2 ? 1 : 2); s += d > 9 ? d - 9 : d; }
  return base + ((10 - s % 10) % 10);
}
// Math.imul: a plain * loses low bits past 2^53, so the sequence looped after a few hundred to 10 466 steps; high bits (>>> 16), the low ones repeat fast (S-TEST-RNG-LOWBITS).
const rnd = seededRnd(20261223);   // tests/seeded-rnd.mjs: same draws as before for n up to 32768, 30 bits above
const pick = a => a[rnd(a.length)];
const randText = (pool, max) => { let s = ''; const n = rnd(max + 1); for (let i = 0; i < n; i++) s += pick(pool); return s; };
const show = v => JSON.stringify(v, (k, x) => typeof x === 'string' && x.length > 120 ? x.slice(0, 120) + '...' : x);

// ---- the tests ----
test('fold: same answer for every BMP character, alone and in text, and for 200 000 random texts', () => {
  let n = 0;
  const same = s => { assert.equal(L.fold(s), oldFold(s), show(s)); n++; };
  for (let c = 0; c < 0x10000; c++) { const ch = String.fromCharCode(c); same(ch); same('a' + ch + 'b'); same(ch + ch + ' x&' + ch); }
  const pool = ['a', 'z', '0', '9', ' ', '&', '-', '.', 'å', 'ä', 'ö', 'Å', 'Ä', 'Ö', 'é', 'É', 'ü', 'ß', 'ø', 'æ', '́', '̈', '̣', '᷀',
    'İ', 'ı', 'Σ', 'ς', 'Å', 'K', '가', '😀', '\ud800', '\udc00', 'ǅ', 'ﬁ', '̈́', 'ཱི', '\t', '\n', ' ', 'A', 'Z', 'Salong', 'VVS'];
  for (let i = 0; i < 200000; i++) same(randText(pool, 14));
  for (const v of [null, undefined, 0, 1, false, '', 'Salong & Co AB', 'Hårstudio Ängen AB', 'VVS & Kyla', 'Maskinfrisören AB', '  & ', 'a&&b', 'Ånge Måleri', { toString: () => 'Obj&Ö' }]) same(v);
  assert.ok(n > 390000, `${n} cases`);
});

test('the generic words: a Set gives the same answer as the old /^(...)$/i regex on lower-case parts', () => {
  // The parts come from toLowerCase(), so every code unit in them is already lower case ...
  for (let c = 0; c < 0x10000; c++) for (const u of String.fromCharCode(c).toLowerCase()) assert.equal(u.toLowerCase(), u, 'U+' + c.toString(16));
  // ... and no lower-case code unit matches a letter of the words case-insensitively unless it is that letter.
  const letters = new Set([...Q.GENERIC_WORDS].join(''));
  for (const t of letters) {
    const re = new RegExp('^' + t + '$', 'i');
    for (let c = 0; c < 0x10000; c++) { const ch = String.fromCharCode(c); if (ch.toLowerCase() === ch && re.test(ch)) assert.equal(ch, t, `U+${c.toString(16)} matches ${t}`); }
  }
  for (const w of Q.GENERIC_WORDS) { assert.ok(OLD_GENERIC.test(w)); assert.equal(Q.personalAddress(w + '@x.se'), false); }
});

test('personalAddress: same answer for the fixed cases and 100 000 random addresses', () => {
  const fixed = ['anna.svensson@salong.se', 'per_olsson@x.se', 'karin-lund@gmail.com', 'annasvensson@gmail.com', 'anna.svensson1@gmail.com', 'anna@salong.se',
    'peter72@hotmail.com', 'johansson.exempel@x.se', 'mariashar@gmail.com', 'peters.maleri@x.se', 'kentsror@x.se', 'jan.info@x.se', 'elinstallation@x.se',
    'exempelab@gmail.com', 'info@salong.se', 'salong.ett@gmail.com', 'hej@x.se', 'bokning.gavle@x.se', 'annasalong@gmail.com', 'kontakt-el@x.se', '', null, undefined,
    '@x.se', 'a@b@c.se', '...@x.se', 'ANNA.SVENSSON@X.SE', 'İnfo@x.se', 'anna..svensson@x.se', '-anna-@x.se', 'anna', 'torbjörn@x.se', 'torbjörnsson@x.se', 'Kristina.Öberg@x.se',
    'kristinaoberg@x.se', 'albi@x.se', 'albin@x.se', 'albinsalong@x.se', 'ab.cd@x.se', 'åsa.öberg@x.se', 'a1.b2@x.se', '123@x.se', 'info.anna@x.se', 'anna.info@x.se', 0, 12345];
  for (const e of fixed) assert.equal(Q.personalAddress(e), oldPersonalAddress(e), show(e));
  const pool = [...Q.FIRST_NAMES.slice(0, 40), 'info', 'kontakt', 'salong', 'el', 'ab', 'hb', 'vvs', 'svensson', 'öberg', 'lund', 'x', 'q', '7', '72', '.', '_', '-', '..', '@',
    'A', 'Ö', 'É', 'ü', 'İ', 'ß', 'service', 'hair', 'kyl', 'måleri', 'company', ' ', 'torbjörn', 'kristinasson', 'mattiasson', 'johan', 'joh'];
  let pos = 0;
  for (let i = 0; i < 100000; i++) { const e = randText(pool, 5) + (rnd(4) ? '@' + pick(['x.se', 'gmail.com', 'firma.se', '']) : ''); const a = Q.personalAddress(e); assert.equal(a, oldPersonalAddress(e), show(e)); if (a) pos++; }
  assert.ok(pos > 5000 && pos < 95000, `both answers are common in the random set (${pos} personal)`);
});

test('normDomain: same answer for the fixed cases and 100 000 random inputs', () => {
  const fixed = [null, undefined, '', ' ', 'firma.se', 'FIRMA.SE', ' www.firma.se ', 'www.www.firma.se', 'www.se', 'www.', 'www.x', 'www.x.s', 'www.x.se', 'www..se',
    'https://www.firma.se/x?y#z', 'http://firma.se:8080/', 'https://firma.se.', 'firma.se..', 'ftp://firma.se', 'HTTPS://Firma.se', 'https://', 'http://https://x.se',
    'info@firma.se', 'a@b@firma.se', 'https://user@firma.se/', 'https://x.se/@anna', 'frisör.se', 'https://www.frisör.se/', 'xn--frisr-mua.se', 'www.xn--frisr-mua.se',
    'shop_x.firma.se', 'firma', '-firma.se', 'firma-.se', 'a..b.se', '.firma.se', 'firma.s', 'firma.se/', 'firma.se?x', 'firma.se#x', '//firma.se', 'https:/firma.se',
    'https//firma.se', 'firma.se:80', '[::1]', '127.0.0.1', 'linktr.ee/anna', 'mailto:info@firma.se', 'firma.se\t', 'fir ma.se', 'xn--.se', 'https://www.xn--', 'ÅÄÖ.SE',
    'https://www.se', 'https://www.se/', 'http://www.www.se', 'httpS://www.a.se', 'https://https://a.se', 'https:///a.se', 'a@', '@', 'a@www.se', 'x@www.a.se', 'é.fr'];
  for (const v of fixed) assert.equal(S.normDomain(v), oldNormDomain(v), show(v));
  const parts = ['a', 'b', 'z9', '-', '.', '..', 'www.', 'www', 'xn--', 'se', '.se', '.com', 'ö', 'É', '_', '@', ':', ':80', '/', '//', '?', '#', 'http://', 'https://',
    'ftp://', 'HTTP://', ' ', '\t', ',', ';', '(', '"', "'", '`', '\\', '<', '%', '+', '[', ']', '1', '0', '\n'];
  for (let k = 0; k < 100000; k++) {
    let v = randText(parts, 8);
    if (k % 3 === 0) v = pick(['', 'https://', 'http://', 'x@', 'https://www.', 'www.']) + v + pick(['.se', '.com', '/x', '', '.']);
    assert.equal(S.normDomain(v), oldNormDomain(v), show(v));
  }
});

// The sec-d-c matrix, every lead also through staticGate with every context.
const KEYS = [{ kind: 'org', key: '5591234567' }, { kind: 'org', key: org(3) }, { kind: 'domain', key: 'firma.se' }, { kind: 'domain', key: 'xn--frisr-mua.se' },
  { kind: 'domain', key: 'salongx.wixsite.com' }, { kind: 'domain', key: 'linktr.ee' }, { kind: 'domain', key: 'gmail.com' }, { kind: 'domain', key: 'nej.firma2.se' },
  { kind: 'domain', key: 'shop_x.firma3.se' }, { kind: 'domain', key: 'se' }, { kind: 'other', key: 'firma4.se' }, { kind: 'domain', key: 'www.se' }];
const BLOCK = [{ pattern: 'kedja.se', kind: 'domain' }, { pattern: 'salong kedjan', kind: 'name' }, { pattern: 'firma.se', kind: 'domain' }, { pattern: 'salong a', kind: 'name' },
  { pattern: 'sub.kedja2.se', kind: 'domain' }, { pattern: 'kedja.se', kind: 'domain' }];
const ORGS = [null, '', '5591234567', '559123-4567', '16559123-4567', 'SE559123456701', org(3), org(4), '8001011234', '5591234567x', org(5, '969'), org(6, '769'), 5591234567];
const MAILS = [null, '', 'info@firma.se', 'INFO@Firma.SE', ' info@www.firma.se ', 'a@sub.firma.se', 'info@frisör.se', 'info@xn--frisr-mua.se', 'salong@gmail.com',
  'info@kedja.se', 'x@a.kedja.se', 'x@kedja2.se', 'x@b.sub.kedja2.se', 'x@shop_x.firma3.se', 'x@nej.firma2.se', 'x@firma2.se', 'bad address', 'x@firma4.se', 'x@y.se',
  'anna.svensson@firma.se', 'anna@gmail.com', 'kontakt-el@y.se', 'a"b@x.se', 'x@www.se', 'info@www.salong.se'];
const SITES = [null, '', 'https://www.firma.se/x', 'http://salongx.wixsite.com/salong', 'https://wixsite.com/', 'https://linktr.ee/anna', 'frisör.se', 'https://nej.firma2.se',
  'https://firma2.se', 'https://www.google.com/maps', 'https://x.y.se/', 'https://www.se/', 'HTTPS://WWW.Y.SE'];
const NAMES = [null, 'salong a', 'salong kedjan', 'annan'];
const PEOPLE = [[null, null], ['salon', 'Salong A AB'], ['plumbing', 'EKA Solceller AB'], ['salon', 'Aurora Event & Produktion AB'], ['trades', 'Säkerhet & Larm AB'], ['painting', 'Måleri Öst AB']];

test('staticGate, blocked and the matcher: same answers as at 6219e2f over a matrix of more than 2 000 cases', () => {
  const now = new Date('2026-12-23T21:00:00Z');
  const lists = [[], KEYS, KEYS.slice(0, 2), KEYS.slice(2)];
  let n = 0, held = 0;
  for (const keys of lists) {
    const gate = [...BLOCK, ...S.asGate(keys)], frozen = Object.freeze([...gate]), m = S.suppressMatcher(keys), om = oldSuppressMatcher(keys);
    const contacted = new Set([org(4), 'x@y.se']);
    for (const o of ORGS) for (const e of MAILS) for (const w of SITES) {
      const [kind, name] = PEOPLE[n % PEOPLE.length];
      const lead = { source: n % 17 ? 'scb' : 'google', org_nr: o, email: e, website: w, norm_name: NAMES[n % NAMES.length], kind, name, chain: n % 23 === 0 ? 1 : 0,
        mail_host: ['none', 'mx', null, 'null_mx'][n % 4], mail_host_at: n % 3 ? '2026-12-20 10:00:00' : '2026-11-01 10:00:00' };
      assert.equal(m(lead), om(lead), 'matcher ' + show(lead));
      assert.equal(S.suppressedBy(lead, keys), keys.length ? om(lead) : null, 'suppressedBy ' + show(lead));
      const g = oldBlocked(lead, gate);
      assert.equal(O.blocked(lead, gate), g, 'blocked ' + show(lead));
      assert.equal(O.blocked(lead, frozen), g, 'blocked (frozen) ' + show(lead));
      for (const ctx of [{ blocklist: frozen, contacted, now }, { blocklist: gate, contacted, step: 1 }, {}, { blocklist: frozen }]) {
        const want = oldStaticGate(lead, ctx);
        assert.equal(Q.staticGate(lead, ctx), want, 'staticGate ' + show({ lead, ctx: Object.keys(ctx) }));
        if (want) held++;
      }
      n++;
    }
  }
  assert.ok(n > 2000, `${n} leads`);
  assert.ok(held > n && held < 4 * n, `held and passed both occur (${held} of ${4 * n})`);
});

test('staticGate: same answers for 30 000 random leads (mixed, odd and long values)', () => {
  const now = new Date('2026-12-23T21:00:00Z');
  const keys = [...KEYS, ...Array.from({ length: 300 }, (_, i) => i % 2 ? { kind: 'org', key: org(i) } : { kind: 'domain', key: `salong-${i}.se` })];
  const gate = Object.freeze([...BLOCK, ...S.asGate(keys)]);
  const mailParts = ['info', 'anna', 'svensson', 'salong', '.', '_', '-', '@', 'gmail.com', 'salong-2.se', 'salong-3.se', 'firma.se', 'www.', 'x', 'Ö', 'É', ' ', '"', 'xn--frisr-mua.se', 'frisör.se', '1', '+tag'];
  const siteParts = ['https://', 'http://', 'www.', 'salong-4.se', 'salong-5.se', 'firma.se', '/', '?x', '#', 'linktr.ee', 'frisör.se', ':80', '.', 'x', ' ', '@'];
  const nameParts = ['Salong', ' ', 'AB', 'Event', 'Produktion', 'Solceller', '&', 'Kamin', 'Hår', 'Ö', 'é', '́', 'kabel-tv', 'Invest', 'HOLDING', 'x', '😀'];
  const kinds = ['salon', 'beauty', 'barber', 'trades', 'plumbing', 'painting', 'other', undefined];
  let held = 0;
  for (let i = 0; i < 30000; i++) {
    const lead = { source: rnd(10) ? 'scb' : pick(['google', 'manual', undefined]), org_nr: rnd(5) ? org(rnd(600), pick(['559', '969', '559', '850', '769'])) : pick([null, '', 'SE' + org(1) + '01', '16' + org(2), 'x']),
      email: [() => randText(mailParts, 6), () => `info@salong-${rnd(600)}.se`, () => `salong${rnd(600)}@gmail.com`, () => pick(['', null])][rnd(20) ? rnd(3) : 3](),
      website: [() => randText(siteParts, 5), () => `https://www.salong-${rnd(600)}.se/`, () => ''][rnd(3)](), name: rnd(2) ? randText(nameParts, 6) : 'Salong Ett AB', kind: pick(kinds),
      norm_name: pick(['salong a', 'salong kedjan', 'x', undefined]), chain: rnd(30) ? 0 : 1, mail_host: pick(['none', 'mx', null, null, null, 'no_domain', 'a']),
      mail_host_at: pick(['2026-12-20 10:00:00', '2026-01-01 00:00:00', null]) };
    if (i % 1000 === 0) { lead.email = 'info@' + 'a.'.repeat(5000) + 'se'; lead.name = 'Salong '.repeat(3000); lead.website = 'https://' + 'www.'.repeat(3000) + 'x.se'; }
    const ctx = [{ blocklist: gate, contacted: new Set([org(7), 'info@firma.se']), now }, { blocklist: gate }, {}][i % 3];
    const want = oldStaticGate(lead, ctx);
    assert.equal(Q.staticGate(lead, ctx), want, show(lead));
    if (want) held++;
  }
  assert.ok(held > 1000 && held < 29000, `held and passed both occur (${held})`);
});

test('long texts stay fast (no slow regex): fold, personalAddress, normDomain and the gate on 100 000 signs', () => {
  const N = 100000;
  const texts = ['.'.repeat(N), '-'.repeat(N), 'a'.repeat(N), 'å'.repeat(N), '&'.repeat(N), 'www.'.repeat(N / 4), 'https://' + 'a'.repeat(N), '@'.repeat(N), '/'.repeat(N),
    'a.'.repeat(N / 2), 'a-'.repeat(N / 2) + '!', 'anna'.repeat(N / 4), 'é'.repeat(N / 2), 'https://' + '/'.repeat(N), 'x@' + 'a.'.repeat(N / 2), ' '.repeat(N) + 'a'];
  const list = Object.freeze([...BLOCK, ...S.asGate(KEYS)]);
  for (const t of texts) {
    const t0 = performance.now();
    L.fold(t); Q.personalAddress(t); Q.personalAddress(t + '@x.se'); S.normDomain(t); S.normDomain(t + '.se');
    Q.staticGate({ source: 'scb', org_nr: '5591234567', email: t, website: t, name: t, kind: 'salon', norm_name: t }, { blocklist: list });
    Q.staticGate({ source: 'scb', org_nr: '5591234567', email: 'info@' + t + '.se', website: 'https://' + t, name: t, kind: 'trades' }, { blocklist: list });
    const ms = performance.now() - t0;
    assert.ok(ms < 250, `${show(t.slice(0, 20))} x${t.length}: ${ms.toFixed(1)} ms`);
  }
});

test("the admin's lead list: 5 000 leads through the gate in one go, the same answers as before and far less CPU", () => {
  // Timing on this PC, warm (cold numbers: vault note). The bound only catches a big step back.
  const leads = Array.from({ length: 5000 }, (_, i) => ({ source: 'scb', org_nr: org(i), name: `Salong ${i} AB`, norm_name: `salong ${i}`, kind: i % 3 ? 'salon' : 'trades',
    email: i % 5 < 2 ? `salong${i}@gmail.com` : i % 5 === 2 ? `anna.svensson${i}@firma-${i}.se` : `info@salong-${i}.se`, website: i % 2 ? `https://www.salong-${i}.se/` : '' }));
  const keys = Array.from({ length: 300 }, (_, i) => i % 2 ? { kind: 'org', key: org(100000 + i) } : { kind: 'domain', key: `salong-${i * 7}.se` });
  const ctx = { blocklist: Object.freeze([...BLOCK, ...S.asGate(keys)]), contacted: new Set([org(9)]), now: new Date() };
  const want = leads.map(l => oldStaticGate(l, ctx));
  for (let r = 0; r < 3; r++) leads.forEach(l => Q.staticGate(l, ctx));
  const t0 = performance.now();
  const got = leads.map(l => Q.staticGate(l, ctx));
  const ms = performance.now() - t0;
  assert.deepEqual(got, want);
  console.log(`  5 000 leads x 300 keys, warm: ${ms.toFixed(1)} ms`);
  assert.ok(ms < 60, `${ms.toFixed(1)} ms`);
});
