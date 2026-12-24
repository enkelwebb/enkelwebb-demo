// Fully automatic outreach, step 3 (plan C3, Oliver 2026-12-17): the nightly sender, starting in Trial.
// Trial = the worker picks tonight's first e-mails exactly as it would send them and logs them in `mail_log`
// (mode 'trial'); nothing is sent, no lead is marked e-mailed, no demo is created. Oliver's "Trust is earned" rule:
// 2 weeks of Trial with no wrong pick before the real sender (step 5: mail account + his OK on the text) is switched on.
// The pick rule and the text are the same as the admin's 'Nya att mejla' list (admin.html firstMail / firstMailFor).

import { displayName } from './names.js';
import { homeLink } from './demo.js';
import { gateMatcher } from './suppress.js';
import { netOf } from './netbudget.js';

export const DAILY_CAP = 15;          // same default as the admin's cap for a new sender
export const FIRST_WEB = ['none', 'bokadirekt', 'booking', 'social', 'dead', 'parked'];
// Stricter than the admin's EMAIL_RE on purpose: no quotes, commas or brackets in an address a machine sends to.
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
// blockedEmail's first test, for sequence.js staticGate's own-text part (EW-GATE-ISOLATE). email = trimmed, lower case.
export const validEmail = email => EMAIL_RE.test(email);

// mode 'hand' = picked for a hand-sent mail (H1, below): Atlas has drafted it in Oliver's mailbox; no machine may mail it too.
// Same rule as admin.html `firstMail`, in SQL: SCB, has e-mail, never e-mailed, not asked/ordered/refused/chain/wrong,
// no outcome, no own website. Highest score first, oldest first on a tie.
// website: the send gate (blocked) holds a company by its own website key too (EW-SEC-d-b).
export const FIRST_MAIL_SQL = `SELECT id, name, norm_name, email, city, area, kind, org_nr, website FROM leads
  WHERE source = 'scb' AND email IS NOT NULL AND email <> '' AND coalesce(emailed, '') = '' AND coalesce(email_ok, 0) = 0
    AND coalesce(interested, 0) = 0 AND coalesce(ordered, 0) = 0 AND coalesce(do_not_call, 0) = 0 AND coalesce(chain, 0) = 0
    AND coalesce(wrong_reason, '') = '' AND coalesce(outcome, '') = '' AND web_status IN (${FIRST_WEB.map(w => `'${w}'`).join(', ')})
    AND NOT EXISTS (SELECT 1 FROM mail_log m WHERE m.lead_id = leads.id AND m.kind = 'first' AND m.mode IN ('pending', 'sent', 'failed', 'hand'))
  ORDER BY coalesce(score, 0) DESC, id ASC LIMIT ?`;

// Blocklist (chains, opt-outs): e-mail domain or normalized name. Bad-looking addresses are skipped too.
const SUPP_WHY = { org: 'nej tack sparat (org.nr)', domain: 'nej tack sparat (domän)', site: 'nej tack sparat (hemsida)' };
// The list in lookup form, built once per list (EW-SEC-d-c: it was built for every company, so the admin's lead list
// cost 5 000 leads x the list; 5 000 x 20 000 keys took about 10 s against Workers Free's 10 ms). A frozen list
// (gateList in worker.js) is remembered; any other list is read again on each call, so a list changed in place is never
// stale. dom/name: pattern -> its first place in the list, so the first matching row still decides the reason, as before.
const GATES = new WeakMap();
// EW-GATE-CPU (2026-12-23): one plain loop, and the spärrlista lookup straight from the supp_* rows (gateMatcher is
// suppressMatcher(fromGate(list)) without the copied list): 20 000 keys cost about 6 ms of the admin's lead list.
function compileGate(list) {
  const dom = new Map(), name = new Map();
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (b === undefined && !(i in list)) continue;   // a hole, skipped as forEach did
    if (b.kind === 'domain') { if (!dom.has(b.pattern)) dom.set(b.pattern, i); }
    else if (b.kind === 'name' && !name.has(b.pattern)) name.set(b.pattern, i);
  }
  return { dom, name, supp: gateMatcher(list) };
}
function gateOf(list) {
  if (!Array.isArray(list)) return compileGate([]);
  if (!Object.isFrozen(list)) return compileGate(list);
  let g = GATES.get(list);
  if (!g) GATES.set(list, g = compileGate(list));
  return g;
}
export function blocked(lead, blocklist) {
  // No list = it could not be read: hold the company (EW-FAILCLOSED, 2026-12-23; gateOf made it an empty list, so all passed).
  if (!Array.isArray(blocklist)) return 'spärrlistan saknas: kan inte kontrollera';
  return blockedEmail(lead, blocklist, String(lead.email || '').trim().toLowerCase());
}
// The same, for a caller that already has the address trimmed and in lower case.
export function blockedEmail(lead, blocklist, email) {
  if (!EMAIL_RE.test(email)) return 'ogiltig e-post';
  return blockedValid(lead, blocklist, email);
}
// The rest, for sequence.js staticGate, which has run validEmail(email) itself (EW-GATE-ISOLATE). own (optional): the lead's
// suppress.js OwnReadings, kept by sequence.js gateListRows while the lead's org_nr, email and website stay the same.
export function blockedValid(lead, blocklist, email, own) {
  const dom = email.slice(email.indexOf('@') + 1);   // EMAIL_RE lets exactly one '@' through
  const g = gateOf(blocklist);
  // A domain row holds its domain and every subdomain (dom === pattern, or dom ends with '.' + pattern): look up every
  // suffix of dom that starts after a dot, dom itself first. The row that comes first in the list wins, as before.
  let first = Infinity, hit = null;
  if (g.dom.size) for (let x = dom, k; x; x = (k = x.indexOf('.')) < 0 ? '' : x.slice(k + 1)) {
    const i = g.dom.get(x);
    if (i !== undefined && i < first) { first = i; hit = 'spärrad domän'; }
  }
  const n = lead.norm_name ? g.name.get(lead.norm_name) : undefined;
  if (n !== undefined && n < first) hit = 'spärrat namn';
  if (hit) return hit;
  // Den varaktiga spärren (src/suppress.js, EW-SUPPRESS): nej tack eller radering, sparat på org.nr eller företagsdomän.
  // Same check as the demo page, ensureDemo and the imports (suppressedBy): org.nr in any form, the e-mail domain in the
  // key form (punycode, no www.) and the lead's own website (EW-SEC-d-b: a company held only by its website key got a
  // follow-up, which never passes ensureDemo). Platforms and link pages are never keys there (EW-SEC-d D2).
  const why = g.supp({ org_nr: lead.org_nr, email, website: lead.website }, own);
  return why ? SUPP_WHY[why] : null;
}

const NICHE_LINE = {
  salon: 'Den visar era tjänster och priser och har en knapp direkt till er bokning.',
  beauty: 'Den visar era behandlingar och priser, var ni finns och när ni har öppet, och har en länk till bokningen.',
  trades: 'Den visar vad ni gör och vilket område ni jobbar i, och kunder kan ringa eller mejla er direkt för en offert.',
  plumbing: 'Den visar vad ni gör och vilket område ni jobbar i, och kunder kan ringa eller mejla er direkt för en offert.',
  painting: 'Den visar vad ni gör och vilket område ni jobbar i, och kunder kan ringa eller mejla er direkt för en offert.' };
// W49i (2026-12-22): with no own demo the mail links another, made-up company's example page, so the salon and beauty
// lines don't call what it shows 'era' / 'er bokning'. Demo mails keep NICHE_LINE. admin.html has the same map.
const EXAMPLE_LINE = {
  salon: 'Den visar tjänster och priser och har en knapp direkt till bokningen.',
  beauty: 'Den visar behandlingar och priser, adress och öppettider, och har en länk till bokningen.' };
// Example template linked when no own demo could be made (same per kind as the demo pages).
export const EXAMPLE_PAGE = { trades: '/mall3.html', plumbing: '/mall3-vvs.html', painting: '/mall3-maleri.html' };

// Signature link (W48b, 2026-12-22): plain enkelwebben.se shows salon words, so trades leads get the front page in
// their own trade's words (demo.homeLink, same link as the demo banner), beauty leads the beauty landing page (EW-WALK-b,
// 2026-12-23). Salons and barbers keep plain enkelwebben.se.
// Price line says 'utan moms' like the front page. admin.html HOME_PAGE must give the same links.
export function signatureLink(kind) {
  const home = homeLink(kind);
  return home === 'https://enkelwebben.se' ? 'enkelwebben.se' : home;
}

// Word for word the admin's firstMailFor (approved template, outbox/enkelwebben-outreach-template.md).
export function firstMailText(lead, demoUrl, site = 'https://enkelwebben.se') {
  const name = displayName(lead.name) || 'er salong';
  const subject = demoUrl ? `Gjorde ett förslag på hemsida åt ${name}` : `Hemsida för ${name}`;
  // W49h (walk 2026-12-22): one line per paragraph, so a phone wraps the text to its own width (fixed lines broke
  // raggedly mid-sentence). The example page is another, made-up company: 'era' only when it is their own demo (W49i).
  const k = NICHE_LINE[lead.kind] ? lead.kind : 'salon';
  const niche = demoUrl ? NICHE_LINE[k] : EXAMPLE_LINE[k] || NICHE_LINE[k];
  const body = ['Hej!', '',
    `Jag heter Oliver. Jag bygger enkla hemsidor åt småföretag och hittade ingen hemsida för ${name} i ${lead.city || lead.area || 'er kommun'}, ` + (demoUrl ? 'så jag gjorde ett förslag på hur en skulle kunna se ut:' : 'så här skulle en kunna se ut:'), '',
    demoUrl || `${site}${EXAMPLE_PAGE[lead.kind] || '/mall1.html'}`, '',
    niche, '',
    'Den kostar 3 000 kr, en gång, och jag tar ingen månadsavgift. Ingen moms tillkommer. Domän och webbhotell betalar ni själva, från ungefär 350 kr om året utan moms. Vill ni ha den kan jag anpassa texter och bilder efter er, och lägga upp den åt er för 500 kr om ni vill.', '',
    'Svara bara på det här mejlet om det låter intressant, så tar vi det därifrån.', '',
    'Vänliga hälsningar', 'Oliver Norr Wass', `EnkelWebben – ${signatureLink(lead.kind)}`, '',
    '---', 'Vill du inte få fler mejl från mig? Svara "nej tack", så hör jag inte av mig igen.',
    'Jag hittade er e-postadress via SCB:s företagsregister. Så hanterar jag uppgifter: enkelwebben.se/integritet'].join('\r\n');
  return { to: String(lead.email).trim(), subject, body };
}

// Tonight's picks: up to `cap` leads in SQL order, skipping blocked ones (with the reason, for the trial log).
export function pickFirstMails(rows, blocklist, cap = DAILY_CAP) {
  const picks = [], skipped = [];
  for (const l of rows) {
    const why = blocked(l, blocklist);
    if (why) { skipped.push({ id: l.id, why }); continue; }
    if (picks.length < cap) picks.push(l);
  }
  return { picks, skipped };
}

// ── Follow-up (one reminder, same thread) ──────────────────
// Draft text (outbox/enkelwebben-outreach-template.md "Follow-up e-mail", 2026-12-17, NOT approved yet: Trial only
// until Oliver's yes). Once, 7-21 days after the first e-mail, only to salons that never answered (no reply of any
// kind, no "nej tack", no order), only while their demo is still up, never twice.
// Old nightly engine (OUTREACH_ENGINE=nightly): reminders only with OUTREACH_FOLLOW_UPS = 'on' (unset = one mail per
// company, Oliver 2026-12-18). The 5-minute queue uses settings.followUps instead.
export const FOLLOWUP_SQL = `SELECT l.id, l.name, l.email, l.norm_name, l.org_nr, l.website, d.slug FROM leads l
  JOIN demos d ON d.lead_id = l.id AND d.created >= datetime('now', '-30 days')
  WHERE l.source = 'scb' AND l.email IS NOT NULL AND l.email <> ''
    AND l.emailed IS NOT NULL AND l.emailed <> '' AND l.emailed <= date(?, '-7 days') AND l.emailed >= date(?, '-21 days')
    AND coalesce(l.email_ok, 0) = 0 AND coalesce(l.interested, 0) = 0 AND coalesce(l.ordered, 0) = 0
    AND coalesce(l.do_not_call, 0) = 0 AND coalesce(l.answered, 0) = 0 AND coalesce(l.wrong_reason, '') = '' AND coalesce(l.outcome, '') = ''
    AND NOT EXISTS (SELECT 1 FROM mail_log m WHERE m.lead_id = l.id AND m.kind = 'followup' AND m.mode IN ('pending', 'sent', 'failed'))
  ORDER BY l.emailed ASC, l.id ASC LIMIT ?`;

export function followUpText(lead, demoUrl) {
  const name = displayName(lead.name) || 'er salong';
  const subject = `Sv: Gjorde ett förslag på hemsida åt ${name}`;
  const body = ['Hej igen!', '',
    `Jag skickade ett förslag på hemsida för ${name} förra veckan och ville bara höra att det kom fram:`, '',
    demoUrl, '',
    'Sidan ligger kvar i ungefär tre veckor till. Är det inte aktuellt just nu är det helt okej, då hör jag inte av mig mer.', '',
    'Vänliga hälsningar', 'Oliver Norr Wass', 'EnkelWebben – enkelwebben.se', '',
    '---', 'Vill du inte få fler mejl från mig? Svara "nej tack", så hör jag inte av mig igen.',
    'Jag hittade er e-postadress via SCB:s företagsregister. Så hanterar jag uppgifter: enkelwebben.se/integritet'].join('\r\n');
  return { to: String(lead.email).trim(), subject, body };
}

// ── The real sender (plan C3 step 3, live mode) ──────────────────
// Only used when OUTREACH_MODE = 'live' AND the mail account from step 5 is set up (MAIL_API_KEY, MAIL_FROM,
// MAIL_REPLY_TO as Worker secrets/vars). Without all three there is no sender and the night job sends nothing.
// The HTTP call follows Resend's JSON shape (POST /emails: from, to[], subject, text, reply_to, headers) [assumption:
// the provider is Oliver's choice in step 5; another one only means changing this function]. MAIL_API_URL overrides
// the address. We set our own Message-ID so the follow-up can thread onto the first e-mail (In-Reply-To/References).
export function messageId(leadId, kind, day) {
  return `<ew-${kind}-${Number(leadId)}-${String(day).replace(/[^0-9]/g, '')}@enkelwebben.se>`;
}
export function mailSender(env) {
  const fetch = netOf(env);   // the invocation's counted fetch (EW-D1-BUDGET); plain fetch without one
  const key = env.MAIL_API_KEY, from = String(env.MAIL_FROM || ''), replyTo = String(env.MAIL_REPLY_TO || '').trim();
  if (!key || !from.includes('@') || !EMAIL_RE.test(replyTo)) return null;
  const url = env.MAIL_API_URL || 'https://api.resend.com/emails';
  return async msg => {
    if (!EMAIL_RE.test(String(msg.to || ''))) throw new Error('ogiltig mottagare');
    const headers = { 'Message-ID': msg.messageId, 'List-Unsubscribe': `<mailto:${replyTo}?subject=nej%20tack>` };
    if (msg.inReplyTo) { headers['In-Reply-To'] = msg.inReplyTo; headers.References = msg.inReplyTo; }
    const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: [msg.to], reply_to: replyTo, subject: msg.subject, text: msg.body, headers }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.id) throw new Error(`mail-API ${r.status}: ${String(d.message || d.error || d.name || '').slice(0, 120)}`);
    return { id: String(d.id) };
  };
}
