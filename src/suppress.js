// Lasting do-not-contact list (EW-SUPPRESS, Atlas 2026-12-23). A company that said "nej tack" or asked to be erased
// stays out of the SCB refill and the picks even after its lead row is deleted (Radera, retention job) or the lead
// table is wiped and imported again. It lives in its own D1 table `suppress`, which no lead delete, reset or retention
// job touches.
//
// What is kept: only what is needed to honour the wish (GDPR art. 5(1)(c), art. 21(3); legal.md row 4;
// vault note projects/enkelwebben/suppress-2026-12-23.md):
//   kind 'org'    = the company's org.nr, only for AB/HB/KB (a legal person; a personnummer-shaped number is never kept)
//   kind 'domain' = the company's own e-mail or website domain (firma.se), never a free mailbox domain (gmail.com, outlook.com ...)
//                   nor a platform (facebook.com, bokadirekt.se, wixsite.com itself ...)
// plus a reason code ('optout' or 'erasure') and the date. No names, no e-mail addresses, no notes, no free text.
// A sole trader or a free-mail address with no org.nr gives no key at all: nothing personal is ever written here.
import { emailDomain, fold, isLegalEntityNr, isSharedHost } from './leads.js';

export const REASONS = ['optout', 'erasure'];

// A text of exactly 10 ASCII digits, the form SCB's rows have (EW-GATE-ISOLATE, 2026-12-24): orgTen's answer for it, and the
// send gate's (sequence.js orgDigits), is the text itself, so both skip the trim and the regex for it.
export function tenDigits(v) {
  if (typeof v !== 'string' || v.length !== 10) return false;
  for (let i = 0; i < 10; i++) { const c = v.charCodeAt(i); if (c < 48 || c > 57) return false; }
  return true;
}
// The 10 digits of an org.nr in any form people write it: 559123-4567, 559123 4567, 16559123-4567 (SCB's 12 digits) and the
// VAT number SE559123456701 (EW-SUPPRESS-RED 2026-12-23: the VAT form became a wrong key, 9123456701, and blocked nobody).
export function orgTen(v) {
  if (tenDigits(v)) return v;
  const s = String(v == null ? '' : v).trim(), d = s.replace(/\D/g, '');
  if (d.length === 12 && /^se/i.test(s) && d.endsWith('01')) return d.slice(0, 10);
  return d.length === 12 && d.startsWith('16') ? d.slice(2) : d;
}
const orgKey = v => {
  const ten = orgTen(v);
  return ten.length === 10 && isLegalEntityNr(ten) ? ten : null;
};
// Free mailboxes leads.js FREE_MAIL does not name (EW-SUPPRESS-b review, 2026-12-23). A free-mail domain stored as a key
// would block every company with an address there, so these never become keys. Swedish ISPs first, then foreign ones.
export const MORE_FREE_MAIL = ['swipnet.se', 'bredband2.com', 'bredband.com', 'ownit.nu', 'ownit.se', 'telia.se', 'telenor.se', 'bostream.nu',
  'chello.se', 'tiscali.se', 'algonet.se', 'email.com', 'live.dk', 'live.no', 'live.fi', 'live.co.uk', 'hotmail.co.uk', 'hotmail.dk', 'hotmail.no',
  'hotmail.fi', 'hotmail.de', 'outlook.dk', 'msn.se', 'yahoo.co.uk', 'yahoo.de', 'ymail.com', 'rocketmail.com', 'gmx.se', 'gmx.de', 'gmx.net',
  'web.de', 'zoho.com', 'yandex.com', 'mail.ru', 'tutanota.com', 'tuta.io', 'pm.me', 'fastmail.com', 'hey.com', 'icloud.se', 'outlook.de', 'qq.com',
  // EW-SEC-d-c review F3 (2026-12-23): Nordic ISP and portal mailboxes that still became keys (post.utfors.se, sverige.nu,
  // online.no, jubii.dk), and the same kind next to them [assumption: well-known Nordic ISP/portal mail domains, from
  // general knowledge; no live check]. A parent covers its mail subdomains (utfors.se -> post.utfors.se, tele.dk -> post.tele.dk).
  'utfors.se', 'sverige.nu', 'telenordia.se', 'tninet.se', 'euromail.se', 'online.no', 'start.no', 'frisurf.no', 'c2i.net', 'chello.no',
  'jubii.dk', 'get2net.dk', 'tele.dk', 'ofir.dk', 'stofanet.dk', 'kolumbus.fi', 'luukku.com', 'suomi24.fi', 'saunalahti.fi', 'inet.fi'];
// Linear forms of three tail regexes (fix round run 2051, redos-scan): /[/?#].*$/, /\.+$/ and /\/+$/ are quadratic on a long
// run of that sign before a line break or another sign (40 000 '#', '.' or '/': about 1 s each). Same answers: '.' never
// matches a line break, and '$' without the m flag is the end of the text, so the cut starts at the first sign after the
// last line break; a trailing run is cut from the end.
const lastBreak = s => { for (let i = s.length - 1; i >= 0; i--) { const c = s.charCodeAt(i); if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) return i; } return -1; };
const cutFrom = (s, signs) => { for (let i = lastBreak(s) + 1; i < s.length; i++) if (signs.includes(s[i])) return s.slice(0, i); return s; };
const trimRun = (s, ch) => { let e = s.length; while (e && s[e - 1] === ch) e--; return s.slice(0, e); };
// One form for every domain, wherever it comes from: lower case, no scheme, path, port, "www." or trailing dot, and
// Swedish letters as punycode (frisör.se -> xn--frisr-mua.se), so a key and an address always compare alike.
const PLAIN_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z0-9-]{2,}$/;
// The text after "https://" or "http://" (if it starts so) up to the first '/', '?' or '#'. Always matches, linear.
const HOST_PART = /^(?:https?:\/\/)?([^/?#]*)/;
// normDomain's answer for such a part when it is a plain ASCII host (undefined: it is not; take the long way).
// Without "www." the rest is a plain host again when it still has a dot (EW-GATE-CPU: was a second PLAIN_HOST test).
const plainHost = h => !PLAIN_HOST.test(h) || h.includes('xn--') ? undefined
  : !h.startsWith('www.') ? h : h.indexOf('.', 4) > 0 ? h.slice(4) : null;
export function normDomain(v) {
  let s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return null;
  const at = s.lastIndexOf('@');
  if (at >= 0) s = s.slice(at + 1);
  // Fast path (EW-SEC-d-c, CPU: every lead's address and website goes through here in the paste): a plain ASCII host,
  // alone or after http(s):// and before a path, needs none of the steps below and gets the same answer from them.
  // EW-GATE-CPU: the scheme and the path cut in one regex (were two startsWith, a search and two slices).
  const p = plainHost(HOST_PART.exec(s)[1]);
  if (p !== undefined) return p;
  s = trimRun(cutFrom(s.replace(/^[a-z][a-z0-9+.-]*:\/\//, ''), '/?#').replace(/:\d+$/, ''), '.');
  if (!s || /[\s@<>"'`,;()\\]/.test(s)) return null;
  // Plain ASCII names (almost all) are already in URL's form; only Swedish letters, punycode and odd forms go through URL
  // (EW-SEC-d-b: the paste now checks every lead, and URL parsing was most of its CPU time).
  if (!/^[a-z0-9.-]+$/.test(s) || s.includes('xn--')) { try { s = new URL('http://' + s).hostname; } catch { return null; } }
  s = trimRun(s, '.').replace(/^www\./, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z0-9-]{2,}$/.test(s) ? s : null;
}
// Free mail by the provider's name with any country ending (EW-SUPPRESS-RED: the real pool has outlook.it, which no list
// named, so one "nej" there would have held every outlook.it company). Too broad is cheap here: a company domain taken
// for free mail only loses its domain key, its org.nr key still holds it.
const FREE_STEM = /^(hotmail|outlook|live|msn|windowslive|yahoo|ymail|rocketmail|gmail|googlemail|gmx|aol|aim|icloud|me|mac|yandex|ya|mail|email|inbox|protonmail|proton|tutanota|tutamail|tuta|zoho|zohomail|fastmail|hushmail|web|wp|o2|onet|interia|seznam|libero|virgilio|tiscali|orange|wanadoo|laposte|sfr|t-online|freenet|rambler|ukr|abv|qq|163|126|naver|daum|rediffmail|lycos)\.([a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/;
const tail = (d, n) => d.split('.').slice(-n).join('.');
// d or any parent domain of d is in the set (a Set walk instead of .some(endsWith) over a long list: the paste checks
// every lead, EW-SEC-d-b).
// A DNS name has at most 253 characters (fix round run 2051: walking 40 000 dots was quadratic); keys are hosts.
const inOrUnder = (set, d) => { if (d && d.length > 253) return false; for (let x = d; x; x = x.includes('.') ? x.slice(x.indexOf('.') + 1) : '') if (set.has(x)) return true; return false; };
const MORE_FREE_SET = new Set(MORE_FREE_MAIL);
const isFree = d => inOrUnder(MORE_FREE_SET, d) || !emailDomain('x@' + d) || FREE_STEM.test(tail(d, 2)) || FREE_STEM.test(tail(d, 3));
// Hosts where the address or the page path names the company, not the host (EW-SUPPRESS-RED): a row like
// "https://www.facebook.com/salongx" or a "nej" from no-reply@bokadirekt.se must never hold every company with a Facebook
// page or a Bokadirekt link. Our own domain neither. Subdomains of the site builders (salongx.wixsite.com) are the company's own.
export const PLATFORM_HOSTS = ['facebook.com', 'fb.com', 'fb.me', 'facebookmail.com', 'instagram.com', 'linkedin.com', 'tiktok.com', 'youtube.com',
  'twitter.com', 'x.com', 'pinterest.com', 'snapchat.com', 'google.com', 'goo.gl', 'g.page', 'bokadirekt.se', 'timma.se', 'fresha.com', 'booksy.com',
  'treatwell.se', 'hitta.se', 'eniro.se', 'allabolag.se', 'ratsit.se', 'merinfo.se', 'reco.se', 'enkelwebben.se',
  // Link pages, booking sites, chat links and directories where the path names the company (EW-SEC-d: a website host is a
  // key since EW-SUPPRESS-RED, so one "nej tack" from a salon whose website is linktr.ee/<name> held every linktr.ee salon).
  'linktr.ee', 'linkin.bio', 'lnk.bio', 'beacons.ai', 'bio.link', 'taplink.cc', 'campsite.bio', 'solo.to', 'bokamera.se', 'vagaro.com',
  'calendly.com', 'wa.me', 'm.me', 't.me', 'messenger.com', 'yelp.com', 'yelp.se', 'tripadvisor.com', 'tripadvisor.se', 'gulasidorna.se',
  'proff.se', 'mittanbud.se', 'offerta.se', 'servicefinder.se', 'blocket.se',
  // EW-SEC-d-b (cold review of EW-SEC-d): Google Maps on google.se, short links (instagr.am, youtu.be, g.co), facebook.se,
  // booking/ordering sites where the path names the company (cliento.com/business/<name>, booking.com/hotel/...,
  // wolt.com/.../restaurant/<name>, foodora.se/restaurant/..., thefork.se/restaurang/...).
  'google.se', 'instagr.am', 'youtu.be', 'g.co', 'facebook.se', 'cliento.com', 'booking.com', 'wolt.com', 'foodora.se', 'thefork.se'];
// Booking systems that give each company its own subdomain (salongx.setmore.com, salongx.simplybook.me ...): the bare host
// is shared, the subdomain is the company's own, as with the site builders in leads.js SHARED_HOSTS [assumption: from how
// these services hand out booking pages; checked against no live page].
export const BUILDER_HOSTS = ['setmore.com', 'simplybook.me', 'sumupbookings.com', 'zoezi.se'];
const PLATFORM_SET = new Set(PLATFORM_HOSTS);
const isPlatform = d => isSharedHost(d) || BUILDER_HOSTS.includes(d) || inOrUnder(PLATFORM_SET, d);
export const isPlatformHost = d => isPlatform(d);
export const isFreeHost = d => isFree(d);   // for tests/gate-cpu.test.mjs
// A bare domain ("firma.se", "@firma.se", "https://www.firma.se/x") or an address; free mailboxes, platforms and junk give null.
const domainKey = v => {
  const d = normDomain(v);
  return d && !isFree(d) && !isPlatform(d) ? d : null;
};
// The company's own website host (a key since EW-SUPPRESS-RED: a phone "nej tack" on a lead with only a website kept
// nothing, so the same firm came back from the SCB refill with info@<that domain>). Shared hosts and platforms never.
const siteHost = v => {
  const d = normDomain(v);
  return d && !isPlatform(d) && !isFree(d) ? d : null;
};

// Website host -> the leads that have it, for "is this host shared?" (EW-SEC-d-b). pool = lead rows
// { id, org_nr, norm_name, website }. A host on no list can still be a booking or link site many companies use
// (bokasalong.example.se/salong-a); when another company in the pool has the same website host it is not this one's own.
// Keyed by normDomain alone (EW-SEC-d-c, CPU): suppressKeys only asks about a host that already passed siteHost, and a
// lead with that same normDomain has that same siteHost, so the answers stay the same without the platform and
// free-mail checks for every lead in the pool.
export function siteIndex(pool) {
  const m = new Map();
  for (const l of pool || []) { const h = l && l.website ? normDomain(l.website) : null; if (h) (m.get(h) || m.set(h, []).get(h)).push(l); }
  return m;
}
// The same firm twice (its SCB row and its Google row) is not "another company": same org.nr, or, when one of them has
// none, the same name without the legal form, or a row with nothing to tell it apart on the same page of the host.
// EW-SEC-d-c review F1 (2026-12-23): SCB names carry the legal form ("Salong Clara AB" -> 'salong clara ab'), OSM, Google
// and hand-made rows don't ('salong clara'), so the company's own second row counted as another company and Nej tack on
// the AB row no longer kept salongclara.se; a sole trader with a free-mail address (no org.nr key, no mail key) kept no
// key at all. A shared host stays shared: another firm there has its own page (/salong-b), so a different path never
// counts as the same firm. Two rows at the root of one host, one with no org.nr and no e-mail, count as one firm: the
// key is kept (at worst it holds one lead too many, never one too few).
const LEGAL_FORM = /(^| )(ab|hb|kb|aktiebolag|handelsbolag|kommanditbolag|publ|enskild firma|ek for|ekonomisk forening|i likvidation|i konkurs)(?= |$)/g;
const firmName = n => n ? fold(n).replace(LEGAL_FORM, ' ').replace(/ +/g, ' ').trim() : '';
// The page part of a website (no scheme, host, query, trailing slash or index page): the root of a firm's own site ->
// '', a page on a shared booking host ('<host>/salong-a/') -> '/salong-a'.
const sitePath = v => {
  const s = String(v == null ? '' : v).trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  const i = s.search(/[/?#]/);
  return i < 0 ? '' : trimRun(cutFrom(s.slice(i), '?#').replace(/\/(index|default|start|hem|home)(\.[a-z]{2,5})?$/, ''), '/');
};
const noMail = r => !String(r.email ?? r.epost ?? '').trim();
const sameFirm = (a, b) => {
  if (a === b || (a.id != null && a.id === b.id)) return true;
  const x = orgKey(a.org_nr ?? a.orgnr), y = orgKey(b.org_nr ?? b.orgnr);
  if (x && y) return x === y;
  const n = firmName(a.norm_name);
  if (n && n === firmName(b.norm_name)) return true;
  return (!x && noMail(a) || !y && noMail(b)) && sitePath(a.website) === sitePath(b.website);
};
export const siteHostOf = v => siteHost(v);

// The keys one opt-out or erasure gives: [{ kind, key }]. src = { org_nr|orgnr, email, domain, website } (+ id, norm_name
// when it is a lead row). index = siteIndex(pool): with it, a website host another company also uses gives no key.
export function suppressKeys(src, index) {
  const out = [], seen = new Set();
  const add = (kind, key) => { if (key && !seen.has(kind + key)) { seen.add(kind + key); out.push({ kind, key }); } };
  add('org', orgKey(src && (src.org_nr ?? src.orgnr)));
  add('domain', domainKey(src && src.email));
  add('domain', domainKey(src && src.domain));
  const site = siteHost(src && src.website);
  add('domain', site && !(index && (index.get(site) || []).some(o => !sameFirm(src, o))) ? site : null);
  return out;
}

// An address in one comparable form: lower case, trimmed, "+tag" dropped (info+nej@firma.se is the info@ mailbox).
// Gmail also ignores dots in the name and googlemail.com is gmail.com (EW-SEC-d: a "nej" from salong.prick@gmail.com did
// not find the lead salongprick@gmail.com, so it kept no key). Other providers keep their dots.
// The "+tag" cut is linear (fix round run 2051, redos-scan): /\+.*$/ was quadratic on many '+' before a line break (40 000:
// about 1 s, and the paste runs this on every address). Same answers: that regex cut from the first '+' that has no line
// break after it, which is the first '+' after the last line break (a line break before it leaves the name as it is).
export const mailboxOf = v => {
  const s = String(v == null ? '' : v).trim().toLowerCase(), at = s.lastIndexOf('@');
  if (at <= 0) return '';
  let name = cutFrom(s.slice(0, at), '+'), dom = s.slice(at + 1);
  if (dom === 'googlemail.com') dom = 'gmail.com';
  if (dom === 'gmail.com') name = name.replace(/\./g, '');
  return name + '@' + dom;
};

// optout.csv reason/note -> 'optout', 'erasure' or null (a bounce is not a wish: it is not kept here).
export function reasonOf(reason, note) {
  const r = String(reason || '').toLowerCase(), n = String(note || '').toLowerCase();
  if (/^stud/.test(r)) return null;
  if (/radera|radering|erasure|art\.? ?17/.test(r + ' ' + n)) return 'erasure';
  return 'optout';
}

// Statements that write the keys. An erasure is never weakened to an opt-out by a later row.
export function suppressStmts(db, keys, reason) {
  const why = REASONS.includes(reason) ? reason : 'optout';
  return keys.map(k => db.prepare(`INSERT INTO suppress (kind, key, reason) VALUES (?, ?, ?)
    ON CONFLICT(kind, key) DO UPDATE SET reason = CASE WHEN excluded.reason = 'erasure' THEN 'erasure' ELSE suppress.reason END`).bind(k.kind, k.key, why));
}

// Rows from the table -> the shape O.blocked reads next to the blocklist (kinds supp_org / supp_domain), and back
// (fromGate: the send gate hands its supp_* rows to suppressedBy, so it holds a company by the same keys as the demo page).
export const asGate = rows => (rows || []).map(r => ({ pattern: r.key, kind: r.kind === 'org' ? 'supp_org' : 'supp_domain' }));
export const fromGate = list => (list || []).filter(b => b.kind === 'supp_org' || b.kind === 'supp_domain')
  .map(b => ({ kind: b.kind === 'supp_org' ? 'org' : 'domain', key: b.pattern }));

// The domain of an address in the key form. An address normDomain refuses (e.g. an underscore in a subdomain,
// shop_x.firma.se) still compares by its plain domain, as the send gate always did (EW-SEC-d-b).
const mailDomain = v => {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return normDomain(s) || (s.includes('@') ? trimRun(s.slice(s.lastIndexOf('@') + 1), '.') || null : null);
};

// Is this company on the list? lead = { org_nr, email, website } (an SCB row: { orgNr, epost }). list = table rows.
// Answer: 'org', 'domain' (its e-mail domain), 'site' (its own website, EW-SEC-d-b) or null. Every path that mails or
// shows a demo asks this, the send gate too (outreach.js blocked).
// suppressMatcher(list) builds the lookup once (sets, a domain matches its key or any parent domain's key), for checking
// many leads against one list: the paste's "which leads does this hold" runs 5 000 leads against up to 20 000 keys,
// which compared one by one would take far over a Worker's CPU time. Every loop over many companies builds it once
// (EW-SEC-d-c: suppressedBy builds it on each call, so a loop of suppressedBy cost companies x keys).
// A domain key that is itself a platform, booking builder or shared host (setmore.com, wixsite.com, facebook.com) holds
// nobody (EW-SEC-d-c review F2): suppressKeys never writes one now, and an older one would hold every company with a page
// there (salongx.setmore.com). Asked only on a Set hit, so building the lookup costs no more (CPU). Free-mail keys still
// hold: such a key came from the opted-out person's own address, and dropping it could let that person be mailed
// again; keeping it holds too many, never too few. The live site (origin/main) never had the suppress table, so no such
// key was ever written there (checked in the git history, 2026-12-23).
const ownKeyUnder = (set, d) => { if (d && d.length > 253) return false; for (let x = d, k; x; x = (k = x.indexOf('.')) < 0 ? '' : x.slice(k + 1)) if (set.has(x) && !isPlatform(x)) return true; return false; };
export function suppressMatcher(list) {
  const orgs = new Set(), doms = new Set();
  for (const r of list || []) { if (r.kind === 'org') orgs.add(r.key); else if (r.kind === 'domain') doms.add(r.key); }
  return matcherOf(orgs, doms);
}
// suppressMatcher(fromGate(list)) for the send gate's list (blocklist rows + asGate rows), read in place (EW-GATE-CPU).
export function gateMatcher(list) {
  const orgs = new Set(), doms = new Set();
  for (let i = 0, n = list ? list.length : 0; i < n; i++) {
    const b = list[i];
    if (b === undefined && !(i in list)) continue;   // a hole, skipped as filter did
    if (b.kind === 'supp_org') orgs.add(b.pattern); else if (b.kind === 'supp_domain') doms.add(b.pattern);
  }
  return matcherOf(orgs, doms);
}
// mailDomain for an address whose part after the last '@' is a plain host (almost all): that part is its answer, so the
// address is not cut and lower-cased twice more (EW-GATE-CPU, 2026-12-23).
const mailHost = e => {
  const s = String(e == null ? '' : e).trim().toLowerCase(), at = s.lastIndexOf('@');
  return (at >= 0 && plainHost(s.slice(at + 1))) || mailDomain(s);
};
// The matcher's three readings of a company's own text (EW-GATE-ISOLATE, 2026-12-24), filled on first use: ten =
// orgTen(org_nr), host = mailHost(email), site = normDomain(website) or null (undefined = not read yet). sequence.js
// gateListRows keeps one per lead for the next list and hands it back only while that lead's org_nr, email and website are
// the same values (it has no orgNr/orgnr/epost fields). It holds nothing from a list: the key sets are read on every call.
export class OwnReadings { constructor() { this.ten = undefined; this.host = undefined; this.site = undefined; } }
function matcherOf(orgs, doms) {
  if (!orgs.size && !doms.size) return () => null;
  // The Set lookup first, the dearer checks only on a hit (EW-SEC-d-c, CPU). Same answers: orgKey is orgTen plus the
  // legal-person check, siteHost is normDomain minus platforms and free mail, and both are tests on the same value.
  // own: an OwnReadings for this same lead, or anything else (a filter's index too) for none.
  return (lead, own) => {
    const o = own instanceof OwnReadings ? own : null;
    if (orgs.size) {
      let ten = o ? o.ten : undefined;
      if (ten === undefined) { ten = orgTen(lead && (lead.org_nr ?? lead.orgNr ?? lead.orgnr)); if (o) o.ten = ten; }
      if (orgs.has(ten) && ten.length === 10 && isLegalEntityNr(ten)) return 'org';
    }
    if (!doms.size) return null;
    let host = o ? o.host : undefined;
    if (host === undefined) { host = mailHost(lead && (lead.email ?? lead.epost)); if (o) o.host = host; }
    if (ownKeyUnder(doms, host)) return 'domain';
    let site = o ? o.site : undefined;
    if (site === undefined) { site = lead && lead.website ? normDomain(lead.website) : null; if (o) o.site = site; }
    return site && ownKeyUnder(doms, site) && !isPlatform(site) && !isFree(site) ? 'site' : null;
  };
}
export function suppressedBy(lead, list) {
  if (!list || !list.length) return null;
  return suppressMatcher(list)(lead);
}
// The only keys suppressMatcher can ask about for this one company (EW-SUPPRESS-READ, 2026-12-25): its org.nr in the
// 10-digit form (orgs.has(ten)) and every name the domain walk (ownKeyUnder) tries for its e-mail host and its website
// host: the host itself and each parent domain. matcherOf's answer depends only on has() for exactly these keys (its
// "list is empty" shortcuts give the same null as a miss), so the table's rows with one of these keys, or any larger set
// of rows, give the same answer as the whole table. A host over 253 characters is never walked, so it adds no key.
// Read here exactly as matcherOf reads them (org_nr ?? orgNr ?? orgnr, email ?? epost, website only when not empty).
const walkKeys = (d, out) => { if (!d || d.length > 253) return; for (let x = d, k; x; x = (k = x.indexOf('.')) < 0 ? '' : x.slice(k + 1)) out.add(x); };
export function matchKeys(lead) {
  const out = new Set();
  const ten = orgTen(lead && (lead.org_nr ?? lead.orgNr ?? lead.orgnr));
  if (ten.length === 10 && isLegalEntityNr(ten)) out.add(ten);
  walkKeys(mailHost(lead && (lead.email ?? lead.epost)), out);
  if (lead && lead.website) walkKeys(normDomain(lead.website), out);
  return [...out];
}
// D1 allows at most 100 bound values in one statement (developers.cloudflare.com/d1/platform/limits/); a matchKeys list
// is a handful of keys for a real company, up to ~255 for a made-up 253-character host, so it is asked in parts.
export const MATCH_PART = 90;
// The suppress rows that can hold this one company, read through the table's primary key (kind, key) instead of the
// whole table (EW-SUPPRESS-READ: every demo view read every row, and each counts against D1 Free's rows read per day).
// db = env.DB. Answer: the same as suppressedBy(lead, all rows of the table).
export async function suppressedOne(db, lead) {
  const keys = matchKeys(lead), rows = [];
  for (let i = 0; i < keys.length; i += MATCH_PART) {
    const part = keys.slice(i, i + MATCH_PART);
    const got = await db.prepare(`SELECT kind, key FROM suppress WHERE kind IN ('org', 'domain') AND key IN (${part.map(() => '?').join(', ')})`).bind(...part).all();
    rows.push(...got.results);
  }
  return suppressedBy(lead, rows);
}

// Release day (EW-SUPPRESS-b): leads that said nej tack before this table existed are copied in once, so a later reset,
// Radera or re-import can't bring them back. Only a wish counts (outcome no_contact / not_interested); a do_not_call set
// by an SCB advertising block is not copied (SCB is asked again before every send). Runs once: the meta flag stays, so
// an undo in the admin is not redone at the next start. Answer: the number of keys written.
export async function backfillSuppress(db) {
  if (await db.prepare("SELECT v FROM meta WHERE k = 'suppress_backfill'").first()) return 0;
  const rows = (await db.prepare("SELECT org_nr, email, website FROM leads WHERE coalesce(outcome, '') IN ('no_contact', 'not_interested')").all()).results;
  const stmts = [];
  for (const r of rows) stmts.push(...suppressStmts(db, suppressKeys(r), 'optout'));
  const n = stmts.length;
  stmts.push(db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('suppress_backfill', date('now'))"));
  // 500 per batch (EW-SEC-b): a batch counts as one query against D1's limit per invocation (1 000 on Workers Free,
  // developers.cloudflare.com/d1/platform/limits/, page of 2026-12-23); with 50 per batch and a test budget of 50 queries,
  // more than ~2 200 keys failed ensureSchema, and then every database route, orders too, until it fit.
  for (let i = 0; i < stmts.length; i += 500) await db.batch(stmts.slice(i, i + 500));
  return n;
}

// Nej tack leaves only the list (EW-NEJ-MINIMAL, 2026-12-23). /integritet ("Säga nej") says that after a nej tack only
// org.nr, e-mail address, company domain and date are kept on a block list; the address lives in the vault's optout.csv,
// the org.nr and domain here. So the lead row itself (name, phone, kommun, address, notes, its mail log) goes once the
// company is held by this table: the nightly job deletes a lead that said nej tack (or "kontakta inte") when
//   - it has not ordered (an order is a contract and is kept), and
//   - the mark is at least a day old (a misclick can be undone in the admin the same day with the row intact), and
//   - every key the row gives (org.nr, company e-mail domain, its own website host) is already on the list, so a refill
//     or import of the same company, by org.nr, by e-mail domain or by website (a Google/OSM row with only the site), is
//     still refused. A row that gives no key (no AB/HB/KB number, free mailbox, no own site) is the only block there is,
//     so it stays (the 6-month job then keeps only name, phone and ort; leads.js RETENTION_SQL).
// The website key is read as Nej tack writes it (worker.js suppressLead, EW-SEC-d-b): a host another company in the
// leads also has is not this firm's own and gives no key; the company's own second record (same org.nr or same name
// without the legal form) does not make it shared (EW-NEJ-MINIMAL-b, 2026-12-24: the first version read only org.nr and
// e-mail, so a lead whose own site was off the list was deleted and the same salon could come back by its website).
// The leads with a website are read only for a row whose site key alone is missing (almost never), not every night.
// Only SCB rows (EW-NEJ-MINIMAL-c, cold review 2026-12-24): an SCB row comes back only through SCB, and SCB holds it by its
// AB/HB/KB number (every SCB row has one). A row from OSM, Google or a manual add is never mailed, but it is what keeps the
// same salon out of the SCB refill: the refill matches an SCB company to it by phone or name + ort (scb.js findDuplicate)
// and only writes the org.nr onto it. Deleted, the same salon came back from SCB by its org.nr with a free mailbox and was
// picked for a first mail (tests/nej-minimal-c.test.mjs). Those rows stay; the 6-month job keeps only name, phone and ort.
// The nightly batch after this removes its mail log, queue, calls and demos and keeps the events without the lead.
// Answer: the number of lead rows deleted.
export const OPTED_OUT_SQL = `source = 'scb' AND coalesce(ordered, 0) = 0 AND (coalesce(do_not_call, 0) = 1 OR coalesce(outcome, '') IN ('no_contact', 'not_interested'))
  AND max(coalesce(created_at, ''), coalesce(updated_at, '')) < datetime('now', '-1 day')`;
export async function pruneOptedOut(db, list) {
  if (!list || !list.length) return 0;
  const rows = (await db.prepare(`SELECT id, org_nr, norm_name, email, website FROM leads WHERE ${OPTED_OUT_SQL}`).all()).results;
  if (!rows.length) return 0;   // most nights: no key set built over the whole list (CPU: 20 000 keys cost about 3 ms)
  const have = new Set(list.map(r => r.kind + ' ' + r.key));
  const held = keys => keys.length > 0 && keys.every(x => have.has(x.kind + ' ' + x.key));
  const ids = [];
  let index = null;
  for (const r of rows) {
    const keys = suppressKeys(r);
    if (held(keys)) { ids.push(r.id); continue; }
    // Only the website key off the list: it may be a host other companies share (then Nej tack kept no key for it).
    const site = siteHost(r.website);
    if (!site || have.has('domain ' + site) || !held(keys.filter(x => !(x.kind === 'domain' && x.key === site)))) continue;
    index ??= siteIndex((await db.prepare("SELECT id, org_nr, norm_name, email, website FROM leads WHERE coalesce(website, '') <> ''").all()).results);
    if (held(suppressKeys(r, index))) ids.push(r.id);
  }
  const stmts = ids.map(id => db.prepare('DELETE FROM leads WHERE id = ?').bind(id));
  // 500 per batch: a batch is one query against D1's 50 per invocation (EW-SEC-b).
  for (let i = 0; i < stmts.length; i += 500) await db.batch(stmts.slice(i, i + 500));
  return ids.length;
}
