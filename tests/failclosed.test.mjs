// EW-FAILCLOSED (2026-12-23): every check that decides whether a company may be mailed or get a demo fails closed.
// Only an explicit "clear" passes; a missing, null, unknown or malformed input holds the company (or the whole send).
// The class of bug: admin.html firstMail read a row whose gate field was simply missing as "nothing stops it", so a held
// company showed "Skriv mejl" (EW-GATE-CPU-b-review). Each test below was red before its fix.
// Run: node --test tests/failclosed.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Q from '../src/sequence.js';
import * as O from '../src/outreach.js';
import * as SC from '../src/sendcal.js';
import { makeWorld, SITE, TOKEN } from './testgap-world.mjs';

const lead = (o = {}) => ({ id: 1, source: 'scb', org_nr: '5591234567', name: 'Salong Ett AB', norm_name: 'salong ett', email: 'info@salongett.se',
  city: 'Gävle', kind: 'salon', web_status: 'none', ...o });
const msg0 = O.firstMailText(lead(), 'https://enkelwebben.se/demo/salong-ett-ab');
const ctx0 = (o = {}) => ({ blocklist: [], contacted: new Set(), events: [], history: [], today: '2027-01-05', settings: SC.DEFAULT_SETTINGS, msg: msg0, ...o });

test('decide: a full context still lets a clean company through (control)', () => {
  assert.deepEqual(Q.decide(lead(), 0, ctx0()), { send: true });
});

test('decide: no block list in the context holds the company (was: sent past the spärrlista)', () => {
  for (const blocklist of [undefined, null, 'x', {}]) {
    const d = Q.decide(lead(), 0, ctx0({ blocklist }));
    assert.equal(d.send, false, 'blocklist ' + JSON.stringify(blocklist));
    assert.match(d.reason, /spärrlista/);
  }
});

test('decide: no "already mailed" set on a first mail holds the company (was: one company could get two first mails)', () => {
  for (const contacted of [undefined, null, [], {}]) {
    const d = Q.decide(lead(), 0, ctx0({ contacted }));
    assert.equal(d.send, false, 'contacted ' + JSON.stringify(contacted));
    assert.match(d.reason, /redan mejlade/);
  }
});

test('decide: a follow-up with no "today" waits (was: due date compared with undefined, so it went at once)', () => {
  const settings = SC.settingsWith({ followUps: 1 }), history = [{ step: 0, day: '2026-12-21' }];
  const msg = O.followUpText(lead(), 'https://enkelwebben.se/demo/salong-ett-ab');
  assert.equal(Q.decide(lead(), 1, ctx0({ settings, history, msg, today: '2026-12-22' })).send, false, 'control: not due yet');
  for (const today of [undefined, null, '']) {
    const d = Q.decide(lead(), 1, ctx0({ settings, history, msg, today }));
    assert.equal(d.send, false, 'today ' + JSON.stringify(today));
  }
});

test('pausedUntil: an out-of-office with no "today" pauses (was: not paused)', () => {
  assert.equal(Q.pausedUntil([{ kind: 'ooo', detail: '2027-01-11' }], '2027-01-05'), '2027-01-11', 'control');
  for (const today of [undefined, null, '']) assert.ok(Q.pausedUntil([{ kind: 'ooo', detail: '2027-01-11' }], today), 'today ' + JSON.stringify(today));
});

test('nextStep: a sent mail with no day closes the sequence (was: dropped, so the company looked new and got step 0 again)', () => {
  for (const day of [undefined, null, '']) {
    assert.equal(Q.nextStep([{ step: 0, day }]), null, 'step 0 day ' + JSON.stringify(day));
    assert.equal(Q.nextStep([{ step: 0, day: '2026-12-21' }, { step: 1, day }], SC.settingsWith({ followUps: 2 })), null, 'step 1 day ' + JSON.stringify(day));
  }
  const d = Q.decide(lead(), 0, ctx0({ history: [{ step: 0, day: null }] }));
  assert.equal(d.send, false);
});

test('stopReason: a flag with an unreadable value stops (was: Number("ja") is NaN, read as "not set")', () => {
  for (const [k, v] of [['ordered', 'ja'], ['interested', 'true'], ['email_ok', 'x'], ['answered', 'yes'], ['do_not_call', 'true'], ['do_not_call', true]]) {
    assert.ok(Q.stopReason(lead({ [k]: v })), `${k} = ${JSON.stringify(v)}`);
  }
  for (const v of [0, '0', null, undefined, '', false]) assert.equal(Q.stopReason(lead({ do_not_call: v, ordered: v })), null, 'not set: ' + JSON.stringify(v));
});

test("leadGate and gateLeadRows: no block list or no 'already mailed' set gives a reason, never null (the admin's firstMail reads null as 'nothing stops it')", () => {
  const full = { blocklist: [], contacted: new Set() };
  assert.equal(Q.leadGate(lead(), full), null, 'control');
  for (const ctx of [undefined, {}, { blocklist: [] }, { contacted: new Set() }, { blocklist: null, contacted: new Set() }]) {
    assert.ok(Q.leadGate(lead(), ctx), 'leadGate ' + JSON.stringify(ctx && Object.keys(ctx)));
    const [r] = Q.gateLeadRows([lead()], ctx);
    assert.ok(r.gate, 'gateLeadRows ' + JSON.stringify(ctx && Object.keys(ctx)));
  }
  assert.equal(Q.leadGate(lead({ emailed: '2026-12-21' }), {}), null, 'already mailed rows keep null (firstMail needs !emailed anyway)');
});

test('blocked and pickFirstMails: no block list holds every company (was: an empty list, everyone passed)', () => {
  assert.equal(O.blocked(lead(), []), null, 'control');
  for (const list of [undefined, null, 'kedja.se', {}]) assert.ok(O.blocked(lead(), list), 'list ' + JSON.stringify(list));
  const { picks, skipped } = O.pickFirstMails([lead(), lead({ id: 2 })], undefined);
  assert.equal(picks.length, 0); assert.equal(skipped.length, 2);
});

test('scbFreshCheck: a workplace list with an empty entry is "unknown", not a crash', async () => {
  const fetchFn = async url => Response.json(String(url).includes('/juridiskaenheter/') ? { reklamSparrTyp: 1, epostSparrTyp: 1 } : [null, { reklamSparrTyp: 1, epostSparrTyp: 1 }]);
  const r = await Q.scbFreshCheck({ SCB_API_KEY: 'k' }, '5591234567', fetchFn);
  assert.equal(r.ok, null, JSON.stringify(r));
});

// ── Through the real Worker ──
const w = await makeWorld({ OUTREACH_MODE: 'trial' });
const { worker, db, env, net } = w;
const at = iso => ({ cron: '*/5 * * * *', scheduledTime: Date.parse(iso) });
const stats = path => worker.fetch(new Request(SITE + path, { headers: { authorization: 'Bearer ' + TOKEN } }), env, {});

test('an unreadable settings row holds all sending, also a stored emergency stop (was: defaults, so the nödstopp was lost)', async () => {
  w.addLead('5591040001', 'Salong Trasig AB', 'info@salong-trasig.se');
  for (const json of ['{"emergencyStop":true', 'null', '[]', '"x"']) {
    db.prepare('DELETE FROM outreach_queue').run(); db.prepare("DELETE FROM meta WHERE k LIKE 'outreach_plan_%'").run();
    db.prepare('INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, ?)').run(json);
    await worker.scheduled(at('2027-01-05T05:00:00Z'), env);
    assert.ok(!db.prepare("SELECT 1 FROM outreach_queue WHERE day = '2027-01-05'").get(), 'nothing planned with settings ' + json);
    const s = await (await stats('/api/stats/outreach?days=7')).json();
    assert.equal(s.settings.paused, true, json); assert.equal(s.settings.emergencyStop, true, json); assert.match(s.settings.pauseReason, /inställningar/, json);
    const h = await (await stats('/api/stats/handsend?n=1')).json();
    assert.deepEqual(h.picks, [], 'no hand picks with settings ' + json); assert.ok(h.stopped, json);
  }
  // Resume in the admin writes a fresh row: sending works again.
  const r = await w.admin('outreach/resume', {});
  assert.equal(r.status, 200);
  db.prepare('DELETE FROM outreach_queue').run(); db.prepare("DELETE FROM meta WHERE k LIKE 'outreach_plan_%'").run();
  await worker.scheduled(at('2027-01-05T05:00:00Z'), env);
  assert.ok(db.prepare("SELECT 1 FROM outreach_queue WHERE day = '2027-01-05'").get(), 'planned again after resume');
  db.prepare('DELETE FROM outreach_settings').run(); db.prepare('DELETE FROM outreach_queue').run();
});

test('the old nightly engine (OUTREACH_ENGINE=nightly, live) honours the emergency stop and the pause (was: it never read them)', async () => {
  const nightly = { ...env, OUTREACH_ENGINE: 'nightly', OUTREACH_MODE: 'live' };
  w.addLead('5591040002', 'Salong Natt Stopp AB', 'info@salong-nattstopp.se');
  for (const json of ['{"emergencyStop":true}', '{"paused":true}', '{not json']) {
    db.prepare('INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, ?)').run(json);
    const n0 = net.mails.length;
    await worker.scheduled({ cron: '17 3 * * *' }, nightly);
    assert.equal(net.mails.length, n0, 'nothing sent with ' + json);
  }
  db.prepare('DELETE FROM outreach_settings').run();
  const n0 = net.mails.length;
  await worker.scheduled({ cron: '17 3 * * *' }, nightly);
  assert.ok(net.mails.length > n0, 'control: without a stop the old engine does send (so the test above can fail)');
});

test('a "nej tack" flag with any value but 0 takes the demo page down (was: only exactly 1 did)', async () => {
  const id = w.addLead('5591040003', 'Salong Flagga AB', 'info@salong-flagga.se');
  db.prepare("INSERT INTO demos (slug, lead_id, name, city) VALUES ('salong-flagga-ab', ?, 'Salong Flagga AB', 'Gävle')").run(id);
  const page = () => worker.fetch(new Request(SITE + '/demo/salong-flagga-ab'), env, {});
  assert.equal((await page()).status, 200, 'control: shown while the flag is 0');
  for (const v of [2, -1, 'ja']) {
    db.prepare('UPDATE leads SET do_not_call = ? WHERE id = ?').run(v, id);
    const r = await page();
    assert.notEqual(r.status, 200, 'do_not_call = ' + JSON.stringify(v));
    assert.ok(!(await r.text()).includes('Salong Flagga'), 'no company name on the page');
  }
});

test('show the demo again: a "nej tack" flag with an odd value refuses (was: Number("ja") let it through)', async () => {
  const id = w.addLead('5591040004', 'Salong Igen AB', 'info@salong-igen.se');
  db.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, demo_slug, day) VALUES (?, 'first', 'sent', 'info@salong-igen.se', 'salong-igen-ab', '2026-12-21')").run(id);
  const again = async () => { const x = await worker.fetch(new Request(SITE + '/api/stats/handsend/demo', { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN }, body: JSON.stringify({ who: String(id), dry: true }) }), env, {}); return { status: x.status, ...(await x.json()) }; };
  assert.equal((await again()).status, 200, 'control');
  db.prepare("UPDATE leads SET do_not_call = 'ja' WHERE id = ?").run(id);
  const r = await again();
  assert.equal(r.status, 409, JSON.stringify(r)); assert.match(r.error, /spärrad/);
});
