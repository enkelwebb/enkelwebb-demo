// EW-FAILCLOSED-c (2026-12-24): cold review 2 of 240c850 (tests/review2-failclosed.test.mjs, merged in here) and the same
// pattern next to it. Each R2 test was red on 1faf40a; the extra tests guard the fixes (atomic save, a check before every
// mail, flag() = the SQL gates, the admin shows why sending is held, hand-send honours the pause). Review 3 of 92ac0c3
// (tests/review3-failclosed.test.mjs, merged in below): the save is a compare-and-swap built on the JS reader, and a send
// tick reads each row in one batch. Review 4 of 033f1ff (tests/review4-failclosed.test.mjs, merged in at the end): the
// Nödstopp never gives up.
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

// EW-NIGHTLY-RETIRE (2026-12-24): the old 03:17 engine is gone, so this guards a leftover OUTREACH_ENGINE=nightly instead:
// the night job sends nothing at all, and the 5-minute queue it no longer switches off stops mid-tick on Nödstopp as above.
test('R2-2 a leftover OUTREACH_ENGINE=nightly: the night job sends nothing, and Nödstopp mid-tick stops the rest of the tick', async () => {
  reset();
  db.prepare("DELETE FROM mail_log").run();
  const leftover = { ...env, OUTREACH_ENGINE: 'nightly', OUTREACH_MODE: 'live', OUTREACH_CAP: '5' };
  for (let i = 0; i < 4; i++) w.addLead('559106300' + i, `Salong Natt ${i} AB`, `info@salong-natt${i}.se`, 'salon', 96 - i);
  const n0 = net.mails.length;
  await worker.scheduled({ cron: '17 3 * * *', scheduledTime: Date.parse('2027-01-13T02:17:00Z') }, leftover);
  assert.equal(net.mails.length, n0, 'the night job sent a mail');
  assert.equal(db.prepare('SELECT count(*) n FROM mail_log').get().n, 0, 'the night job wrote no mail_log row');
  await w.tick('2027-01-13T05:00:00Z', leftover);   // plans the day: the leftover switch does not turn the queue off either
  const planned = db.prepare("SELECT count(*) n FROM outreach_queue WHERE day = '2027-01-13' AND status = 'planned'").get().n;
  assert.ok(planned >= 2, 'control: at least two planned (' + planned + ')');
  const p = pressAfterFirstMail('stop');
  try { await w.tick('2027-01-13T13:55:00Z', leftover); } finally { p.restore(); }
  assert.ok(p.pressed(), 'control: the queue sent a mail');
  assert.equal(net.mails.length - n0, 1, 'Nödstopp was on after the first mail, but the tick went on');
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
  // n=10: n is the day's total since EW-SEND-REVIEW-2, and tests above already sent mail today in this world.
  const h = await (await stats('/api/stats/handsend?n=10')).json();
  assert.ok(!h.stopped && h.picks.some(p => p.to === 'info@salong-handpaus.se'), 'control: picks again after Starta igen ' + JSON.stringify(h.stopped));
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
  assert.match((await r.json()).error, /inget sparades/);
  assert.equal(bumps, 3, 'three tries');
  assert.deepEqual(stored(), { emergencyStop: true, price: 103 }, 'the other writer\'s row is untouched');
  const resume = await admin('outreach/resume', {}, { ...env, DB });
  assert.equal(resume.status, 409, 'Starta igen does not lift the stop blind either');
  assert.equal(stored().emergencyStop, true);
  reset();
});

// R3-3: two extra D1 reads per mail (sendHold twice per row): a tick with 3 due rows took 49 queries on 1faf40a and 55 on
// 92ac0c3. Now the row's reads and the first hold check are one batch (43). The 50 here is a budget guard like
// tests/sec-d.test.mjs, not D1's limit: that is 1 000 queries per invocation also on Workers Free, a batch counting as one
// (developers.cloudflare.com/d1/platform/limits/, page of 2026-12-23, per review 4); 50 is Free's external subrequests.
const budgetDB = limit => {
  let n = 0;
  const count = () => { if (++n > limit) throw new Error('Too many API requests by single Worker invocation'); };
  const wrap = st => ({ bind: (...a) => wrap(st.bind(...a)), all: () => (count(), st.all()), first: c => (count(), st.first(c)), run: () => (count(), st.run()), raw: () => (count(), st.raw()), exec: () => st.exec() });
  return { DB: { prepare: sql => wrap(env.DB.prepare(sql)), batch: l => (count(), env.DB.batch(l)) }, used: () => n };
};
test('R3-3 a tick with 3 due rows sends all 3 within a budget of 50 D1 queries (guard: queries per row must not grow)', async () => {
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

// ── Review 4 of 033f1ff. R4-1 was red on 033f1ff; R4-2 is a guard (D1's real batch shape).
// R4-1: Nödstopp was a compare-and-swap like any save. If another writer changed the row inside each of its 3 tries, it
// answered 409 and the stop was NOT in effect. Setting emergencyStop only adds a hold, so its last write always lands.
test('R4-1 Nödstopp that loses three races is still in effect (a stop must never be lost)', async () => {
  reset();
  putSettings(JSON.stringify({ price: 1 }));
  let bumps = 0;
  const DB = { ...env.DB, prepare(sql) {
    const real = env.DB.prepare(sql);
    if (!/^(UPDATE|INSERT INTO) outreach_settings/.test(sql)) return real;
    // Another writer (a settings save in a second tab, the cron) lands just before each of Nödstopp's writes.
    return { bind: (...a) => ({ run: async () => { if (bumps < 3) putSettings(JSON.stringify({ price: 100 + ++bumps })); return real.bind(...a).run(); } }) };
  } };
  const r = await admin('outreach/stop', {}, { ...env, DB });
  assert.equal(bumps, 3, 'control: the stop lost its three compare-and-swap tries');
  const s = await settingsNow();
  assert.equal(s.emergencyStop, true, `Nödstopp answered ${r.status} and sending is NOT stopped (stored: ${JSON.stringify(stored())})`);
  assert.equal(r.status, 200, 'and it says the stop is on');
  assert.deepEqual(stored(), { price: 103, emergencyStop: true }, 'built on a fresh read: the other writer\'s change is kept');
  reset();
});
test('R4-1 the blind stop on an unreadable or duplicate-key row: held, and the reader sees the stop', async () => {
  for (const json of ['{"emergencyStop":false,"emergencyStop":false}', '{"broken']) {
    reset(); putSettings(json);
    let bumps = 0;
    const DB = { ...env.DB, prepare(sql) {
      const real = env.DB.prepare(sql);
      if (!/^(UPDATE|INSERT INTO) outreach_settings/.test(sql)) return real;
      return { bind: (...a) => ({ run: async () => { if (bumps < 3) { bumps++; putSettings(json.includes('}') ? json.replace('}', ',"x":' + bumps + '}') : json + bumps); } return real.bind(...a).run(); } }) };
    } };
    assert.equal((await admin('outreach/stop', {}, { ...env, DB })).status, 200, json);
    assert.equal(bumps, 3, 'control ' + json);
    assert.equal((await settingsNow()).emergencyStop, true, json);
  }
  reset();
});
test('R4-1 Pausa and a settings save still never write blind, and the admin says what did not happen', async () => {
  reset();
  putSettings(JSON.stringify({ price: 1 }));
  let bumps = 0;
  const DB = { ...env.DB, prepare(sql) {
    const real = env.DB.prepare(sql);
    if (!/^(UPDATE|INSERT INTO) outreach_settings/.test(sql)) return real;
    return { bind: (...a) => ({ run: async () => { putSettings(JSON.stringify({ price: 100 + ++bumps })); return real.bind(...a).run(); } }) };
  } };
  assert.equal((await admin('outreach/pause', {}, { ...env, DB })).status, 409);
  assert.equal(stored().paused, undefined, 'no blind pause');
  assert.equal((await admin('outreach/settings', { price: 5 }, { ...env, DB })).status, 409);
  assert.notEqual(stored().price, 5, 'no blind save');
  assert.match(html, /Pausen sparades INTE/); assert.match(html, /Ändringen sparades INTE/);
  reset();
});

// R4-2 (guard): real D1 batch() returns D1Result objects ({ results, success, meta }), the test world's stand-in returns
// bare row arrays. sendQueued's batch reader must stop on a hold with the real shape too.
test('R4-2 the send tick reads the hold from a D1-shaped batch result too', async () => {
  reset();
  const date = '2027-01-12';
  const id = w.addLead('5566778899', 'Review Fyra Salong', 'info@reviewfyra.se');
  db.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status) VALUES (?, 0, ?, ?, 'planned')").run(id, date, date + 'T08:00:00.000Z');
  db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES (?, '5')").run('outreach_plan_' + date);
  let pressed = false, rowBatches = 0;
  const DB = { ...env.DB,
    batch: async list => {
      if (list.length === 5) rowBatches++;   // the row's reads + the first hold check
      return (await env.DB.batch(list)).map(rows => (Array.isArray(rows) ? { results: rows, success: true, meta: { changes: 0 } } : { results: null, success: true, meta: { changes: Number(rows && rows.changes) || 0 } }));
    },
    prepare(sql) {
      // Nödstopp lands after the tick's first settings read, before the row's batch.
      if (/^SELECT \* FROM outreach_queue WHERE status = 'planned'/.test(sql) && !pressed) { pressed = true; putSettings(JSON.stringify({ emergencyStop: true })); }
      return env.DB.prepare(sql);
    } };
  const before = net.mails.length;
  await worker.scheduled({ cron: '*/5 * * * *', scheduledTime: Date.parse(date + 'T08:01:00Z') }, { ...env, DB });
  assert.ok(pressed, 'control: the stop landed mid-tick');
  assert.equal(rowBatches, 1, 'control: the row was read through the batch');
  assert.equal(net.mails.length, before, 'no mail after the Nödstopp');
  assert.equal(db.prepare('SELECT status FROM outreach_queue WHERE lead_id = ?').get(id).status, 'planned', 'the row waits');
  reset();
});
