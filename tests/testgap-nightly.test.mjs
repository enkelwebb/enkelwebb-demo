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

test('OUTREACH_ENGINE=nightly: the 5-minute job plans nothing; the night job runs the old engine and survives its errors', async () => {
  const nightly = { ...env, OUTREACH_ENGINE: 'nightly' };
  await worker.scheduled(at('2027-01-04T05:00:00Z'), nightly);
  assert.ok(!db.prepare("SELECT 1 FROM outreach_queue WHERE day = '2027-01-04'").get(), 'no plan from the 5-minute job');
  w.errors.length = 0;
  w.failOn(/FROM blocklist ORDER BY added_at/);   // the old engines read the block list first (before any mail)
  try {
    await worker.scheduled({ cron: '17 3 * * *' }, nightly);
    await worker.scheduled({ cron: '17 3 * * *' }, { ...nightly, OUTREACH_MODE: 'live' });
  } finally { w.failOn(null); }
  assert.ok(w.errors.some(e => /^outreach trial/.test(e)), 'trial engine error caught: ' + JSON.stringify(w.errors));
  assert.ok(w.errors.some(e => /^outreach live/.test(e)), 'live engine error caught: ' + JSON.stringify(w.errors));
  assert.equal(net.mails.length, 0, 'nothing sent');
  // and the night clean-up itself still ran: the login_fail rows older than a day are gone
  db.prepare('INSERT INTO login_fail (ip, ts) VALUES (?, ?)').run('old', Date.now() - 3 * 86400000);
  await worker.scheduled({ cron: '17 3 * * *' }, nightly);
  assert.equal(db.prepare("SELECT count(*) n FROM login_fail WHERE ip = 'old'").get().n, 0);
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
