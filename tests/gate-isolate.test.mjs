// EW-GATE-ISOLATE (2026-12-24): the admin's lead list (GET /api/admin/leads, sequence.js gateListRows) works the send gate out
// for up to 5 000 companies per request on Workers Free (10 ms CPU). What changed, and what this file checks:
//  1. staticGate is split into its own-text parts (ownStart, ownEnd) and its list part, same checks in the same order:
//     its answer is the old one for every lead and ctx (the code as at 796b588 is copied below word for word, only the
//     unchanged shared helpers are imported).
//  2. gateListRows builds each row as one object literal, and keeps the own-text answers per lead id for the next list in
//     the same isolate. An entry is used only while the row's own fields are the same values, and the parts it keeps read
//     nothing else (spied on below). Over many "requests" with leads, lists, contacted and the clock changing in between,
//     every answer equals the old code's on the same input: a new nej tack, block or sent mail holds at once.
//  3. Fail closed: a row with a missing or odd value never gets null (mailable) where the old gate held it; a list without
//     the block list or the "already mailed" set holds every row it would list (new: this path did not ask before).
//  4. Time: 5 000 rows stay far from quadratic, cold and with the kept answers.
// Made-up companies; no network. Run: node --test tests/gate-isolate.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Q from '../src/sequence.js';
import * as S from '../src/suppress.js';
import * as L from '../src/leads.js';
import { holdReason as mailHostHold } from '../src/mailhost.js';
import { readFileSync } from 'node:fs';
import { listRows } from './lead-list.mjs';

// The page's own rule for 'Nya att mejla' (admin.html firstMail), so "mailable" below means what the admin would list.
const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin code moved: ' + re); return m[0]; };
const firstMail = new Function(`${grab(/const EMAIL_RE = [^\r\n]*/)}
  ${grab(/const FIRST_WEB = [^\r\n]*/)}
  ${grab(/const firstMail = l => [\s\S]*?;\r?\n/)}
  return firstMail;`)();

// ---- the old code (796b588), word for word; unchanged helpers imported ----
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
const SUPP_WHY = { org: 'nej tack sparat (org.nr)', domain: 'nej tack sparat (domän)', site: 'nej tack sparat (hemsida)' };
const isPlatform = S.isPlatformHost, isFree = S.isFreeHost;
const trimRun = (s, ch) => { let e = s.length; while (e && s[e - 1] === ch) e--; return s.slice(0, e); };
const PLAIN_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z0-9-]{2,}$/;
const plainHost = h => !PLAIN_HOST.test(h) || h.includes('xn--') ? undefined
  : !h.startsWith('www.') ? h : h.indexOf('.', 4) > 0 ? h.slice(4) : null;
const mailDomain = v => {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return S.normDomain(s) || (s.includes('@') ? trimRun(s.slice(s.lastIndexOf('@') + 1), '.') || null : null);
};
function oldOrgTen(v) {
  const s = String(v == null ? '' : v).trim(), d = s.replace(/\D/g, '');
  if (d.length === 12 && /^se/i.test(s) && d.endsWith('01')) return d.slice(0, 10);
  return d.length === 12 && d.startsWith('16') ? d.slice(2) : d;
}
const ownKeyUnder = (set, d) => { if (d && d.length > 253) return false; for (let x = d, k; x; x = (k = x.indexOf('.')) < 0 ? '' : x.slice(k + 1)) if (set.has(x) && !isPlatform(x)) return true; return false; };
function oldGateMatcher(list) {
  const orgs = new Set(), doms = new Set();
  for (let i = 0, n = list ? list.length : 0; i < n; i++) {
    const b = list[i];
    if (b === undefined && !(i in list)) continue;
    if (b.kind === 'supp_org') orgs.add(b.pattern); else if (b.kind === 'supp_domain') doms.add(b.pattern);
  }
  if (!orgs.size && !doms.size) return () => null;
  const mailHost = e => {
    const s = String(e == null ? '' : e).trim().toLowerCase(), at = s.lastIndexOf('@');
    return (at >= 0 && plainHost(s.slice(at + 1))) || mailDomain(s);
  };
  return lead => {
    if (orgs.size) {
      const ten = oldOrgTen(lead && (lead.org_nr ?? lead.orgNr ?? lead.orgnr));
      if (orgs.has(ten) && ten.length === 10 && L.isLegalEntityNr(ten)) return 'org';
    }
    if (!doms.size) return null;
    if (ownKeyUnder(doms, mailHost(lead && (lead.email ?? lead.epost)))) return 'domain';
    const site = lead && lead.website ? S.normDomain(lead.website) : null;
    return site && ownKeyUnder(doms, site) && !isPlatform(site) && !isFree(site) ? 'site' : null;
  };
}
function compileGate(list) {
  const dom = new Map(), name = new Map();
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (b === undefined && !(i in list)) continue;
    if (b.kind === 'domain') { if (!dom.has(b.pattern)) dom.set(b.pattern, i); }
    else if (b.kind === 'name' && !name.has(b.pattern)) name.set(b.pattern, i);
  }
  return { dom, name, supp: oldGateMatcher(list) };
}
function oldBlockedEmail(lead, blocklist, email) {
  if (!EMAIL_RE.test(email)) return 'ogiltig e-post';
  const dom = email.slice(email.indexOf('@') + 1);
  const g = compileGate(Array.isArray(blocklist) ? blocklist : []);
  let first = Infinity, hit = null;
  if (g.dom.size) for (let x = dom, k; x; x = (k = x.indexOf('.')) < 0 ? '' : x.slice(k + 1)) {
    const i = g.dom.get(x);
    if (i !== undefined && i < first) { first = i; hit = 'spärrad domän'; }
  }
  const n = lead.norm_name ? g.name.get(lead.norm_name) : undefined;
  if (n !== undefined && n < first) hit = 'spärrat namn';
  if (hit) return hit;
  const why = g.supp({ org_nr: lead.org_nr, email, website: lead.website });
  return why ? SUPP_WHY[why] : null;
}
const NO_LIST = Object.freeze([]);
function oldStaticGate(lead, ctx = {}) {
  if (lead.source !== 'scb') return 'inte från SCB:s register (ingen registrerad företagsadress)';
  const org = String(lead.org_nr || '').replace(/\D/g, '').slice(-10);
  if (org.length !== 10 || !(Number(org[2]) >= 2)) return 'inte en juridisk person (enskild firma)';
  if (org[0] !== '5' && org[0] !== '9') return 'inte AB, HB eller KB';
  if (!lead.email) return 'ingen e-post';
  if (Q.personalAddress(lead.email)) return 'personlig e-postadress (bara allmänna företagsadresser)';
  const email = String(lead.email).trim().toLowerCase();
  const b = oldBlockedEmail(lead, ctx.blocklist || NO_LIST, email);
  if (b) return b;
  if ((ctx.step || 0) === 0 && ctx.contacted && (ctx.contacted.has(org) || ctx.contacted.has(email))) return 'företaget har redan fått mejl';
  if (Q.flag(lead.chain)) return 'kedja';
  if (L.wrongTrade(lead)) return 'namnet tyder på annan bransch';
  const mh = mailHostHold(lead, ctx.now);
  if (mh) return mh;
  return null;
}
function oldGateListRows(cols, rows, ctx) {
  const at = Q.GATE_FIELDS.map(k => cols.indexOf(k));
  const out = new Array(rows.length);
  for (let j = 0; j < rows.length; j++) {
    const a = rows[j], r = {};
    for (let i = 0; i < at.length; i++) r[Q.GATE_FIELDS[i]] = a[at[i]];
    out[j] = Q.gateShown(r) ? oldStaticGate(r, ctx) : r.source !== 'scb' || r.emailed ? null : false;
  }
  return out;
}

// ---- made-up leads, with odd and missing values ----
let seed = 1;
// Math.imul: a plain * loses low bits past 2^53, so the sequence looped after 10 466 steps (S-TEST-RNG-LOWBITS).
const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 2147483648; };
const pick = a => a[Math.floor(rnd() * a.length)];
const luhn = base => { let s = 0; for (let j = 0; j < 9; j++) { const d = +base[j] * (j % 2 ? 1 : 2); s += d > 9 ? d - 9 : d; } return base + ((10 - s % 10) % 10); };
const ORGS = n => [luhn('559' + String(100000 + n).slice(-6)), luhn('969' + String(200000 + n).slice(-6)), '559' + String(1000000 + n).slice(-7),
  luhn('559' + String(300000 + n).slice(-6)).replace(/^(\d{6})/, '$1-'), '16' + luhn('559' + String(400000 + n).slice(-6)), 'SE' + luhn('559' + String(500000 + n).slice(-6)) + '01',
  luhn('850' + String(600000 + n).slice(-6)), luhn('769' + String(700000 + n).slice(-6)), luhn('551' + String(800000 + n).slice(-6)), 5590000000 + n, null, undefined, '', 'okänt',
  '559123', ' 5591234567 ', '５５９１２３４５６７',
  // An org.nr on makeCtx's nej list (odd i: 100000 + i * 3). Without it only ~22 of 4 000 leads could hit 'nej tack sparat (org.nr)':
  // 12 times in 120 000 with a fair generator; the old looping one gave 26 by chance (S-TEST-RNG-LOWBITS).
  luhn('559' + String(100000 + (2 * (n % 20) + 1) * 3).slice(-6))];
const EMAILS = n => [`info@firma-${n}.se`, `info@firma-${n % 7}.se`, `kontakt@held.se`, `bokning@sub.held.se`, `info@site-held.se`, `anna.svensson@firma-${n}.se`,
  `anna@firma-${n}.se`, `salong${n}@gmail.com`, ` INFO@Firma-${n}.SE `, `a"b@x${n}.se`, `info@frisör-${n}.se`, `info@www.firma-${n}.se`, 'info@x', '', null, undefined,
  0, `info@firma-${n}.se\n`, `hej@contacted-${n % 3}.se`, `info@nej-${n % 5}.se`, `info+tag@firma-${n}.se`, 'x@y@z.se'];
const SITES = n => [`https://www.firma-${n}.se/`, `firma-${n}.se`, 'https://linktr.ee/s' + n, null, '', undefined, 'https://site-held.se/x', `http://frisör-${n}.se`,
  'https://www.facebook.com/x' + n, `https://nej-${n % 5}.se`, 'not a url', 42];
const KINDS = ['salon', 'beauty', 'barber', 'trades', 'plumbing', 'painting', null, undefined, 'other', 'SALON', ''];
const NAMES = n => [`Salong ${n} AB`, `Elektriker Öberg ${n} AB`, `EKA Solceller ${n} AB`, `Aurora Event & Produktion ${n} AB`, `Kabel-TV Service ${n}`,
  `Säkerhetsbolaget ${n} AB`, `Hårstudio Ängen ${n}`, null, '', undefined, 'Salong 🙂 ' + n, `Rörjouren ${n} AB`, 'Salong Held AB'];
const FLAG = [0, 0, 0, 0, null, undefined, 1, '0', 'ja', '', ' ', false, true, 0];
const OFT_CLEAR = v => (rnd() < 0.8 ? pick([0, null, undefined]) : v);
const WEB = ['none', 'none', 'bokadirekt', 'booking', 'social', 'dead', 'parked', 'ok', 'possible', null, undefined, 'unchecked', 'NONE'];
const NOW = new Date('2026-12-24T03:00:00Z');
const MH = ['mx', 'mx', null, 'none', 'null_mx', 'no_domain', 'a', 'weird', undefined];
const MHA = ['2026-12-23 10:00:00', '2026-11-01 10:00:00', null, 'garbage', '2026-12-23T10:00:00Z', undefined];
function makeLead(n) {
  return { id: n, source: rnd() < 0.85 ? 'scb' : pick(['google', null, undefined, '', 'SCB']), emailed: rnd() < 0.85 ? pick([null, null, '', 0, undefined]) : pick(['2026-12-20', 1, 'ja']),
    email_ok: OFT_CLEAR(pick(FLAG)), interested: OFT_CLEAR(pick(FLAG)), ordered: OFT_CLEAR(pick(FLAG)), do_not_call: OFT_CLEAR(pick(FLAG)),
    chain: rnd() < 0.7 ? 0 : pick(FLAG), wrong_reason: OFT_CLEAR(pick(['has_site', '', ' '])), outcome: OFT_CLEAR(pick(['not_interested', ''])),
    web_status: pick(WEB), org_nr: pick(ORGS(n)), email: pick(EMAILS(n)), website: pick(SITES(n)), kind: pick(KINDS), name: pick(NAMES(n)),
    norm_name: rnd() < 0.1 ? 'salong held' : rnd() < 0.5 ? 'salong ' + n : pick([null, '', undefined, 'salong ' + (n % 9)]),
    mail_host: pick(MH), mail_host_at: pick(MHA) };
}
// Lists as gateList builds them (blocklist rows + suppress rows), and the "already mailed" set.
function makeCtx(n, k = 0) {
  const supp = [{ kind: 'domain', key: 'site-held.se' }, { kind: 'domain', key: 'linktr.ee' }, { kind: 'domain', key: 'gmail.com' }];
  for (let i = 0; i < 40 + k; i++) supp.push(i % 2 ? { kind: 'org', key: luhn('559' + String(100000 + i * 3).slice(-6)) } : { kind: 'domain', key: `nej-${i % 5}.se` });
  supp.push({ kind: 'org', key: luhn('969' + String(200000 + k).slice(-6)) }, { kind: 'domain', key: `firma-${k % 7}.se` });
  const block = [{ kind: 'domain', pattern: 'held.se' }, { kind: 'name', pattern: 'salong held' }, { kind: 'domain', pattern: `firma-${(k + 3) % 7}.se` }, { kind: 'name', pattern: 'salong ' + (k % 9) }];
  const contacted = new Set([luhn('559' + String(100000 + k).slice(-6)), `hej@contacted-${k % 3}.se`, `info@firma-${k}.se`]);
  return { blocklist: Object.freeze([...block, ...S.asGate(supp)]), contacted, now: k % 4 === 3 ? undefined : NOW };
}
const COLS = ['id', ...Q.GATE_FIELDS, 'score'];
const toRow = l => COLS.map(c => c === 'score' ? 50 : l[c]);

test('staticGate gives the old answer for every lead and ctx', () => {
  seed = 7;
  let n = 0;
  const seen = new Map();
  for (let k = 0; k < 6; k++) {
    const ctx = makeCtx(0, k);
    for (const c of [ctx, { ...ctx, step: 1 }, { ...ctx, contacted: undefined }, { ...ctx, blocklist: undefined }, {}]) {
      for (let i = 0; i < 4000; i++) {
        const l = makeLead(i);
        const want = oldStaticGate(l, c), got = Q.staticGate(l, c);
        assert.equal(got, want, `lead ${JSON.stringify(l)} k=${k}`);
        seen.set(want, (seen.get(want) || 0) + 1);
        n++;
      }
    }
  }
  // Every reason the gate gives, and "nothing stops it", came up many times.
  for (const why of ['inte från SCB:s register (ingen registrerad företagsadress)', 'inte en juridisk person (enskild firma)', 'inte AB, HB eller KB',
    'ingen e-post', 'personlig e-postadress (bara allmänna företagsadresser)', 'ogiltig e-post', 'spärrad domän', 'spärrat namn', 'nej tack sparat (org.nr)',
    'nej tack sparat (domän)', 'nej tack sparat (hemsida)', 'företaget har redan fått mejl', 'kedja', 'namnet tyder på annan bransch',
    'ingen e-postserver (ingen MX- eller A-post)', null]) assert.ok((seen.get(why) || 0) >= 20, `${why}: ${seen.get(why) || 0}`);
  assert.equal(n, 120000);
});

test('gateListRows over many requests: same answers as the old code, kept answers never stale', () => {
  seed = 11;
  Q.ownCache.clear();
  // A pool of 3 000 leads; between requests some leads change (own fields, flags, mail host), the lists and the set of
  // already mailed change, and the order changes. Each request is compared with the old code on the same input.
  const pool = Array.from({ length: 3000 }, (_, i) => makeLead(i + 1));
  let compared = 0, kept = 0;
  for (let req = 0; req < 24; req++) {
    for (let c = 0; c < 300; c++) {
      const l = pool[Math.floor(rnd() * pool.length)];
      const f = pick(['email', 'org_nr', 'website', 'name', 'kind', 'chain', 'source', 'norm_name', 'mail_host', 'emailed', 'web_status', 'do_not_call']);
      const fresh = makeLead(l.id);
      l[f] = rnd() < 0.2 ? (typeof l[f] === 'number' ? String(l[f]) : typeof l[f] === 'string' && /^\d+$/.test(l[f]) ? Number(l[f]) : fresh[f]) : fresh[f];
    }
    if (req % 5 === 4) pool.reverse();
    const ctx = makeCtx(0, req);
    // Rows as D1 hands them over: fresh arrays and fresh strings each request (so === compares text, not the same object).
    const rows = pool.map(l => toRow(l).map(v => typeof v === 'string' ? (' ' + v).slice(1) : v));
    const before = Q.ownCache.size();
    const want = oldGateListRows(COLS, rows.map(a => a.slice()), ctx);
    const got = Q.gateListRows(COLS, rows, ctx);
    assert.equal(got.length, want.length);
    for (let j = 0; j < got.length; j++) assert.equal(got[j], want[j], `request ${req}, row ${JSON.stringify(rows[j])}`);
    compared += got.length;
    if (req > 0) kept += before;
  }
  assert.equal(compared, 72000);
  assert.ok(kept > 10000, 'the kept answers were really used: ' + kept);
});

test('a new nej tack, block, sent mail or clock time holds the company at once, with its answers kept', () => {
  Q.ownCache.clear();
  const lead = { id: 77, source: 'scb', emailed: null, email_ok: 0, interested: 0, ordered: 0, do_not_call: 0, chain: 0, wrong_reason: null, outcome: null,
    web_status: 'none', org_nr: '5591234567', email: 'info@salong-a.se', website: 'https://www.salong-a.se/', kind: 'salon', name: 'Salong A AB',
    norm_name: 'salong a', mail_host: 'mx', mail_host_at: '2026-12-23 10:00:00' };
  const run = (ctx, over = {}) => Q.gateListRows(COLS, [toRow({ ...lead, ...over })], ctx)[0];
  const base = { blocklist: Object.freeze([]), contacted: new Set(), now: NOW };
  assert.equal(run(base), null, 'mailable');
  assert.equal(run(base), null, 'mailable, kept');
  assert.equal(Q.ownCache.size(), 1);
  const list = rows => Object.freeze(rows);
  assert.equal(run({ ...base, blocklist: list(S.asGate([{ kind: 'org', key: '5591234567' }])) }), 'nej tack sparat (org.nr)');
  assert.equal(run({ ...base, blocklist: list(S.asGate([{ kind: 'domain', key: 'salong-a.se' }])) }), 'nej tack sparat (domän)');
  assert.equal(run({ ...base, blocklist: list(S.asGate([{ kind: 'domain', key: 'salong-a.se' }])) }, { email: 'info@other.se' }), 'nej tack sparat (hemsida)');
  assert.equal(run({ ...base, blocklist: list([{ kind: 'name', pattern: 'salong a' }]) }), 'spärrat namn');
  assert.equal(run({ ...base, blocklist: list([{ kind: 'domain', pattern: 'se' }]) }), 'spärrad domän');
  assert.equal(run({ ...base, contacted: new Set(['5591234567']) }), 'företaget har redan fått mejl');
  assert.equal(run({ ...base, contacted: new Set(['info@salong-a.se']) }), 'företaget har redan fått mejl');
  assert.equal(run(base, { mail_host: 'none', mail_host_at: '2026-12-23 10:00:00' }), 'ingen e-postserver (ingen MX- eller A-post)');
  assert.equal(run({ ...base, now: new Date('2027-02-01T00:00:00Z') }, { mail_host: 'none' }), null, 'an old no-mail result no longer holds');
  // Own fields: a change is a miss, worked out again.
  assert.equal(run(base, { email: 'anna.svensson@salong-a.se' }), 'personlig e-postadress (bara allmänna företagsadresser)');
  assert.equal(run(base, { email: 'a"b@salong-a.se' }), 'ogiltig e-post');
  assert.equal(run(base, { name: 'Aurora Event AB' }), 'namnet tyder på annan bransch');
  assert.equal(run(base, { kind: 'trades', name: 'EKA Solceller AB' }), 'namnet tyder på annan bransch');
  // A set chain flag keeps the row out of 'Nya att mejla' (gateShown): false = not worked out, as before.
  for (const chain of [1, '0', 'ja']) assert.equal(run(base, { chain }), oldGateListRows(COLS, [toRow({ ...lead, chain })], base)[0]);
  assert.equal(Q.staticGate({ ...lead, chain: 'ja' }, base), 'kedja');
  assert.equal(run(base, { org_nr: '8001010000' }), 'inte en juridisk person (enskild firma)');
  assert.equal(run(base, { source: 'google' }), null, 'not from SCB: null, as before (never listed: gateShown)');
  assert.equal(run({ ...base, blocklist: list(S.asGate([{ kind: 'domain', key: 'held-site.se' }])) }, { website: 'https://held-site.se/' }), 'nej tack sparat (hemsida)');
  assert.equal(run(base), null, 'back to the first values: mailable again');
  // Same text, other type: a miss, and the old answer.
  for (const over of [{ org_nr: 5591234567 }, { chain: false }, { chain: '' }, { email: 0 }, { name: 12 }, { kind: null }]) {
    const want = oldGateListRows(COLS, [toRow({ ...lead, ...over })], base)[0];
    assert.equal(run(base, over), want, JSON.stringify(over));
  }
});

test('fail closed: a missing or odd value never makes a row mailable, a missing list holds every listed row', () => {
  Q.ownCache.clear();
  const ok = { id: 5, source: 'scb', emailed: null, email_ok: 0, interested: 0, ordered: 0, do_not_call: 0, chain: 0, wrong_reason: null, outcome: null,
    web_status: 'none', org_nr: '5591234567', email: 'info@salong-a.se', website: null, kind: 'salon', name: 'Salong A AB', norm_name: 'salong a',
    mail_host: 'mx', mail_host_at: '2026-12-23 10:00:00' };
  const ctx = { blocklist: Object.freeze([]), contacted: new Set(), now: NOW };
  const one = (over, c = ctx) => { Q.ownCache.clear(); const a = Q.gateListRows(COLS, [toRow({ ...ok, ...over })], c)[0]; const b = Q.gateListRows(COLS, [toRow({ ...ok, ...over })], c)[0]; assert.equal(a, b, 'kept = worked out'); return a; };
  // Mailable = the page would list it in 'Nya att mejla': the row as the page decodes it (listRows), firstMail true.
  const mailable = (over, c = ctx) => { const l = { ...ok, ...over }; return firstMail(listRows({ cols: [...COLS, 'gate'], rows: [[...toRow(l), one(over, c)]] })[0]); };
  assert.equal(one({}), null);
  assert.equal(mailable({}), true);
  // The fields the gate needs: missing, empty or odd -> never mailable, and never a null gate on an SCB row never mailed.
  for (const f of ['source', 'org_nr', 'email', 'web_status', 'name', 'kind']) for (const v of [null, undefined, '', ' ', 0, 'x', NaN, '0', false]) {
    const g = one({ [f]: v });
    if (f === 'name' || f === 'kind') { assert.equal(g, oldGateListRows(COLS, [toRow({ ...ok, [f]: v })], ctx)[0], `${f} = ${String(v)}: as before`); continue; }
    assert.equal(mailable({ [f]: v }), false, `${f} = ${String(v)} must not be mailable`);
    if (f !== 'source') assert.notEqual(g, null, `${f} = ${String(v)}: no null gate`);
  }
  // Flags with any set value: never mailable, as before.
  for (const f of ['emailed', 'email_ok', 'interested', 'ordered', 'do_not_call', 'chain', 'wrong_reason', 'outcome']) for (const v of [1, 'ja', ' ', true, 'x', '0']) {
    assert.equal(mailable({ [f]: v }), false, `${f} = ${String(v)} must not be mailable`);
  }
  // An odd mail-host result or date is never read as "has a mail server" where the old gate held it.
  for (const [mail_host, mail_host_at] of [['none', null], ['none', 'garbage'], ['null_mx', '2026-12-23 10:00:00'], ['no_domain', undefined]]) {
    assert.equal(one({ mail_host, mail_host_at }), oldGateListRows(COLS, [toRow({ ...ok, mail_host, mail_host_at })], ctx)[0]);
  }
  // No block list or no "already mailed" set: never mailable.
  for (const c of [{ contacted: new Set(), now: NOW }, { blocklist: Object.freeze([]), now: NOW }, null]) assert.equal(mailable({}, c), false);
  // No block list or no "already mailed" set: the reason, never null (the old list path passed such rows).
  assert.equal(one({}, { contacted: new Set(), now: NOW }), 'spärrlistan saknas: kan inte kontrollera');
  assert.equal(one({}, { blocklist: 'x', contacted: new Set(), now: NOW }), 'spärrlistan saknas: kan inte kontrollera');
  assert.equal(one({}, { blocklist: Object.freeze([]), now: NOW }), 'listan över redan mejlade saknas: kan inte kontrollera');
  assert.equal(one({}, { blocklist: Object.freeze([]), contacted: [], now: NOW }), 'listan över redan mejlade saknas: kan inte kontrollera');
  assert.equal(one({}, null), 'spärrlistan saknas: kan inte kontrollera');
  // Rows outside 'Nya att mejla' keep their answers (null for not-SCB or mailed, false = not worked out).
  assert.equal(one({ source: 'google' }, null), null);
  assert.equal(one({ web_status: 'ok' }, null), false);
  // A list without id is not remembered, and gives the same answers.
  Q.ownCache.clear();
  const noId = Q.GATE_FIELDS.map(c => ok[c]);
  assert.equal(Q.gateListRows(Q.GATE_FIELDS, [noId], ctx)[0], null);
  assert.equal(Q.ownCache.size(), 0);
  // Odd ids (negative, not whole, a text, past OWN_MAX_ID) are not remembered and give the same answers; a bigger id grows the
  // room and keeps what was there (while it is still in the list: EW-GATE-ISOLATE-b drops ids that left the list, see
  // tests/gate-isolate-erase.test.mjs).
  Q.ownCache.clear();
  const ids = [-1, 1.5, '7', Q.OWN_MAX_ID, Q.OWN_MAX_ID + 5, NaN, null];
  const odd = ids.map(id => toRow({ ...ok, id }));
  assert.deepEqual(Q.gateListRows(COLS, odd, ctx), ids.map(() => null));
  assert.equal(Q.ownCache.size(), 0);
  Q.gateListRows(COLS, [toRow({ ...ok, id: 3 })], ctx);
  const three = Q.ownCache.entry(3);
  Q.gateListRows(COLS, [toRow({ ...ok, id: 100000 }), toRow({ ...ok, id: 3 }), toRow({ ...ok, id: 4, email: 'anna.svensson@x.se' })], ctx);
  assert.equal(Q.ownCache.size(), 3);
  assert.equal(Q.ownCache.entry(3), three, 'the room grew and kept id 3');
  assert.deepEqual(Q.gateListRows(COLS, [3, 4, 100000].map(id => toRow({ ...ok, id })), ctx), [null, null, null], 'id 4 changed back: a miss');
  // Any gate column missing still refuses the list.
  assert.throws(() => Q.gateListRows(COLS.filter(c => c !== 'website'), [], ctx), /lacks website/);
});

test('the kept parts read only the fields they are kept by, and the row object has exactly GATE_FIELDS', () => {
  const spy = (r, seen) => new Proxy(r, { get(t, k) { if (typeof k === 'string') seen.add(k); return t[k]; } });
  const list = Object.freeze([{ kind: 'domain', pattern: 'held.se' }, { kind: 'name', pattern: 'salong held' },
    ...S.asGate([{ kind: 'org', key: '5593000012' }, { kind: 'domain', key: 'nej.se' }])]);
  const start = new Set(), end = new Set(), read = new Set();
  seed = 3;
  for (let i = 0; i < 3000; i++) {
    const l = makeLead(i);
    Q.gateParts.ownStart(spy(l, start));
    Q.gateParts.ownEnd(spy(l, end));
    if (!Q.gateParts.ownStart(l)) {
      // The matcher's readings come from the object blockedEmail builds: lead.org_nr, the e-mail, lead.website.
      const probe = new Set();
      Q.gateParts.listPart(spy(l, probe), { blocklist: list, contacted: new Set() }, new S.OwnReadings());
      for (const k of probe) read.add(k);
    }
  }
  assert.deepEqual([...start].sort(), [...Q.OWN_START_FIELDS].sort());
  assert.deepEqual([...end].sort(), [...Q.OWN_END_FIELDS].sort());
  // listPart reads norm_name (the name block, never kept) besides the readings' fields.
  assert.deepEqual([...read].sort(), [...Q.OWN_READ_FIELDS, 'norm_name'].sort());
  // gateListRows' compare covers every kept field.
  const src = Q.gateListRows.toString();
  for (const f of new Set([...Q.OWN_START_FIELDS, ...Q.OWN_END_FIELDS, ...Q.OWN_READ_FIELDS])) assert.ok(src.includes(`o.${f} !== r.${f}`), 'compares ' + f);
  // The literal's keys are GATE_FIELDS in order (no orgNr / orgnr / epost the matcher could also read).
  const lit = src.match(/const r = \{([^}]*)\}/)[1].split(',').map(s => s.trim().split(':')[0]);
  assert.deepEqual(lit, [...Q.GATE_FIELDS]);
  // The readings are only taken from an OwnReadings: a filter's index or a plain object is ignored.
  const m = S.gateMatcher(list);
  const fake = { ten: '5593000012', host: 'nej.se', site: 'nej.se' };
  assert.equal(m({ org_nr: '5591111111', email: 'info@ok.se' }, fake), null);
  assert.equal(m({ org_nr: '5591111111', email: 'info@ok.se' }, 3), null);
  assert.equal(m({ org_nr: '5593000012', email: 'info@ok.se' }, 0), 'org');
});

test('time: 5 000 rows, cold and with kept answers, stay linear', () => {
  seed = 5;
  Q.ownCache.clear();
  const pool = Array.from({ length: 5000 }, (_, i) => ({ ...makeLead(i + 1), source: 'scb', web_status: 'none', emailed: null, chain: 0,
    email_ok: 0, interested: 0, ordered: 0, do_not_call: 0, wrong_reason: null, outcome: null }));
  const ctx = makeCtx(0, 1);
  const rows = () => pool.map(l => toRow(l).map(v => typeof v === 'string' ? (' ' + v).slice(1) : v));
  let t0 = performance.now();
  Q.gateListRows(COLS, rows(), ctx);
  const cold = performance.now() - t0;
  let best = Infinity;
  for (let i = 0; i < 5; i++) { const r = rows(); t0 = performance.now(); Q.gateListRows(COLS, r, ctx); best = Math.min(best, performance.now() - t0); }
  // Loose bounds (a loaded test machine): about 13 ms cold and 2 ms kept here; quadratic would be seconds.
  assert.ok(cold < 400, 'cold ' + cold.toFixed(1) + ' ms');
  assert.ok(best < 100, 'kept ' + best.toFixed(1) + ' ms');
  assert.equal(Q.ownCache.size(), 5000);
});
