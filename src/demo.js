// Per-salon demo pages (Oliver chose this on 2026-12-16): Grundmall (mall1) with the salon's own name and town,
// served at /demo/<slug>, hidden from search engines and deleted after 30 days.
// Same rules as the vault's scripts/demo-lead.mjs (mall1 branch). Every rule must match: a changed template
// throws instead of leaving the sample salon's invented facts in a real company's demo.

import { displayName, displayStreet, mapStreet } from './names.js';
import { demoNoteSpan, hoursSplit, firstH1Span, mapLinkSpan, mapCaptionSpan, servicesGridSpan, bookingNoteSpan, joinDashes } from './linear.js';
import { BOOKING_HOSTS } from './booking-hosts.js';
// ew-deliver.mjs (vault) reads the map rule from here, so a delivered page's map asks for the same place as the demo's
export { mapStreet };

export const DEMO_DAYS = 30;

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// URL part from the company name: å/ä/ö -> a/a/o, lower case, dashes, at most 60 characters cut at a word.
export function demoSlug(company) {
  // An apostrophe joins the word ("Johnsson's" -> johnssons, not johnsson-s: EW-DEMO-SWEEP 2026-12-23, 8 of 999 names)
  let slug = String(company || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['’´`]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (slug.length > 60) slug = slug.slice(0, 61).replace(/-[^-]*$/, '') || slug.slice(0, 60);
  return slug;
}

// Booking pages we link as the salon's own (the Places "website" of a salon without a site is often this). 2026-12-17
// EW-BOOKING-SITES (2026-12-24): every booking host the lead scoring knows (src/booking-hosts.js), not only Bokadirekt, so
// the "Bara bokningssida" leads (Booksy, Timma, Fresha ...) get buttons to their own page. The exact host or a subdomain
// of it, never a login/admin page or subdomain, never a bare home or language page. Same rule in enkel-webb-formular.html.
const BOOKING_HOST_LIST = Object.keys(BOOKING_HOSTS);
// EW-DEMO-COLDREV (2026-12-24): an admin label anywhere left of the booking host (www.admin.<host>), and a login word ending
// in an extension or ;parameter (/login.php, /login;jsessionid=1) or written with %-escapes (/%6Cogin) count too.
const BOOKING_ADMIN_SUB = /(^|\.)(admin|partners?|business|biz|login|auth|account|dashboard|portal|api|konto)\./i;
const BOOKING_ADMIN_PATH = /\/(log-?in|logga-?in|sign-?in|sign-?up|admin|biz|dashboard|account|konto|mina-?sidor|auth|oauth|partners?|settings|backoffice)([\/;]|\.[a-z0-9]{1,6}([\/;]|$)|$)/i;
const decodedPath = p => { try { return decodeURIComponent(p); } catch { return p; } };
// Longer than 500 characters is no booking page anyone types (a tracking link or junk): no button, like the order form,
// the Worker (src/orders.js BOOKING_MAX) and ew-deliver.mjs (EW-DEMO-COLDREV-LOWS 2026-12-24).
export const BOOKING_MAX = 500;
export function bookingHost(website) {
  try {
    if (String(website || '').trim().length > BOOKING_MAX) return null;
    const u = new URL(String(website || ''));
    if (u.href.length > BOOKING_MAX) return null;   // as linked: å/ä/ö are %-encoded (EW-LOWS-REV2323 2026-12-25)
    const host = u.hostname.toLowerCase();
    const base = BOOKING_HOST_LIST.find(h => host === h || host.endsWith('.' + h));
    // no user name or password in the link (EW-FORM-HTTPS, 2026-12-23): it would stand on every booking button
    if (u.protocol !== 'https:' || u.username || u.password || !base || BOOKING_ADMIN_SUB.test(host.slice(0, -base.length))) return null;
    if (u.pathname.length <= 1 || /^\/[a-z]{2}(-[a-z]{2})?\/?$/i.test(u.pathname) || BOOKING_ADMIN_PATH.test(decodedPath(u.pathname))) return null;
    return { url: u.href, host: base, platform: BOOKING_HOSTS[base] };
  } catch { return null; }
}
export function bookingUrl(website) { const b = bookingHost(website); return b ? b.url : null; }

// One-click order (2026-12-17): the existing order form, pre-filled through its URL parameters (namn, telefon, adress, paket).
const BRANSCH_FOR_KIND = { trades: 'el', plumbing: 'vvs', painting: 'maleri' };
// The demo banner's 'EnkelWebben' link: trades leads land on the front page in their own trade's words (plan C5, 2026-12-17),
// beauty leads on the beauty landing page, since the plain front page speaks of hair salons (EW-WALK-b, 2026-12-23).
// Salons and barbers keep the plain front page (it is in hair salon words). admin.html HOME_PAGE gives the same links.
const HOME_FOR_KIND = { beauty: '/hemsida-for-skonhetssalonger' };
export function homeLink(kind) {
  if (BRANSCH_FOR_KIND[kind]) return `https://enkelwebben.se/?bransch=${BRANSCH_FOR_KIND[kind]}`;
  return HOME_FOR_KIND[kind] ? `https://enkelwebben.se${HOME_FOR_KIND[kind]}` : 'https://enkelwebben.se';
}
// The form shows the phone and postcode as the demo did (W49b, 2026-12-22): ew-deliver.mjs normPhone() and splitAddress()
// read "070-555 01 01" and "461 30" the same as "+46705550101" and "46130". The display form is used only when it is the same number.
const sameNumber = (display, phone) => {
  const d = String(display || '').trim(), n = d.replace(/[^\d+]/g, '');
  return /^[\d +()-]{6,24}$/.test(d) && (n.startsWith('0') ? '+46' + n.slice(1) : n) === phone;
};
export function orderLink({ name, city, street, postcode, phone, phone_display, slug, kind, website }) {
  const q = new URLSearchParams({ namn: String(name || '').trim(), paket: 'grund' });
  if (BRANSCH_FOR_KIND[kind]) q.set('bransch', BRANSCH_FOR_KIND[kind]);   // the form swaps the salon words for trade ones (2026-12-17)
  else if (isBarber({ name, kind })) q.set('tjanster', 'barber');   // the form pre-fills barber services, not colouring (2026-12-20)
  else if (isNails({ name, kind })) q.set('tjanster', 'nails');   // nail studios their nail services (EW-NAILS, 2026-12-23)
  else if (isBeauty({ name, kind })) q.set('tjanster', 'beauty');   // and beauty salons their beauty services (2026-12-20)
  if (/^[a-z0-9-]{1,72}$/.test(String(slug || ''))) q.set('demo', String(slug));   // the order mail names the demo it came from
  if (/^\+46\d{6,12}$/.test(String(phone || ''))) q.set('telefon', sameNumber(phone_display, String(phone)) ? String(phone_display).trim() : String(phone));
  const pc = String(postcode || '').trim().replace(/^(\d{3})\s?(\d{2})$/, '$1 $2');
  const adr = [String(street || '').trim(), [pc, String(city || '').trim()].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  if (adr) q.set('adress', adr);
  // The booking page the demo's buttons go to fills the form's booking field (EW-DEMO-WALK 2026-12-24). Not for trades:
  // their form uses that field for "Område ni jobbar i".
  const book = BRANSCH_FOR_KIND[kind] ? null : bookingUrl(website);
  if (book) q.set('bokning', book);
  return `/enkel-webb-formular?${q}`;
}

// ── Opening hours and rating from Google, fetched when the demo is viewed (2026-12-17) ──
// Google's terms (Maps Service Specific Terms, last modified 2026-12-16) allow storing only place IDs (and lat/lng
// for 30 days), so hours and rating are never saved: the demo's own script asks /demo/<slug>/fakta after the page
// has loaded, the worker asks Google live and answers with these two plain values. Missing or odd data = nothing shown.
const DAY_SV = ['måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag', 'lördag', 'söndag'];
const DAY_SHORT = ['Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör', 'Sön'];
export function hoursLines(weekdayDescriptions) {
  if (!Array.isArray(weekdayDescriptions) || weekdayDescriptions.length !== 7) return null;
  const times = [];
  for (let i = 0; i < 7; i++) {
    const m = String(weekdayDescriptions[i] || '').match(/^\s*([a-zåäö]+)\s*:\s*(.{1,60})$/i);
    if (!m || m[1].toLowerCase() !== DAY_SV[i]) return null;
    const t = joinDashes(m[2].replace(/[\u2009\u202f\u00a0]/g, ' ')).replace(/\s+/g, ' ').trim();   // joinDashes: one pass (EW-REDOS-USER-REST)
    if (!/^(Stängt|Öppet dygnet runt|(\d{1,2}[:.]\d{2}–\d{1,2}[:.]\d{2})(, \d{1,2}[:.]\d{2}–\d{1,2}[:.]\d{2})*)$/i.test(t)) return null;
    times.push(t.charAt(0).toUpperCase() + t.slice(1));
  }
  const out = [];
  for (let i = 0; i < 7;) {
    let j = i;
    while (j + 1 < 7 && times[j + 1] === times[i]) j++;
    out.push(`${j > i ? DAY_SHORT[i] + '–' + DAY_SHORT[j] : DAY_SHORT[i]} ${times[i]}`);
    i = j + 1;
  }
  return out;
}
// Shown only when it helps the salon: 4.0 or better from at least 5 reviews.
export function ratingLine(rating, count) {
  const r = Number(rating), n = Number(count);
  if (!Number.isFinite(r) || !Number.isInteger(n) || r < 4 || r > 5 || n < 5) return null;
  return `${r.toFixed(1).replace('.', ',')} av 5 på Google (${n} omdömen)`;
}
// Runs in the visitor's browser. Builds text nodes only (never HTML from the answer).
const FACTS_SCRIPT = `<script>(function(){var b=document.getElementById('demo-hours');if(!b||!window.fetch)return;
fetch(location.pathname.replace(/\\/$/,'')+'/fakta',{credentials:'omit'}).then(function(r){return r.status===200?r.json():null}).then(function(d){
if(!d||!d.hours||!d.hours.length)return;b.textContent='';d.hours.forEach(function(l,i){if(i)b.appendChild(document.createElement('br'));b.appendChild(document.createTextNode(String(l)))});
if(d.rating){b.appendChild(document.createElement('br'));b.appendChild(document.createElement('br'));b.appendChild(document.createTextNode(String(d.rating)))}
var s=document.createElement('small');s.style.cssText='display:block;margin-top:8px;opacity:.7;font-size:12px';
s.appendChild(document.createTextNode('Källa: Google Maps ('));var a=document.createElement('a');a.href='https://maps.google.com/help/terms_maps/';a.textContent='villkor';s.appendChild(a);
s.appendChild(document.createTextNode(', '));var q=document.createElement('a');q.href='https://policies.google.com/privacy';q.textContent='integritet';s.appendChild(q);s.appendChild(document.createTextNode(')'));b.appendChild(s);
var f=document.getElementById('demo-note');if(f)f.textContent='Priser och bilder på den här sidan är exempel.'}).catch(function(){})})();</script>`;

// Barbershops get barber services instead of the salon's colouring (Oliver's test 2026-12-20 showed a barbershop
// demo listing 'Färgning 799 kr'). Barber = lead kind 'barber' (Google/OSM import) or the name says so.
const BARBER_NAME = /barber|herrfris|herr\s*frisör|frisör för herr|herrsalong|gentlem[ae]n/i;
export function isBarber({ name, kind } = {}) {
  return kind === 'barber' || BARBER_NAME.test(String(name || ''));
}
const BARBER_SERVICES = [
  ['Herrklippning', 'Klippning med sax och maskin, avslutas med styling.', '350 kr'],
  ['Fade', 'Skin fade eller low fade, med skarpa konturer.', '400 kr'],
  ['Skägg', 'Trimning och formning av skägget, med rakade linjer.', '250 kr'],
];
// Beauty salons (SNI 96.220: skin, nails, brows, lashes) get beauty services and wording instead of hair (2026-12-20:
// the nightly refill imports them and mall1 is written for a hair salon). A barber name still wins (isBarber first).
export function isBeauty({ name, kind } = {}) {
  return kind === 'beauty' && !isBarber({ name });
}
const BEAUTY_SERVICES = [
  ['Ansiktsbehandling', 'Rengöring, peeling och mask, anpassat efter din hud.', '795 kr'],
  ['Manikyr', 'Formning, nagelbandsvård och lack.', '450 kr'],
  ['Bryn & fransar', 'Formning, färg och lyft av bryn och fransar.', '350 kr'],
];
// Nail studios (EW-NAILS, 2026-12-23): 15 of the 118 beauty leads in the pool are nail studios (all 15 say nail/nails in
// the name) and got a facial treatment first. A beauty lead whose name says nails gets nail services; the order form has
// the same set (?tjanster=nails). Only beauty leads switch (a hair salon "Hår & Nails" keeps hair), a barber name still wins.
// "nail" needs a word start and a known ending (not Snail, Nailah); nagel/naglar/manikyr also inside Swedish compounds (Lyxnaglar).
// Nails written together with the ending counts too (Nailsbar, NailsStudio: EW-REL-REVIEW, 2026-12-23).
const NAILS_NAME = /\bnails?\b|\bnails?(?=studio|bar|art|design|salon|lounge|spa|room|house|care)|nagel|naglar|manikyr/i;
export function isNails({ name, kind } = {}) {
  return isBeauty({ name, kind }) && NAILS_NAME.test(String(name || ''));
}
// Prices in the middle of six public price lists (Stockholm, Göteborg, Uppsala, Jönköping, Karlstad, Malmö; read 2026-12-23,
// sources in the vault: projects/enkelwebben/nails-services-2026-12-23.md). Marked as examples on the page like the others.
const NAILS_SERVICES = [
  ['Gellack', 'Manikyr med formning, nagelbandsvård och gellack i valfri färg.', '450 kr'],
  ['Nagelförlängning', 'Nytt set i gelé eller akryl, med gellack i valfri färg.', '600 kr'],
  ['Påfyllning', 'Påfyllning av gelé eller akryl efter 3–4 veckor.', '550 kr'],
];
function servicesHtml(list) {
  return '<div class="services-grid">\n' + list.map(([n, d, p], i) =>
    `      <div class="service-item reveal reveal-delay-${i + 1}">\n        <p class="service-name">${n}</p>\n        <p class="service-desc">${d}</p>\n        <p class="service-price">${p}</p>\n      </div>`).join('\n') + '\n    </div>';
}
function barberServicesHtml() { return servicesHtml(BARBER_SERVICES); }

// ── Template guards see only the template's own text ── EW-GUARD-TEXT 2026-12-23
// The guards below stop a template's leftover sample words (Norrbergs El AB, Björkvik, "Påhittad adress", hair words on a
// beauty demo, a credential left as a fact) from reaching a real company's demo. They used to look over the finished page,
// company text included, so a real company on "Norrbergsvägen", in Björkvik or named "Norrbergs ..." got no demo and no
// mail. Now they look at the same template rendered for a made-up company with the same page type (kind, barber/nails/
// beauty, phone, booking page, street), which has every leftover the real page has and no company words.
const NEUTRAL_NAME = { barber: 'Företaget Barber', nails: 'Företaget Nails' };
function neutralRow(row) {
  const r = row || {};
  const type = isBarber(r) ? 'barber' : isNails(r) ? 'nails' : isBeauty(r) ? 'beauty' : 'salon';
  const n = { kind: r.kind, name: NEUTRAL_NAME[type] || 'Företaget', city: 'Orten', street: displayStreet(r.street) ? 'Gatan 1' : '',
    postcode: String(r.postcode || '').trim() ? '12345' : '', phone: /^\+46\d{6,12}$/.test(String(r.phone || '')) ? '+46701234567' : null,
    phone_display: null, website: bookingHost(r.website) ? `https://www.${bookingHost(r.website).host}/foretaget-1` : '', slug: 'foretaget' };
  if (r.delivery) n.delivery = true;
  const nType = isBarber(n) ? 'barber' : isNails(n) ? 'nails' : isBeauty(n) ? 'beauty' : 'salon';
  if (nType !== type) throw new Error(`Guard page is a ${nType} page for a ${type} lead`);   // the check would test the wrong page
  return n;
}
// A check that passed is kept for this template text and page type (the template is the same for every lead of a kind,
// so the Worker does the extra render once per kind, not on every demo visit).
const CHECKED = new Map();
function checkTemplate(template, row, trades, examples) {
  const n = neutralRow(row), key = JSON.stringify([n, trades, examples]), tpl = String(template);
  let seen = CHECKED.get(tpl);
  if (seen && seen.has(key)) return;
  const h = trades ? tradesPage(tpl, n) : salonPage(tpl, n);
  (trades ? tradesLeftovers : salonLeftovers)(h, n);
  if (examples) examplesLeftovers(examplesPage(h, n), n);
  if (!seen) { if (CHECKED.size >= 16) CHECKED.clear(); CHECKED.set(tpl, seen = new Set()); }
  seen.add(key);
}
// Company text goes into the page as marks and is written out at the very end, so no later replacement of a sample word
// ("Salongen Strand", "Norrbergs El AB", "Björkvik") can match inside a real name, town or street (EW-GUARD-TEXT: a real
// "Björkviks Bygg" in Sundsvall became "Sundsvalls Bygg"). out() writes every value once and never reads it again, so company
// text that happens to hold such a mark stays as it is.
function companyText() {
  const vals = [];
  return { put: s => (vals.push(String(s)), `\uE000${vals.length - 1}\uE001`), out: h => h.replace(/\uE000(\d+)\uE001/g, (m, i) => vals[i]) };
}

// Real public facts are used only when they look right; otherwise the neutral placeholder stays (never invented).
export function renderDemo(template, row) {
  const h = salonPage(template, row);
  checkTemplate(template, row, false, false);
  return h;
}
function salonPage(template, { name: rawName, city, street: rawStreet, postcode, phone, phone_display, website, slug, kind, delivery }) {
  const company = displayName(rawName), street = displayStreet(rawStreet);   // SCB writes in capitals (2026-12-21)
  if (!company || !String(company).trim()) throw new Error('Demo needs a company name');
  let h = String(template);
  const sub = (re, to, what) => {
    if (!re.test(h)) throw new Error(`Template changed: nothing matched for "${what}" in mall1.html`);
    re.lastIndex = 0;
    h = h.replace(re, () => to);
  };
  const subAt = (span, to, what) => {
    if (!span) throw new Error(`Template changed: nothing matched for "${what}" in mall1.html`);
    h = h.slice(0, span[0]) + to + h.slice(span[1]);
  };
  const { put, out } = companyText();
  const name = put(esc(String(company).trim()));
  const town = put(esc(String(city || '').trim()) || 'er ort');

  sub(/<meta name="robots"[^>]*>/, '<meta name="robots" content="noindex, nofollow"/>', 'robots');
  sub(/<title>[^<]*<\/title>/, `<title>Förslag — ${name}</title>`, 'title');
  sub(/<meta name="description"[^>]*>/, `<meta name="description" content="Förslag på hemsida för ${name}. Inte företagets officiella sida."/>`, 'description');
  sub(/<div class="demo-banner">[\s\S]*?<\/div>/,
    `<div class="demo-banner"><span role="region" aria-label="Om den här sidan">Förslag från <a href="${esc(homeLink(isBeauty({ name: company, kind }) ? 'beauty' : 'salon'))}">EnkelWebben</a> · Inte företagets officiella sida · <a href="${put(esc(orderLink({ name: company, city, street, postcode, phone, phone_display, slug, kind, website })))}">Beställ sidan</a></span></div>`, 'banner');
  sub(/<\/head>/, '<style>.nav-logo{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;max-width:calc(100% - 120px);padding:0;margin:0}.demo-banner a[href^="/enkel-webb-formular"]{display:inline-block;position:relative;padding:1px 8px;border-radius:3px;background:#111;color:#fff;text-decoration:none}.demo-banner a[href^="/enkel-webb-formular"]::after{content:"";position:absolute;inset:-10px -6px}@media (max-width:400px){.demo-banner{letter-spacing:0;padding:7px 6px}}</style>\n</head>', 'head');
  sub(/Salongen Strand/g, name, 'name');
  sub(/Est\. 2012 &nbsp;·&nbsp; Karlstad/, town, 'hero tag');
  sub(/Vi har tagit hand om Karlstads hår sedan 2012\./, `Välkommen till ${name} i ${town}.`, 'about text');
  // No staff claim under a real name: many leads are one-chair salons (EW-DEMO-WALK 2026-12-23; beauty said this since 2026-12-20).
  sub(/Våra frisörer lyssnar, rådgiver och levererar\./, 'Vi lyssnar, ger råd och tar hand om dig.', 'about staff claim');
  const st = put(esc(String(street || '').trim())), pc = put(esc(String(postcode || '').trim().replace(/^(\d{3})\s?(\d{2})$/, '$1 $2')));
  sub(/Storgatan 22<br>\s*652 24 Karlstad<br>\s*Sverige/, String(street || '').trim() ? `${st}<br>\n          ${String(postcode || '').trim() ? pc + ' ' : ''}${town}` : town, 'address');
  const tel = /^\+46\d{6,12}$/.test(String(phone || '')) ? String(phone) : null;
  sub(/<a href="tel:\+46544567890">[^<]*<\/a>/, tel ? `<a href="tel:${tel}">${put(esc(phone_display || tel))}</a>` : 'Ert telefonnummer', 'phone');
  const book = bookingHost(website);
  if (book) sub(/href="https:\/\/www\.bokadirekt\.se"/g, `href="${put(esc(book.url))}"`, 'booking links');
  // A page on another booking site must not say "Boka via Bokadirekt" (EW-BOOKING-SITES 2026-12-24): the button says "Boka tid".
  // Not on a delivered page (EW-DEMO-COLDREV 2026-12-24): ew-deliver.mjs names that button itself ("Boka tid" too since
  // EW-DEMO-COLDREV-LOWS, like the order form's preview), and checks that no "Bokadirekt" is left.
  if (book && book.host !== 'bokadirekt.se' && !delivery) sub(/Boka via Bokadirekt/g, 'Boka tid', 'booking button name');
  sub(/<a href="mailto:hej@salongenstrand\.se">[^<]*<\/a>/, 'Er e-post', 'email');
  sub(/<a href="https:\/\/www\.instagram\.com"[^>]*>[^<]*<\/a>/, '', 'instagram');
  sub(/<p class="section-body">Drop-in välkomnas\.[^<]*<\/p>/, '', 'drop-in claim');
  sub(/<\/main>/, '<p id="demo-note" style="text-align:center;padding:16px;font:14px sans-serif">Priser, öppettider och bilder på den här sidan är exempel.</p>\n  </main>', 'footer');
  sub(/<p class="info-block-label">Öppettider<\/p>\s*<p class="info-block-value">/, '<p class="info-block-label">Öppettider</p>\n        <p class="info-block-value" id="demo-hours">', 'hours block');
  sub(/<\/body>/, FACTS_SCRIPT + '\n</body>', 'body end');
  // The services grid was sub(/<div class="services-grid">[\s\S]*?Klippning & Färg[\s\S]*?<\/div>\s*<\/div>(?=\s*<\/section>)/, ...):
  // cubic on long text, now servicesGridSpan in src/linear.js (EW-REDOS-OLD)
  if (isBarber({ name: company, kind })) {
    subAt(servicesGridSpan(h), barberServicesHtml(), 'barber services');
    sub(/<h2 class="section-title">Det vi erbjuder<\/h2>/,
      '<h2 class="section-title">Det vi erbjuder</h2>\n      <p class="section-body" style="margin:12px auto 0;max-width:none;text-align:center;font-size:14px">Exempel på tjänster och priser. Byts mot era egna.</p>', 'barber services note');
    sub(/url\('img\/long-hair-900\.webp'\)/, "url('img/barber-haircut-600.webp')", 'barber photo');
  } else if (isBeauty({ name: company, kind })) {
    const nails = isNails({ name: company, kind });
    subAt(servicesGridSpan(h), servicesHtml(nails ? NAILS_SERVICES : BEAUTY_SERVICES), 'beauty services');
    sub(/<h2 class="section-title">Det vi erbjuder<\/h2>/,
      '<h2 class="section-title">Det vi erbjuder</h2>\n      <p class="section-body" style="margin:12px auto 0;max-width:none;text-align:center;font-size:14px">Exempel på tjänster och priser. Byts mot era egna.</p>', 'beauty services note');
    // Nail studios get a nail photo instead of the makeup portrait (EW-NAIL-PHOTO 2026-12-23; source in img/CREDITS.md)
    sub(/url\('img\/long-hair-900\.webp'\)/, nails ? "url('img/nails-polish-600.webp')" : "url('img/makeup-portrait-600.webp')", 'beauty photo');
    sub(/Professionell hårvård för dig\./, nails ? 'Professionell nagelvård för dig.' : 'Professionell skönhetsvård för dig.', 'beauty hero text');
    sub(/Passion för<br>ditt hår/, 'Tid för<br>dig själv', 'beauty about title');
  }
  // The page lives at /demo/<slug>, so the template's relative asset paths must start at the site root.
  // Covers href="fonts/…", src="img/…", srcset and CSS url('img/…').
  const asset = /((?:href|src|srcset)="|url\(['"]?)(fonts|img)\//g;
  if (!asset.test(h)) throw new Error('Template changed: nothing matched for "asset paths" in mall1.html');
  h = h.replace(asset, (m, pre, dir) => `${pre}/${dir}/`);
  return out(h);
}
// Sample words a salon template may never leave on a demo. Run on the guard page (neutralRow), never on company text.
function salonLeftovers(h, row) {
  if (isBarber(row)) {
    if (/<p class="service-name">(Färgning|Klippning & Färg)/.test(h)) throw new Error('Template changed: salon colouring left in a barber demo');
  } else if (isBeauty(row)) {
    if (/Färgning|Klippning|hårvård|ditt hår|frisör/i.test(h)) throw new Error('Template changed: hair salon words left in a beauty demo');
  }
}

// ── Trades (elfirmor, SNI 43.210) get Hantverkarmallen (mall3) ── 2026-12-17
// mall3 is written for an electrician (texts, photos, services), so only kind 'trades' = electricians use it;
// plumbers and painters need their own variant first. Same rule as renderDemo: every replacement must match,
// so a changed template throws instead of leaving Norrbergs El's invented facts on a real company's demo.
export const TEMPLATE_FOR_KIND = { trades: '/mall3', plumbing: '/mall3-vvs', painting: '/mall3-maleri' };   // mall3-vvs = mall3 rewritten for plumbers (plan C4)
export function templatePath(kind) { return TEMPLATE_FOR_KIND[kind] || '/mall1'; }
// ── The preview when the owner forwards the demo (Messenger, WhatsApp, iMessage ...) ── 2026-12-21 (W30)
// Without it a shared link shows bare text or nothing. The page stays noindex: that stops search engines, not previews.
// JPG on purpose: some message apps don't show WebP previews. The picture is the trade's own, never one of the company.
const SHARE_PHOTO = { trades: 'el', plumbing: 'vvs', painting: 'maleri' };
export function shareTags({ name, kind } = {}) {
  const photo = SHARE_PHOTO[kind] || (isBarber({ name, kind }) ? 'barber' : isNails({ name, kind }) ? 'naglar' : isBeauty({ name, kind }) ? 'skonhet' : 'salong');
  return [['og:type', 'website'], ['og:locale', 'sv_SE'], ['og:site_name', 'EnkelWebben'], ['og:title', `Förslag på hemsida till ${displayName(name)}`],
    ['og:description', 'Så kan er hemsida se ut. Texter, priser och bilder är exempel. Inte företagets officiella sida.'],
    ['og:image', `https://enkelwebben.se/img/dela-${photo}.jpg`]].map(([k, v]) => `  <meta property="${k}" content="${esc(v)}"/>`).join('\n');
}
export function renderDemoFor(template, row) {
  const trades = !!(row && TEMPLATE_FOR_KIND[row.kind]);
  const h = trades ? tradesPage(template, row) : salonPage(template, row);
  checkTemplate(template, row, trades, !(row && row.delivery));   // the template's own leftovers, never company text (EW-GUARD-TEXT)
  if (row && row.delivery) return h;
  const page = examplesPage(h, row).replace('</title>', () => '</title>\n' + shareTags(row));   // delivery: ew-deliver.mjs builds the paid page from it
  return row && row.source === 'osm' ? withOsmNotice(page) : page;
}
// Leads from OpenStreetMap (the admin's 'Hämta från OpenStreetMap') are ODbL data: their demo carries the notice,
// under the demo note (legal.md row 27, 2026-12-25). SCB, Google and manual leads get nothing; delivery neither (the
// paid page is built from the customer's own answers).
const OSM_NOTICE = '<p id="demo-osm" style="text-align:center;padding:0 16px 16px;font:12px sans-serif">Uppgifter från <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap-bidragsgivare</a> (ODbL)</p>';
function withOsmNotice(h) {
  const note = demoNoteSpan(h);   // was /<p id="demo-note"[^>]*>[^<]*<\/p>/, quadratic on long text (EW-REDOS-RELEASE)
  if (!note) throw new Error('Template changed: nothing matched for "demo note" (OSM notice)');
  return h.slice(0, note[1]) + '\n  ' + OSM_NOTICE + h.slice(note[1]);
}
// ── What a demo may say about a real company ── 2026-12-21 (W12)
// The demo carries a real company's name, so nothing on it may read as a fact we have not checked (marknadsföringslagen
// 10 §: also "någon annans näringsverksamhet"; blacklist points 2 and 4: a quality mark or approval the company may not
// have). Credentials become named empty slots, opening hours and prices say "exempel", and the banner says so at the top.
// ew-deliver.mjs passes delivery: true and gets the unmarked page: it puts the customer's own answers there instead.
const BANNER_NOTE = [/Inte företagets officiella sida · (?=<a href="[^"]*">Beställ sidan)/, () => 'Inte företagets officiella sida · Texter och priser är exempel · ', 'banner note'];
const SERVICES_NOTE = '<h2 class="section-title">Det vi erbjuder</h2>\n      <p class="section-body" style="margin:12px auto 0;max-width:none;text-align:center;font-size:14px">Exempel på tjänster och priser. Byts mot era egna.</p>';
const SLOTS = {   // heading and text in the template -> what the company's own fact will say there
  'Auktoriserad elinstallatör': ['Er behörighet', 'Här står vem som är er auktoriserade elinstallatör.'],
  'Registrerat elföretag': ['Er registrering', 'Här står er registrering hos Elsäkerhetsverket.'],
  'Säker Vatten-auktoriserat': ['Er auktorisation', 'Här står er auktorisation, till exempel Säker Vatten.'],
  'Våtrumskunnande': ['Ert våtrumsarbete', 'Här står hur ni arbetar i badrum och vilken dokumentation kunden får.'],
  'Försäkrat arbete': ['Er försäkring', 'Här står er ansvarsförsäkring och vilka garantier ni lämnar.'],
  'Godkänd för F-skatt': ['F-skatt', 'Här står att ni är godkända för F-skatt.'],
};
// markExamples checks the page it is given for leftovers; renderDemoFor runs that check on the guard page only.
export function markExamples(html, row) {
  const h = examplesPage(html, row);
  examplesLeftovers(h, row);
  return h;
}
function examplesPage(html, { kind, website } = {}) {
  let h = html;
  const mark = (re, to, what) => {
    const next = h.replace(re, to);
    if (next === h) throw new Error(`Template changed: nothing matched for "${what}" (example marks)`);
    h = next;
  };
  mark(...BANNER_NOTE);
  // W49b (2026-12-22): an owner who scrolled to the end can order there too: the banner's own link and words, no price
  const order = (h.match(/<div class="demo-banner">[^]*?<a href="(\/enkel-webb-formular[^"]*)">Beställ sidan<\/a>/) || [])[1];
  if (!order) throw new Error('Template changed: nothing matched for "order link" (example marks)');
  const trades = !!TEMPLATE_FOR_KIND[kind];
  // The placeholder markup the renderers write, not the bare words: company text is escaped, so it can never hold these
  // tags, while a name, town or street saying "Ert telefonnummer" on a lead with a number made its demo throw (EW-SEC-c).
  const noPhone = (trades ? /<dt>Telefon<\/dt><dd>Ert telefonnummer<\/dd>/ : /Ert telefonnummer<br>\s*Er e-post<br>\s*<\/p>/).test(h);
  // EW-NOPHONE-CTA (2026-12-23): no number in the register (most leads). The call and contact buttons lead to the contact
  // section, which only said "Ert telefonnummer"; there the owner now finds the order button, with the same link and look
  // as the one at the end. A lead with a number keeps its page as it was; delivery never comes here (ew-deliver fills it).
  if (noPhone) {
    if (trades) {
      mark(/<dt>Telefon<\/dt><dd>Ert telefonnummer<\/dd>/, () => `<dt>Telefon</dt><dd>Ert nummer läggs in här när ni <a href="${order}">beställer sidan</a>.</dd>`, 'no-phone row');
      // the order button in the contact actions comes below (EW-OFFERT-LINK), for leads with a phone too
      // EW-SE1-TRADES (2026-12-24): on the 320x568 iPhone SE (1st gen) this link stood at 562-606 px after the jump to
      // #kontakt, under the fixed call bar (490-568), so the owner who tapped "Ring oss" or "Begär offert" saw no order link.
      // Under 380 px the jump lands 64 px lower in the section (eyebrow 20 px under the menu) and the call bar, whose two
      // buttons only lead here on a no-phone demo, steps aside while the contact rows show (the link's 44 px tap box then
      // at 498-542 of 568). Its own class: the template's hero rule keeps is-away. Wider screens and the words are unchanged.
      mark(/<\/head>/, () => '<style>@media (max-width:379px){#kontakt{scroll-margin-top:-64px}.call-bar.demo-at-kontakt{transform:translateY(110%);visibility:hidden}}</style>\n</head>', 'no-phone jump room');
      mark(/<\/body>/, () => `<script>(function(){var d=document.querySelector('#kontakt .contact-details'),b=document.querySelector('.call-bar');if(!d||!b||!window.IntersectionObserver)return;new IntersectionObserver(function(e){b.classList.toggle('demo-at-kontakt',e[0].isIntersecting)}).observe(d)})();</script>\n</body>`, 'no-phone call bar');
    } else {
      // One order button on each screen (EW-DEMO-PORT 2026-12-24: phones had this one, the end button ~160 px below and a
      // "beställer sidan" link in the sentence). The button here, where the "Kontakta oss" buttons land, and no end button
      // (wide screens too since EW-KONTAKT-DESKTOP-HOURS, below). The sentence is plain text.
      mark(/Ert telefonnummer<br>\s*Er e-post<br>\s*<\/p>/, () => 'Ert nummer och er e-post läggs in här när ni beställer sidan.\n        </p>\n' +
        `        <p class="demo-contact-order" style="margin-top:24px"><a class="btn-gold" href="${order}" style="padding:16px 24px">Beställ den här sidan</a></p>`, 'no-phone contact');
      // EW-KONTAKT-ANCHOR (2026-12-24): on phones the jump to #kontakt shows the section's heading, and the Kontakt block came
      // after Adress and Öppettider, so the button ended 163-330 px below the fold on an iPhone 14 (664 px under Safari's bars;
      // Pixel 7 too once Google's 7-day hours fill Öppettider). Phones (one column) now show the Kontakt block first, right
      // under the heading, whatever the hours say; wide screens keep the three columns in their order. Same words.
      mark(/<div class="reveal reveal-delay-3">(\s*<p class="info-block-label">Kontakt<\/p>)/, (m, a) => `<div class="reveal reveal-delay-3 demo-contact-block">${a}`, 'no-phone contact block');
      // EW-KONTAKT-DESKTOP-HOURS (2026-12-24): wide screens had the end button instead, and after the jump it stood below the
      // fold on a 1366x768 laptop once Google's 7-day hours filled Öppettider (871-922 px) and on 1280x720 with the example
      // hours too (709-760 px). The button in the Kontakt column is in view there, so it is the one order button on every
      // screen and the end button is hidden; the three columns stay. A little less letter spacing keeps it on one line there.
      mark(/<\/head>/, () => '<style>#demo-order{display:none}@media (min-width:769px){.demo-contact-order .btn-gold{letter-spacing:.1em}}@media (max-width:768px){.info-grid>.demo-contact-block{order:-1;transition-delay:0s}}</style>\n</head>', 'no-phone contact room');
    }
  }
  // EW-OFFERT-LINK (2026-12-23): the trades contact section's "Begär offert via mejl" button and "Er e-post" row linked to
  // #kontakt, the section they stand in, so a tap did nothing. A demo has no company e-mail to mail, so the button is the
  // order button (the owner is the one looking), with a line saying what it becomes; the e-mail row is plain text.
  // The hero's "Begär offert" and the phone bar's "Offert" still lead here, where there is now something to press.
  // Delivery never comes here: ew-deliver.mjs makes the #kontakt links mailto:<order e-mail> (or tel: when there is none).
  if (trades) {
    mark(/<dt>E-post<\/dt><dd><a href="#kontakt">Er e-post<\/a><\/dd>/, () => '<dt>E-post</dt><dd>Er e-post</dd>', 'e-mail row');
    mark(/(id="kontakt"[^]*?)<div class="actions"><a class="btn btn-dark" href="#kontakt"><svg class="icon" aria-hidden="true"><use href="#i-mail"\/><\/svg>Begär offert via mejl<\/a><\/div>/,
      (m, a) => `${a}<div class="actions"><a class="btn btn-dark" href="${order}">Beställ den här sidan</a></div>\n          <p class="note" style="margin-top:12px">På er färdiga sida blir knappen Begär offert via mejl, till er e-post.</p>`, 'offer button');
    const at = h.indexOf('id="kontakt"'), own = h.slice(at, h.indexOf('</section>', at)).match(/.{0,60}href="#kontakt".{0,40}/);
    if (own) throw new Error(`Template changed: "${own[0]}" links the contact section to itself (example marks)`);
  }
  mark(/<p id="demo-note"/, () => `<div id="demo-order" style="text-align:center;padding:${trades ? '40px 16px 0' : '48px 16px 8px'}"><a class="${trades ? 'btn btn-dark' : 'btn-gold'}" href="${order}">Beställ den här sidan</a></div>\n  <p id="demo-note"`, 'end order button');
  // The page is not the company's own, so its footer does not claim their copyright (legal row 19). Delivery keeps it.
  if (trades) mark(/(<p class="footer-copy">)© <span class="js-year">\d{4}<\/span> [^<]*<br>(Förslag från EnkelWebben)/, (m, a, b) => a + b, 'footer');
  else mark(/(<span class="footer-copy">)© <span class="js-year">\d{4}<\/span> [^<]*\. Alla rättigheter förbehållna\.(<\/span>)/, (m, a, b) => `${a}Förslag från EnkelWebben${b}`, 'footer');
  if (!trades) {
    // The banner is one line with '…' above a fixed menu: with the note its text needs ~781 px (phone font) / ~1035 px
    // (desktop font), so up to 1100 px it gets two lines, under 380 px three (EW-BANNER-CUT 2026-12-24: at 561-1030 px and
    // 320-370 px 'Beställ sidan' was cut), and the menu and the anchor jump move down with it. The jump offset is banner + menu
    // exactly (44 + 88 = 132, under 380 px 60 + 80 = 140): with 8-16 px more the Kontakt order button fell under the fold at
    // 800x600 and on the 568 px tall iPhone SE
    mark(/<\/head>/, () => '<style>@media (max-width:1100px){.demo-banner{white-space:normal;height:44px;line-height:16px;padding:6px;display:flex;align-items:center;justify-content:center}.demo-banner+nav{top:44px}html{scroll-padding-top:132px}}@media (max-width:379px){.demo-banner{height:60px}.demo-banner+nav{top:60px}html{scroll-padding-top:140px}}</style>\n</head>', 'banner room');
    // was mark(/(<p class="info-block-value" id="demo-hours">[\s\S]*?)(\s*<\/p>)/, ...): cubic on long text (EW-REDOS-RELEASE)
    const hours = hoursSplit(h);
    if (!hours) throw new Error('Template changed: nothing matched for "hours" (example marks)');
    h = h.slice(0, hours[1]) + '<br>\n          <small style="opacity:.7">Exempel på öppettider</small>' + h.slice(hours[1]);
    if (!h.includes('Exempel på tjänster och priser.')) mark(/<h2 class="section-title">Det vi erbjuder<\/h2>/, () => SERVICES_NOTE, 'services note');
    if (!bookingUrl(website)) {
      // EW-SALON-BOOKING (2026-12-23, legal rows 19 and 22): we found no booking page, so the demo may not say "bokning
      // online" with buttons to Bokadirekt's home page. The buttons call the salon, as ew-deliver.mjs does on a delivered
      // page without a booking link (same words); with no number they show the contact section, like the trades demos.
      // A note under the button says what the buttons do and what happens with a booking page. Delivery keeps the template.
      const tel = (h.match(/<a href="(tel:\+46\d{6,12})">/) || [])[1];
      let btns = 0;
      h = h.replace(/<a href="https:\/\/www\.bokadirekt\.se" target="_blank" rel="noopener" class="(nav-book|hero-cta|btn-gold)">/g,
        (m, cls) => (btns++, `<a href="${tel || '#kontakt'}" class="${cls}">`));
      if (btns !== 3) throw new Error(`Template changed: ${btns} of 3 booking buttons matched (example marks)`);
      mark(/Boka via Bokadirekt/, () => tel ? 'Ring och boka' : 'Kontakta oss', 'booking button');
      mark(/(<p class="section-body">)Enkel och snabb bokning online\. Välj tjänst, välj tid — vi tar hand om resten\.(<\/p>)/,
        (m, a, b) => `${a}${tel ? 'Ring' : 'Kontakta'} oss så hittar vi en tid som passar dig.${b}`, 'booking text');
      // was mark(/(<section class="booking-section">[^]*?<svg[^>]*><path[^>]*\/><\/svg>\s*<\/a>)/, ...): quadratic on long
      // text, now bookingNoteSpan in src/linear.js (EW-DEMO436-LINEAR)
      const note = bookingNoteSpan(h);
      if (!note) throw new Error('Template changed: nothing matched for "booking note" (example marks)');
      h = h.slice(0, note[1]) + `\n      <p class="section-body" style="margin:24px auto 0;font-size:14px">${tel ? 'Knapparna ringer er' : 'Knapparna visar era kontaktuppgifter'}. Har ni en bokningssida, till exempel Bokadirekt, leder de dit i stället.</p>` + h.slice(note[1]);
    }
    return h;
  }
  // Credentials: the list under "Om", then the short row under the hero
  let slots = 0;
  h = h.replace(/<h3>([^<]*)<\/h3><p>[^<]*<\/p>/g, (m, title) => SLOTS[title] ? (slots++, `<h3>${SLOTS[title][0]}</h3><p>${SLOTS[title][1]}</p>`) : m);
  if (!slots) throw new Error('Template changed: nothing matched for "credentials" (example marks)');
  mark(/<\/svg>Godkänd för F-skatt<\/li>/, () => '</svg>F-skatt (fylls i)</li>', 'F-skatt');
  if (kind !== 'painting') mark(/<\/svg>(?:Auktoriserad elinstallatör|Säker Vatten-auktoriserat)<\/li>/, () => '</svg>Er behörighet (fylls i)</li>', 'authorisation');
  mark(/<\/svg>Kostnadsfritt hembesök<\/li>/, () => '</svg>Hembesök före offert</li>', 'free visit');
  mark(/ett kostnadsfritt hembesök/, () => 'ett hembesök', 'free visit text');
  // Promises (EW-ROW19-b, 2026-12-23; legal row 19 names promises): fixed price, "no surprises" and a guarantee are the
  // company's to give. The hero's promise stays (it sells the design) with an example line under it, like the services
  // note on salon demos; the other lines say the same without promising. Delivery keeps the template's words.
  mark(/<h1 id="hero-title">[^]*?<\/h1>/, m => `${m}\n          <p class="note" style="margin-top:12px;color:var(--pale)">Exempel på löfte. Byts mot ert eget.</p>`, 'hero promise');
  mark(/ Inga överraskningar på fakturan\.(?=<\/p>)/, () => '', 'no surprises');
  mark(/<\/svg>Skriftlig offert med fast pris<\/li>/, () => '</svg>Skriftlig offert (exempel)</li>', 'fixed price row');
  mark(/Du får en skriftlig offert med fast pris och omfattning\./, () => 'Du får en skriftlig offert med pris och omfattning.', 'fixed price step');
  mark(/<h3>Slutkontroll &amp; garanti<\/h3>(<p>[^<]*?) Du får dokumentation och de garantivillkor vi avtalat om\./,
    (m, a) => `<h3>Slutkontroll</h3>${a} Här står vilken dokumentation och garanti ni lämnar.`, 'guarantee step');
  // A painter's page has no behörighet slot (see 'authorisation' below), so its note names only what it has (EW-WALK-TR 2026-12-23)
  mark(/<p class="note">Exempeltext: behörighet, försäkring och F-skatt fylls i med era egna uppgifter/,
    () => `<p class="note">Exempeltext: texten om er och uppgifterna om ${kind === 'painting' ? '' : 'behörighet, '}försäkring och F-skatt fylls i med era egna`, 'about note');
  // Opening hours: the static texts and the lamp's
  mark(/(js-status-text">)Öppet vardagar 07–16</, (m, a) => `${a}Exempel: öppet vardagar 07–16<`, 'menu hours');
  mark(/(js-status-text">)Vardagar 07–16</, (m, a) => `${a}Exempel: vardagar 07–16<`, 'call bar hours');
  mark(/(js-status-text">)Måndag–fredag 07\.00–16\.00</g, (m, a) => `${a}Exempel: måndag–fredag 07.00–16.00<`, 'hours line');
  mark(/(<dt>Öppettider<\/dt><dd>[^]*?)(<\/dd>)/, (m, a, b) => `${a} <span class="note">(exempel)</span>${b}`, 'hours row');
  mark(/'Vi svarar nu' : 'Stängt just nu'/, () => "'Exempel: öppet nu' : 'Exempel: stängt just nu'", 'call bar lamp');
  mark(/'Öppet nu' : 'Stängt just nu'/, () => "'Exempel: öppet nu' : 'Exempel: stängt just nu'", 'menu lamp');
  // EW-WALK-EL-b (2026-12-23): with no number the buttons say "Ring oss" and lead to "Ert nummer läggs in här", so the lamp
  // does not promise phone answers; same words as a delivered page without a number (vault scripts/ew-deliver.mjs)
  mark(/'Öppet nu, vi svarar i telefon till 16\.00' : 'Stängt just nu\. Mejla, så ringer vi upp nästa vardag'/,
    () => `'Exempel: öppet nu${noPhone ? '' : ', vi svarar i telefon'} till 16.00' : 'Exempel: stängt just nu. Mejla, så ringer vi upp nästa vardag'`, 'hero lamp');
  // EW-WALK-EL-b: the quote card's "villa i Norrby" named a place most towns lack; the demo says "villa" (delivery: ew-deliver)
  mark(/(<p class="quote-job">[^<]*), villa i Norrby(?=<\/p>)/, (m, a) => `${a}, villa`, 'quote place');
  return h;
}
// What the example marks must have removed. Run on the guard page (neutralRow), never on company text.
function examplesLeftovers(h, { kind, website } = {}) {
  if (!TEMPLATE_FOR_KIND[kind]) {
    const left = !bookingUrl(website) && h.match(/bokning online|href="https:\/\/www\.bokadirekt\.se|Bokadirekt(?!, leder de dit)/i);
    if (left) throw new Error(`Template changed: "${left[0]}" still stands in a demo without a booking page`);
    // A demo whose buttons go to Timma, Booksy ... names no Bokadirekt (EW-DEMO-COLDREV 2026-12-24, legal row 22)
    const other = bookingHost(website), named = other && other.host !== 'bokadirekt.se' && h.match(/.{0,40}bokadirekt.{0,20}/i);
    if (named) throw new Error(`Template changed: "${named[0]}" names Bokadirekt in a demo whose booking page is ${other.platform}`);
    return;
  }
  const h1 = firstH1Span(h);   // was h.replace(/<h1[\s\S]*?<\/h1>/, ''), quadratic on long text (EW-REDOS-RELEASE)
  const left = (h1 ? h.slice(0, h1[0]) + h.slice(h1[1]) : h).match(/Auktoriserad elinstallatör|Säker Vatten-auktoriserat|registrerat hos Elsäkerhetsverket|Vi har ansvarsförsäkring|Godkänd för F-skatt|ostnadsfri|Inga överraskningar|offert med fast pris|garantivillkor|&amp; garanti</);
  if (left) throw new Error(`Template changed: "${left[0]}" still stands as a fact in a demo`);
}

export function renderTradesDemo(template, row) {
  const h = tradesPage(template, row);
  checkTemplate(template, row, true, false);
  return h;
}
function tradesPage(template, { name: rawName, city, street: rawStreet, postcode, phone, phone_display, slug, kind = 'trades' }) {
  const company = displayName(rawName), street = displayStreet(rawStreet);
  if (!company || !String(company).trim()) throw new Error('Demo needs a company name');
  let h = String(template);
  const sub = (re, to, what) => {
    if (!re.test(h)) throw new Error(`Template changed: nothing matched for "${what}" in mall3.html`);
    re.lastIndex = 0;
    h = h.replace(re, () => to);
  };
  const subAt = (span, to, what) => {
    if (!span) throw new Error(`Template changed: nothing matched for "${what}" in mall3.html`);
    h = h.slice(0, span[0]) + to + h.slice(span[1]);
  };
  const { put, out } = companyText();
  const name = put(esc(String(company).trim()));
  const town = put(esc(String(city || '').trim()) || 'er ort');
  const st = String(street || '').trim() ? put(esc(String(street).trim())) : '';
  const pc = String(postcode || '').trim() ? put(esc(String(postcode).trim().replace(/^(\d{3})\s?(\d{2})$/, '$1 $2'))) : '';

  sub(/<meta name="robots"[^>]*>/, '<meta name="robots" content="noindex, nofollow"/>', 'robots');
  sub(/<title>[^<]*<\/title>/, `<title>Förslag — ${name}</title>`, 'title');
  sub(/<meta name="description"[^>]*>/, `<meta name="description" content="Förslag på hemsida för ${name}. Inte företagets officiella sida."/>`, 'description');
  sub(/<div class="demo-banner">[\s\S]*?<\/div>/,
    `<div class="demo-banner">Förslag från <a href="${esc(homeLink(kind))}">EnkelWebben</a> · Inte företagets officiella sida · <a href="${put(esc(orderLink({ name: company, city, street, postcode, phone, phone_display, slug, kind })))}">Beställ sidan</a></div>`, 'banner');
  sub(/<\/head>/, '<style>.logo>span:last-child{overflow-wrap:anywhere;min-width:0}.demo-banner a[href^="/enkel-webb-formular"]{display:inline-block;position:relative;padding:1px 8px;border-radius:3px;background:var(--navy);color:#fff;text-decoration:none}.demo-banner a[href^="/enkel-webb-formular"]::after{content:"";position:absolute;inset:-10px -6px}@media (max-width:400px){.demo-banner{letter-spacing:0;padding:7px 6px}}</style>\n</head>', 'head');
  // W49b (2026-12-22): the phone Ring/Offert bar steps aside while the hero buttons show. Since W51 the trades templates do
  // that themselves (CSS + script), so example pages and delivered pages have it too.
  sub(/Norrbergs (?:El|Rör|Måleri) AB/g, name, 'name');
  sub(/Om Norrbergs (?:El|Rör|Måleri)</, `Om ${name}<`, 'about eyebrow');
  // sub() inserts its text literally (no $1), so the list's own attributes are read here and put back
  const placesAttrs = (h.match(/<ul class="places"([^>]*)>/) || [])[1] || '';
  sub(/<ul class="places"([^>]*)>[\s\S]*?<\/ul><p class="note">[^<]*<\/p>/, `<ul class="places"${placesAttrs}><li>${town}</li></ul>`, 'service area');
  sub(/Björkvik/g, town, 'town');
  sub(/<address>[^<]*<br>[^<]*<\/address><span class="note">[^<]*<\/span>/,
    `<address>${st ? `${st}<br>${pc ? pc + ' ' : ''}${town}` : town}</address>`, 'address');
  // A post box ("Box 5038", "Nobelvägen 2 Box 975") is no place on a map: the map shows the street without it, or the town
  // (EW-DEMO-SWEEP 2026-12-23: 'Karta över Box 5038, Borlänge'; 12 of 999 pool leads have a box). The address text keeps it.
  // EW-WALK-TR-b: a floor or apartment ('Skolgatan 2 A vån 1') is left out of the map the same way (names.js mapStreet).
  const visit = mapStreet(street);
  // toWellFormed: a lone surrogate (an emoji cut by an import's slice, a pasted edit) made encodeURIComponent throw and the
  // demo answer 500 (EW-DEMO-THROWS 2026-12-25); it becomes U+FFFD in the query. Well-formed text is unchanged.
  const mapQ = put(encodeURIComponent(((visit ? `${visit}, ` : '') + String(city || '').trim() + ', Sverige').toWellFormed()));
  // The map comes from Google first when the visitor presses 'Visa karta' (W29, 2026-12-21)
  sub(/<p class="map-ask-address">[^<]*<\/p>/, `<p class="map-ask-address">${st ? `${st}<br>${pc ? pc + ' ' : ''}${town}` : town}</p>`, 'map address');
  sub(/data-map="https:\/\/www\.google\.com\/maps\?q=[^&"]*&amp;/, `data-map="https://www.google.com/maps?q=${mapQ}&amp;`, 'map');
  sub(/data-title="[^"]*"/, `data-title="Karta över ${visit ? put(esc(visit)) + ', ' : ''}${town}"`, 'map title');
  // was sub(/maps\/search\/\?api=1&amp;query=[^"]*"/, ...) and sub(/\s*<figcaption class="note">Exempelkarta[^<]*<\/figcaption>/, '', ...):
  // quadratic on long text, now one pass each (EW-REDOS-RELEASE)
  subAt(mapLinkSpan(h), `maps/search/?api=1&amp;query=${mapQ}"`, 'map link');
  subAt(mapCaptionSpan(h), '', 'map caption');
  sub(/<p class="note">Demotext:[^<]*<\/p>/, '<p class="note">Exempeltext: behörighet, försäkring och F-skatt fylls i med era egna uppgifter innan sidan publiceras.</p>', 'about note');
  sub(/Org\.nr 556xxx-xxxx · Påhittat demoföretag/, 'Förslag från EnkelWebben · Inte företagets officiella sida', 'footer line');
  const tel = /^\+46\d{6,12}$/.test(String(phone || '')) ? String(phone) : null;
  if (tel) {
    sub(/tel:\+46000000000/g, `tel:${tel}`, 'phone links');
    sub(/000-00 00 00/g, put(esc(phone_display || tel)), 'phone text');
    sub(/ <span class="note">\(demonummer\)<\/span>/, '', 'demo number note');
  } else {
    // Most companies have no number in SCB's register (209 of 250, 2026-12-21). "Ring 000-00 00 00" in three big buttons
    // looked fake, so the buttons say "Ring oss" and go to the contact section, which says whose number belongs there.
    sub(/<a href="tel:\+46000000000">000-00 00 00<\/a> <span class="note">\(demonummer\)<\/span>/, 'Ert telefonnummer', 'phone row');
    sub(/Ring 000-00 00 00/g, 'Ring oss', 'call buttons');
    sub(/000-00 00 00/g, 'Ring oss', 'menu call button');
    sub(/href="tel:\+46000000000"/g, 'href="#kontakt"', 'phone links');
  }
  // E-mail: like mall1, the company's address is not put on the page; the buttons go to the contact section.
  sub(/href="mailto:hej@norrbergs(?:el|ror|maleri)\.example[^"]*"/g, 'href="#kontakt"', 'mail links');
  sub(/>hej@norrbergs(?:el|ror|maleri)\.example</, '>Er e-post<', 'mail text');
  sub(/<\/main>/, '<p id="demo-note" style="text-align:center;padding:16px;font:14px sans-serif">Öppettider, priser, omdömen och bilder på den här sidan är exempel.</p>\n  </main>', 'footer');
  const asset = /((?:href|src|srcset)="|url\(['"]?)(fonts|img)\//g;
  if (!asset.test(h)) throw new Error('Template changed: nothing matched for "asset paths" in mall3.html');
  h = h.replace(asset, (m, pre, dir) => `${pre}/${dir}/`);
  return out(h);
}
// Sample words a trades template may never leave on a demo. Run on the guard page (neutralRow), never on company text.
function tradesLeftovers(h) {
  if (/Norrberg|norrbergs|Björkvik|Påhittad adress/.test(h)) throw new Error('Template changed: invented sample facts left in mall3.html');
}
