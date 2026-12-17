// Per-salon demo pages (Oliver chose this on 2026-12-16): Grundmall (mall1) with the salon's own name and town,
// served at /demo/<slug>, hidden from search engines and deleted after 30 days.
// Same rules as the vault's scripts/demo-lead.mjs (mall1 branch). Every rule must match: a changed template
// throws instead of leaving the sample salon's invented facts in a real company's demo.

export const DEMO_DAYS = 30;

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// URL part from the company name: å/ä/ö -> a/a/o, lower case, dashes, at most 60 characters cut at a word.
export function demoSlug(company) {
  let slug = String(company || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (slug.length > 60) slug = slug.slice(0, 61).replace(/-[^-]*$/, '') || slug.slice(0, 60);
  return slug;
}

// Booking pages we link as the salon's own (the Places "website" of a salon without a site is often this). 2026-12-17
const BOOKING_HOSTS = /(^|\.)bokadirekt\.se$/;
export function bookingUrl(website) {
  try {
    const u = new URL(String(website || ''));
    return u.protocol === 'https:' && BOOKING_HOSTS.test(u.hostname) && u.pathname.length > 1 ? u.href : null;
  } catch { return null; }
}

// One-click order (2026-12-17): the existing order form, pre-filled through its URL parameters (namn, telefon, adress, paket).
export function orderLink({ name, city, street, postcode, phone, slug }) {
  const q = new URLSearchParams({ namn: String(name || '').trim(), paket: 'grund' });
  if (/^[a-z0-9-]{1,72}$/.test(String(slug || ''))) q.set('demo', String(slug));   // the order mail names the demo it came from
  if (/^\+46\d{6,12}$/.test(String(phone || ''))) q.set('telefon', String(phone));
  const adr = [String(street || '').trim(), [String(postcode || '').trim(), String(city || '').trim()].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  if (adr) q.set('adress', adr);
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
    const t = m[2].replace(/[\u2009\u202f\u00a0]/g, ' ').replace(/\s*[–-]\s*/g, '–').replace(/\s+/g, ' ').trim();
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

// Real public facts are used only when they look right; otherwise the neutral placeholder stays (never invented).
export function renderDemo(template, { name: company, city, street, postcode, phone, phone_display, website, slug }) {
  if (!company || !String(company).trim()) throw new Error('Demo needs a company name');
  let h = String(template);
  const sub = (re, to, what) => {
    if (!re.test(h)) throw new Error(`Template changed: nothing matched for "${what}" in mall1.html`);
    re.lastIndex = 0;
    h = h.replace(re, () => to);
  };
  const name = esc(String(company).trim());
  const town = esc(String(city || '').trim()) || 'er ort';

  sub(/<meta name="robots"[^>]*>/, '<meta name="robots" content="noindex, nofollow"/>', 'robots');
  sub(/<title>[^<]*<\/title>/, `<title>Förslag — ${name}</title>`, 'title');
  sub(/<meta name="description"[^>]*>/, `<meta name="description" content="Förslag på hemsida för ${name}. Inte företagets officiella sida."/>`, 'description');
  sub(/<div class="demo-banner">[\s\S]*?<\/div>/,
    `<div class="demo-banner">Förslag från <a href="https://enkelwebben.se">Enkel Webb</a> · Inte företagets officiella sida · <a href="${esc(orderLink({ name: company, city, street, postcode, phone, slug }))}">Beställ sidan</a></div>`, 'banner');
  sub(/<\/head>/, '<style>.nav-logo{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;max-width:calc(100% - 120px);padding:0;margin:0}@media (max-width:400px){.demo-banner{letter-spacing:0;padding:7px 6px}}</style>\n</head>', 'head');
  sub(/<!-- STATISTIK[\s\S]*?<\/script>/, '', 'statistics script');
  sub(/Salongen Strand/g, name, 'name');
  sub(/Est\. 2012 &nbsp;·&nbsp; Karlstad/, town, 'hero tag');
  sub(/Vi har tagit hand om Karlstads hår sedan 2012\./, `Välkommen till ${name} i ${town}.`, 'about text');
  const st = esc(String(street || '').trim()), pc = esc(String(postcode || '').trim().replace(/^(\d{3})\s?(\d{2})$/, '$1 $2'));
  sub(/Storgatan 22<br>\s*652 24 Karlstad<br>\s*Sverige/, st ? `${st}<br>\n          ${pc ? pc + ' ' : ''}${town}` : town, 'address');
  const tel = /^\+46\d{6,12}$/.test(String(phone || '')) ? String(phone) : null;
  sub(/<a href="tel:\+46544567890">[^<]*<\/a>/, tel ? `<a href="tel:${tel}">${esc(phone_display || tel)}</a>` : 'Ert telefonnummer', 'phone');
  const book = bookingUrl(website);
  if (book) sub(/href="https:\/\/www\.bokadirekt\.se"/g, `href="${esc(book)}"`, 'booking links');
  sub(/<a href="mailto:hej@salongenstrand\.se">[^<]*<\/a>/, 'Er e-post', 'email');
  sub(/<a href="https:\/\/www\.instagram\.com"[^>]*>[^<]*<\/a>/, '', 'instagram');
  sub(/<p class="section-body">Drop-in välkomnas\.[^<]*<\/p>/, '', 'drop-in claim');
  sub(/<footer>/, '<p id="demo-note" style="text-align:center;padding:16px;font:14px sans-serif">Priser, öppettider och bilder på den här sidan är exempel.</p>\n  <footer>', 'footer');
  sub(/<p class="info-block-label">Öppettider<\/p>\s*<p class="info-block-value">/, '<p class="info-block-label">Öppettider</p>\n        <p class="info-block-value" id="demo-hours">', 'hours block');
  sub(/<\/body>/, FACTS_SCRIPT + '\n</body>', 'body end');
  // The page lives at /demo/<slug>, so the template's relative asset paths must start at the site root.
  // Covers href="fonts/…", src="img/…", srcset and CSS url('img/…').
  const asset = /((?:href|src|srcset)="|url\(['"]?)(fonts|img)\//g;
  if (!asset.test(h)) throw new Error('Template changed: nothing matched for "asset paths" in mall1.html');
  h = h.replace(asset, (m, pre, dir) => `${pre}/${dir}/`);
  return h;
}
