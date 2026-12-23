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
import { emailDomain, isLegalEntityNr } from './leads.js';

export const REASONS = ['optout', 'erasure'];

const orgKey = v => {
  const d = String(v == null ? '' : v).replace(/\D/g, '');
  const ten = d.length === 12 && d.startsWith('16') ? d.slice(2) : d;
  return ten.length === 10 && isLegalEntityNr(ten) ? ten : null;
};
// A bare domain ("firma.se", "@firma.se") or an address; free mailboxes and junk give null.
const domainKey = v => {
  const s = String(v == null ? '' : v).trim().toLowerCase().replace(/^@/, '');
  if (!s) return null;
  return emailDomain(s.includes('@') ? s : 'x@' + s);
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

// Is this company on the list? lead = { org_nr, email } (an SCB row: { orgNr, epost }). list = table rows.
export function suppressedBy(lead, list) {
  if (!list || !list.length) return null;
  const org = orgKey(lead && (lead.org_nr ?? lead.orgNr));
  const dom = domainKey(lead && (lead.email ?? lead.epost));
  for (const r of list) {
    if (r.kind === 'org' && org && r.key === org) return 'org';
    if (r.kind === 'domain' && dom && (dom === r.key || dom.endsWith('.' + r.key))) return 'domain';
  }
  return null;
}
