// Lasting do-not-contact list (EW-SUPPRESS, Atlas 2026-12-23). A company that said "nej tack" or asked to be erased
// stays out of the SCB refill and the picks even after its lead row is deleted (Radera, retention job) or the lead
// table is wiped and imported again. It lives in its own D1 table `suppress`, which no lead delete, reset or retention
// job touches.
//
// What is kept: only what is needed to honour the wish (GDPR art. 5(1)(c), art. 21(3); legal.md row 4;
// vault note projects/enkelwebben/suppress-2026-12-23.md):
//   kind 'org'    = the company's org.nr, only for AB/HB/KB (a legal person; a personnummer-shaped number is never kept)
//   kind 'domain' = the company's own e-mail domain (firma.se), never a free mailbox domain (gmail.com, outlook.com ...)
// plus a reason code ('optout' or 'erasure') and the date. No names, no e-mail addresses, no notes, no free text.
// A sole trader or a free-mail address with no org.nr gives no key at all: nothing personal is ever written here.
import { emailDomain, isLegalEntityNr, isSharedHost } from './leads.js';

export const REASONS = ['optout', 'erasure'];

const orgKey = v => {
  const d = String(v == null ? '' : v).replace(/\D/g, '');
  const ten = d.length === 12 && d.startsWith('16') ? d.slice(2) : d;
  return ten.length === 10 && isLegalEntityNr(ten) ? ten : null;
};
// Free mailboxes leads.js FREE_MAIL does not name (EW-SUPPRESS-b review, 2026-12-23). A free-mail domain stored as a key
// would block every company with an address there, so these never become keys. Swedish ISPs first, then foreign ones.
export const MORE_FREE_MAIL = ['swipnet.se', 'bredband2.com', 'bredband.com', 'ownit.nu', 'ownit.se', 'telia.se', 'telenor.se', 'bostream.nu',
  'chello.se', 'tiscali.se', 'algonet.se', 'email.com', 'live.dk', 'live.no', 'live.fi', 'live.co.uk', 'hotmail.co.uk', 'hotmail.dk', 'hotmail.no',
  'hotmail.fi', 'hotmail.de', 'outlook.dk', 'msn.se', 'yahoo.co.uk', 'yahoo.de', 'ymail.com', 'rocketmail.com', 'gmx.se', 'gmx.de', 'gmx.net',
  'web.de', 'zoho.com', 'yandex.com', 'mail.ru', 'tutanota.com', 'tuta.io', 'pm.me', 'fastmail.com', 'hey.com', 'icloud.se', 'outlook.de', 'qq.com'];
// One form for every domain, wherever it comes from: lower case, no scheme, path, port, "www." or trailing dot, and
// Swedish letters as punycode (frisör.se -> xn--frisr-mua.se), so a key and an address always compare alike.
export function normDomain(v) {
  let s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return null;
  if (s.includes('@')) s = s.slice(s.lastIndexOf('@') + 1);
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.+$/, '');
  if (!s || /[\s@<>"'`,;()\\]/.test(s)) return null;
  try { s = new URL('http://' + s).hostname; } catch { return null; }
  s = s.replace(/\.+$/, '').replace(/^www\./, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z0-9-]{2,}$/.test(s) ? s : null;
}
const isFree = d => MORE_FREE_MAIL.some(f => d === f || d.endsWith('.' + f)) || !emailDomain('x@' + d);
// A bare domain ("firma.se", "@firma.se", "https://www.firma.se/x") or an address; free mailboxes and junk give null.
const domainKey = v => {
  const d = normDomain(v);
  return d && !isFree(d) ? d : null;
};
// The website's host, only for matching (a website never becomes a key: it can be a shared host).
const siteHost = v => {
  const d = normDomain(v);
  return d && !isSharedHost(d) ? d : null;
};

// The keys one opt-out or erasure gives: [{ kind, key }]. src = { org_nr|orgnr, email, domain }.
export function suppressKeys(src) {
  const out = [], seen = new Set();
  const add = (kind, key) => { if (key && !seen.has(kind + key)) { seen.add(kind + key); out.push({ kind, key }); } };
  add('org', orgKey(src && (src.org_nr ?? src.orgnr)));
  add('domain', domainKey(src && src.email));
  add('domain', domainKey(src && src.domain));
  return out;
}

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

// Rows from the table -> the shape O.blocked reads next to the blocklist (kinds supp_org / supp_domain).
export const asGate = rows => (rows || []).map(r => ({ pattern: r.key, kind: r.kind === 'org' ? 'supp_org' : 'supp_domain' }));

// Is this company on the list? lead = { org_nr, email, website } (an SCB row: { orgNr, epost }). list = table rows.
export function suppressedBy(lead, list) {
  if (!list || !list.length) return null;
  const org = orgKey(lead && (lead.org_nr ?? lead.orgNr ?? lead.orgnr));
  const doms = [normDomain(lead && (lead.email ?? lead.epost)), siteHost(lead && lead.website)].filter(Boolean);
  for (const r of list) {
    if (r.kind === 'org' && org && r.key === org) return 'org';
    if (r.kind === 'domain' && doms.some(d => d === r.key || d.endsWith('.' + r.key))) return 'domain';
  }
  return null;
}

// Release day (EW-SUPPRESS-b): leads that said nej tack before this table existed are copied in once, so a later reset,
// Radera or re-import can't bring them back. Only a wish counts (outcome no_contact / not_interested); a do_not_call set
// by an SCB advertising block is not copied (SCB is asked again before every send). Runs once: the meta flag stays, so
// an undo in the admin is not redone at the next start. Answer: the number of keys written.
export async function backfillSuppress(db) {
  if (await db.prepare("SELECT v FROM meta WHERE k = 'suppress_backfill'").first()) return 0;
  const rows = (await db.prepare("SELECT org_nr, email FROM leads WHERE coalesce(outcome, '') IN ('no_contact', 'not_interested')").all()).results;
  const stmts = [];
  for (const r of rows) stmts.push(...suppressStmts(db, suppressKeys(r), 'optout'));
  const n = stmts.length;
  stmts.push(db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('suppress_backfill', date('now'))"));
  // 500 per batch (EW-SEC-b): a batch counts as one query against D1's 50 per invocation (Workers Free); with 50 per
  // batch, more than ~2 200 keys failed ensureSchema, and then every database route, orders too, until it fit.
  for (let i = 0; i < stmts.length; i += 500) await db.batch(stmts.slice(i, i + 500));
  return n;
}

// Nej tack leaves only the list (EW-NEJ-MINIMAL, 2026-12-23). /integritet ("Säga nej") says that after a nej tack only
// org.nr, e-mail address, company domain and date are kept on a block list; the address lives in the vault's optout.csv,
// the org.nr and domain here. So the lead row itself (name, phone, kommun, address, notes, its mail log) goes once the
// company is held by this table: the nightly job deletes a lead that said nej tack (or "kontakta inte") when
//   - it has not ordered (an order is a contract and is kept), and
//   - the mark is at least a day old (a misclick can be undone in the admin the same day with the row intact), and
//   - every key the row gives (org.nr, company e-mail domain) is already on the list, so a refill or import of the same
//     company, by org.nr or by domain, is still refused. A row that gives no key (no AB/HB/KB number, free mailbox) is
//     the only block there is, so it stays (the 6-month job then keeps only name, phone and ort; leads.js RETENTION_SQL).
// The nightly batch after this removes its mail log, queue, calls and demos and keeps the events without the lead.
// Answer: the number of lead rows deleted.
export const OPTED_OUT_SQL = `coalesce(ordered, 0) = 0 AND (coalesce(do_not_call, 0) = 1 OR coalesce(outcome, '') IN ('no_contact', 'not_interested'))
  AND max(coalesce(created_at, ''), coalesce(updated_at, '')) < datetime('now', '-1 day')`;
export async function pruneOptedOut(db, list) {
  if (!list || !list.length) return 0;
  const have = new Set(list.map(r => r.kind + ' ' + r.key));
  const rows = (await db.prepare(`SELECT id, org_nr, email FROM leads WHERE ${OPTED_OUT_SQL}`).all()).results;
  const ids = rows.filter(r => { const k = suppressKeys(r); return k.length && k.every(x => have.has(x.kind + ' ' + x.key)); }).map(r => r.id);
  const stmts = ids.map(id => db.prepare('DELETE FROM leads WHERE id = ?').bind(id));
  // 500 per batch: a batch is one query against D1's 50 per invocation (EW-SEC-b).
  for (let i = 0; i < stmts.length; i += 500) await db.batch(stmts.slice(i, i + 500));
  return ids.length;
}
