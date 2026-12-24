// EW-SEND-REVIEW-2 (2026-12-24): cold review of every path of the release that can send or schedule a mail.
// Each test is a finding: it failed on atlas/sender-oliver 20a2422 and passes with the fix.
// Run: node --test tests/send-review-2.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, SITE, TOKEN } from './testgap-world.mjs';

const to = (net, addr) => net.mails.filter(m => m.to[0] === addr).length;

// F1 (MEDIUM): two companies with the same mailbox (an owner's AB and HB both registered with info@...) were both planned
// the same day, and when both rows were due in one 5-minute tick both were mailed: the "already mailed" set was read once
// per tick and never got the mail just sent. One mailbox gets one first mail.
test('F1 one mailbox gets one first mail, also when two companies share it and are due in the same tick', async () => {
  const w = await makeWorld();
  const a = w.addLead('5591080001', 'Salong Delad Ett AB', 'info@salong-delad.se', 'salon', 99);
  const b = w.addLead('9691080002', 'Salong Delad Två HB', 'info@salong-delad.se', 'salon', 98);
  await w.tick('2027-01-07T05:00:00Z');                       // 06:00 Stockholm: the day is planned
  const planned = w.q('2027-01-07').filter(r => r.status === 'planned').map(r => r.lead_id);
  assert.ok(planned.includes(a), 'control: the first company is planned');
  assert.ok(!planned.includes(b), 'the second company with the same mailbox is not planned the same day: ' + JSON.stringify(planned));
  await w.tick('2027-01-07T08:30:00Z');                       // 09:30: every planned row is due in this one tick
  assert.equal(to(w.net, 'info@salong-delad.se'), 1, 'one mail to the shared mailbox');
});

test('F1b the send step itself holds the second company when both rows are already in the queue', async () => {
  const w = await makeWorld();
  const a = w.addLead('5591080003', 'Salong Kö Ett AB', 'info@salong-ko.se', 'salon', 99);
  const b = w.addLead('9691080004', 'Salong Kö Två HB', 'info@salong-ko.se', 'salon', 98);
  w.db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('outreach_plan_2027-01-07', '25')").run();   // planned earlier (old code)
  for (const [id, at] of [[a, '2027-01-07T07:10:00.000Z'], [b, '2027-01-07T07:12:00.000Z']])
    w.db.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status) VALUES (?, 0, '2027-01-07', ?, 'planned')").run(id, at);
  await w.tick('2027-01-07T07:15:00Z');
  assert.equal(to(w.net, 'info@salong-ko.se'), 1, 'one mail to the shared mailbox');
  const row = w.db.prepare('SELECT status, reason FROM outreach_queue WHERE lead_id = ?').get(b);
  assert.deepEqual([row.status, row.reason], ['skipped', 'företaget har redan fått mejl']);
});

// F2 (MEDIUM): the hand-send picks (the mailbox day's real path) capped the open drafts per request, not the day: once
// the drafts were marked sent, the next call the same day handed out n new companies, so a restart or a refill run could
// draft (and send) past the day's cap. n is now the day's total: sent today + open drafts + new picks <= n (at most 10).
test('F2 hand-send picks count what was already sent today: n is the day\'s total', async () => {
  const w = await makeWorld();
  for (let i = 1; i <= 7; i++) w.addLead('559109000' + i, `Salong Hand ${i} AB`, `info@salong-hand${i}.se`, 'salon', 99 - i);
  const picks = n => w.worker.fetch(new Request(SITE + '/api/stats/handsend?n=' + n, { headers: { authorization: 'Bearer ' + TOKEN } }), w.env, {}).then(r => r.json());
  const mark = (id, what) => w.worker.fetch(new Request(SITE + `/api/stats/handsend/${id}/${what}`, { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN } }), w.env, {});
  const first = await picks(3);
  assert.equal(first.picks.length, 3, 'control: three picks');
  for (const p of first.picks.slice(0, 2)) assert.equal((await mark(p.id, 'sent')).status, 200);
  const again = await picks(3);
  assert.deepEqual(again.picks.map(p => p.id), [first.picks[2].id], 'two sent today + one open draft = the cap of 3: no new company');
  assert.ok(again.capped, 'the answer says the day is full: ' + JSON.stringify(again).slice(0, 200));
  assert.equal((await mark(first.picks[2].id, 'drop')).status, 200);
  const refill = await picks(3);
  assert.equal(refill.picks.length, 1, 'a dropped draft frees its place: one pick (a dropped company may be picked again)');
  // The next day the count starts again.
  w.db.prepare("UPDATE mail_log SET day = '2000-01-01' WHERE mode = 'sent'").run();
  const next = await picks(3);
  assert.equal(next.picks.length, 3, 'a new day: the open draft plus two new picks');
});

// F3 (HIGH, found behind OUTREACH_ENGINE=nightly + OUTREACH_MODE=live + a mail account): the old nightly engine picked
// first mails with the SQL rule and the block list only. It never ran the send gate (AB/HB/KB only, general company
// address, "already mailed" under another lead, wrong trade, mail server) nor the fresh SCB check, so it would mail a sole
// trader, a person's address and a company with SCB's reklamspärr. Fixed in 5c6716d; EW-NIGHTLY-RETIRE (2026-12-24) then
// removed that engine, so these two tests now hold the 5-minute queue (the only send path) to the same findings, with the
// engine switch left set: it must change nothing.
test('F3 the send queue runs the send gate and the fresh SCB check before every mail (a leftover engine switch changes nothing)', async () => {
  const w = await makeWorld({ OUTREACH_ENGINE: 'nightly' });
  const good = w.addLead('5591100001', 'Salong Natt Bra AB', 'info@salong-nattbra.se', 'salon', 99);
  w.addLead('8501011234', 'Firma Natt Ensam', 'info@firma-nattensam.se', 'salon', 98);          // sole trader
  w.addLead('5591100002', 'Salong Natt Person AB', 'anna.berg@salong-nattperson.se', 'salon', 97); // a person's address
  const spärr = w.addLead('5591100003', 'Salong Natt Spärr AB', 'info@salong-nattsparr.se', 'salon', 96);
  w.addLead('9691100004', 'Salong Natt Bra HB', 'info@salong-nattbra.se', 'salon', 95);           // same mailbox as good
  const base = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url && url.url || url));
    if (u.host === 'scb.test' && u.pathname.includes('5591100003')) {
      return Response.json(u.pathname.includes('/juridiskaenheter/') ? { reklamSparrTyp: 2, epostSparrTyp: 1 } : []);
    }
    return base(url, init);
  };
  try {
    await w.worker.scheduled({ cron: '17 3 * * *', scheduledTime: Date.parse('2027-01-07T02:17:00Z') }, w.env);
    assert.equal(w.net.mails.length, 0, 'the night job sends nothing');
    await w.day('2027-01-07');
  } finally { globalThis.fetch = base; }
  assert.deepEqual(w.net.mails.map(m => m.to[0]), ['info@salong-nattbra.se'], 'only the company that passes every check');
  assert.equal(w.db.prepare("SELECT emailed FROM leads WHERE id = ?").get(good).emailed != null, true, 'control: it is marked mailed');
  assert.equal(Number(w.db.prepare('SELECT do_not_call FROM leads WHERE id = ?').get(spärr).do_not_call), 1, 'the reklamspärr company is never taken again');
  const r = w.db.prepare('SELECT status, reason FROM outreach_queue WHERE lead_id = ?').get(spärr);
  assert.equal(r.status, 'skipped', 'the reklamspärr row is skipped at its slot: ' + JSON.stringify(r));
});

test('F3b the send queue sends no reminder while the settings say one mail per company (followUps 0); with followUps 1 it does', async () => {
  const w = await makeWorld({ OUTREACH_ENGINE: 'nightly', OUTREACH_FOLLOW_UPS: 'on' });   // the old engine's switches, left set
  const id = w.addLead('5591100005', 'Salong Natt Påminn AB', 'info@salong-nattpaminn.se', 'salon', 99);
  w.db.prepare("UPDATE leads SET emailed = '2026-12-28' WHERE id = ?").run(id);
  w.db.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status) VALUES (?, 0, '2026-12-28', '2026-12-28T08:00:00.000Z', 'sent')").run(id);
  w.db.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, day, msg_id) VALUES (?, 'first', 'sent', 'info@salong-nattpaminn.se', '2026-12-28', '<x@enkelwebben.se>')").run(id);
  w.db.prepare("INSERT INTO demos (slug, lead_id, name, city) VALUES ('salong-natt-paminn-ab', ?, 'Salong Natt Påminn AB', 'Gävle')").run(id);
  await w.worker.scheduled({ cron: '17 3 * * *', scheduledTime: Date.parse('2027-01-11T02:17:00Z') }, w.env);
  await w.day('2027-01-11');
  assert.equal(to(w.net, 'info@salong-nattpaminn.se'), 0, 'no reminder: Oliver 2026-12-18 "mail them once" (settings followUps 0)');
  assert.equal(w.q('2027-01-11').filter(r => r.step > 0).length, 0, 'none planned');
  // Control (so the test above can fail): with followUps 1 the same company gets its one reminder, in the same thread.
  w.db.prepare("INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, '{\"followUps\":1}')").run();
  w.db.prepare("DELETE FROM meta WHERE k = 'outreach_plan_2027-01-11'").run();
  w.db.prepare("DELETE FROM outreach_queue WHERE day = '2027-01-11'").run();
  await w.day('2027-01-11');
  const fu = w.net.mails.filter(m => m.to[0] === 'info@salong-nattpaminn.se');
  assert.equal(fu.length, 1, 'control: one reminder with followUps 1');
  assert.match(fu[0].subject, /^Sv: /, 'the reminder text');
});

// EW-NIGHTLY-RETIRE risk 2 (2026-12-24): the old nightly engine sent its one reminder only 7-21 days after the first mail.
// The queue had no upper end, so a company mailed weeks ago (a long pause, missed days, followUps switched on later) could
// get "jag skickade ... förra veckan" and "Sidan ligger kvar i ungefär tre veckor till". Now 21 days after the mail before it
// is the last day (sequence.js followUpLate), when planning and again at the slot.
const remindWorld = async () => {
  const w = await makeWorld();
  w.db.prepare("INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, '{\"followUps\":1}')").run();
  const id = w.addLead('5591100006', 'Salong Sen Påminn AB', 'info@salong-senpaminn.se', 'salon', 99);
  w.db.prepare("UPDATE leads SET emailed = '2026-12-28' WHERE id = ?").run(id);
  w.db.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status) VALUES (?, 0, '2026-12-28', '2026-12-28T08:00:00.000Z', 'sent')").run(id);
  w.db.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, day, msg_id) VALUES (?, 'first', 'sent', 'info@salong-senpaminn.se', '2026-12-28', '<y@enkelwebben.se>')").run(id);
  w.db.prepare("INSERT INTO demos (slug, lead_id, name, city) VALUES ('salong-sen-paminn-ab', ?, 'Salong Sen Påminn AB', 'Gävle')").run(id);
  return { w, id };
};
test('a reminder goes at the latest 21 days after the first mail: day 21 yes, day 22 no (planned or already in the queue)', async () => {
  // Day 21 (Mon 18 Jan): the reminder is planned and sent.
  let { w, id } = await remindWorld();
  await w.day('2027-01-18');
  assert.equal(to(w.net, 'info@salong-senpaminn.se'), 1, 'control: day 21 is still in time');
  // Day 22 (Tue 19 Jan): not planned, and no skip line either (an old company is not logged every day).
  ({ w, id } = await remindWorld());
  await w.day('2027-01-19');
  assert.equal(to(w.net, 'info@salong-senpaminn.se'), 0, 'no reminder 22 days after the first mail');
  assert.equal(w.q('2027-01-19').filter(r => r.step > 0).length, 0, 'none planned');
  assert.equal(w.db.prepare("SELECT count(*) n FROM outreach_events WHERE lead_id = ? AND kind = 'skip'").get(id).n, 0, 'no daily skip line');
  // A reminder row planned for day 22 before this rule (older code) is held at its slot, with the reason.
  ({ w, id } = await remindWorld());
  w.db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('outreach_plan_2027-01-19', '25')").run();
  w.db.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status) VALUES (?, 1, '2027-01-19', '2027-01-19T07:10:00.000Z', 'planned')").run(id);
  await w.tick('2027-01-19T07:15:00Z');
  assert.equal(to(w.net, 'info@salong-senpaminn.se'), 0, 'not sent at the slot');
  const row = w.db.prepare("SELECT status, reason FROM outreach_queue WHERE lead_id = ? AND step = 1").get(id);
  assert.deepEqual([row.status, row.reason], ['skipped', 'för sent för påminnelsen (senast 2027-01-18)']);
});
