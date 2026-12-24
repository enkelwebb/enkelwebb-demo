// EW-TESTGAP (2026-12-23): the scheduled jobs' guard rails that no test reached before: no database bound, one job
// failing must not stop the other (send job vs the night refill), the old nightly engine only when switched on, and a
// broken settings row. Run: node --test tests/testgap-nightly.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './testgap-world.mjs';

const w = await makeWorld({ OUTREACH_MODE: 'trial' });
const { worker, db, env, net } = w;
const at = iso => ({ cron: '*/5 * * * *', scheduledTime: Date.parse(iso) });

test('no database bound: both cron jobs return quietly', async () => {
  assert.equal(await worker.scheduled(at('2026-12-28T05:00:00Z'), { ...env, DB: undefined }), undefined);
  assert.equal(await worker.scheduled({ cron: '17 3 * * *' }, { ...env, DB: undefined }), undefined);
});

test('the send job failing does not stop the night refill in the same tick', async () => {
  w.sqlSeen.length = 0; w.errors.length = 0;
  w.failOn(/SET status = 'missed'/);   // the first thing outreachTick writes
  await worker.scheduled(at('2026-12-28T00:30:00Z'), env);   // 01:30 Stockholm: inside the refill window
  w.failOn(null);
  assert.ok(w.errors.some(e => /^outreach tick/.test(e)), 'the send job error is logged: ' + JSON.stringify(w.errors));
  assert.ok(w.sqlSeen.some(s => /k = 'refill_state'/.test(s)), 'the refill still ran its step');
});

test('the refill failing does not hide a send-job result, and is logged', async () => {
  w.errors.length = 0;
  w.failOn(/k = 'refill_state'|REFILL|source = 'scb' AND chain = 0/);
  w.addLead('5591030001', 'Salong Natt AB', 'info@salong-natt.se');
  await worker.scheduled(at('2026-12-28T05:00:00Z'), env);   // 06:00 Stockholm: the day is planned (outside the refill window)
  await worker.scheduled(at('2026-12-28T00:10:00Z'), env);   // a refill tick inside the window fails
  w.failOn(null);
  assert.ok(db.prepare("SELECT 1 FROM outreach_queue WHERE day = '2026-12-28'").get(), 'the plan was made');
  assert.ok(w.errors.some(e => /^lead refill/.test(e)), 'the refill error is logged: ' + JSON.stringify(w.errors));
});

// EW-NIGHTLY-RETIRE (2026-12-24): the old 03:17 send engine and its OUTREACH_ENGINE switch are gone. Before, the switch
// turned the 5-minute queue off and the night job sent. A switch left set in the dashboard must now change nothing: the
// queue plans as without it (and still keeps the pause and the send calendar), the night job sends nothing and its
// clean-up still runs.
test('a leftover OUTREACH_ENGINE=nightly: the 5-minute job plans as usual and keeps the pause and the calendar; the night job only cleans up', async () => {
  const leftover = { ...env, OUTREACH_ENGINE: 'nightly' }, live = { ...leftover, OUTREACH_MODE: 'live' };
  w.addLead('5591030003', 'Salong Kvarglömd AB', 'info@salong-kvarglomd.se');
  // Paused: no plan. Then the same day unpaused: planned, the same companies as without the switch.
  db.prepare("INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, '{\"paused\":true}')").run();
  await worker.scheduled(at('2027-01-04T05:00:00Z'), leftover);
  assert.ok(!db.prepare("SELECT 1 FROM outreach_queue WHERE day = '2027-01-04'").get(), 'paused: no plan');
  db.prepare('DELETE FROM outreach_settings').run();
  // The send calendar: a Sunday and the Christmas pause get no mail (sendcal.js), with the switch as without it. Nothing
  // is queued for the new company yet, so only the calendar holds it here.
  for (const d of ['2027-01-03', '2026-12-25']) {
    await worker.scheduled(at(d + 'T05:00:00Z'), live);
    await worker.scheduled(at(d + 'T10:00:00Z'), live);
    assert.equal(db.prepare('SELECT v FROM meta WHERE k = ?').get('outreach_plan_' + d)?.v, '0', 'the calendar gives ' + d + ' no mail');
    assert.ok(!db.prepare('SELECT 1 FROM outreach_queue WHERE day = ?').get(d), 'nothing planned on ' + d);
  }
  await worker.scheduled(at('2027-01-04T05:00:00Z'), leftover);
  const withSwitch = db.prepare("SELECT lead_id FROM outreach_queue WHERE day = '2027-01-04' ORDER BY lead_id").all().map(r => r.lead_id);
  assert.ok(withSwitch.length > 0, 'the 5-minute job planned the day (it used to plan nothing with the switch)');
  db.prepare("DELETE FROM outreach_queue WHERE day = '2027-01-04'").run(); db.prepare("DELETE FROM meta WHERE k = 'outreach_plan_2027-01-04'").run();
  await worker.scheduled(at('2027-01-04T05:00:00Z'), env);
  assert.deepEqual(db.prepare("SELECT lead_id FROM outreach_queue WHERE day = '2027-01-04' ORDER BY lead_id").all().map(r => r.lead_id), withSwitch, 'the same plan as without the switch');
  // The night job, trial and live: no old engine runs, nothing is sent and no mail_log row is written.
  const logged = db.prepare('SELECT coalesce(max(id), 0) n FROM mail_log').get().n;
  w.errors.length = 0;
  for (const e of [leftover, live]) await worker.scheduled({ cron: '17 3 * * *', scheduledTime: Date.parse('2027-01-05T02:17:00Z') }, e);
  assert.ok(!w.errors.some(e => /^outreach (trial|live)/.test(e)), 'no old engine ran: ' + JSON.stringify(w.errors));
  assert.equal(net.mails.length, 0, 'nothing sent');
  assert.equal(db.prepare('SELECT count(*) n FROM mail_log WHERE id > ?').get(logged).n, 0, 'no mail_log row from the night job');
  // and the night clean-up itself still ran: the login_fail rows older than a day are gone
  db.prepare('INSERT INTO login_fail (ip, ts) VALUES (?, ?)').run('old', Date.now() - 3 * 86400000);
  await worker.scheduled({ cron: '17 3 * * *' }, live);
  assert.equal(db.prepare("SELECT count(*) n FROM login_fail WHERE ip = 'old'").get().n, 0);
  db.prepare("DELETE FROM outreach_queue").run();
});

// EW-FAILCLOSED (2026-12-23): it used the defaults before, so a saved emergency stop in a broken row was lost. Now it holds.
test('a broken settings row holds the send job (fail closed) and does not crash it', async () => {
  db.prepare("INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, '{not json')").run();
  w.addLead('5591030002', 'Salong Trasig Inställning AB', 'info@salong-trasig.se');
  w.errors.length = 0;
  await worker.scheduled(at('2027-01-05T05:00:00Z'), env);
  assert.ok(!db.prepare("SELECT 1 FROM outreach_queue WHERE day = '2027-01-05'").get(), 'nothing planned with an unreadable settings row');
  assert.ok(!w.errors.some(e => /^outreach tick/.test(e)), 'no crash: ' + JSON.stringify(w.errors));
  db.prepare('DELETE FROM outreach_settings').run();
});
