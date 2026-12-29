// Outreach safety (S4): auto-pause on complaints, bounces and account errors, weekly volume step, stats API.
// SQLite as D1, fake mail service, nothing goes to the net.
// Run: node tests/safety.test.mjs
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
import * as S from '../src/safety.js';
import { settingsWith } from '../src/sendcal.js';
const PW = 'test-losenord-123', SITE = 'https://enkelwebben.se', TOKEN = 'atlas-stats-token-0123456789';
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }; const ok = (v, m) => { assert.ok(v, m); n++; };

// ---- pure rules ----
eq(S.pauseReason({ sent: 100 }), null);
eq(S.pauseReason({ sent: 100, bounce_hard: 2 }), null, 'exactly 2 % is not above 2 %');
eq(S.pauseReason({ sent: 100, bounce_hard: 3 }), 'för många studsar: 3 av 100 (3.0 %)');
eq(S.pauseReason({ sent: 19, bounce_hard: 5 }), null, 'fewer than 20 sent: too early to judge bounces');
eq(S.pauseReason({ sent: 20, bounce_hard: 1 }), 'för många studsar: 1 av 20 (5.0 %)');
eq(S.pauseReason({ sent: 1, complaint: 1 }), 'spamklagomål: undersök innan något mer skickas', 'any complaint pauses');
eq(S.pauseReason({ auth_error: 1 }), 'mejlkontot nekade inloggning eller sändning');
for (const m of ['mail-API 401: bad key', 'mail-API 403: forbidden', 'Unauthorized', 'sender not verified']) ok(S.isAuthError(m), m);
for (const m of ['mail-API 500: down', 'ogiltig mottagare', 'mail-API 422: invalid to']) ok(!S.isAuthError(m), m);
const s0 = settingsWith({});
eq(S.weeklyStep({ sent: 29 }, s0, true).change, null, 'too few');
eq(S.weeklyStep({ sent: 40 }, s0, true).change, { launchLevel: 0.25 }, 'launch: a quarter up');
eq(S.weeklyStep({ sent: 40 }, settingsWith({ launchLevel: 1 }), true).change, null, 'never past the high end');
eq(S.weeklyStep({ sent: 40, complaint: 1 }, s0, true).change, null, 'complaint week');
eq(S.weeklyStep({ sent: 50, bounce_hard: 1 }, s0, true).change, null, '2 % bounces: no raise');
eq(S.weeklyStep({ sent: 200 }, s0, false).change, { dailyMax: 50 }, 'after launch: 40 -> 50 (+25 %)');
eq(S.weeklyStep({ sent: 200 }, settingsWith({ dailyMax: 90 }), false).change, { dailyMax: 100 }, 'capped at maxDaily');
eq(S.weeklyStep({ sent: 200 }, settingsWith({ paused: true }), false).change, null, 'no raise while paused');
const sum = S.summarize([{ kind: 'sent', weekday: 2, industry: 'salon' }, { kind: 'sent', weekday: 2, industry: 'trades' }, { kind: 'reply', weekday: 3, industry: 'salon' }]);
eq(sum.total, { sent: 2, reply: 1 }); eq(sum.rates.reply, 0.5); eq(sum.byIndustry.salon, { sent: 1, reply: 1 }); eq(sum.byWeekday['2'], { sent: 2 });

// ---- through the Worker ----
const mails = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.host === 'scb.test') return Response.json(u.pathname.includes('/juridiskaenheter/') ? { reklamSparrTyp: 1, epostSparrTyp: 1 } : [{ reklamSparrTyp: 1, epostSparrTyp: 1 }]);
  if (u.host === 'mail.test') { mails.push(JSON.parse(init.body)); return u.pathname === '/bad' ? new Response('{"message":"API key is invalid"}', { status: 401 }) : Response.json({ id: 'm' + mails.length }); }
  // Fake DNS over HTTPS (EW-MXGATE): every test domain has a mail server.
  if (u.host === 'cloudflare-dns.com') return Response.json({ Status: 0, Answer: [{ type: 15, data: '10 mx.' + u.searchParams.get('name') + '.' }] });
  throw new Error('unexpected fetch ' + url);
};
const ASSETS = { fetch: async req => { const p = new URL(req.url).pathname; try { return new Response(readFileSync(new URL('..' + p + '.html', import.meta.url), 'utf8')); } catch { return new Response('nf', { status: 404 }); } } };
const live = { DB: D1, ADMIN_PASSWORD: PW, OUTREACH_MODE: 'live', SCB_API_KEY: 'k', SCB_API_BASE: 'https://scb.test/v1', ASSETS, STATS_TOKEN: TOKEN,
  MAIL_API_KEY: 'x', MAIL_API_URL: 'https://mail.test/send', MAIL_FROM: 'EnkelWebben <hej@enkelwebben.se>', MAIL_REPLY_TO: 'hej@enkelwebben.se' };
await worker.fetch(new Request(SITE + '/admin'), live, {});
const ins = db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, email, city, kind, web_status, score, org_nr) VALUES ('scb', ?, ?, ?, ?, 'Gävle', 'salon', 'none', 50, ?)`);
for (let i = 1; i <= 6; i++) { const o = '55911111' + String(i).padStart(2, '0'); ins.run(o, `Studio ${i} AB`, `studio ${i}`, `info@studio${i}.se`, o); }
const tick = (iso, e = live) => worker.scheduled({ cron: '*/5 * * * *', scheduledTime: Date.parse(iso) }, e);
const settings = () => JSON.parse(db.prepare('SELECT json FROM outreach_settings WHERE id = 1').get()?.json || '{}');

// 1. A complaint pauses before anything goes out, with the reason stored and an event.
db.prepare("INSERT INTO outreach_events (lead_id, kind, detail) VALUES (99, 'complaint', 'test')").run();
await tick('2026-12-22T05:00:00Z'); await tick('2026-12-22T09:00:00Z');
eq(settings().paused, true, 'paused'); ok(/spamklagomål/.test(settings().pauseReason));
eq(mails.length, 0, 'nothing sent'); eq(db.prepare("SELECT count(*) c FROM outreach_events WHERE kind = 'auto_pause'").get().c, 1);
ok(logged.some(l => /pausat automatiskt/.test(String(l[0]))), 'logged');

// 2. Admin resume clears it (the complaint is before the resume, so it no longer counts) and sending goes on.
const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: PW }) }), live, {});
const cookie = login.headers.get('set-cookie').split(';')[0];
const post = p => worker.fetch(new Request(SITE + '/api/admin/outreach/' + p, { method: 'POST', headers: { cookie, origin: SITE, 'x-ew': '1', 'content-type': 'application/json' }, body: '{}' }), live, {});
db.prepare("UPDATE outreach_events SET at = datetime('now', '-1 minute') WHERE kind = 'complaint'").run();
await new Promise(r => setTimeout(r, 1100));
let r = await post('resume'); eq(r.status, 200); eq((await r.json()).settings.paused, false);
await tick('2026-12-22T09:05:00Z');
ok(mails.length > 0, 'sending again after resume');

// 3. The mail account refuses (401): paused at once, not after many tries.
const bad = { ...live, MAIL_API_URL: 'https://mail.test/bad' };
const before = mails.length;
db.prepare("UPDATE outreach_queue SET status = 'planned' WHERE status = 'sent'").run(); // replay: rows due again
db.prepare('DELETE FROM outreach_events WHERE kind = \'sent\'').run();
db.prepare("UPDATE leads SET emailed = NULL").run(); db.prepare("DELETE FROM mail_log").run();
await tick('2026-12-22T09:10:00Z', bad);
eq(mails.length - before, 1, 'one try only'); eq(settings().paused, true); ok(/mejlkontot/.test(settings().pauseReason));
eq(db.prepare("SELECT count(*) c FROM outreach_events WHERE kind = 'auth_error'").get().c, 1);

// 4. Emergency stop and pause from the admin; anonymous POST refused.
eq((await post('stop')).status, 200); eq(settings().emergencyStop, true);
eq((await worker.fetch(new Request(SITE + '/api/admin/outreach/resume', { method: 'POST' }), live, {})).status, 401);

// 5. Stats API: only with the token, numbers only (no addresses).
eq((await worker.fetch(new Request(SITE + '/api/stats/outreach'), { ...live, STATS_TOKEN: undefined }, {})).status, 404, 'off without a token secret');
eq((await worker.fetch(new Request(SITE + '/api/stats/outreach', { headers: { authorization: 'Bearer wrong-token-wrong-token-xx' } }), live, {})).status, 401);
r = await worker.fetch(new Request(SITE + '/api/stats/outreach?days=7', { headers: { authorization: 'Bearer ' + TOKEN } }), live, {});
eq(r.status, 200); const st = await r.json();
ok(st.total.auth_error === 1 && st.total.complaint === 1, 'counts'); eq(st.settings.emergencyStop, true);
ok(!JSON.stringify(st).includes('@'), 'no e-mail addresses in the stats');

ok(logged.every(l => /pausat automatiskt|två misslyckade/.test(String(l[0]))), 'no other errors: ' + JSON.stringify(logged).slice(0, 300));
console.log(`safety: ${n} checks passed`);
