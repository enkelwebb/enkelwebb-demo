// EW-FAILCLOSED-c (2026-12-24): cold review 2 of 240c850 (tests/review2-failclosed.test.mjs, merged in here) and the same
// pattern next to it. Each R2 test was red on 1faf40a; the extra tests guard the fixes (atomic save, a check before every
// mail, flag() = the SQL gates, the admin shows why sending is held, hand-send honours the pause). Review 3 of 92ac0c3
// (tests/review3-failclosed.test.mjs, merged in below): the save is a compare-and-swap built on the JS reader, and a send
// tick stays inside D1 Free's 50 queries per invocation.
// Run: node --test tests/failclosed-c.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import * as Q from '../src/sequence.js';
import { makeWorld, SITE, TOKEN } from './testgap-world.mjs';

const w = await makeWorld();   // OUTREACH_MODE live, fake mail service
const { worker, db, env, net, admin } = w;
const stats = path => worker.fetch(new Request(SITE + path, { headers: { authorization: 'Bearer ' + TOKEN } }), env, {});
const settingsNow = async () => (await (await stats('/api/stats/outreach?days=1')).json()).settings;
const stored = () => JSON.parse(db.prepare('SELECT json FROM outreach_settings WHERE id = 1').get().json);
const putSettings = json => db.prepare('INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, ?)').run(json);
const reset = () => {
  db.prepare('DELETE FROM outreach_settings').run(); db.prepare('DELETE FROM outreach_queue').run();
  db.prepare("DELETE FROM meta WHERE k LIKE 'outreach_plan_%' OR k LIKE 'outreach_week_%'").run();
};
// A D1 whose next write to outreach_settings first lets `during` run (another request reaching D1 in between).
const racingDB = during => {
  let once = true;
  const DB = {
    ...env.DB,
    prepare(sql) {
      const real = env.DB.prepare(sql);
      if (!/^(INSERT|UPDATE)\b[^;]*\boutreach_settings\b/.test(sql)) return real;   // any write to the settings row
      return { bind: (...a) => ({ run: async () => {
        if (once) { once = false; await during(); }
        return real.bind(...a).run();
      } }) };
    },
  };
  return { DB, overlapped: () => !once };
};

// ── R2-1: a save was read-modify-write in two D1 calls (settingsRow, then INSERT OR REPLACE). Nödstopp pressed between them
// was overwritten by the older copy. Simulated deterministically: the concurrent request runs just before the save's write
// reaches D1.
test('R2-1 a price save that overlaps a Nödstopp does not lose the Nödstopp (lost update in saveOutreachSettings)', async () => {
  reset();
  const race = racingDB(async () => assert.equal((await admin('outreach/stop', {})).status, 200, 'the concurrent Nödstopp went through'));
  const r = await admin('outreach/settings', { price: 3500 }, { ...env, DB: race.DB });
  assert.equal(r.status, 200);
  assert.ok(race.overlapped(), 'control: the overlap happened');
  const s = await settingsNow();
  assert.equal(s.emergencyStop, true, 'Nödstopp was pressed and answered 200, but the price save wrote it back to off');
  assert.equal(stored().price, 3500, 'and the price change is kept too');
  reset();
});

test('R2-1 a Pausa and an automatic pause survive a racing save, and the racing save survives too', async () => {
  reset();
  putSettings(JSON.stringify({ dailyMax: 40 }));
  let race = racingDB(async () => assert.equal((await admin('outreach/pause', {})).status, 200));
  assert.equal((await admin('outreach/settings', { morningPct: 70 }, { ...env, DB: race.DB })).status, 200);
  assert.ok(race.overlapped());
  assert.deepEqual([stored().paused, stored().pauseReason, stored().morningPct, stored().dailyMax], [true, 'pausat i admin', 70, 40]);
  // The other way round: the save lands first inside the Nödstopp's own write.
  reset();
  race = racingDB(async () => assert.equal((await admin('outreach/settings', { price: 1234 })).status, 200));
  assert.equal((await admin('outreach/stop', {}, { ...env, DB: race.DB })).status, 200);
  assert.ok(race.overlapped());
  assert.deepEqual([stored().emergencyStop, stored().price], [true, 1234]);
  reset();
});

test('R2-1 a save replaces a nested map whole: a removed egen gräns does not come back (no json_patch merge)', async () => {
  reset();
  putSettings(JSON.stringify({ dayLimits: { '2027-01-07': 3, '2027-01-08': 4 }, emergencyStop: true }));
  assert.equal((await admin('outreach/settings', { dayLimits: { '2027-01-07': null } })).status, 200);
  assert.deepEqual(stored().dayLimits, { '2027-01-08': 4 });
  assert.equal(stored().emergencyStop, true, 'the stop is untouched by a save');
  reset();
});

test('R2-1 an unreadable row still becomes the hold plus the change (no row = the change alone)', async () => {
  for (const json of ['{"emergencyStop":true', 'null', '[]', '"x"', '5', '{"a":1}x']) {
    reset(); putSettings(json);
    assert.equal((await admin('outreach/settings', { price: 2000 })).status, 200, json);
    const s = stored();
    assert.deepEqual([s.paused, s.emergencyStop, s.price], [true, true, 2000], json);
    assert.match(s.pauseReason, /gick inte att läsa/, json);
  }
  reset();
  assert.equal((await admin('outreach/settings', { price: 2100 })).status, 200);
  assert.deepEqual(stored(), { price: 2100 });
  reset();
});

// ── R2-2: Nödstopp was read once per run. A tick that was already sending kept sending its due rows after Nödstopp.
const pressAfterFirstMail = btn => {
  const orig = globalThis.fetch;
  let pressed = false;
  globalThis.fetch = async (url, init) => {
    const res = await orig(url, init);
    if (!pressed && String(url && url.url || url).includes('mail.test')) { pressed = true; assert.equal((await admin('outreach/' + btn, {})).status, 200); }
    return res;
  };
  return { restore: () => { globalThis.fetch = orig; }, pressed: () => pressed };
};

test('R2-2 Nödstopp pressed while a tick is sending stops the rest of that tick', async () => {
  reset();
  for (let i = 0; i < 4; i++) w.addLead('559106000' + i, `Salong Mitt ${i} AB`, `info@salong-mitt${i}.se`, 'salon', 99 - i);
  await w.tick('2026-12-28T05:00:00Z');   // plans the day
  const planned = db.prepare("SELECT count(*) n FROM outreach_queue WHERE day = '2026-12-28' AND status = 'planned'").get().n;
  assert.ok(planned >= 2, 'control: at least two planned (' + planned + ')');
  const p = pressAfterFirstMail('stop');
  const n0 = net.mails.length;
  let out;
  try { out = await w.tick('2026-12-28T13:55:00Z'); }   // every slot is due by now: one tick takes up to 5
  finally { p.restore(); }
  assert.ok(p.pressed(), 'control: a mail went out and Nödstopp was pressed right after it');
  assert.equal(net.mails.length - n0, 1, `Nödstopp was on after the first mail, but the same tick sent ${net.mails.length - n0} mails`);
  // The rest wait in the queue: not failed, not skipped, not sent, no pending mail_log row.
  const st = db.prepare("SELECT status, count(*) n FROM outreach_queue WHERE day = '2026-12-28' GROUP BY status").all();
  assert.deepEqual(Object.fromEntries(st.map(r => [r.status, r.n])), { sent: 1, planned: planned - 1 });
  assert.equal(db.prepare("SELECT count(*) n FROM mail_log WHERE mode IN ('pending', 'failed')").get().n, 0);
  // Starta igen: the waiting rows go out the same day.
  assert.equal((await admin('outreach/resume', {})).status, 200);
  await w.tick('2026-12-28T14:00:00Z');
  assert.equal(net.mails.length - n0, Math.min(planned, 5), 'after Starta igen the rest are sent');
  reset();
});

test('R2-2 a Pausa pressed while a tick is sending also stops the rest of that tick', async () => {
  reset();
  for (let i = 0; i < 4; i++) w.addLead('559106100' + i, `Salong Paus ${i} AB`, `info@salong-paus${i}.se`, 'salon', 98 - i);
  await w.tick('2026-12-29T05:00:00Z');
  const p = pressAfterFirstMail('pause');
  const n0 = net.mails.length;
  try { await w.tick('2026-12-29T13:55:00Z'); } finally { p.restore(); }
  assert.ok(p.pressed());
  assert.equal(net.mails.length - n0, 1);
  reset();
});

test('R2-2 an unreadable settings read right before a mail holds it (fails closed)', async () => {
  reset();
  for (let i = 0; i < 3; i++) w.addLead('559106200' + i, `Salong Läs ${i} AB`, `info@salong-las${i}.se`, 'salon', 97 - i);
  await w.tick('2027-01-05T05:00:00Z');
  const orig = globalThis.fetch;
  let broke = false;
  globalThis.fetch = async (url, init) => {
    const res = await orig(url, init);
    if (!broke && String(url && url.url || url).includes('mail.test')) { broke = true; putSettings('{"broken'); }
    return res;
  };
  const n0 = net.mails.length;
  try { await w.tick('2027-01-05T13:55:00Z'); } finally { globalThis.fetch = orig; }
  assert.ok(broke);
  assert.equal(net.mails.length - n0, 1);
  reset();
});

test('R2-2 the old nightly engine (OUTREACH_ENGINE=nightly) stops the rest of the night when Nödstopp is pressed mid-run', async () => {
  reset();
  db.prepare("DELETE FROM mail_log").run();
  const nightly = { ...env, OUTREACH_ENGINE: 'nightly', OUTREACH_MODE: 'live', OUTREACH_CAP: '5' };
  for (let i = 0; i < 4; i++) w.addLead('559106300' + i, `Salong Natt ${i} AB`, `info@salong-natt${i}.se`, 'salon', 96 - i);
  const p = pressAfterFirstMail('stop');
  const n0 = net.mails.length;
  try { await worker.scheduled({ cron: '17 3 * * *' }, nightly); } finally { p.restore(); }
  assert.ok(p.pressed(), 'control: the nightly engine sent a mail');
  assert.equal(net.mails.length - n0, 1, 'Nödstopp was on after the first mail, but the night went on');
  assert.equal(db.prepare("SELECT count(*) n FROM mail_log WHERE mode IN ('pending', 'failed')").get().n, 0, 'nothing left half-sent or failed');
  reset();
});

// ── R2-3: flag() said its rule is "same as the SQL (coalesce(x, 0) = 0)". It was not for text values SQLite keeps as TEXT in
// an INTEGER column: '' and ' ' are "set" for every SQL gate (FIRST_MAIL_SQL, KEEP_AS_BLOCK, DEMO_REFUSED) and were "clear"
// for flag (stopReason, staticGate chain, lead delete, hand-send drafts, demo again).
test('R2-3 flag() agrees with the SQL gates for every value D1 can hand back', () => {
  const sdb = new DatabaseSync(':memory:');
  sdb.exec('CREATE TABLE t (v INTEGER DEFAULT 0)');
  const odd = [];
  for (const v of ['', ' ', '0x0', 'ja', '0', ' 0', '0.0', 0, 0.0, 1, 2, -1, null, 'false', 'null']) {
    sdb.prepare('DELETE FROM t').run(); sdb.prepare('INSERT INTO t (v) VALUES (?)').run(v);
    const back = sdb.prepare('SELECT v FROM t').get().v;   // what D1 returns to the Worker
    const sqlSet = !!sdb.prepare('SELECT coalesce(v, 0) <> 0 s FROM t').get().s;
    if (Q.flag(back) !== sqlSet) odd.push(`${JSON.stringify(v)} -> ${JSON.stringify(back)}: SQL ${sqlSet ? 'set' : 'clear'}, flag ${Q.flag(back) ? 'set' : 'clear'}`);
  }
  assert.deepEqual(odd, []);
  for (const v of [null, undefined, false, 0, -0, '0']) assert.equal(Q.flag(v), false, 'clear: ' + JSON.stringify(v));
  for (const v of ['', ' ', '0x0', '00', 'ja', true, 1, NaN, {}]) assert.equal(Q.flag(v), true, 'set: ' + JSON.stringify(v));
});
test('R2-3b deleting a lead whose nej-tack flag is "" keeps it on the suppress list (the 6-month clean-up already keeps it as a block)', async () => {
  const org = '5591060101';
  const id = w.addLead(org, 'Salong Tom Flagga AB', 'info@salong-tomflagga.se');
  db.prepare("UPDATE leads SET do_not_call = '' WHERE id = ?").run(id);
  assert.ok(!db.prepare("SELECT 1 FROM leads WHERE id = ? AND coalesce(do_not_call, 0) = 0").get(id), 'control: every SQL gate reads it as nej tack');
  assert.equal((await admin(`leads/${id}/delete`, { erasure: false })).status, 200);
  assert.equal(db.prepare("SELECT count(*) n FROM suppress WHERE kind = 'org' AND key = ?").get(org).n, 1,
    'the delete button read do_not_call = "" as no nej tack and kept no key: the next SCB import can add and mail it again');
});

// ── R2-4: on an unreadable row the hold is paused + nödstopp, and the admin's banner showed only "Nödstopp är på" whenever
// emergencyStop was set: the reason ("gick inte att läsa ... tryck Starta igen") was never shown, and the settings card
// showed the defaults as if they were the stored values.
const html = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
test('R2-4 the Utskick banner shows why sending is held when the nödstopp comes from an unreadable row', () => {
  const m = html.match(/const st = o\.settings, stopped = ([^;]+);/);
  assert.ok(m, 'control: found the banner expression in renderOutreach');
  const stopped = new Function('st', 'return ' + m[1]);
  const why = 'Utskicksinställningarna gick inte att läsa: kontrollera dem under Utskick och tryck Starta igen';
  assert.match(String(stopped({ paused: true, emergencyStop: true, pauseReason: why })), /gick inte att läsa/);
  assert.equal(stopped({ paused: false, emergencyStop: true, pauseReason: null }), 'Nödstopp är på', 'a plain Nödstopp reads as before');
  assert.equal(stopped({ paused: true, emergencyStop: false, pauseReason: 'pausat i admin' }), 'Pausat: pausat i admin', 'a pause reads as before');
  assert.equal(stopped({ paused: false, emergencyStop: false }), null);
});
test('R2-4 the overview says when the settings shown are defaults (unreadable row), and the card says so', async () => {
  reset();
  const ov = async () => (await (await admin('outreach/overview')).json()).settings;
  assert.equal((await ov()).unreadable, false, 'no row: defaults are the real settings');
  putSettings('{"price":3000');
  const s = await ov();
  assert.deepEqual([s.unreadable, s.paused, s.emergencyStop], [true, true, true]);
  putSettings('{"price":3000}');
  assert.equal((await ov()).unreadable, false);
  assert.match(html, /settings\.unreadable|s\.unreadable/, 'the card reads the flag');
  assert.match(html, /standardvärden/, 'and says the values are defaults');
  reset();
});

// ── Hand-send (info in review 2): the picks checked only emergencyStop, so a pause (Pausa, or the automatic pause after a
// spam complaint) still handed out new picks. skills/ew-handsend.md: "Respect the admin pause/emergency stop; if its state
// cannot be checked, stop." Now the endpoint holds on a pause too.
test('hand-send gives no picks while sending is paused (Pausa or an automatic pause), and picks again after Starta igen', async () => {
  reset();
  w.addLead('5591060401', 'Salong Handpaus AB', 'info@salong-handpaus.se', 'salon', 300);
  for (const json of ['{"paused":true,"pauseReason":"pausat i admin"}', '{"paused":true,"pauseReason":"klagomål"}', '{"paused":true}']) {
    putSettings(json);
    const h = await (await stats('/api/stats/handsend?n=1')).json();
    assert.deepEqual(h.picks, [], json); assert.match(String(h.stopped), /paus/, json);
  }
  assert.ok(!db.prepare("SELECT 1 FROM mail_log WHERE mode = 'hand'").get(), 'nothing reserved while paused');
  assert.equal((await admin('outreach/resume', {})).status, 200);
  const h = await (await stats('/api/stats/handsend?n=1')).json();
  assert.ok(!h.stopped && h.picks.length === 1, 'control: picks again after Starta igen ' + JSON.stringify(h.stopped));
  db.prepare("UPDATE mail_log SET mode = 'hand_dropped' WHERE mode = 'hand'").run();
  reset();
});

// ── Review 3 of 92ac0c3 (each R3 test was red on 92ac0c3).
// R3-1: the SQL CASE (json_valid/json_type) and the JS reader (settingsRow) disagreed on what an unreadable row is: a BLOB
// row is held for the reader, but SQLite saw an object and json_set the patch on it, writing a clean row without the hold.
test('R3-1 a BLOB row: held while unreadable, and a settings save keeps it held', async () => {
  reset();
  db.prepare('INSERT INTO outreach_settings (id, json) VALUES (1, ?)').run(new TextEncoder().encode('{"dailyMax":40}'));
  assert.equal((await settingsNow()).emergencyStop, true, 'control: the reader treats the row as unreadable (held)');
  assert.equal((await admin('outreach/settings', { price: 3500 })).status, 200);
  const after = await settingsNow();
  assert.equal(after.emergencyStop, true, 'a price save lifted the nödstopp of an unreadable row');
  assert.equal(after.paused, true);
  assert.equal(stored().price, 3500);
  reset();
});

// R3-2: duplicate top-level keys. json_set changed the FIRST occurrence; JSON.parse keeps the LAST. So Nödstopp (and Pausa)
// answered 200 but the reader still saw the old value.
test('R3-2 Nödstopp on a row with a duplicate emergencyStop key really stops sending', async () => {
  reset();
  putSettings('{"emergencyStop":true,"emergencyStop":false}');
  assert.equal((await settingsNow()).emergencyStop, false, 'control: the reader sees the last value');
  assert.equal((await admin('outreach/stop', {})).status, 200);
  assert.equal((await settingsNow()).emergencyStop, true, 'Nödstopp answered 200 but sending is not stopped');
  reset();
});
test('R3-2 Pausa on a row with a duplicate paused key really pauses', async () => {
  reset();
  putSettings('{"paused":true,"paused":false}');
  assert.equal((await admin('outreach/pause', {})).status, 200);
  assert.equal((await settingsNow()).paused, true, 'Pausa answered 200 but sending is not paused');
  reset();
});

test('the save gives up with nothing written when the row changes under it every time (never a blind write)', async () => {
  reset();
  putSettings(JSON.stringify({ emergencyStop: true, price: 1 }));
  let bumps = 0;
  const DB = { ...env.DB, prepare(sql) {
    const real = env.DB.prepare(sql);
    if (!/^UPDATE outreach_settings/.test(sql)) return real;
    return { bind: (...a) => ({ run: async () => { putSettings(JSON.stringify({ emergencyStop: true, price: 100 + ++bumps })); return real.bind(...a).run(); } }) };
  } };
  const r = await admin('outreach/settings', { price: 3000 }, { ...env, DB });
  assert.equal(r.status, 409, 'a clear error');
  assert.match((await r.json()).error, /Inget sparades/);
  assert.equal(bumps, 3, 'three tries');
  assert.deepEqual(stored(), { emergencyStop: true, price: 103 }, 'the other writer\'s row is untouched');
  const resume = await admin('outreach/resume', {}, { ...env, DB });
  assert.equal(resume.status, 409, 'Starta igen does not lift the stop blind either');
  assert.equal(stored().emergencyStop, true);
  reset();
});

// R3-3: two extra D1 reads per mail (sendHold twice per row). On Workers Free (50 D1 queries per invocation, a batch = 1,
// as tests/sec-d.test.mjs) a tick with 3 due rows took 49 queries on 1faf40a and 55 on 92ac0c3, so the 3rd row's second
// hold read failed and the row waited. Now the row's reads and the first hold check are one batch.
const budgetDB = limit => {
  let n = 0;
  const count = () => { if (++n > limit) throw new Error('Too many API requests by single Worker invocation'); };
  const wrap = st => ({ bind: (...a) => wrap(st.bind(...a)), all: () => (count(), st.all()), first: c => (count(), st.first(c)), run: () => (count(), st.run()), raw: () => (count(), st.raw()), exec: () => st.exec() });
  return { DB: { prepare: sql => wrap(env.DB.prepare(sql)), batch: l => (count(), env.DB.batch(l)) }, used: () => n };
};
test('R3-3 a tick with 3 due rows still sends all 3 within D1 Free\'s 50 queries', async () => {
  reset();
  for (let i = 0; i < 6; i++) w.addLead('559107000' + i, `Salong Tak ${i} AB`, `info@salong-tak${i}.se`, 'salon', 97 - i);
  await w.tick('2026-12-28T05:00:00Z');   // plans the day (unlimited D1)
  const planned = db.prepare("SELECT id FROM outreach_queue WHERE day = '2026-12-28' AND status = 'planned' ORDER BY id").all().map(r => r.id);
  assert.ok(planned.length >= 3, 'control: at least 3 planned (' + planned.length + ')');
  db.prepare("UPDATE outreach_queue SET planned_at = '2026-12-28T07:00:00.000Z' WHERE id IN (?, ?, ?)").run(planned[0], planned[1], planned[2]);
  db.prepare("UPDATE outreach_queue SET planned_at = '2026-12-28T13:00:00.000Z' WHERE day = '2026-12-28' AND status = 'planned' AND id NOT IN (?, ?, ?)").run(planned[0], planned[1], planned[2]);
  const b = budgetDB(50);
  const n0 = net.mails.length;
  await w.tick('2026-12-28T07:02:00Z', { ...env, DB: b.DB });
  assert.equal(net.mails.length - n0, 3, `only ${net.mails.length - n0} of 3 due mails went out (${b.used()} D1 queries tried)`);
  assert.ok(b.used() <= 45, 'clearly under 50: ' + b.used());
  reset();
});

test('a D1 error on the hold read holds the rest of the tick and is logged as a D1 error, not as a nödstopp', async () => {
  reset();
  for (let i = 0; i < 3; i++) w.addLead('559107100' + i, `Salong Fel ${i} AB`, `info@salong-fel${i}.se`, 'salon', 95 - i);
  await w.tick('2027-01-05T05:00:00Z');
  const planned = db.prepare("SELECT count(*) n FROM outreach_queue WHERE day = '2027-01-05' AND status = 'planned'").get().n;
  assert.ok(planned >= 2, 'control: ' + planned);
  const orig = globalThis.fetch;
  let broke = false;
  globalThis.fetch = async (url, init) => {
    const res = await orig(url, init);
    if (!broke && String(url && url.url || url).includes('mail.test')) { broke = true; w.failOn(/FROM outreach_settings/); }
    return res;
  };
  const n0 = net.mails.length, e0 = w.errors.length;
  try { await w.tick('2027-01-05T13:55:00Z'); } finally { globalThis.fetch = orig; w.failOn(null); }
  assert.ok(broke);
  assert.equal(net.mails.length - n0, 1, 'held after the read failed');
  const logged = w.errors.slice(e0).join('\n');
  assert.match(logged, /D1-fel/); assert.doesNotMatch(logged, /nödstopp/);
  assert.equal(db.prepare("SELECT count(*) n FROM outreach_queue WHERE day = '2027-01-05' AND status = 'planned'").get().n, planned - 1, 'the rest wait in the queue');
  reset();
});
