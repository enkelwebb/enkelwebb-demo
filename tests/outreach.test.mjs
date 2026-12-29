// Outreach step 3 through the real Worker and its 5-minute send queue (the only send path since EW-NIGHTLY-RETIRE):
// SQLite as D1, fake SCB, DNS and mail service; nothing goes to the net.
// Run: node tests/outreach.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const worker = (await import('../src/worker.js')).default;
// The approved mail template lives in the Atlas vault (outbox/). Found via ATLAS_VAULT, or next to a repo in
// Desktop/Atlas/code, or from the old clone in Projects/; absent = the word-for-word checks are skipped.
const TEMPLATE = [process.env.ATLAS_VAULT ? process.env.ATLAS_VAULT + '/outbox/enkelwebben-outreach-template.md' : null,
  fileURLToPath(new URL('../../../vault/outbox/enkelwebben-outreach-template.md', import.meta.url)),
  fileURLToPath(new URL('../../../Desktop/Atlas/vault/outbox/enkelwebben-outreach-template.md', import.meta.url))]
  .filter(Boolean).find(p => existsSync(p));
if (!TEMPLATE) console.log('skip: approved template not found (set ATLAS_VAULT); word-for-word checks skipped');
const O = await import('../src/outreach.js');
const { demoSlug } = await import('../src/demo.js');
const logged = []; console.error = (...a) => logged.push(a);
const db = new DatabaseSync(':memory:');
function stmt(sql, args = []) {
  return {
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
const PW = 'test-losenord-123';
const env = { DB: D1, ADMIN_PASSWORD: PW, OUTREACH_MODE: 'trial', SCB_API_KEY: 'k', SCB_API_BASE: 'https://scb.test/v1',
  ASSETS: { fetch: async req => { const p = new URL(req.url).pathname; try { return /^\/mall[\w-]*$/.test(p) ? new Response(readFileSync(new URL('..' + p + '.html', import.meta.url), 'utf8')) : new Response('nf', { status: 404 }); } catch { return new Response('nf', { status: 404 }); } } } };
const SITE = 'https://enkelwebben.se';
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }; const ok = (v, m) => { assert.ok(v, m); n++; };

// 1. The text is word for word the admin's firstMailFor (approved template).
const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin code moved: ' + re); return m[0]; };
const adminFirstMailFor = new Function(`const SITE = 'https://enkelwebben.se';\n${grab(/const mailtoAddr = [^\n]+/)}\n${grab(/const NICHE_LINE = \{[\s\S]*?\};/)}\n${grab(/const EXAMPLE_LINE = \{[\s\S]*?\};/)}\n${grab(/const EXAMPLE_PAGE = \{[^}]*\};/)}\n${grab(/const HOME_PAGE = \{[^}]*\};/)}\n${grab(/function firstMailFor\(l, demoUrl = l\._demo\) \{[\s\S]*?\n\}/)}\nreturn firstMailFor;`)();
for (const [lead, demo] of [[{ name: 'Hårstudio Åsa AB', city: 'Gävle', email: 'info@asa.se', kind: 'salon' }, 'https://enkelwebben.se/demo/harstudio-asa-ab'],
  [{ name: 'Skönhet AB', area: 'Falun', email: 'a@b.se', kind: 'beauty' }, null], [{ email: 'x@y.se' }, null],
  [{ name: 'Gävle El AB', city: 'Gävle', email: 'info@gavleel.se', kind: 'trades' }, 'https://enkelwebben.se/demo/gavle-el-ab'],
  [{ name: 'Falu El AB', area: 'Falun', email: 'a@faluel.se', kind: 'trades' }, null],
  [{ name: 'Gävle Rör AB', city: 'Gävle', email: 'info@gavleror.se', kind: 'plumbing' }, 'https://enkelwebben.se/demo/gavle-ror-ab'],
  [{ name: 'Gävle Måleri AB', city: 'Gävle', email: 'info@gavlemaleri.se', kind: 'painting' }, null],
  [{ name: 'Hår AB', city: 'Gävle', email: 'a@har.se', kind: 'salon' }, null],
  [{ name: 'Skönhet AB', area: 'Falun', email: 'a@b.se', kind: 'beauty' }, 'https://enkelwebben.se/demo/skonhet-ab'],
  [{ name: 'Okänd AB', city: 'Gävle', email: 'a@okand.se', kind: 'car' }, null]]) {
  const a = adminFirstMailFor(lead, demo), w = O.firstMailText(lead, demo);
  eq(a.text, `Till: ${w.to}\nÄmne: ${w.subject}\n\n${w.body.replace(/\r\n/g, '\n')}`, 'same text as the admin for ' + (lead.name || 'no name'));
}
ok(O.firstMailText({ email: 'x@y.se' }, null).body.includes('enkelwebben.se/integritet'), 'privacy line');
// W48b (2026-12-22): the mail says what the front page says. Hosting price 'utan moms'; the signature sends trades
// leads to the front page in their trade's words (same link as the demo banner), salons and beauty to plain enkelwebben.se.
{ const { homeLink } = await import('../src/demo.js');
  const sig = kind => O.firstMailText({ name: 'X AB', city: 'Gävle', email: 'a@b.se', kind }, null).body.split('\r\n').find(x => x.startsWith('EnkelWebben – '));
  eq(sig('trades'), 'EnkelWebben – https://enkelwebben.se/?bransch=el', 'electrician signature: el front page');
  eq(sig('plumbing'), 'EnkelWebben – https://enkelwebben.se/?bransch=vvs', 'plumber signature: vvs front page');
  eq(sig('painting'), 'EnkelWebben – https://enkelwebben.se/?bransch=maleri', 'painter signature: maleri front page');
  for (const k of ['trades', 'plumbing', 'painting']) eq(sig(k), 'EnkelWebben – ' + homeLink(k), 'signature = demo banner link for ' + k);
  for (const k of ['salon', 'barber', undefined]) eq(sig(k), 'EnkelWebben – enkelwebben.se', 'plain signature for ' + k);
  // EW-WALK-b (2026-12-23): beauty leads get the beauty landing page, same link as their demo banner
  eq(sig('beauty'), 'EnkelWebben – https://enkelwebben.se/hemsida-for-skonhetssalonger', 'beauty signature: beauty landing page');
  eq(sig('beauty'), 'EnkelWebben – ' + homeLink('beauty'), 'signature = demo banner link for beauty');
  for (const k of ['salon', 'trades']) {
    const b = O.firstMailText({ name: 'X AB', city: 'Gävle', email: 'a@b.se', kind: k }, 'https://enkelwebben.se/demo/x-ab').body.replace(/\r\n/g, ' ');
    ok(b.includes('från ungefär 350 kr om året utan moms.'), 'hosting price without VAT, like the site: ' + k);
  }
  // Card ew-mail-vs-site items 1, 3, 4 (2026-12-22): upload help priced like the site, no VAT on top, no claim to live in their town
  for (const [k, demo] of [['salon', 'https://enkelwebben.se/demo/x-ab'], ['trades', null]]) {
    const b = O.firstMailText({ name: 'X AB', city: 'Gävle', email: 'a@b.se', kind: k }, demo).body.replace(/\r\n/g, ' ');
    ok(b.includes('och lägga upp den åt er för 500 kr om ni vill.'), 'upload help 500 kr: ' + k);
    ok(b.includes('Den kostar 3 000 kr, en gång, och jag tar ingen månadsavgift. Ingen moms tillkommer.'), 'no VAT on top: ' + k);
    ok(b.includes('Jag bygger enkla hemsidor åt småföretag och hittade ingen hemsida för X AB i Gävle, så '), 'town only as theirs: ' + k);
    ok(!/åt småföretag i |hjälpa till att lägga upp|Enkel Webb\b/.test(b), 'old wording gone: ' + k);
  }
  ok(O.firstMailText({ email: 'x@y.se' }, null).body.includes('hemsida för er salong i er kommun, så här skulle en kunna se ut:'), 'no name, no town: still reads');
  const { textGate } = await import('../src/sequence.js');
  for (const k of ['salon', 'beauty', 'trades', 'plumbing', 'painting'])
    eq(textGate(O.firstMailText({ name: 'X AB', city: 'Gävle', email: 'a@b.se', kind: k }, 'https://enkelwebben.se/demo/x-ab')), null, 'textGate passes: ' + k);
}
ok(O.firstMailText({ email: 'x@y.se' }, null).body.includes('nej tack'), 'opt-out line');
// W49h (mailbox-day walk 2026-12-22): one line per paragraph. Fixed line breaks inside a sentence broke raggedly in a
// phone's mail view ("Domän och / webbhotell"). A line may only run on into the next when it ends a sentence or is a
// signature/footer line. The no-demo mail links another, made-up salon's page, so it does not call it 'era tjänster'.
{ const runOn = new Set(['Vänliga hälsningar', 'Oliver Norr Wass', '---']);
  for (const k of ['salon', 'beauty', 'trades', 'plumbing', 'painting', undefined])
    for (const demo of ['https://enkelwebben.se/demo/x-ab', null]) {
      const lines = O.firstMailText({ name: 'X AB', city: 'Gävle', email: 'a@b.se', kind: k }, demo).body.split('\r\n');
      for (let i = 0; i + 1 < lines.length; i++)
        if (lines[i] && lines[i + 1]) ok(/[.!?:]$/.test(lines[i]) || runOn.has(lines[i]), `no break inside a paragraph (${k}, ${demo ? 'demo' : 'example'}): "${lines[i]}" / "${lines[i + 1]}"`);
      ok(lines.includes('Den kostar 3 000 kr, en gång, och jag tar ingen månadsavgift. Ingen moms tillkommer. Domän och webbhotell betalar ni själva, från ungefär 350 kr om året utan moms. Vill ni ha den kan jag anpassa texter och bilder efter er, och lägga upp den åt er för 500 kr om ni vill.'), 'price paragraph on one line: ' + k);
      ok(lines.includes(`Jag heter Oliver. Jag bygger enkla hemsidor åt småföretag och hittade ingen hemsida för X AB i Gävle, ${demo ? 'så jag gjorde ett förslag på hur en skulle kunna se ut:' : 'så här skulle en kunna se ut:'}`), 'intro on one line: ' + k);
    }
  const sal = demo => O.firstMailText({ name: 'X AB', city: 'Gävle', email: 'a@b.se', kind: 'salon' }, demo).body;
  ok(!sal(null).includes('era tjänster') && sal(null).includes('\r\nDen visar tjänster och priser och har en knapp direkt till bokningen.\r\n'), 'no-demo mail: "Den visar tjänster ... till bokningen"');
  // W49i: the example page belongs to a made-up company, so the no-demo salon/beauty line says nothing is 'theirs'.
  for (const k of ['salon', 'beauty', undefined]) {
    const line = O.firstMailText({ name: 'X AB', city: 'Gävle', email: 'a@b.se', kind: k }, null).body.split('\r\n').find(x => x.startsWith('Den visar'));
    ok(line && !/\b(era|er|ni)\b/.test(line), `no-demo line about the example page has no era/er/ni (${k}): "${line}"`);
  }
  ok(O.firstMailText({ name: 'X AB', city: 'Gävle', email: 'a@b.se', kind: 'beauty' }, null).body.includes('\r\nDen visar behandlingar och priser, adress och öppettider, och har en länk till bokningen.\r\n'), 'no-demo beauty line');
  ok(sal('https://enkelwebben.se/demo/x-ab').includes('\r\nDen visar era tjänster och priser och har en knapp direkt till er bokning.\r\n'), 'own demo keeps "era tjänster"');
  ok(!O.firstMailText({ email: 'x@y.se' }, null).body.includes('era tjänster'), 'no name, no demo: "tjänster"');
}
ok(O.firstMailText({ email: 'x@y.se' }, null).body.includes('SCB:s företagsregister'), 'SCB source line');

// 2. Worker: schema via one request, then leads. EW-NIGHTLY-RETIRE (2026-12-24): every check below runs through the
// 5-minute send queue (planOutreachDay + sendQueued), the only send path left. Until then sections 3-8 ran on the old
// 03:17 engine; each guard it was tested for is asserted here on the queue instead.
await worker.scheduled({}, { ...env, OUTREACH_MODE: undefined });   // creates the schema (the night clean-up)
// org_nr: an AB number per lead (the send gate mails AB/HB/KB only).
const ins = db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, email, city, kind, web_status, score, emailed, email_ok, interested, ordered, do_not_call, chain, wrong_reason, outcome, org_nr)
  VALUES (?, ?, ?, ?, ?, 'Gävle', 'salon', ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?)`);
const add = (i, o = {}) => ins.run(o.source || 'scb', 's' + i, o.name || `Salong ${i} AB`, o.norm || `salong ${i}`, 'email' in o ? o.email : `info@salong${i}.se`,
  o.web || 'none', o.score ?? 50, o.emailed || null, o.dnc || 0, o.chain || 0, o.wrong || null, o.outcome || null, '55900' + String(i).padStart(5, '0'));
for (let i = 1; i <= 20; i++) add(i, { score: 100 - i });
add(21, { score: 999, emailed: '2026-12-01' });                 // already e-mailed
add(22, { score: 999, dnc: 1 });                                  // said no thanks
add(23, { score: 999, web: 'ok' });                               // has a website
add(24, { score: 999, source: 'google' });                        // not SCB
add(25, { score: 999, email: null });                             // no e-mail
add(26, { score: 999, chain: 1 });                                // chain
add(27, { score: 999, outcome: 'has_site' });                     // outcome set
add(28, { score: 998, email: 'info@kedjan.se' });                 // blocked domain
add(29, { score: 997, norm: 'spärrad salong' });                  // blocked name
add(30, { score: 996, email: 'bad "x"@y.se' });                   // odd address
db.prepare(`INSERT INTO blocklist (pattern, kind) VALUES ('kedjan.se', 'domain'), ('spärrad salong', 'name')`).run();

// The network: SCB answers "no restriction", DNS a mail server; only mail-API calls are counted.
const calls = []; let fail = false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url));
  if (u.host === 'scb.test') return Response.json(u.pathname.includes('/juridiskaenheter/') ? { reklamSparrTyp: 1, epostSparrTyp: 1 } : [{ reklamSparrTyp: 1, epostSparrTyp: 1 }]);
  if (u.host === 'cloudflare-dns.com') return Response.json({ Status: 0, Answer: [{ type: 15, data: '10 mx.' + u.searchParams.get('name') + '.' }] });
  calls.push({ url, init, body: JSON.parse(init.body) }); return fail ? new Response('{"message":"down"}', { status: 500 }) : new Response(JSON.stringify({ id: 'id' + calls.length }));
};
const tick = (iso, e = env) => worker.scheduled({ cron: '*/5 * * * *', scheduledTime: Date.parse(iso) }, e);
const runDay = async (date, e = env) => { for (let t = Date.parse(`${date}T05:00:00Z`); t <= Date.parse(`${date}T14:00:00Z`); t += 300000) await tick(new Date(t).toISOString(), e); };
const queue = (day, extra = '') => db.prepare(`SELECT * FROM outreach_queue WHERE day = ?${extra} ORDER BY planned_at, id`).all(day);
const ids = rows => rows.map(r => r.lead_id).sort((a, b) => a - b);
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
// The day limits these checks use (the launch plan's own limits are tested in send-queue.test.mjs).
const LIMITS = { '2027-01-12': 15, '2027-01-13': 3, '2027-01-14': 5, '2027-01-15': 5, '2027-01-18': 5, '2027-01-19': 5, '2027-01-20': 10, '2027-01-21': 3 };
const setSettings = (o = {}) => db.prepare('INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, ?)').run(JSON.stringify({ dayLimits: LIMITS, ...o }));
setSettings();
// Leads as the trial sees them. The mail-server check caches its answer on the lead (mail_host, mail_host_at) in trial too,
// as live would: that is the only lead change a trial may make.
const leadSnap = () => JSON.stringify(db.prepare('SELECT * FROM leads ORDER BY id').all().map(({ mail_host, mail_host_at, ...r }) => r));

// 3. Off by default: no mode, nothing planned, nothing logged.
await tick('2027-01-11T05:00:00Z', { ...env, OUTREACH_MODE: undefined });
await tick('2027-01-11T09:00:00Z', { ...env, OUTREACH_MODE: undefined });
eq(db.prepare('SELECT count(*) c FROM mail_log').get().c, 0, 'off: nothing logged');
eq(db.prepare('SELECT count(*) c FROM outreach_queue').get().c, 0, 'off: nothing planned');

// 4. Trial: the day limit's best eligible companies, in score order; the rest skipped with a reason; nothing else changes.
const before = leadSnap();
await tick('2027-01-12T05:00:00Z');   // 06:00 Stockholm: the day is planned
eq(ids(queue('2027-01-12')), range(1, 15), 'day limit 15: best score first, only eligible');
const skipWhy = id => db.prepare("SELECT detail FROM outreach_events WHERE kind = 'skip' AND lead_id = ? ORDER BY id DESC").get(id)?.detail;
eq([skipWhy(28), skipWhy(29), skipWhy(30)], ['spärrad domän', 'spärrat namn', 'ogiltig e-post'], 'blocked domain, blocked name and odd address skipped with the reason');
ok(!queue('2027-01-12').some(r => r.lead_id > 20), 'none of the ineligible companies is planned');
await runDay('2027-01-12');
const log = db.prepare('SELECT * FROM mail_log ORDER BY id').all();
eq(log.length, 15, '15 trial texts');
eq(ids(log), range(1, 15), 'one per planned company');
ok(log.every(r => r.mode === 'trial' && r.kind === 'first'), 'trial rows');
eq(queue('2027-01-12', " AND status = 'trial'").length, 15, 'every row checked and marked trial');
const l1 = log.find(r => r.lead_id === 1);
eq(l1.to_addr, 'info@salong1.se');
eq(l1.subject, 'Gjorde ett förslag på hemsida åt Salong 1 AB');
ok(l1.body.includes('https://enkelwebben.se/demo/' + demoSlug('Salong 1 AB')), 'demo link in body');
eq(leadSnap(), before, 'no lead changed (not marked e-mailed)');
eq(db.prepare('SELECT count(*) c FROM demos').get().c, 0, 'no demo created in trial');
eq(calls.length, 0, 'trial calls no mail service');

// 5. The next day's plan replaces the trial rows (no pile-up); its day limit is honoured.
await tick('2027-01-13T05:00:00Z');
eq(db.prepare("SELECT count(*) c FROM mail_log WHERE mode = 'trial'").get().c, 0, 'planning the new day clears yesterday\'s trial rows');
await runDay('2027-01-13');
eq(db.prepare("SELECT count(*) c FROM mail_log WHERE mode = 'trial'").get().c, 3, 'replaced, day limit 3');
eq(ids(db.prepare("SELECT lead_id FROM mail_log WHERE mode = 'trial'").all()), [1, 2, 3], 'trial marks nobody: the best three again');
ok(db.prepare("SELECT day FROM mail_log WHERE mode = 'trial'").all().every(r => r.day === '2027-01-13'), 'only today\'s rows');

// 6. Admin can read it; anonymous cannot.
const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: PW }) }), env, {});
const cookie = login.headers.get('set-cookie').split(';')[0];
let r = await worker.fetch(new Request(SITE + '/api/admin/outreach/trial', { headers: { cookie } }), env, {});
eq(r.status, 200); const d = await r.json(); eq(d.mode, 'trial'); eq(d.rows.length, 3);

r = await worker.fetch(new Request(SITE + '/api/admin/outreach/trial'), env, {});
eq(r.status, 401, 'not logged in');

// 6a. Send calendar API (S1): admin-only, read-only.
r = await worker.fetch(new Request(SITE + '/api/admin/outreach/calendar?from=2026-12-21&days=10', { headers: { cookie } }), env, {});
eq(r.status, 200); { const c = await r.json();
  eq(c.from, '2026-12-21'); eq(c.days.length, 10); eq(c.days[0].limit, 10); eq(c.days[3].why, 'Julafton');
  eq(c.slots.length, 10, 'the day is planned in full'); eq(c.nextSendDay, '2026-12-21');
  ok(/^\d{4}-\d{2}-\d{2}$/.test(c.today), 'today in Stockholm'); }
r = await worker.fetch(new Request(SITE + '/api/admin/outreach/calendar?from=2026-12-24', { headers: { cookie } }), env, {});
{ const c = await r.json(); eq(c.slots, [], 'no slots on Christmas Eve'); eq(c.nextSendDay, '2026-12-28'); eq(c.days.length, 30); }
r = await worker.fetch(new Request(SITE + '/api/admin/outreach/calendar?from=junk&days=9999', { headers: { cookie } }), env, {});
{ const c = await r.json(); eq(c.from, c.today, 'bad date = today'); eq(c.days.length, 120, 'capped at 120 days'); }
r = await worker.fetch(new Request(SITE + '/api/admin/outreach/calendar'), env, {});
eq(r.status, 401, 'calendar: not logged in');

// 6b. Follow-ups: only after a sent first mail, only when the settings ask for them, only when due, never to a company
// that answered, said no or was closed, only while its own demo is still up, never twice; counted in the day limit.
const fins = (i, o) => {
  add(i, { score: 1, emailed: o.day, name: `Påminn ${i} AB`, norm: `paminn ${i}` });
  const id = db.prepare('SELECT max(id) id FROM leads').get().id;
  if (o.set) db.prepare(`UPDATE leads SET ${o.set} WHERE id = ?`).run(id);
  db.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status, sent_at) VALUES (?, 0, ?, ?, 'sent', datetime('now'))").run(id, o.day, o.day + 'T08:00:00.000Z');
  if (o.demo !== false) db.prepare(`INSERT INTO demos (slug, lead_id, name, city, created) VALUES (?, ?, ?, 'Gävle', datetime('now', ?))`).run(`paminn-${i}`, id, `Påminn ${i} AB`, `-${o.demoAge ?? 0} days`);
  return id;
};
const fDue = fins(40, { day: '2027-01-04' });
const fDue2 = fins(41, { day: '2027-01-05' });
fins(42, { day: '2027-01-13' });                          // too early
fins(43, { day: '2027-01-04', demoAge: 40 });             // its demo is gone (older than 30 days)
fins(44, { day: '2027-01-04', set: 'answered = 1' });     // answered
fins(45, { day: '2027-01-04', set: "outcome = 'not_interested'" });
fins(46, { day: '2027-01-04', set: 'do_not_call = 1' });
fins(47, { day: '2027-01-04', demo: false });             // no demo to remind about
const fSent = fins(48, { day: '2027-01-04' });
db.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status, sent_at) VALUES (?, 1, '2027-01-11', '2027-01-11T08:00:00.000Z', 'sent', datetime('now'))").run(fSent);   // already reminded
await tick('2027-01-14T05:00:00Z');
eq(queue('2027-01-14').filter(r => r.step > 0).length, 0, 'default settings: no reminders, one mail per company (Oliver 2026-12-18)');
await runDay('2027-01-14');
setSettings({ followUps: 1 });
await tick('2027-01-15T05:00:00Z');
const fq = queue('2027-01-15');
eq(ids(fq.filter(r => r.step === 1)), [fDue, fDue2], 'only the 2 due follow-ups');
eq(fq.filter(r => r.step > 1).length, 0, 'never a second reminder');
eq(fq.length, 5, 'follow-ups count in the day limit (2 + 3 first mails)');
await runDay('2027-01-15');
const tl = db.prepare("SELECT lead_id, kind, subject, body FROM mail_log WHERE mode = 'trial' ORDER BY id").all();
eq(ids(tl.filter(r => r.kind === 'followup')), [fDue, fDue2], 'trial texts for the 2 reminders');
const fu40 = tl.find(r => r.lead_id === fDue);
eq(fu40.subject, 'Sv: Gjorde ett förslag på hemsida åt Påminn 40 AB');
ok(fu40.body.includes('https://enkelwebben.se/demo/paminn-40') && fu40.body.includes('nej tack') && fu40.body.includes('SCB'), 'follow-up has demo link, opt-out, source');
const draft = TEMPLATE && readFileSync(TEMPLATE, 'utf8').match(/Hej igen![\s\S]*?integritet/);
if (draft) eq(fu40.body.replace(/\r\n/g, '\n'), draft[0].replace('{foretag}', 'Påminn 40 AB').replace('{demo_lank}', 'https://enkelwebben.se/demo/paminn-40').replace('{kalla}', 'SCB:s företagsregister').replace(/\r\n/g, '\n'), 'follow-up = the draft word for word');
setSettings();   // one mail per company again for the checks below

// 7. Pure pick rule: blocked reasons.
eq(O.blocked({ email: 'a@sub.kedjan.se' }, [{ kind: 'domain', pattern: 'kedjan.se' }]), 'spärrad domän');
eq(O.blocked({ email: 'a@notkedjan.se' }, [{ kind: 'domain', pattern: 'kedjan.se' }]), null, 'look-alike domain not blocked');
eq(logged.length, 0, 'no errors logged: ' + JSON.stringify(logged).slice(0, 200));

// 8. Live mode. Without the mail account: nothing is sent, no lead is marked, no demo made; each row says why.
const live = { ...env, OUTREACH_MODE: 'live' };
const leadsBefore = leadSnap();
const logBefore = JSON.stringify(db.prepare("SELECT * FROM mail_log WHERE mode <> 'trial' ORDER BY id").all());
const demosBefore = db.prepare('SELECT count(*) c FROM demos').get().c;
await runDay('2027-01-18', live);
eq(JSON.stringify(db.prepare("SELECT * FROM mail_log WHERE mode <> 'trial' ORDER BY id").all()), logBefore, 'live without account: mail_log unchanged');
eq(leadSnap(), leadsBefore, 'live without account: no lead changed');
eq(db.prepare('SELECT count(*) c FROM demos').get().c, demosBefore, 'live without account: no demo made');
eq(calls.length, 0, 'live without account: no mail call');
ok(queue('2027-01-18').length === 5 && queue('2027-01-18').every(r => r.status === 'skipped' && r.reason === 'inget mejlkonto'), 'every row skipped: inget mejlkonto');
// A leftover OUTREACH_FOLLOW_UPS=on (the old engine's switch) changes nothing: the stored settings decide.
const acct = { ...live, OUTREACH_FOLLOW_UPS: 'on', MAIL_API_KEY: 're_test', MAIL_FROM: 'Oliver på EnkelWebben <hej@enkelwebben.se>', MAIL_REPLY_TO: 'hej@enkelwebben.se' };
eq(O.mailSender({ ...acct, MAIL_REPLY_TO: 'nope' }), null, 'bad reply-to = no sender');

// With the account: first mails with a real demo each, the day limit holds.
await runDay('2027-01-19', acct);
eq(calls.length, 5, 'day limit 5: 5 first mails, no reminders (followUps 0)');
ok(!calls.some(c => ['info@salong40.se', 'info@salong41.se'].includes(c.body.to[0])), 'no reminder while the settings say one mail per company');
ok(calls.every(c => c.url === 'https://api.resend.com/emails' && c.init.headers.authorization === 'Bearer re_test'), 'API address and key');
eq(calls.map(c => c.body.to[0]).sort(), ['info@salong1.se', 'info@salong2.se', 'info@salong3.se', 'info@salong4.se', 'info@salong5.se'], 'first mails to the best 5');
ok(calls.every(c => c.body.reply_to === 'hej@enkelwebben.se' && c.body.headers['List-Unsubscribe'] === '<mailto:hej@enkelwebben.se?subject=nej%20tack>'), 'reply-to + unsubscribe header');
ok(calls.every(c => c.body.headers['In-Reply-To'] === undefined), 'first mails carry no thread header');
const d1 = db.prepare("SELECT slug FROM demos WHERE lead_id = 1").get();
ok(d1 && calls.find(c => c.body.to[0] === 'info@salong1.se').body.text.includes(`https://enkelwebben.se/demo/${d1.slug}`), 'first mail links the demo that now exists');
eq(db.prepare("SELECT id FROM leads WHERE emailed = '2027-01-19' ORDER BY id").all().map(r => r.id), [1, 2, 3, 4, 5], 'only the 5 sent salons marked e-mailed that day');
eq(db.prepare("SELECT count(*) c FROM mail_log WHERE mode = 'sent' AND day = '2027-01-19'").get().c, 5, '5 sent rows');
ok(db.prepare("SELECT msg_id FROM mail_log WHERE mode = 'sent' AND lead_id = 1").get().msg_id.endsWith('@enkelwebben.se>'), 'our Message-ID stored');

// Same day again: the limit is per day, nothing more goes out.
await tick('2027-01-19T15:00:00Z', acct);
await runDay('2027-01-19', acct);
eq(calls.length, 5, 'more ticks the same day send nothing');

// The service fails: two failures in a row stop the tick; those companies are not marked and not retried automatically.
fail = true;
await tick('2027-01-20T05:00:00Z', acct);   // plans 10
await tick('2027-01-20T14:00:00Z', acct);   // every row is due
eq(calls.length, 7, 'stopped after 2 failures');
const failedIds = db.prepare("SELECT lead_id FROM mail_log WHERE mode = 'failed' ORDER BY id").all().map(r => r.lead_id);
eq(failedIds.length, 2);
ok(failedIds.every(id => id >= 6 && id <= 15), 'the failed ones are from the day\'s plan: ' + failedIds);
eq(db.prepare(`SELECT count(*) c FROM leads WHERE id IN (${failedIds.join(',')}) AND emailed IS NOT NULL`).get().c, 0, 'failed = not marked e-mailed');
ok(db.prepare("SELECT error FROM mail_log WHERE mode = 'failed' LIMIT 1").get().error.includes('500'), 'error kept');
ok(logged.some(a => String(a[0]).includes('två misslyckade')), 'stop is logged');
fail = false; logged.length = 0;
for (const t of ['14:05', '14:10', '14:15']) await tick(`2027-01-20T${t}:00Z`, acct);
const failedAddr = failedIds.map(id => `info@salong${id}.se`);
eq(calls.length, 15, 'the other 8 rows of the day go out on the next ticks');
ok(!calls.slice(7).some(c => failedAddr.includes(c.body.to[0])), 'the next ticks skip the failed ones');
eq(queue('2027-01-20', " AND status = 'failed'").length, 2, 'the failed rows stay failed');
// Trial never sees the sent or failed companies again either.
const done = new Set(db.prepare("SELECT lead_id FROM mail_log WHERE mode IN ('sent', 'failed')").all().map(r => r.lead_id));
await tick('2027-01-21T05:00:00Z');
eq(ids(queue('2027-01-21')), range(1, 20).filter(id => !done.has(id)).slice(0, 3), 'trial plans the next best, skipping sent and failed');
ok(!queue('2027-01-21').some(r => failedIds.includes(r.lead_id)), 'no failed company is planned again');
// The admin's 'Visa demo' button (same ensureDemo): an existing demo keeps its address, a new one is created once.
const post = id => worker.fetch(new Request(SITE + `/api/admin/leads/${id}/demo`, { method: 'POST', headers: { cookie, origin: SITE, 'x-ew': '1', 'content-type': 'application/json' }, body: '{}' }), live, {});
r = await post(1); eq(r.status, 200); eq((await r.json()).url, `${SITE}/demo/${d1.slug}`, 'admin button reuses the demo the mail linked');
r = await post(19); eq(r.status, 200); const d19 = (await r.json()).slug;
r = await post(19); eq((await r.json()).slug, d19, 'same salon, same address');
eq(db.prepare('SELECT count(*) c FROM demos WHERE lead_id = 19').get().c, 1, 'one demo row');
globalThis.fetch = realFetch;
eq(logged.length, 0, 'no errors in live runs: ' + JSON.stringify(logged).slice(0, 200));

console.log(`outreach: ${n} checks passed`);

// Trades (elfirmor): the approved template's trades line, and mall3 as the example page when no own demo exists.
{
  const t = O.firstMailText({ name: 'Gävle El AB', city: 'Gävle', email: 'info@gavleel.se', kind: 'trades' }, null);
  assert.ok(t.body.includes('kunder kan ringa eller mejla er direkt för en offert'), 'trades line');
  assert.ok(t.body.includes('https://enkelwebben.se/mall3.html') && !t.body.includes('mall1'), 'trades example page is mall3');
  const p = O.firstMailText({ name: 'Gävle Rör AB', city: 'Gävle', email: 'info@gavleror.se', kind: 'plumbing' }, null);
  assert.ok(p.body.includes('direkt för en offert') && p.body.includes('https://enkelwebben.se/mall3-vvs.html'), 'plumbing: trades line + mall3-vvs example');
  const m = O.firstMailText({ name: 'Gävle Måleri AB', city: 'Gävle', email: 'info@gavlemaleri.se', kind: 'painting' }, null);
  assert.ok(m.body.includes('direkt för en offert') && m.body.includes('https://enkelwebben.se/mall3-maleri.html'), 'painting: trades line + mall3-maleri example');
  const s2 = O.firstMailText({ name: 'Hår AB', city: 'Gävle', email: 'a@b.se', kind: 'salon' }, null);
  assert.ok(s2.body.includes('/mall1.html'), 'salons keep mall1');
  const tpl = TEMPLATE ? readFileSync(TEMPLATE, 'utf8') : null;
  if (tpl) assert.ok(tpl.includes('`Den visar vad ni gör och vilket område ni jobbar i, och kunder kan ringa eller mejla er direkt för en offert.`'), 'trades line is word for word the approved template');
}

// Beauty (W48a): the line describes what the beauty demo (mall1) shows. mall1 has no gallery, so no promise of one.
{
  const b = O.firstMailText({ name: 'Skönhet AB', city: 'Falun', email: 'a@b.se', kind: 'beauty' }, 'https://enkelwebben.se/demo/skonhet-ab');
  assert.ok(b.body.includes('Den visar era behandlingar och priser, var ni finns och när ni har öppet, och har en länk till bokningen.'), 'beauty line: treatments, prices, address, hours, booking');
  assert.ok(!/bilder på ert arbete|galleri/i.test(b.body), 'beauty mail promises no gallery (mall1 has none)');
  assert.ok(!/galleri|gallery/i.test(readFileSync(new URL('../mall1.html', import.meta.url), 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/<style[\s\S]*?<\/style>/g, '')), 'mall1 really has no gallery');
}
