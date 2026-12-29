// Outreach sequence rules (S2, Oliver's scheduling brief 2026-12-18, parts 6, 7 and 9).
// Pure decisions the 5-minute send job asks before every mail: may this company get this step now?
// Unknown is always "skip" with a reason that is logged. No sending happens here.

import { wrongTrade } from './leads.js';
import { blockedValid, FIRST_WEB, validEmail } from './outreach.js';
import { holdReason as mailHostHold } from './mailhost.js';
import * as SC from './sendcal.js';
import { isNetLimit } from './netbudget.js';
import { OwnReadings, tenDigits } from './suppress.js';

// Follow-ups (part 6): step 1 = 5 eligible send days after the first mail, step 2 = 10 after step 1, then closed.
// Off by default: Oliver 2026-12-18 (card ew-texts-in-your-name): "Mail them once" -> settings.followUps = 0.
// The code stays so a later yes only changes the setting (0, 1 or 2).
export const FOLLOW_UP_DAYS = [null, 5, 10];
export const MAX_STEP = 2;

// Events that end the sequence at once (part 6). Kinds written by the inbox watcher (S5), the admin and the gate.
export const STOP_EVENTS = { reply: 'svarade', decline: 'tackade nej', removal: 'bad att bli borttagen', bounce_hard: 'studsade (hård)',
  restriction: 'reklamspärr hittad', customer: 'blev kund', complaint: 'klagomål' };

// A flag on the lead row is clear only when it is unset or zero (EW-FAILCLOSED, 2026-12-23): Number('ja') is NaN and read
// as "not set" before, so a flag with an odd value let the company through. Same as the SQL gates (coalesce(x, 0) = 0 in
// FIRST_MAIL_SQL, <> 0 in KEEP_AS_BLOCK and DEMO_REFUSED): SQLite keeps '', ' ' or '0x0' as TEXT in an INTEGER column and
// TEXT is never equal to 0, so those are set too (EW-FAILCLOSED-c: Number('') is 0, so they read as clear here before).
// Clear: null, undefined, false, 0 and '0'. Everything else is set.
export const flag = v => !(v == null || v === false || v === 0 || v === '0');
// Why this company must not get any more mail, from its lead row and its events; null = nothing stops it.
export function stopReason(lead, events = []) {
  for (const e of events) if (STOP_EVENTS[e.kind]) return STOP_EVENTS[e.kind];
  if (flag(lead.ordered)) return 'blev kund';
  if (flag(lead.interested) || flag(lead.email_ok)) return 'intresserad: Oliver tar över';
  if (flag(lead.answered)) return 'svarade';
  if (flag(lead.do_not_call)) return 'spärrad';
  if (lead.wrong_reason) return 'fel post: ' + lead.wrong_reason;
  if (lead.outcome) return 'avslutad: ' + lead.outcome;
  return null;
}

// Out-of-office (part 6): the newest 'ooo' event with a return date in the future pauses follow-ups until then.
// detail = 'YYYY-MM-DD' (the date the person is back). Without a date: pause 10 days from the event [Atlas's rule].
export function pausedUntil(events = [], today) {
  let until = null;
  for (const e of events) {
    if (e.kind !== 'ooo') continue;
    const back = /^\d{4}-\d{2}-\d{2}$/.test(String(e.detail || '')) ? e.detail : SC.addDays(String(e.at || today).slice(0, 10), 10);
    if (!until || back > until) until = back;
  }
  // No today (EW-FAILCLOSED): 'until > undefined' is false, so a missing date read as "not paused". Unknown = paused.
  return until && (!today || until > today) ? until : null;
}

// Which step is next for a company and from which day: history = its sent mails [{ step, day }] (day = Stockholm date).
// Returns { step: 0 } for a new company, { step, due } for a follow-up, or null when the sequence is closed.
export function nextStep(history = [], settings = SC.DEFAULT_SETTINGS) {
  // A sent mail with no day (or no list at all) closes the sequence (EW-FAILCLOSED): it was dropped before, so the company
  // looked as if it had never been mailed and could get the same step again.
  if (!Array.isArray(history) || history.some(h => !h || !h.day)) return null;
  const sent = [...history].sort((a, b) => a.step - b.step);
  if (!sent.length) return { step: 0, due: null };
  const last = sent[sent.length - 1];
  const max = Math.max(0, Math.min(MAX_STEP, Number(settings && settings.followUps) || 0));
  if (last.step >= max) return null;
  const step = last.step + 1;
  const due = SC.addSendDays(last.day, FOLLOW_UP_DAYS[step], settings);
  return due ? { step, due } : null;
}

// A reminder goes at the latest FOLLOW_UP_LATEST calendar days after the mail before it (EW-NIGHTLY-RETIRE, 2026-12-24).
// The old nightly engine only sent one 7-21 days after the first mail; the queue had no upper end, so after a long pause,
// a missed day or followUps switched on later, a company mailed weeks ago could get "jag skickade ... förra veckan" and
// "Sidan ligger kvar i ungefär tre veckor till" while its demo was nearly gone. Past the window the sequence stays closed.
// history = the company's sent mails [{ step, day }]; today = Stockholm date. Returns the last allowed day when it is too
// late, else null. No sent day or no today = too late (fail closed; decide has asked for both before this anyway).
export const FOLLOW_UP_LATEST = 21;
export function followUpLate(history, today) {
  const days = Array.isArray(history) ? history.map(h => h && h.day).filter(Boolean).sort() : [];
  if (!days.length || !today) return 'okänt';
  const until = SC.addDays(days[days.length - 1], FOLLOW_UP_LATEST);
  return today > until ? until : null;
}

// Part 7 checks that need no network. lead = the leads row; ctx = { blocklist, contacted (Set of org_nr and e-mail
// addresses already mailed under ANOTHER lead), step }. Returns null (pass) or the reason to skip.
// CPU (EW-GATE-CPU, 2026-12-23): the admin's lead list runs this for up to 5 000 rows in one request on Workers Free (10 ms).
// The checks, their order and their answers are as before; each one does less work (tests/gate-cpu.test.mjs).
const NO_LIST = Object.freeze([]);   // frozen: outreach.js builds its lookup once, not on every call
// Without ctx.blocklist / ctx.contacted it reads them as empty: callers check ctxProblem first (decide, leadGate, gateLeadRows).
// EW-GATE-ISOLATE (2026-12-24): the same checks in the same order, in three parts, so the admin's lead list can remember
// the two parts that read only the company's own fields (gateListRows below):
//   ownStart(lead)       source, org.nr, e-mail present, personal address, e-mail form   reads source, org_nr, email
//   listPart(lead, ctx)  spärrlista, nej tack, already mailed                          reads the lists in ctx (never remembered)
//                        and the lead's org_nr, email, website, norm_name; the matcher's readings of org_nr, email and
//                        website (suppress.js OwnReadings) can be remembered, the lists never
//   ownEnd(lead)         chain, name of another trade                                 reads chain, kind, name
//   then the mail-server hold, which reads the clock (ctx.now; never remembered).
// The e-mail form test was blockedEmail's first step; it is the last own-text check before the lists, so the order of
// the answers is as before (tests/gate-isolate.test.mjs compares every path with the code as at 796b588).
export const OWN_START_FIELDS = Object.freeze(['source', 'org_nr', 'email']);
export const OWN_END_FIELDS = Object.freeze(['chain', 'kind', 'name']);
export const OWN_READ_FIELDS = Object.freeze(['org_nr', 'email', 'website']);
// The org.nr's last 10 digits; a text of exactly 10 digits is its own answer (no regex for the usual form).
const orgDigits = v => tenDigits(v) ? v : String(v || '').replace(/\D/g, '').slice(-10);
function ownStart(lead) {
  if (lead.source !== 'scb') return 'inte från SCB:s register (ingen registrerad företagsadress)';
  const org = orgDigits(lead.org_nr);
  // isLegalEntityNr(org) for an org that is already digits only and at most 10 long.
  if (org.length !== 10 || !(Number(org[2]) >= 2)) return 'inte en juridisk person (enskild firma)';
  // AB (5...) and HB/KB (9...): the first digit of the org number shows the group [Bolagsverket's numbering].
  if (org[0] !== '5' && org[0] !== '9') return 'inte AB, HB eller KB';
  // Approved corporate address: the e-mail must be the one SCB has registered for the company (stored at import).
  if (!lead.email) return 'ingen e-post';
  if (personalAddress(lead.email)) return 'personlig e-postadress (bara allmänna företagsadresser)';
  if (!validEmail(String(lead.email).trim().toLowerCase())) return 'ogiltig e-post';
  return null;
}
// Only after ownStart passed (source 'scb', a 10-digit org.nr, an e-mail that passed validEmail). own: see gateListRows.
function listPart(lead, ctx, own) {
  const org = orgDigits(lead.org_nr), email = String(lead.email).trim().toLowerCase();
  const b = blockedValid(lead, ctx.blocklist || NO_LIST, email, own);
  if (b) return b;
  if ((ctx.step || 0) === 0 && ctx.contacted && (ctx.contacted.has(org) || ctx.contacted.has(email))) return 'företaget har redan fått mejl';
  return null;
}
function ownEnd(lead) {
  if (flag(lead.chain)) return 'kedja';   // flag, not Number (EW-FAILCLOSED-b): Number('ja') is NaN, read as "not a chain"
  // Computed from the name at send time, so rows imported before this rule are held too (W46b, 2026-12-22).
  if (wrongTrade(lead)) return 'namnet tyder på annan bransch';
  return null;
}
export const gateParts = Object.freeze({ ownStart, ownEnd, listPart });   // for tests/gate-isolate.test.mjs
export function staticGate(lead, ctx = {}) {
  const own = ownStart(lead);
  if (own) return own;
  const b = listPart(lead, ctx);
  if (b) return b;
  const end = ownEnd(lead);
  if (end) return end;
  // The address's domain has no mail server (cached lookup, src/mailhost.js, EW-MXGATE 2026-12-23). ctx.now set = only a
  // fresh result holds; an old one is looked up again before the next pick.
  const mh = mailHostHold(lead, ctx.now);
  if (mh) return mh;
  return null;
}

// The lists every gate answer needs (EW-FAILCLOSED, 2026-12-23). Without them staticGate used an empty list, so a missing
// block list or "already mailed" set read as "nothing stops it". Returns the reason to hold, or null when both are there.
export function ctxProblem(ctx, step = 0) {
  if (!ctx || !Array.isArray(ctx.blocklist)) return 'spärrlistan saknas: kan inte kontrollera';
  if (step === 0 && !(ctx.contacted && typeof ctx.contacted.has === 'function')) return 'listan över redan mejlade saknas: kan inte kontrollera';
  return null;
}

// The admin's lead list (GET /api/admin/leads, EW-GATE-CPU-b 2026-12-23). The list reads r.gate in two places: 'Nya att
// mejla' (admin.html firstMail: the gate is its last condition, after the lead's own flags) and the drawer's 'Mejlas inte'
// line. So the gate runs here only for rows whose own flags let them into 'Nya att mejla' (gateShown: firstMail without
// the e-mail and gate tests, so never narrower); those rows get exactly staticGate's answer. Every other SCB row that was
// never mailed gets no gate field, and the drawer asks GET leads/<id>/gate (leadGate) when it opens one, so it shows the
// same line as before. Rows that are not from SCB or already mailed get null, as before.
// Why: staticGate costs ~3 us a row cold; 5 000 rows took ~15 ms against Workers Free's 10 ms per request.
export function gateShown(r) {
  return r.source === 'scb' && !r.emailed && !r.email_ok && !r.interested && !r.ordered && !r.do_not_call && !r.chain
    && !r.wrong_reason && !r.outcome && FIRST_WEB.includes(r.web_status);
}
export function leadGate(r, ctx) {
  return r.source === 'scb' && !r.emailed ? ctxProblem(ctx) || staticGate(r, ctx) : null;
}
export function gateLeadRows(rows, ctx) {
  const bad = ctxProblem(ctx);
  for (const r of rows) {
    if (gateShown(r)) r.gate = bad || staticGate(r, ctx);
    // An SCB row never mailed and outside 'Nya att mejla' gets no gate field (rows from D1 have none): the drawer asks leadGate.
    else if (r.source !== 'scb' || r.emailed) r.gate = null;
  }
  return rows;
}
// The same for the list as D1 hands it over with .raw() (EW-LEADLIST-SLIM, 2026-12-23): rows are arrays, cols names their
// columns. GATE_FIELDS = every column gateShown and staticGate read (blockedEmail, wrongTrade, mailhost holdReason included;
// tests/leadlist-slim.test.mjs checks that list against what staticGate really reads). A column missing from cols would let
// a held company through (no norm_name: no name block; no mail_host: no mail-server hold), so that throws: the list fails,
// it never opens. Answer per row = what gateLeadRows puts in r.gate: a reason, null (nothing stops it), or false where
// gateLeadRows leaves the field out (the admin decodes false as no gate field; either way firstMail never lists the row).
export const GATE_FIELDS = Object.freeze(['source', 'emailed', 'email_ok', 'interested', 'ordered', 'do_not_call', 'chain', 'wrong_reason',
  'outcome', 'web_status', 'org_nr', 'email', 'website', 'kind', 'name', 'norm_name', 'mail_host', 'mail_host_at']);
export function gateListRows(cols, rows, ctx) {
  const at = GATE_FIELDS.map(k => cols.indexOf(k));
  const missing = GATE_FIELDS.filter((k, i) => at[i] < 0);
  if (missing.length) throw new Error('gateListRows: the list lacks ' + missing.join(', '));
  // A missing block list or "already mailed" set holds every row it would list, as in gateLeadRows (EW-GATE-ISOLATE: this
  // path called staticGate without asking, and staticGate reads a missing list as empty).
  const bad = ctxProblem(ctx);
  // One object literal with the GATE_FIELDS keys in their order (EW-GATE-ISOLATE, 2026-12-24): filled key by key through
  // r[GATE_FIELDS[i]] it cost one slow keyed store per field and row, and gave staticGate's reads no fixed shape.
  // tests/gate-isolate.test.mjs checks that these are exactly GATE_FIELDS.
  const [c0, c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11, c12, c13, c14, c15, c16, c17] = at;
  const ci = cols.indexOf('id');   // only to find a remembered entry; without it nothing is remembered
  if (ci >= 0) ownRoom(rows, ci);
  const gen = ++OWN_GEN;
  const out = new Array(rows.length);
  for (let j = 0; j < rows.length; j++) {
    const a = rows[j];
    const r = { source: a[c0], emailed: a[c1], email_ok: a[c2], interested: a[c3], ordered: a[c4], do_not_call: a[c5], chain: a[c6],
      wrong_reason: a[c7], outcome: a[c8], web_status: a[c9], org_nr: a[c10], email: a[c11], website: a[c12], kind: a[c13], name: a[c14],
      norm_name: a[c15], mail_host: a[c16], mail_host_at: a[c17] };
    // The entry of every listed id is marked as still there, also when the gate is not worked out for the row (ownSweep).
    const id = ci < 0 ? undefined : a[ci];
    const k = Number.isInteger(id) && id >= 0 && id < OWN.length;
    let o = k ? OWN[id] : undefined;
    if (o !== undefined) o.gen = gen;
    if (!gateShown(r)) { out[j] = r.source !== 'scb' || r.emailed ? null : false; continue; }
    if (bad) { out[j] = bad; continue; }
    // staticGate(r, ctx), with the own-text parts taken from OWN when the row's own fields are the same as last time.
    if (o === undefined || o.source !== r.source || o.org_nr !== r.org_nr || o.email !== r.email || o.website !== r.website
      || o.chain !== r.chain || o.kind !== r.kind || o.name !== r.name) {
      o = new OwnEntry(r, gen);
      if (k) OWN[id] = o;
    }
    let g = o.start || listPart(r, ctx, o);
    if (!g) {
      if (o.end === undefined) o.end = ownEnd(r);
      g = o.end || mailHostHold(r, ctx.now);
    }
    out[j] = g || null;
  }
  if (ci >= 0) ownSweep(gen);
  return out;
}
// The own-text answers of the list's rows (ownStart, ownEnd) and the matcher's readings (suppress.js OwnReadings), kept per
// lead id for the next list in the same isolate (EW-GATE-ISOLATE, 2026-12-24: the admin's list reloads after every save,
// and working them out again cost about 4 of the gate's 6 ms warm at 5 000 leads). An entry is used only when the row's
// source, org_nr, email, website, chain, kind and name are all === the values it was worked out from, and those parts read
// nothing else (tests/gate-isolate.test.mjs spies on them), so it is the same answer as working it out again: a changed
// field is a miss, never a stale answer. Nothing that a nej tack, a block, a sent mail, a setting or the clock changes is
// kept: listPart and the mail-server hold run for every listed row on every request.
// An array by lead id (a Map's inserts cost ~1.4 ms cold at 5 000 leads), grown to the largest id in the list, at most
// OWN_MAX_ID: a lead with a bigger id is worked out every time, the same answer.
let OWN = [];
export const OWN_MAX_ID = 1 << 18;
function ownRoom(rows, ci) {
  let max = -1;
  for (let j = 0; j < rows.length; j++) { const id = rows[j][ci]; if (Number.isInteger(id) && id > max && id < OWN_MAX_ID) max = id; }
  if (max < OWN.length) return;
  let n = 8192;
  while (n <= max) n *= 2;
  const next = new Array(Math.min(n, OWN_MAX_ID));
  for (let i = 0; i < OWN.length; i++) if (OWN[i] !== undefined) next[i] = OWN[i];
  OWN = next;
}
// Nothing of an erased company stays in the isolate (EW-GATE-ISOLATE-b, 2026-12-24): a Radera or an erasure request deletes
// the lead from D1, but its kept org_nr, e-mail, website and name (and the readings of them) would stay here until the
// isolate restarts. The admin's list is every lead (worker.js leadList), so after each list with an id column, every entry
// whose id was not in it is dropped (mark: gen above; sweep: one pass over the room, ~8 000 slots). A lead past the list's
// LIMIT is only worked out again next time, the same answer. A list without ids cannot tell who is gone and drops nothing.
let OWN_GEN = 0;
function ownSweep(gen) {
  for (let i = 0; i < OWN.length; i++) { const o = OWN[i]; if (o !== undefined && o.gen !== gen) OWN[i] = undefined; }
}
// One entry: the values it was worked out from, ownStart's answer, ownEnd's (undefined = not worked out yet), the last list
// it was in (gen), and, as an OwnReadings, the matcher's readings (one object per lead: the first list in an isolate pays for it).
class OwnEntry extends OwnReadings {
  constructor(r, gen) {
    super();
    this.source = r.source; this.org_nr = r.org_nr; this.email = r.email; this.website = r.website;
    this.chain = r.chain; this.kind = r.kind; this.name = r.name;
    this.start = ownStart(r); this.end = undefined; this.gen = gen;
  }
}
export const ownCache = {   // for tests
  size: () => OWN.reduce((n, o) => o === undefined ? n : n + 1, 0),
  entry: id => OWN[id],
  entries: () => OWN.filter(o => o !== undefined),
  clear: () => { OWN = []; },
};

// General company addresses only (SCB terms review rule 3): skip addresses that look like a person's,
// e.g. anna.svensson@ or a_svensson@, unless one part is a generic word [Atlas's rule, 2026-12-18].
// A Set, not a /^(...)$/i regex (EW-GATE-CPU, 2026-12-23: the admin's lead list asks this for up to 5 000 rows on Workers
// Free's 10 ms). Same answers: the parts are already lower case, and no lower-case letter other than these matches them
// case-insensitively (tests/gate-cpu.test.mjs checks every BMP character against the old regex).
const GENERIC = new Set(('info kontakt hej hello mail post order bokning boka salong salongen frisor frisör studio office kansli admin kund '
  + 'kundtjanst service ekonomi faktura firma foretag företag el vvs maleri måleri bygg ab hb').split(' '));
// 2026-12-21 (Atlas W5): the two-part rule missed annasvensson@, anna@ and anna.svensson1@. On 119 real companies that passed,
// 37 addresses started with a common Swedish first name and held no word about the work. Those are skipped now too.
const FIRST_NAMES = ('adam agneta albin alexander alex ali amanda anders andreas anette angelica anita anna anneli annika anton arvid axel bengt '
  + 'birgitta björn bjorn camilla carina carl caroline cecilia charlotte christer christian christina christoffer conny daniel david dennis elin elias '
  + 'elisabeth ella emelie emil emma erik erika eva felix filip fredrik frida gabriel gunilla gunnar gustav hanna hans helen helena henrik hugo ida '
  + 'ingrid isabelle jakob jan jennifer jenny jens jerry jessica jessika jimmy joakim joel johan johanna johannes john johnny jonas jonathan josefin '
  + 'josefine julia kajsa kalle karin karl katarina kenneth kent kerstin kevin kim kjell kristian kristin kristina lars lena leif lennart liam lina '
  + 'linda linn linnea lisa louise lovisa lucas ludvig madeleine magnus malin marcus margareta maria marie markus martin martina mathias mats '
  + 'mattias max mia michael mikael mohamed mohammad monica monika nathalie niclas niklas nils nina ola olof oscar oskar patrik paul per pernilla '
  + 'peter petra pia pontus rasmus rebecca rebecka richard rickard robert robin roger roland rolf sandra sara sebastian simon sofia sofie sophia '
  + 'stefan sten stig susanne sven therese thomas tilda tim tobias tomas tommy tony torbjörn torbjorn tove ulf ulla ulrika vanessa victor victoria '
  + 'viktor viktoria vilma william').split(' ');
const WORK_WORD = /salong|salon|h[aå]r|hair|fris|klipp|cut|barber|sax|studio|styl|beauty|sk[oö]n|nail|nagel|hud|skin|spa|estet|clinic|klinik|brow|lash|elektr|elteknik|elservice|elmont|elinst|elkraft|elfirma|energi|kraft|vvs|r[oö]r|kyl|v[aä]rme|vent|service|teknik|install|mont|bygg|m[aå]l[ae]r|tapet|f[aä]rg|golv|bolag|firma|konsult|group|company/;
// The name list as Sets, built once (EW-GATE-CPU: FIRST_NAMES.some ran about 250 comparisons for every address). Same rule:
// the first part is a name, or starts with a name longer than 3 letters (prefixes of 4 letters and up, looked up).
const NAME_SET = new Set(FIRST_NAMES), LONG_NAMES = new Set(FIRST_NAMES.filter(n => n.length > 3));
const LONGEST_NAME = Math.max(...FIRST_NAMES.map(n => n.length));
const TWO_PART = /^[a-zåäöéü]{2,}$/;
// Read by tests/gate-cpu.test.mjs (the rule as it was, built from the same lists).
export { GENERIC as GENERIC_WORDS, FIRST_NAMES, WORK_WORD };
function firstNameAddress(parts) {
  const first = parts[0] ? parts[0].replace(/\d+/g, '') : '';
  if (!first) return false;
  let name = NAME_SET.has(first);
  for (let n = 4, end = Math.min(first.length, LONGEST_NAME); !name && n <= end; n++) name = LONG_NAMES.has(first.slice(0, n));
  // Both must hold, so the dearer work-word test only runs when the address starts with a name.
  return name && !WORK_WORD.test(parts.join(''));
}
export function personalAddress(email) {
  const s = String(email || ''), at = s.indexOf('@');
  const local = (at < 0 ? s : s.slice(0, at)).toLowerCase();
  // The parts between '.', '_' and '-', empty ones dropped (was local.split(/[._-]/).filter(Boolean)).
  const parts = [];
  for (let i = 0, from = 0; i <= local.length; i++) {
    const c = i < local.length ? local.charCodeAt(i) : 46;
    if (c === 46 || c === 95 || c === 45) { if (i > from) parts.push(local.slice(from, i)); from = i + 1; }
  }
  // A generic word in any part makes it a company address on both rules below.
  for (const p of parts) if (GENERIC.has(p)) return false;
  if (firstNameAddress(parts)) return true;
  return parts.length === 2 && TWO_PART.test(parts[0]) && TWO_PART.test(parts[1]);
}

// Every mail must carry sender identification, an easy opt-out and the SCB source line (part 7).
export function textGate(msg) {
  const body = String(msg && msg.body || '');
  if (!/Oliver Norr Wass/.test(body) || !/enkelwebben\.se/.test(body)) return 'avsändare saknas i texten';
  if (!/nej tack/i.test(body)) return 'avregistrering saknas i texten';
  if (!/SCB/.test(body)) return 'SCB-källrad saknas i texten';
  if (!String(msg.subject || '').trim()) return 'ämnesrad saknas';
  return null;
}

// Fresh SCB check before every mail (part 7): marketing, e-mail and phone restrictions on the company AND each
// workplace, and that the company is still open. { ok: true } | { ok: false, reason } (a restriction or closed:
// the company must never be mailed again) | { ok: null, reason } (unknown: skip today, try again another day).
// peOrgNr is the 12-digit form '16' + org number [assumption: SCB's API takes 16-prefixed numbers for legal
// entities; if it answers 404 the 10-digit form is tried].
const restricted = r => ['reklamSparrTyp', 'epostSparrTyp', 'telefonSparrTyp'].some(k => r && r[k] != null && r[k] !== '' && Number(r[k]) !== 1);
// Missing block info counts as unknown (brief part 7: unknown = skip; SCB terms review 2026-12-17 rule 1).
const unknownBlock = r => !r || ['reklamSparrTyp', 'epostSparrTyp'].some(k => r[k] == null || r[k] === '');
export async function scbFreshCheck(env, orgNr, fetchFn = fetch) {
  const ten = String(orgNr || '').replace(/\D/g, '').slice(-10);
  if (!env.SCB_API_KEY) return { ok: null, reason: 'SCB-nyckel saknas: kan inte kontrollera spärr' };
  if (ten.length !== 10) return { ok: null, reason: 'org.nr saknas' };
  const base = env.SCB_API_BASE || 'https://apiafr.scb.se/v1';
  const get = async path => {
    let res;
    try { res = await fetchFn(base + path, { headers: { 'X-API-Key': env.SCB_API_KEY, accept: 'application/json' }, signal: AbortSignal.timeout(20000) }); }
    catch (e) { if (isNetLimit(e)) throw e; return { status: 0 }; }   // out of fetches: the row waits, it is not "SCB did not answer" (EW-D1-BUDGET)
    if (!res.ok) return { status: res.status };
    try { return { status: 200, data: await res.json() }; } catch { return { status: 0 }; }
  };
  let id = '16' + ten, je = await get(`/juridiskaenheter/${id}/full`);
  if (je.status === 404) { id = ten; je = await get(`/juridiskaenheter/${id}/full`); }
  if (je.status === 404) return { ok: false, reason: 'finns inte i SCB:s register' };
  if (je.status !== 200 || !je.data || typeof je.data !== 'object') return { ok: null, reason: `SCB svarade inte (${je.status || 'nät'})` };
  const c = Array.isArray(je.data) ? je.data[0] : je.data;
  if (!c) return { ok: null, reason: 'SCB gav inget svar' };
  if (c.slutDat) return { ok: false, reason: 'företaget är avregistrerat' };
  if (restricted(c)) return { ok: false, reason: 'reklamspärr på företaget' };
  if (unknownBlock(c)) return { ok: null, reason: 'SCB saknar spärruppgift för företaget' };
  const ae = await get(`/arbetsstallen/peorgnr/${id}/full`);
  if (ae.status === 404) return { ok: true };            // no workplace registered: only the company counts
  if (ae.status !== 200 || !Array.isArray(ae.data)) return { ok: null, reason: `SCB svarade inte om arbetsställen (${ae.status || 'nät'})` };
  const open = ae.data.filter(w => !(w && w.slutDat));   // an empty entry stays in: unknownBlock holds it (EW-FAILCLOSED)
  if (open.some(restricted)) return { ok: false, reason: 'reklamspärr på arbetsställe' };
  if (open.some(unknownBlock)) return { ok: null, reason: 'SCB saknar spärruppgift för ett arbetsställe' };
  return { ok: true };
}

// The whole decision for one planned mail. ctx = { blocklist, contacted, events, history, today, settings, msg, now }.
// Returns { send: true } or { send: false, reason, final } (final = never mail this company again).
export function decide(lead, step, ctx) {
  // Its events and sent mails must have been read: a missing list is not "none" (EW-FAILCLOSED).
  if (!ctx || !Array.isArray(ctx.events) || !Array.isArray(ctx.history)) return { send: false, reason: 'företagets historik saknas: kan inte kontrollera' };
  const stop = stopReason(lead, ctx.events);
  if (stop) return { send: false, reason: stop, final: true };
  const next = nextStep(ctx.history, ctx.settings);
  if (!next || next.step !== step) return { send: false, reason: next ? `fel steg (nästa är ${next.step})` : 'sekvensen är avslutad', final: !next };
  if (next.due && !(ctx.today && next.due <= ctx.today)) return { send: false, reason: `påminnelsen är inte dags förrän ${next.due}` };
  const late = step > 0 && followUpLate(ctx.history, ctx.today);
  if (late) return { send: false, reason: `för sent för påminnelsen (senast ${late})`, final: true };
  const ooo = step > 0 && pausedUntil(ctx.events, ctx.today);
  if (ooo) return { send: false, reason: `frånvaro till ${ooo}` };
  const missing = ctxProblem(ctx, step);
  if (missing) return { send: false, reason: missing };
  const g = staticGate(lead, { blocklist: ctx.blocklist, contacted: ctx.contacted, step, now: ctx.now });
  if (g) return { send: false, reason: g, final: true };
  const t = textGate(ctx.msg);
  if (t) return { send: false, reason: t };
  return { send: true };
}
