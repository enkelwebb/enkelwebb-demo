// Hand-sent mails (H1, card ew-outreach-under-100 B): Atlas fetches the week's picks with STATS_TOKEN, drafts them in
// Oliver's Outlook, and marks each sent once it is in Sent. SQLite as D1, fake SCB, nothing goes to the net.
// Run: node tests/handsend.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { listRows } from './lead-list.mjs';   // the admin's own decoder of GET leads (EW-LEADLIST-SLIM)

registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const worker = (await import('../src/worker.js')).default;
console.error = () => {};
const db = new DatabaseSync(':memory:');
function stmt(sql, args = []) {
  return {
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    raw: async () => db.prepare(sql).all(...args).map(r => Object.values(r)),   // D1 .raw(): rows as arrays (EW-LEADLIST-SLIM)
    first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
const SITE = 'https://enkelwebben.se', TOKEN = 'atlas-stats-token-0123456789';
const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123', STATS_TOKEN: TOKEN, OUTREACH_MODE: 'trial', SCB_API_KEY: 'k', SCB_API_BASE: 'https://scb.test/v1',
  ASSETS: { fetch: async req => { const p = new URL(req.url).pathname; try { return /^\/mall[\w-]*$/.test(p) ? new Response(readFileSync(new URL('..' + p + '.html', import.meta.url), 'utf8')) : new Response('nf', { status: 404 }); } catch { return new Response('nf', { status: 404 }); } } } };
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }; const ok = (v, m) => { assert.ok(v, m); n++; };

const RESTRICTED = '5590000003'; let scbCalls = 0;
// Fake DNS over HTTPS (EW-MXGATE): domains in DNS answer as listed, every other one has a mail server; dnsDown = the
// service itself fails. dnsAsked lists every question ('domain TYPE').
const dnsAsked = [], DNS = {}; let dnsDown = false;
globalThis.fetch = async url => {
  const u = new URL(url);
  if (u.host === 'cloudflare-dns.com') {
    const name = u.searchParams.get('name'), type = u.searchParams.get('type'); dnsAsked.push(name + ' ' + type);
    if (dnsDown) return new Response('down', { status: 503 });
    return Response.json(DNS[name]?.[type] || { Status: 0, Answer: [{ name, type: 15, data: '10 mx.' + name + '.' }] });
  }
  if (u.host !== 'scb.test') throw new Error('unexpected fetch ' + url);
  scbCalls++;
  const org = u.pathname.match(/(\d{10,12})/)[1].slice(-10);
  if (u.pathname.includes('/juridiskaenheter/')) return Response.json({ reklamSparrTyp: 1, epostSparrTyp: 1 });
  return Response.json(org === RESTRICTED ? [{ reklamSparrTyp: 2, epostSparrTyp: 1 }] : [{ reklamSparrTyp: 1, epostSparrTyp: 1 }]);
};
await worker.fetch(new Request(SITE + '/admin'), env, {});   // schema
const ins = db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, email, city, kind, web_status, score, org_nr) VALUES ('scb', ?, ?, ?, ?, 'Gävle', ?, 'none', ?, ?)`);
const org = i => '55900000' + String(i).padStart(2, '0');
for (let i = 1; i <= 9; i++) ins.run(org(i), `Salong ${i} AB`, `salong ${i}`, i === 4 ? 'anna.berg@salong4.se' : `info@salong${i}.se`, i % 3 === 0 ? 'trades' : 'salon', 100 - i, org(i));
ins.run('8501011234', 'Enskild Firma', 'enskild firma', 'info@ef.se', 'salon', 99, '8501011234');   // sole trader
db.prepare("INSERT INTO blocklist (pattern, kind) VALUES ('salong2.se', 'domain')").run();
const idOf = i => db.prepare('SELECT id FROM leads WHERE org_nr = ?').get(org(i)).id;

const call = (path, method = 'GET', tok = TOKEN) => worker.fetch(new Request(SITE + path, { method, headers: tok ? { authorization: 'Bearer ' + tok } : {} }), env, {});

// 1. Only with the right token; without STATS_TOKEN the route does not exist.
eq((await call('/api/stats/handsend', 'GET', null)).status, 401, 'no token');
eq((await call('/api/stats/handsend', 'GET', 'wrong-token-wrong-token-wrong')).status, 401, 'wrong token');
eq((await worker.fetch(new Request(SITE + '/api/stats/handsend'), { ...env, STATS_TOKEN: '' }, {})).status, 404, 'no token configured');
eq((await call('/api/stats/handsend', 'POST')).status, 405, 'picks are GET only');

// 2. Five picks, in score order, with the same rules as the automatic sender.
let r = await call('/api/stats/handsend?n=5'); eq(r.status, 200); let d = await r.json();
const ids = d.picks.map(p => p.id);
eq(ids.length, 5, 'five picks');
ok(!ids.includes(idOf(2)), 'blocked domain skipped');
ok(!ids.includes(idOf(4)), "a person's address skipped");
ok(!ids.includes(idOf(3)), 'fresh SCB workplace restriction skipped');
eq(db.prepare('SELECT do_not_call FROM leads WHERE id = ?').get(idOf(3)).do_not_call, 1, 'and never contacted again');
ok(!ids.includes(db.prepare("SELECT id FROM leads WHERE org_nr = '8501011234'").get().id), 'sole trader skipped');
eq(ids, [1, 5, 6, 7, 8].map(idOf), 'highest score first');
const p1 = d.picks[0];
ok(p1.demo_url.startsWith(SITE + '/demo/') && p1.body.includes(p1.demo_url), 'own demo page, link in the text');
eq(db.prepare('SELECT count(*) c FROM demos').get().c, 5, 'demo pages created');
ok(/Oliver Norr Wass/.test(p1.body) && /nej tack/.test(p1.body) && /SCB/.test(p1.body) && p1.subject === 'Gjorde ett förslag på hemsida åt Salong 1 AB', 'approved first-mail text word for word');
eq(p1.to, 'info@salong1.se');
eq(db.prepare("SELECT count(*) c FROM mail_log WHERE mode = 'hand'").get().c, 5, 'held as hand drafts');
eq(db.prepare('SELECT count(*) c FROM leads WHERE emailed IS NOT NULL').get().c, 0, 'nothing marked e-mailed yet');

// 3. Asking again gives the same five (no new SCB checks, no new demos); the automatic queue can't pick them.
const before = scbCalls;
d = await (await call('/api/stats/handsend?n=5')).json();
eq(d.picks.map(p => p.id), ids, 'same open drafts again'); eq(scbCalls, before, 'no new SCB checks');
eq(db.prepare('SELECT count(*) c FROM demos').get().c, 5, 'no new demos');
await worker.scheduled({ cron: '*/5 * * * *', scheduledTime: Date.parse('2026-12-22T05:00:00Z') }, env);
const queued = db.prepare('SELECT lead_id FROM outreach_queue').all().map(x => x.lead_id);
ok(ids.every(id => !queued.includes(id)), 'the automatic sender never plans a hand-picked company');
ok(queued.includes(idOf(9)), 'it planned the next company instead');
const ex = await (await call('/api/stats/handsend?n=6')).json();
ok(!ex.picks.some(p => p.id === idOf(9)), 'a company planned by the queue is not hand-picked');
db.prepare("UPDATE mail_log SET mode = 'hand_dropped' WHERE mode = 'hand' AND lead_id NOT IN (" + ids.join(',') + ')').run();
db.prepare('DELETE FROM outreach_queue').run();   // the trial day is over

// 4. Sent: lead marked e-mailed, event logged, it never comes back; dropped: it can be picked again later.
eq((await call(`/api/stats/handsend/${ids[0]}/sent`, 'GET')).status, 405, 'marking is POST only');
r = await call(`/api/stats/handsend/${ids[0]}/sent`, 'POST'); eq(r.status, 200);
ok(db.prepare('SELECT emailed FROM leads WHERE id = ?').get(ids[0]).emailed, 'lead e-mailed');
eq(db.prepare("SELECT mode FROM mail_log WHERE lead_id = ?").get(ids[0]).mode, 'sent');
eq(db.prepare("SELECT detail FROM outreach_events WHERE lead_id = ? AND kind = 'sent'").get(ids[0]).detail, 'skickat för hand');
eq((await call(`/api/stats/handsend/${ids[0]}/sent`, 'POST')).status, 404, 'cannot be marked twice');
eq((await call(`/api/stats/handsend/${ids[1]}/drop`, 'POST')).status, 200, 'draft dropped');
d = await (await call('/api/stats/handsend?n=5')).json();
// n is the day's total (EW-SEND-REVIEW-2): one mail was sent today, so 4 more; the answer says so.
eq(d.picks.length, 4, '1 sent today + 4 picks = 5');
eq([d.sent_today, d.cap, d.capped], [1, 5, true], 'the answer names what was sent today');
ok(!d.picks.some(p => p.id === ids[0]), 'a sent company never comes back');
ok(d.picks.some(p => p.id === ids[1]), 'a dropped one can be picked again');
d = await (await call('/api/stats/handsend?n=6')).json();
eq(d.picks.length, 5, 'a cap of 6: one more place');
ok(d.picks.some(p => p.id === idOf(9)), 'the next one fills the free place');

// 5. A company that says "nej tack" while its draft waits is dropped; the emergency stop gives nothing.
db.prepare("INSERT INTO outreach_events (lead_id, kind, step, detail) VALUES (?, 'decline', 0, 'nej tack')").run(ids[2]);
d = await (await call('/api/stats/handsend?n=5')).json();
ok(!d.picks.some(p => p.id === ids[2]) && d.skipped.some(s => s.id === ids[2]), 'declined while waiting: dropped');
eq(db.prepare("SELECT mode FROM mail_log WHERE lead_id = ? ORDER BY id DESC").get(ids[2]).mode, 'hand_dropped');
db.prepare("INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, '{\"emergencyStop\":true}')").run();
d = await (await call('/api/stats/handsend?n=5')).json();
eq(d.picks.length, 0, 'emergency stop: nothing'); ok(d.stopped);

// 6. With a Google key configured, a 'none' company waits for Google's website check (task G2, 2026-12-19: the key had
//    expired and the refill could not check anyone); checked ones and ones whose own check found something still go.
db.prepare('DELETE FROM outreach_settings').run();
db.prepare("UPDATE mail_log SET mode = 'hand_dropped' WHERE mode = 'hand'").run();
const gIns = db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, email, city, kind, web_status, score, org_nr, google_checked_at) VALUES ('scb', ?, ?, ?, ?, 'Gävle', 'salon', ?, 200, ?, ?)`);
gIns.run(org(11), 'Ej Googlad AB', 'ej googlad', 'info@ejgooglad.se', 'none', org(11), null);
gIns.run(org(12), 'Googlad AB', 'googlad', 'info@googlad.se', 'none', org(12), '2026-12-18 01:00:00');
gIns.run(org(13), 'Bokad AB', 'bokad', 'info@bokad.se', 'bokadirekt', org(13), null);
const genv = { ...env, GOOGLE_MAPS_KEY: 'test-key' };
d = await (await worker.fetch(new Request(SITE + '/api/stats/handsend?n=10', { headers: { authorization: 'Bearer ' + TOKEN } }), genv, {})).json();
const gIds = d.picks.map(p => p.id);
ok(!gIds.includes(idOf(11)) && d.skipped.some(s => s.id === idOf(11) && s.why === 'Google-kontroll saknas'), 'none + not Google-checked: waits');
ok(gIds.includes(idOf(12)), 'none + Google-checked: picked');
ok(gIds.includes(idOf(13)), 'bokadirekt (own check found something): picked without Google');
eq(db.prepare("SELECT count(*) c FROM mail_log WHERE lead_id = ?").get(idOf(11)).c, 0, 'nothing held for the waiting company');
db.prepare("UPDATE mail_log SET mode = 'hand_dropped' WHERE mode = 'hand'").run();
d = await (await call('/api/stats/handsend?n=10')).json();
ok(d.picks.some(p => p.id === idOf(11)), 'without a Google key the free check is enough (old behaviour)');
ok(d.picks.every(p => !p.web_check), 'and no Atlas check is asked for');
db.prepare("UPDATE mail_log SET mode = 'hand_dropped' WHERE mode = 'hand'").run();

// 7. Key broken (task G4, 2026-12-19): ?unchecked=1 lets the waiting company through, flagged web_check 'atlas', so
//    Atlas searches for a website itself before drafting; /hassite drops it for good.
const gcall = (path, method = 'GET') => worker.fetch(new Request(SITE + path, { method, headers: { authorization: 'Bearer ' + TOKEN } }), genv, {});
d = await (await gcall('/api/stats/handsend?n=10&unchecked=1')).json();
let w = d.picks.find(p => p.id === idOf(11));
ok(w && w.web_check === 'atlas', 'unchecked=1: picked, flagged for an Atlas website check');
ok(!d.picks.find(p => p.id === idOf(12)).web_check && !d.picks.find(p => p.id === idOf(13)).web_check, 'Google-checked and bokadirekt picks are not flagged');
ok(d.picks.filter(p => p.web_check).length > 1, 'the other unchecked companies are flagged too');
d = await (await gcall('/api/stats/handsend?n=10')).json();
w = d.picks.find(p => p.id === idOf(11));
ok(w && w.web_check === 'atlas', 'the open draft keeps its flag when asked again without unchecked');
eq((await gcall(`/api/stats/handsend/${idOf(11)}/hassite`, 'GET')).status, 405, 'hassite is POST only');
eq((await gcall(`/api/stats/handsend/${idOf(11)}/hassite`, 'POST')).status, 200, 'has a website: dropped');
eq(db.prepare("SELECT mode FROM mail_log WHERE lead_id = ? ORDER BY id DESC").get(idOf(11)).mode, 'hand_dropped');
eq(db.prepare('SELECT wrong_reason FROM leads WHERE id = ?').get(idOf(11)).wrong_reason, 'has_site', 'lead marked has_site');
eq(db.prepare("SELECT detail FROM outreach_events WHERE lead_id = ? ORDER BY id DESC").get(idOf(11)).detail, 'har hemsida (Atlas-kontroll)');
db.prepare("UPDATE mail_log SET mode = 'hand_dropped' WHERE mode = 'hand'").run();
d = await (await gcall('/api/stats/handsend?n=10&unchecked=1')).json();
ok(!d.picks.some(p => p.id === idOf(11)), 'a company with a website never comes back');
eq((await gcall(`/api/stats/handsend/${idOf(11)}/hassite`, 'POST')).status, 404, 'no open draft: 404');

// 8. Many companies with a person's address and the highest score must not crowd out the ones we may mail (2026-12-21).
const many = db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, email, city, kind, web_status, score, org_nr) VALUES ('scb', ?, ?, ?, ?, 'Gävle', 'salon', 'none', ?, ?)`);
for (let i = 0; i < 70; i++) { const o = '55930' + String(10000 + i); many.run(o, `Person ${i} AB`, `person ${i}`, `anna.svensson@p${i}.se`, 500, o); }
many.run('5594000001', 'Längst Ner AB', 'langst ner', 'info@langstner.se', 1, '5594000001');
d = await (await call('/api/stats/handsend?n=10')).json();
ok(d.picks.some(p => p.name === 'Längst Ner AB'), 'the company below 70 personal addresses is still picked');
ok(!d.picks.some(p => /^anna\./.test(p.to)), 'and no personal address is');

// 9. Put a proposal up again (W35): the page for old demo links says "answer the mail and see it again".
const again = async (body, method = 'POST', tok = TOKEN) => { const x = await worker.fetch(new Request(SITE + '/api/stats/handsend/demo', { method, headers: tok ? { authorization: 'Bearer ' + tok } : {}, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) }), env, {}); return { status: x.status, ...(await x.json()) }; };
const page = async slug => (await worker.fetch(new Request(SITE + '/demo/' + slug), env, {})).status;
const L1 = ids[0], slug1 = db.prepare("SELECT demo_slug s FROM mail_log WHERE lead_id = ? AND mode = 'sent'").get(L1).s;
const age = (slug, days) => db.prepare("UPDATE demos SET created = datetime('now', ?) WHERE slug = ?").run('-' + days + ' days', slug);
const created = slug => db.prepare("SELECT julianday('now') - julianday(created) d FROM demos WHERE slug = ?").get(slug)?.d;
eq((await again({ who: slug1 }, 'POST', null)).status, 401, 'no token');
eq((await again({}, 'GET')).status, 405, 'POST only');
eq((await again({})).status, 400, 'nothing asked for');
eq((await again({ who: 'finns-inte' })).status, 404, 'unknown demo');
eq((await again({ who: 'info@salong9.se' })).status, 404, 'never mailed: no demo for them');
age(slug1, 31); eq(await page(slug1), 404, 'the proposal has expired');
let a = await again({ who: slug1, dry: true }); eq([a.status, a.id, a.to, a.dry], [200, L1, 'info@salong1.se', true], 'dry: looked up');
eq(await page(slug1), 404, 'and nothing changed');
a = await again({ who: SITE + '/demo/' + slug1 + '?x=1' });
eq([a.status, a.demo_url, a.same_link], [200, SITE + '/demo/' + slug1, true], 'up again at the address in the mail');
eq(a.until, db.prepare("SELECT date('now', '+30 days') d").get().d, '30 new days'); eq(await page(slug1), 200);
eq(db.prepare("SELECT count(*) c FROM outreach_events WHERE lead_id = ? AND kind = 'demo_again'").get(L1).c, 1, 'logged once');
age(slug1, 29); a = await again({ who: ' INFO@Salong1.se ' }); ok(a.status === 200 && created(slug1) < 1, 'a proposal about to expire also gets 30 new days, found by mail address');
db.prepare('DELETE FROM demos WHERE slug = ?').run(slug1); a = await again({ who: String(L1) }); ok(a.same_link && await page(slug1) === 200, 'works after the night has deleted the row, found by id');
db.prepare('UPDATE demos SET lead_id = ? WHERE slug = ?').run(ids[3], slug1);
a = await again({ who: String(L1) }); ok(a.status === 200 && !a.same_link && a.demo_url === `${SITE}/demo/${slug1}-${L1}`, "another company now has the address: own new one, theirs untouched");
eq(db.prepare('SELECT lead_id l FROM demos WHERE slug = ?').get(slug1).l, ids[3]);
db.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, demo_slug, day) VALUES (?, 'first', 'sent', 'info@salong6.se', ?, '2026-12-22')").run(ids[3], slug1);
a = await again({ who: slug1 }); eq([a.status, a.ids.length], [409, 2], 'two companies fit: asks for the id, never guesses');
db.prepare('DELETE FROM demos').run();
db.prepare("INSERT INTO outreach_events (lead_id, kind, step) VALUES (?, 'decline', 0)").run(L1);
a = await again({ who: String(L1) }); ok(a.status === 409 && /tackade nej/.test(a.error), 'said nej tack: refused');
db.prepare("DELETE FROM outreach_events WHERE lead_id = ? AND kind = 'decline'").run(L1); db.prepare('UPDATE leads SET do_not_call = 1 WHERE id = ?').run(L1);
eq((await again({ who: String(L1) })).status, 409, 'blocked: refused');
db.prepare('UPDATE leads SET do_not_call = 0 WHERE id = ?').run(L1); db.prepare("INSERT INTO blocklist (pattern, kind) VALUES ('salong1.se', 'domain')").run();
eq((await again({ who: String(L1) })).status, 409, 'domain on the block list: refused');
db.prepare("DELETE FROM blocklist WHERE pattern = 'salong1.se'").run(); db.prepare('DELETE FROM leads WHERE id = ?').run(L1);
eq((await again({ who: String(L1) })).status, 404, 'deleted company: gone for good');
eq(db.prepare('SELECT count(*) c FROM demos').get().c, 0, 'no refusal made a demo');

// 10. No first mail to a domain without a mail server (EW-MXGATE, 2026-12-23: 12 of 999 pool companies). Held with the
//     reason, the answer cached per domain on the lead rows; an address with only an A record is mailable (RFC 5321
//     implicit MX); the big mailbox providers are never looked up; a DNS outage lets the pick through, marked.
db.prepare("UPDATE mail_log SET mode = 'hand_dropped' WHERE mode = 'hand'").run();
const none = { MX: { Status: 0, Authority: [{ type: 6 }] }, A: { Status: 0 }, AAAA: { Status: 0 } };
Object.assign(DNS, {
  'finnsinte.se': { MX: { Status: 3 } },
  'nullmx.se': { MX: { Status: 0, Answer: [{ type: 15, data: '0 .' }] } },
  'baraa.se': { MX: { Status: 0 }, A: { Status: 0, Answer: [{ type: 1, data: '192.0.2.10' }] } },
  'ingenpost.se': none, 'delad.se': none,
  'trasig.se': { MX: { Status: 2 } },
});
const mxIns = db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, email, city, kind, web_status, score, org_nr) VALUES ('scb', ?, ?, ?, ?, 'Gävle', 'salon', 'none', ?, ?)`);
const mxLeads = [['Ingen Doman AB', 'info@finnsinte.se'], ['Null Mx AB', 'info@nullmx.se'], ['Bara A AB', 'info@baraa.se'], ['Ingen Post AB', 'info@ingenpost.se'],
  ['Trasig Dns AB', 'info@trasig.se'], ['Gmailbolaget AB', 'kontakt.gmailbolaget@gmail.com'], ['Delad Ett AB', 'info@delad.se'], ['Delad Tva AB', 'kontakt@delad.se']];
mxLeads.forEach(([name, email], i) => { const o = '55950000' + String(10 + i); mxIns.run(o, name, name.toLowerCase(), email, 900 - i, o); });
const mxId = name => db.prepare('SELECT id FROM leads WHERE name = ?').get(name).id;
const why = (res, name) => (res.skipped.find(s => s.id === mxId(name)) || {}).why;
dnsAsked.length = 0;
d = await (await call('/api/stats/handsend?n=10')).json();
eq(why(d, 'Ingen Doman AB'), 'ingen e-postserver (domänen finns inte)', 'domain does not exist: held');
eq(why(d, 'Null Mx AB'), 'ingen e-postserver (domänen tar inte emot mejl)', 'null MX: held');
eq(why(d, 'Ingen Post AB'), 'ingen e-postserver (ingen MX- eller A-post)', 'no MX, no A: held');
eq(why(d, 'Delad Ett AB'), 'ingen e-postserver (ingen MX- eller A-post)'); eq(why(d, 'Delad Tva AB'), 'ingen e-postserver (ingen MX- eller A-post)', 'both on the shared domain held');
ok(/^e-postservern gick inte att slå upp/.test(why(d, 'Trasig Dns AB')), 'SERVFAIL for the domain: waits today');
ok(d.picks.some(p => p.id === mxId('Bara A AB')), 'only an A record: picked (implicit MX)');
ok(d.picks.some(p => p.id === mxId('Gmailbolaget AB')), 'gmail.com: picked');
ok(!dnsAsked.some(q => q.startsWith('gmail.com')), 'gmail.com never looked up');
eq(dnsAsked.filter(q => q === 'delad.se MX').length, 1, 'one lookup per domain');
ok(!dnsAsked.some(q => q.startsWith('finnsinte.se A')), 'NXDOMAIN needs no A lookup');
eq(db.prepare('SELECT count(*) c FROM mail_log WHERE lead_id IN (?, ?, ?, ?) ').get(mxId('Ingen Doman AB'), mxId('Null Mx AB'), mxId('Ingen Post AB'), mxId('Trasig Dns AB')).c, 0, 'nothing held as a draft for them');
const host = name => db.prepare('SELECT mail_host h FROM leads WHERE id = ?').get(mxId(name)).h;
eq(['Ingen Doman AB', 'Null Mx AB', 'Bara A AB', 'Ingen Post AB', 'Trasig Dns AB', 'Delad Tva AB'].map(host), ['no_domain', 'null_mx', 'a', 'none', null, 'none'], 'answers cached on the lead rows (SERVFAIL not)');
ok(db.prepare('SELECT count(*) c FROM leads WHERE mail_host IS NOT NULL AND mail_host_at IS NULL').get().c === 0, 'with the time');
// Asked again: the cached holds need no DNS; the gate itself says why (same text in the admin).
db.prepare("UPDATE mail_log SET mode = 'hand_dropped' WHERE mode = 'hand'").run();
dnsAsked.length = 0;
d = await (await call('/api/stats/handsend?n=10')).json();
eq(why(d, 'Null Mx AB'), 'ingen e-postserver (domänen tar inte emot mejl)', 'still held');
ok(!dnsAsked.some(q => /^(finnsinte|nullmx|ingenpost|delad|baraa)\.se /.test(q)), 'no new lookups for cached domains: ' + dnsAsked.join(','));
ok(dnsAsked.includes('trasig.se MX'), 'the SERVFAIL domain is asked again');
// A week later the company may have set up mail: an old hold is looked up again.
db.prepare("UPDATE mail_log SET mode = 'hand_dropped' WHERE mode = 'hand'").run();
db.prepare("UPDATE leads SET mail_host_at = datetime('now', '-8 days') WHERE email = 'info@ingenpost.se'").run();
delete DNS['ingenpost.se'];
d = await (await call('/api/stats/handsend?n=10')).json();
ok(d.picks.some(p => p.id === mxId('Ingen Post AB')), 'mail server set up since: picked');
eq(host('Ingen Post AB'), 'mx');
// DNS service down: fail open, marked on the pick, nothing cached.
db.prepare("UPDATE mail_log SET mode = 'hand_dropped' WHERE mode = 'hand'").run();
mxIns.run('5595000099', 'Ny Firma AB', 'ny firma ab', 'info@nyfirma.se', 950, '5595000099');
dnsDown = true;
d = await (await call('/api/stats/handsend?n=10')).json();
const nf = d.picks.find(p => p.id === mxId('Ny Firma AB'));
ok(nf && nf.mail_host === 'okänd (DNS svarade inte)', 'DNS down: picked, marked ' + JSON.stringify(nf && nf.mail_host));
eq(host('Ny Firma AB'), null, 'and not cached');
ok(!d.picks.some(p => p.id === mxId('Null Mx AB')), 'cached holds still hold while DNS is down');
dnsDown = false;
// The admin's 'Nya att mejla' shows the same reason (gate).
const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }) }), env, {});
const adminLeads = listRows(await (await worker.fetch(new Request(SITE + '/api/admin/leads', { headers: { cookie: login.headers.get('set-cookie').split(';')[0] } }), env, {})).json());
eq(adminLeads.find(l => l.id === mxId('Null Mx AB')).gate, 'ingen e-postserver (domänen tar inte emot mejl)', 'admin shows the reason');
ok(!/e-postserver/.test(adminLeads.find(l => l.id === mxId('Bara A AB')).gate || ''), 'and no mail-server reason for a mailable one');

console.log(`handsend: ${n} checks passed`);
