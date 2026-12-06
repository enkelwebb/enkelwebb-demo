// Enkel Webb – Worker för /admin (inloggning, säljlista, statistik) och /api/hit (besöksstatistik).
// Allt annat serveras som statiska filer direkt av Cloudflare.

import ADMIN_HTML from './admin.html';
import LOGIN_HTML from './login.html';
import * as L from './leads.js';

const COOKIE = '__Host-ew_admin';
const SESSION_DAYS = 30;
const PRICES = { grund: 3000, premium: 5000, 'grund+pub': 3500, 'premium+pub': 5500 };
const WRONG_REASONS = ['not_hair', 'chain', 'has_site', 'wrong_phone', 'closed', 'duplicate', 'other'];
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
  `CREATE TABLE IF NOT EXISTS hits (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, day TEXT, path TEXT, ref TEXT, country TEXT, device TEXT, vid TEXT, ev TEXT)`,
  `CREATE INDEX IF NOT EXISTS hits_day ON hits(day)`,
  `CREATE TABLE IF NOT EXISTS salts (day TEXT PRIMARY KEY, salt TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS login_fail (ip TEXT, ts INTEGER)`,
];
let schemaReady = null;
function ensureSchema(env) {
  if (!schemaReady) schemaReady = env.DB.batch(SCHEMA.map(s => env.DB.prepare(s))).catch(e => { schemaReady = null; throw e; });
  return schemaReady;
}

// ── Hjälpfunktioner ─────────────────────────────────────────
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
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', ...extra } });
}
function getCookie(req, name) {
  const c = req.headers.get('cookie') || '';
  for (const part of c.split(/;\s*/)) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1); }
  return null;
}
function clientIp(req) { return req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || '0.0.0.0'; }

function htmlPage(body, nonce, status = 200, extraHeaders = {}) {
  const csp = [
    "default-src 'self'", `script-src 'nonce-${nonce}'`, "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com", "img-src 'self' data:",
    "connect-src 'self' https://overpass-api.de https://overpass.private.coffee",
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
  const ipHash = (await sha256('ew-login|' + clientIp(req))).slice(0, 24);
  const since = Date.now() - 15 * 60000;
  const fails = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_fail WHERE ip = ? AND ts > ?').bind(ipHash, since).first('n');
  if (fails >= 8) return page('För många försök. Vänta 15 minuter och försök igen.');
  const form = await req.formData().catch(() => null);
  const pw = String(form?.get('password') || '');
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

async function visitorStats(env, days) {
  const from = daysAgo(days - 1);
  const q = (sql, ...b) => env.DB.prepare(sql).bind(...b).all().then(r => r.results);
  const [daily, pages, refs, devices, countries, events, totals] = await Promise.all([
    q(`SELECT day, SUM(ev='pv') AS pv, COUNT(DISTINCT CASE WHEN ev='pv' THEN vid END) AS uv FROM hits WHERE day >= ? GROUP BY day ORDER BY day`, from),
    q(`SELECT path, COUNT(*) AS n, COUNT(DISTINCT vid) AS uv FROM hits WHERE day >= ? AND ev='pv' GROUP BY path ORDER BY n DESC LIMIT 12`, from),
    q(`SELECT ref, COUNT(DISTINCT vid) AS n FROM hits WHERE day >= ? AND ev='pv' AND ref != '' GROUP BY ref ORDER BY n DESC LIMIT 10`, from),
    q(`SELECT device, COUNT(DISTINCT vid) AS n FROM hits WHERE day >= ? AND ev='pv' GROUP BY device ORDER BY n DESC`, from),
    q(`SELECT country, COUNT(DISTINCT vid) AS n FROM hits WHERE day >= ? AND ev='pv' GROUP BY country ORDER BY n DESC LIMIT 8`, from),
    q(`SELECT ev, COUNT(*) AS n FROM hits WHERE day >= ? AND ev != 'pv' GROUP BY ev`, from),
    q(`SELECT SUM(ev='pv') AS pv, COUNT(DISTINCT day || vid) AS uv FROM hits WHERE day >= ? AND ev='pv'`, from),
  ]);
  const byDay = Object.fromEntries(daily.map(r => [r.day, r]));
  const series = [];
  for (let i = days - 1; i >= 0; i--) { const day = daysAgo(i); series.push({ day, pv: byDay[day]?.pv || 0, uv: byDay[day]?.uv || 0 }); }
  return { days, series, pages, refs, devices, countries, events: Object.fromEntries(events.map(e => [e.ev, e.n])), totals: totals[0] || { pv: 0, uv: 0 } };
}

// ── Säljlistan ──────────────────────────────────────────────
async function getBlocklist(env) {
  return (await env.DB.prepare('SELECT pattern, kind, note, added_at FROM blocklist ORDER BY added_at DESC').all()).results;
}

const LEAD_COLS = `id, source, name, phone, phone_display, email, website, facebook, instagram, street, postcode, city, area, lat, lon,
  kind, chain, chain_reason, unsure, web_status, web_url, web_info, web_checked_at, has_bokadirekt, bokadirekt_url, score, why,
  reviewed, answered, interested, email_ok, ordered, package, do_not_call, wrong_reason, notes, follow_up, attempts, last_call, created_at, updated_at`;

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
  const block = await getBlocklist(env);
  let added = 0, chains = 0, existing = 0, invalid = 0;
  const stmts = [];
  for (const raw of incoming) {
    const l = L.cleanIncoming(raw, area);
    if (!l) { invalid++; continue; }
    const j = L.judgeLead(l, block);
    if (j.chain) chains++;
    const { score, why } = L.scoreLead({ ...l, ...j, web_status: 'unchecked' });
    stmts.push(env.DB.prepare(`INSERT INTO leads (source, source_id, name, norm_name, phone, phone_display, email, website, facebook, instagram,
        street, postcode, city, area, lat, lon, kind, brand, chain, chain_reason, unsure, score, why)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(source, source_id) DO UPDATE SET
        phone = COALESCE(leads.phone, excluded.phone), phone_display = COALESCE(leads.phone_display, excluded.phone_display),
        website = COALESCE(leads.website, excluded.website), facebook = COALESCE(leads.facebook, excluded.facebook),
        instagram = COALESCE(leads.instagram, excluded.instagram), street = COALESCE(leads.street, excluded.street),
        postcode = COALESCE(leads.postcode, excluded.postcode), lat = excluded.lat, lon = excluded.lon`)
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
  return { received: incoming.length, added, existing, chains, invalid };
}

// Samma namn på tre eller fler orter: troligen en kedja. Markeras som osäker, inte borttagen.
async function flagSharedNames(env) {
  await env.DB.prepare(`UPDATE leads SET unsure = 'Samma namn finns på flera orter – kan vara en kedja'
    WHERE unsure IS NULL AND chain = 0 AND norm_name IN (
      SELECT norm_name FROM leads GROUP BY norm_name HAVING COUNT(DISTINCT COALESCE(city, area)) >= 3)`).run();
}

async function verifyLeads(env, ids, limit) {
  const rows = ids && ids.length
    ? (await env.DB.prepare(`SELECT * FROM leads WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results
    : (await env.DB.prepare('SELECT * FROM leads WHERE web_checked_at IS NULL AND chain = 0 ORDER BY id LIMIT ?').bind(limit).all()).results;
  const block = await getBlocklist(env);
  const blockHosts = new Set(block.filter(b => b.kind === 'domain').map(b => b.pattern));
  await Promise.all(rows.map(async row => {
    let r;
    try { r = await L.checkLead(row, fetch); } catch (e) { r = { web_status: 'unchecked', info: { error: String(e).slice(0, 80) } }; }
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
  }));
  const remaining = await env.DB.prepare('SELECT COUNT(*) AS n FROM leads WHERE web_checked_at IS NULL AND chain = 0').first('n');
  return { checked: rows.length, remaining };
}

const EDITABLE = {
  reviewed: 'bool', answered: 'bool', interested: 'bool', email_ok: 'bool', ordered: 'bool', do_not_call: 'bool', chain: 'bool',
  has_bokadirekt: 'tri', package: 'pkg', wrong_reason: 'wrong', notes: 'text', follow_up: 'date', email: 'email',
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
    else if (type === 'date') v = /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null;
    else if (type === 'email') v = /^[^\s@]{1,64}@[^\s@]{1,120}\.[a-z]{2,}$/i.test(v || '') ? String(v).trim() : null;
    else if (type === 'url') v = L.fixUrl(v);
    else if (type === 'phone') { v = L.normPhone(v); sets.push('phone_display = ?'); vals.push(v ? L.fmtPhone(v) : null); }
    else if (type === 'name') { v = String(v || '').trim().slice(0, 120); if (!v) continue; sets.push('norm_name = ?'); vals.push(L.normName(v)); }
    else if (type === 'short') v = String(v || '').trim().slice(0, 120) || null;
    else v = String(v || '').slice(0, 4000) || null;
    sets.push(`${k} = ?`); vals.push(v);
  }
  if (body.chain === false || body.chain === 0) { sets.push('chain_reason = NULL'); }
  if ('website' in body) { sets.push('web_checked_at = NULL', "web_status = 'unchecked'"); }
  if (!sets.length) return json({ error: 'Inget att spara.' }, 400);
  sets.push("updated_at = datetime('now')");
  await env.DB.prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();

  // Lärdomar till verktyget: kedjor hamnar i spärrlistan och slår igenom på andra poster.
  if (body.wrong_reason === 'chain' || body.chain === true || body.chain === 1) {
    await env.DB.prepare('INSERT OR IGNORE INTO blocklist (pattern, kind, note) VALUES (?, ?, ?)').bind(lead.norm_name, 'name', lead.name).run();
    if (lead.web_host) await env.DB.prepare('INSERT OR IGNORE INTO blocklist (pattern, kind, note) VALUES (?, ?, ?)').bind(lead.web_host, 'domain', lead.name).run();
    await env.DB.prepare(`UPDATE leads SET chain = 1, chain_reason = 'Markerad som kedja av dig', score = 0
      WHERE (norm_name = ? OR (web_host IS NOT NULL AND web_host = ?)) AND ordered = 0`).bind(lead.norm_name, lead.web_host || '').run();
  }
  if ('website' in body && L.fixUrl(body.website)) await verifyLeads(env, [id], 1);
  return json({ lead: await rescore(env, id) });
}

async function logCall(env, id, body) {
  const result = ['no_answer', 'answered', 'busy', 'voicemail'].includes(body.result) ? body.result : null;
  if (!result) return json({ error: 'Okänt resultat.' }, 400);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO calls (lead_id, result) VALUES (?, ?)').bind(id, result),
    env.DB.prepare(`UPDATE leads SET attempts = attempts + 1, last_call = datetime('now'), reviewed = 1,
      answered = CASE WHEN ? = 'answered' THEN 1 ELSE answered END, updated_at = datetime('now') WHERE id = ?`).bind(result, id),
  ]);
  return json({ lead: await env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads WHERE id = ?`).bind(id).first() });
}

async function summary(env, days) {
  const one = (sql, ...b) => env.DB.prepare(sql).bind(...b).first();
  const all = (sql, ...b) => env.DB.prepare(sql).bind(...b).all().then(r => r.results);
  const today = stockholmDay();
  const [counts, orders, byWeb, wrongBy, byArea, callsDaily, visitors] = await Promise.all([
    one(`SELECT COUNT(*) AS total, SUM(chain) AS chains,
        SUM(chain = 0 AND wrong_reason IS NULL AND do_not_call = 0 AND ordered = 0 AND attempts = 0 AND score >= 60 AND phone IS NOT NULL) AS to_call,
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
  return /[;"\n\r]/.test(s) || /^[=+\-@]/.test(s) ? '"' + (/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"' : s;
}
async function exportCsv(env) {
  const rows = (await env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads ORDER BY area, name`).all()).results;
  const cols = ['id', 'name', 'phone_display', 'email', 'street', 'postcode', 'city', 'area', 'kind', 'web_status', 'web_url', 'has_bokadirekt',
    'bokadirekt_url', 'chain', 'chain_reason', 'unsure', 'score', 'why', 'reviewed', 'attempts', 'last_call', 'answered', 'interested',
    'email_ok', 'ordered', 'package', 'do_not_call', 'wrong_reason', 'follow_up', 'notes', 'source', 'created_at'];
  const lines = [cols.join(';'), ...rows.map(r => cols.map(c => csvCell(r[c])).join(';'))];
  return new Response('﻿' + lines.join('\r\n'), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="salonger-${stockholmDay()}.csv"`, 'cache-control': 'no-store' },
  });
}

async function api(req, env, path) {
  if (req.method !== 'GET') {
    if (!sameOrigin(req) || req.headers.get('x-ew') !== '1') return json({ error: 'Ogiltig förfrågan.' }, 403);
  }
  const url = new URL(req.url);
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  let m;
  if (path === 'summary' && req.method === 'GET') {
    const days = [7, 30, 90].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30;
    return json(await summary(env, days));
  }
  if (path === 'visitors' && req.method === 'GET') {
    const days = [7, 30, 90, 365].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30;
    return json(await visitorStats(env, days));
  }
  if (path === 'leads' && req.method === 'GET') {
    const rows = (await env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads ORDER BY score DESC, id LIMIT 5000`).all()).results;
    return json({ leads: rows, today: stockholmDay() });
  }
  if (path === 'leads' && req.method === 'POST') {
    const l = L.cleanIncoming({ ...body, source: 'manual' }, body.city);
    if (!l) return json({ error: 'Namn saknas.' }, 400);
    const r = await importLeads(env, { area: body.city || 'Manuellt tillagda', leads: [{ ...body, source: 'manual', source_id: l.source_id }] });
    const id = await env.DB.prepare('SELECT id FROM leads WHERE source = ? AND source_id = ?').bind('manual', l.source_id).first('id');
    if (id) await verifyLeads(env, [id], 1);
    return json({ ...r, lead: id ? await env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads WHERE id = ?`).bind(id).first() : null });
  }
  if (path === 'import' && req.method === 'POST') return json(await importLeads(env, body));
  if (path === 'verify' && req.method === 'POST') {
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isInteger).slice(0, 5) : null;
    return json(await verifyLeads(env, ids, Math.min(Math.max(Number(body.limit) || 4, 1), 5)));
  }
  if ((m = path.match(/^leads\/(\d+)$/)) && req.method === 'POST') return updateLead(env, Number(m[1]), body);
  if ((m = path.match(/^leads\/(\d+)\/call$/)) && req.method === 'POST') return logCall(env, Number(m[1]), body);
  if ((m = path.match(/^leads\/(\d+)\/recheck$/)) && req.method === 'POST') {
    await env.DB.prepare('UPDATE leads SET web_checked_at = NULL WHERE id = ?').bind(Number(m[1])).run();
    await verifyLeads(env, [Number(m[1])], 1);
    return json({ lead: await rescore(env, Number(m[1])) });
  }
  if ((m = path.match(/^leads\/(\d+)\/delete$/)) && req.method === 'POST') {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM calls WHERE lead_id = ?').bind(Number(m[1])),
      env.DB.prepare('DELETE FROM leads WHERE id = ?').bind(Number(m[1])),
    ]);
    return json({ ok: true });
  }
  if (path === 'blocklist' && req.method === 'GET') return json({ blocklist: await getBlocklist(env) });
  if (path === 'blocklist/delete' && req.method === 'POST') {
    await env.DB.prepare('DELETE FROM blocklist WHERE pattern = ? AND kind = ?').bind(String(body.pattern || ''), String(body.kind || '')).run();
    return json({ ok: true });
  }
  if (path === 'export.csv' && req.method === 'GET') return exportCsv(env);
  return json({ error: 'Finns inte.' }, 404);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    const isAdminPath = p === '/admin' || p.startsWith('/admin/');
    const isApi = p.startsWith('/api/');
    if (!isAdminPath && !isApi) return env.ASSETS.fetch(req);

    if (p === '/api/hit') {
      if (req.method === 'POST' && env.DB) {
        const text = await req.text().catch(() => '');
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
      if (p === '/admin/login' && req.method === 'POST') return login(req, env);
      if (p === '/admin/logout' && req.method === 'POST') {
        return new Response(null, { status: 303, headers: { location: '/admin', 'set-cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` } });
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
      return isApi ? json({ error: 'Något gick fel på servern.' }, 500) : new Response('Något gick fel på servern.', { status: 500 });
    }
  },

  // Körs en gång per natt: gamla salter raderas så att besökar-ID inte kan kopplas ihop mellan dagar.
  async scheduled(event, env) {
    if (!env.DB) return;
    await ensureSchema(env);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM salts WHERE day < ?').bind(daysAgo(1)),
      env.DB.prepare('DELETE FROM hits WHERE day < ?').bind(daysAgo(400)),
      env.DB.prepare('DELETE FROM login_fail WHERE ts < ?').bind(Date.now() - 86400000),
    ]);
  },
};
