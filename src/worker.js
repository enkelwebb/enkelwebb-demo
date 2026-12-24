// EnkelWebben – Worker för /admin (inloggning, säljlista, statistik) och /api/hit (besöksstatistik).
// Allt annat serveras som statiska filer direkt av Cloudflare.

import ADMIN_HTML from './admin.html';
import LOGIN_HTML from './login.html';
import DEMO_GONE_HTML from './demo-gone.html';
import * as L from './leads.js';
import { scbPage, ScbError, selectIn } from './scb.js';
import { renderDemoFor, templatePath, demoSlug, DEMO_DAYS, hoursLines, ratingLine } from './demo.js';
import * as O from './outreach.js';
import * as SC from './sendcal.js';
import * as Q from './sequence.js';
import * as S from './safety.js';
import * as R from './refill.js';
import * as ORD from './orders.js';
import * as MH from './mailhost.js';
import * as SUP from './suppress.js';
import { netBudget, netOf, netLeft, isNetLimit, NetBudgetError, NET_BUDGET } from './netbudget.js';

const COOKIE = '__Host-ew_admin';
const SESSION_DAYS = 30;
const PRICES = { grund: 3000, premium: 5000, 'grund+pub': 3500, 'premium+pub': 5500 };
const WRONG_REASONS = ['not_hair', 'chain', 'has_site', 'wrong_phone', 'closed', 'duplicate', 'other'];
// Vad salongen sa när den svarade (ett val per salong, sätts i ring-läget).
const OUTCOMES = ['not_interested', 'email_info', 'interested', 'callback', 'ordered', 'has_site', 'no_contact'];
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|curl|wget|python|monitor|uptime|scan|fetch|http-client|go-http|java\//i;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, source_id TEXT NOT NULL,
    name TEXT NOT NULL, norm_name TEXT, phone TEXT, phone_display TEXT, email TEXT,
    website TEXT, facebook TEXT, instagram TEXT, street TEXT, postcode TEXT, city TEXT, area TEXT, lat REAL, lon REAL,
    kind TEXT, brand TEXT, chain INTEGER DEFAULT 0, chain_reason TEXT, unsure TEXT,
    web_status TEXT DEFAULT 'unchecked', web_url TEXT, web_host TEXT, web_info TEXT, web_checked_at TEXT,
    has_bokadirekt INTEGER, bokadirekt_url TEXT, score INTEGER DEFAULT 50, why TEXT,
    reviewed INTEGER DEFAULT 0, answered INTEGER DEFAULT 0, interested INTEGER DEFAULT 0, email_ok INTEGER DEFAULT 0,
    ordered INTEGER DEFAULT 0, package TEXT, do_not_call INTEGER DEFAULT 0, wrong_reason TEXT, notes TEXT,
    follow_up TEXT, attempts INTEGER DEFAULT 0, last_call TEXT,
    created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')),
    UNIQUE(source, source_id))`,
  `CREATE INDEX IF NOT EXISTS leads_unchecked ON leads(web_checked_at, chain)`,
  `CREATE INDEX IF NOT EXISTS leads_norm ON leads(norm_name)`,
  `CREATE INDEX IF NOT EXISTS leads_host ON leads(web_host)`,
  `CREATE TABLE IF NOT EXISTS calls (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, ts TEXT DEFAULT (datetime('now')), result TEXT)`,
  `CREATE INDEX IF NOT EXISTS calls_ts ON calls(ts)`,
  `CREATE TABLE IF NOT EXISTS blocklist (pattern TEXT NOT NULL, kind TEXT NOT NULL, note TEXT, added_at TEXT DEFAULT (datetime('now')), PRIMARY KEY(pattern, kind))`,
  // Varaktig spärr (src/suppress.js, EW-SUPPRESS): bara org.nr eller företagsdomän + skäl + datum. Rörs aldrig av
  // radering, rensning eller gallring av leads, så nej tack och radering gäller också efter en ny SCB-hämtning.
  `CREATE TABLE IF NOT EXISTS suppress (kind TEXT NOT NULL, key TEXT NOT NULL, reason TEXT NOT NULL, added TEXT DEFAULT (date('now')), PRIMARY KEY(kind, key))`,
  `CREATE TABLE IF NOT EXISTS hits (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, day TEXT, path TEXT, ref TEXT, country TEXT, device TEXT, vid TEXT, ev TEXT)`,
  `CREATE INDEX IF NOT EXISTS hits_day ON hits(day)`,
  `CREATE TABLE IF NOT EXISTS salts (day TEXT PRIMARY KEY, salt TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)`,
  // Egna demosidor per salong (/demo/<slug>), raderas efter DEMO_DAYS dagar.
  `CREATE TABLE IF NOT EXISTS demos (slug TEXT PRIMARY KEY, lead_id INTEGER, name TEXT NOT NULL, city TEXT, created TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS login_fail (ip TEXT, ts INTEGER)`,
  // Automatiska mejl (plan C3 steg 3). mode 'trial' = vad som skulle ha skickats i natt; inget skickas.
  // Skarpt läge: 'pending' (skrivs innan API-anropet) -> 'sent' eller 'failed'. msg_id = vårt Message-ID.
  `CREATE TABLE IF NOT EXISTS mail_log (id INTEGER PRIMARY KEY, lead_id INTEGER, kind TEXT NOT NULL, mode TEXT NOT NULL, to_addr TEXT, subject TEXT, body TEXT, demo_slug TEXT, day TEXT, msg_id TEXT, error TEXT, created TEXT DEFAULT (datetime('now')))`,
  // Google: räknare (per dag och månad, amerikansk tid som hos Google) och sparade sökrutor per område.
  // Utskick enligt sändkalendern (S2): inställningar (en JSON-rad, ändras i admin), kön per dag och händelser per företag.
  `CREATE TABLE IF NOT EXISTS outreach_settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL, updated TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS outreach_queue (id INTEGER PRIMARY KEY, lead_id INTEGER NOT NULL, step INTEGER NOT NULL, day TEXT NOT NULL, planned_at TEXT NOT NULL, status TEXT NOT NULL, reason TEXT, mail_log_id INTEGER, sent_at TEXT, created TEXT DEFAULT (datetime('now')))`,
  `CREATE INDEX IF NOT EXISTS outreach_queue_day ON outreach_queue(day, status, planned_at)`,
  `CREATE INDEX IF NOT EXISTS outreach_queue_lead ON outreach_queue(lead_id, status)`,
  `CREATE TABLE IF NOT EXISTS outreach_events (id INTEGER PRIMARY KEY, lead_id INTEGER, kind TEXT NOT NULL, step INTEGER, detail TEXT, at TEXT DEFAULT (datetime('now')))`,
  `CREATE INDEX IF NOT EXISTS outreach_events_lead ON outreach_events(lead_id, kind)`,
  `CREATE TABLE IF NOT EXISTS google_usage (period TEXT NOT NULL, sku TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(period, sku))`,
  `CREATE TABLE IF NOT EXISTS google_areas (area TEXT PRIMARY KEY, barbers INTEGER, tiles TEXT, pending TEXT, requests INTEGER, found INTEGER, searched_at TEXT DEFAULT (datetime('now')))`,
  // Beställningar från formulären (ersätter Formspree, kort ew-legal A 2026-12-18), se src/orders.js.
  ...ORD.ORDERS_SCHEMA,
];
// Kolumner som tillkommit efter första versionen.
// mail_host/mail_host_at: e-postserverkontrollen (src/mailhost.js, Atlas EW-MXGATE 2026-12-23), sparad per adressdomän.
const MIGRATIONS = [['has_phone', 'INTEGER'], ['outcome', 'TEXT'], ['emailed', 'TEXT'], ['org_nr', 'TEXT'], ['place_id', 'TEXT'], ['google_checked_at', 'TEXT'],
  ['mail_host', 'TEXT'], ['mail_host_at', 'TEXT']];
async function migrate(env) {
  const cols = (await env.DB.prepare('PRAGMA table_info(leads)').all()).results.map(c => c.name);
  for (const [c, type] of MIGRATIONS) {
    if (!cols.includes(c)) await env.DB.prepare(`ALTER TABLE leads ADD COLUMN ${c} ${type}`).run().catch(() => { /* en annan instans hann före */ });
  }
  // Releasedagen (EW-SUPPRESS-b): de som redan sagt nej tack kopieras en gång in i den varaktiga spärren.
  await SUP.backfillSuppress(env.DB);
}
let schemaReady = null;
function ensureSchema(env) {
  if (!schemaReady) schemaReady = env.DB.batch(SCHEMA.map(s => env.DB.prepare(s))).then(() => migrate(env)).catch(e => { schemaReady = null; throw e; });
  return schemaReady;
}

// ── Hjälpfunktioner ─────────────────────────────────────────
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function sha256(s) { return hex(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
async function hmac(key, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function stockholmDay(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function daysAgo(n) { return stockholmDay(new Date(Date.now() - n * 86400000)); }
function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'x-content-type-options': 'nosniff', ...extra } });
}
// Läser högst max byte av en request-kropp; null om den är längre. Content-Length kan saknas (chunked), så den räknas här.
// Säkerhetsgenomgång EW-SEC 2026-12-23: förut lästes hela kroppen in i minnet innan storleken kontrollerades.
async function readCapped(req, max) {
  if (Number(req.headers.get('content-length') || 0) > max) return null;
  if (!req.body) return '';
  const reader = req.body.getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return new TextDecoder().decode(all);
}
// Spärrarna räknar per uppkoppling. En IPv6-uppkoppling har ett helt /64-nät (2^64 adresser), så IPv6 räknas per /64,
// annars kan en och samma angripare byta adress för varje försök (EW-SEC 2026-12-23). IPv4 och okända värden som de är.
function ipBucket(ip) {
  const s = String(ip || '').trim().toLowerCase();
  if (!s.includes(':')) return s;
  const v4 = /^::(?:ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (v4) return v4[1];
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return groups.slice(0, 4).map(g => (parseInt(g, 16) || 0).toString(16)).join(':') + '::/64';
}
function getCookie(req, name) {
  const c = req.headers.get('cookie') || '';
  for (const part of c.split(/;\s*/)) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1); }
  return null;
}
function clientIp(req) { return req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || '0.0.0.0'; }

function htmlPage(body, nonce, status = 200, extraHeaders = {}) {
  const csp = [
    "default-src 'self'", `script-src 'nonce-${nonce}'`, "style-src 'self' 'unsafe-inline'",
    "font-src 'self'", "img-src 'self' data:",
    "connect-src 'self' https://overpass-api.de https://overpass.private.coffee https://nominatim.openstreetmap.org",
    "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
  ].join('; ');
  return new Response(body.replaceAll('<script>', `<script nonce="${nonce}">`), {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': csp,
      'x-frame-options': 'DENY', 'referrer-policy': 'same-origin', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex, nofollow',
      ...extraHeaders,
    },
  });
}
const newNonce = () => hex(crypto.getRandomValues(new Uint8Array(16)));

// ── Inloggning ──────────────────────────────────────────────
async function sessionValue(env, exp) { return exp + '.' + await hmac(env.ADMIN_PASSWORD, 'session:' + exp); }
async function isAdmin(req, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const v = getCookie(req, COOKIE);
  if (!v) return false;
  const [exp] = v.split('.');
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
  return safeEqual(v, await sessionValue(env, exp));
}
function sameOrigin(req) {
  const o = req.headers.get('origin');
  if (!o) return true;
  try { return new URL(o).host === new URL(req.url).host; } catch { return false; }
}

async function login(req, env) {
  const nonce = newNonce();
  const page = (msg) => htmlPage(LOGIN_HTML.replace('<!--MSG-->', msg ? `<p class="msg" role="alert">${msg}</p>` : ''), nonce, msg ? 401 : 200);
  if (!sameOrigin(req)) return page('Ogiltig förfrågan.');
  const ipHash = (await sha256('ew-login|' + ipBucket(clientIp(req)))).slice(0, 24);
  const since = Date.now() - 15 * 60000;
  const fails = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_fail WHERE ip = ? AND ts > ?').bind(ipHash, since).first('n');
  if (fails >= 8) return page('För många försök. Vänta 15 minuter och försök igen.');
  const text = await readCapped(req, 4096).catch(() => null);   // inloggningsformuläret är under 1 kB
  if (text == null) return page('Ogiltig förfrågan.');
  const pw = String(new URLSearchParams(text).get('password') || '');
  const ok = safeEqual(await hmac('ew-pw-compare', pw), await hmac('ew-pw-compare', env.ADMIN_PASSWORD));
  if (!ok) {
    await env.DB.prepare('INSERT INTO login_fail (ip, ts) VALUES (?, ?)').bind(ipHash, Date.now()).run();
    return page('Fel lösenord.');
  }
  await env.DB.prepare('DELETE FROM login_fail WHERE ip = ?').bind(ipHash).run();
  const exp = Date.now() + SESSION_DAYS * 86400000;
  return new Response(null, {
    status: 303,
    headers: {
      location: '/admin',
      'set-cookie': `${COOKIE}=${await sessionValue(env, exp)}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Strict`,
      'cache-control': 'no-store',
    },
  });
}

function setupPage(msg) {
  const nonce = newNonce();
  return htmlPage(LOGIN_HTML.replace(/<form[\s\S]*<\/form>/, `<p class="msg">${msg}</p>`).replace('<!--MSG-->', ''), nonce, 503);
}

// ── Besöksstatistik (utan cookies) ─────────────────────────
async function daySalt(env, day) {
  let s = await env.DB.prepare('SELECT salt FROM salts WHERE day = ?').bind(day).first('salt');
  if (!s) {
    s = hex(crypto.getRandomValues(new Uint8Array(16)));
    await env.DB.prepare('INSERT OR IGNORE INTO salts (day, salt) VALUES (?, ?)').bind(day, s).run();
    s = await env.DB.prepare('SELECT salt FROM salts WHERE day = ?').bind(day).first('salt');
  }
  return s;
}

// Högst HIT_PER_MIN besök per uppkoppling och minut i den här Worker-instansen. Utan spärr kunde ett skript fylla hits och
// äta upp D1:s dagliga skrivningar, som beställningsformuläret och adminen delar (EW-SEC 2026-12-23). Minnet är per
// instans, så det stoppar en uppkoppling, inte ett nät av datorer; en Cloudflare-regel för hastighetsbegränsning stoppar mer.
const HIT_PER_MIN = 30, hitSeen = new Map();
function hitAllowed(ip, now = Date.now()) {
  const minute = Math.floor(now / 60000), key = ipBucket(ip);
  if (hitSeen.size > 5000) hitSeen.clear();
  const e = hitSeen.get(key);
  if (!e || e.m !== minute) { hitSeen.set(key, { m: minute, n: 1 }); return true; }
  return ++e.n <= HIT_PER_MIN;
}

async function recordHit(req, env, text) {
  const ua = req.headers.get('user-agent') || '';
  if (BOT.test(ua) || !sameOrigin(req) || !req.headers.get('origin')) return;
  if (await isAdmin(req, env)) return; // dina egna besök räknas inte
  let d;
  try { d = JSON.parse(text.slice(0, 2000)); } catch { return; }
  let path = String(d.p || '/').slice(0, 120);
  if (!/^\/[\w\-./]*$/.test(path)) return;
  if (path === '/index.html' || path === '/index') path = '/';
  path = path.replace(/\.html$/, '');
  if (path.startsWith('/demo/')) path = path.replace(/\/+$/, ''); // samma demo med eller utan / på slutet
  const ev = ['pv', 'order', 'tel', 'mail'].includes(d.e) ? d.e : 'pv';
  let ref = '';
  try {
    const h = new URL(String(d.r || '')).hostname.replace(/^www\./, '');
    if (h && h !== new URL(req.url).hostname.replace(/^www\./, '')) ref = h.slice(0, 80);
  } catch { /* inget */ }
  const device = /iPad|Tablet/i.test(ua) ? 'surfplatta' : /Mobi|Android|iPhone/i.test(ua) ? 'mobil' : 'dator';
  const day = stockholmDay();
  const vid = (await sha256((await daySalt(env, day)) + '|' + clientIp(req) + '|' + ua)).slice(0, 16);
  const country = String(req.cf?.country || '').slice(0, 2);
  await env.DB.prepare('INSERT INTO hits (ts, day, path, ref, country, device, vid, ev) VALUES (?,?,?,?,?,?,?,?)')
    .bind(Date.now(), day, path, ref, country, device, vid, ev).run();
}

// Demosidor (/demo/<slug>) räknas för sig: visningar per salong i säljlistan, inte i webbplatsens siffror (plan C6).
const NOT_DEMO = "path NOT LIKE '/demo/%'";
const DEMO_VIEWS_SQL = `SELECT d.lead_id AS id, COUNT(*) AS n, MAX(h.day) AS last FROM hits h JOIN demos d ON h.path = '/demo/' || d.slug WHERE h.ev = 'pv' AND h.path LIKE '/demo/%' GROUP BY d.lead_id`;
// Besök på en demosida raderas när demon raderas (30 dagar, nej tack, salongen borttagen), inte efter 400 dagar.
const DEMO_HITS_CLEANUP_SQL = "DELETE FROM hits WHERE path LIKE '/demo/%' AND substr(path, 7) NOT IN (SELECT slug FROM demos)";
async function visitorStats(env, days) {
  const from = daysAgo(days - 1);
  const q = (sql, ...b) => env.DB.prepare(sql).bind(...b).all().then(r => r.results);
  const [daily, pages, refs, devices, countries, events, totals, demos] = await Promise.all([
    q(`SELECT day, SUM(ev='pv') AS pv, COUNT(DISTINCT CASE WHEN ev='pv' THEN vid END) AS uv FROM hits WHERE day >= ? AND ${NOT_DEMO} GROUP BY day ORDER BY day`, from),
    q(`SELECT path, COUNT(*) AS n, COUNT(DISTINCT vid) AS uv FROM hits WHERE day >= ? AND ev='pv' AND ${NOT_DEMO} GROUP BY path ORDER BY n DESC LIMIT 12`, from),
    q(`SELECT ref, COUNT(DISTINCT vid) AS n FROM hits WHERE day >= ? AND ev='pv' AND ref != '' AND ${NOT_DEMO} GROUP BY ref ORDER BY n DESC LIMIT 10`, from),
    q(`SELECT device, COUNT(DISTINCT vid) AS n FROM hits WHERE day >= ? AND ev='pv' AND ${NOT_DEMO} GROUP BY device ORDER BY n DESC`, from),
    q(`SELECT country, COUNT(DISTINCT vid) AS n FROM hits WHERE day >= ? AND ev='pv' AND ${NOT_DEMO} GROUP BY country ORDER BY n DESC LIMIT 8`, from),
    q(`SELECT ev, COUNT(*) AS n FROM hits WHERE day >= ? AND ev != 'pv' AND ${NOT_DEMO} GROUP BY ev`, from),
    q(`SELECT SUM(ev='pv') AS pv, COUNT(DISTINCT day || vid) AS uv FROM hits WHERE day >= ? AND ev='pv' AND ${NOT_DEMO}`, from),
    q(`SELECT COUNT(DISTINCT path) AS pages, COUNT(*) AS pv FROM hits WHERE day >= ? AND ev='pv' AND path LIKE '/demo/%'`, from),
  ]);
  const byDay = Object.fromEntries(daily.map(r => [r.day, r]));
  const series = [];
  for (let i = days - 1; i >= 0; i--) { const day = daysAgo(i); series.push({ day, pv: byDay[day]?.pv || 0, uv: byDay[day]?.uv || 0 }); }
  return { days, series, pages, refs, devices, countries, events: Object.fromEntries(events.map(e => [e.ev, e.n])), totals: totals[0] || { pv: 0, uv: 0 }, demos: demos[0] || { pages: 0, pv: 0 } };
}

// ── Säljlistan ──────────────────────────────────────────────
async function getBlocklist(env) {
  return (await env.DB.prepare('SELECT pattern, kind, note, added_at FROM blocklist ORDER BY added_at DESC').all()).results;
}
// Spärren för allt som mejlar eller gör demosidor: blocklistan plus den varaktiga spärren (supp_org / supp_domain).
// Importernas kedjekontroll (judgeLead) läser bara getBlocklist, så en sparad domän gör inget företag till "kedja".
async function getSuppress(env) {
  return (await env.DB.prepare('SELECT kind, key, reason, added FROM suppress ORDER BY added DESC, kind, key').all()).results;
}
// Frozen, so the send gate (outreach.js blocked) builds its lookup once per list, not once per company (EW-SEC-d-c).
async function gateList(env) {
  return Object.freeze([...await getBlocklist(env), ...SUP.asGate(await getSuppress(env))]);
}
// En enda lead-rad till adminen (spara, samtal, kontrollera igen, ny post) bär samma spärrsvar som leadlistan (sequence.js
// leadGate). Utan fältet läste admin.html firstMail raden som "inget stoppar" (EW-GATE-CPU-b-review, 2026-12-23).
async function withGate(env, row) {
  if (row) row.gate = Q.leadGate(row, { blocklist: await gateList(env), contacted: await contactedSet(env), now: new Date() });
  return row;
}
// Skriver nej tack / radering för ett företag (en lead-rad eller en optout.csv-rad). Svar: antal nycklar.
// src.id = lead-raden: en hemsidevärd som ett annat företag i listan också har sparas inte (EW-SEC-d-b, delad boknings-
// eller länksida som ingen lista känner till). En fråga till, bara när leaden har en hemsida som kan bli en nyckel.
async function suppressLead(env, src, reason) {
  const pool = src.id != null && SUP.siteHostOf(src.website)
    ? (await env.DB.prepare("SELECT id, org_nr, norm_name, email, website FROM leads WHERE id <> ? AND coalesce(website, '') <> ''").bind(Number(src.id)).all()).results : null;
  const keys = SUP.suppressKeys(src, pool && SUP.siteIndex(pool));
  if (keys.length) await env.DB.batch(SUP.suppressStmts(env.DB, keys, reason));
  return keys.length;
}

const LEAD_COLS = `id, source, source_id, has_phone, name, phone, phone_display, email, website, facebook, instagram, street, postcode, city, area, lat, lon,
  kind, chain, chain_reason, unsure, web_status, web_url, web_info, web_checked_at, has_bokadirekt, bokadirekt_url, score, why,
  reviewed, answered, interested, email_ok, ordered, package, do_not_call, wrong_reason, notes, follow_up, attempts, last_call, outcome, emailed, org_nr, place_id, google_checked_at, mail_host, mail_host_at, created_at, updated_at, norm_name`;
// norm_name (EW-LEADLIST-SLIM): spärrens namnregel (outreach.js blockedEmail) läser den; utan den släppte adminens spärr ett
// spärrat namn igenom, fast nattens utskick (FIRST_MAIL_SQL) stoppade det.
// Adminens leadlista (GET leads, EW-LEADLIST-SLIM 2026-12-23): JSON för 5 000 hela rader med alla 50 kolumner tog 14,5 ms
// mot Workers Free:s 10 ms CPU. Listan får nu bara kolumnerna som listan, räknarna, filtren, sökningen och mejlkorten i
// admin.html läser, som rader utan nycklar (cols + rows, D1 .raw()). Hela posten (why, unsure, web_info, adress, plats-ID,
// datum ...) hämtar lådan och ring-läget med GET leads/<id>. web_info bara med det hemsidemärket läser (platform, viewport,
// year) och bara för 'booking' och 'ok' (de enda märken som läser den); räknas ut i D1, inte i Workern.
const LIST_FIELDS = ['id', 'source', 'source_id', 'has_phone', 'name', 'phone', 'phone_display', 'email', 'website', 'street', 'city', 'area',
  'kind', 'chain', 'chain_reason', 'web_status', 'web_url', 'web_info', 'web_checked_at', 'has_bokadirekt', 'score', 'reviewed', 'answered',
  'interested', 'email_ok', 'ordered', 'package', 'do_not_call', 'wrong_reason', 'notes', 'follow_up', 'attempts', 'last_call', 'outcome',
  'emailed', 'org_nr', 'google_checked_at', 'updated_at'];
// Spärren (sequence.js GATE_FIELDS) läser också dessa; de hämtas för den men skickas inte. gateListRows vägrar om en saknas.
const LIST_GATE_ONLY = ['norm_name', 'mail_host', 'mail_host_at'];
const LIST_READ = [...LIST_FIELDS, ...LIST_GATE_ONLY];
const WEB_INFO_SLIM = `CASE WHEN web_status IN ('booking', 'ok') AND json_valid(web_info) AND json_type(web_info) = 'object'
  THEN json_object('platform', web_info -> '$.platform', 'viewport', web_info -> '$.viewport', 'year', web_info -> '$.year') END`;
const LIST_SQL = `SELECT ${LIST_READ.map(c => c === 'web_info' ? WEB_INFO_SLIM + ' AS web_info' : c).join(', ')} FROM leads ORDER BY score DESC, id LIMIT 5000`;
async function leadList(env) {
  const rows = await env.DB.prepare(LIST_SQL).raw();
  // Samma spärr som de automatiska och handskrivna mejlen (sequence.js staticGate), bara för rader som kan hamna i "Nya att
  // mejla" (EW-GATE-CPU-b). false = inte uträknad: adminen läser raden som utan spärrfält och mejlar den inte.
  const gates = Q.gateListRows(LIST_READ, rows, { blocklist: await gateList(env), contacted: await contactedSet(env), now: new Date() });
  const n = LIST_FIELDS.length;
  // Bara en sträng (skälet) eller ett uttryckligt null ("inget stoppar") går vidare; allt annat (undefined, ett hål, ett fel
  // värde) blir false = inte uträknad. JSON skriver undefined i en array som null, som sidan annars läser som "inget stoppar".
  for (let j = 0; j < rows.length; j++) { const a = rows[j], g = gates[j]; a.length = n; a.push(typeof g === 'string' || g === null ? g : false); }
  return { cols: [...LIST_FIELDS, 'gate'], rows };
}

async function rescore(env, id) {
  const l = await env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(id).first();
  if (!l) return null;
  const { score, why } = L.scoreLead(l);
  await env.DB.prepare('UPDATE leads SET score = ?, why = ? WHERE id = ?').bind(score, why, id).run();
  return env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads WHERE id = ?`).bind(id).first();
}

async function importLeads(env, body) {
  const area = String(body.area || '').trim().slice(0, 60);
  const incoming = Array.isArray(body.leads) ? body.leads.slice(0, 300) : [];
  const block = await getBlocklist(env), supp = await getSuppress(env), held = SUP.suppressMatcher(supp);   // one lookup for all rows (EW-SEC-d-c)
  let added = 0, chains = 0, existing = 0, invalid = 0, suppressed = 0, blocked = 0;
  const rows = incoming.map(raw => ({ raw, l: L.cleanIncoming(raw, area) }));
  // En salong som sagt nej (eller ring inte, fel i listan, har hemsida) finns kvar som spärrad rad med namn, telefon och ort.
  // Ny OSM-nod eller manuellt tillagd för samma salong: samma telefon, eller samma namn på samma ort (findDuplicate, samma
  // regel som SCB-hämtningen), och den läggs inte in igen. Google-rader har hashat namn, så gkey jämförs också (EW-BLOCK-NEWID).
  // Namnet jämförs bara mot radens egen ort (city, annars sökområdet), inte mot importens område: det kan vara ett helt län,
  // och samma namn i en annan stad är en annan salong.
  for (const r of rows) if (r.l) r.l.names = [r.l.norm_name, await gkey(r.l.norm_name)];
  const bcols = `SELECT id, source, source_id, phone, norm_name, city, area FROM leads WHERE ${L.blockRow()} AND `;
  const blockById = new Map();
  const ok = rows.filter(r => r.l).map(r => r.l);
  for (const b of await selectIn(env, bcols + 'phone IN (?)', [...new Set(ok.map(l => l.phone).filter(Boolean))])) blockById.set(b.id, b);
  for (const b of await selectIn(env, bcols + 'norm_name IN (?)', [...new Set(ok.flatMap(l => l.names).filter(Boolean))])) blockById.set(b.id, b);
  const blockRows = [...blockById.values()];
  const stmts = [];
  for (const { raw, l } of rows) {
    if (!l) { invalid++; continue; }
    // Den varaktiga spärren (EW-SUPPRESS-b): samma företagsdomän (e-post eller hemsida), eller org.nr om raden har ett.
    if (supp.length && held({ email: l.email, website: l.website, org_nr: raw && raw.org_nr })) { suppressed++; continue; }
    // Samma nod som den spärrade raden: UPSERT:en nedan lämnar den som den är (EW-OSM-REFILL) och den räknas som "fanns redan".
    if (blockRows.length && !blockRows.some(b => b.source === l.source && b.source_id === l.source_id) &&
      L.findDuplicate(l, blockRows, null)) { blocked++; continue; }
    const j = L.judgeLead(l, block);
    if (j.chain) chains++;
    const { score, why } = L.scoreLead({ ...l, ...j, web_status: 'unchecked' });
    // Samma OSM-nod igen: tomma fält fylls i och läget följer OSM, utom på en spärrad rad (nej tack, fel i listan, har
    // hemsida). Den lämnas som den är: efter 6 månader har gallringen tagit bort adress, länkar och läge, och
    // /integritet säger att de är borta (EW-OSM-REFILL, 2026-12-24).
    stmts.push(env.DB.prepare(`INSERT INTO leads (source, source_id, name, norm_name, phone, phone_display, email, website, facebook, instagram,
        street, postcode, city, area, lat, lon, kind, brand, chain, chain_reason, unsure, score, why)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(source, source_id) DO UPDATE SET
        phone = COALESCE(leads.phone, excluded.phone), phone_display = COALESCE(leads.phone_display, excluded.phone_display),
        website = COALESCE(leads.website, excluded.website), facebook = COALESCE(leads.facebook, excluded.facebook),
        instagram = COALESCE(leads.instagram, excluded.instagram), street = COALESCE(leads.street, excluded.street),
        postcode = COALESCE(leads.postcode, excluded.postcode), lat = excluded.lat, lon = excluded.lon
      WHERE NOT ${L.blockRow('leads.')}`)
      .bind(l.source, l.source_id, l.name, l.norm_name, l.phone, l.phone_display, l.email, l.website, l.facebook, l.instagram,
        l.street, l.postcode, l.city, l.area, l.lat, l.lon, l.kind, l.brand, j.chain, j.chain_reason, j.unsure, score, why));
  }
  if (stmts.length) {
    const before = await env.DB.prepare('SELECT COUNT(*) AS n FROM leads').first('n');
    for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
    const after = await env.DB.prepare('SELECT COUNT(*) AS n FROM leads').first('n');
    added = after - before; existing = stmts.length - added;
  }
  await flagSharedNames(env);
  return { received: incoming.length, added, existing, chains, invalid, ...(suppressed ? { suppressed } : {}), ...(blocked ? { blocked } : {}) };
}

// Samma namn på tre eller fler orter: troligen en kedja. Markeras som osäker, inte borttagen.
async function flagSharedNames(env) {
  await env.DB.prepare(`UPDATE leads SET unsure = 'Samma namn finns på flera orter – kan vara en kedja'
    WHERE unsure IS NULL AND chain = 0 AND NOT ${L.blockRow()} AND norm_name IN (
      SELECT norm_name FROM leads GROUP BY norm_name HAVING COUNT(DISTINCT COALESCE(city, area)) >= 3)`).run();
}

// Waiting for the free website check: never a block row (EW-OSM-REFILL). It is never contacted, and the check would write
// web_url, web_host and web_info back onto a row the 6-month job slimmed. remaining counts the same rows, so the admin's
// "Kontrollera resten" loop does not go round on them.
const UNCHECKED = `web_checked_at IS NULL AND chain = 0 AND source != 'google' AND NOT ${L.blockRow()}`;
async function verifyLeads(env, ids, limit) {
  const rows = ids && ids.length
    ? (await env.DB.prepare(`SELECT * FROM leads WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results
    : (await env.DB.prepare(`SELECT * FROM leads WHERE ${UNCHECKED} ORDER BY id LIMIT ?`).bind(limit).all()).results;
  const block = await getBlocklist(env);
  const blockHosts = new Set(block.filter(b => b.kind === 'domain').map(b => b.pattern));
  let checked = 0, stopped = false;
  for (const row of rows) {   // ett företag i taget: varje kontroll använder upp till 5 av de 6 anslutningar som får vara öppna samtidigt
    let r;
    // Out of external fetches (EW-D1-BUDGET): this company and the rest keep web_checked_at empty and are checked next time.
    if (netLeft(env) < 1) { stopped = true; break; }
    const before = netLeft(env);
    try { r = await L.checkLead(row, netOf(env)); } catch (e) {
      if (!isNetLimit(e)) r = { web_status: 'unchecked', info: { error: String(e).slice(0, 80) } };
      else if (before < NET_BUDGET) { stopped = true; break; }   // others used part of the budget: this company goes first next time
      else {
        // It ran out with the whole budget to itself: Workers counts every redirect hop, so its check may never fit one
        // invocation and would come first on every tick, holding up the companies after it (review of EW-D1-BUDGET, R1).
        // The second time it is set aside as 'unchecked' (never mailed, never "no website"); the first time it just waits.
        let info = {}; try { info = JSON.parse(row.web_info || '{}') || {}; } catch { /* tom */ }
        const stops = (Number(info.netStops) || 0) + 1;
        if (stops < 2) {
          await env.DB.prepare('UPDATE leads SET web_info = ? WHERE id = ?').bind(JSON.stringify({ ...info, netStops: stops }), row.id).run();
          stopped = true; break;
        }
        r = { web_status: 'unchecked', info: { error: 'kontrollen ryms inte i en körning (för många anrop utåt)' } };
      }
    }
    checked++;
    let chain = row.chain, chainReason = row.chain_reason;
    if (r.web_host && blockHosts.has(r.web_host)) { chain = 1; chainReason = 'Hemsidan tillhör en kedja (' + r.web_host + ')'; }
    if (!chain && r.web_host && !L.isSharedHost(r.web_host)) {
      const other = await env.DB.prepare(`SELECT city FROM leads WHERE web_host = ? AND id != ? AND COALESCE(city,'') != COALESCE(?, '') LIMIT 1`)
        .bind(r.web_host, row.id, row.city).first();
      if (other) {
        chain = 1; chainReason = 'Samma hemsida som en salong i ' + (other.city || 'annan ort');
        await env.DB.prepare('UPDATE leads SET chain = 1, chain_reason = ?, score = 0 WHERE web_host = ? AND chain = 0 AND reviewed = 0 AND attempts = 0')
          .bind('Samma hemsida som en salong i ' + (row.city || 'annan ort'), r.web_host).run();
      }
    }
    const hasBd = row.has_bokadirekt != null ? row.has_bokadirekt : (r.bokadirekt_url || r.web_status === 'bokadirekt' ? 1 : null);
    const merged = { ...row, ...r, web_info: JSON.stringify(r.info || {}), has_bokadirekt: hasBd, chain, chain_reason: chainReason };
    const { score, why } = L.scoreLead(merged);
    await env.DB.prepare(`UPDATE leads SET web_status = ?, web_url = ?, web_host = ?, web_info = ?, web_checked_at = datetime('now'),
        has_bokadirekt = ?, bokadirekt_url = COALESCE(bokadirekt_url, ?), chain = ?, chain_reason = ?, score = ?, why = ?, updated_at = datetime('now') WHERE id = ?`)
      .bind(r.web_status, r.web_url || null, r.web_host || null, merged.web_info, hasBd, r.bokadirekt_url || null, chain, chainReason, score, why, row.id).run();
  }
  const remaining = await env.DB.prepare(`SELECT COUNT(*) AS n FROM leads WHERE ${UNCHECKED}`).first('n');
  return { checked, remaining, ...(stopped ? { stopped: new NetBudgetError().message } : {}) };
}

const EDITABLE = {
  reviewed: 'bool', answered: 'bool', interested: 'bool', email_ok: 'bool', ordered: 'bool', do_not_call: 'bool', chain: 'bool',
  has_bokadirekt: 'tri', package: 'pkg', wrong_reason: 'wrong', notes: 'text', follow_up: 'date', email: 'email', outcome: 'outcome', emailed: 'date',
  bokadirekt_url: 'url', website: 'url', phone: 'phone', name: 'name', city: 'short', street: 'short',
};

async function updateLead(env, id, body) {
  const lead = await env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(id).first();
  if (!lead) return json({ error: 'Posten finns inte.' }, 404);
  const sets = [], vals = [];
  for (const [k, type] of Object.entries(EDITABLE)) {
    if (!(k in body)) continue;
    let v = body[k];
    if (type === 'bool') v = v ? 1 : 0;
    else if (type === 'tri') v = v === null || v === '' ? null : (v ? 1 : 0);
    else if (type === 'pkg') v = v && PRICES[v] ? v : null;
    else if (type === 'wrong') v = WRONG_REASONS.includes(v) ? v : null;
    else if (type === 'outcome') v = OUTCOMES.includes(v) ? v : null;
    else if (type === 'date') v = /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null;
    else if (type === 'email') { v = String(v || '').trim(); v = /^[^\s@]{1,64}@[^\s@]{1,120}\.[a-z]{2,}$/i.test(v) ? v : null; }   // trim first (EW-TESTGAP: a pasted "x@y.se " wiped the address)
    else if (type === 'url') v = L.fixUrl(v);
    else if (type === 'phone') { v = L.normPhone(v); sets.push('phone_display = ?'); vals.push(v ? L.fmtPhone(v) : null); }
    else if (type === 'name') { v = String(v || '').trim().slice(0, 120); if (!v) continue; sets.push('norm_name = ?'); vals.push(L.normName(v)); }
    else if (type === 'short') v = String(v || '').trim().slice(0, 120) || null;
    else v = String(v || '').slice(0, 4000) || null;
    sets.push(`${k} = ?`); vals.push(v);
  }
  if ('chain' in body && !body.chain) { sets.push('chain_reason = NULL'); }
  if ('website' in body) { sets.push('web_checked_at = NULL', "web_status = 'unchecked'"); }
  if (!sets.length) return json({ error: 'Inget att spara.' }, 400);
  sets.push("updated_at = datetime('now')");
  await env.DB.prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
  // Nej tack (knappen, Spärrlistan, "Kontakta inte"): sparas också i den varaktiga spärren (EW-SUPPRESS). Samma regel som
  // flaggan ovan (v ? 1 : 0): förut bara true eller 1, så "ja" satte flaggan men sparade ingen nyckel (EW-FAILCLOSED-b).
  if (('do_not_call' in body && body.do_not_call) || body.outcome === 'not_interested') {
    await suppressLead(env, { id, norm_name: lead.norm_name, org_nr: lead.org_nr, email: 'email' in body ? body.email || lead.email : lead.email, website: lead.website }, 'optout');
  }

  // Lärdomar till verktyget: kedjor hamnar i spärrlistan och slår igenom på andra poster.
  // För Google-poster finns namn och hemsida bara i webbläsaren (live_name, live_website); i databasen ligger en hash.
  if (body.wrong_reason === 'chain' || ('chain' in body && body.chain)) {   // som flaggan (v ? 1 : 0), EW-FAILCLOSED-b
    const isG = lead.source === 'google';
    const label = String((isG ? body.live_name : lead.name) || '').trim().slice(0, 120);
    const nm = isG ? L.normName(label) : lead.norm_name;
    const nmKey = isG ? lead.norm_name : await gkey(lead.norm_name);
    const host = isG ? L.hostOf(L.fixUrl(body.live_website) || '') : lead.web_host;
    const usableHost = host && !L.isSharedHost(host) && !host.startsWith('g:') ? host : null;
    const hostKey = usableHost ? await gkey(usableHost) : null;
    if (nm) await env.DB.prepare('INSERT OR IGNORE INTO blocklist (pattern, kind, note) VALUES (?, ?, ?)').bind(nm, 'name', label || nm).run();
    if (usableHost) await env.DB.prepare('INSERT OR IGNORE INTO blocklist (pattern, kind, note) VALUES (?, ?, ?)').bind(usableHost, 'domain', label || usableHost).run();
    await env.DB.prepare(`UPDATE leads SET chain = 1, chain_reason = 'Markerad som kedja av dig', score = 0
      WHERE (id = ? OR norm_name IN (?, ?) OR (web_host IS NOT NULL AND web_host IN (?, ?, ?))) AND coalesce(ordered, 0) = 0`)   // NULL = inte kund, som i FIRST_MAIL_SQL (EW-FAILCLOSED-b)
      .bind(id, nm || '-', nmKey || '-', usableHost || '-', hostKey || '-', (isG && lead.web_host) || '-').run();
  }
  if ('website' in body && L.fixUrl(body.website)) await verifyLeads(env, [id], 1);
  return json({ lead: await withGate(env, await rescore(env, id)) });
}

// Rensar allt som hör till samtalen (samtalslogg, resultat, anteckningar, e-post, Kontrollerad).
// Salongen, hemsidekollen, kedjor och "Fel i listan" ligger kvar. "Har redan hemsida" som kom från ett samtal tas bort.
async function resetLeads(env, body) {
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 5000);
  if (!ids.length) return json({ error: 'Inga salonger valda.' }, 400);
  const stmts = [];
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90), qs = part.map(() => '?').join(',');
    stmts.push(env.DB.prepare(`DELETE FROM calls WHERE lead_id IN (${qs})`).bind(...part));
    stmts.push(env.DB.prepare(`UPDATE leads SET reviewed = 0, attempts = 0, last_call = NULL, answered = 0, interested = 0, email_ok = 0,
      emailed = NULL, ordered = 0, package = NULL, do_not_call = 0, follow_up = NULL, notes = NULL, email = NULL,
      wrong_reason = CASE WHEN outcome = 'has_site' THEN NULL ELSE wrong_reason END, outcome = NULL, updated_at = datetime('now')
      WHERE id IN (${qs})`).bind(...part));
  }
  for (let i = 0; i < stmts.length; i += 40) await env.DB.batch(stmts.slice(i, i + 40));
  return json({ reset: ids.length });
}

async function logCall(env, id, body) {
  const result = ['no_answer', 'answered', 'busy', 'voicemail'].includes(body.result) ? body.result : null;
  if (!result) return json({ error: 'Okänt resultat.' }, 400);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO calls (lead_id, result) VALUES (?, ?)').bind(id, result),
    env.DB.prepare(`UPDATE leads SET attempts = attempts + 1, last_call = datetime('now'), reviewed = 1,
      answered = CASE WHEN ? = 'answered' THEN 1 ELSE answered END, updated_at = datetime('now') WHERE id = ?`).bind(result, id),
  ]);
  return json({ lead: await withGate(env, await env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads WHERE id = ?`).bind(id).first()) });
}

async function summary(env, days) {
  const one = (sql, ...b) => env.DB.prepare(sql).bind(...b).first();
  const all = (sql, ...b) => env.DB.prepare(sql).bind(...b).all().then(r => r.results);
  const today = stockholmDay();
  const [counts, orders, byWeb, wrongBy, byArea, callsDaily, visitors] = await Promise.all([
    one(`SELECT COUNT(*) AS total, SUM(chain) AS chains,
        SUM(chain = 0 AND wrong_reason IS NULL AND do_not_call = 0 AND ordered = 0 AND attempts = 0 AND score >= 60 AND (phone IS NOT NULL OR has_phone = 1)) AS to_call,
        SUM(web_checked_at IS NULL AND chain = 0) AS unchecked,
        SUM(attempts > 0) AS called, SUM(answered) AS answered, SUM(interested) AS interested,
        SUM(email_ok) AS email_ok, SUM(ordered) AS ordered, SUM(wrong_reason IS NOT NULL) AS wrong, SUM(do_not_call) AS dnc,
        SUM(follow_up IS NOT NULL AND follow_up <= ? AND ordered = 0 AND do_not_call = 0 AND wrong_reason IS NULL) AS follow_due,
        SUM(reviewed) AS reviewed FROM leads`, today),
    all(`SELECT package, COUNT(*) AS n FROM leads WHERE ordered = 1 GROUP BY package`),
    all(`SELECT web_status, COUNT(*) AS n, SUM(reviewed = 1 OR wrong_reason IS NOT NULL OR attempts > 0) AS judged,
        SUM(wrong_reason IS NOT NULL) AS wrong, SUM(wrong_reason = 'has_site') AS had_site FROM leads WHERE chain = 0 GROUP BY web_status`),
    all(`SELECT wrong_reason, COUNT(*) AS n FROM leads WHERE wrong_reason IS NOT NULL GROUP BY wrong_reason ORDER BY n DESC`),
    all(`SELECT area, COUNT(*) AS n, SUM(chain) AS chains, SUM(attempts > 0) AS called, SUM(ordered) AS ordered,
        SUM(web_checked_at IS NULL AND chain = 0) AS unchecked FROM leads GROUP BY area ORDER BY n DESC`),
    all(`SELECT substr(ts, 1, 10) AS day, COUNT(*) AS calls, SUM(result = 'answered') AS answered FROM calls WHERE ts >= date('now', '-29 day') GROUP BY day`),
    visitorStats(env, days),
  ]);
  const revenue = orders.reduce((s, o) => s + (PRICES[o.package] || 0) * o.n, 0);
  return { counts, orders, revenue, byWeb, wrongBy, byArea, callsDaily, visitors, today };
}

function csvCell(v) {
  if (v == null) return '';
  const s = String(v);
  // Formler oskadliggörs: också tabb eller vagnretur före formeln (OWASP CSV injection), EW-SEC 2026-12-23.
  const formula = /^[=+\-@\t\r]/.test(s);
  return /[;"\n\r\t]/.test(s) || formula ? '"' + (formula ? "'" : '') + s.replace(/"/g, '""') + '"' : s;
}
async function exportCsv(env) {
  const rows = (await env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads ORDER BY area, name`).all()).results;
  const cols = ['id', 'name', 'phone_display', 'email', 'street', 'postcode', 'city', 'area', 'kind', 'web_status', 'web_url', 'has_bokadirekt',
    'bokadirekt_url', 'chain', 'chain_reason', 'unsure', 'score', 'why', 'reviewed', 'attempts', 'last_call', 'answered', 'interested',
    'email_ok', 'outcome', 'emailed', 'ordered', 'package', 'do_not_call', 'wrong_reason', 'follow_up', 'notes', 'source', 'org_nr', 'google_maps', 'created_at'];
  // Google-poster: bara egna uppgifter och en länk till platsen (Googles villkor tillåter att plats-ID sparas, inte namn/nummer).
  for (const r of rows) {
    const pid = r.source === 'google' ? r.source_id : r.place_id;
    if (pid) r.google_maps = 'https://www.google.com/maps/place/?q=place_id:' + pid;
  }
  const lines = [cols.join(';'), ...rows.map(r => cols.map(c => csvCell(r[c])).join(';'))];
  return new Response('﻿' + lines.join('\r\n'), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="salonger-${stockholmDay()}.csv"`, 'cache-control': 'no-store' },
  });
}

// ── Google Maps (Places API New) ────────────────────────────
// Bara gratis: Google ger 1 000 gratis anrop per månad för varje anropstyp som ger telefon och hemsida.
// Verktyget stannar långt innan: högst 32 per dag och 900 per månad för varje typ. Ställ in samma
// dagsgräns i Google Cloud (README.md, avsnittet "Google") så stoppar även Google vid gränsen.
// Googles villkor: bara plats-ID får sparas. Namn, nummer, adress och hemsida hämtas på nytt och visas
// i webbläsaren, men sparas aldrig i databasen. Det som sparas är plats-ID, vår egen kontroll och dina anteckningar.
// idsearch = Text Search som bara ger plats-ID (fältet places.id). Google listar den som gratis utan gräns; taket här är
// bara ett skyddsnät om något är fel konfigurerat.
// demo: öppettider och betyg på salongernas demosidor (2026-12-17). Samma Google-typ som details (Enterprise, 1 000 gratis
// per månad), så details + demo håller sig under 900 tillsammans.
const G_LIMITS = { search: { day: 32, month: 900 }, details: { day: 32, month: 780 }, demo: { day: 8, month: 120 }, idsearch: { day: 200, month: 5000 } };
const G_LABEL = { search: 'sökningar', details: 'salongsuppslag', demo: 'demosidor', idsearch: 'ID-sökningar' };
const ID_ONLY_MASK = 'places.id';
function pacificDay(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
async function gkey(s) { return 'g:' + (await sha256('ew-g|' + s)).slice(0, 24); }

async function googleUsage(env) {
  const day = pacificDay(), month = day.slice(0, 7);
  const rows = (await env.DB.prepare('SELECT period, sku, n FROM google_usage WHERE period IN (?, ?)').bind(day, month).all()).results;
  const out = { limits: G_LIMITS, day, month };
  for (const sku of Object.keys(G_LIMITS)) {
    out[sku] = { day: rows.find(r => r.sku === sku && r.period === day)?.n || 0, month: rows.find(r => r.sku === sku && r.period === month)?.n || 0 };
  }
  return out;
}

// Räknar upp före varje anrop. Säger nej (utan att anropa Google) när dags- eller månadsgränsen är nådd.
async function takeGoogle(env, sku) {
  const day = pacificDay(), month = day.slice(0, 7), lim = G_LIMITS[sku];
  const bump = (period, cap) => env.DB.prepare(`INSERT INTO google_usage (period, sku, n) VALUES (?, ?, 1)
    ON CONFLICT(period, sku) DO UPDATE SET n = n + 1 WHERE n < ? RETURNING n`).bind(period, sku, cap).first();
  if (!await bump(month, lim.month)) {
    throw new HttpError(429, `Månadens gratisgräns för Google-${G_LABEL[sku]} är nådd (${lim.month}). Den nollställs den 1:a nästa månad.`);
  }
  if (!await bump(day, lim.day)) {
    await env.DB.prepare('UPDATE google_usage SET n = MAX(0, n - 1) WHERE period = ? AND sku = ?').bind(month, sku).run();
    throw new HttpError(429, `Dagens gräns för Google-${G_LABEL[sku]} är nådd (${lim.day}). Den nollställs i morgon kl. 09.`);
  }
}
async function giveBack(env, sku) {
  const day = pacificDay();
  await env.DB.prepare('UPDATE google_usage SET n = MAX(0, n - 1) WHERE sku = ? AND period IN (?, ?)').bind(sku, day, day.slice(0, 7)).run();
}

async function google(env, sku, path, { body, mask }) {
  if (!env.GOOGLE_MAPS_KEY) throw new HttpError(503, 'Google är inte kopplat än. Lägg in GOOGLE_MAPS_KEY i Cloudflare (se README.md, avsnittet "Google").');
  if (netLeft(env) < 1) throw new NetBudgetError();   // before the quota is taken (EW-D1-BUDGET)
  await takeGoogle(env, sku);
  let res;
  try {
    res = await netOf(env)((env.GOOGLE_API_BASE || 'https://places.googleapis.com') + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GOOGLE_MAPS_KEY, 'x-goog-fieldmask': mask },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    if (isNetLimit(e)) { await giveBack(env, sku); throw e; }   // refused before it left: Google never saw it
    throw new HttpError(502, 'Kunde inte nå Google. Försök igen.');
  }
  const d = await res.json().catch(() => ({}));
  if (res.ok) return d;
  await giveBack(env, sku); // misslyckade anrop debiteras inte av Google
  const st = d.error?.status || '';
  if (res.status === 429 || st === 'RESOURCE_EXHAUSTED') throw new HttpError(429, 'Google säger att dagens gräns i Google Cloud är nådd. Den nollställs i morgon kl. 09.');
  if (res.status === 404 || st === 'NOT_FOUND') throw new HttpError(404, 'Google hittar inte salongen längre. Den kan ha stängt eller flyttat.');
  if (res.status === 403 || st === 'PERMISSION_DENIED') throw new HttpError(502, 'Google nekade nyckeln. Kontrollera att "Places API (New)" är aktiverat och att nyckeln får använda det.');
  if (res.status === 400) throw new HttpError(502, 'Google förstod inte frågan: ' + String(d.error?.message || '').slice(0, 160));
  throw new HttpError(502, 'Google svarade med fel ' + res.status + '. Försök igen om en stund.');
}

function cleanPlace(x) {
  if (!x || !L.PLACE_ID.test(String(x.id || ''))) return null;
  const str = (v, n) => (v == null ? null : String(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) || null);
  const name = str(x.name, 120);
  if (!name) return null;
  return {
    id: String(x.id), name, norm: L.normName(name), phone: L.normPhone(x.phone), website: L.fixUrl(x.website),
    city: str(x.city, 60), primary: str(x.primary, 40), kind: x.kind === 'barber' ? 'barber' : 'salon',
  };
}

async function googleImport(env, body) {
  const area = String(body.area || '').trim().slice(0, 60) || 'Google';
  const list = (Array.isArray(body.places) ? body.places : []).slice(0, 40).map(cleanPlace).filter(Boolean);
  const out = { received: list.length, added: 0, existing: 0, replaced: 0, skipped: 0, chains: 0 };
  if (!list.length) return out;
  const marks = a => a.map(() => '?').join(',');
  const ids = list.map(p => p.id);
  const have = new Set((await env.DB.prepare(`SELECT source_id FROM leads WHERE source = 'google' AND source_id IN (${marks(ids)})`).bind(...ids).all()).results.map(r => r.source_id));
  const fresh = list.filter(p => !have.has(p.id));
  out.existing = list.length - fresh.length;
  const phones = [...new Set(fresh.map(p => p.phone).filter(Boolean))], norms = [...new Set(fresh.map(p => p.norm))];
  const conds = [phones.length ? `phone IN (${marks(phones)})` : null, norms.length ? `norm_name IN (${marks(norms)})` : null].filter(Boolean);
  // Samma salong kan redan finnas från OpenStreetMap eller som manuellt tillagd.
  const dups = fresh.length && conds.length ? (await env.DB.prepare(`SELECT id, phone, norm_name, city, area, attempts, reviewed, notes, wrong_reason,
      ordered, interested, email_ok, follow_up, do_not_call, outcome FROM leads WHERE source != 'google' AND (${conds.join(' OR ')})`).bind(...phones, ...norms).all()).results : [];
  const block = await getBlocklist(env), supp = await getSuppress(env), held = SUP.suppressMatcher(supp);   // one lookup for all places (EW-SEC-d-c)
  const stmts = [], gone = new Set();
  for (const p of fresh) {
    // Den varaktiga spärren (EW-SUPPRESS-b): Google ger ingen e-post eller org.nr, så hemsidans domän jämförs.
    if (supp.length && held({ website: p.website })) { out.suppressed = (out.suppressed || 0) + 1; continue; }
    const dup = L.findDuplicate({ phone: p.phone, names: [p.norm], city: p.city }, dups.filter(d => !gone.has(d.id)), area);
    if (dup) {
      // An outcome counts too (EW-OSM-REFILL): a "nej tack" set without a logged call has no notes left after 6 months, and
      // replacing that block row with a Google row (hashed name, no phone) let the salon back in from SCB.
      const untouched = !dup.attempts && !dup.reviewed && !dup.notes && !dup.wrong_reason && !dup.ordered && !dup.interested && !dup.email_ok && !dup.follow_up && !dup.do_not_call && !dup.outcome;
      if (!untouched) { out.skipped++; continue; } // du har redan jobbat med den: behåll den gamla posten
      gone.add(dup.id);
      stmts.push(env.DB.prepare('DELETE FROM calls WHERE lead_id = ?').bind(dup.id), env.DB.prepare('DELETE FROM leads WHERE id = ?').bind(dup.id));
      out.replaced++;
    }
    const j = L.judgeLead({ name: p.name, website: p.website }, block);
    const unsure = j.unsure || L.googleTypeNote(p);
    if (j.chain) out.chains++;
    const { score, why } = L.scoreLead({ ...j, unsure, phone: p.phone, web_status: 'unchecked' });
    stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO leads (source, source_id, name, norm_name, has_phone, area, kind, chain, chain_reason, unsure, score, why)
      VALUES ('google', ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(p.id, await gkey(p.norm), p.phone ? 1 : 0, area, p.kind, j.chain, j.chain_reason, unsure, score, why));
    out.added++;
  }
  if (stmts.length) await env.DB.batch(stmts);
  await flagSharedNames(env);
  return out;
}

// Hemsidekontroll för Google-poster. Webbläsaren skickar med namn, nummer och hemsida (de finns inte i databasen).
async function googleVerify(env, body) {
  const items = (Array.isArray(body.items) ? body.items : []).filter(i => i && L.PLACE_ID.test(String(i.id || ''))).slice(0, 3);
  if (!items.length) return { leads: [] };
  const rows = (await env.DB.prepare(`SELECT * FROM leads WHERE source = 'google' AND source_id IN (${items.map(() => '?').join(',')})`).bind(...items.map(i => String(i.id))).all()).results;
  const block = await getBlocklist(env);
  const blockHosts = new Set(block.filter(b => b.kind === 'domain').map(b => b.pattern));
  // One company at a time (EW-D1-BUDGET; was Promise.all): each check already uses up to 5 of the 6 connections Workers
  // lets an invocation hold, and three checks at once could share out the 40 external fetches so that none finished.
  // One at a time, the first always finishes; the rest come back as unfinished and the admin sends them again.
  const unfinished = [];
  for (const row of rows) await (async () => {
    if (unfinished.length || netLeft(env) < 1) { unfinished.push(row.source_id); return; }
    const it = items.find(i => i.id === row.source_id);
    const live = {
      ...row, name: String(it.name || '').slice(0, 120), phone: row.phone || L.normPhone(it.phone),
      website: row.website || L.fixUrl(it.website), city: row.city || String(it.city || '').slice(0, 60) || row.area,
    };
    let r;
    const before = netLeft(env);
    try { r = await L.checkLead(live, netOf(env)); } catch (e) {
      if (!isNetLimit(e)) r = { web_status: 'unchecked', info: { error: String(e).slice(0, 80) } };
      // Out of external fetches (EW-D1-BUDGET): left unchecked, no verdict; the admin sends it again.
      else if (before < NET_BUDGET) { unfinished.push(row.source_id); return; }
      else {
        // It ran out with the whole budget to itself (redirect hops count too), so it may never fit one click and would
        // come back unfinished on every click (EW-D1-BUDGET review L4, the R1 pattern of verifyLeads): the first time it
        // waits, the second time it is set aside as 'unchecked' with web_checked_at set (never mailed, never "no website").
        let info = {}; try { info = JSON.parse(row.web_info || '{}') || {}; } catch { /* tom */ }
        const stops = (Number(info.netStops) || 0) + 1;
        if (stops < 2) {
          await env.DB.prepare('UPDATE leads SET web_info = ? WHERE id = ?').bind(JSON.stringify({ ...info, netStops: stops }), row.id).run();
          unfinished.push(row.source_id); return;
        }
        r = { web_status: 'unchecked', info: { error: 'kontrollen ryms inte i en körning (för många anrop utåt)' } };
      }
    }
    const googleHost = L.hostOf(live.website || '');
    const own = u => (u && L.hostOf(u) !== googleHost ? u : null); // Googles egen länk sparas inte, det vi själva hittat sparas
    const host = r.web_host || null, hostKey = host && !L.isSharedHost(host) ? await gkey(host) : null; // delade värdar (wix m.fl.) räknas inte
    let chain = row.chain, chainReason = row.chain_reason;
    if (host && blockHosts.has(host)) { chain = 1; chainReason = 'Hemsidan tillhör en kedja (' + host + ')'; }
    if (!chain && host && !L.isSharedHost(host)) {
      const other = await env.DB.prepare(`SELECT COALESCE(city, area) AS place FROM leads WHERE web_host IN (?, ?) AND id != ? AND COALESCE(city, area, '') != ? LIMIT 1`)
        .bind(host, hostKey, row.id, row.area || '').first();
      if (other) {
        chain = 1; chainReason = 'Samma hemsida som en salong i ' + (other.place || 'annan ort');
        await env.DB.prepare('UPDATE leads SET chain = 1, chain_reason = ?, score = 0 WHERE web_host IN (?, ?) AND chain = 0 AND reviewed = 0 AND attempts = 0')
          .bind('Samma hemsida som en salong i ' + (row.area || 'annan ort'), host, hostKey).run();
      }
    }
    const hasBd = row.has_bokadirekt != null ? row.has_bokadirekt : (r.bokadirekt_url || r.web_status === 'bokadirekt' ? 1 : null);
    const info = JSON.stringify(r.info || {});
    const { score, why } = L.scoreLead({ ...row, ...r, phone: live.phone, web_info: info, has_bokadirekt: hasBd, chain, chain_reason: chainReason });
    await env.DB.prepare(`UPDATE leads SET web_status = ?, web_url = ?, web_host = ?, web_info = ?, web_checked_at = datetime('now'), has_phone = ?,
        has_bokadirekt = ?, bokadirekt_url = COALESCE(bokadirekt_url, ?), chain = ?, chain_reason = ?, score = ?, why = ?, updated_at = datetime('now') WHERE id = ?`)
      .bind(r.web_status, own(r.web_url), hostKey, info, live.phone ? 1 : 0, hasBd, own(r.bokadirekt_url), chain, chainReason, score, why, row.id).run();
  })();
  const ids = rows.map(r => r.id);
  return { leads: ids.length ? (await env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results : [],
    ...(unfinished.length ? { unfinished } : {}) };
}

// Steg 5 i SCB-flödet: Google bara för SCB-salonger där den gratis kontrollen inte hittade någon hemsida.
// 1) Text Search med enbart plats-ID (namn, gata, ort) 2) Place Details med enbart websiteUri, bara om ett ID hittades.
// Bara plats-ID sparas från Google. Googles hemsidelänk sparas inte; webbadresser vår egen kontroll hittar sparas som vanligt.
async function googleFindSite(env, body) {
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 3);
  const out = { checked: 0, noPlace: 0, noSite: 0, found: 0, leads: [], stopped: null };
  if (!ids.length) return out;
  const rows = (await env.DB.prepare(`SELECT * FROM leads WHERE id IN (${ids.map(() => '?').join(',')}) AND source = 'scb' AND chain = 0
    AND web_status IN ('none', 'possible') AND google_checked_at IS NULL AND NOT ${L.blockRow()}`).bind(...ids).all()).results;   // block rows: EW-OSM-REFILL
  const block = await getBlocklist(env);
  const blockHosts = new Set(block.filter(b => b.kind === 'domain').map(b => b.pattern));
  for (const row of rows) {
    // The Google calls and the worst-case website check must all fit before any Google quota is taken (EW-D1-BUDGET review
    // L2: it started with 6 fetches left, a social listing then ran the full guess search out of fetches, and the details
    // call was charged again on the next try). Otherwise this company waits for the next click or night, nothing spent.
    // Capped at the whole budget so a company is never starved; a fresh invocation always starts it.
    const need = Math.min(NET_BUDGET, (row.place_id ? 0 : 1) + 1 + L.checkMaxFetches(row));
    if (netLeft(env) < need) { out.unfinished = rows.slice(rows.indexOf(row)).map(r => r.id); break; }
    const before = netLeft(env);
    try {
      let pid = row.place_id;
      if (!pid) {
        const q = { textQuery: [row.name, row.street, row.city || row.area].filter(Boolean).join(', '), languageCode: 'sv', regionCode: 'SE', pageSize: 1 };
        const d = await google(env, 'idsearch', '/v1/places:searchText', { body: q, mask: ID_ONLY_MASK });
        const id = String(d.places?.[0]?.id || '');
        pid = L.PLACE_ID.test(id) ? id : null;
        if (!pid) {
          await env.DB.prepare("UPDATE leads SET google_checked_at = datetime('now') WHERE id = ?").bind(row.id).run();
          out.noPlace++; out.checked++; continue;
        }
        await env.DB.prepare('UPDATE leads SET place_id = ? WHERE id = ?').bind(pid, row.id).run();
      }
      const d = await google(env, 'details', '/v1/places/' + encodeURIComponent(pid) + '?languageCode=sv&regionCode=SE', { mask: 'websiteUri' });
      const website = L.fixUrl(d.websiteUri);
      if (!website) {
        await env.DB.prepare("UPDATE leads SET place_id = ?, google_checked_at = datetime('now') WHERE id = ?").bind(pid, row.id).run();
        out.noSite++; out.checked++; continue;
      }
      let r;
      try { r = await L.checkLead({ ...row, website }, netOf(env)); } catch (e) {
        if (!isNetLimit(e)) r = { web_status: 'unchecked', info: { error: String(e).slice(0, 80) } };
        else if (before < NET_BUDGET) throw e;   // others used part of the budget: it goes first next time
        else {
          // It ran out with the whole budget to itself (redirect hops count too), so it may never fit one invocation and
          // would stay unfinished, its details call charged again on every tick or click (EW-D1-BUDGET review c, the
          // R1/L4 pattern): the first time it waits, the second time it is set aside as 'unchecked' with web_checked_at
          // and google_checked_at set. Never 'none': Google lists a website, so it must never become mailable.
          let info = {}; try { info = JSON.parse(row.web_info || '{}') || {}; } catch { /* tom */ }
          const stops = (Number(info.netStops) || 0) + 1;
          if (stops < 2) {
            await env.DB.prepare('UPDATE leads SET web_info = ? WHERE id = ?').bind(JSON.stringify({ ...info, netStops: stops }), row.id).run();
            throw e;
          }
          r = { web_status: 'unchecked', info: { error: 'kontrollen ryms inte i en körning (för många anrop utåt)' } };
        }
      }
      const googleHost = L.hostOf(website);
      const own = u => (u && L.hostOf(u) !== googleHost ? u : null); // Googles egen länk sparas inte
      // Värden från Google sparas som hash (samma som Google-poster), så kedjekollen fungerar utan att adressen sparas.
      const host = r.web_host || null;
      const hostKey = host && !L.isSharedHost(host) ? (host === googleHost ? await gkey(host) : host) : null;
      let chain = row.chain, chainReason = row.chain_reason;
      if (host && blockHosts.has(host)) { chain = 1; chainReason = 'Hemsidan tillhör en kedja (' + (host === googleHost ? 'spärrad domän' : host) + ')'; }
      if (!chain && hostKey) {
        const other = await env.DB.prepare(`SELECT COALESCE(city, area) AS place FROM leads WHERE web_host IN (?, ?) AND id != ? AND COALESCE(city, area, '') != ? LIMIT 1`)
          .bind(host, await gkey(host), row.id, row.city || row.area || '').first();
        if (other) { chain = 1; chainReason = 'Samma hemsida som en salong i ' + (other.place || 'annan ort'); }
      }
      const hasBd = row.has_bokadirekt != null ? row.has_bokadirekt : (r.bokadirekt_url || r.web_status === 'bokadirekt' ? 1 : null);
      const info = JSON.stringify({ ...(r.info || {}), viaGoogle: true });
      const { score, why } = L.scoreLead({ ...row, ...r, web_info: info, has_bokadirekt: hasBd, chain, chain_reason: chainReason });
      await env.DB.prepare(`UPDATE leads SET place_id = ?, google_checked_at = datetime('now'), web_status = ?, web_url = ?, web_host = ?, web_info = ?,
          web_checked_at = datetime('now'), has_bokadirekt = ?, bokadirekt_url = COALESCE(bokadirekt_url, ?), chain = ?, chain_reason = ?, score = ?, why = ?,
          updated_at = datetime('now') WHERE id = ?`)
        .bind(pid, r.web_status, own(r.web_url), hostKey, info, hasBd, own(r.bokadirekt_url), chain, chainReason, score, why, row.id).run();
      out.found++; out.checked++;
    } catch (e) {
      if (e instanceof HttpError && e.status === 429) { out.stopped = e.message; break; } // gränsen nådd: resten väntar till i morgon
      // Out of external fetches: this company keeps google_checked_at empty (its place ID may be saved) and is checked next time.
      if (isNetLimit(e)) { out.unfinished = rows.slice(rows.indexOf(row)).map(r => r.id); break; }
      throw e;
    }
  }
  const done = rows.map(r => r.id);
  out.leads = done.length ? (await env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads WHERE id IN (${done.map(() => '?').join(',')})`).bind(...done).all()).results : [];
  return out;
}

function cleanTiles(list, max) {
  const out = [];
  for (const t of Array.isArray(list) ? list.slice(0, max) : []) {
    const r = { s: +t.s, w: +t.w, n: +t.n, e: +t.e, t: t.t === 'barber_shop' ? 'barber_shop' : 'hair_salon', pages: Math.min(3, Math.max(1, +t.pages || 1)) };
    if ([r.s, r.w, r.n, r.e].every(Number.isFinite) && r.s < r.n && r.w < r.e) out.push(r);
  }
  return out;
}

async function googleApi(req, env, path, body) {
  if (path === 'status' && req.method === 'GET') return json({ configured: !!env.GOOGLE_MAPS_KEY, usage: await googleUsage(env) });
  if (path === 'areas' && req.method === 'GET') {
    const rows = (await env.DB.prepare('SELECT area, barbers, tiles, pending, requests, found, searched_at FROM google_areas ORDER BY area').all()).results;
    return json({ areas: rows.map(r => ({ ...r, tiles: JSON.parse(r.tiles || '[]'), pending: JSON.parse(r.pending || '[]') })) });
  }
  if (req.method !== 'POST') return json({ error: 'Finns inte.' }, 404);
  if (path === 'search') {
    const r = body.rect || {}, s = +r.s, w = +r.w, n = +r.n, e = +r.e;
    if (![s, w, n, e].every(Number.isFinite) || s >= n || w >= e || s < 54 || n > 70 || w < 9 || e > 26) return json({ error: 'Ogiltigt sökområde.' }, 400);
    const type = body.type === 'barber_shop' ? 'barber_shop' : 'hair_salon';
    const q = {
      textQuery: type === 'barber_shop' ? 'barberare' : 'frisör', includedType: type, strictTypeFiltering: true,
      languageCode: 'sv', regionCode: 'SE', pageSize: 20,
      locationRestriction: { rectangle: { low: { latitude: s, longitude: w }, high: { latitude: n, longitude: e } } },
    };
    if (typeof body.pageToken === 'string' && body.pageToken.length < 4000) q.pageToken = body.pageToken;
    const d = await google(env, 'search', '/v1/places:searchText', { body: q, mask: [...L.GOOGLE_FIELDS.map(f => 'places.' + f), 'nextPageToken'].join(',') });
    const raw = Array.isArray(d.places) ? d.places : [];
    const places = raw.map(L.normPlace).filter(p => p && p.name && !['CLOSED_PERMANENTLY', 'CLOSED_TEMPORARILY'].includes(p.status));
    return json({ places, count: raw.length, nextPageToken: d.nextPageToken || null, usage: await googleUsage(env) });
  }
  if (path === 'details') {
    const id = String(body.id || '');
    if (!L.PLACE_ID.test(id)) return json({ error: 'Ogiltigt plats-ID.' }, 400);
    const d = await google(env, 'details', '/v1/places/' + encodeURIComponent(id) + '?languageCode=sv&regionCode=SE', { mask: L.GOOGLE_FIELDS.join(',') });
    return json({ place: L.normPlace({ ...d, id: d.id || id }), usage: await googleUsage(env) });
  }
  if (path === 'import') return json(await googleImport(env, body));
  if (path === 'verify') return json(await googleVerify(env, body));
  if (path === 'findsite') return json({ ...(await googleFindSite(env, body)), usage: await googleUsage(env) });
  if (path === 'area') {
    const area = String(body.area || '').trim().slice(0, 60);
    if (!area) return json({ error: 'Område saknas.' }, 400);
    const tiles = cleanTiles(body.tiles, 400), pending = cleanTiles(body.pending, 400);
    await env.DB.prepare(`INSERT INTO google_areas (area, barbers, tiles, pending, requests, found, searched_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(area) DO UPDATE SET barbers = excluded.barbers, tiles = excluded.tiles, pending = excluded.pending, requests = excluded.requests,
        found = excluded.found, searched_at = excluded.searched_at`)
      .bind(area, body.barbers ? 1 : 0, JSON.stringify(tiles), JSON.stringify(pending), Math.max(0, +body.requests || 0), Math.max(0, +body.found || 0)).run();
    return json({ ok: true });
  }
  return json({ error: 'Finns inte.' }, 404);
}

// ── Demosidor per salong ──
const DEMO_FRESH = `created >= datetime('now', '-${DEMO_DAYS} days')`;
// "Nej tack" (do_not_call, any value but 0: EW-FAILCLOSED 2026-12-23, it was "= 1"): demosidan försvinner direkt och raderas samma natt.
// Också ett företag på den varaktiga spärren (EW-SUPPRESS-b), om dess rad aldrig blev markerad (spärren klistrades in
// men "Markera matchande" avbröts): org.nr, eller e-postdomänen exakt. demoPage kollar dessutom underdomäner och hemsidan.
const DEMO_REFUSED = `lead_id IN (SELECT id FROM leads WHERE coalesce(do_not_call, 0) <> 0
  OR org_nr IN (SELECT key FROM suppress WHERE kind = 'org')
  OR lower(substr(email, instr(email, '@') + 1)) IN (SELECT key FROM suppress WHERE kind = 'domain'))`;
// mall1 for salons, mall3 (Hantverkarmallen) for kind 'trades' (demo.js templatePath).
async function demoTemplate(req, env, kind) {
  const r = await env.ASSETS.fetch(new Request(new URL(templatePath(kind), typeof req === 'string' ? req : req.url)));
  if (!r.ok) throw new HttpError(500, 'Grundmallen kunde inte läsas.');
  return r.text();
}
// Demosidor bär ett riktigt företags namn: de får inte ramas in av en annan webbplats (clickjacking). EW-SEC 2026-12-23
const DEMO_SAFETY = { 'x-frame-options': 'SAMEORIGIN', 'x-content-type-options': 'nosniff' };
// Samma svar för utgångna, raderade, avböjda och okända demosidor, så att det inte säger något om ett företag. 2026-12-21
function demoGone(req) {
  return new Response(req.method === 'HEAD' ? null : DEMO_GONE_HTML, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', ...DEMO_SAFETY } });
}
// Öppettider och betyg för en demosida, hämtade från Google när sidan visas och aldrig sparade (Googles villkor
// tillåter bara att plats-ID sparas). 204 = inget att visa (ingen plats, ingen nyckel, gränsen nådd, Google svarar inte).
async function demoFacts(req, env, slug) {
  const none = new Response(null, { status: 204, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' } });
  if (!env.DB || !env.GOOGLE_MAPS_KEY || !/^[a-z0-9-]{1,72}$/.test(slug) || req.method !== 'GET') return none;
  await ensureSchema(env);
  const row = await env.DB.prepare(`SELECT l.place_id, l.org_nr, l.email, l.website FROM demos d JOIN leads l ON l.id = d.lead_id WHERE d.slug = ? AND ${DEMO_FRESH.replace(/\bcreated\b/g, 'd.created')} AND NOT ${DEMO_REFUSED}`).bind(slug).first();
  if (!row || !L.PLACE_ID.test(String(row.place_id || ''))) return none;
  // Samma spärr som demoPage (EW-SEC-b): underdomän, hemsida eller org.nr i annan form än SQL-jämförelsen ser.
  if (SUP.suppressedBy(row, await getSuppress(env))) return none;
  let d;
  try {
    d = await google(env, 'demo', '/v1/places/' + encodeURIComponent(row.place_id) + '?languageCode=sv&regionCode=SE',
      { mask: 'regularOpeningHours.weekdayDescriptions,rating,userRatingCount' });
  } catch (e) { if (!(e instanceof HttpError)) console.error(e); return none; }
  const hours = hoursLines(d.regularOpeningHours?.weekdayDescriptions);
  if (!hours) return none;
  return json({ hours, rating: ratingLine(d.rating, d.userRatingCount) }, 200, { 'x-robots-tag': 'noindex, nofollow' });
}
async function demoPage(req, env, p) {
  if (/^\/demo\/[a-z0-9-]{1,72}\/fakta$/.test(p)) return demoFacts(req, env, p.slice('/demo/'.length, -'/fakta'.length));
  const slug = p.slice('/demo/'.length).replace(/\/$/, '');
  if (!env.DB || !/^[a-z0-9-]{1,72}$/.test(slug) || !['GET', 'HEAD'].includes(req.method)) return demoGone(req);
  await ensureSchema(env);
  // Address, phone and booking page come from the lead row (deleted with it), not copied into demos. 2026-12-17
  const row = await env.DB.prepare(`SELECT d.slug, d.name, d.city, l.street, l.postcode, l.phone, l.phone_display, l.website, l.kind, l.org_nr, l.email FROM demos d LEFT JOIN leads l ON l.id = d.lead_id WHERE d.slug = ? AND ${DEMO_FRESH.replace(/\bcreated\b/g, 'd.created')} AND NOT ${DEMO_REFUSED}`).bind(slug).first();
  if (!row || SUP.suppressedBy(row, await getSuppress(env))) return demoGone(req);
  const html = renderDemoFor(await demoTemplate(req, env, row.kind), row);
  return new Response(req.method === 'HEAD' ? null : html, { headers: {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow',
    'referrer-policy': 'same-origin', ...DEMO_SAFETY,
  } });
}
// Det demoPage visar för leadet (samma fält från leads), så att ett mallfel som beror på adress, telefon eller bokningssida
// syns redan här och företaget inte får något mejl, i stället för en länk som svarar 500 (EW-SEC-c).
const demoRowOf = (lead, city) => ({ name: lead.name, city, kind: lead.kind, street: lead.street, postcode: lead.postcode,
  phone: lead.phone, phone_display: lead.phone_display, website: lead.website });
// Skapar (eller hämtar) demosidan för en salong. Samma salong får alltid samma adress; 30 dagar räknas från första gången.
async function createDemo(req, env, id) {
  const lead = await env.DB.prepare('SELECT id, name, city, area, kind, do_not_call, org_nr, email, website, street, postcode, phone, phone_display FROM leads WHERE id = ?').bind(id).first();
  if (!lead) throw new HttpError(404, 'Salongen finns inte.');
  if (lead.do_not_call) throw new HttpError(409, 'Salongen har sagt nej tack.');
  return ensureDemo(env, lead, new URL(req.url).origin, kind => demoTemplate(req, env, kind));
}
// Gemensam för adminens knapp och nattens skarpa utskick. template() läses bara när en ny demo behövs.
async function ensureDemo(env, lead, site, template) {
  const id = lead.id;
  // Aldrig en demosida för ett företag på den varaktiga spärren (EW-SUPPRESS), vem som än ber om den.
  if (SUP.suppressedBy(lead, await getSuppress(env))) throw new HttpError(409, 'Företaget har sagt nej tack.');
  const own = await env.DB.prepare(`SELECT slug, created FROM demos WHERE lead_id = ? AND ${DEMO_FRESH} ORDER BY created DESC LIMIT 1`).bind(id).first();
  if (own) return { url: `${site}/demo/${own.slug}`, slug: own.slug, created: own.created };
  let slug = demoSlug(lead.name);
  if (!slug) throw new HttpError(400, 'Namnet räcker inte till en adress.');
  renderDemoFor(await template(lead.kind), demoRowOf(lead, lead.city || lead.area));   // fel i mallen syns här, inte hos salongen
  const taken = await env.DB.prepare('SELECT lead_id FROM demos WHERE slug = ?').bind(slug).first();
  if (taken && taken.lead_id !== id) slug = `${slug}-${id}`;
  await env.DB.prepare('INSERT OR REPLACE INTO demos (slug, lead_id, name, city) VALUES (?, ?, ?, ?)').bind(slug, id, lead.name, lead.city || lead.area || '').run();
  const row = await env.DB.prepare('SELECT created FROM demos WHERE slug = ?').bind(slug).first();
  return { url: `${site}/demo/${slug}`, slug, created: row.created };
}

// Nattens utskick i Trial (OUTREACH_MODE = 'trial'): samma urval och text som adminens 'Nya att mejla', loggas i
// mail_log som 'trial'. Inget skickas, ingen salong markeras som mejlad och ingen demosida skapas (då skulle
// 30-dagarsklockan börja innan mejlet går); länken i loggen är den adress demon skulle få. Förra nattens trial-rader
// ersätts, så loggen visar alltid "vad som skulle gå ut i natt".
async function outreachTrial(env, site = env.SITE_URL || 'https://enkelwebben.se') {
  if (env.OUTREACH_MODE !== 'trial') return { mode: env.OUTREACH_MODE || 'off', picks: 0 };
  const cap = Math.max(0, Math.min(50, Number(env.OUTREACH_CAP) || O.DAILY_CAP));
  const day = stockholmDay();
  const block = await gateList(env);
  const stmts = [env.DB.prepare("DELETE FROM mail_log WHERE mode = 'trial'")];
  // Påminnelser först (en gång, 7-21 dagar efter första mejlet, bara utan svar); de räknas in i dagens tak.
  const due = env.OUTREACH_FOLLOW_UPS !== 'on' ? [] : (await env.DB.prepare(O.FOLLOWUP_SQL).bind(day, day, cap).all()).results.filter(l => !O.blocked(l, block));
  for (const l of due) {
    const m = O.followUpText(l, `${site}/demo/${l.slug}`);
    stmts.push(env.DB.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, subject, body, demo_slug, day) VALUES (?, 'followup', 'trial', ?, ?, ?, ?, ?)")
      .bind(l.id, m.to, m.subject, m.body, l.slug, day));
  }
  const rows = (await env.DB.prepare(O.FIRST_MAIL_SQL).bind(cap * 4).all()).results;
  const { picks, skipped } = O.pickFirstMails(rows, block, cap - due.length);
  for (const l of picks) {
    const slug = demoSlug(l.name);
    const demoUrl = slug ? `${site}/demo/${slug}` : null;
    const m = O.firstMailText(l, demoUrl, site);
    stmts.push(env.DB.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, subject, body, demo_slug, day) VALUES (?, 'first', 'trial', ?, ?, ?, ?, ?)")
      .bind(l.id, m.to, m.subject, m.body, slug || null, day));
  }
  await env.DB.batch(stmts);
  return { mode: 'trial', picks: picks.length, followups: due.length, skipped: skipped.length, day };
}

// Nattens skarpa utskick (OUTREACH_MODE = 'live', plan C3 steg 3). Körs bara med ett mejlkonto (steg 5: MAIL_API_KEY,
// MAIL_FROM, MAIL_REPLY_TO); utan det skickas inget. Samma urval, spärrlista och text som Trial. För varje mejl:
// rad 'pending' i mail_log -> API-anropet -> 'sent' (och salongen markeras mejlad) eller 'failed' (salongen tas inte
// igen automatiskt; en 'pending' som blev kvar betyder okänt läge och tas inte heller igen). Taket gäller per dygn,
// även om jobbet körs två gånger. Två misslyckanden i rad stoppar natten (kontot eller tjänsten är troligen nere).
async function outreachLive(env, site = env.SITE_URL || 'https://enkelwebben.se') {
  if (env.OUTREACH_MODE !== 'live') return { mode: env.OUTREACH_MODE || 'off', sent: 0 };
  const send = O.mailSender(env);
  if (!send) { console.error('outreach live: inget mejlkonto inställt, inget skickat'); return { mode: 'live', sent: 0, error: 'no sender' }; }
  // Samma paus och nödstopp som 5-minutersjobbet (EW-FAILCLOSED, 2026-12-23: det gamla nattjobbet läste dem aldrig).
  const state = await outreachSettingsState(env), stHold = holdOf(state);
  if (stHold) return { mode: 'live', sent: 0, stopped: stHold };
  const cap = Math.max(0, Math.min(50, Number(env.OUTREACH_CAP) || O.DAILY_CAP));
  const day = stockholmDay();
  const today = Number(await env.DB.prepare("SELECT count(*) n FROM mail_log WHERE mode IN ('pending', 'sent', 'failed') AND day = ?").bind(day).first('n')) || 0;
  let left = cap - today, sent = 0, failed = 0, inRow = 0, held = null, netOut = false;
  if (left <= 0) return { mode: 'live', sent, failed, day };
  const block = await gateList(env), contacted = await contactedSet(env), mailHosts = new Map(), fetchFn = netOf(env);
  // Before every mail, the same checks as the 5-minute queue (sendQueued): sequence.js decide (AB/HB/KB, a general company
  // address, not mailed under another lead, wrong trade, events such as a "nej tack", the settings' follow-up rule and the
  // mail's own text), the mail-server check and the fresh SCB check (reklamspärr). EW-SEND-REVIEW-2, 2026-12-24: this engine
  // picked with FIRST_MAIL_SQL and the block list only, so it would have mailed a sole trader, a person's address and a
  // company with SCB's reklamspärr, and sent reminders while the settings say one mail per company. The company's sent mails
  // are its outreach_queue rows and, for this engine, its mail_log rows. Returns the full lead row, or null (held, logged).
  const cleared = async (id, step, demoUrl) => {
    const [[lead], events, queued, logged] = (await env.DB.batch([env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(id), leadEventsStmt(env, id),
      leadHistoryStmt(env, id), env.DB.prepare("SELECT kind, day FROM mail_log WHERE lead_id = ? AND mode = 'sent' AND kind IN ('first', 'followup') ORDER BY id").bind(id)])).map(batchRows);
    if (!lead) return null;
    const history = [...queued, ...logged.map(r => ({ step: r.kind === 'first' ? 0 : 1, day: r.day }))];
    const msg = step === 0 ? O.firstMailText(lead, demoUrl, site) : O.followUpText(lead, demoUrl);
    const d = Q.decide(lead, step, { blocklist: block, contacted, events, history, today: day, settings: state.st, msg, now: new Date() });
    if (!d.send) { await logEvent(env, id, 'skip', step, d.reason).run(); return null; }
    const mh = await mailHostCheck(env, lead, fetchFn, mailHosts);
    if (mh.hold) { await logEvent(env, id, 'skip', step, mh.hold).run(); return null; }
    const scb = await Q.scbFreshCheck(env, lead.org_nr, fetchFn);
    if (scb.ok === false) {
      await env.DB.batch([logEvent(env, id, 'restriction', step, scb.reason),
        env.DB.prepare("UPDATE leads SET do_not_call = 1, updated_at = datetime('now') WHERE id = ? AND coalesce(ordered, 0) = 0").bind(id)]);
      return null;
    }
    if (scb.ok !== true) { await logEvent(env, id, 'skip', step, scb.reason).run(); return null; }
    return lead;
  };
  // A company's checks and mail need up to ROW_NET external fetches; without that room the night stops here (EW-D1-BUDGET).
  // A refused DNS or SCB fetch decides nothing: the company is picked again next night.
  const check = async (id, step, demoUrl) => {
    if (netLeft(env) < ROW_NET) { netOut = true; return null; }
    try { return await cleared(id, step, demoUrl); } catch (e) { if (!isNetLimit(e)) throw e; netOut = true; return null; }
  };
  const one = async (lead, kind, slug, m, inReplyTo) => {
    const messageId = O.messageId(lead.id, kind, day);
    if ((held = await sendHold(env))) return;   // Nödstopp or Pausa since the run started: nothing more tonight (EW-FAILCLOSED-c)
    // No external fetch left for the mail (EW-D1-BUDGET): nothing is written, the company is picked again next night.
    if (netLeft(env) < 1) { netOut = true; return; }
    const row = await env.DB.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, subject, body, demo_slug, day, msg_id) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?) RETURNING id")
      .bind(lead.id, kind, m.to, m.subject, m.body, slug, day, messageId).first();
    if (kind === 'first') addContacted(contacted, lead);   // a second company with the same mailbox is held tonight too
    left--;
    try {
      await send({ ...m, messageId, inReplyTo });
    } catch (e) {
      // Refused before it left (out of fetches): not sent and not failed. The pending row goes, so the company is picked again.
      if (isNetLimit(e)) { await env.DB.prepare("DELETE FROM mail_log WHERE id = ? AND mode = 'pending'").bind(row.id).run(); left++; netOut = true; return; }
      await env.DB.prepare("UPDATE mail_log SET mode = 'failed', error = ? WHERE id = ?").bind(String(e && e.message || e).slice(0, 300), row.id).run();
      failed++; inRow++;
      return;
    }
    const done = [env.DB.prepare("UPDATE mail_log SET mode = 'sent' WHERE id = ?").bind(row.id)];
    if (kind === 'first') done.push(env.DB.prepare("UPDATE leads SET emailed = ?, updated_at = datetime('now') WHERE id = ?").bind(day, lead.id));
    await env.DB.batch(done);
    sent++; inRow = 0;
  };
  // Påminnelser först, i samma tråd som första mejlet.
  const due = env.OUTREACH_FOLLOW_UPS !== 'on' ? [] : (await env.DB.prepare(O.FOLLOWUP_SQL).bind(day, day, cap).all()).results.filter(l => !O.blocked(l, block));
  for (const l of due) {
    if (held || netOut || left <= 0 || inRow >= 2) break;
    const url = `${site}/demo/${l.slug}`, lead = await check(l.id, 1, url);
    if (!lead) continue;
    const first = await env.DB.prepare("SELECT msg_id FROM mail_log WHERE lead_id = ? AND kind = 'first' AND mode = 'sent' ORDER BY id DESC LIMIT 1").bind(l.id).first('msg_id');
    await one(lead, 'followup', l.slug, O.followUpText(lead, url), first || undefined);
  }
  if (!held && !netOut && left > 0 && inRow < 2) {
    const rows = (await env.DB.prepare(O.FIRST_MAIL_SQL).bind(cap * 4).all()).results;
    const { picks } = O.pickFirstMails(rows, block, rows.length);   // every unblocked row: a company the checks hold takes no place
    const templates = {};
    for (const l of picks) {
      if (held || netOut || left <= 0 || inRow >= 2) break;
      if ((held = await sendHold(env))) break;   // before a demo page is made for a company that won't be mailed tonight
      const lead = await check(l.id, 0, `${site}/demo/${demoSlug(l.name) || 'x'}`);   // before its demo page is made
      if (!lead) continue;
      let demo;
      try {
        demo = await ensureDemo(env, lead, site, async kind => (templates[templatePath(kind)] ??= await demoTemplate(site, env, kind)));
      } catch (e) { console.error('outreach live: demo', l.id, e && e.message); continue; }   // ingen demo = inget mejl
      await one(lead, 'first', demo.slug, O.firstMailText(lead, demo.url, site));
    }
  }
  if (inRow >= 2) console.error('outreach live: två misslyckade utskick i rad, stoppade natten');
  if (held) { console.error('outreach live: ' + held + ' under natten, resten skickas inte'); return { mode: 'live', sent, failed, day, stopped: held }; }
  if (netOut) { console.error('outreach live: ' + new NetBudgetError().message); return { mode: 'live', sent, failed, day, carried: 'nätbudget' }; }
  return { mode: 'live', sent, failed, day };
}

// ── Utskick enligt sändkalendern (S2, Olivers schemaläggning 2026-12-18) ──────────────────
// Var 5:e minut: (1) planerade rader från tidigare dagar blir 'missed' (missade dagar tas aldrig igen),
// (2) första körningen en dag planerar dagen: påminnelser som är dags först, sedan nya företag, varje rad kontrollerad
// (sequence.js decide), utspridda i dagens fönster (sendcal.js planDay), högst dagens gräns; resten väntar till nästa dag,
// (3) rader vars minut har passerat kontrolleras igen (svar, spärr, frånvaro, färsk SCB-kontroll) och skickas.
// Trial: allt utom själva sändningen (raden blir 'trial' och texten hamnar i mail_log som 'trial').
// No row = never changed: the defaults. A row that can't be read or isn't a settings object holds all sending, with the
// reason in the admin (EW-FAILCLOSED, 2026-12-23: it gave the defaults, so a saved nödstopp was lost). Återstart in the
// admin (Starta igen) writes a fresh row.
const SETTINGS_UNREADABLE = { paused: true, emergencyStop: true, pauseReason: 'Utskicksinställningarna gick inte att läsa: kontrollera dem under Utskick och tryck Starta igen' };
// The stored row: {} when there is none, null when it can't be parsed or isn't a settings object. A failed read throws.
// This reader alone decides what "readable" means; the save builds on it too (EW-FAILCLOSED-c review 3: SQLite's
// json_valid/json_type read a BLOB row and a row with a duplicate key differently than JSON.parse does).
const SETTINGS_SQL = 'SELECT json, typeof(json) AS t, hex(json) AS h FROM outreach_settings WHERE id = 1';
function parseSettingsRow(row) {
  if (!row) return {};
  if (typeof row.json !== 'string') return null;   // a BLOB or a number in the column: not a settings object
  let over = null;
  try { over = JSON.parse(row.json); } catch { over = null; }
  return over && typeof over === 'object' && !Array.isArray(over) ? over : null;
}
async function settingsRow(env) { return parseSettingsRow(await env.DB.prepare(SETTINGS_SQL).first()); }
// { st, unreadable, failed }: unreadable = the row (or the read) failed, so st is the defaults plus the hold, not what was
// stored; failed = the read itself threw (a D1 error), not a bad row.
function settingsState(over, failed = false) {
  return { st: SC.settingsWith(over || SETTINGS_UNREADABLE), unreadable: !over, failed };
}
async function outreachSettingsState(env) {
  try { return settingsState(await settingsRow(env)); }
  catch (e) { console.error('outreach settings: could not read', e); return settingsState(null, true); }
}
async function loadOutreachSettings(env) { return (await outreachSettingsState(env)).st; }
// Is sending held right now? Read right before each mail (EW-FAILCLOSED-c, 2026-12-24: a run read the settings once, so a
// Nödstopp or Pausa pressed while it was sending let the rest of its mails go). An unreadable row or a failed read is the
// hold too, named as such so the log doesn't say "nödstopp" when D1 failed. Returns the reason or null.
function holdOf({ st, unreadable, failed }) {
  if (failed) return 'inställningarna gick inte att läsa (D1-fel), hålls';
  if (unreadable) return 'inställningarna gick inte att läsa, hålls tills Starta igen';
  return st.emergencyStop ? 'nödstopp' : st.paused ? 'pausat' : null;
}
async function sendHold(env) { return holdOf(await outreachSettingsState(env)); }
const STEP_KIND = ['first', 'followup', 'followup2'];
// Every save starts from the stored row, and from the hold when that row is unreadable (EW-FAILCLOSED-b, 2026-12-24: it
// started from {}, so changing the price on a damaged row lifted the hold and lost the nödstopp without Starta igen).
// So a save never lifts the hold; only Starta igen does (its patch clears it). Settings changed before it are kept.
// Compare-and-swap (EW-FAILCLOSED-c, 2026-12-24): the save read the row and wrote {...row, ...patch} back blind, so a
// Nödstopp, a Pausa or the cron's automatic pause landing in between was written back to off. Now the write only lands if
// the row is still exactly what was read (same type and bytes); otherwise it reads again and rebuilds, a few times, and
// then gives up with nothing written (SETTINGS_BUSY). Same 2 D1 queries as before when nobody races it. Each key of the
// patch replaces the stored value whole, so a dayLimits day the patch removed stays removed.
// The Nödstopp alone never gives up (EW-FAILCLOSED-c review 4: a stop that lost three races answered 409 and sending went
// on). Setting emergencyStop only adds a hold, so after the tries it reads once more and writes that row plus the stop, in
// JS (not SQL json_set: that keeps a duplicate key, and JSON.parse reads the last one). Pausa and saves never write blind.
const SETTINGS_TRIES = 3;
const STOP_PATCH = Object.freeze({ emergencyStop: true });
async function saveOutreachSettings(env, patch) {
  let cur = null;
  for (let i = 0; i < SETTINGS_TRIES; i++) {
    const row = await env.DB.prepare(SETTINGS_SQL).first();
    cur = parseSettingsRow(row);
    if (!cur) console.error('outreach settings: unreadable row replaced, all sending stays held until Starta igen');
    const next = JSON.stringify({ ...(cur || SETTINGS_UNREADABLE), ...patch });
    const r = row
      ? await env.DB.prepare("UPDATE outreach_settings SET json = ?, updated = datetime('now') WHERE id = 1 AND typeof(json) = ? AND hex(json) = ?").bind(next, row.t, row.h).run()
      : await env.DB.prepare("INSERT INTO outreach_settings (id, json, updated) VALUES (1, ?, datetime('now')) ON CONFLICT (id) DO NOTHING").bind(next).run();
    if (Number(r && r.meta && r.meta.changes) > 0) return;
  }
  if (patch === STOP_PATCH) {
    console.error('outreach settings: Nödstopp lost ' + SETTINGS_TRIES + ' races, written over the row');
    try { cur = parseSettingsRow(await env.DB.prepare(SETTINGS_SQL).first()); } catch { cur = null; }   // the freshest row to build on
    await env.DB.prepare("INSERT INTO outreach_settings (id, json, updated) VALUES (1, ?, datetime('now')) ON CONFLICT (id) DO UPDATE SET json = excluded.json, updated = excluded.updated")
      .bind(JSON.stringify({ ...(cur || SETTINGS_UNREADABLE), ...STOP_PATCH })).run();
    return;
  }
  const e = new Error('outreach settings: changed by another request ' + SETTINGS_TRIES + ' times in a row, nothing saved');
  e.code = 'SETTINGS_BUSY';
  throw e;
}
async function eventCounts(env, sinceSql, bind = []) {
  const rows = (await env.DB.prepare(`SELECT kind, count(*) n FROM outreach_events WHERE at >= ${sinceSql} GROUP BY kind`).bind(...bind).all()).results;
  return Object.fromEntries(rows.map(r => [r.kind, r.n]));
}
// Säkerhet (S4): pausar själv vid studsar över 2 % (minst 20 skickade), vid klagomål och vid fel på mejlkontot.
// Räknas sedan senaste återstart (admin), annars 30 dagar bakåt.
async function safetyCheck(env, s) {
  if (s.paused || s.emergencyStop) return null;
  const since = await env.DB.prepare("SELECT v FROM meta WHERE k = 'outreach_resumed_at'").first('v');
  const why = S.pauseReason(await eventCounts(env, since ? '?' : "datetime('now', '-30 days')", since ? [since] : []));
  if (!why) return null;
  await saveOutreachSettings(env, { paused: true, pauseReason: why });
  await logEvent(env, null, 'auto_pause', null, why).run();
  console.error('outreach: pausat automatiskt: ' + why);
  return why;
}
// Veckosteg (S4): första sändagen varje vecka, bara på riktiga utskick från de senaste 7 dagarna.
async function weeklyVolumeStep(env, s, date) {
  const monday = SC.addDays(date, -((SC.weekday(date) + 6) % 7));
  const key = 'outreach_week_' + monday;
  if (await env.DB.prepare('SELECT v FROM meta WHERE k = ?').bind(key).first()) return s;
  const week = await eventCounts(env, "datetime('now', '-7 days')");
  const lastLaunch = s.launch.reduce((m, r) => (r[1] > m ? r[1] : m), '');
  const step = S.weeklyStep(week, s, date <= lastLaunch);
  const stmts = [env.DB.prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)').bind(key, step.why)];
  await env.DB.batch(stmts);
  if (!step.change) return s;
  await saveOutreachSettings(env, step.change);
  await logEvent(env, null, 'volume_step', null, step.why).run();
  return SC.settingsWith({ ...s, ...step.change });
}
const leadEventsStmt = (env, id) => env.DB.prepare('SELECT kind, detail, at FROM outreach_events WHERE lead_id = ? ORDER BY id').bind(id);
const leadHistoryStmt = (env, id) => env.DB.prepare("SELECT step, day FROM outreach_queue WHERE lead_id = ? AND status = 'sent' ORDER BY step").bind(id);
async function leadEvents(env, id) { return (await leadEventsStmt(env, id).all()).results; }
async function leadHistory(env, id) { return (await leadHistoryStmt(env, id).all()).results; }
// Rows of one statement in a D1 batch: D1 gives { results }, the local test stand-ins give the rows themselves.
const batchRows = r => (Array.isArray(r) ? r : (r && r.results) || []);
const OUTREACH_ORPHANS_SQL = [
  'DELETE FROM mail_log WHERE lead_id IS NOT NULL AND lead_id NOT IN (SELECT id FROM leads)',
  'DELETE FROM outreach_queue WHERE lead_id NOT IN (SELECT id FROM leads)',
  'UPDATE outreach_events SET lead_id = NULL, detail = NULL WHERE lead_id IS NOT NULL AND lead_id NOT IN (SELECT id FROM leads)',
];
async function contactedSet(env) {
  const rows = (await env.DB.prepare("SELECT l.org_nr, l.email FROM leads l WHERE l.id IN (SELECT lead_id FROM outreach_queue WHERE step = 0 AND status IN ('sent', 'pending', 'failed')) OR l.id IN (SELECT lead_id FROM mail_log WHERE kind = 'first' AND mode IN ('sent', 'pending', 'failed', 'hand'))").all()).results;
  const out = new Set();
  for (const r of rows) addContacted(out, r);
  return out;
}
// One company into an "already mailed" set, in the keys contactedSet uses (org.nr's last 10 digits, the address in lower case).
// The send paths add each company they plan, send or draft (EW-SEND-REVIEW-2, 2026-12-24: the set was read once per tick
// or plan, so two companies with one mailbox, due in the same tick, both got the first mail).
function addContacted(set, lead) {
  if (lead.org_nr) set.add(String(lead.org_nr).replace(/\D/g, '').slice(-10));
  if (lead.email) set.add(String(lead.email).trim().toLowerCase());
}
// Texten för ett steg. Påminnelse 2 har ingen godkänd text än (S6 + kortet ew-texts-in-your-name): då skickas inget.
function stepText(lead, step, demoUrl, site) {
  if (step === 0) return O.firstMailText(lead, demoUrl, site);
  if (step === 1) return demoUrl ? O.followUpText(lead, demoUrl) : null;
  return typeof O.followUp2Text === 'function' && demoUrl ? O.followUp2Text(lead, demoUrl) : null;
}
// Tar adressens domän emot mejl? (src/mailhost.js, Atlas EW-MXGATE 2026-12-23: 12 av 999 företag i poolerna hade ingen
// e-postserver = säker studs.) Svaret sparas på alla företag med samma domän (30 dagar, nekat 7). memo = svar i denna körning.
// { hold: skäl | null, looked: gjorde en DNS-fråga, failedOpen: DNS-tjänsten svarade inte (släpps igenom, loggas) }.
async function mailHostCheck(env, lead, fetchFn, memo, now = new Date()) {
  if (MH.fresh(lead, now)) return { hold: MH.holdReason(lead, now) };
  const dom = MH.domainOf(lead.email);
  let r = memo.get(dom), asked = 0;
  if (!r) {
    r = await MH.lookup(dom, { fetchFn: (...a) => { asked++; return fetchFn(...a); }, base: env.DNS_API_BASE || MH.DNS_API_BASE });
    memo.set(dom, r);
    if (MH.TTL_DAYS[r.host] && dom) {
      await env.DB.prepare(`UPDATE leads SET mail_host = ?, mail_host_at = datetime('now') WHERE substr(lower(trim(email)), ?) = ?`)
        .bind(r.host, -(dom.length + 1), '@' + dom).run();
    }
  }
  const looked = asked > 0;
  if (r.host === null) { console.error('e-postserverkontroll: DNS svarade inte, släpps igenom:', dom, r.error); return { hold: null, looked, failedOpen: r.error }; }
  if (r.host === 'dns_fail') return { hold: MH.DNS_FAIL, looked };
  return { hold: MH.HOLD[r.host] || null, looked };
}
const logEvent = (env, lead_id, kind, step, detail) => env.DB.prepare('INSERT INTO outreach_events (lead_id, kind, step, detail) VALUES (?, ?, ?, ?)').bind(lead_id, kind, step, detail == null ? null : String(detail).slice(0, 300));

const PLAN_CHUNK = 25;   // companies per read batch when planning (3 statements each)
async function planOutreachDay(env, s, date, mode, site) {
  if (SC.dayLimit(date, s) > 0) s = await weeklyVolumeStep(env, s, date);
  const limit = SC.dayLimit(date, s);
  const stmts = [env.DB.prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)').bind('outreach_plan_' + date, String(limit))];
  if (mode === 'trial') stmts.push(env.DB.prepare("DELETE FROM mail_log WHERE mode = 'trial'"));
  if (limit <= 0) { await env.DB.batch(stmts); return { date, limit, planned: 0 }; }
  const block = await gateList(env), contacted = await contactedSet(env);
  const items = [], skipped = [];
  // Reads come in a few whole-table queries and batches of PLAN_CHUNK companies (EW-D1-BUDGET, 2026-12-24): with 2-4
  // queries per company, a 50-mail day after 1 000 sent mails took 1 416 D1 queries (5 416 with follow-ups on), over
  // D1's 1 000 per invocation on Workers Free (developers.cloudflare.com/d1/platform/limits/, dateModified 2026-12-23).
  // The plan's meta row is in the last batch, so a planning tick over the limit failed every 5 minutes: no mail all day.
  // Nothing is written until that last batch, so reading ahead gives the same answers as reading one company at a time.
  const consider = (lead, step, events, history, ownSlug) => {
    const demo = step === 0 ? `${site}/demo/${demoSlug(lead.name) || 'x'}` : ownSlug ? `${site}/demo/${ownSlug}` : null;
    const msg = stepText(lead, step, demo, site);
    const d = Q.decide(lead, step, { blocklist: block, contacted, events, history, today: date, settings: s, msg, now: new Date() });
    if (!d.send) { skipped.push(lead.id); stmts.push(logEvent(env, lead.id, 'skip', step, d.reason)); return; }
    items.push({ id: lead.id, industry: lead.kind || null, step });
    if (step === 0) addContacted(contacted, lead);   // a second company with the same mailbox waits (EW-SEND-REVIEW-2)
  };
  const leadStmt = id => env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(id);
  const demoStmt = id => env.DB.prepare(`SELECT slug FROM demos WHERE lead_id = ? AND ${DEMO_FRESH} ORDER BY created DESC LIMIT 1`).bind(id);
  // Påminnelser som är dags (bara efter skarpt skickade mejl). Every sent company's history in one query (leadHistory's rows).
  const histories = new Map();
  for (const h of (await env.DB.prepare("SELECT lead_id, step, day FROM outreach_queue WHERE status = 'sent' ORDER BY lead_id, step, id").all()).results) {
    (histories.get(h.lead_id) || histories.set(h.lead_id, []).get(h.lead_id)).push({ step: h.step, day: h.day });
  }
  const dueFollowUps = [];
  for (const [id, history] of histories) {
    const next = Q.nextStep(history, s);
    if (!next || next.step === 0 || next.due > date) continue;
    dueFollowUps.push({ id, step: next.step, history });
  }
  for (let i = 0; i < dueFollowUps.length; i += PLAN_CHUNK) {
    const part = dueFollowUps.slice(i, i + PLAN_CHUNK);
    const got = (await env.DB.batch(part.flatMap(f => [leadStmt(f.id), leadEventsStmt(env, f.id), demoStmt(f.id)]))).map(batchRows);
    part.forEach((f, j) => {
      const [lead] = got[3 * j], [demoRow] = got[3 * j + 2];
      if (lead) consider(lead, f.step, got[3 * j + 1], f.history, demoRow ? demoRow.slug : null);
    });
  }
  // Nya företag: samma urval som förut (FIRST_MAIL_SQL), utom de som redan står i kön.
  const rows = (await env.DB.prepare(O.FIRST_MAIL_SQL).bind(limit * 4).all()).results
    .filter(l => !contacted.has(String(l.org_nr || '').replace(/\D/g, '').slice(-10)));
  const queued = new Set((await env.DB.prepare("SELECT DISTINCT lead_id FROM outreach_queue WHERE step = 0 AND status IN ('sent', 'pending', 'failed', 'planned')").all()).results.map(r => r.lead_id));
  const fresh = rows.filter(r => !queued.has(r.id));
  for (let i = 0; i < fresh.length && items.length < limit * 2; i += PLAN_CHUNK) {
    const part = fresh.slice(i, i + PLAN_CHUNK);
    const got = (await env.DB.batch(part.flatMap(r => [leadStmt(r.id), leadEventsStmt(env, r.id), leadHistoryStmt(env, r.id)]))).map(batchRows);
    for (let j = 0; j < part.length && items.length < limit * 2; j++) {
      const [lead] = got[3 * j];
      if (lead) consider(lead, 0, got[3 * j + 1], got[3 * j + 2]);
    }
  }
  const plan = SC.planDay(date, items, s);
  const stepOf = new Map(items.map(i => [i.id, i.step]));
  for (const sl of plan.slots) stmts.push(env.DB.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status) VALUES (?, ?, ?, ?, 'planned')").bind(sl.id, stepOf.get(sl.id), date, sl.at));
  await env.DB.batch(stmts);
  return { date, limit, planned: plan.slots.length, carried: plan.carried.length, skipped: skipped.length };
}

async function sendQueued(env, s, row, date, mode, site, ctx) {
  const done = (status, reason, extra = []) => env.DB.batch([env.DB.prepare('UPDATE outreach_queue SET status = ?, reason = ? WHERE id = ?').bind(status, reason || null, row.id), ...extra]);
  // The row's reads and the first hold check in one batch (EW-FAILCLOSED-c review 3): fewer D1 round trips per mail (11
  // queries per row instead of 15; a batch counts as one). D1's own limit is 1 000 queries per invocation, also on Workers
  // Free (developers.cloudflare.com/d1/platform/limits/, page of 2026-12-23, per EW-FAILCLOSED-c review 4); the 50 on Free is external subrequests.
  let got;
  try {
    got = (await env.DB.batch([env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(row.lead_id), leadEventsStmt(env, row.lead_id),
      leadHistoryStmt(env, row.lead_id), env.DB.prepare(`SELECT slug FROM demos WHERE lead_id = ? AND ${DEMO_FRESH} ORDER BY created DESC LIMIT 1`).bind(row.lead_id),
      env.DB.prepare(SETTINGS_SQL)])).map(batchRows);
  } catch (e) { console.error('outreach: could not read the row', row.id, e); ctx.held = 'D1-fel vid läsning, hålls'; return null; }
  const [[lead], events, history, [demoRow], [setRow]] = got;
  // Held since the run read the settings (Nödstopp, Pausa, automatic pause)? Then this row and the rest stay 'planned'.
  // Checked here and again right before the mail.
  if ((ctx.held = holdOf(settingsState(parseSettingsRow(setRow))))) return null;
  if (!lead) return done('skipped', 'företaget är borttaget');
  const ownDemo = demoRow ? demoRow.slug : null;
  const demoUrl = ownDemo ? `${site}/demo/${ownDemo}` : row.step === 0 ? `${site}/demo/${demoSlug(lead.name) || 'x'}` : null;
  const msg = stepText(lead, row.step, demoUrl, site);
  const d = Q.decide(lead, row.step, { blocklist: ctx.block, contacted: ctx.contacted, events, history, today: date, settings: s, msg, now: new Date() });
  if (!d.send) return done('skipped', d.reason, [logEvent(env, lead.id, 'skip', row.step, d.reason)]);
  const mh = await mailHostCheck(env, lead, ctx.fetch, ctx.mailHosts ??= new Map());   // ingen e-postserver = säker studs
  if (mh.hold) return done('skipped', mh.hold, [logEvent(env, lead.id, 'skip', row.step, mh.hold)]);
  const scb = await Q.scbFreshCheck(env, lead.org_nr, ctx.fetch);
  if (scb.ok === false) {
    return done('skipped', scb.reason, [logEvent(env, lead.id, 'restriction', row.step, scb.reason),
      env.DB.prepare("UPDATE leads SET do_not_call = 1, updated_at = datetime('now') WHERE id = ? AND coalesce(ordered, 0) = 0").bind(lead.id)]);
  }
  if (scb.ok !== true) return done('skipped', scb.reason, [logEvent(env, lead.id, 'skip', row.step, scb.reason)]);
  const kind = STEP_KIND[row.step];
  if (mode === 'trial') {
    if (row.step === 0) addContacted(ctx.contacted, lead);   // as if sent, so Trial shows what live would do (EW-SEND-REVIEW-2)
    return done('trial', null, [env.DB.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, subject, body, demo_slug, day) VALUES (?, ?, 'trial', ?, ?, ?, ?, ?)")
      .bind(lead.id, kind, msg.to, msg.subject, msg.body, ownDemo || demoSlug(lead.name) || null, date)]);
  }
  if (!ctx.send) return done('skipped', 'inget mejlkonto');
  let demo = { url: demoUrl, slug: ownDemo };
  if (row.step === 0) {
    try { demo = await ensureDemo(env, lead, site, async k => (ctx.templates[templatePath(k)] ??= await demoTemplate(site, env, k))); }
    catch (e) { return done('skipped', 'ingen demo: ' + (e && e.message)); }
  }
  const m = stepText(lead, row.step, demo.url, site);
  const messageId = O.messageId(lead.id, kind, date);
  if ((ctx.held = await sendHold(env))) return null;   // last check before the mail: nothing written for it yet
  const first = row.step ? await env.DB.prepare("SELECT msg_id FROM mail_log WHERE lead_id = ? AND kind = 'first' AND mode = 'sent' ORDER BY id DESC LIMIT 1").bind(lead.id).first('msg_id') : null;
  const log = await env.DB.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, subject, body, demo_slug, day, msg_id) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(lead.id, kind, m.to, m.subject, m.body, demo.slug, date, messageId).first();
  await env.DB.prepare("UPDATE outreach_queue SET status = 'pending', mail_log_id = ? WHERE id = ?").bind(log.id, row.id).run();
  // From the pending row on the company counts as mailed for the rest of this tick, as contactedSet reads it on the next
  // one (pending, sent and failed alike). EW-SEND-REVIEW-2: the set was read once per tick, so a second company with the
  // same mailbox, due in the same tick, got the first mail too.
  if (row.step === 0) addContacted(ctx.contacted, lead);
  try { await ctx.send({ ...m, messageId, inReplyTo: first || undefined }); }
  catch (e) {
    // Refused before it left (out of external fetches, EW-D1-BUDGET): not sent and not failed. The row goes back to
    // 'planned' (its minute has passed, so the next tick takes it) and the unsent pending log row goes.
    if (isNetLimit(e)) {
      await env.DB.batch([env.DB.prepare("UPDATE outreach_queue SET status = 'planned', mail_log_id = NULL WHERE id = ? AND status = 'pending'").bind(row.id),
        env.DB.prepare("DELETE FROM mail_log WHERE id = ? AND mode = 'pending'").bind(log.id)]);
      ctx.netOut = true;
      return null;
    }
    const why = String(e && e.message || e).slice(0, 300);
    ctx.failed++;
    return done('failed', why, [env.DB.prepare("UPDATE mail_log SET mode = 'failed', error = ? WHERE id = ?").bind(why, log.id), logEvent(env, lead.id, S.isAuthError(why) ? 'auth_error' : 'send_error', row.step, why)]);
  }
  const extra = [env.DB.prepare("UPDATE mail_log SET mode = 'sent' WHERE id = ?").bind(log.id), logEvent(env, lead.id, 'sent', row.step, null),
    env.DB.prepare("UPDATE outreach_queue SET sent_at = datetime('now') WHERE id = ?").bind(row.id)];
  if (row.step === 0) extra.push(env.DB.prepare("UPDATE leads SET emailed = ?, updated_at = datetime('now') WHERE id = ?").bind(date, lead.id));
  ctx.sent++;
  return done('sent', null, extra);
}

const ROW_NET = 7;   // external fetches one send row can take: mailhost.js lookup 3, sequence.js scbFreshCheck 3, the mail 1
async function outreachTick(env, now = new Date(), deps = {}) {
  const mode = env.OUTREACH_MODE;
  if (mode !== 'trial' && mode !== 'live') return { mode: mode || 'off' };
  const site = env.SITE_URL || 'https://enkelwebben.se';
  const state = await outreachSettingsState(env), s = state.st;
  const { date } = SC.stockholmParts(now);
  await env.DB.prepare("UPDATE outreach_queue SET status = 'missed' WHERE status = 'planned' AND day < ?").bind(date).run();
  const out = { mode, date, plan: null, sent: 0, failed: 0, checked: 0 };
  // Held (Pausa, Nödstopp, an unreadable row or a failed read) or paused by the safety check: no plan and no mail. The day
  // is planned on the first tick that isn't held (EW-SEND-LOWS L1, 2026-12-24: it was planned first, so a hold at the day's
  // first tick saved the plan with limit 0 and after Starta igen nothing went out that day). Each mail still checks the
  // hold again (sendQueued), so a hold that lands after planning holds every row.
  const held = holdOf(state);   // the same hold as s.paused || s.emergencyStop, named (a D1 error is not a nödstopp)
  if (held) return { ...out, stopped: held };
  const paused = await safetyCheck(env, s);
  if (paused) return { ...out, stopped: paused };
  if (!(await env.DB.prepare('SELECT v FROM meta WHERE k = ?').bind('outreach_plan_' + date).first())) out.plan = await planOutreachDay(env, s, date, mode, site);
  const due = (await env.DB.prepare("SELECT * FROM outreach_queue WHERE status = 'planned' AND day = ? AND planned_at <= ? ORDER BY planned_at, id LIMIT 5").bind(date, now.toISOString()).all()).results;
  if (!due.length) return out;
  const ctx = { block: await gateList(env), contacted: await contactedSet(env), fetch: deps.fetch || netOf(env), templates: {}, sent: 0, failed: 0,
    send: mode === 'live' ? O.mailSender(env) : null, netOut: false };
  for (const row of due) {
    if (ctx.failed >= 2) { console.error('outreach: två misslyckade utskick i rad, väntar till nästa körning'); break; }
    // A row needs at most ROW_NET external fetches (DNS MX, A, AAAA; SCB 16-form, 10-form, workplaces; the mail). Without
    // that room it stays 'planned' for the next tick (EW-D1-BUDGET). Five rows (LIMIT 5) need 35 of the 40.
    if (netLeft(env) < ROW_NET) ctx.netOut = true;
    else {
      try { await sendQueued(env, s, row, date, mode, site, ctx); }
      catch (e) { if (!isNetLimit(e)) throw e; ctx.netOut = true; }   // refused DNS or SCB fetch: nothing decided, the row stays 'planned'
    }
    if (ctx.netOut) { console.error('outreach: ' + new NetBudgetError().message); return { ...out, sent: ctx.sent, failed: ctx.failed, carried: 'nätbudget' }; }
    if (ctx.held) { console.error('outreach: ' + ctx.held + ' under körningen, resten väntar i kön'); return { ...out, sent: ctx.sent, failed: ctx.failed, stopped: ctx.held }; }
    out.checked++;
    if (ctx.failed && await safetyCheck(env, s)) break;
  }
  return { ...out, sent: ctx.sent, failed: ctx.failed };
}

// Nattens påfyllning (E7, src/refill.js): mellan 00 och 05 tar varje 5-minuterskörning ETT litet steg, så att
// utskicken aldrig tar slut utan att någon klickar "Hämta från SCB": (1) gratis hemsidekontroll av nya SCB-företag,
// (2) Googles hemsidekontroll inom gratisgränserna, (3) en SCB-sida, bara så länge färre än factor x nästa sändags
// gräns väntar på första mejlet. Läget sparas i meta 'refill_state' (visas i admin och i statistik-API:t).
const REFILL_WAITING_SQL = `SELECT f.email FROM (${O.FIRST_MAIL_SQL}) f WHERE NOT EXISTS (SELECT 1 FROM outreach_queue q
  WHERE q.lead_id = f.id AND q.step = 0 AND q.status IN ('sent', 'pending', 'failed', 'planned'))`;
// Nästa sändag som om utskicken inte var pausade (pausat = alla dagar 0, då finns ingen 'nästa'); null om ingen finns.
const unpaused = st => ({ ...st, paused: false, emergencyStop: false });
const nextSendDayUnpaused = (date, st) => SC.nextSendDay(date, unpaused(st));
// Bara företag vi får mejla räknas som väntande: personliga adresser (sequence.js) stoppas ändå alltid i spärren. Förut
// räknades de med, så poolen såg full ut medan det dagliga urvalet blev för litet (Atlas W5, 2026-12-21).
async function waitingCount(env) {
  return (await env.DB.prepare(REFILL_WAITING_SQL).bind(100000).all()).results.filter(r => !Q.personalAddress(r.email)).length;
}
async function refillState(env) {
  const raw = await env.DB.prepare("SELECT v FROM meta WHERE k = 'refill_state'").first('v').catch(() => null);
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}
async function refillTick(env, now = new Date()) {
  const os = await loadOutreachSettings(env), s = R.refillSettings(os.refill);
  const { date, time } = SC.stockholmParts(now);
  if (!s.on || !R.inWindow(time, s)) return { action: 'idle' };
  let st = R.startNight(await refillState(env), date);
  // Nya företag först, sedan de som en äldre version av kontrollen kallade "ingen hemsida" (L.CHECK_V), bästa först.
  // Block rows (nej tack, fel i listan, har hemsida) are never taken: nothing is written back onto them (EW-OSM-REFILL).
  const unverified = (await env.DB.prepare(`SELECT id FROM leads WHERE source = 'scb' AND chain = 0 AND NOT ${L.blockRow()} AND (web_checked_at IS NULL
    OR (web_status = 'none' AND coalesce(wrong_reason, '') = '' AND coalesce(do_not_call, 0) = 0 AND instr(coalesce(web_info, ''), ?) = 0))
    ORDER BY web_checked_at IS NOT NULL, coalesce(score, 0) DESC, id LIMIT 3`).bind('"v":' + L.CHECK_V).all()).results.map(r => r.id);
  // Google-kontrollerna är få (gratistaket): lägg dem inte på företag vars adress vi ändå aldrig mejlar.
  // Inte heller på spärrade företag (SCB-spärr, nej tack): de mejlas aldrig, och svaret skulle skriva plats-ID och hemsida på raden.
  const googleTodo = env.GOOGLE_MAPS_KEY ? (await env.DB.prepare(`SELECT id, email FROM leads WHERE source = 'scb' AND chain = 0 AND web_checked_at IS NOT NULL
    AND web_status IN ('none', 'possible') AND google_checked_at IS NULL AND NOT ${L.blockRow()} ORDER BY coalesce(score, 0) DESC, id LIMIT 2000`).all()).results.filter(r => !Q.personalAddress(r.email)).slice(0, 3).map(r => r.id) : [];
  const waiting = await waitingCount(env);
  const next = nextSendDayUnpaused(date, os), goal = R.target(next ? SC.dayLimit(next, unpaused(os)) : 0, s);
  const act = R.nextAction(st, { time, date, now: now.getTime(), waiting, target: goal, unverified: unverified.length, googleTodo: googleTodo.length, googleOn: !!env.GOOGLE_MAPS_KEY, scbOn: !!env.SCB_API_KEY }, s);
  const out = { action: act.action, why: act.why || null, waiting, target: goal };
  // Each step uses what is left of the invocation's external fetches after the send tick (EW-D1-BUDGET); a step that runs
  // out stops without a verdict and the next tick goes on where it stopped.
  if (act.action === 'verify') {
    const r = await verifyLeads(env, unverified, 3);
    st.verified += r.checked;
    if (r.stopped) out.carried = 'nätbudget';
  } else if (act.action === 'google') {
    try {
      const r = await googleFindSite(env, { ids: googleTodo });
      st.google += r.checked || 0;
      if (r.stopped) st.googleStop = r.stopped;   // gränsen nådd: resten väntar till nästa natt
      if (r.unfinished) out.carried = 'nätbudget';
    } catch (e) {
      if (isNetLimit(e)) out.carried = 'nätbudget';   // not Google's limit: Google goes on next tick
      else st.googleStop = String(e.message || e).slice(0, 200);
    }
  } else if (act.action === 'scb' && netLeft(env) < 3) {
    out.carried = 'nätbudget';   // a page takes 3 fetches (two code tables and the page): the same page next tick
  } else if (act.action === 'scb') {
    const c = R.combo(st.doneAt ? 0 : st.pos, s);
    try {
      const page = await scbPage(env, { sni: c.sni, kommuner: c.kommuner, cursor: st.doneAt ? null : st.cursor }, { nameKey: gkey, fetch: netOf(env) });
      if (page.added) await flagSharedNames(env);
      st = R.afterPage(st, page, { date }, s);
      out.page = { sni: c.sni, group: c.group, received: page.received, added: page.added };
    } catch (e) {
      if (isNetLimit(e)) out.carried = 'nätbudget';   // refused before it left: the same page next tick, no SCB error counted
      else st = R.afterScbError(st, e, now.getTime(), s);   // tillfälligt fel: samma sida om 15 min; annars nästa natt
    }
  }
  if (act.action !== 'idle' || st.why !== act.why) {
    st.why = act.why || null; st.at = now.toISOString();
    await env.DB.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('refill_state', ?)").bind(JSON.stringify(st)).run();
  }
  return out;
}

// Utskick-fliken (S3): dagens gräns och kö, nästa mejl, 30 dagars kalender, väntande företag, påminnelser,
// svar, kunder och intäkt, 30 dagars historik per dag och per bransch, nattens påfyllning. Bara läsning.
const OUTREACH_PRICE = 3000;   // [assumption] paketet "3 000 kr" på enkelwebben.se; ändras i inställningen price
async function outreachOverview(env, now = new Date()) {
  const { st, unreadable } = await outreachSettingsState(env);
  const { date: today } = SC.stockholmParts(now);
  const limit = SC.dayLimit(today, st);
  const queue = (await env.DB.prepare(`SELECT q.id, q.lead_id, l.name, l.kind, l.area, q.step, q.planned_at, q.status, q.reason, q.sent_at
    FROM outreach_queue q LEFT JOIN leads l ON l.id = q.lead_id WHERE q.day = ? ORDER BY q.planned_at, q.id`).bind(today).all()).results;
  const status = {}; for (const r of queue) status[r.status] = (status[r.status] || 0) + 1;
  const done = (status.sent || 0) + (status.trial || 0);
  const nextRow = queue.find(r => r.status === 'planned' && r.planned_at >= now.toISOString()) || null;
  const nextDay = limit > 0 && nextRow ? today : nextSendDayUnpaused(today, st);
  const waiting = await waitingCount(env);
  const followUps = await env.DB.prepare("SELECT count(*) AS n FROM outreach_queue WHERE step > 0 AND status = 'planned' AND day >= ?").bind(today).first('n');
  const hist = (await env.DB.prepare(`SELECT e.kind, e.step, e.detail, e.at, l.kind AS industry FROM outreach_events e LEFT JOIN leads l ON l.id = e.lead_id
    WHERE e.at >= datetime('now', '-30 days')`).all()).results;
  const days = {}, industry = {}, total = {};
  let revenue = 0;
  for (const e of hist) {
    const d = SC.stockholmParts(new Date(String(e.at).replace(' ', 'T') + 'Z')).date;
    ((days[d] ??= {})[e.kind] = (days[d][e.kind] || 0) + 1);
    const ind = e.industry || 'okänt'; ((industry[ind] ??= {})[e.kind] = (industry[ind][e.kind] || 0) + 1);
    total[e.kind] = (total[e.kind] || 0) + 1;
    if (e.kind === 'revenue') revenue += Math.max(0, Number(e.detail) || 0);
  }
  const trialDays = (await env.DB.prepare("SELECT day, count(*) AS n FROM outreach_queue WHERE status = 'trial' AND day >= ? GROUP BY day").bind(SC.addDays(today, -30)).all()).results;
  for (const r of trialDays) ((days[r.day] ??= {}).trial = r.n);
  const sent = total.sent || 0, customers = total.customer || 0, price = Number(st.price) || OUTREACH_PRICE;
  const conversion = sent >= 30 ? customers / sent : null;   // brief: ingen slutsats från färre än 30 utskick
  return {
    mode: env.OUTREACH_MODE || 'off', today, now: now.toISOString(),
    // unreadable (EW-FAILCLOSED-c): the row couldn't be read, so the values below are the defaults, not what was stored.
    settings: { paused: !!st.paused, pauseReason: st.pauseReason || null, emergencyStop: !!st.emergencyStop, unreadable, launchLevel: st.launchLevel, dailyMax: st.dailyMax,
      skipDays: st.skipDays, dayLimits: st.dayLimits, price, morningPct: st.morningPct, useIndustryWindows: st.useIndustryWindows, refill: R.refillSettings(st.refill) },
    day: { limit, done, left: Math.max(0, limit - done - (status.skipped || 0) - (status.failed || 0) - (status.missed || 0)), status, windows: SC.windowsFor(today, null, st) },
    next: nextRow ? { at: nextRow.planned_at, name: nextRow.name, step: nextRow.step, kind: nextRow.kind } : null,
    nextSendDay: nextDay ? { date: nextDay, limit: SC.dayLimit(nextDay, unpaused(st)), windows: SC.windowsFor(nextDay, null, st) } : { date: null, limit: 0, windows: [] },
    queue: queue.slice(0, 60), waiting, followUps,
    replies: { positive: total.reply || 0, declined: total.decline || 0, ooo: total.ooo || 0 },
    customers, revenue, conversion, pipeline: conversion == null ? null : Math.round(waiting * conversion * price),
    calendar: SC.calendar(today, 30, st),
    history: Array.from({ length: 30 }, (_, i) => SC.addDays(today, i - 29)).map(d => ({ day: d, ...(days[d] || {}) })),
    industries: industry, total, refill: await refillState(env),
  };
}

// ── Handskickade mejl (H1, Oliver 2026-12-18, kort ew-outreach-under-100 B) ──────────────────
// Ingen mejltjänst under 100 kr/mån tillåter kalla mejl till företag, så Oliver skickar 5 mejl i veckan själv från
// sin Outlook. Atlas hämtar veckans urval här, lägger dem som utkast i hans brevlåda och markerar dem skickade först när
// mejlet syns i Skickat. Samma regler som det automatiska utskicket: FIRST_MAIL_SQL, spärrlistan, sequence.js decide
// (AB/HB/KB, allmän företagsadress, inte redan kontaktad, texten har avsändare, nej tack och SCB-raden) och en färsk
// SCB-spärrkontroll. Ett mejl per företag, inga påminnelser (inga rader i outreach_queue).
// mail_log: mode 'hand' = valt och utkast lagt (blockerar alla andra utskick till företaget),
// 'sent' = Oliver har skickat, 'hand_dropped' = utkastet togs bort utan att skickas (företaget kan väljas igen).
const HANDSEND_MAX = 10;   // not exported: newer Workers runtimes refuse to start when the main module exports a number
async function handsendPicks(env, n, site, fetchFn = fetch, unchecked = false) {
  const s = await loadOutreachSettings(env);
  if (s.emergencyStop) return { picks: [], stopped: 'nödstopp i admin' };
  // A pause holds hand-sent mail too (EW-FAILCLOSED-c, 2026-12-24): skills/ew-handsend says "respect the admin pause/emergency
  // stop", but the endpoint checked only the nödstopp, so an automatic pause (a spam complaint, bounces) still gave picks.
  if (s.paused) return { picks: [], stopped: s.pauseReason && s.pauseReason !== 'pausat i admin' ? 'pausat: ' + s.pauseReason : 'pausat i admin' };
  const day = stockholmDay(), block = await gateList(env), templates = {};
  // n is the day's total, not a per-call count (EW-SEND-REVIEW-2, 2026-12-24): skill ew-handsend uses "the same total cap in
  // steps 1, 1b and 4b", but the open drafts were capped per request, so once they were marked sent the next call the same
  // day (a refill, a restart) gave n new companies. Mails already sent or under way today (Stockholm day, any path) count.
  const sentToday = Number(await env.DB.prepare("SELECT count(*) AS n FROM mail_log WHERE mode IN ('sent', 'pending') AND day = ?").bind(day).first('n')) || 0;
  const cap = n;
  n = Math.max(0, cap - sentToday);
  const today = sentToday ? { sent_today: sentToday, cap } : {};
  if (n === 0) return { picks: [], skipped: [], day, ...today, capped: true };
  const tpl = async k => (templates[templatePath(k)] ??= await demoTemplate(site, env, k));
  const item = async (lead, logId, since) => {
    const demo = await ensureDemo(env, lead, site, tpl);   // finns en färsk demo återanvänds den, annars ny (30 dagar)
    const m = O.firstMailText(lead, demo.url, site);
    await env.DB.prepare('UPDATE mail_log SET to_addr = ?, subject = ?, body = ?, demo_slug = ? WHERE id = ?').bind(m.to, m.subject, m.body, demo.slug, logId).run();
    // org_nr too (EW-SUPPRESS-RED): the vault's optout.csv check (ew-handsend optedOut) matches org.nr-only rows on it;
    // website (EW-SEC-d-c): it also holds a company by its own website, as the send gate does.
    return { id: lead.id, name: lead.name, org_nr: lead.org_nr || null, website: lead.website || null, to: m.to, subject: m.subject, body: m.body, demo_url: demo.url, since };
  };
  // Öppna utkast först (samma företag tills Oliver skickat eller Atlas tagit bort dem), så högst n är öppna samtidigt.
  const open = (await env.DB.prepare("SELECT m.id AS log_id, m.day, l.* FROM mail_log m JOIN leads l ON l.id = m.lead_id WHERE m.kind = 'first' AND m.mode = 'hand' ORDER BY m.id").all()).results;
  const picks = [], skipped = [];
  for (const o of open) {
    if (picks.length >= n) break;
    const stop = Q.stopReason(o, await leadEvents(env, o.id));
    if (stop || O.blocked(o, block) || Q.flag(o.do_not_call) || Q.flag(o.ordered)) {   // svarade, sa nej tack eller spärrades medan utkastet låg
      await env.DB.batch([env.DB.prepare("UPDATE mail_log SET mode = 'hand_dropped', error = ? WHERE id = ?").bind(stop || 'spärrad', o.log_id), logEvent(env, o.id, 'skip', 0, 'handutkast: ' + (stop || 'spärrad'))]);
      skipped.push({ id: o.id, why: stop || 'spärrad' }); continue;
    }
    const oCheck = env.GOOGLE_MAPS_KEY && o.web_status === 'none' && !o.google_checked_at;
    picks.push({ ...(await item(o, o.log_id, o.day)), ...(oCheck ? { web_check: 'atlas' } : {}) });
  }
  if (picks.length >= n) return { picks, skipped, day, ...today, ...(sentToday ? { capped: true } : {}) };
  const contacted = await contactedSet(env);
  const rows = (await env.DB.prepare(O.FIRST_MAIL_SQL).bind(2000).all()).results
    .filter(r => !Q.personalAddress(r.email)).slice(0, HANDSEND_MAX * 6);   // annars kan personliga adresser fylla hela listan
  let scbChecks = 0, dnsLookups = 0, netOut = false;
  const mailHosts = new Map(), now = new Date();
  for (const r of rows) {
    if (picks.length >= n || scbChecks >= n * 3) break;       // högst 3 SCB-kontroller per plats (Workers Free: 50 externa anrop per begäran)
    // A company needs up to 6 external fetches (DNS 3, SCB 3); without that room the list ends here and says so (EW-D1-BUDGET):
    // the next call goes on. Never "SCB svarade inte" for a fetch that was never made.
    if (netLeft(env) < 6) { netOut = true; break; }
    if (dnsLookups >= n * 3) break;                             // likaså högst 3 nya e-postserveruppslag per plats
    if (await env.DB.prepare("SELECT 1 FROM outreach_queue WHERE lead_id = ? AND step = 0 AND status IN ('sent', 'pending', 'failed', 'planned')").bind(r.id).first()) continue;
    const lead = await env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(r.id).first();
    // 'none' = vår gratis kontroll hittade ingen hemsida. Med Google-nyckel inlagd väntar sådana företag på Googles
    // hemsidekontroll (nattpåfyllningen), så inget handmejl säger "ingen hemsida" till ett företag som har en.
    // Nyckeln var utgången natten till 19 dec 2026 (Atlas uppgift G2).
    // Atlas uppgift G4: med ?unchecked=1 (nyckeln trasig) får sådana företag väljas, men märkta web_check 'atlas': Atlas
    // söker själv efter en hemsida innan utkastet läggs, och ett företag med hemsida tas bort med /hassite.
    const atlasCheck = env.GOOGLE_MAPS_KEY && lead.web_status === 'none' && !lead.google_checked_at;
    if (atlasCheck && !unchecked) { skipped.push({ id: lead.id, why: 'Google-kontroll saknas' }); continue; }
    const msg = O.firstMailText(lead, `${site}/demo/${demoSlug(lead.name) || 'x'}`, site);
    const d = Q.decide(lead, 0, { blocklist: block, contacted, events: await leadEvents(env, lead.id), history: await leadHistory(env, lead.id), today: day, settings: s, msg, now });
    if (!d.send) { skipped.push({ id: lead.id, why: d.reason }); continue; }
    // Före SCB-kontrollen: en adress utan e-postserver studsar säkert (Atlas EW-MXGATE). DNS nere = släpps igenom, märkt.
    let mh, scb;
    try {
      mh = await mailHostCheck(env, lead, fetchFn, mailHosts, now);
      if (mh.looked) dnsLookups++;
      if (!mh.hold) { scbChecks++; scb = await Q.scbFreshCheck(env, lead.org_nr, fetchFn); }
    } catch (e) { if (!isNetLimit(e)) throw e; netOut = true; break; }
    if (mh.hold) { skipped.push({ id: lead.id, why: mh.hold }); continue; }
    if (scb.ok === false) {
      await env.DB.batch([logEvent(env, lead.id, 'restriction', 0, scb.reason),
        env.DB.prepare("UPDATE leads SET do_not_call = 1, updated_at = datetime('now') WHERE id = ? AND coalesce(ordered, 0) = 0").bind(lead.id)]);
      skipped.push({ id: lead.id, why: scb.reason }); continue;
    }
    if (scb.ok !== true) { skipped.push({ id: lead.id, why: scb.reason }); continue; }
    const log = await env.DB.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, day) VALUES (?, 'first', 'hand', ?, ?) RETURNING id").bind(lead.id, msg.to, day).first();
    try { picks.push({ ...(await item(lead, log.id, day)), ...(atlasCheck ? { web_check: 'atlas' } : {}), ...(mh.failedOpen ? { mail_host: 'okänd (DNS svarade inte)' } : {}) }); }
    catch (e) {                                                 // ingen demo = inget mejl
      await env.DB.prepare("UPDATE mail_log SET mode = 'hand_dropped', error = ? WHERE id = ?").bind('ingen demo: ' + String(e && e.message || e).slice(0, 200), log.id).run();
      skipped.push({ id: lead.id, why: 'ingen demo' }); continue;
    }
    contacted.add(String(lead.org_nr || '').replace(/\D/g, '').slice(-10)); contacted.add(String(lead.email).trim().toLowerCase());
  }
  return { picks, skipped, day, ...today, ...(sentToday && picks.length >= n ? { capped: true } : {}), ...(netOut && picks.length < n ? { more: new NetBudgetError().message } : {}) };
}
// Oliver har skickat (Atlas såg mejlet i Skickat) eller utkastet togs bort. Bara rader i läge 'hand'.
async function handsendMark(env, leadId, what) {
  const row = await env.DB.prepare("SELECT id FROM mail_log WHERE lead_id = ? AND kind = 'first' AND mode = 'hand' ORDER BY id DESC LIMIT 1").bind(leadId).first();
  if (!row) return { status: 404, body: { error: 'Inget öppet handutkast för företaget.' } };
  const day = stockholmDay();
  if (what === 'sent') {
    await env.DB.batch([env.DB.prepare("UPDATE mail_log SET mode = 'sent', day = ? WHERE id = ?").bind(day, row.id),
      env.DB.prepare("UPDATE leads SET emailed = ?, updated_at = datetime('now') WHERE id = ?").bind(day, leadId),
      logEvent(env, leadId, 'sent', 0, 'skickat för hand')]);
  } else if (what === 'hassite') {
    // Atlas hittade en hemsida (G4): utkastet bort och företaget får aldrig mejlet "ni har ingen hemsida".
    await env.DB.batch([env.DB.prepare("UPDATE mail_log SET mode = 'hand_dropped', error = 'har hemsida (Atlas-kontroll)' WHERE id = ?").bind(row.id),
      env.DB.prepare("UPDATE leads SET wrong_reason = 'has_site', updated_at = datetime('now') WHERE id = ?").bind(leadId),
      logEvent(env, leadId, 'skip', 0, 'har hemsida (Atlas-kontroll)')]);
  } else {
    await env.DB.batch([env.DB.prepare("UPDATE mail_log SET mode = 'hand_dropped', error = 'borttaget utkast' WHERE id = ?").bind(row.id),
      logEvent(env, leadId, 'skip', 0, 'handutkast borttaget')]);
  }
  return { status: 200, body: { ok: true, id: leadId, day } };
}

// Ett företag vill se sitt förslag igen (sidan för gamla demolänkar lovar det, W32). who = lead-id, demosidans namn eller
// adress, eller mejladressen vi skrev till. Bara företag som fått första mejlet och inte tackat nej. Samma adress som i
// mejlet om den är ledig, 30 nya dagar. dry = bara slå upp, ändra inget. Atlas uppgift W35, 2026-12-21.
const DEMO_AGAIN_NO = { decline: 'tackade nej', removal: 'bad att bli borttagen', complaint: 'klagomål' };
async function demoAgain(env, body, site) {
  const who = String(body && body.who || '').trim().toLowerCase().replace(/^https?:\/\/[^/]+\/demo\//, '').replace(/[/?#].*$/, '').slice(0, 200);
  if (!who) return { status: 400, body: { error: 'Ange företagets id, demosida eller mejladress.' } };
  const col = who.includes('@') ? 'lower(trim(m.to_addr)) = ?' : /^\d+$/.test(who) ? 'm.lead_id = CAST(? AS INTEGER)' : 'm.demo_slug = ?';
  const rows = (await env.DB.prepare(`SELECT m.demo_slug, l.* FROM mail_log m JOIN leads l ON l.id = m.lead_id WHERE m.kind = 'first' AND m.mode = 'sent' AND ${col} ORDER BY m.id DESC`).bind(who).all()).results;
  if (!rows.length) return { status: 404, body: { error: 'Inget företag som fått vårt mejl hittades.' } };
  const ids = [...new Set(rows.map(r => r.id))];
  if (ids.length > 1) return { status: 409, body: { error: 'Flera företag passar, ange id.', ids } };
  const lead = rows[0], no = (await leadEvents(env, lead.id)).find(e => DEMO_AGAIN_NO[e.kind]);
  const why = Q.flag(lead.do_not_call) ? 'spärrad' : no ? DEMO_AGAIN_NO[no.kind] : O.blocked(lead, await gateList(env));
  if (why) return { status: 409, body: { error: 'Visas inte igen: ' + why, id: lead.id } };
  const found = { ok: true, id: lead.id, name: lead.name, to: lead.email, org_nr: lead.org_nr, website: lead.website || null };   // website: vault optedOut (EW-SEC-d-c)
  if (body.dry) return { status: 200, body: { ...found, dry: true } };
  const holder = lead.demo_slug ? await env.DB.prepare('SELECT lead_id FROM demos WHERE slug = ?').bind(lead.demo_slug).first() : null;
  let slug = lead.demo_slug;
  if (slug && (!holder || holder.lead_id === lead.id)) {
    const city = lead.city || lead.area || '';
    renderDemoFor(await demoTemplate(site, env, lead.kind), demoRowOf(lead, city));   // fel i mallen syns här, inte hos företaget
    await env.DB.prepare('INSERT OR REPLACE INTO demos (slug, lead_id, name, city) VALUES (?, ?, ?, ?)').bind(slug, lead.id, lead.name, city).run();
  } else {                                                      // adressen i mejlet är nu ett annat företags
    slug = (await ensureDemo(env, lead, site, k => demoTemplate(site, env, k))).slug;
    await env.DB.prepare("UPDATE demos SET created = datetime('now') WHERE slug = ?").bind(slug).run();
  }
  // updated_at: företaget har hört av sig, så 6-månadersgallringen räknas härifrån (annars kan sidan försvinna i förtid)
  await env.DB.batch([env.DB.prepare("UPDATE leads SET updated_at = datetime('now') WHERE id = ?").bind(lead.id), logEvent(env, lead.id, 'demo_again', 0, null)]);
  const until = await env.DB.prepare(`SELECT date(created, '+${DEMO_DAYS} days') AS d FROM demos WHERE slug = ?`).bind(slug).first('d');
  return { status: 200, body: { ...found, demo_url: `${site}/demo/${slug}`, same_link: slug === lead.demo_slug, until } };
}

async function receiveOrder(req, env) {
  if (!sameOrigin(req)) return json({ error: 'Ogiltig förfrågan.' }, 403);
  if (!/application\/x-www-form-urlencoded/i.test(req.headers.get('content-type') || '')) return json({ error: 'Fel format.' }, 415);
  const text = await readCapped(req, ORD.MAX_BYTES);
  if (text == null) return json({ error: 'Inskicket är för stort.' }, 413);
  const r = ORD.parseOrder(text);
  if (r.spam) return json({ ok: true });                       // låtsas att det gick bra, spara inget
  if (r.error) return json({ error: r.error }, r.status);
  // Exakt samma beställning igen inom ett dygn = kunden fick inget svar första gången och skickade om. Räknas en gång. 2026-12-21
  const o = r.order, fields = JSON.stringify(o.fields);
  const same = await env.DB.prepare("SELECT id FROM orders WHERE fields = ? AND created >= datetime('now', '-1 day') ORDER BY id LIMIT 1").bind(fields).first('id');
  if (same) return json({ ok: true, id: same });
  // Spärr mot massinskick: nyckel = HMAC(dagens salt, IP). Saltet raderas efter ett dygn, sedan går nyckeln inte att koppla till IP.
  const ipKey = (await hmac(await daySalt(env, stockholmDay()), 'order|' + ipBucket(req.headers.get('cf-connecting-ip') || ''))).slice(0, 24);
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE ip_key = ? AND created >= datetime('now', '-1 day')").bind(ipKey).first('n');
  if (n >= ORD.PER_IP_PER_DAY) return json({ error: 'Många beställningar från samma uppkoppling i dag.' }, 429);
  const res = await env.DB.prepare('INSERT INTO orders (company, email, phone, package, fields, ip_key) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(o.company, o.email, o.phone, o.package, fields, ipKey).run();
  return json({ ok: true, id: res.meta?.last_row_id ?? null });
}
async function api(req, env, path) {
  if (req.method !== 'GET') {
    if (!sameOrigin(req) || req.headers.get('x-ew') !== '1') return json({ error: 'Ogiltig förfrågan.' }, 403);
  }
  const url = new URL(req.url);
  const parsed = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  // Bara ett JSON-objekt räknas som innehåll; null, tal, text och listor blir en tom begäran i stället för ett 500-fel (EW-TESTGAP-b).
  const body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  let m;
  if (path === 'summary' && req.method === 'GET') {
    const days = [7, 30, 90].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30;
    return json(await summary(env, days));
  }
  if (path === 'visitors' && req.method === 'GET') {
    const days = [7, 30, 90, 365].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30;
    return json(await visitorStats(env, days));
  }
  if (path === 'orders' && req.method === 'GET') {
    const rows = (await env.DB.prepare('SELECT id, created, company, email, phone, package, fields, status FROM orders ORDER BY id DESC LIMIT 300').all()).results;
    return json({ orders: rows.map(ORD.orderRow) });
  }
  if ((m = path.match(/^orders\/(\d+)$/)) && req.method === 'POST') {
    if (!ORD.STATUSES.includes(body.status)) return json({ error: 'Okänd status.' }, 400);
    await env.DB.prepare('UPDATE orders SET status = ? WHERE id = ?').bind(body.status, Number(m[1])).run();
    return json({ ok: true });
  }
  if (path === 'leads' && req.method === 'GET') {
    // Adminens "Nya att mejla" visar inte företag som spärren stoppar (personlig adress, fel bransch, redan mejlat under en
    // annan post ...). Atlas W46c, 2026-12-22. Kolumner och format: leadList (EW-LEADLIST-SLIM).
    const list = await leadList(env);
    const views = (await env.DB.prepare(DEMO_VIEWS_SQL).all()).results;   // demosidan öppnad: antal och senaste dag per salong
    return json({ ...list, demoViews: views, today: stockholmDay() });
  }
  // Hela posten med spärrens svar: lådan och ring-läget (listan har bara listans kolumner, EW-LEADLIST-SLIM).
  if ((m = path.match(/^leads\/(\d+)$/)) && req.method === 'GET') {
    const r = await env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads WHERE id = ?`).bind(Number(m[1])).first();
    if (!r) return json({ error: 'Posten finns inte.' }, 404);
    return json({ lead: await withGate(env, r) });
  }
  if (path === 'leads' && req.method === 'POST') {
    const l = L.cleanIncoming({ ...body, source: 'manual' }, body.city);
    if (!l) return json({ error: 'Namn saknas.' }, 400);
    if (SUP.suppressedBy({ email: l.email, website: l.website, org_nr: body.org_nr }, await getSuppress(env))) return json({ error: 'Företaget har sagt nej tack (varaktig spärr). Ta bort spärren under Spärrlista först om det var fel.' }, 409);
    const r = await importLeads(env, { area: body.city || 'Manuellt tillagda', leads: [{ ...body, source: 'manual', source_id: l.source_id }] });
    if (r.blocked) return json({ error: 'Salongen finns redan i listan som spärrad (nej tack, ring inte, fel i listan eller har hemsida): samma telefon eller samma namn på samma ort. Ångra spärren på den posten om det var fel.' }, 409);
    const id = await env.DB.prepare('SELECT id FROM leads WHERE source = ? AND source_id = ?').bind('manual', l.source_id).first('id');
    if (id) await verifyLeads(env, [id], 1);
    return json({ ...r, lead: id ? await withGate(env, await env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads WHERE id = ?`).bind(id).first()) : null });
  }
  if (path === 'import' && req.method === 'POST') return json(await importLeads(env, body));
  if (path === 'verify' && req.method === 'POST') {
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isInteger).slice(0, 3) : null;
    return json(await verifyLeads(env, ids, Math.min(Math.max(Number(body.limit) || 3, 1), 3)));   // högst 3: 50 externa anrop per begäran (Free)
  }
  if ((m = path.match(/^leads\/(\d+)$/)) && req.method === 'POST') return updateLead(env, Number(m[1]), body);
  if ((m = path.match(/^leads\/(\d+)\/call$/)) && req.method === 'POST') return logCall(env, Number(m[1]), body);
  // Spärrens svar för en enda post, med samma lista och regler som leadlistan (lådans "Mejlas inte", EW-GATE-CPU-b).
  if ((m = path.match(/^leads\/(\d+)\/gate$/)) && req.method === 'GET') {
    const r = await env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads WHERE id = ?`).bind(Number(m[1])).first();
    if (!r) return json({ error: 'Posten finns inte.' }, 404);
    return json({ id: r.id, gate: (await withGate(env, r)).gate });
  }
  if ((m = path.match(/^leads\/(\d+)\/recheck$/)) && req.method === 'POST') {
    await env.DB.prepare('UPDATE leads SET web_checked_at = NULL WHERE id = ?').bind(Number(m[1])).run();
    await verifyLeads(env, [Number(m[1])], 1);
    return json({ lead: await withGate(env, await rescore(env, Number(m[1]))) });
  }
  if (path === 'reset' && req.method === 'POST') return resetLeads(env, body);
  if ((m = path.match(/^leads\/(\d+)\/delete$/)) && req.method === 'POST') {
    // Raderas ett företag som sagt nej tack (eller med erasure: true): org.nr och företagsdomän sparas som 'erasure',
    // så att nattens SCB-hämtning inte lägger in det igen. Annars (fel post, dubblett) sparas inget. EW-SUPPRESS.
    // Adminens Radera skickar erasure: true om rutan inte bockas ur (EW-RADERA-ERASURE); ett nej tack sparas alltid, vad
    // knappen än skickar. Svaret säger hur många nycklar som sparades (0 = ingen org.nr eller företagsdomän att spara).
    const gone = await env.DB.prepare('SELECT id, norm_name, org_nr, email, website, do_not_call, outcome FROM leads WHERE id = ?').bind(Number(m[1])).first();
    let kept = 0;
    // Q.flag (EW-FAILCLOSED-b): any nej-tack value but 0 counts; it was 'Number(do_not_call) === 1', so 2 or 'ja' kept nothing.
    if (gone && (body.erasure === true || Q.flag(gone.do_not_call) || ['not_interested', 'no_contact'].includes(gone.outcome))) kept = await suppressLead(env, gone, 'erasure');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM calls WHERE lead_id = ?').bind(Number(m[1])),
      env.DB.prepare('DELETE FROM demos WHERE lead_id = ?').bind(Number(m[1])),
      env.DB.prepare('DELETE FROM leads WHERE id = ?').bind(Number(m[1])),
    ]);
    return json({ ok: true, kept });
  }
  if (path === 'blocklist' && req.method === 'GET') return json({ blocklist: await getBlocklist(env) });
  // Den varaktiga spärren (EW-SUPPRESS): visa, fyll på från optout.csv (Spärrlistan), ta bort en rad (ångra).
  if (path === 'suppress' && req.method === 'GET') return json({ suppress: await getSuppress(env) });
  if (path === 'suppress/add' && req.method === 'POST') {
    const all = Array.isArray(body.rows) ? body.rows : [];
    // Over 5 000 rows was cut at 5 000 without a word (EW-SEC-d-b): the rest were never kept. Refused whole instead.
    if (all.length > 5000) return json({ error: `För många rader på en gång (${all.length} rader). Klistra in högst 5 000 rader åt gången; inget sparades.` }, 413);
    const rows = all.map(r => (r && typeof r === 'object' ? r : {}));
    // Alla nycklar i några få batch-anrop (EW-SEC-b): ett anrop per rad gav en fråga per rad, och med testets budget på 50
    // frågor sparades inte en optout.csv med fler än ~45 rader. D1:s egen gräns är 1 000 frågor per anrop på Workers Free
    // (en batch räknas som en; developers.cloudflare.com/d1/platform/limits/, sidan från 2026-12-23); 50 är externa anrop.
    let skipped = 0;
    const want = new Map();   // kind|key -> reason: each key written once, an erasure in any row wins (EW-SEC-d)
    // A row's address that is a lead's address now also keeps that lead's org.nr (and own domains), as its Nej tack button
    // would (EW-SUPPRESS-RED): a "nej" from salongx@gmail.com gave no key at all, so the company stayed mailable unless
    // "Markera matchande" was confirmed. One query for the whole paste (few queries per call): the whole lead table, which also
    // answers which leads the paste holds (matched, below) and which website hosts more than one company uses (those
    // never become keys, EW-SEC-d-b).
    const leads = (await env.DB.prepare('SELECT id, org_nr, norm_name, email, website, do_not_call FROM leads').all()).results;
    const byMail = new Map();
    let sites = null;   // website host -> leads, built only when a matched lead has a website (CPU time)
    for (const l of leads) {
      const m = SUP.mailboxOf(l.email);
      if (m) (byMail.get(m) || byMail.set(m, []).get(m)).push(l);
    }
    const hold = new Map(), held = new Set();   // hold: every key the rows name (a bounce row too), for matched
    for (const r of rows) {
      const why = SUP.reasonOf(r && r.reason, r && r.note);
      const same = (r.email && byMail.get(SUP.mailboxOf(r.email))) || [];
      for (const l of same) held.add(l.id);
      const k = SUP.suppressKeys({ orgnr: r.orgnr, email: r.email, domain: r.domain })
        .concat(...same.map(l => SUP.suppressKeys(l, l.website ? (sites ??= SUP.siteIndex(leads)) : null))).filter((x, i, a) => a.findIndex(y => y.kind === x.kind && y.key === x.key) === i);
      for (const x of k) hold.set(x.kind + '|' + x.key, x);
      if (!why || !k.length) { skipped++; continue; }
      for (const x of k) { const id = x.kind + '|' + x.key; if (want.get(id) !== 'erasure') want.set(id, why); }
    }
    // Since EW-SUPPRESS-RED a row can give 6 keys, so a big paste ran past the test's 50-query budget half-way: 500, part of
    // the list written, and the admin then marked no company (D1's own limit is 1 000 queries per invocation on Free). A paste that can't fit in one call is refused before anything is
    // written (EW-SEC-d); 40 batches of 500 leave room for the session, the lead lookup and the count.
    if (want.size > 40 * 500) return json({ error: `För många rader på en gång (${want.size} nycklar). Klistra in högst 3 000 rader åt gången; inget sparades.` }, 413);
    const stmts = [];
    // Erasures first (EW-SEC-d-b): should a later batch fail, no erasure is lost.
    for (const why of ['erasure', 'optout']) {
      const k = [...want].filter(([, r]) => r === why).map(([id]) => { const i = id.indexOf('|'); return { kind: id.slice(0, i), key: id.slice(i + 1) }; });
      stmts.push(...SUP.suppressStmts(env.DB, k, why));
    }
    for (let i = 0; i < stmts.length; i += 500) await env.DB.batch(stmts.slice(i, i + 500));
    // Which leads this paste holds, by the same rule as the send gate and the demo page (suppressedBy) plus the leads
    // whose mailbox a row names. The admin's "Markera matchande" marks exactly these (EW-SEC-d-b: it compared addresses
    // exactly, so a Gmail nej written with other dots was not marked, and a pasted "gmail.com" marked every gmail lead).
    // After the writes (EW-SEC-d-c): this checks every lead, the dearest step, so should the Worker run out of CPU here the
    // keys are already kept. A lead already marked kontakta inte is never in matched, so it is not checked.
    const holds = SUP.suppressMatcher([...hold.values()]);
    for (const l of leads) if (!Number(l.do_not_call) && !held.has(l.id) && holds(l)) held.add(l.id);
    const matched = leads.filter(l => held.has(l.id) && !Number(l.do_not_call)).map(l => l.id);
    return json({ ok: true, rows: rows.length, keys: want.size, skipped, matched, total: Number(await env.DB.prepare('SELECT count(*) n FROM suppress').first('n')) || 0 });
  }
  if (path === 'suppress/delete' && req.method === 'POST') {
    await env.DB.prepare('DELETE FROM suppress WHERE kind = ? AND key = ?').bind(String(body.kind || ''), String(body.key || '')).run();
    return json({ ok: true });
  }
  if (path === 'outreach/trial' && req.method === 'GET') {
    const rows = (await env.DB.prepare("SELECT lead_id, kind, to_addr, subject, body, demo_slug, day, created FROM mail_log WHERE mode = 'trial' ORDER BY id").all()).results;
    return json({ mode: env.OUTREACH_MODE || 'off', rows });
  }
  // Sändkalendern (src/sendcal.js): dagens gräns, fönster och de kommande dagarna. Bara läsning.
  if (path === 'outreach/calendar' && req.method === 'GET') {
    const q = new URL(req.url).searchParams, today = SC.stockholmParts().date;
    const from = /^\d{4}-\d{2}-\d{2}$/.test(q.get('from') || '') ? q.get('from') : today;
    const days = Math.min(120, Math.max(1, Number(q.get('days')) || 30));
    const st = await loadOutreachSettings(env);
    const plan = SC.planSlots(from, SC.dayLimit(from, st), null, st);
    return json({ today, from, settings: st, days: SC.calendar(from, days, st), slots: plan, nextSendDay: SC.dayLimit(from, st) ? from : SC.nextSendDay(from, st) });
  }
  // Paus, återstart och nödstopp (S4). Återstart nollställer räkningen för automatisk paus.
  // Nothing saved after repeated races (SETTINGS_BUSY): say so, never a blind write.
  const settingsBusy = e => e && e.code === 'SETTINGS_BUSY' ? json({ error: 'Inställningarna ändrades samtidigt av något annat, så inget sparades. Försök igen.' }, 409) : null;
  if ((m = path.match(/^outreach\/(pause|resume|stop)$/)) && req.method === 'POST') {
    try {
      if (m[1] === 'resume') await saveOutreachSettings(env, { paused: false, emergencyStop: false, pauseReason: null });
      else await saveOutreachSettings(env, m[1] === 'stop' ? STOP_PATCH : { paused: true, pauseReason: 'pausat i admin' });   // the stop always lands
    } catch (e) { const r = settingsBusy(e); if (r) return r; throw e; }
    if (m[1] === 'resume') await env.DB.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('outreach_resumed_at', datetime('now'))").run();
    await logEvent(env, null, 'admin_' + m[1], null, null).run();
    return json({ ok: true, settings: await loadOutreachSettings(env) });
  }
  // Inställningar från Utskick-fliken (S3 del 2): bara de nycklar cleanSettingsPatch godkänner, med kontroll.
  if (path === 'outreach/settings' && req.method === 'POST') {
    // An unreadable row gives {} to check against; the save itself starts from the hold (saveOutreachSettings).
    const c = SC.cleanSettingsPatch(body, (await settingsRow(env)) || {});
    if (!c.ok) return json({ error: c.errors.join(' ') }, 400);
    try { await saveOutreachSettings(env, c.patch); } catch (e) { const r = settingsBusy(e); if (r) return r; throw e; }
    await logEvent(env, null, 'admin_settings', null, Object.keys(c.patch).join(', ')).run();
    return json({ ok: true, settings: await loadOutreachSettings(env) });
  }
  // Utskick-fliken (S3): allt fliken visar i ett anrop. Bara läsning.
  if (path === 'outreach/overview' && req.method === 'GET') return json(await outreachOverview(env));
  // Nattens påfyllning (E7): läget och inställningarna. Bara läsning.
  if (path === 'outreach/refill' && req.method === 'GET') {
    return json({ state: await refillState(env), settings: R.refillSettings((await loadOutreachSettings(env)).refill), scb: !!env.SCB_API_KEY, google: !!env.GOOGLE_MAPS_KEY });
  }
  // Kön (S2): en dags rader och de senaste händelserna. Bara läsning.
  if (path === 'outreach/queue' && req.method === 'GET') {
    const q = new URL(req.url).searchParams, day = /^\d{4}-\d{2}-\d{2}$/.test(q.get('day') || '') ? q.get('day') : SC.stockholmParts().date;
    const rows = (await env.DB.prepare('SELECT q.id, q.lead_id, l.name, l.kind, q.step, q.day, q.planned_at, q.status, q.reason, q.sent_at FROM outreach_queue q LEFT JOIN leads l ON l.id = q.lead_id WHERE q.day = ? ORDER BY q.planned_at, q.id').bind(day).all()).results;
    const events = (await env.DB.prepare('SELECT lead_id, kind, step, detail, at FROM outreach_events ORDER BY id DESC LIMIT 100').all()).results;
    return json({ mode: env.OUTREACH_MODE || 'off', day, limit: SC.dayLimit(day, await loadOutreachSettings(env)), rows, events });
  }
  if (path === 'blocklist/delete' && req.method === 'POST') {
    await env.DB.prepare('DELETE FROM blocklist WHERE pattern = ? AND kind = ?').bind(String(body.pattern || ''), String(body.kind || '')).run();
    return json({ ok: true });
  }
  if (path === 'export.csv' && req.method === 'GET') return exportCsv(env);
  if (path.startsWith('google/')) return googleApi(req, env, path.slice(7), body);
  // SCB: en sida i taget (se src/scb.js). Webbläsaren skickar nextCursor tillbaka tills hasMore är false.
  if ((m = path.match(/^leads\/(\d+)\/demo$/)) && req.method === 'POST') return json(await createDemo(req, env, Number(m[1])));
  if (path === 'scb/status' && req.method === 'GET') return json({ configured: !!env.SCB_API_KEY });
  if (path === 'scb/page' && req.method === 'POST') {
    const r = await scbPage(env, body, { nameKey: gkey, fetch: netOf(env) });
    if (r.added) await flagSharedNames(env);
    return json(r);
  }
  return json({ error: 'Finns inte.' }, 404);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    const isAdminPath = p === '/admin' || p.startsWith('/admin/');
    const isApi = p.startsWith('/api/');
    if (p.startsWith('/demo/')) {
      try { return await demoPage(req, env, p); } catch (e) { console.error(e); return new Response('Något gick fel på servern.', { status: 500 }); }
    }
    if (!isAdminPath && !isApi) return env.ASSETS.fetch(req);
    env = { ...env, NET: netBudget() };   // this request's external fetches, counted (EW-D1-BUDGET: Workers Free allows 50)

    if (p === '/api/hit') {
      if (req.method === 'POST' && env.DB && hitAllowed(clientIp(req))) {
        const text = (await readCapped(req, 4096).catch(() => null)) || '';   // ett besök är under 300 byte
        ctx.waitUntil(ensureSchema(env).then(() => recordHit(req, env, text)).catch(() => { /* statistik får aldrig störa sidan */ }));
      }
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    }
    if (!env.DB) return isApi ? json({ error: 'Databasen är inte kopplad.' }, 503) : setupPage('Databasen är inte kopplad till Workern än. Se README.md, avsnittet "Adminpanelen".');
    if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 12) {
      return isApi ? json({ error: 'Lösenord saknas.' }, 503) : setupPage('Lägg in hemligheten ADMIN_PASSWORD (minst 12 tecken) i Cloudflare. Se README.md, avsnittet "Adminpanelen".');
    }
    try {
      await ensureSchema(env);
      if (p === '/admin/login' && req.method === 'POST') return await login(req, env);   // await: a D1 fault here gets the plain 500 below, not a thrown Worker (EW-TESTGAP)
      if (p === '/admin/logout' && req.method === 'POST') {
        if (!sameOrigin(req)) return new Response('Ogiltig förfrågan.', { status: 403, headers: { 'cache-control': 'no-store' } });   // EW-SEC: ingen utloggning från andra sidor
        return new Response(null, { status: 303, headers: { location: '/admin', 'set-cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` } });
      }
      // Beställningsformulären (offentligt, bara POST). Ersätter Formspree.
      if (p === '/api/order') {
        if (req.method !== 'POST') return json({ error: 'Finns inte.' }, 405, { allow: 'POST' });
        return await receiveOrder(req, env);
      }
      // Läs-API för Atlas timkoll: antal nya beställningar, inga namn eller adresser (samma STATS_TOKEN som nedan).
      if (p === '/api/stats/orders' && req.method === 'GET') {
        const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
        if (!env.STATS_TOKEN || env.STATS_TOKEN.length < 24) return json({ error: 'Finns inte.' }, 404);
        if (!safeEqual(tok, env.STATS_TOKEN)) return json({ error: 'Fel nyckel.' }, 401);
        const r = await env.DB.prepare("SELECT COUNT(*) AS total, SUM(status = 'ny') AS fresh, MAX(created) AS newest FROM orders").first();
        return json({ total: r.total || 0, new: r.fresh || 0, newest: r.newest || null });
      }
      // Nya beställningar i sin helhet, så att Atlas kan bygga kundens sida (ew-deliver) utan Formspree-mejlet som
      // försvann med det egna formuläret (18 dec). Bara status 'ny', bara med STATS_TOKEN, max 20. Atlas, 2026-12-19.
      if (p === '/api/stats/orders/new' && req.method === 'GET') {
        const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
        if (!env.STATS_TOKEN || env.STATS_TOKEN.length < 24) return json({ error: 'Finns inte.' }, 404);
        if (!safeEqual(tok, env.STATS_TOKEN)) return json({ error: 'Fel nyckel.' }, 401);
        const rows = (await env.DB.prepare("SELECT id, created, company, email, phone, package, fields, status FROM orders WHERE status = 'ny' ORDER BY id LIMIT 20").all()).results;
        return json({ orders: rows.map(ORD.orderRow) }, 200, { 'cache-control': 'no-store' });
      }
      // Läs-API för Atlas veckorapport (S4/S7): bara med STATS_TOKEN (Cloudflare-hemlighet), bara siffror, inga adresser.
      if (p === '/api/stats/outreach' && req.method === 'GET') {
        const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
        if (!env.STATS_TOKEN || env.STATS_TOKEN.length < 24) return json({ error: 'Finns inte.' }, 404);
        if (!safeEqual(tok, env.STATS_TOKEN)) return json({ error: 'Fel nyckel.' }, 401);
        const days = Math.min(400, Math.max(1, Number(url.searchParams.get('days')) || 30));
        const rows = (await env.DB.prepare(`SELECT e.kind, e.step, e.at, l.kind AS industry, l.area AS kommun FROM outreach_events e LEFT JOIN leads l ON l.id = e.lead_id
          WHERE e.at >= datetime('now', ?)`).bind(`-${days} days`).all()).results.map(r => {
            const t = SC.stockholmParts(new Date(String(r.at).replace(' ', 'T') + 'Z'));
            return { kind: r.kind, step: r.step, industry: r.industry, kommun: r.kommun, day: t.date, hour: t.time.slice(0, 2), weekday: SC.weekday(t.date) };
          });
        const st = await loadOutreachSettings(env);
        return json({ days, settings: { paused: st.paused, pauseReason: st.pauseReason || null, emergencyStop: st.emergencyStop, launchLevel: st.launchLevel, dailyMax: st.dailyMax },
          todayLimit: SC.dayLimit(SC.stockholmParts().date, st), refill: await refillState(env), ...S.summarize(rows) });
      }
      // Handskickade mejl (H1): veckans urval till Atlas (GET) och "skickat"/"borttaget"/"har hemsida" tillbaka (POST). STATS_TOKEN.
      if (p === '/api/stats/handsend' || p === '/api/stats/handsend/demo' || /^\/api\/stats\/handsend\/\d+\/(sent|drop|hassite)$/.test(p)) {
        const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
        if (!env.STATS_TOKEN || env.STATS_TOKEN.length < 24) return json({ error: 'Finns inte.' }, 404);
        if (!safeEqual(tok, env.STATS_TOKEN)) return json({ error: 'Fel nyckel.' }, 401);
        if (p === '/api/stats/handsend') {
          if (req.method !== 'GET') return json({ error: 'Finns inte.' }, 405, { allow: 'GET' });
          const n = Math.min(HANDSEND_MAX, Math.max(1, Number(url.searchParams.get('n')) || 5));
          return json(await handsendPicks(env, n, env.SITE_URL || url.origin, netOf(env), url.searchParams.get('unchecked') === '1'));
        }
        if (req.method !== 'POST') return json({ error: 'Finns inte.' }, 405, { allow: 'POST' });
        if (p === '/api/stats/handsend/demo') {
          const again = await demoAgain(env, await req.json().catch(() => ({})), env.SITE_URL || url.origin);
          return json(again.body, again.status);
        }
        const [, id, what] = p.match(/^\/api\/stats\/handsend\/(\d+)\/(sent|drop|hassite)$/);
        const r = await handsendMark(env, Number(id), what);
        return json(r.body, r.status);
      }
      const authed = await isAdmin(req, env);
      if (isApi) {
        if (!p.startsWith('/api/admin/')) return json({ error: 'Finns inte.' }, 404);
        if (!authed) return json({ error: 'Inte inloggad.' }, 401);
        return await api(req, env, p.slice('/api/admin/'.length));
      }
      if (p !== '/admin') return Response.redirect(new URL('/admin', url).href, 302);
      const nonce = newNonce();
      return authed ? htmlPage(ADMIN_HTML, nonce) : htmlPage(LOGIN_HTML.replace('<!--MSG-->', ''), nonce);
    } catch (e) {
      console.error(e);
      if (e instanceof HttpError || e instanceof ScbError) return json({ error: e.message }, e.status);
      if (isNetLimit(e)) return json({ error: 'För många anrop utåt i en körning. Det som hann bli klart är sparat; försök igen.' }, 503);
      return isApi ? json({ error: 'Något gick fel på servern.' }, 500) : new Response('Något gick fel på servern.', { status: 500 });
    }
  },

  // Körs en gång per natt: gamla salter raderas så att besökar-ID inte kan kopplas ihop mellan dagar,
  // och inaktiva salonger i säljlistan gallras efter 6 månader (se RETENTION_SQL i leads.js).
  async scheduled(event, env) {
    if (!env.DB) return;
    // One budget of external fetches for the whole invocation (EW-D1-BUDGET): the send tick takes what it needs first,
    // the night refill gets the rest. Workers Free allows 50 subrequests per invocation; NET_BUDGET keeps 10 spare.
    env = { ...env, NET: netBudget() };
    await ensureSchema(env);
    if (event && event.cron === '*/5 * * * *') {
      if (env.OUTREACH_ENGINE !== 'nightly') { try { await outreachTick(env, new Date(event.scheduledTime || Date.now())); } catch (e) { console.error('outreach tick', e); } }
      try { await refillTick(env, new Date(event.scheduledTime || Date.now())); } catch (e) { console.error('lead refill', e); }
      return;
    }
    // Nej tack: efter en dag finns bara den varaktiga spärren kvar, inte lead-raden (EW-NEJ-MINIMAL, se pruneOptedOut).
    // Före nattbatchen, så att mejlloggen, kön och demosidan för de raderade raderna städas samma natt.
    // Fel här stoppar inte resten av nattens gallring; spärren läses igen nedan och felar då som förut (fail closed).
    let supp = null;
    try { supp = await getSuppress(env); await SUP.pruneOptedOut(env.DB, supp); } catch (e) { console.error('nej tack prune', e); }
    await env.DB.batch([
      env.DB.prepare('DELETE FROM salts WHERE day < ?').bind(daysAgo(1)),
      env.DB.prepare('DELETE FROM hits WHERE day < ?').bind(daysAgo(400)),
      env.DB.prepare('DELETE FROM login_fail WHERE ts < ?').bind(Date.now() - 86400000),
      ...L.RETENTION_SQL.map(sql => env.DB.prepare(sql)),
      // A deleted lead takes its outreach rows with it (privacy page: no answer = deleted after 6 months). Events keep only
      // kind/step/time for the weekly numbers. A company found again in SCB later is a new lead (AUTOINCREMENT ids): one
      // fresh first mail, as Oliver asked on 2026-12-18 ("a fresh new one 6 months later").
      ...OUTREACH_ORPHANS_SQL.map(sql => env.DB.prepare(sql)),
      env.DB.prepare(`DELETE FROM demos WHERE NOT (${DEMO_FRESH}) OR lead_id NOT IN (SELECT id FROM leads) OR ${DEMO_REFUSED}`),
      env.DB.prepare(DEMO_HITS_CLEANUP_SQL),
      env.DB.prepare(ORD.ORDERS_RETENTION_SQL),
    ]);
    // Demosidor för företag på den varaktiga spärren som SQL-jämförelsen ovan inte ser (underdomän, hemsida, org.nr i
    // annan form): samma kontroll som demoPage, så att namn och ort inte ligger kvar i upp till 30 dagar (EW-SEC-b).
    if (!supp) supp = await getSuppress(env);
    if (supp.length) {
      const kept = (await env.DB.prepare('SELECT d.slug, l.org_nr, l.email, l.website FROM demos d JOIN leads l ON l.id = d.lead_id').all()).results;
      const held = SUP.suppressMatcher(supp);   // one lookup for all demos (EW-SEC-d-c: built per demo it cost demos x keys)
      const gone = kept.filter(r => held(r)).map(r => env.DB.prepare('DELETE FROM demos WHERE slug = ?').bind(r.slug));
      for (let i = 0; i < gone.length; i += 500) await env.DB.batch(gone.slice(i, i + 500));
    }
    // Det gamla nattutskicket (en påminnelse, 03:17) körs bara med OUTREACH_ENGINE=nightly; annars sköter 5-minutersjobbet allt.
    if (env.OUTREACH_ENGINE === 'nightly') {
      if (env.OUTREACH_MODE === 'live') { try { await outreachLive(env); } catch (e) { console.error('outreach live', e); } }
      else { try { await outreachTrial(env); } catch (e) { console.error('outreach trial', e); } } // Trial: loggar bara, skickar inget
    }
    // Engångsrensning av samtalslistan (se STOP_CALLS_SQL i leads.js).
    if (stockholmDay() >= L.STOP_CALLS_FROM && !(await env.DB.prepare("SELECT v FROM meta WHERE k = 'call_list_emptied'").first())) {
      await env.DB.batch(L.STOP_CALLS_SQL.map(sql => env.DB.prepare(sql)));
    }
  },
};
