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
const net = { scb: [], scbStatus: 200, google: [], sites: 0 };
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.host === 'scb.test') {
    net.scb.push(u.pathname + u.search);
    if (net.scbStatus !== 200) return Response.json({ title: 'fel' }, { status: net.scbStatus });
    if (u.pathname.endsWith('/jurformkoder')) return Response.json([{ kod: '10', klartext: 'Fysiska personer' }, { kod: '31', klartext: 'Handelsbolag, kommanditbolag' }, { kod: '49', klartext: 'Övriga aktiebolag' }]);
    if (u.pathname.endsWith('/anstklkoder')) return Response.json([{ kod: 0, klartext: '0 anställda' }, { kod: 1, klartext: '1-4 anställda' }, { kod: 3, klartext: '10-19 anställda' }]);
    const m = u.pathname.match(/naringsgren\/(\d+)\/full/);
    return Response.json(PAGES[m[1] + ':' + (u.searchParams.get('cursorId') || '')] || { jes: [], pagination: { hasMore: false } });
  }
  if (u.host === 'google.test') { net.google.push(u.pathname); return Response.json({ places: [] }); }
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

console.log(`refill: ${n} checks passed`);
