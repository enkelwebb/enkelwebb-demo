// Mail-host check before a first mail (Atlas EW-MXGATE, 2026-12-23). A company whose address's domain has no mail server
// gives a certain bounce, and each bounce hurts the new mailbox's reputation (deliverability check 2026-12-23: 12 of 999
// companies in the saved pools). Looked up with DNS over HTTPS from the Worker, the result is cached on the lead rows.
//
// What holds a company (clear no-mail cases only):
//   no_domain  the domain does not exist (NXDOMAIN)
//   null_mx    the domain says it takes no mail ("0 ." null MX, RFC 7505)
//   none       no MX and no A/AAAA record (nothing to deliver to)
//   dns_fail   the DNS service answered, but the domain's own DNS is broken (SERVFAIL): skip today, not cached
// What passes: an MX record, or only an A/AAAA record (RFC 5321 5.1 "implicit MX": mail servers deliver to the A host).
// Fail open: when the DNS service itself can't be reached or answers nonsense, the company is not held (logged), so a
// DNS outage never stops every mail. The fresh SCB check and the send gate still run after this.

export const DNS_API_BASE = 'https://cloudflare-dns.com/dns-query';
export const HOLD = {
  no_domain: 'ingen e-postserver (domänen finns inte)',
  null_mx: 'ingen e-postserver (domänen tar inte emot mejl)',
  none: 'ingen e-postserver (ingen MX- eller A-post)',
};
export const DNS_FAIL = 'e-postservern gick inte att slå upp (DNS-fel hos domänen): väntar';
// How long a result is trusted: found = 30 days, held = 7 days (a company can set up mail; then it is mailable again).
export const TTL_DAYS = { mx: 30, a: 30, none: 7, null_mx: 7, no_domain: 7 };
// Big mailbox providers always take mail: no lookup needed (about half the pool is on Gmail or Outlook.com).
const KNOWN = new Set(['gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.se', 'outlook.com', 'outlook.se', 'live.com', 'live.se',
  'msn.com', 'icloud.com', 'me.com', 'yahoo.com', 'yahoo.se', 'telia.com']);
// Special-use names (RFC 2606/6761) never appear in SCB's register; the release rehearsal's made-up companies use .invalid.
const SPECIAL = /\.(invalid|test|example|localhost)$/;

export function domainOf(email) {
  const m = /@([^@\s]+)$/.exec(String(email || '').trim().toLowerCase());
  return m ? m[1].replace(/\.$/, '') : '';
}

// The cached result on a lead row: the hold reason while it is fresh, else null. now = Date (missing: any age counts).
export function holdReason(lead, now) {
  const r = HOLD[lead && lead.mail_host];
  if (!r) return null;
  if (!now) return r;
  return fresh(lead, now) ? r : null;
}
// Is the cached result still trusted? (Rows from D1 have 'YYYY-MM-DD HH:MM:SS' in UTC.)
export function fresh(lead, now) {
  if (!lead || !lead.mail_host || !lead.mail_host_at || !TTL_DAYS[lead.mail_host]) return false;
  const at = Date.parse(String(lead.mail_host_at).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(lead.mail_host_at) ? '' : 'Z'));
  return Number.isFinite(at) && (now.getTime() - at) < TTL_DAYS[lead.mail_host] * 86400000;
}

// One DNS question. { status: DNS rcode, answers: [{ type, data }] } or { error } when the service fails.
async function ask(base, name, type, fetchFn) {
  let res;
  try { res = await fetchFn(`${base}?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) }); }
  catch (e) { if (e && (e.name === 'NetBudgetError' || /too many subrequests/i.test(String(e.message || e)))) throw e; return { error: 'nät: ' + String(e && e.message || e).slice(0, 100) }; }   // out of fetches: no answer, not "DNS down" (EW-D1-BUDGET)
  if (!res || !res.ok) return { error: 'svar ' + (res && res.status) };
  let j;
  try { j = await res.json(); } catch { return { error: 'inte JSON' }; }
  if (!j || typeof j.Status !== 'number') return { error: 'okänt svar' };
  return { status: j.Status, answers: Array.isArray(j.Answer) ? j.Answer : [] };
}

// Look up a domain's mail host. Returns { host } with host one of mx | a | none | null_mx | no_domain (cache these),
// { host: 'dns_fail' } (hold today, don't cache), or { host: null, error } (the DNS service failed: fail open).
// host 'skip' = no lookup needed (big provider or a special-use test name).
export async function lookup(domain, { fetchFn = fetch, base = DNS_API_BASE } = {}) {
  const d = String(domain || '').toLowerCase().replace(/\.$/, '');
  if (!d || !d.includes('.')) return { host: 'no_domain' };
  if (KNOWN.has(d) || SPECIAL.test(d)) return { host: 'skip' };
  const mx = await ask(base, d, 'MX', fetchFn);
  if (mx.error) return { host: null, error: mx.error };
  if (mx.status === 3) return { host: 'no_domain' };
  if (mx.status !== 0) return mx.status === 2 ? { host: 'dns_fail' } : { host: null, error: 'rcode ' + mx.status };
  const hosts = mx.answers.filter(a => a && a.type === 15).map(a => String(a.data || '').trim().split(/\s+/));
  if (hosts.length) {
    // Null MX: one record, preference 0, exchange "." (RFC 7505). Any real exchange = mail goes there.
    return hosts.every(h => h[1] === '.' || h[1] === '') ? { host: 'null_mx' } : { host: 'mx' };
  }
  // No MX: RFC 5321 implicit MX = the domain's own address records.
  for (const type of ['A', 'AAAA']) {
    const r = await ask(base, d, type, fetchFn);
    if (r.error) return { host: null, error: r.error };
    if (r.status === 3) return { host: 'no_domain' };
    if (r.status !== 0) return r.status === 2 ? { host: 'dns_fail' } : { host: null, error: 'rcode ' + r.status };
    if (r.answers.some(a => a && (a.type === 1 || a.type === 28))) return { host: 'a' };
  }
  return { host: 'none' };
}
