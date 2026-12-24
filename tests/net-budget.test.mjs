// EW-D1-BUDGET (2026-12-24): every cron path and the admin routes that call out stay under Workers Free's limits per
// invocation, counted in the test world at release size (5 000 leads, a full day's sends).
// Limits (read 2026-12-24): Workers Free allows 50 subrequests per invocation and 1 000 "subrequests to internal services"
// (developers.cloudflare.com/workers/platform/limits/, dateModified 2026-12-22); D1 allows 1 000 queries per Worker
// invocation on Free, a db.batch() counting as one (developers.cloudflare.com/d1/platform/limits/, dateModified 2026-12-23).
// A redirect hop counts as a subrequest too, so the Worker keeps its own count of fetch() calls under NET_BUDGET (40) and a
// path that would go over stops and carries the rest to the next tick or click instead of failing half-way.
// The fake network here answers the slowest way it can (no MX so A and AAAA are asked too, SCB wants the 10-digit org.nr,
// every website guess breaks the connection and is tried again), so the counts are worst cases. Made-up companies only.
// MEASURE=1 node --test tests/net-budget.test.mjs prints the table without asserting the budgets.
// Run: node --test tests/net-budget.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, SITE, TOKEN } from './testgap-world.mjs';

const MEASURE = !!process.env.MEASURE;
const EXT_LIMIT = 50, D1_LIMIT = 1000;
const w = await makeWorld({ GOOGLE_API_BASE: 'https://google.test' });
const { worker, db, env } = w;
const rows = [];

// ── The network: counts every external fetch of the current invocation and, like Workers Free, refuses the 51st.
let ext = 0, extCap = Infinity, extHosts = {}, refuse = null;   // refuse: a host whose next fetch the platform refuses
const base = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url && url.url || url));
  if (++ext > extCap || (refuse && u.host === refuse && !(refuse = null))) throw new Error('Too many subrequests.');
  const label = { 'cloudflare-dns.com': 'dns', 'scb.test': 'scb', 'mail.test': 'mail', 'google.test': 'google' }[u.host] || 'websites';
  extHosts[label] = (extHosts[label] || 0) + 1;
  if (u.host === 'cloudflare-dns.com') {   // no MX and no A: the lookup asks MX, A and AAAA (3 calls)
    const t = u.searchParams.get('type');
    return Response.json({ Status: 0, Answer: t === 'AAAA' ? [{ type: 28, data: '2001:db8::1' }] : [] });
  }
  if (u.host === 'scb.test' && /\/juridiskaenheter\/16\d{10}\//.test(u.pathname)) return new Response('nf', { status: 404 });   // then the 10-digit form
  if (u.host === 'google.test') {
    if (u.pathname.endsWith(':searchText')) return Response.json({ places: [{ id: 'ChIJtest' + Math.random().toString(36).slice(2, 10) }] });
    return Response.json({ websiteUri: 'https://www.facebook.com/salongtest' });   // a social page: the full guess search runs
  }
  if (/\.(se|nu|com)$/.test(u.host) && !/enkelwebben\.se$/.test(u.host)) throw new TypeError('connection reset (test)');   // retried once
  return base(url, init);
};
const unmetered = () => { ext = 0; extCap = Infinity; extHosts = {}; refuse = null; };   // set-up calls run without the cap
// ── D1: counts queries per invocation (a batch is one) and, like D1 on Free, refuses the 1 001st.
function metered(over = {}, caps = {}) {
  let d1 = 0, assets = 0;
  const cap = caps.d1 ?? Infinity;
  const count = () => { if (++d1 > cap) throw new Error('Too many API requests by single Worker invocation'); };
  const wrap = st => ({ bind: (...a) => wrap(st.bind(...a)), all: () => (count(), st.all()), first: c => (count(), st.first(c)), run: () => (count(), st.run()), raw: () => (count(), st.raw()), exec: () => st.exec() });
  const DB = { prepare: sql => wrap(env.DB.prepare(sql)), batch: l => (count(), env.DB.batch(l)) };
  const ASSETS = { fetch: r => (assets++, env.ASSETS.fetch(r)) };
  ext = 0; extHosts = {}; extCap = caps.ext ?? Infinity;
  return { env: { ...env, DB, ASSETS, ...over }, used: () => ({ d1, ext, assets, hosts: { ...extHosts } }) };
}
const record = (path, size, m, note = '') => { const u = m.used(); rows.push({ path, size, ...u, note }); return u; };
const within = (u, what) => {
  if (MEASURE) return;
  assert.ok(u.ext <= 40, `${what}: ${u.ext} external fetches (budget 40 of Free's 50) ${JSON.stringify(u.hosts)}`);
  assert.ok(u.d1 <= 900, `${what}: ${u.d1} D1 queries (budget 900 of Free's 1 000)`);
};

// ── Release size: 5 000 SCB companies with their own mail domains, all website-checked; a month of sent history.
const ins = db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, email, city, kind, web_status, web_checked_at, web_info, score, org_nr)
  VALUES ('scb', ?, ?, ?, ?, 'Gävle', ?, 'none', datetime('now'), '{"v":3}', ?, ?)`);
db.exec('BEGIN');
for (let i = 0; i < 5000; i++) {
  const org = String(5591000000 + i), name = `Salong Budget ${i} AB`;
  ins.run(org, name, name.toLowerCase(), `info@salong-budget${i}.se`, i % 5 ? 'salon' : 'trades', 40 + (i % 60), org);
}
db.exec('COMMIT');
const day = '2027-01-19';   // a Tuesday in the launch's 40-50 range
const putSettings = o => db.prepare('INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, ?)').run(JSON.stringify(o));
const planned = () => db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES (?, '0')").run('outreach_plan_' + day);   // the day is planned: a tick only sends
const resetOutreach = () => {
  unmetered();
  db.prepare('DELETE FROM outreach_queue').run(); db.prepare('DELETE FROM mail_log').run(); db.prepare('DELETE FROM outreach_events').run();
  db.prepare("DELETE FROM meta WHERE k LIKE 'outreach_%' OR k = 'refill_state'").run();
  db.prepare("UPDATE leads SET emailed = NULL, mail_host = NULL, mail_host_at = NULL").run();
};
// A month of sending already done: 1 000 companies got their first mail (and, with follow-ups on, are due one today).
function history(n, sentDay = '2027-01-05') {
  db.exec('BEGIN');
  const q = db.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status, sent_at) VALUES (?, 0, ?, ?, 'sent', ?)");
  const l = db.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, subject, body, day, msg_id) VALUES (?, 'first', 'sent', ?, 's', 'b', ?, ?)");
  for (let id = 5000 - n + 1; id <= 5000; id++) {
    q.run(id, sentDay, sentDay + 'T08:00:00.000Z', sentDay + ' 08:00:00');
    l.run(id, `info@salong-budget${id - 1}.se`, sentDay, `<ew-first-${id}@enkelwebben.se>`);
    db.prepare("UPDATE leads SET emailed = ? WHERE id = ?").run(sentDay, id);
  }
  db.exec('COMMIT');
}

const at = (date, hhmm) => `${date}T${hhmm}:00Z`;   // UTC; Stockholm is UTC+1 in winter

test('planning tick at a 50-mail day with a month of history (follow-ups off and on)', async () => {
  for (const followUps of [0, 1]) {
    resetOutreach();
    putSettings({ dayLimits: { [day]: 50 }, followUps });
    history(1000);
    const m = metered();
    await w.tick(at(day, '05:00'), m.env);   // 06:00 Stockholm: plans the day, nothing due yet
    const planned = db.prepare("SELECT count(*) n FROM outreach_queue WHERE day = ? AND status = 'planned'").get(day).n;
    const u = record(`*/5 planning tick (followUps ${followUps})`, `5000 leads, 1000 sent, limit 50, ${planned} planned`, m);
    if (!MEASURE) assert.ok(planned >= 40, 'control: the day was planned (' + planned + ')');
    within(u, 'planning tick');
  }
});

test('send tick with 5 due rows (the LIMIT per tick), slowest network', async () => {
  resetOutreach();
  putSettings({ dayLimits: { [day]: 50 } });
  await w.tick(at(day, '05:00'));
  db.prepare("UPDATE outreach_queue SET planned_at = '2027-01-19T07:00:00.000Z' WHERE day = ? AND status = 'planned'").run(day);
  const m = metered();
  const sent0 = db.prepare("SELECT count(*) n FROM outreach_queue WHERE status = 'sent'").get().n;
  await w.tick(at(day, '07:05'), m.env);
  const sent = db.prepare("SELECT count(*) n FROM outreach_queue WHERE status = 'sent'").get().n - sent0;
  const u = record('*/5 send tick', '5 due rows, DNS 3 + SCB 3 + mail 1 each', m, `${sent} sent`);
  if (!MEASURE) assert.equal(sent, 5, 'all 5 due rows went out');
  within(u, 'send tick');
});

test('send tick during the night window shares the invocation with a refill step', async () => {
  // Admin settings can move the send windows and the refill window so they overlap: both run in one */5 invocation.
  resetOutreach();
  putSettings({ dayLimits: { [day]: 50 }, refill: { from: '00:00', to: '23:59' } });
  await w.tick(at(day, '05:00'));
  db.prepare("UPDATE outreach_queue SET planned_at = '2027-01-19T07:00:00.000Z' WHERE day = ? AND status = 'planned'").run(day);
  db.prepare("UPDATE leads SET web_checked_at = NULL WHERE id IN (SELECT id FROM leads WHERE emailed IS NULL ORDER BY score DESC LIMIT 3 OFFSET 200)").run();
  const m = metered({}, { ext: EXT_LIMIT, d1: D1_LIMIT });
  const sent0 = db.prepare("SELECT count(*) n FROM outreach_queue WHERE status = 'sent'").get().n;
  await w.tick(at(day, '07:05'), m.env);
  const sent = db.prepare("SELECT count(*) n FROM outreach_queue WHERE status = 'sent'").get().n - sent0;
  const u = record('*/5 send tick + refill verify', '5 due rows + 3 unverified, Free limits on', m, `${sent} sent`);
  if (!MEASURE) {
    assert.equal(sent, 5, 'the sends come first');
    const wrong = db.prepare("SELECT count(*) n FROM leads WHERE web_checked_at IS NOT NULL AND web_info LIKE '%Too many subrequests%'").get().n;
    assert.equal(wrong, 0, 'no company got a website verdict from a refused fetch');
  }
  within(u, 'send tick + refill');
  db.prepare("UPDATE leads SET web_checked_at = datetime('now') WHERE web_checked_at IS NULL").run();
});

test('refill verify step: 3 companies without a website, every guess fails slowly', async () => {
  resetOutreach();
  putSettings({});
  const ids = db.prepare("SELECT id FROM leads ORDER BY id LIMIT 3").all().map(r => r.id);
  db.prepare(`UPDATE leads SET web_checked_at = NULL, web_status = 'none' WHERE id IN (${ids.join(',')})`).run();
  planned();
  const m = metered({}, { ext: EXT_LIMIT, d1: D1_LIMIT });
  await w.tick(at(day, '00:30'), m.env);   // 01:30 Stockholm
  const rowsNow = db.prepare(`SELECT id, web_checked_at, web_status, web_info FROM leads WHERE id IN (${ids.join(',')})`).all();
  const u = record('*/5 refill verify', '3 leads, no website, 2 tries per guess', m, rowsNow.filter(r => r.web_checked_at).length + ' of 3 checked');
  if (!MEASURE) {
    for (const r of rowsNow) assert.ok(!r.web_checked_at || !/subrequests/.test(r.web_info || ''), 'a refused fetch never becomes a verdict: ' + r.web_info);
    assert.ok(rowsNow.some(r => r.web_checked_at), 'at least one company was checked this tick');
  }
  within(u, 'refill verify');
  // The ones left are done by the next ticks.
  for (let i = 1; i <= 3 && db.prepare("SELECT count(*) n FROM leads WHERE web_checked_at IS NULL").get().n; i++) await w.tick(at(day, '00:3' + (i + 2)), metered({}, { ext: EXT_LIMIT }).env);
  if (!MEASURE) assert.equal(db.prepare("SELECT count(*) n FROM leads WHERE web_checked_at IS NULL").get().n, 0, 'the rest carried to the next ticks');
  db.prepare("UPDATE leads SET web_checked_at = datetime('now') WHERE web_checked_at IS NULL").run();
});

test('refill Google step: 3 companies whose Google listing is a social page', async () => {
  resetOutreach();
  putSettings({});
  db.prepare("UPDATE leads SET google_checked_at = NULL, place_id = NULL").run();
  planned();
  const m = metered({ GOOGLE_MAPS_KEY: 'gk' }, { ext: EXT_LIMIT, d1: D1_LIMIT });
  await w.tick(at(day, '00:40'), m.env);
  const st = JSON.parse(db.prepare("SELECT v FROM meta WHERE k = 'refill_state'").get().v);
  const done = db.prepare("SELECT count(*) n FROM leads WHERE google_checked_at IS NOT NULL").get().n;
  const u = record('*/5 refill google', '3 leads, 2 Google calls + guess search each', m, `${done} checked`);
  if (!MEASURE) {
    assert.ok(!st.googleStop, 'a full fetch budget does not stop Google for the night: ' + st.googleStop);
    assert.equal(db.prepare("SELECT count(*) n FROM leads WHERE google_checked_at IS NOT NULL AND web_info LIKE '%subrequests%'").get().n, 0);
  }
  within(u, 'refill google');
  db.prepare("UPDATE leads SET google_checked_at = datetime('now')").run();
});


test('nightly cron: clean-up with 5 000 leads and demos (and the old nightly engine at a 50 cap)', async () => {
  resetOutreach();
  putSettings({});
  db.exec('BEGIN');
  const d = db.prepare("INSERT OR IGNORE INTO demos (slug, lead_id, name, city) VALUES (?, ?, ?, 'Gävle')");
  for (let id = 1; id <= 1000; id++) d.run('salong-budget-' + id, id, 'Salong Budget ' + id);
  db.exec('COMMIT');
  let m = metered();
  await worker.scheduled({ cron: '17 3 * * *', scheduledTime: Date.parse(at(day, '02:17')) }, m.env);
  within(record('03:17 nightly clean-up', '5000 leads, 1000 demos', m), 'nightly clean-up');
  m = metered({ OUTREACH_ENGINE: 'nightly', OUTREACH_CAP: '50' }, { ext: EXT_LIMIT, d1: D1_LIMIT });
  const before = db.prepare("SELECT count(*) n FROM mail_log WHERE mode = 'sent'").get().n;
  await worker.scheduled({ cron: '17 3 * * *', scheduledTime: Date.parse(at(day, '02:17')) }, m.env);
  const sent = db.prepare("SELECT count(*) n FROM mail_log WHERE mode = 'sent'").get().n - before;
  const failed = db.prepare("SELECT count(*) n FROM mail_log WHERE mode = 'failed'").get().n;
  const u = record('03:17 nightly + outreachLive', 'OUTREACH_CAP 50', m, `${sent} sent, ${failed} failed`);
  if (!MEASURE) assert.equal(failed, 0, 'no mail is marked failed because the invocation ran out of fetches');
  within(u, 'outreachLive');
});

const adminAs = (path, body, e) => w.admin(path, body, e);
test('admin routes at release size', async () => {
  resetOutreach();
  putSettings({});
  let m = metered();
  let r = await adminAs('leads', undefined, m.env);
  assert.equal(r.status, 200);
  within(record('GET admin leads (list)', '5000 leads', m), 'list');
  m = metered();
  r = await adminAs('outreach/settings', { price: 3500 }, m.env);
  assert.equal(r.status, 200);
  within(record('POST admin outreach/settings (save)', '', m), 'save');
  m = metered();
  r = await adminAs('outreach/overview', undefined, m.env);
  within(record('GET admin outreach/overview', '5000 leads', m), 'overview');
  m = metered();
  const paste = Array.from({ length: 3000 }, (_, i) => ({ email: `info@salong-budget${i}.se`, reason: 'optout' }));
  r = await adminAs('suppress/add', { rows: paste }, m.env);
  within(record('POST admin suppress/add', '3000 rows', m, 'status ' + r.status), 'suppress paste');
  db.prepare('DELETE FROM suppress').run(); db.prepare("DELETE FROM meta WHERE k = 'suppress_backfill'").run();
  db.prepare('UPDATE leads SET do_not_call = 0').run();
  // The website check button: 3 companies, every guess fails slowly.
  const ids = db.prepare("SELECT id FROM leads ORDER BY id LIMIT 3 OFFSET 10").all().map(x => x.id);
  db.prepare(`UPDATE leads SET web_checked_at = NULL WHERE id IN (${ids.join(',')})`).run();
  m = metered({}, { ext: EXT_LIMIT, d1: D1_LIMIT });
  r = await adminAs('verify', { ids, limit: 3 }, m.env);
  const vb = await r.json();
  const u = record('POST admin verify', '3 leads, no website', m, `status ${r.status}, checked ${vb.checked}`);
  if (!MEASURE) {
    assert.equal(r.status, 200, JSON.stringify(vb));
    assert.equal(db.prepare("SELECT count(*) n FROM leads WHERE web_info LIKE '%subrequests%'").get().n, 0, 'no verdict from a refused fetch');
  }
  within(u, 'admin verify');
  db.prepare("UPDATE leads SET web_checked_at = datetime('now') WHERE web_checked_at IS NULL").run();
});

test('Google verify and findsite buttons: 3 companies each', async () => {
  db.prepare("UPDATE leads SET google_checked_at = NULL, place_id = NULL").run();
  const ids = db.prepare("SELECT id FROM leads ORDER BY id LIMIT 3 OFFSET 20").all().map(x => x.id);
  let m = metered({ GOOGLE_MAPS_KEY: 'gk' }, { ext: EXT_LIMIT, d1: D1_LIMIT });
  let r = await adminAs('google/findsite', { ids }, m.env);
  let b = await r.json();
  let u = record('POST admin google/findsite', '3 leads, social listing', m, `status ${r.status}, checked ${b.checked}`);
  if (!MEASURE) assert.equal(r.status, 200, JSON.stringify(b));
  within(u, 'google findsite');
  db.exec('BEGIN');
  const g = db.prepare("INSERT INTO leads (source, source_id, name, norm_name, area, kind, web_status) VALUES ('google', ?, '', ?, 'Gävle', 'salon', 'unchecked')");
  const items = [];
  for (let i = 0; i < 3; i++) { const id = 'ChIJgoogle' + i + 'abcdef'; g.run(id, 'g' + i); items.push({ id, name: 'Salong Google ' + i, city: 'Gävle', website: 'https://www.facebook.com/g' + i }); }
  db.exec('COMMIT');
  m = metered({ GOOGLE_MAPS_KEY: 'gk' }, { ext: EXT_LIMIT, d1: D1_LIMIT });
  r = await adminAs('google/verify', { items }, m.env);
  b = await r.json();
  u = record('POST admin google/verify', '3 places, social listing', m, `status ${r.status}`);
  if (!MEASURE) {
    assert.equal(r.status, 200, JSON.stringify(b));
    assert.equal(db.prepare("SELECT count(*) n FROM leads WHERE web_info LIKE '%subrequests%'").get().n, 0, 'no verdict from a refused fetch');
  }
  within(u, 'google verify');
  db.prepare("UPDATE leads SET google_checked_at = datetime('now')").run();
});

test('hand-send picks: n = 10 (the maximum), slowest network', async () => {
  resetOutreach();
  putSettings({});
  const m = metered({}, { ext: EXT_LIMIT, d1: D1_LIMIT });
  const r = await worker.fetch(new Request(SITE + '/api/stats/handsend?n=10', { headers: { authorization: 'Bearer ' + TOKEN } }), m.env, {});
  const b = await r.json();
  const u = record('GET stats/handsend?n=10', '10 picks, DNS 3 + SCB 3 each', m, `${(b.picks || []).length} picks, ${(b.skipped || []).filter(s => /SCB svarade inte/.test(s.why)).length} "SCB svarade inte"`);
  if (!MEASURE) {
    assert.equal(r.status, 200);
    assert.equal((b.skipped || []).filter(s => /SCB svarade inte|DNS/.test(s.why)).length, 0, 'no company skipped because the fetches ran out: ' + JSON.stringify(b.skipped));
    assert.ok(b.picks.length >= 1, 'some picks');
  }
  within(u, 'handsend');
});

// ── Fail-closed: a fetch the platform refuses (its own count, e.g. redirect hops) is never a verdict or a lost mail.
const sendDay = async () => {
  unmetered();
  resetOutreach();
  putSettings({ dayLimits: { [day]: 50 } });
  await w.tick(at(day, '05:00'));
  db.prepare("UPDATE outreach_queue SET planned_at = '2027-01-19T07:00:00.000Z' WHERE day = ? AND status = 'planned'").run(day);
  return db.prepare("SELECT id, lead_id FROM outreach_queue WHERE day = ? AND status = 'planned' ORDER BY planned_at, id LIMIT 1").get(day);
};
test('a refused mail fetch: the row goes back to planned, nothing failed or pending, and the next tick sends it', async () => {
  const first = await sendDay();
  const errors0 = db.prepare("SELECT count(*) n FROM outreach_events WHERE kind IN ('send_error', 'auth_error')").get().n;
  refuse = 'mail.test';
  await w.tick(at(day, '07:05'));
  const row = db.prepare('SELECT status, mail_log_id FROM outreach_queue WHERE id = ?').get(first.id);
  assert.equal(row.status, 'planned', 'not failed, not lost');
  assert.equal(row.mail_log_id, null);
  assert.equal(db.prepare("SELECT count(*) n FROM mail_log WHERE lead_id = ? AND mode IN ('pending', 'failed')").get(first.lead_id).n, 0, 'no pending or failed log row');
  assert.equal(db.prepare("SELECT count(*) n FROM outreach_events WHERE kind IN ('send_error', 'auth_error')").get().n, errors0, 'no send error counted for the safety pause');
  assert.ok(w.errors.some(e => /för många anrop utåt/.test(e)), 'logged');
  await w.tick(at(day, '07:10'));
  assert.equal(db.prepare('SELECT status FROM outreach_queue WHERE id = ?').get(first.id).status, 'sent', 'sent on the next tick');
});
test('a refused DNS or SCB fetch: the row is not skipped and not sent unchecked, and goes out on the next tick', async () => {
  for (const host of ['cloudflare-dns.com', 'scb.test']) {
    const first = await sendDay();
    const mails0 = w.net.mails.length;
    refuse = host;
    await w.tick(at(day, '07:05'));
    const row = db.prepare('SELECT status, reason FROM outreach_queue WHERE id = ?').get(first.id);
    assert.equal(row.status, 'planned', `${host}: the row waits (${row.status}: ${row.reason})`);
    assert.equal(w.net.mails.length, mails0, `${host}: nothing sent in that tick`);
    await w.tick(at(day, '07:10'));
    assert.equal(db.prepare('SELECT status FROM outreach_queue WHERE id = ?').get(first.id).status, 'sent', `${host}: sent on the next tick`);
  }
});
test('a refused website fetch is not "no website": the company stays unchecked', async () => {
  unmetered();
  resetOutreach();
  const [id] = db.prepare("SELECT id FROM leads ORDER BY id LIMIT 1 OFFSET 30").all().map(r => r.id);
  db.prepare("UPDATE leads SET web_checked_at = NULL, web_info = NULL WHERE id = ?").run(id);
  refuse = db.prepare('SELECT email FROM leads WHERE id = ?').get(id).email.split('@')[1];   // its own mail domain, asked first
  const r = await (await w.admin('verify', { ids: [id] })).json();
  const l = db.prepare('SELECT web_checked_at, web_status FROM leads WHERE id = ?').get(id);
  assert.equal(l.web_checked_at, null, 'no verdict: ' + JSON.stringify(r));
  assert.equal(r.checked, 0);
  assert.ok(r.stopped, 'the answer says why');
  refuse = null;
  db.prepare("UPDATE leads SET web_checked_at = datetime('now'), web_info = '{\"v\":3}' WHERE id = ?").run(id);
});
test('the old nightly engine: a refused mail is not marked failed and the company is picked again', async () => {
  unmetered();
  resetOutreach();
  putSettings({});
  const failed0 = db.prepare("SELECT count(*) n FROM mail_log WHERE mode = 'failed'").get().n;
  refuse = 'mail.test';
  await worker.scheduled({ cron: '17 3 * * *', scheduledTime: Date.parse(at(day, '02:17')) }, { ...env, OUTREACH_ENGINE: 'nightly', OUTREACH_CAP: '5' });
  assert.equal(db.prepare("SELECT count(*) n FROM mail_log WHERE mode IN ('failed', 'pending')").get().n, failed0, 'no failed or pending row');
  assert.equal(db.prepare("SELECT count(*) n FROM mail_log WHERE mode = 'sent'").get().n, 0, 'the run stopped at the refused mail');
  assert.ok(w.errors.some(e => /outreach live: för många anrop utåt/.test(e)), 'logged');
  await worker.scheduled({ cron: '17 3 * * *', scheduledTime: Date.parse(at(day, '02:17')) }, { ...env, OUTREACH_ENGINE: 'nightly', OUTREACH_CAP: '5' });
  assert.equal(db.prepare("SELECT count(*) n FROM mail_log WHERE mode = 'sent'").get().n, 5, 'the next run sends the full cap, the refused company too');
});

test('table', () => {
  const pad = (s, n) => String(s).padEnd(n);
  console.log('\n' + pad('path', 40) + pad('size', 52) + pad('ext', 5) + pad('D1', 6) + pad('assets', 7) + 'note');
  for (const r of rows) console.log(pad(r.path, 40) + pad(r.size, 52) + pad(r.ext, 5) + pad(r.d1, 6) + pad(r.assets, 7) + r.note + ' ' + JSON.stringify(r.hosts));
});
