// Beställningsformulären tas emot av vår egen Worker i stället för Formspree (Oliver, kort ew-legal val A, 2026-12-18):
// Formspree lagrar i USA utan personuppgiftsbiträdesavtal, Cloudflare har standardavtalsklausuler i sitt DPA.
// Beställningen sparas i D1 och visas i adminpanelens flik "Beställningar". Inga filer tas emot (som förut).
// Rena funktioner här (testas i tests/orders.test.mjs); databasanropen ligger i worker.js.

export const ORDERS_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, created TEXT DEFAULT (datetime('now')), company TEXT, email TEXT,
    phone TEXT, package TEXT, fields TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ny', ip_key TEXT)`,
  `CREATE INDEX IF NOT EXISTS orders_ip ON orders(ip_key, created)`,
];
// Beställningar raderas 12 månader efter att de kom in, oavsett status (löftet på /integritet). Fakturan finns inte här utan i bokföringen.
export const ORDERS_RETENTION_SQL = "DELETE FROM orders WHERE created < datetime('now', '-12 months')";
export const MAX_BYTES = 64 * 1024;     // formuläret är ~5 kB även med premiumtext och tio tjänster
export const MAX_FIELDS = 200;
export const MAX_VALUE = 20000;         // hellre "för stort" (MAX_BYTES) än en text som tyst kortas av
export const PER_IP_PER_DAY = 5;        // fler än så från samma uppkoppling på ett dygn = skräp; kunden får mejla i stället
export const STATUSES = ['ny', 'läst', 'klar'];
// Bokningslänken blir href på varje bokningsknapp. Ingen vanlig bokningssida är i närheten av 500 tecken; en längre länk är en
// spårningslänk eller skräp, och den nekas (som formuläret och ew-deliver.mjs) i stället för att kortas av till en trasig adress.
// EW-DEMO-COLDREV-LOWS 2026-12-24.
export const BOOKING_MAX = 500;
export const BOOKING_TOO_LONG = `Länken till bokningssidan är för lång (högst ${BOOKING_MAX} tecken). Skriv bokningssidans vanliga adress, den som dina kunder öppnar.`;
// Samma krav som formuläret ställer i webbläsaren (required + validateForm): namn, de tre rutorna och ett sätt att nå kunden.
export const REQUIRED = ['foretagsnamn'];
// De tre rutorna längst ned i formuläret (cb1-cb3, value="ja", required). EW-ORDER-REQUIRED 2026-12-24: förut kollades bara att
// villkor_godkanda inte var tom, så ett direktinskick utan bindande beställning eller GDPR-ruta sparades. Nu stänger det:
// bara ett uttryckligt "ja" (mellanslag och versaler tål vi, som ew-deliver.mjs) i varje kopia av fältet räknas.
// Texten är det kunden ser i felrutan, aldrig det som skickades in.
export const CONSENT = { villkor_godkanda: 'villkoren', bestallning_bekraftad: 'bekräftelsen av beställningen', gdpr_godkand: 'personuppgifter (GDPR)' };

const FIELD_NAME = /^[a-z0-9_-]{1,60}$/i;
// The length a booking link has on the buttons: the address as linked (u.href), or the text itself if it is no address.
// EW-LOWS-REV0030 (2026-12-25): an http link is measured as the https address ew-deliver.mjs tries it as (its linkLength,
// same rule), so a 500-character http link is refused here instead of being dropped as 501 at delivery.
const linkLength = s => { let h = ''; try { const u = new URL(s); if (u.protocol === 'http:') u.protocol = 'https:'; h = u.href; } catch {} return Math.max(s.length, h.length); };
// EW-ORDERS-EMAIL-REDOS (2026-12-25): was /^[^\s@]+@[^\s@]+\.[^\s@]+$/, where the part after '@' could swallow dots, so a
// failing address was retried after every dot: quadratic (167 ms Worker CPU at the 20 000-char MAX_VALUE, any visitor's POST).
// Same answers, one pass: after the domain's first character no dot until the first one, then the rest. And nothing over
// 254 characters (RFC 5321, the longest address there is) reaches the regex at all. tests/redos-orders-email.test.mjs.
export const EMAIL_MAX = 254;
export const EMAIL = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/;
export const okEmail = s => s.length <= EMAIL_MAX && EMAIL.test(s);

// text = request-kroppen (application/x-www-form-urlencoded). Returnerar { order } | { spam: true } | { error, status }.
export function parseOrder(text) {
  if (typeof text !== 'string' || !text.trim()) return { error: 'Tomt inskick.', status: 400 };
  if (new TextEncoder().encode(text).length > MAX_BYTES) return { error: 'Inskicket är för stort.', status: 413 };
  const fields = [];
  let spam = false;
  for (const [k, v] of new URLSearchParams(text)) {
    if (k === '_gotcha') { if (v.trim()) spam = true; continue; }   // honungsfälla: dold för människor
    if (k.startsWith('_') || !FIELD_NAME.test(k)) continue;          // _replyto/_subject var Formspree-fält
    if (fields.length >= MAX_FIELDS) return { error: 'För många fält.', status: 400 };
    fields.push([k, String(v).slice(0, MAX_VALUE)]);
  }
  if (spam) return { spam: true };
  const get = k => { const f = fields.find(x => x[0] === k); return f ? f[1].trim() : ''; };
  const missing = REQUIRED.filter(k => !get(k));
  if (missing.length) return { error: 'Uppgifter saknas: ' + missing.join(', ') + '.', status: 400 };
  const yes = k => { const all = fields.filter(x => x[0] === k); return all.length > 0 && all.every(x => x[1].trim().toLowerCase() === 'ja'); };
  const unticked = Object.keys(CONSENT).filter(k => !yes(k)).map(k => CONSENT[k]);
  if (unticked.length) return { error: 'Kryssa i de här rutorna längst ned i formuläret: ' + unticked.join(', ') + '.', status: 400 };
  // EW-LOWS-REV2323 (2026-12-25): every case of the field name (FIELD_NAME takes any), and the link as it is linked
  // (å, ä and ö become 6 characters each in a link; http as https), as the forms, the demo and ew-deliver.mjs measure it.
  if (fields.some(([k, v]) => k.toLowerCase() === 'bokningslank' && linkLength(v.trim()) > BOOKING_MAX)) return { error: BOOKING_TOO_LONG, status: 400 };
  const email = get('epost'), phone = get('telefon');
  if (!email && !phone) return { error: 'Fyll i telefon eller e-post.', status: 400 };
  if (email && !okEmail(email)) return { error: 'E-postadressen ser inte rätt ut.', status: 400 };
  // email: okEmail already capped it at EMAIL_MAX, so it is stored whole. EW-EMAIL-200 (2026-12-25): it was .slice(0, 200),
  // so a 201-254 char address was accepted and saved cut off (tests/email-200.test.mjs).
  return { order: { company: get('foretagsnamn').slice(0, 200), email, phone: phone.slice(0, 60), package: get('paket').slice(0, 80), fields } };
}

// Raden från D1 -> det adminpanelen visar.
export function orderRow(r) {
  let fields = [];
  try { fields = JSON.parse(r.fields || '[]'); } catch { fields = []; }
  return { id: r.id, created: r.created, company: r.company, email: r.email, phone: r.phone, package: r.package, status: r.status, fields };
}
