// The 5-minute send job (S2) through the real Worker: SQLite as D1, fake SCB and a fake mail service, nothing goes to the net.
// Trial day, the Christmas pause, live sending in the windows, FU1 threading, stop on reply, emergency stop.
// Run: node tests/send-queue.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const worker = (await import('../src/worker.js')).default;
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
const PW = 'test-losenord-123', SITE = 'https://enkelwebben.se';
const env = { DB: D1, ADMIN_PASSWORD: PW, OUTREACH_MODE: 'trial', SCB_API_KEY: 'k', SCB_API_BASE: 'https://scb.test/v1',
  ASSETS: { fetch: async req => { const p = new URL(req.url).pathname; try { return /^\/mall[\w-]*$/.test(p) ? new Response(readFileSync(new URL('..' + p + '.html', import.meta.url), 'utf8')) : new Response('nf', { status: 404 }); } catch { return new Response('nf', { status: 404 }); } } } };
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }; const ok = (v, m) => { assert.ok(v, m); n++; };

// Fake network: SCB (one company has a marketing restriction on a workplace) and the mail service.
const mails = []; let mailDown = false;
const RESTRICTED = '5590000003';
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.host === 'scb.test') {
    const org = u.pathname.match(/(\d{10,12})/)[1].slice(-10);
    if (u.pathname.includes('/juridiskaenheter/')) return Response.json({ reklamSparrTyp: 1, epostSparrTyp: 1 });
    return Response.json(org === RESTRICTED ? [{ reklamSparrTyp: 2, epostSparrTyp: 1 }] : [{ reklamSparrTyp: 1, epostSparrTyp: 1 }]);
  }
  if (u.host === 'mail.test') { if (mailDown) return new Response('{"message":"down"}', { status: 500 }); const b = JSON.parse(init.body); mails.push(b); return Response.json({ id: 'm' + mails.length }); }
  // Fake DNS over HTTPS (EW-MXGATE): every test domain has a mail server, except the ones in DNS (section 11).
  if (u.host === 'cloudflare-dns.com') { const name = u.searchParams.get('name'), type = u.searchParams.get('type'); return Response.json(DNS[name]?.[type] || { Status: 0, Answer: [{ type: 15, data: '10 mx.' + name + '.' }] }); }
  throw new Error('unexpected fetch ' + url);
};
const DNS = { 'ingenpost.se': { MX: { Status: 0 }, A: { Status: 0 }, AAAA: { Status: 0 } } };

// The schema exists after the first request.
await worker.fetch(new Request(SITE + '/admin'), env, {});
const ins = db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, email, city, kind, web_status, score, org_nr) VALUES ('scb', ?, ?, ?, ?, 'Gävle', ?, 'none', ?, ?)`);
const org = i => '55900000' + String(i).padStart(2, '0');
for (let i = 1; i <= 14; i++) ins.run(org(i), `Salong ${i} AB`, `salong ${i}`, `info@salong${i}.se`, i % 3 === 0 ? 'trades' : 'salon', 100 - i, org(i));
ins.run('8501011234', 'Enskild Firma', 'enskild firma', 'a@ef.se', 'salon', 99, '8501011234');           // sole trader (not AB/HB/KB)
db.prepare("INSERT INTO blocklist (pattern, kind) VALUES ('salong2.se', 'domain')").run();             // suppression list

const tick = (iso, e = env) => worker.scheduled({ cron: '*/5 * * * *', scheduledTime: Date.parse(iso) }, e);
const q = (day, st) => db.prepare(`SELECT * FROM outreach_queue WHERE day = ?${st ? ' AND status = ?' : ''} ORDER BY planned_at, id`).all(...(st ? [day, st] : [day]));

// 1. Trial, Tue 22 Dec (launch 10-15, low end = 10). 06:00 Stockholm: the day is planned, nothing is due yet.
await tick('2026-12-22T05:00:00Z');
eq(q('2026-12-22').length, 10, 'planned exactly the day limit');
eq(q('2026-12-22', 'planned').length, 10);
const skips = db.prepare("SELECT lead_id, detail FROM outreach_events WHERE kind = 'skip'").all();
ok(skips.some(s => /spärrad domän/.test(s.detail)) && skips.some(s => /enskild firma/.test(s.detail)), 'blocked domain and sole trader skipped with reason');
ok(q('2026-12-22').every(r => r.lead_id !== 2 && r.lead_id !== 15), 'they are not in the queue');
const trades = q('2026-12-22').filter(r => db.prepare('SELECT kind FROM leads WHERE id = ?').get(r.lead_id).kind === 'trades');
ok(trades.length && trades.every(r => r.planned_at >= '2026-12-22T06:00' && r.planned_at < '2026-12-22T07:00'), 'trades in 07:00-08:00 Stockholm');
const tradeIds = new Set(trades.map(r => r.lead_id)), salons = q('2026-12-22').filter(r => !tradeIds.has(r.lead_id));
ok(salons.every(r => r.planned_at >= '2026-12-22T07:00' && r.planned_at < '2026-12-22T08:00'), 'salons in 08:00-09:00 Stockholm');
eq(db.prepare("SELECT count(*) c FROM mail_log").get().c, 0, 'nothing logged before the first slot');
await tick('2026-12-22T05:05:00Z'); eq(q('2026-12-22').length, 10, 'planned once per day');

// 2. Through the day in 5-minute steps: every row is checked; trial writes the text, sends nothing.
for (let t = Date.parse('2026-12-22T06:00:00Z'); t <= Date.parse('2026-12-22T09:00:00Z'); t += 300000) await tick(new Date(t).toISOString());
eq(q('2026-12-22', 'planned').length, 0, 'all rows handled');
const restrictedId = db.prepare('SELECT id FROM leads WHERE org_nr = ?').get(RESTRICTED).id;
eq(q('2026-12-22').find(r => r.lead_id === restrictedId).status, 'skipped', 'workplace restriction found fresh');
eq(db.prepare('SELECT do_not_call FROM leads WHERE id = ?').get(restrictedId).do_not_call, 1, 'and never contacted again');
eq(q('2026-12-22', 'trial').length, 9);
eq(db.prepare("SELECT count(*) c FROM mail_log WHERE mode = 'trial'").get().c, 9, 'trial texts logged');
eq(mails.length, 0, 'trial sends nothing');
eq(db.prepare("SELECT count(*) c FROM leads WHERE emailed IS NOT NULL AND emailed <> ''").get().c, 0, 'no lead marked e-mailed');
eq(db.prepare('SELECT count(*) c FROM demos').get().c, 0, 'no demo created in trial');

// 3. Wed 23 Dec (Christmas pause): plan = 0, nothing happens; a row left 'planned' from yesterday is never made up.
db.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status) VALUES (1, 0, '2026-12-22', '2026-12-22T13:00:00.000Z', 'planned')").run();
await tick('2026-12-23T08:00:00Z');
eq(q('2026-12-23').length, 0, 'nothing planned in the pause');
eq(q('2026-12-22', 'missed').length, 1, 'missed, not made up');
eq(db.prepare("SELECT v FROM meta WHERE k = 'outreach_plan_2026-12-23'").get().v, '0');

// 4. Live, Mon 28 Dec (15-20, Monday): real path with the fake mail service.
const live = { ...env, OUTREACH_MODE: 'live', MAIL_API_KEY: 'x', MAIL_API_URL: 'https://mail.test/send', MAIL_FROM: 'EnkelWebben <hej@enkelwebben.se>', MAIL_REPLY_TO: 'hej@enkelwebben.se' };
for (let t = Date.parse('2026-12-28T05:00:00Z'); t <= Date.parse('2026-12-28T14:00:00Z'); t += 300000) await tick(new Date(t).toISOString(), live);
const sent28 = q('2026-12-28', 'sent');
eq(sent28.length, 12, '14 companies minus blocked and restricted = 12 sent (limit 15)');
eq(mails.length, 12); eq(new Set(mails.map(m => m.to[0])).size, 12, 'one mail per company');
ok(mails.every(m => /Oliver Norr Wass/.test(m.text) && /nej tack/.test(m.text) && /SCB/.test(m.text)), 'every mail has sender, opt-out, SCB line');
ok(mails.every(m => m.headers['List-Unsubscribe']), 'List-Unsubscribe header');
eq(db.prepare("SELECT count(*) c FROM leads WHERE emailed = '2026-12-28'").get().c, 12, 'leads marked e-mailed');
eq(db.prepare('SELECT count(*) c FROM demos').get().c, 12, 'own demo per company');
ok(sent28.every(r => r.planned_at.slice(11, 16) >= '06:00' && r.planned_at.slice(11, 16) < '08:00'), 'industry windows (07-09 Stockholm)');

// 5. Reminders are off by default (Oliver 2026-12-18: one mail per company); this part switches them on to test the
// code that a later yes would use. A reply stops company 1; FU1 is due 5 send days later (29 Dec, 4, 5, 7, 8 Jan = Fri 8 Jan).
db.prepare("INSERT INTO outreach_events (lead_id, kind, detail) VALUES (1, 'reply', 'test')").run();
db.prepare("INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, '{\"followUps\":2}')").run();
await tick('2027-01-07T05:00:00Z', live);
eq(q('2027-01-07').filter(r => r.step === 1).length, 0, 'FU1 not before its day');
const before = mails.length;
for (let t = Date.parse('2027-01-08T05:00:00Z'); t <= Date.parse('2027-01-08T10:00:00Z'); t += 300000) await tick(new Date(t).toISOString(), live);
const fu = q('2027-01-08').filter(r => r.step === 1);
eq(fu.length, 11, 'FU1 to the 11 that did not answer');
ok(!fu.some(r => r.lead_id === 1), 'the one that replied gets nothing');
const fuMails = mails.slice(before).filter(m => /^Sv: /.test(m.subject));
eq(fuMails.length, 11); ok(fuMails.every(m => /^<ew-first-\d+-20261228@enkelwebben\.se>$/.test(m.headers['In-Reply-To'])), 'FU1 threads onto the first mail');
ok(q('2027-01-08').filter(r => r.step === 0).length <= 15 - 10 + 15, 'never above the day limit');
eq(q('2027-01-08').length <= 15 + 0, true, 'Friday 8 Jan: total within 25 x low 60 %, never above the launch ceiling');

// 6. Emergency stop: nothing planned, nothing sent.
db.prepare("INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, '{\"emergencyStop\":true}')").run();
const m0 = mails.length;
for (let t = Date.parse('2027-01-11T05:00:00Z'); t <= Date.parse('2027-01-11T13:00:00Z'); t += 900000) await tick(new Date(t).toISOString(), live);
eq(q('2027-01-11').length, 0); eq(mails.length, m0, 'emergency stop holds');
db.prepare('DELETE FROM outreach_settings').run();

// 7. Mail service down: two failures stop the run; the rows are 'failed' (never retried blindly), the third waits.
for (let i = 16; i <= 18; i++) ins.run(org(i), `Salong ${i} AB`, `salong ${i}`, `info@salong${i}.se`, 'salon', 50, org(i));
mailDown = true;
await tick('2027-01-12T05:00:00Z', live);
eq(q('2027-01-12', 'planned').length, 3, 'three new companies planned');
await tick('2027-01-12T09:00:00Z', live);
eq(q('2027-01-12', 'failed').length, 2, 'two failures');
eq(q('2027-01-12', 'planned').length, 1, 'the third waits for the next run');
ok(logged.some(l => /två misslyckade/.test(String(l[0]))), 'logged');
eq(db.prepare("SELECT count(*) c FROM outreach_events WHERE kind = 'send_error'").get().c, 2);
mailDown = false;

// 8. Admin reads the queue; anonymous cannot.
const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: PW }) }), env, {});
const cookie = login.headers.get('set-cookie').split(';')[0];
let r = await worker.fetch(new Request(SITE + '/api/admin/outreach/queue?day=2026-12-28', { headers: { cookie } }), env, {});
eq(r.status, 200); const d = await r.json(); eq(d.rows.length, q('2026-12-28').length); eq(d.limit, 15); ok(d.events.length > 0);
eq((await worker.fetch(new Request(SITE + '/api/admin/outreach/queue'), env, {})).status, 401);
// 8b. The Utskick tab's overview (S3): one read-only call with everything the tab shows.
r = await worker.fetch(new Request(SITE + '/api/admin/outreach/overview', { headers: { cookie } }), env, {});
eq(r.status, 200, 'overview for the admin');
const ov = await r.json();
eq(ov.calendar.length, 30); eq(ov.history.length, 30); eq(ov.history.at(-1).day, ov.today, 'history ends today');
const sentEv = db.prepare("SELECT count(*) c FROM outreach_events WHERE kind = 'sent' AND at >= datetime('now', '-30 days')").get().c;
ok(sentEv > 0); eq(ov.total.sent, sentEv, 'sent count = events');
eq(Object.values(ov.industries).reduce((s, v) => s + (v.sent || 0), 0), sentEv, 'per-industry sent adds up');
ok(ov.industries.salon && ov.industries.trades, 'salons and trades both listed');
eq(ov.conversion, null, 'fewer than 30 sent: no conversion'); eq(ov.pipeline, null);
ok(typeof ov.waiting === 'number' && typeof ov.followUps === 'number' && ov.nextSendDay.date >= ov.today);
ok(['paused', 'emergencyStop', 'price'].every(k => k in ov.settings) && ov.settings.price === 3000);
eq((await worker.fetch(new Request(SITE + '/api/admin/outreach/overview'), env, {})).status, 401, 'overview needs login');
const post = p => worker.fetch(new Request(SITE + '/api/admin/' + p, { method: 'POST', headers: { cookie, 'x-ew': '1', origin: SITE, 'content-type': 'application/json' }, body: '{}' }), env, {});
eq((await post('outreach/pause')).status, 200);
r = await worker.fetch(new Request(SITE + '/api/admin/outreach/overview', { headers: { cookie } }), env, {});
eq(r.status, 200, 'overview while paused (regression: no next send day)');
const ovp = await r.json(); ok(ovp.settings.paused && ovp.nextSendDay.date && ovp.nextSendDay.limit > 0, 'paused: next send day as if running');
eq((await post('outreach/resume')).status, 200);
// S3 part 2: settings through the admin, checked on the server.
const postJ = (p, b) => worker.fetch(new Request(SITE + '/api/admin/' + p, { method: 'POST', headers: { cookie, 'x-ew': '1', origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify(b) }), env, {});
let sr = await postJ('outreach/settings', { dailyMax: 500 });
eq(sr.status, 400, 'bad value refused'); ok(/mellan 0 och 100/.test((await sr.json()).error));
eq((await postJ('outreach/settings', { emergencyStop: false })).status, 400, 'the stop is not a setting');
sr = await postJ('outreach/settings', { dailyMax: 35, dayLimits: { '2027-01-07': 12 }, skipDays: ['2027-01-08'], refill: { factor: 4 } });
eq(sr.status, 200); const sj = await sr.json();
eq([sj.settings.dailyMax, sj.settings.dayLimits['2027-01-07'], sj.settings.skipDays, sj.settings.refill.factor], [35, 12, ['2027-01-08'], 4]);
ok(sj.settings.launch.length > 3 && sj.settings.weekdays[2], 'the rest of the settings stay as they were');
ok(db.prepare("SELECT 1 FROM outreach_events WHERE kind = 'admin_settings'").get(), 'change logged');
const ovs = await (await worker.fetch(new Request(SITE + '/api/admin/outreach/overview', { headers: { cookie } }), env, {})).json();
eq([ovs.settings.refill.factor, ovs.settings.dailyMax], [4, 35], 'overview shows the stored settings');
await postJ('outreach/settings', { dailyMax: 40, dayLimits: { '2027-01-07': null }, skipDays: [], refill: { factor: 3 } });
// 10. Default again (one mail per company): no FU2 is ever planned, though it would be due by 25 Jan.
for (let t = Date.parse('2027-01-25T05:00:00Z'); t <= Date.parse('2027-01-25T13:00:00Z'); t += 900000) await tick(new Date(t).toISOString(), live);
eq(q('2027-01-25').filter(r => r.step > 0).length, 0, 'no reminders with the default settings');
// 9. The 03:17 night job never sends: the old nightly engine and its OUTREACH_ENGINE switch are gone (EW-NIGHTLY-RETIRE).
const mn = mails.length; await worker.scheduled({ cron: '17 3 * * *' }, live); eq(mails.length, mn, 'night job sends nothing');

// 11. A company whose mail domain has no mail server (EW-MXGATE, 2026-12-23): the send job skips it with the reason
// and caches the answer on the lead, so the admin shows it and the next plan holds it without a new lookup.
ins.run(org(20), 'Ingen Post AB', 'ingen post', 'info@ingenpost.se', 'salon', 500, org(20));
for (let t = Date.parse('2027-01-26T05:00:00Z'); t <= Date.parse('2027-01-26T10:00:00Z'); t += 900000) await tick(new Date(t).toISOString());
const np = db.prepare('SELECT id FROM leads WHERE org_nr = ?').get(org(20)).id, npRow = q('2027-01-26').find(r => r.lead_id === np);
ok(npRow && npRow.status === 'skipped' && npRow.reason === 'ingen e-postserver (ingen MX- eller A-post)', 'no mail server: skipped with the reason ' + JSON.stringify(npRow));
eq(db.prepare('SELECT mail_host FROM leads WHERE id = ?').get(np).mail_host, 'none', 'answer cached on the lead');

ok(logged.every(l => /två misslyckade/.test(String(l[0]))), 'no other errors: ' + JSON.stringify(logged).slice(0, 300));
console.log(`send-queue: ${n} checks passed`);
