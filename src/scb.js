// SCB (Företagsregistret) – hämtar EN sida juridiska enheter för en SNI-kod, filtrerar i minnet och sparar bara
// de salonger som får ringas: AB/HB/KB, öppna, rätt kommun, utan reklam-/e-postspärr, 1–9 anställda, inte kedja.
// Enskild firma (personnummer) och allt annat som filtreras bort sparas aldrig, inte ens tillfälligt.
// Webbläsaren loopar över sidorna (nextCursor) med en förloppsindikator, som hemsidekontrollen gör.
// Nyckeln ligger som Cloudflare-hemlighet SCB_API_KEY. SCB_API_BASE kan pekas om (tester, wrangler dev).
// Fält och sökvägar enligt SCB:s OpenAPI-fil (apiafr.scb.se/swagger/v1/swagger.json, läst 2026-12-16).

import * as L from './leads.js';
import { suppressMatcher } from './suppress.js';
import { isNetLimit } from './netbudget.js';

// retry = a passing failure (no answer, a 5xx, an answer cut off or unreadable): the nightly refill tries again in
// 15 minutes instead of stopping for the night. Key, request and 429 errors stop at once, as before.
export class ScbError extends Error { constructor(status, msg, retry = false) { super(msg); this.status = status; this.retry = retry; } }
// The error's kind (TimeoutError, AbortError, TypeError), never its text: tells a 30 s timeout apart from a reset.
const errName = e => String((e && e.name) || 'okänt').replace(/[^A-Za-z]/g, '').slice(0, 30) || 'okänt';

export const SCB_NICHES = { '96210': 'Frisörer', '96220': 'Skönhetsvård', '43210': 'Elinstallationer', '43221': 'VVS-arbeten', '43341': 'Måleriarbeten' };
export const PAGE_SIZE = 1000;
const MAX_PARAMS = 90; // D1 tillåter högst 100 bundna värden per fråga
const CODE_TTL = 24 * 3600 * 1000;

// Kodtabellerna ändras sällan: hämtas en gång per dygn och Worker-instans.
let codeCache = null;
export function resetCodeCache() { codeCache = null; }

// Storleksklasser vars text bara innehåller tal mellan 1 och 9 ("1-4 anställda", "5-9 anställda").
// [assumption] att klartexten ser ut så; stäms av i första testfrågan. Hittas ingen klass filtreras inte på storlek.
export function smallSizeClasses(table) {
  return (Array.isArray(table) ? table : []).filter(r => {
    const nums = (String(r.klartext || '').match(/\d+/g) || []).map(Number);
    return nums.length > 0 && Math.min(...nums) >= 1 && Math.max(...nums) <= 9;
  }).map(r => String(r.kod));
}
export function abhbkbCodes(table) {
  return (Array.isArray(table) ? table : []).filter(r => /aktiebolag|handelsbolag|kommanditbolag/i.test(String(r.klartext || ''))).map(r => String(r.kod));
}

async function scbGet(env, fetchFn, path) {
  let res;
  try {
    res = await fetchFn((env.SCB_API_BASE || 'https://apiafr.scb.se/v1') + path, {
      headers: { 'X-API-Key': env.SCB_API_KEY, accept: 'application/json' }, signal: AbortSignal.timeout(30000),
    });
  } catch (e) { if (isNetLimit(e)) throw e; throw new ScbError(502, 'Kunde inte nå SCB. Försök igen.', true); }   // EW-D1-BUDGET
  if (res.status === 401) throw new ScbError(502, 'SCB godkände inte nyckeln. Kontrollera SCB_API_KEY i Cloudflare.');
  if (res.status === 403) throw new ScbError(502, 'SCB säger att nyckeln inte får använda API:t (villkoren godkända?).');
  if (res.status === 429) throw new ScbError(429, 'SCB säger att det blev för många anrop. Vänta en minut och fortsätt.');
  if (!res.ok) throw new ScbError(502, 'SCB svarade med fel ' + res.status + '. Försök igen om en stund.', res.status >= 500);
  return readScbJson(res);
}

// SCB's answer as JSON. When it isn't JSON, the error says what came instead (status, type, size, first character),
// never the text itself: a register page can hold sole traders' personal identity numbers.
// (2026-12-22: the first night on electricians stopped with only 'svar som inte gick att läsa'.)
export async function readScbJson(res) {
  let text;
  try { text = await res.text(); } catch (e) { throw new ScbError(502, 'SCB:s svar bröts innan det kom fram (status ' + res.status + ', ' + errName(e) + ').', true); }
  try { return JSON.parse(text); } catch {
    const type = String(res.headers.get('content-type') || 'okänd typ').split(';')[0].trim().slice(0, 40);
    const first = text.trimStart().charAt(0);
    const kind = !first ? 'tomt' : first === '<' ? 'HTML' : (first === '{' || first === '[') ? 'avbruten JSON' : 'okänt format';
    throw new ScbError(502, `SCB skickade ett svar som inte gick att läsa (status ${res.status}, ${type}, ${text.length} tecken, ${kind}).`, true);
  }
}

async function codes(env, fetchFn) {
  if (codeCache && Date.now() - codeCache.at < CODE_TTL) return codeCache;
  const [jur, size] = await Promise.all([scbGet(env, fetchFn, '/kodtabeller/jurformkoder'), scbGet(env, fetchFn, '/kodtabeller/anstklkoder')]);
  const okJur = abhbkbCodes(jur), okSize = smallSizeClasses(size);
  if (!okJur.length) throw new ScbError(502, 'SCB:s tabell över juridiska former saknar aktiebolag. Inget hämtades.');
  codeCache = { at: Date.now(), okJur, okSize: okSize.length ? okSize : null };
  return codeCache;
}

// SELECT ... WHERE <col> IN (...) i delar, så att D1:s gräns för bundna värden aldrig nås.
export async function selectIn(env, sql, values) {
  const out = [];
  for (let i = 0; i < values.length; i += MAX_PARAMS) {
    const part = values.slice(i, i + MAX_PARAMS);
    out.push(...(await env.DB.prepare(sql.replace('(?)', '(' + part.map(() => '?').join(',') + ')')).bind(...part).all()).results);
  }
  return out;
}

// body = { sni: '96.210', kommun: '2181', area: 'Sandviken', cursor }, or (nattens påfyllning, E7) body.kommuner =
// { '2181': 'Sandviken', '2180': 'Gävle', ... }: samma sida läses en gång och sparar företag i alla de kommunerna. deps.nameKey = Workerns gkey (namn i Google-poster
// är hashade, så en SCB-salong jämförs med dem via samma hash).
export async function scbPage(env, body, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const nameKey = deps.nameKey || (async () => null);
  if (!env.SCB_API_KEY) throw new ScbError(503, 'SCB är inte kopplat än. Lägg in SCB_API_KEY i Cloudflare (se README.md, avsnittet "SCB").');
  const sni = String(body.sni || '').replace(/\D/g, '');
  if (!SCB_NICHES[sni]) throw new ScbError(400, 'Okänd bransch. Välj frisörer (96.210), skönhetsvård (96.220) elinstallationer (43.210), VVS-arbeten (43.221) eller måleriarbeten (43.341).');
  const multi = body.kommuner && typeof body.kommuner === 'object' && !Array.isArray(body.kommuner)
    ? Object.fromEntries(Object.entries(body.kommuner).filter(([k]) => /^\d{4}$/.test(k)).slice(0, 40)
      .map(([k, v]) => [k, String(v || '').trim().slice(0, 60) || 'Kommun ' + k])) : null;
  if (multi && !Object.keys(multi).length) throw new ScbError(400, 'Kommunkoderna ska vara fyra siffror.');
  const kommun = multi ? '' : String(body.kommun || '');
  if (!multi && !/^\d{4}$/.test(kommun)) throw new ScbError(400, 'Kommunkoden ska vara fyra siffror.');
  const area = multi ? null : String(body.area || '').trim().slice(0, 60) || 'Kommun ' + kommun;
  const inKommun = row => (multi ? Object.hasOwn(multi, String(row.kommunSate || '')) : String(row.kommunSate || '') === kommun);
  const areaOf = row => (multi ? multi[String(row.kommunSate || '')] : area);
  const cursor = body.cursor == null || body.cursor === '' ? null : Number(body.cursor);
  if (cursor !== null && !(Number.isInteger(cursor) && cursor >= 0)) throw new ScbError(400, 'Ogiltig sidmarkör.');

  const { okJur, okSize } = await codes(env, fetchFn);
  const page = await scbGet(env, fetchFn, `/juridiskaenheter/naringsgren/${sni}/full?limit=${PAGE_SIZE}` + (cursor !== null ? `&cursorId=${cursor}` : ''));
  const rows = Array.isArray(page && page.jes) ? page.jes : [];
  const pg = (page && page.pagination) || {};

  const blocklist = (await env.DB.prepare('SELECT pattern, kind FROM blocklist').all()).results;
  // Den varaktiga spärren (EW-SUPPRESS): företag som sagt nej tack eller bett om radering läggs aldrig in igen.
  const suppress = (await env.DB.prepare('SELECT kind, key FROM suppress').all()).results;
  const held = suppressMatcher(suppress);   // one lookup for the whole page (EW-SEC-d-c: built per row it cost 1 000 rows x keys)
  const ctx = { kommun: multi ? null : kommun, sni, okJur, okSize, blocklist };
  const dropped = { form: 0, closed: 0, kommun: 0, block: 0, size: 0, sni: 0, chain: 0, duplicate: 0, invalid: 0 };
  const kept = [], nowBlocked = [], nowClosed = [];
  for (const row of rows) {
    if (multi && !inKommun(row)) { dropped.kommun++; continue; }
    if (suppress.length && held(row)) { dropped.suppressed = (dropped.suppressed || 0) + 1; continue; }
    const k = L.scbKeep(row, ctx);
    if (!k.keep) {
      dropped[k.reason] = (dropped[k.reason] || 0) + 1;
      // Fanns företaget redan i listan och har nu spärr eller har lagts ned? Då ska det inte heller ringas.
      if ((k.reason === 'block' || k.reason === 'closed') && inKommun(row) && L.isLegalEntityNr(row.orgNr)) {
        (k.reason === 'block' ? nowBlocked : nowClosed).push(String(row.orgNr).replace(/\D/g, '').slice(-10));
      }
      continue;
    }
    const lead = L.scbToLead(row, areaOf(row), sni);
    if (!lead) { dropped.invalid++; continue; }
    kept.push(lead);
  }
  const out = { received: rows.length, added: 0, existing: 0, matched: 0, dropped, sizeFilter: !!okSize, stopped: 0,
    nextCursor: pg.hasMore && pg.nextCursorId != null ? pg.nextCursorId : null, hasMore: !!pg.hasMore && pg.nextCursorId != null };
  // Beställda salonger rörs inte. Dina anteckningar står kvar; posten hamnar bara utanför ringlistan. coalesce: en flagga
  // som är NULL läses överallt annars som "inte satt" (mejlbar), så spärren måste nå den raden också (EW-FAILCLOSED-b).
  for (let i = 0; i < nowBlocked.length; i += MAX_PARAMS) {
    const part = nowBlocked.slice(i, i + MAX_PARAMS);
    const r = await env.DB.prepare(`UPDATE leads SET do_not_call = 1, updated_at = datetime('now')
      WHERE org_nr IN (${part.map(() => '?').join(',')}) AND coalesce(do_not_call, 0) = 0 AND coalesce(ordered, 0) = 0`).bind(...part).run();
    out.stopped += r.meta?.changes || 0;
  }
  for (let i = 0; i < nowClosed.length; i += MAX_PARAMS) {
    const part = nowClosed.slice(i, i + MAX_PARAMS);
    const r = await env.DB.prepare(`UPDATE leads SET wrong_reason = 'closed', updated_at = datetime('now')
      WHERE org_nr IN (${part.map(() => '?').join(',')}) AND coalesce(wrong_reason, '') = '' AND coalesce(ordered, 0) = 0`).bind(...part).run();
    out.stopped += r.meta?.changes || 0;
  }
  if (!kept.length) return out;

  // Redan hämtade från SCB (samma org.nr): rörs inte, så dina anteckningar och samtal står kvar.
  const have = new Set((await selectIn(env, "SELECT source_id FROM leads WHERE source = 'scb' AND source_id IN (?)", kept.map(l => l.source_id))).map(r => r.source_id));
  const fresh = kept.filter(l => !have.has(l.source_id));
  out.existing = kept.length - fresh.length;

  // Samma salong från OpenStreetMap, Google eller manuellt: matchas på org.nr, telefon eller namn + ort.
  // SCB-poster räknas också: samma salong kan finnas som både AB och HB (två org.nr, samma namn och ort).
  for (const l of fresh) l.names = [l.norm_name, await nameKey(l.norm_name)];
  const cols = 'SELECT id, source, org_nr, phone, norm_name, city, area FROM leads WHERE ';
  const byId = new Map();
  const add = list => list.forEach(r => byId.set(r.id, r));
  add(await selectIn(env, cols + 'org_nr IN (?)', fresh.map(l => l.org_nr)));
  add(await selectIn(env, cols + 'phone IN (?)', [...new Set(fresh.map(l => l.phone).filter(Boolean))]));
  add(await selectIn(env, cols + 'norm_name IN (?)', [...new Set(fresh.flatMap(l => l.names).filter(Boolean))]));
  const others = [...byId.values()];

  const stmts = [];
  for (const l of fresh) {
    const dup = others.find(d => d.org_nr === l.org_nr) || L.findDuplicate(l, others, l.area);
    // Redan en SCB-post för samma salong (tidigare körning eller tidigare på den här sidan): hoppa över.
    if (dup && dup.source === 'scb') { dropped.duplicate++; continue; }
    if (dup) {
      // Finns från en annan källa: posten får bara org.nr (för nästa körning), inget annat skrivs över.
      stmts.push(env.DB.prepare('UPDATE leads SET org_nr = COALESCE(org_nr, ?) WHERE id = ?').bind(l.org_nr, dup.id));
      out.matched++; continue;
    }
    others.push({ source: 'scb', org_nr: l.org_nr, phone: l.phone, norm_name: l.norm_name, city: l.city, area: l.area });
    const j = L.judgeLead(l, blocklist);
    const { score, why } = L.scoreLead({ ...l, ...j, web_status: 'unchecked' });
    stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO leads (source, source_id, org_nr, name, norm_name, has_phone, phone, phone_display, email,
        street, postcode, city, area, kind, chain, chain_reason, unsure, score, why) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(l.source, l.source_id, l.org_nr, l.name, l.norm_name, l.phone ? 1 : 0, l.phone, l.phone_display, l.email,
        l.street, l.postcode, l.city, l.area, l.kind, j.chain, j.chain_reason, j.unsure, score, why));
    out.added++;
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  return out;
}
