// Logik för att hitta och bedöma frisörsalonger.
// Ren JavaScript utan beroenden: används av Workern och av tests/leads.test.mjs.
import { BOOKING_HOSTS } from './booking-hosts.js';
import { asciiLower, stripTags, copyrightYears, titleText, hasViewportMeta, hostParked } from './linear.js';

// Kända kedjor. Fler läggs till automatiskt när du markerar en post som "Kedja" i admin.
export const KNOWN_CHAINS = [
  'nikita', 'cutters', 'klippoteket', 'björn axén', 'bjorn axen', 'toni & guy', 'toni&guy', 'toni and guy',
];

// Ord som inte säger något om vilken salong det är (används vid kedje- och domänkontroll).
const GENERIC = new Set(['salong', 'salon', 'frisor', 'frisör', 'frisören', 'frisoren', 'har', 'hår', 'hair', 'harsalong',
  'hårsalong', 'studio', 'barber', 'barbershop', 'barbers', 'shop', 'klipp', 'klippet', 'och', 'the', 'by', 'design',
  'beauty', 'hairdesign', 'hårdesign', 'harvard', 'hårvård', 'ab', 'hb', 'aktiebolag', 'handelsbolag', 'kommanditbolag', 'i', 'pa', 'på', 'de', 'la', 'le', 'for', 'för']);

// Plattformar som betyder "ingen egen hemsida": src/booking-hosts.js (samma lista som demons bokningsknappar, EW-BOOKING-SITES 2026-12-24).
const SOCIAL_HOSTS = ['facebook.com', 'fb.com', 'fb.me', 'instagram.com', 'linktr.ee', 'tiktok.com', 'm.facebook.com', 'linkedin.com'];
const NOT_HAIR = /(nagel|naglar|nail|frans|lash|brow|\bspa\b|skönhet|skonhet|massage|tatuer|tattoo|hudvård|hudvard|klinik|solarium|piercing)/i;
const IS_HAIR = /(hår|har\b|frisör|frisor|hair|klipp|barber|salong|salon|coiff)/i;
// Hantverkare (el, VVS, måleri) vars namn visar en annan bransch: solceller, fordonskylare, personaluthyrning på linjer,
// industriell underentreprenad, säkerhet/larm, maskinuthyrning. Matchas på fold(namn). 2026-12-22 (Atlas W46): fångade 6 av 7
// fel bransch bland 18 handkollade och 0 av de 172 andra mejlbara hantverksnamnen.
// EW-DEMO-SWEEP 2026-12-23: 42 real leads rendered as demos; these got a 'Din rörmokare/elektriker/målare' page for another
// business: kaminer/brasvärme (fireplace shops), fireprotection/brandservice, blästring, takmontage, isolering, kabel-tv,
// holding/invest companies. Over all 999 pool names the added words hold no plain el/VVS/måleri firm.
const NOT_TRADE = /(solcell|kylar|linje|underentrepren|sakerhet|maskin|kamin|brasvarme|fireprot|brandservice|blaster|takmontage|isolering|kabel tv|holding|\binvest\b)/;
const TRADE_KINDS = ['trades', 'plumbing', 'painting'];
// Salons and beauty (same sweep): an event company and a barber wholesaler were registered as hairdressers.
const NOT_SALON = /(\bevent\b|produktion|supplier|grossist|partihandel)/;
const SALON_KINDS = ['salon', 'beauty', 'barber'];
export function wrongTrade(lead) {
  const kind = lead && lead.kind;
  const re = TRADE_KINDS.includes(kind) ? NOT_TRADE : SALON_KINDS.includes(kind) ? NOT_SALON : null;
  if (!re) return null;
  const m = re.exec(fold(lead.name));
  return m ? 'Namnet tyder på annan bransch (' + m[1] + ')' : null;
}
// 'hostinger.*parked' and 'godaddy.*parked' are hostParked() in src/linear.js: quadratic on long text here (EW-REDOS-OLD)
const PARKED = /(domänen (är|ar) (till salu|parkerad)|domain (is )?for sale|this domain (is|may be) (for sale|parked)|parked (free|domain)|domainnameshop|webbhotell hos loopia|denna domän|sidan är under uppbyggnad|under construction|coming soon|kommer snart|sedoparking|default web site page|apache2 (ubuntu|debian) default page|welcome to nginx|it works!)/i;
// Webbhotellens egna "tom domän"-sidor, känns igen på titeln (deras text är lång nog att annars se ut som en riktig sida).
const PARKED_TITLE = /(parkerad hos|domain reserved|hosted by one\.com|^internet\.se$)/i;
// Samma sak känd på rubriken i sidans text: Websupports "Det finns inget på den här domänen än" (titeln är bara deras
// reklam) och "Domänen x.se är parkerad" (2026-12-22, W41: båda räknades som "möjlig hemsida").
const PARKED_TEXT = /(det finns inget p[åa] den h[äa]r dom[äa]nen [äa]n|dom[äa]nen [a-z0-9.-]+\.[a-z]{2,} [äa]r parkerad)/i;
const BUILDERS = [[/wixstatic\.com|wix\.com/i, 'Wix'], [/squarespace/i, 'Squarespace'], [/wp-content|wordpress/i, 'WordPress'],
  [/one\.com/i, 'One.com'], [/jimdo/i, 'Jimdo'], [/webnode/i, 'Webnode'], [/hemsida24/i, 'Hemsida24'], [/strikingly/i, 'Strikingly'],
  [/shopify/i, 'Shopify'], [/sites\.google\.com/i, 'Google Sites']];

// Värdar där många olika företag har sidor (samma värd betyder inte samma företag).
const SHARED_HOSTS = ['sites.google.com', 'google.com', 'business.site', 'wordpress.com', 'blogspot.com', 'wixsite.com', 'webnode.se',
  'webnode.page', 'jimdosite.com', 'mystrikingly.com', 'square.site', 'carrd.co', 'one.com', 'hemsida24.se', 'yolasite.com', 'localhost'];
export function isSharedHost(host) { return !host || SHARED_HOSTS.includes(host); }

export const UA = 'Mozilla/5.0 (compatible; EnkelWebbCheck/1.0; +https://enkelwebben.se)';
// Vissa webbhotells robotskydd stänger anslutningen för varje "Mozilla"-agent som inte kommer från en riktig webbläsare
// (även Chromes egen), men svarar en enkel agent. Därför ett nytt försök med den här efter ett anslutningsfel
// (W44, 2026-12-22: 3 riktiga egna sidor bland ~1000 företag, annars "ingen hemsida").
export const PLAIN_UA = 'EnkelWebbCheck/1.0 (+https://enkelwebben.se)';

export const WEB_LABEL = {
  unchecked: 'Ej kontrollerad',
  none: 'Ingen hemsida hittad',
  bokadirekt: 'Bara Bokadirekt',
  booking: 'Bara bokningssida',
  social: 'Bara Facebook/Instagram',
  dead: 'Hemsidan fungerar inte',
  parked: 'Domänen är tom/parkerad',
  possible: 'Möjlig hemsida – kolla',
  ok: 'Har hemsida',
};

// fold = lower case, accents off (NFD without U+0300-036F), '&' -> 'och', every other run of signs -> one space, trimmed.
// One pass over the text (EW-GATE-CPU, 2026-12-23: the send gate folds every lead's name, and normalize() plus four regex
// passes were the dearest step of the admin's lead list). Same answers: NFD works letter by letter (it only reorders
// combining marks, which end up as spaces or nothing either way), so each non-ASCII letter is decomposed once and
// remembered. Text with surrogate pairs (emoji, rare scripts) takes the old way. tests/gate-cpu.test.mjs compares both.
const foldSlow = l => l.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' och ').replace(/[^a-z0-9]+/g, ' ').trim();
const FOLD_CHAR = new Map();
const foldChar = c => {
  let m = FOLD_CHAR.get(c);
  if (m === undefined) FOLD_CHAR.set(c, m = String.fromCharCode(c).normalize('NFD').replace(/[̀-ͯ]/g, ''));
  return m;
};
export function fold(s) {
  const l = String(s || '').toLowerCase();
  let out = '', gap = false, from = -1;   // from: start of the ASCII letter/digit run being read
  for (let i = 0; i <= l.length; i++) {
    const c = i < l.length ? l.charCodeAt(i) : 32;
    if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57)) {
      if (from < 0) { if (gap && out) out += ' '; gap = false; from = i; }
      continue;
    }
    if (from >= 0) { out += l.slice(from, i); from = -1; }
    if (c === 38) { out += out ? ' och' : 'och'; gap = true; }
    else if (c < 128) gap = true;
    else {
      if (c >= 0xd800 && c <= 0xdfff) return foldSlow(l);
      const m = foldChar(c);
      for (let j = 0; j < m.length; j++) {
        const d = m.charCodeAt(j);
        if ((d >= 97 && d <= 122) || (d >= 48 && d <= 57)) { if (gap && out) out += ' '; gap = false; out += m[j]; }
        else if (d === 38) { out += out ? ' och' : 'och'; gap = true; }
        else gap = true;
      }
    }
  }
  return out;
}

export function normName(name) { return fold(name); }

function tokens(name) { return fold(name).split(' ').filter(t => t.length >= 3 && !GENERIC.has(t)); }

export function hostOf(u) {
  try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}

function hostMatches(host, list) { return list.find(h => host === h || host.endsWith('.' + h)); }

export function fixUrl(u) {
  if (!u) return null;
  let s = String(u).trim().split(/[\s;]+/)[0];
  if (!s) return null;
  if (s.startsWith('//')) s = 'https:' + s;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try { const x = new URL(s); if (!x.hostname.includes('.')) return null; return x.href.slice(0, 300); } catch { return null; }
}

// Telefonnummer till E.164 (+46…). Returnerar null om det inte ser ut som ett nummer.
export function normPhone(raw) {
  if (!raw) return null;
  let p = String(raw).split(/[;,/]| eller /)[0].replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  else if (p.startsWith('0')) p = '+46' + p.slice(1);
  else if (!p.startsWith('+') && p.length >= 7) p = '+46' + p;
  if (p.startsWith('+460')) p = '+46' + p.slice(4);
  return /^\+\d{8,15}$/.test(p) ? p : null;
}

// Visningsformat: 070-123 45 67, 08-123 456 78, 054-12 34 56 (ungefärlig gruppering).
export function fmtPhone(e164) {
  if (!e164) return '';
  if (!e164.startsWith('+46')) return e164;
  const n = '0' + e164.slice(3);
  let a;
  if (/^07/.test(n)) a = 3; else if (/^08/.test(n)) a = 2;
  else if (/^0(31|40|42|54|60|63|90|11|13|16|18|19|21|23|26|35|36|44|46)/.test(n)) a = 3;
  else a = 4;
  const area = n.slice(0, a), rest = n.slice(a);
  const sizes = { 5: [3, 2], 6: [2, 2, 2], 7: [3, 2, 2], 8: [3, 3, 2] }[rest.length];
  if (!sizes) return area + '-' + rest;
  const groups = []; let i = 0;
  for (const z of sizes) { groups.push(rest.slice(i, i + z)); i += z; }
  return area + '-' + groups.filter(Boolean).join(' ');
}

export function classifyUrl(u) {
  const host = hostOf(u);
  if (!host) return { kind: 'none' };
  const booking = hostMatches(host, Object.keys(BOOKING_HOSTS));
  if (booking === 'bokadirekt.se') return { kind: 'bokadirekt', host };
  if (booking) return { kind: 'booking', host, platform: BOOKING_HOSTS[booking] };
  if (hostMatches(host, SOCIAL_HOSTS)) return { kind: 'social', host };
  return { kind: 'site', host };
}

// Är det en frisör, en kedja eller osäkert? Körs vid import.
export function judgeLead(lead, blocklist = []) {
  const n = fold(lead.name);
  const out = { chain: 0, chain_reason: null, unsure: null };
  const blockNames = blocklist.filter(b => b.kind === 'name').map(b => b.pattern);
  const blockHosts = blocklist.filter(b => b.kind === 'domain').map(b => b.pattern);
  const chainHit = [...KNOWN_CHAINS.map(fold), ...blockNames].find(c => c && (n === c || n.startsWith(c + ' ') || n.includes(' ' + c + ' ') || n.endsWith(' ' + c)));
  if (chainHit) { out.chain = 1; out.chain_reason = 'Känd kedja (' + chainHit + ')'; }
  else if (lead.brand) { out.chain = 1; out.chain_reason = 'Märkt som varumärke/kedja i OpenStreetMap (' + String(lead.brand).slice(0, 40) + ')'; }
  const h = hostOf(lead.website);
  if (!out.chain && h && blockHosts.includes(h)) { out.chain = 1; out.chain_reason = 'Hemsidan tillhör en kedja (' + h + ')'; }
  if (NOT_HAIR.test(lead.name || '') && !IS_HAIR.test(lead.name || '')) out.unsure = 'Namnet tyder på annan verksamhet än frisör';
  const wt = wrongTrade(lead);
  if (wt) out.unsure = wt;
  return out;
}

async function readLimited(res, limit) {
  if (!res.body || !res.body.getReader) return (await res.text()).slice(0, limit);
  const reader = res.body.getReader();
  const chunks = []; let size = 0;
  while (size < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); size += value.length;
  }
  try { await reader.cancel(); } catch { /* redan stängd */ }
  const buf = new Uint8Array(Math.min(size, limit)); let off = 0;
  for (const c of chunks) { const part = c.subarray(0, Math.min(c.length, buf.length - off)); buf.set(part, off); off += part.length; if (off >= buf.length) break; }
  return new TextDecoder('utf-8', { fatal: false }).decode(buf);
}

// Nytt försök bara när anslutningen bröts (kastat fel som inte är tidsgränsen, eller Cloudflares 520 i Workers):
// en sida som svarar, en tidsgräns och en domän som inte finns (530 i Workers) hämtas fortfarande en gång.
export async function fetchSite(url, fetchFn, timeoutMs = 8000) {
  const r = await fetchOnce(url, fetchFn, timeoutMs, UA);
  if ((r.status === 0 && r.error !== 'TimeoutError') || r.status === 520) {
    const r2 = await fetchOnce(url, fetchFn, timeoutMs, PLAIN_UA);
    if (r2.ok) return r2;
  }
  return r;
}
async function fetchOnce(url, fetchFn, timeoutMs, ua) {
  try {
    const res = await fetchFn(url, {
      redirect: 'follow',
      headers: { 'user-agent': ua, accept: 'text/html,application/xhtml+xml', 'accept-language': 'sv,en;q=0.5' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const ct = res.headers.get('content-type') || '';
    let html = '';
    if (!ct || ct.includes('html') || ct.includes('text')) html = await readLimited(res, 250000);
    else { try { await res.body?.cancel(); } catch { /* ignorera */ } }
    return { ok: res.ok, status: res.status, finalUrl: res.url || url, html };
  } catch (e) {
    // Out of fetches for this invocation (EW-D1-BUDGET): not an answer from the site, so no verdict; the caller stops.
    if (e && (e.name === 'NetBudgetError' || /too many subrequests/i.test(String(e.message || e)))) throw e;   // src/netbudget.js isNetLimit
    return { ok: false, status: 0, finalUrl: url, html: '', error: String((e && e.name) || e).slice(0, 60) };
  }
}

export function analyzeHtml(html, now = new Date()) {
  const info = {};
  // A fetched page is untrusted and up to 250 000 chars: the title, viewport, copyright and tag-strip regexes that were here
  // backtracked quadratically on it ('©' + 40 000 spaces: 3 s); now one pass each in src/linear.js (EW-REDOS-OLD)
  const lo = asciiLower(html);
  const t = titleText(html, lo);                                  // was html.match(/<title[^>]*>([^<]{0,200})/i)[1]
  info.title = t !== null ? t.replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim() : '';
  info.viewport = hasViewportMeta(html, lo);                      // was /<meta[^>]+name=["']?viewport/i.test(html)
  // was [...html.matchAll(/(?:©|&copy;|&#169;|copyright)\s*(?:&nbsp;|\s)*(\d{4})(?:\s*[-–]\s*(\d{4}))?/gi)]
  const years = copyrightYears(html, lo)
    .flatMap(m => [m[0], m[1]]).filter(Boolean).map(Number).filter(y => y > 1995 && y <= now.getFullYear() + 1);
  info.year = years.length ? Math.max(...years) : null;
  if (/new Date\(\)\.getFullYear\(\)|getFullYear\(\)/.test(html) && info.year && info.year < now.getFullYear()) info.year = null; // årtalet sätts av JS
  const bd = html.match(/https?:\/\/(?:www\.)?bokadirekt\.se\/[^"'\s<>)]+/i);
  info.bokadirekt = bd ? bd[0].slice(0, 300) : null;
  const other = Object.entries(BOOKING_HOSTS).find(([h]) => h !== 'bokadirekt.se' && new RegExp('https?://(?:[a-z0-9-]+\\.)?' + h.replace('.', '\\.'), 'i').test(html));
  info.booking = other ? other[1] : null;
  const b = BUILDERS.find(([re]) => re.test(html));
  info.builder = b ? b[1] : null;
  // was html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, ' ')
  const text = stripTags(html, lo).replace(/\s+/g, ' ').trim();
  const head = html.slice(0, 60000);
  info.parked = ((PARKED.test(head) || hostParked(head, lo.slice(0, 60000))) && html.length < 60000) || PARKED_TITLE.test(info.title) || PARKED_TEXT.test(text.slice(0, 20000));
  info.textLength = text.length;
  return info;
}

// Möjliga domäner för ett företag utan angiven hemsida, troligast först. strict = gissningen är så lös att sidan måste
// visa både namnet och orten (eller telefonnumret), eller ha namnet som titel, för att räknas; annars skulle en namne någon annanstans räcka.
const LEGAL = new Set(['ab', 'hb', 'kb', 'aktiebolag', 'handelsbolag', 'kommanditbolag', 'publ']);
const SMALL = new Set(['och', 'i', 'pa', 'by', 'the']);
const COUNTRY = ['sverige', 'sweden', 'svenska', 'scandinavia', 'norden'];
const MAX_GUESSES = 10;
function guessList(name, lead = {}) {
  const words = fold(name).split(' ').filter(w => w && !LEGAL.has(w));
  if (!words.length) return [];
  const core = words.filter(w => !SMALL.has(w)), joined = core.join('');
  const places = new Set([...COUNTRY, lead.city, lead.area].flatMap(p => fold(p).split(' ')).filter(p => p.length >= 3));
  const out = new Map();
  const add = (base, tld, strict = false, min = 4, as = name, byTitle = false) => { const d = base + tld; if (base.length >= min && d.length <= 63 && !out.has(d)) out.set(d, { d, strict, name: as, byTitle: byTitle && base.length >= 9 }); };
  const distinct = core.filter(w => !GENERIC.has(w));
  add(joined, '.se'); add(joined, '.nu');
  if (core.length > 1) add(core.join('-'), '.se');
  if (distinct.join('') !== joined) add(distinct.join(''), '.se', false, 5);
  const local = freeMailName(lead.email);                                     // salongx@gmail.com -> salongx.se
  if (local && words.some(w => w.length >= 4 && !GENERIC.has(w) && !places.has(w) && local.includes(w))) { add(local, '.se', true, 5, name, true); add(local, '.com', true, 5, name, true); }
  if (words.length > core.length) {                                           // "Popp i Topp" -> poppitopp.se
    add(words.join(''), '.se', true, 4, name, true);
    add(words.filter(w => SMALL.has(w) || !GENERIC.has(w)).join(''), '.se', true, 5, name, true);
  }
  add(joined, '.com', true, 4, name, true);
  const noPlace = words.filter((w, i) => !places.has(w) && !(w === 'i' && places.has(words[i + 1]))).filter(w => !SMALL.has(w));
  if (noPlace.length < core.length) { add(noPlace.join(''), '.se', true, 5, noPlace.join(' ')); add(noPlace.join(''), '.com', true, 5, noPlace.join(' ')); }   // "Elfirman X i Gävle" -> elfirmanx.se
  if (distinct.join('') !== joined) add(distinct.join(''), '.com', true, 5);
  return [...out.values()].slice(0, MAX_GUESSES);
}
export function guessDomains(name, lead) { return guessList(name, lead).map(g => g.d); }

function pageMatches(html, lead) {
  const text = fold(html.slice(0, 250000));
  const city = fold(lead.city || lead.area || '');
  const digits = String(lead.phone || '').replace(/\D/g, '').slice(-7);
  const rawDigits = html.replace(/\D/g, '');
  const strong = (city.length >= 3 && text.includes(city)) || (digits.length === 7 && rawDigits.includes(digits));
  const toks = tokens(lead.name);
  const nameHit = toks.length ? toks.every(t => text.includes(t)) : text.includes(fold(lead.name));
  return strong && nameHit ? 'strong' : nameHit ? 'weak' : null;
}

// Version av den gratis kontrollen. Höjs när den blir bättre: "ingen hemsida" från en äldre version kontrolleras om på natten.
export const CHECK_V = 3;   // 3: nytt försök med enkel agent (W44)

// Bedöm hemsidesläget för en salong. fetchFn = fetch (injiceras för tester).
export async function checkLead(lead, fetchFn, now = new Date()) {
  const res = { web_status: 'none', web_url: null, web_host: null, info: {}, bokadirekt_url: null };
  const website = fixUrl(lead.website);
  if (website) {
    const c = classifyUrl(website);
    if (c.kind === 'bokadirekt') return { ...res, web_status: 'bokadirekt', web_url: website, bokadirekt_url: website };
    if (c.kind === 'booking') return { ...res, web_status: 'booking', web_url: website, info: { platform: c.platform } };
    if (c.kind === 'social') {
      const g = await guessSite(lead, fetchFn, now);
      return g || { ...res, web_status: 'social', web_url: website };
    }
    let r = await fetchSite(website, fetchFn);
    if (!r.ok && website.startsWith('https://')) {
      const r2 = await fetchSite('http://' + website.slice(8), fetchFn);
      if (r2.ok) r = r2;
    }
    if (!r.ok) return { ...res, web_status: 'dead', web_url: website, web_host: c.host, info: { http: r.status, error: r.error || null } };
    const fc = classifyUrl(r.finalUrl);
    if (fc.kind === 'bokadirekt') return { ...res, web_status: 'bokadirekt', web_url: r.finalUrl, bokadirekt_url: r.finalUrl };
    if (fc.kind === 'booking') return { ...res, web_status: 'booking', web_url: r.finalUrl, info: { platform: fc.platform } };
    if (fc.kind === 'social') return { ...res, web_status: 'social', web_url: r.finalUrl };
    const info = analyzeHtml(r.html, now);
    if (info.parked || info.textLength < 80) return { ...res, web_status: 'parked', web_url: r.finalUrl, web_host: fc.host, info };
    return { ...res, web_status: 'ok', web_url: r.finalUrl, web_host: fc.host, info, bokadirekt_url: info.bokadirekt };
  }
  const g = await guessSite(lead, fetchFn, now);
  if (g) return g;
  const social = fixUrl(lead.facebook) || fixUrl(lead.instagram);
  if (social) return { ...res, web_status: 'social', web_url: social };
  return { ...res, info: { guessed: guessDomains(lead.name, lead), v: CHECK_V } };
}

// Most fetch() calls checkLead can make for this lead once a website from elsewhere (Google) is added, whatever that
// website turns out to be (EW-D1-BUDGET review L2, 2026-12-24): a social page runs the full guess search (own mail domain
// 3 tries, then every guess; fetchSite tries each one twice), any other site at most https + http, twice each.
// Redirect hops are not in this count (src/netbudget.js keeps 10 spare for them).
export function checkMaxFetches(lead) {
  const mail = emailDomain(lead.email);
  const guesses = guessList(lead.name, lead).filter(g => g.d !== mail).length;
  return Math.max(4, (mail ? 6 : 0) + 2 * guesses);
}

// Cloudflare tillåter 6 samtidiga anslutningar per anrop; fler köar medan tidsgränsen tickar. Därför högst 5 åt gången.
async function guessSite(lead, fetchFn, now) {
  // Domänen i företagets egen e-post (info@salongx.se) provas först och grundligt: den är nästan alltid deras.
  const mailDomain = emailDomain(lead.email);
  if (mailDomain) {
    const own = await ownDomainSite(mailDomain, lead, fetchFn, now);
    if (own) return own;
  }
  const guesses = guessList(lead.name, lead).filter(g => g.d !== mailDomain);
  let best = null;
  for (let i = 0; i < guesses.length; i += 5) {
    const results = await Promise.all(guesses.slice(i, i + 5).map(g => fetchSite('https://' + g.d + '/', fetchFn, 6000).then(r => ({ ...g, r }))));
    for (const { d, strict, name, byTitle, r } of results) {
      const page = usablePage(r, now);
      if (!page || page.info.textLength < 80) continue;
      const m = pageMatches(r.html, { ...lead, name });
      // Hela namnet som domän men orten saknas på sidan: "möjlig" när titeln också är namnet (poppitopp.se, "Salong Poppitopp").
      // Gäller inte kortare gissningar: på 250 riktiga företag gav det 7 namnar i andra städer mot 1 rätt (2026-12-21).
      const titled = byTitle && fold(page.info.title).replace(/ /g, '').includes(d.replace(/\.[a-z]+$/, '').replace(/-/g, ''));
      if (!m || (strict && m !== 'strong' && !titled)) continue;
      const cand = siteResult(m === 'strong' ? 'ok' : 'possible', r, page, d);
      if (!best || (best.web_status === 'possible' && cand.web_status === 'ok')) best = cand;
    }
    if (best && best.web_status === 'ok') break;
  }
  return best;
}

function usablePage(r, now) {
  if (!r.ok || !r.html) return null;
  const fc = classifyUrl(r.finalUrl);
  if (fc.kind !== 'site') return null;
  const info = analyzeHtml(r.html, now);
  return info.parked ? null : { host: fc.host, info };
}
function siteResult(status, r, page, d) {
  return { web_status: status, web_url: r.finalUrl, web_host: page.host, info: { ...page.info, guessedFrom: d }, bokadirekt_url: page.info.bokadirekt };
}

// Egen e-postdomän: många äldre sidor svarar bara med www eller utan https, och långsamma sidor får längre tid.
// En sida som byggs av skript har nästan ingen text i koden: då räcker det att titeln nämner företaget.
async function ownDomainSite(domain, lead, fetchFn, now) {
  const tries = [await fetchSite('https://' + domain + '/', fetchFn, 10000)];
  if (!tries[0].ok) tries.push(...await Promise.all(['https://www.', 'http://www.'].map(p => fetchSite(p + domain + '/', fetchFn, 10000))));
  for (const r of tries) {
    const page = usablePage(r, now);
    if (!page) continue;
    if (page.info.textLength >= 80) return siteResult(pageMatches(r.html, lead) === 'strong' ? 'ok' : 'possible', r, page, domain);
    const title = fold(page.info.title);
    if (tokens(lead.name).some(t => title.includes(t))) return siteResult('possible', r, page, domain);
  }
  // Nästan ingen text men skript: ett robotskydd ("Laddar…") eller en sida som byggs i webbläsaren. Vi vet inte vad en
  // besökare ser, så en människa får titta (2026-12-21: en målarfirma med riktig sida räknades som "ingen hemsida").
  for (const r of tries) {
    const page = usablePage(r, now);
    if (page && /<script/i.test(r.html)) return siteResult('possible', r, page, domain);
  }
  // Servern finns men hann inte svara, spärrar vår kontroll eller är tillfälligt trasig: hellre "kolla" än ett mejl som
  // säger att de saknar hemsida. 404 och domäner som inte finns räknas fortfarande som ingen hemsida.
  // I Workers svarar en domän som inte finns med 530 (och 521/523/525/526 när servern inte går att nå), inte med ett fel:
  // de räknas alltså som ingen hemsida. 522 och 524 är Cloudflares tidsgränser.
  const busy = tries.find(r => [401, 403, 429].includes(r.status) || (r.status >= 500 && r.status <= 511));
  if (busy || tries.every(r => r.error === 'TimeoutError' || r.status === 522 || r.status === 524)) return { web_status: 'possible', web_url: 'https://' + domain + '/', web_host: domain,
    info: { guessedFrom: domain, http: busy ? busy.status : 0, error: busy ? null : 'TimeoutError' }, bokadirekt_url: null };
  return null;
}

// Poäng 0–100: hur bra kandidat salongen är att ringa.
export function scoreLead(l, now = new Date()) {
  const why = [];
  if (l.chain) return { score: 0, why: 'Kedja: ' + (l.chain_reason || 'markerad') };
  let s;
  switch (l.web_status) {
    case 'bokadirekt': s = 95; why.push('Ingen egen hemsida, bara Bokadirekt'); break;
    case 'booking': s = 90; why.push('Ingen egen hemsida, bara bokningssida'); break;
    case 'none': s = 85; why.push('Ingen hemsida hittad'); break;
    case 'social': s = 85; why.push('Bara Facebook/Instagram'); break;
    case 'dead': s = 85; why.push('Hemsidan fungerar inte'); break;
    case 'parked': s = 80; why.push('Domänen är tom eller parkerad'); break;
    case 'possible': s = 50; why.push('Kan ha en hemsida – kontrollera'); break;
    case 'ok': {
      let info = {}; try { info = typeof l.web_info === 'string' ? JSON.parse(l.web_info) : (l.web_info || {}); } catch { /* tom */ }
      s = 15;
      if (info.viewport === false) { s += 40; why.push('Hemsidan är inte mobilanpassad'); }
      if (info.year && info.year <= now.getFullYear() - 5) { s += 25; why.push('Hemsidan verkar gammal (© ' + info.year + ')'); }
      if (!why.length) why.push('Har en fungerande hemsida');
      s = Math.min(s, 75);
      break;
    }
    default: s = 50; why.push('Hemsida ej kontrollerad');
  }
  if (l.has_bokadirekt === 1 && ['none', 'social', 'parked', 'dead'].includes(l.web_status)) { s += 5; why.push('har Bokadirekt'); }
  if (l.source === 'scb' && l.email) { s += 5; why.push('har e-post utan spärr (SCB)'); }
  if (!l.phone && !l.has_phone) { s -= 40; why.push('telefonnummer saknas'); }
  if (l.unsure) { s -= 15; why.push(l.unsure.toLowerCase()); }
  return { score: Math.max(0, Math.min(100, s)), why: why.join(' · ') };
}

// Rensa och normalisera en post som kommer från webbläsaren (OpenStreetMap eller manuellt tillagd).
export function cleanIncoming(x, area) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;   // null eller annat än en post: räknas som ogiltig rad (EW-TESTGAP-b)
  const str = (v, n) => (v == null ? null : String(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) || null);
  const name = str(x.name, 120);
  if (!name) return null;
  const phone = normPhone(x.phone);
  const lat = Number(x.lat), lon = Number(x.lon);
  return {
    source: x.source === 'manual' ? 'manual' : 'osm',
    source_id: str(x.source_id, 60) || ('m' + Date.now() + Math.random().toString(36).slice(2, 7)),
    name, norm_name: normName(name),
    phone, phone_display: phone ? fmtPhone(phone) : null,
    email: str(x.email, 120),
    website: fixUrl(x.website),
    facebook: fixUrl(x.facebook), instagram: fixUrl(x.instagram),
    street: str(x.street, 120), postcode: str(x.postcode, 12), city: str(x.city, 60) || str(area, 60),
    area: str(area, 60), lat: Number.isFinite(lat) ? lat : null, lon: Number.isFinite(lon) ? lon : null,
    kind: x.kind === 'barber' ? 'barber' : 'salon', brand: str(x.brand, 60),
  };
}

// ── Google Places (New) ─────────────────────────────────────
// Fälten som hämtas. Telefon och hemsida gör att anropen räknas som "Enterprise" hos Google
// (1 000 gratis per månad och typ av anrop). Inga recensioner eller liknande hämtas.
export const GOOGLE_FIELDS = ['id', 'displayName', 'formattedAddress', 'addressComponents', 'nationalPhoneNumber', 'internationalPhoneNumber',
  'websiteUri', 'businessStatus', 'primaryType', 'types', 'googleMapsUri', 'location'];
export const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/;
const HAIR_TYPES = ['hair_salon', 'hair_care', 'barber_shop'];
const TYPE_SV = { beauty_salon: 'skönhetssalong', nail_salon: 'nagelsalong', spa: 'spa', massage: 'massage', beautician: 'skönhetssalong',
  tanning_studio: 'solarium', makeup_artist: 'makeupartist', skin_care_clinic: 'hudvårdsklinik', sauna: 'bastu', wellness_center: 'friskvård',
  store: 'butik', clothing_store: 'klädbutik', point_of_interest: 'plats' };

// Gör om ett svar från Google till det format admin använder. Sparas aldrig i databasen.
export function normPlace(p) {
  if (!p || !PLACE_ID.test(String(p.id || ''))) return null;
  const comp = t => (p.addressComponents || []).find(c => (c.types || []).includes(t))?.longText || null;
  const phone = normPhone(p.internationalPhoneNumber || p.nationalPhoneNumber);
  const street = [comp('route'), comp('street_number')].filter(Boolean).join(' ') || null;
  const lat = Number(p.location?.latitude), lon = Number(p.location?.longitude);
  return {
    id: p.id, name: String(p.displayName?.text || '').trim().slice(0, 120) || null,
    phone, phone_display: phone ? fmtPhone(phone) : null, website: fixUrl(p.websiteUri),
    street, postcode: comp('postal_code'), city: comp('postal_town') || comp('locality'),
    address: String(p.formattedAddress || '').replace(/, (Sverige|Sweden)$/, '').slice(0, 200) || null,
    lat: Number.isFinite(lat) ? lat : null, lon: Number.isFinite(lon) ? lon : null,
    maps_url: /^https:\/\/(maps\.google\.com|www\.google\.com|goo\.gl|maps\.app\.goo\.gl)\//.test(p.googleMapsUri || '') ? p.googleMapsUri : null,
    status: p.businessStatus || null, primary: p.primaryType || null,
    types: Array.isArray(p.types) ? p.types.slice(0, 20).map(String) : [],
  };
}

// ── Inga fler kalla samtal (Oliver, 2026-12-16) ─────────────
// Oliver valde att sluta ringa salonger. Samtalslistan töms en gång: alla salonger och deras samtal raderas,
// utom de som själva bett om något (beställt, intresserade, vill ha mejl, bett om att bli uppringda).
// Salonger från SCB (mejlutskicket) rörs inte. Körs av nattjobbet från STOP_CALLS_FROM, bara en gång (meta-raden).
export const STOP_CALLS_FROM = '2026-12-19';
// Vilka salonger rensningen tar. Samma villkor räknas i /api/stats/outreach (STOP_CALLS_LEFT_SQL), så att Atlas kan
// visa att rensningen körts och att inget blivit kvar (integritetssidans löfte).
// Nej tack och "ring inte" stannar (EW-CALLLIST-NEJ, 2026-12-24): en sådan rad från OSM, Google eller manuellt tillagd
// har inget org.nr, och den är det enda som håller samma salong ute ur SCB-hämtningen (scb.js matchar ett SCB-företag
// mot en befintlig salong på telefon eller namn + ort, findDuplicate). Raderad kom salongen tillbaka från SCB med sitt
// AB-nummer och en gmail-adress och valdes för ett första mejl (tests/calllist-nej.test.mjs). Raden behålls som spärr,
// utan sina samtal; 6-månadersgallringen behåller sedan bara namn, telefon och ort (RETENTION_SQL, KEEP_AS_BLOCK).
const STOP_CALLS_OPTED_OUT = `(coalesce(do_not_call, 0) <> 0 OR coalesce(outcome, '') IN ('no_contact', 'not_interested'))`;
export const STOP_CALLS_WHERE = `coalesce(source, '') <> 'scb' AND coalesce(ordered, 0) = 0 AND coalesce(interested, 0) = 0
    AND coalesce(email_ok, 0) = 0 AND coalesce(outcome, '') NOT IN ('ordered', 'interested', 'email_info', 'callback')
    AND NOT ${STOP_CALLS_OPTED_OUT}`;
export const STOP_CALLS_SQL = [
  `DELETE FROM leads WHERE ${STOP_CALLS_WHERE}`,
  `DELETE FROM calls WHERE lead_id NOT IN (SELECT id FROM leads)
    OR lead_id IN (SELECT id FROM leads WHERE coalesce(source, '') <> 'scb' AND coalesce(ordered, 0) = 0 AND ${STOP_CALLS_OPTED_OUT})`,
  `INSERT OR IGNORE INTO meta (k, v) VALUES ('call_list_emptied', datetime('now'))`,
];
export const STOP_CALLS_LEFT_SQL = `SELECT COUNT(*) AS n FROM leads WHERE ${STOP_CALLS_WHERE}`;

// ── Gallring (integritetssidan lovar 6 månader) ─────────────
// Körs varje natt av workern. En salong räknas som inaktiv när inget hänt på 6 månader (skapad, ändrad, uppringd
// eller mejlad) och det inte finns en kommande återkoppling. Beställda salonger behålls (avtal och bokföring),
// liksom de som sagt att de är intresserade.
// - Nej tack, ring inte, fel i listan eller har redan hemsida: bara namn, telefon och ort behålls, så att samma
//   salong inte hamnar i listan och blir uppringd igen. Kontaktuppgifter, adress, länkar och anteckningar tas bort.
//   Ett nej tack på en SCB-rad når aldrig hit: nattjobbet raderar hela raden redan efter en dag, när den varaktiga
//   spärren håller företaget (src/suppress.js pruneOptedOut, EW-NEJ-MINIMAL). Kvar här blir rader som spärren inte kan
//   hålla: nej tack från OSM, Google och manuellt tillagda (de håller samma salong ute ur SCB-hämtningen via telefon och
//   namn + ort, EW-NEJ-MINIMAL-c), spärrade i SCB, studsar, fel i listan och har hemsida.
//   Vad spärren läser (EW-BLOCKROW-SLIM, 2026-12-24) och därför står kvar: source + source_id (samma OSM-nod eller
//   Google-plats läggs inte in igen), org_nr (SCB matchar på det), phone, norm_name, city, area (scb.js findDuplicate och
//   Google-importen: telefon eller namn + ort), name och phone_display (samma namn och nummer, för adminen), statusfälten
//   (do_not_call, outcome, wrong_reason, chain, datum: villkoren här, ångra i adminen och räknarna) och web_checked_at /
//   google_checked_at (utan dem kontrolleras raden igen och hemsidan hämtas tillbaka). Allt annat som beskriver salongen
//   tas bort: kontaktuppgifter, adress, länkar, anteckningar, plats-ID, hemsidevärd, e-postserver och de uträknade
//   texterna (why, unsure, chain_reason, brand, has_bokadirekt). score står kvar: ett tal, adminen sorterar på det.
// - Alla andra inaktiva salonger raderas helt, med sina samtal.
const STALE = `coalesce(ordered, 0) = 0 AND coalesce(interested, 0) = 0
  AND (follow_up IS NULL OR follow_up < date('now'))
  AND max(coalesce(created_at, ''), coalesce(updated_at, ''), coalesce(last_call, ''), coalesce(emailed, '')) < datetime('now', '-6 months')`;
// coalesce överallt: med NULL blir NOT (...) okänt i SQL och raden skulle aldrig gallras. Nej tack = varje värde utom 0
// (EW-FAILCLOSED-b, 2026-12-24: "= 1", så 2 eller 'ja' raderades helt och kunde läggas in och mejlas igen).
// "Vill inte bli kontaktad" (no_contact) är ett nej tack (samma som STOP_CALLS i EW-CALLLIST-NEJ): utan det raderades en
// sådan rad helt om do_not_call inte också var satt, och salongen kunde komma tillbaka från SCB (EW-BLOCKROW-SLIM).
// blockRow('leads.') is the same test on a named table (an UPSERT's DO UPDATE WHERE). Every automatic import or check that
// writes onto an existing row leaves a block row as it is (EW-OSM-REFILL, 2026-12-24): the OSM re-import, the shared-name
// flag, the free website check and the Google step would otherwise put back what the 6-month job cleared.
export const blockRow = (t = '') => `(coalesce(${t}do_not_call, 0) <> 0 OR ${t}wrong_reason IS NOT NULL OR coalesce(${t}outcome, '') IN ('no_contact', 'not_interested', 'has_site'))`;
const KEEP_AS_BLOCK = blockRow();
// Kolumnerna som gallras på en spärrad rad (se ovan vad som står kvar och varför).
export const BLOCK_ROW_DROP = ['email', 'website', 'facebook', 'instagram', 'street', 'postcode', 'lat', 'lon', 'web_url', 'web_host',
  'web_info', 'bokadirekt_url', 'has_bokadirekt', 'notes', 'place_id', 'mail_host', 'mail_host_at', 'why', 'unsure', 'chain_reason', 'brand'];
export const RETENTION_SQL = [
  `UPDATE leads SET ${BLOCK_ROW_DROP.map(c => c + ' = NULL').join(', ')}
    WHERE ${STALE} AND ${KEEP_AS_BLOCK}
    AND (${BLOCK_ROW_DROP.map(c => c + ' IS NOT NULL').join(' OR ')})`,
  `DELETE FROM leads WHERE ${STALE} AND NOT ${KEEP_AS_BLOCK}`,
  `DELETE FROM calls WHERE lead_id NOT IN (SELECT id FROM leads)`,
];

// Säger Google att platsen i första hand är något annat än en frisör?
export function googleTypeNote(p) {
  const prim = p && p.primary;
  if (!prim || HAIR_TYPES.includes(prim)) return null;
  return 'Google anger huvudtypen ' + (TYPE_SV[prim] || prim.replace(/_/g, ' ')) + ', inte frisör';
}

// ── SCB (Företagsregistret) ─────────────────────────────────
// Rader från SCB:s API bedöms här, i minnet, innan något sparas: enskild firma, spärrade, nedlagda, fel ort och
// kedjor når aldrig databasen. Koderna (juridisk form, storleksklass) läses från SCB:s kodtabeller och skickas in i
// ctx, de hårdkodas inte. Fältnamn enligt SCB:s OpenAPI-fil (apiafr.scb.se/swagger/v1/swagger.json, 2026-12-16).

// E-post hos stora e-posttjänster säger inget om salongens egen domän. fortnox.se (bokföringstjänsten) är aldrig
// företagets egen sida (W41, 2026-12-22: fyra företag i poolen hade en adress där).
const FREE_MAIL = ['fortnox.se', 'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.se', 'outlook.com', 'outlook.se', 'live.com', 'live.se',
  'msn.com', 'icloud.com', 'me.com', 'mac.com', 'yahoo.com', 'yahoo.se', 'telia.com', 'spray.se', 'bredband.net', 'bahnhof.se',
  'comhem.se', 'tele2.se', 'post.com', 'mail.com', 'glocalnet.net', 'passagen.se', 'home.se', 'protonmail.com', 'proton.me', 'gmx.com', 'aol.com'];

// Namnet i en gratis e-postadress (salong.x@gmail.com -> salongx), eller null när adressen har egen domän eller saknas.
function freeMailName(email) {
  const s = String(email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(s) || emailDomain(s)) return null;
  return fold(s.split('@')[0]).replace(/ /g, '') || null;
}

// Domänen i en e-postadress (info@salongx.se -> salongx.se), eller null för gratis e-post och skräp.
export function emailDomain(email) {
  const m = String(email || '').trim().toLowerCase().match(/^[^@\s]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/);
  if (!m) return null;
  const d = m[1].replace(/^www\./, '');
  if (!/\.[a-z]{2,}$/.test(d) || FREE_MAIL.some(f => d === f || d.endsWith('.' + f))) return null;
  return d;
}

const digitsOnly = v => String(v == null ? '' : v).replace(/\D/g, '');

// Organisationsnummer för juridiska personer har 2 eller mer som tredje siffra (enskild firma = personnummer,
// där siffrorna 3–4 är en månad 01–12). Ett extra skydd utöver juridisk form: ett personnummer sparas aldrig.
export function isLegalEntityNr(nr) {
  const d = digitsOnly(nr);
  const ten = d.length === 12 && d.startsWith('16') ? d.slice(2) : d;
  return ten.length === 10 && Number(ten[2]) >= 2;
}

// Huvudbranschen (rangordning 1) som bara siffror, eller null om SCB inte skickade någon.
function mainSni(row) {
  if (!Array.isArray(row.naringsgrenar) || !row.naringsgrenar.length) return null;
  const main = [...row.naringsgrenar].sort((a, b) => (a.rangordning ?? 99) - (b.rangordning ?? 99))[0];
  return digitsOnly(main && main.naringsgren) || null;
}

// Ska raden in i säljlistan? ctx = { kommun, sni, okJur: [koder för AB/HB/KB], okSize: [storleksklasser] eller null,
// blocklist }. Svar: { keep: true } eller { keep: false, reason } där reason är form/closed/kommun/block/size/sni/chain.
export function scbKeep(row, ctx) {
  if (!row || typeof row !== 'object') return { keep: false, reason: 'form' };
  const okJur = (ctx.okJur || []).map(String);
  if (!isLegalEntityNr(row.orgNr) || !okJur.includes(String(row.jurform))) return { keep: false, reason: 'form' };
  if (row.slutDat) return { keep: false, reason: 'closed' };
  if (ctx.kommun && String(row.kommunSate || '') !== String(ctx.kommun)) return { keep: false, reason: 'kommun' };
  // SCB:s kodlistor: 1 = ingen spärr, 2 (och 3 för telefon) = spärr. Kontrollerat på 18 347 frisörer 2026-12-17
  // (1 hos 99,8 %). Saknat värde räknas som ingen spärr. Telefonspärr respekteras också.
  if (['reklamSparrTyp', 'epostSparrTyp', 'telefonSparrTyp'].some(k => row[k] != null && row[k] !== '' && Number(row[k]) !== 1)) return { keep: false, reason: 'block' };
  if (ctx.okSize && !ctx.okSize.map(String).includes(String(row.anstKl))) return { keep: false, reason: 'size' };
  if (ctx.sni && mainSni(row) && mainSni(row) !== digitsOnly(ctx.sni)) return { keep: false, reason: 'sni' };
  if (Number(row.aeAnt || 0) > 2) return { keep: false, reason: 'chain' };
  if (judgeLead({ name: row.namn }, ctx.blocklist || []).chain) return { keep: false, reason: 'chain' };
  return { keep: true };
}

// Finns salongen redan i listan från en annan källa? Samma telefonnummer, eller samma namn på samma ort/område.
// row = { phone, names: [normaliserade namn att jämföra med], city }, candidates = rader med phone, norm_name, city, area.
// Samma regel som Google-importen alltid haft; nu delad så att SCB-importen använder exakt samma.
export function findDuplicate(row, candidates, area) {
  const names = (row.names || []).filter(Boolean);
  const places = [fold(row.city), fold(area)];
  return candidates.find(d => (row.phone && d.phone === row.phone) ||
    (names.includes(d.norm_name) && [d.city, d.area].some(x => x && places.includes(fold(x))))) || null;
}

// SCB skriver orter med versaler (GÄVLE). Samma form som övriga källor (Gävle), annars räknas det som två orter.
const titleCase = s => (s ? s.toLocaleLowerCase('sv').replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toLocaleUpperCase('sv')) : s);

// Gör om en SCB-rad (som scbKeep godkänt) till samma form som cleanIncoming ger, plus org_nr.
// Huvudbranschen 96.220 (skönhetsvård) blir kind 'beauty', 43.210 (elinstallationer) 'trades', 43.221 (VVS) 'plumbing', 43.341 (måleri) 'painting', annars 'salon'.
// Saknar raden huvudbransch gäller listan den kom från (listSni, t.ex. 43.210): annars fick en elfirma en frisördemo (EW-DEMO-WALK 2026-12-23).
const KIND_FOR_SNI = { '96220': 'beauty', '43210': 'trades', '43221': 'plumbing', '43341': 'painting' };
export function scbToLead(row, area, listSni) {
  const str = (v, n) => (v == null ? null : String(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) || null);
  const name = str(row.namn, 120);
  if (!name || !isLegalEntityNr(row.orgNr)) return null;
  const orgNr = digitsOnly(row.orgNr).slice(-10);
  const phone = normPhone(row.tel);
  const email = str(row.epost, 120);
  const pa = row.postAdress || {};
  return {
    source: 'scb', source_id: orgNr, org_nr: orgNr,
    name, norm_name: normName(name),
    phone, phone_display: phone ? fmtPhone(phone) : null,
    email: email && /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email) ? email.toLowerCase() : null,
    website: null, facebook: null, instagram: null,
    street: str(pa.gatuAdress, 120), postcode: str(pa.postNr, 12), city: titleCase(str(pa.postOrt, 60)) || str(area, 60),
    area: str(area, 60), lat: null, lon: null, kind: KIND_FOR_SNI[mainSni(row) || digitsOnly(listSni)] || 'salon', brand: null,
  };
}
