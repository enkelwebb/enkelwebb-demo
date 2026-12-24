// EW-NIGHTLY-RETIRE cold review (2026-12-24): with the old 03:17 engine gone the 5-minute queue is the only send path, so
// two of its ticks running at the same time is the one way left to send one mail twice. Each test failed on 019a5fb.
// Run: node --test tests/nightly-retire-review.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './testgap-world.mjs';

const to = (net, addr) => net.mails.filter(m => m.to[0] === addr).length;

// A tick can outlive its 5 minutes: up to 5 rows, each with 3 SCB fetches of up to 20 s, 3 DNS fetches of up to 5 s and a
// mail call with no timeout. Cloudflare starts the next */5 tick anyway, and it reads the same 'planned' rows. Both ticks
// then checked and mailed the same company: nothing claimed the row before the mail.
// Here SCB is slow for the first tick only: it is held inside its first company's check while the second tick runs whole.
async function overlapWorld(mode) {
  const w = await makeWorld(mode === 'trial' ? { OUTREACH_MODE: 'trial' } : {});
  const a = w.addLead('5591120001', 'Salong Samtidig Ett AB', 'info@salong-samtidig1.se', 'salon', 99);
  const b = w.addLead('5591120002', 'Salong Samtidig Två AB', 'info@salong-samtidig2.se', 'salon', 98);
  w.db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('outreach_plan_2027-01-07', '25')").run();   // the day is planned
  for (const [id, at] of [[a, '2027-01-07T07:10:00.000Z'], [b, '2027-01-07T07:11:00.000Z']])
    w.db.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status) VALUES (?, 0, '2027-01-07', ?, 'planned')").run(id, at);
  const base = globalThis.fetch;
  let release, holding = true, held = 0;
  const gate = new Promise(r => { release = r; });
  globalThis.fetch = async (url, init) => {
    if (holding && String(url).includes('scb.test') && held++ === 0) await gate;   // the first tick's first SCB call hangs
    return base(url, init);
  };
  return { w, base, release: () => { holding = false; release(); } };
}

test('two overlapping ticks mail each company once (live)', async () => {
  const { w, base, release } = await overlapWorld('live');
  try {
    const slow = w.tick('2027-01-07T07:15:00Z');           // stuck in its first company's SCB check
    await new Promise(r => setTimeout(r, 20));
    await w.tick('2027-01-07T07:20:00Z');                  // the next tick starts and finishes meanwhile
    release();
    await slow;
  } finally { globalThis.fetch = base; }
  assert.equal(to(w.net, 'info@salong-samtidig1.se'), 1, 'one mail to the first company');
  assert.equal(to(w.net, 'info@salong-samtidig2.se'), 1, 'one mail to the second company');
  assert.equal(w.db.prepare("SELECT count(*) n FROM mail_log WHERE mode = 'sent'").get().n, 2, 'two sent rows in the mail log');
  assert.deepEqual(w.q('2027-01-07').map(r => r.status), ['sent', 'sent'], 'both rows stay sent (the slower tick overwrites neither)');
});

test('two overlapping ticks log each trial mail once (trial)', async () => {
  const { w, base, release } = await overlapWorld('trial');
  try {
    const slow = w.tick('2027-01-07T07:15:00Z');
    await new Promise(r => setTimeout(r, 20));
    await w.tick('2027-01-07T07:20:00Z');
    release();
    await slow;
  } finally { globalThis.fetch = base; }
  assert.equal(w.db.prepare("SELECT count(*) n FROM mail_log WHERE mode = 'trial'").get().n, 2, 'one trial row per company (the admin\'s Trial card counts them)');
  assert.deepEqual(w.q('2027-01-07').map(r => r.status), ['trial', 'trial']);
});
