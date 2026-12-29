// Nightly lead refill (E7) through the real Worker: SQLite as D1, a fake SCB (two pages for hair salons, one for
// electricians), fake websites and a fake Google. Nothing goes to the net.
// Run: node tests/refill.test.mjs
import { CHECK_V } from '../src/leads.js';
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
const R = await import('../src/refill.js');
const Q = await import('../src/sequence.js');
const worker = (await import('../src/worker.js')).default;
const logged = []; console.error = (...a) => logged.push(a);
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }; const ok = (v, m) => { assert.ok(v, m); n++; };

// ── 1. Pure rules ──
const s = R.refillSettings();
eq(R.comboCount(s), 10, '5 niches x 2 groups');
eq(R.combo(0, s).sni, '96210'); eq(Object.keys(R.combo(0, s).kommuner).sort(), ['1487', '1488', '2180', '2181'], 'home group first (one page serves all four)');
eq(R.combo(5, s).group, 1); eq(R.combo(5, s).sni, '96210', 'then the reserve group, salons first again'); eq(R.combo(10, s), null);
ok(R.inWindow('00:00', s) && R.inWindow('04:55', s) && !R.inWindow('05:00', s) && !R.inWindow('23:55', s), 'night window 00:00-05:00');
ok(R.inWindow('23:30', { from: '23:00', to: '05:00' }) && R.inWindow('01:00', { from: '23:00', to: '05:00' }), 'window over midnight');
eq(R.target(10, s), 30); eq(R.target(0, s), 30, 'never below minTarget'); eq(R.target(40, s), 120);
const f = (o = {}) => ({ time: '01:00', date: '2026-12-21', waiting: 0, target: 30, unverified: 0, googleTodo: 0, googleOn: true, scbOn: true, ...o });
const st0 = R.startNight(null, '2026-12-21');
eq(R.nextAction(st0, f({ time: '06:00' }), s).action, 'idle');
eq(R.nextAction(st0, f({ unverified: 2, googleTodo: 3 }), s).action, 'verify', 'website check first');
eq(R.nextAction(st0, f({ googleTodo: 3 }), s).action, 'google', 'then Google');
eq(R.nextAction({ ...st0, googleStop: 'gräns' }, f({ googleTodo: 3 }), s).action, 'scb', 'Google stopped for the night: SCB goes on');
eq(R.nextAction(st0, f({ googleTodo: 3, googleOn: false }), s).action, 'scb');
eq(R.nextAction(st0, f({ scbOn: false }), s).why, 'SCB-nyckel saknas');
ok(/väntar/.test(R.nextAction(st0, f({ waiting: 30 }), s).why), 'enough waiting: stop for the night');
eq(R.nextAction({ ...st0, pages: 40 }, f(), s).action, 'idle', 'page cap per night');
ok(/börjar om om 20 dagar/.test(R.nextAction({ ...st0, doneAt: '2026-12-11' }, f(), s).why), 'whole rotation done: wait restartDays');
eq(R.nextAction({ ...st0, doneAt: '2026-11-21' }, f(), s).action, 'scb', 'restart after 30 days');
eq(R.afterPage({ ...st0, pos: 3, cursor: 7 }, { hasMore: true, nextCursor: 9, added: 2 }, { date: 'x' }, s), { ...st0, pos: 3, cursor: 9, pages: 1, added: 2 }, 'same combo, next cursor');
eq(R.afterPage({ ...st0, pos: 3, cursor: 7 }, { hasMore: false }, { date: 'x' }, s).pos, 4, 'next combo');
eq(R.afterPage({ ...st0, pos: 9 }, { hasMore: false }, { date: '2026-12-21' }, s).doneAt, '2026-12-21', 'past the last combo = done');
const restarted = R.afterPage({ ...st0, pos: 0, doneAt: '2026-11-01' }, { hasMore: true, nextCursor: 5 }, { date: '2026-12-21' }, s);
eq([restarted.doneAt, restarted.pos, restarted.cursor], [null, 0, 5], 'restart begins at combo 0');
const later = R.startNight({ ...st0, pos: 4, cursor: 2, pages: 9, stop: 'x', googleStop: 'y' }, '2026-12-22');
eq([later.pos, later.cursor, later.pages, later.stop, later.googleStop], [4, 2, 0, null, null], 'a new night keeps the rotation, resets the counters');

// A passing SCB failure (2026-12-22: the register was reloaded at 03:03Z and one unreadable page stopped the whole night):
// same page again in 15 minutes, stop only at the third failure in a row. Key and request errors still stop at once.
const { ScbError } = await import('../src/scb.js');
const t1 = Date.parse('2026-12-21T00:00:00Z');   // 01:00 Stockholm
const passing = new ScbError(502, 'SCB skickade ett svar som inte gick att läsa (status 200, application/json, 50 tecken, avbruten JSON).', true);
const e1 = R.afterScbError({ ...st0, pos: 2, cursor: 7 }, passing, t1, s);
eq([e1.stop, e1.scbFails, e1.scbRetryAt, e1.pos, e1.cursor], [null, 1, '2026-12-21T00:15:00.000Z', 2, 7], 'passing failure: retry time, no stop, same page');
ok(/avbruten JSON/.test(e1.scbError), 'the error is kept for the admin view');
const wait = R.nextAction(e1, f({ time: '01:05', now: t1 + 5 * 60000 }), s);
eq(wait, { action: 'idle', why: 'SCB svarade inte som det skulle, försöker igen kl 01:15' }, 'idle until the retry time');
eq(R.nextAction(e1, f({ time: '01:05', now: t1 + 5 * 60000, unverified: 2 }), s).action, 'verify', 'the website check goes on meanwhile');
eq(R.nextAction(e1, f({ time: '01:15', now: t1 + 15 * 60000 }), s).action, 'scb', 'at the retry time: SCB again');
const e2 = R.afterScbError(e1, passing, t1 + 15 * 60000, s);
eq([e2.stop, e2.scbFails], [null, 2], 'second failure in a row: still waiting');
const e3 = R.afterScbError(e2, passing, t1 + 30 * 60000, s);
eq([e3.scbFails, e3.scbRetryAt, e3.pos, e3.cursor], [3, null, 2, 7], 'third failure in a row: rotation kept');
ok(/^SCB: SCB skickade/.test(e3.stop), 'third failure in a row stops for the night: ' + e3.stop);
eq(R.nextAction(e3, f(), s).why, e3.stop);
const good = R.afterPage(e2, { hasMore: true, nextCursor: 9 }, { date: 'x' }, s);
eq([good.scbFails, good.scbRetryAt, good.scbError, good.cursor], [0, null, null, 9], 'a good page resets the count');
const nextNight = R.startNight(e3, '2026-12-22');
eq([nextNight.stop, nextNight.scbFails, nextNight.scbRetryAt, nextNight.scbError, nextNight.pos, nextNight.cursor], [null, 0, null, null, 2, 7], 'a new night resets the failures');
for (const [err, what] of [[new ScbError(502, 'SCB godkände inte nyckeln.'), '401'], [new ScbError(502, 'SCB säger att nyckeln inte får använda API:t.'), '403'],
  [new ScbError(400, 'Ogiltig sidmarkör.'), '400'], [new ScbError(429, 'för många anrop'), '429'], [new Error('D1 nere'), 'other error']]) {
  const x = R.afterScbError({ ...st0, pos: 2, cursor: 7 }, err, t1, s);
  ok(x.stop && x.stop.startsWith('SCB: ') && !x.scbRetryAt, what + ' stops at once, as before');
}

// ── 2. Through the Worker ──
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
const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123', OUTREACH_MODE: 'trial', SCB_API_KEY: 'k', SCB_API_BASE: 'https://scb.test/v1', ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };

let seq = 0;
const row = (kommun, over = {}) => {
  const i = ++seq;
  return { orgNr: `559100-${String(1000 + i)}`, namn: `Företag ${i} AB`, jurform: '49', kommunSate: kommun, anstKl: '1',
    reklamSparrTyp: 1, epostSparrTyp: 1, telefonSparrTyp: 1, slutDat: null, aeAnt: 1, tel: null, epost: `info@foretag${i}.se`,
    postAdress: { gatuAdress: `Storgatan ${i}`, postNr: '81130', postOrt: 'ORTEN' }, naringsgrenar: [{ rangordning: 1, naringsgren: '96210', andelProcent: 100 }], ...over };
};
const el = { naringsgrenar: [{ rangordning: 1, naringsgren: '43210', andelProcent: 100 }] };
const PAGES = {
  '96210:': { jes: [row('2181'), row('2181'), row('2181'), row('2180'), row('2180'), row('1485'), row('2181', { reklamSparrTyp: 2 }),
    row('2181', { orgNr: '850101-1234', jurform: '10', namn: 'Enskild Person' }), row('0180')], pagination: { hasMore: true, nextCursorId: 1000 } },
  '96210:1000': { jes: [row('2180'), row('2180')], pagination: { hasMore: false, nextCursorId: null } },
  '43210:': { jes: [row('2181', el), row('2181', el)], pagination: { hasMore: false, nextCursorId: null } },
};
const net = { scb: [], scbStatus: 200, google: [], sites: 0, pageMode: 'ok' };
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.host === 'scb.test') {
    net.scb.push(u.pathname + u.search);
    if (net.scbStatus !== 200) return Response.json({ title: 'fel' }, { status: net.scbStatus });
    if (u.pathname.endsWith('/jurformkoder')) return Response.json([{ kod: '10', klartext: 'Fysiska personer' }, { kod: '31', klartext: 'Handelsbolag, kommanditbolag' }, { kod: '49', klartext: 'Övriga aktiebolag' }]);
    if (u.pathname.endsWith('/anstklkoder')) return Response.json([{ kod: 0, klartext: '0 anställda' }, { kod: 1, klartext: '1-4 anställda' }, { kod: 3, klartext: '10-19 anställda' }]);
    const m = u.pathname.match(/naringsgren\/(\d+)\/full/);
    if (net.pageMode === 'cut') return new Response('{"jes":[{"orgNr":"5591', { status: 200, headers: { 'content-type': 'application/json' } });
    if (net.pageMode === '500') return Response.json({ title: 'fel' }, { status: 500 });
    if (net.pageMode === '401') return Response.json({ title: 'fel' }, { status: 401 });
    if (net.pageMode === 'down') throw new TypeError('fetch failed');
    return Response.json(PAGES[m[1] + ':' + (u.searchParams.get('cursorId') || '')] || { jes: [], pagination: { hasMore: false } });
  }
  if (u.host === 'google.test') {
    net.google.push(u.pathname);
    if (net.googleDown) return Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 });
    if (net.googleGone && u.pathname.startsWith('/v1/places/' + net.googleGone)) return Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 });
    return Response.json({ places: [] });
  }
  net.sites++; return new Response('nf', { status: 404 });   // every guessed website: not found
};
await worker.fetch(new Request('https://enkelwebben.se/admin'), env, {});   // creates the schema
db.prepare("INSERT INTO outreach_settings (id, json, updated) VALUES (1, ?, datetime('now'))")
  .run(JSON.stringify({ refill: { niches: ['96210', '43210'], groups: [{ '2181': 'Sandviken', '2180': 'Gävle' }, { '1485': 'Uddevalla' }] } }));
const tick = (iso, e = env) => worker.scheduled({ cron: '*/5 * * * *', scheduledTime: Date.parse(iso) }, e);
const state = () => JSON.parse(db.prepare("SELECT v FROM meta WHERE k = 'refill_state'").get()?.v || 'null');
const leads = () => db.prepare("SELECT * FROM leads WHERE source = 'scb' ORDER BY id").all();
const night = async (startIso, ticks, e = env) => { for (let t = Date.parse(startIso), i = 0; i < ticks; i++, t += 300000) await tick(new Date(t).toISOString(), e); };

// Outside the window: nothing happens. 2026-12-21 05:00 Stockholm = 04:00Z; 23:55 on the 20th = 22:55Z.
await tick('2026-12-21T04:00:00Z'); await tick('2026-12-20T22:55:00Z');
eq(net.scb.length, 0, 'no SCB call outside 00:00-05:00'); eq(state(), null);

// Night of Mon 21 Dec, 00:00-05:00 Stockholm (60 ticks): the whole rotation runs, one step per tick.
await night('2026-12-20T23:00:00Z', 60);
const L1 = leads();
eq(L1.length, 10, 'group 1: 5 + 2 salons and 2 electricians; group 2: 1 salon in Uddevalla');
ok(!L1.some(l => l.org_nr === '8501011234') && !L1.some(l => l.name === 'Företag 7 AB'), 'sole trader and restricted company never saved');
eq(L1.filter(l => l.area === 'Gävle').length, 4, 'area per kommun from the group');
eq(L1.filter(l => l.area === 'Uddevalla').length, 1, 'the reserve group finds its company on the same page');
eq(L1.filter(l => l.kind === 'trades').length, 2, 'electricians become trades');
ok(L1.every(l => l.web_checked_at), 'every new lead got the free website check the same night');
ok(L1.every(l => ['none', 'possible'].includes(l.web_status)), 'no website found (all guesses 404)');
const pageCalls = net.scb.filter(p => p.includes('/naringsgren/'));
eq(pageCalls.length, 6, '96210 x2 pages + 43210, for each of the two groups');
const st1 = state();
eq([st1.doneAt, st1.pages, st1.added, st1.verified, st1.night], ['2026-12-21', 6, 10, 10, '2026-12-21']);
ok(/hämtade 2026-12-21/.test(st1.why || ''), 'then idle until the restart: ' + st1.why);
const planned = db.prepare("SELECT count(*) c FROM outreach_queue WHERE day = '2026-12-21'").get().c;
eq(planned, 0, "the day was planned at 00:00, before the refill (tonight's leads are for tomorrow)");

// Next night: rotation done, nothing is fetched again.
const before = net.scb.length;
await night('2026-12-21T23:00:00Z', 12);
eq(net.scb.length, before, 'no SCB calls the night after a full rotation');

// Enough waiting: stop for the night. Fresh rotation (doneAt cleared), 40 ready leads in the pool.
db.prepare("DELETE FROM meta WHERE k = 'refill_state'").run(); db.prepare('DELETE FROM outreach_queue').run(); db.prepare("DELETE FROM leads WHERE source = 'scb'").run();
const ins = db.prepare("INSERT INTO leads (source, source_id, org_nr, name, norm_name, email, city, area, kind, web_status, web_info, web_checked_at, score) VALUES ('scb', ?, ?, ?, ?, ?, 'Gävle', 'Gävle', 'salon', 'none', '{\"v\":" + CHECK_V + "}', datetime('now'), 50)");
for (let i = 0; i < 40; i++) { const o = '55920' + String(10000 + i); ins.run(o, o, `Klar ${i} AB`, `klar ${i}`, `hej@klar${i}.se`); }
const b2 = net.scb.length;
await tick('2026-12-22T23:00:00Z');   // 00:00 on Wed 23 Dec (Christmas pause: next send day 28 Dec, limit 15 -> target 45)
ok(net.scb.length > b2, '40 waiting < 45: fetches');
db.prepare("UPDATE outreach_settings SET json = ? WHERE id = 1").run(JSON.stringify({ refill: { niches: ['96210', '43210'], groups: [{ '2181': 'Sandviken', '2180': 'Gävle' }], factor: 1 } }));
const b3 = net.scb.length;
await night('2026-12-22T23:05:00Z', 6);
eq(net.scb.length, b3, 'factor 1: 40 waiting >= 30 (minTarget): no more SCB calls');
ok(/väntar på första mejlet/.test(state().why), 'reason saved: ' + state().why);

// "No website" from an older version of the check is checked again at night, once, best score first; opted-out companies are left alone.
db.prepare("UPDATE leads SET web_info = '{}' WHERE name IN ('Klar 1 AB', 'Klar 2 AB')").run();
db.prepare("UPDATE leads SET web_info = '{}', do_not_call = 1 WHERE name = 'Klar 3 AB'").run();
const infoOf = n => db.prepare('SELECT web_info FROM leads WHERE name = ?').get(n).web_info;
await night('2026-12-22T23:40:00Z', 1);
ok([1, 2].every(i => infoOf(`Klar ${i} AB`).includes(`"v":${CHECK_V}`)), 'old verdicts checked again in one tick');
eq(infoOf('Klar 3 AB'), '{}', 'a blocked company is not checked again');
const s4 = net.sites; await night('2026-12-22T23:45:00Z', 2);
eq(net.sites, s4, 'and only once');

// SCB answers 429: stop for the night, try again the next night.
db.prepare("DELETE FROM leads WHERE name LIKE 'Klar %'").run();
db.prepare("DELETE FROM meta WHERE k = 'refill_state'").run();
net.scbStatus = 429;
await night('2026-12-23T23:00:00Z', 6);
const calls429 = net.scb.filter(p => p.includes('/naringsgren/')).length;
ok(/SCB: /.test(state().stop), 'error saved: ' + state().stop);
net.scbStatus = 200;
const b4 = net.scb.length;
await night('2026-12-23T23:30:00Z', 3);
eq(net.scb.length, b4, 'no retry the same night');
await tick('2026-12-24T23:00:00Z');
ok(net.scb.length > b4 && !state().stop, 'the next night tries again');
ok(calls429 >= 1);

// No SCB key: idle with a reason, but the website check still runs for leads already there.
db.prepare("INSERT INTO leads (source, source_id, org_nr, name, norm_name, email, city, area, kind, score) VALUES ('scb', '5593000001', '5593000001', 'Okontrollerad AB', 'okontrollerad', 'a@okontrollerad.se', 'Gävle', 'Gävle', 'salon', 50)").run();
const noKey = { ...env, SCB_API_KEY: '' };
await tick('2026-12-26T00:00:00Z', noKey);
ok(db.prepare("SELECT web_checked_at FROM leads WHERE name = 'Okontrollerad AB'").get().web_checked_at, 'website check without the SCB key');
await tick('2026-12-26T00:05:00Z', noKey);
eq(state().why, 'SCB-nyckel saknas');

// Google within the free caps: no place found = checked; the day's cap reached = stop Google for the night.
db.prepare("UPDATE leads SET google_checked_at = NULL, web_status = 'none' WHERE source = 'scb'").run();
const gEnv = { ...env, GOOGLE_MAPS_KEY: 'g', GOOGLE_API_BASE: 'https://google.test' };
await tick('2026-12-27T00:00:00Z', gEnv);
eq(net.google.length, 3, 'three ID searches in one tick');
eq(db.prepare("SELECT count(*) c FROM leads WHERE google_checked_at IS NOT NULL").get().c, 3);
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
db.prepare("INSERT OR REPLACE INTO google_usage (period, sku, n) VALUES (?, 'idsearch', 200)").run(day);
await tick('2026-12-27T00:05:00Z', gEnv);
eq(net.google.length, 3, 'cap reached: Google is not called');
ok(/gräns/i.test(state().googleStop || ''), 'stop saved: ' + state().googleStop);
const b5 = net.scb.length;
await tick('2026-12-27T00:10:00Z', gEnv);
ok(net.scb.length > b5, 'SCB goes on while Google waits for tomorrow');

// EW-BUILD-TWIN (2026-12-26): one salon Google no longer knows (404 on its saved place) is checked and skipped; it does
// not stop Google for the night, and it can't jam the same first place every night after.
const gTodo = () => db.prepare(`SELECT id, email FROM leads WHERE source = 'scb' AND chain = 0 AND web_checked_at IS NOT NULL
  AND web_status IN ('none', 'possible') AND google_checked_at IS NULL ORDER BY coalesce(score, 0) DESC, id`).all().filter(r => !Q.personalAddress(r.email));
const gReset = () => { db.prepare(`UPDATE leads SET google_checked_at = NULL, web_status = 'none', web_checked_at = datetime('now'), web_info = '{"v":${CHECK_V}}' WHERE source = 'scb'`).run(); db.prepare('DELETE FROM google_usage').run(); };
gReset();
ok(gTodo().length >= 4, 'enough leads for the Google cases: ' + gTodo().length);
const gone = gTodo()[0].id, PID = 'ChIJgoneplace0001';
db.prepare('UPDATE leads SET place_id = ? WHERE id = ?').run(PID, gone);
net.googleGone = PID;
await tick('2026-12-28T00:00:00Z', gEnv);
ok(!state().googleStop, 'a 404 for one salon does not stop Google: ' + state().googleStop);
ok(db.prepare('SELECT google_checked_at FROM leads WHERE id = ?').get(gone).google_checked_at, 'the salon Google lost counts as checked');
eq(db.prepare("SELECT count(*) c FROM leads WHERE google_checked_at IS NOT NULL").get().c, 3, 'the other two in the tick were checked too');
net.googleGone = null;

// A passing Google failure (503, no answer) waits for the next tick; only three failures in a row stop it for the night.
gReset(); db.prepare("DELETE FROM meta WHERE k = 'refill_state'").run();
net.googleDown = true;
await tick('2026-12-29T00:00:00Z', gEnv);
ok(!state().googleStop && state().googleFails === 1, 'one 503: Google is tried again next tick: ' + JSON.stringify([state().googleStop, state().googleFails]));
net.googleDown = false;
await tick('2026-12-29T00:05:00Z', gEnv);
eq(db.prepare("SELECT count(*) c FROM leads WHERE google_checked_at IS NOT NULL").get().c, 3, 'Google is back: the next tick checks three');
eq(state().googleFails, 0, 'a good tick clears the failure count');
net.googleDown = true;
await night('2026-12-29T00:10:00Z', 3, gEnv);
ok(/Google/.test(state().googleStop || ''), 'three failures in a row: stop for the night: ' + state().googleStop);
net.googleDown = false;

// Read-only views: admin API and the stats API (token) show the state.
const login = await worker.fetch(new Request('https://enkelwebben.se/admin/login', { method: 'POST', body: new URLSearchParams({ password: 'test-losenord-123' }) }), env, {});
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
const adm = await worker.fetch(new Request('https://enkelwebben.se/api/admin/outreach/refill', { headers: { cookie } }), env, {});
eq(adm.status, 200, 'admin refill view'); const aj = await adm.json(); ok(aj.state.night && aj.settings.factor === 1 && aj.scb === true && aj.google === false, 'admin view: state + settings');
const tok = 'x'.repeat(30);
const sres = await worker.fetch(new Request('https://enkelwebben.se/api/stats/outreach', { headers: { authorization: 'Bearer ' + tok } }), { ...env, STATS_TOKEN: tok }, {});
eq(sres.status, 200); ok((await sres.json()).refill.night, 'stats API carries the refill state');

// Paused outreach (every day 0, so no 'next send day'): the refill still runs against the unpaused calendar (regression 2026-12-18).
db.prepare("UPDATE outreach_settings SET json = ? WHERE id = 1").run(JSON.stringify({ paused: true, refill: { niches: ['96210'], groups: [{ '2181': 'Sandviken' }] } }));
db.prepare("DELETE FROM meta WHERE k = 'refill_state'").run();
const b6 = net.scb.length;
await night('2026-12-27T23:00:00Z', 8);
ok(net.scb.length > b6, 'paused: the pool is still refilled');
eq(state().night, '2026-12-28');
ok(!logged.some(a => /lead refill/.test(String(a[0]))), 'no crash in the refill job: ' + JSON.stringify(logged.filter(a => /lead refill/.test(String(a[0])))).slice(0, 300));
// Companies with a person's address can never be mailed, so they don't count as waiting (2026-12-21). Control first: 40 mailable = full.
const fresh = personal => { db.prepare("DELETE FROM meta WHERE k = 'refill_state'").run(); db.prepare("DELETE FROM leads WHERE source = 'scb'").run();
  for (let i = 0; i < 40; i++) { const o = '55920' + String(10000 + i); ins.run(o, o, `Klar ${i} AB`, `klar ${i}`, `${i < personal ? 'anna.svensson' : 'hej'}@klar${i}.se`); }
  db.prepare(`UPDATE leads SET web_info = '{"v":${CHECK_V}}'`).run(); return net.scb.length; };
db.prepare("UPDATE outreach_settings SET json = ? WHERE id = 1").run(JSON.stringify({ paused: true, refill: { niches: ['96210'], groups: [{ '2181': 'Sandviken' }], factor: 1 } }));
let calls = fresh(0); await tick('2026-12-29T23:00:00Z');
eq(net.scb.length, calls, '40 that may be mailed >= 30: no fetch');
calls = fresh(20); await tick('2026-12-29T23:00:00Z');
ok(net.scb.length > calls, 'only 20 of 40 may be mailed: fetches');


// A passing SCB failure through the Worker: retry the same page in 15 minutes, stop at the third failure in a row.
// Night of Tue 5 Jan 2027 (Stockholm = UTC+1). Ticks that verify new leads in between are fine: count SCB page calls.
const pageCount = () => net.scb.filter(p => p.includes('/naringsgren/')).length;
const at = m => new Date(Date.parse('2027-01-04T23:00:00Z') + m * 60000).toISOString();
fresh(20); net.pageMode = 'cut';
let pc = pageCount(); await tick(at(0));
eq(pageCount(), pc + 1, 'one page asked');
let sr = state();
eq([sr.stop, sr.scbFails, sr.scbRetryAt, sr.pos, sr.cursor], [null, 1, at(15), 0, null], 'cut-off page: retry in 15 min, no stop');
await tick(at(5)); await tick(at(10));
eq(pageCount(), pc + 1, 'no SCB call before the retry time');
eq(state().why, 'SCB svarade inte som det skulle, försöker igen kl 00:15');
net.pageMode = 'ok'; await tick(at(15));
sr = state();
eq(pageCount(), pc + 2, 'retried at 00:15');
eq([sr.stop, sr.scbFails, sr.scbRetryAt, sr.pos, sr.cursor, sr.pages], [null, 0, null, 0, 1000, 1], 'the good page moved on and reset the count');
// Three failures in a row (unreadable, 5xx, no answer): stop for the night, rotation kept.
const until = async (from, mode) => { net.pageMode = mode; const c = pageCount(); let m = from; while (pageCount() === c && m < from + 60) { await tick(at(m)); m += 5; } return m; };
let m = await until(20, 'cut'); ok(state().scbFails === 1 && !state().stop, 'failure 1');
m = await until(m + 10, '500'); ok(state().scbFails === 2 && !state().stop && /fel 500/.test(state().scbError), 'failure 2 (5xx) is passing too');
m = await until(m + 10, 'down'); sr = state();
eq([sr.scbFails, sr.pos, sr.cursor], [3, 0, 1000], 'failure 3: rotation kept');
ok(/^SCB: Kunde inte nå SCB/.test(sr.stop), 'third failure in a row stops: ' + sr.stop);
net.pageMode = 'ok'; pc = pageCount();
await tick(at(m + 15)); await tick(at(m + 20));
eq(pageCount(), pc, 'stopped: no more calls this night');
await tick('2027-01-05T23:00:00Z');
eq(pageCount(), pc + 1, 'the next night tries again'); ok(net.scb.at(-1).includes('cursorId=1000'), 'from the same page');
eq([state().stop, state().scbFails], [null, 0]);
// A key error still stops at once.
fresh(20); net.pageMode = '401'; pc = pageCount();
await tick('2027-01-06T23:00:00Z');
ok(/nyckeln/.test(state().stop || ''), '401 stops at once: ' + state().stop);
await tick('2027-01-06T23:15:00Z'); await tick('2027-01-06T23:30:00Z');
eq(pageCount(), pc + 1, 'no retry after a key error');
net.pageMode = 'ok';
ok(!logged.some(a => /lead refill/.test(String(a[0]))), 'no crash in the refill job (retry)');

console.log(`refill: ${n} checks passed`);
