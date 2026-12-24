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
import * as L from '../src/leads.js';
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
  // '' and ' ' stop too (EW-FAILCLOSED-c): every SQL gate reads them as set (TEXT is never 0).
  for (const [k, v] of [['ordered', 'ja'], ['interested', 'true'], ['email_ok', 'x'], ['answered', 'yes'], ['do_not_call', 'true'], ['do_not_call', true], ['do_not_call', ''], ['ordered', ' ']]) {
    assert.ok(Q.stopReason(lead({ [k]: v })), `${k} = ${JSON.stringify(v)}`);
  }
  for (const v of [0, '0', null, undefined, false]) assert.equal(Q.stopReason(lead({ do_not_call: v, ordered: v })), null, 'not set: ' + JSON.stringify(v));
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

test('blocked: no block list holds every company (was: an empty list, everyone passed)', () => {
  assert.equal(O.blocked(lead(), []), null, 'control');
  for (const list of [undefined, null, 'kedja.se', {}]) assert.ok(O.blocked(lead(), list), 'list ' + JSON.stringify(list));
  // The pick step of the old nightly engine (pickFirstMails) is gone (EW-NIGHTLY-RETIRE, 2026-12-24); the queue's pick
  // asks decide, whose missing block list holds the company (the 'decide: no block list' test above).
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

// EW-NIGHTLY-RETIRE (2026-12-24): the old 03:17 engine (and its OUTREACH_ENGINE switch) is gone. This test guarded that
// it honoured the Nödstopp and the pause; now it guards that a leftover OUTREACH_ENGINE=nightly in the dashboard does no
// harm: the night job never sends, and the 5-minute queue (the only send path) still honours every hold.
test('a leftover OUTREACH_ENGINE=nightly: the night job never sends, and the queue honours the emergency stop and the pause', async () => {
  const leftover = { ...env, OUTREACH_ENGINE: 'nightly', OUTREACH_MODE: 'live' }, d = '2027-01-12';
  w.addLead('5591040002', 'Salong Natt Stopp AB', 'info@salong-nattstopp.se');
  const clearDay = () => { db.prepare('DELETE FROM outreach_queue WHERE day = ?').run(d); db.prepare('DELETE FROM meta WHERE k = ?').run('outreach_plan_' + d); };
  const lastLog = () => db.prepare('SELECT coalesce(max(id), 0) n FROM mail_log').get().n;
  for (const json of ['{"emergencyStop":true}', '{"paused":true}', '{not json']) {
    db.prepare('INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, ?)').run(json);
    clearDay();
    const n0 = net.mails.length, l0 = lastLog();
    await worker.scheduled({ cron: '17 3 * * *' }, leftover);
    await w.day(d, leftover);
    assert.equal(net.mails.length, n0, 'nothing sent with ' + json);
    assert.equal(lastLog(), l0, 'no mail_log row with ' + json);
    assert.ok(!db.prepare("SELECT 1 FROM outreach_queue WHERE day = ?").get(d), 'nothing planned with ' + json);
  }
  db.prepare('DELETE FROM outreach_settings').run();
  clearDay();
  const n0 = net.mails.length, l0 = lastLog();
  await worker.scheduled({ cron: '17 3 * * *' }, leftover);
  assert.equal(net.mails.length, n0, 'the night job sends nothing, also with nothing held');
  assert.equal(lastLog(), l0, 'and writes no mail_log row');
  await w.day(d, leftover);
  assert.ok(net.mails.length > n0, 'control: the queue does send on a free send day (so the holds above are what stopped it)');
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

// ── EW-FAILCLOSED-b (2026-12-24): the cold review of 68027c7 (tests/review-failclosed.test.mjs, merged in here) and the
// same pattern elsewhere. Each test was red on 68027c7.
const plannedOn = async d => {
  db.prepare('DELETE FROM outreach_queue').run(); db.prepare("DELETE FROM meta WHERE k LIKE 'outreach_plan_%'").run();
  await worker.scheduled(at(d + 'T05:00:00Z'), env);
  return !!db.prepare('SELECT 1 FROM outreach_queue WHERE day = ?').get(d);
};
const putSettings = json => db.prepare('INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, ?)').run(json);

test('a settings save on an unreadable settings row keeps the hold until Starta igen (was: the row read as {} and was saved, so a price change lifted the hold and lost the nödstopp)', async () => {
  w.addLead('5591050001', 'Salong Review AB', 'info@salong-review.se');
  for (const json of ['{"emergencyStop":true', 'null', '[]', '"x"', '5']) {
    putSettings(json);
    assert.ok(!(await plannedOn('2027-01-05')), 'control: held with ' + json);
    // admin changes the price only (the page says: check the settings and press Starta igen)
    const r = await w.admin('outreach/settings', { price: 3000 });
    assert.equal(r.status, 200, json);
    const s = (await r.json()).settings;
    assert.equal(s.paused, true, 'paused after a price save on ' + json); assert.equal(s.emergencyStop, true, 'nödstopp after a price save on ' + json);
    assert.equal(s.price, 3000, 'the change itself is kept');
    assert.ok(!(await plannedOn('2027-01-05')), 'mail was planned again after a price save on ' + json + ', without Starta igen');
  }
  // Pausa and Nödstopp on a damaged row keep the whole hold too (they start from the hold, not from {}).
  for (const btn of ['pause', 'stop']) {
    putSettings('{"emergencyStop":true');
    const r = await w.admin('outreach/' + btn, {});
    assert.equal(r.status, 200, btn);
    const s = (await r.json()).settings;
    assert.equal(s.paused, true, btn); assert.equal(s.emergencyStop, true, btn);
    assert.ok(!(await plannedOn('2027-01-05')), 'held after ' + btn + ' on a damaged row');
  }
  // Edit first, then Starta igen: the edit stays and sending is back.
  putSettings('{"emergencyStop":true');
  assert.equal((await w.admin('outreach/settings', { price: 4000 })).status, 200);
  const r = await w.admin('outreach/resume', {});
  assert.equal(r.status, 200);
  const s = (await r.json()).settings;
  assert.deepEqual([s.paused, s.emergencyStop, s.pauseReason, s.price], [false, false, null, 4000]);
  assert.ok(await plannedOn('2027-01-05'), 'planned again after Starta igen');
  db.prepare('DELETE FROM outreach_settings').run(); db.prepare('DELETE FROM outreach_queue').run(); db.prepare("DELETE FROM meta WHERE k LIKE 'outreach_plan_%'").run();
});

for (const v of [1, 2, -1, 'ja']) {
  test(`deleting a lead whose nej-tack flag is ${JSON.stringify(v)} keeps it on the suppress list (was: worker.js 'Number(do_not_call) === 1')`, async () => {
    const org = '55910500' + ({ 1: '11', 2: '12', '-1': '14', ja: '13' })[v];
    const id = w.addLead(org, 'Salong Radera ' + v + ' AB', `info@salong-radera${v}.se`);
    db.prepare('UPDATE leads SET do_not_call = ? WHERE id = ?').run(v, id);
    const r = await w.admin(`leads/${id}/delete`, { erasure: false });
    assert.equal(r.status, 200);
    const kept = db.prepare("SELECT count(*) n FROM suppress WHERE kind = 'org' AND key = ?").get(org).n;
    assert.equal(kept, 1, 'a nej tack with an odd flag value left no suppress row: the nightly SCB import can re-add and mail it');
  });
}
test('deleting a lead with no nej tack and erasure: false keeps nothing (control for the test above)', async () => {
  const id = w.addLead('5591050015', 'Salong Dubblett AB', 'info@salong-dubblett.se');
  assert.equal((await w.admin(`leads/${id}/delete`, { erasure: false })).status, 200);
  assert.equal(db.prepare("SELECT count(*) n FROM suppress WHERE kind = 'org' AND key = '5591050015'").get().n, 0);
});

test('the 6-month clean-up keeps a "nej tack" with any value but 0 as a block row (was: coalesce(do_not_call, 0) = 1, so 2 or "ja" was deleted whole and could be re-imported)', () => {
  const ins = db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, email, city, kind, web_status, score, org_nr, do_not_call, created_at, updated_at)
    VALUES ('scb', ?, ?, ?, ?, 'Gävle', 'salon', 'none', 50, ?, ?, '2020-01-01 00:00:00', '2020-01-01 00:00:00')`);
  const ids = {};
  for (const [v, org] of [[1, '5591050021'], [2, '5591050022'], [-1, '5591050023'], ['ja', '5591050024'], [0, '5591050025'], [null, '5591050026']]) {
    ids[JSON.stringify(v)] = Number(ins.run(org, 'Gammal ' + org, 'gammal ' + org, `info@gammal${org}.se`, org, v).lastInsertRowid);
  }
  for (const sql of L.RETENTION_SQL) db.exec(sql);
  const row = id => db.prepare('SELECT email FROM leads WHERE id = ?').get(id);
  for (const v of ['1', '2', '-1', '"ja"']) {
    assert.ok(row(ids[v]), 'kept as a block row: do_not_call = ' + v);
    assert.equal(row(ids[v]).email, null, 'contact details removed: do_not_call = ' + v);
  }
  for (const v of ['0', 'null']) assert.equal(row(ids[v]), undefined, 'not a nej tack, deleted whole: do_not_call = ' + v);
});

test('staticGate/decide: a chain flag with an odd value holds the company (was: Number("ja") is NaN, read as "not a chain")', () => {
  for (const chain of ['ja', 'true', 2, -1, true, '', ' ']) {   // '' too (EW-FAILCLOSED-c): the SQL gates read it as set
    const d = Q.decide(lead({ chain }), 0, ctx0());
    assert.equal(d.send, false, 'chain ' + JSON.stringify(chain)); assert.match(d.reason, /kedja/);
  }
  for (const chain of [0, '0', null, undefined, false]) assert.deepEqual(Q.decide(lead({ chain }), 0, ctx0()), { send: true }, 'not a chain: ' + JSON.stringify(chain));
});

test('the admin "nej tack" with any truthy value also writes the durable suppress row (was: only true or 1 did; "ja" set the flag but kept no key)', async () => {
  for (const [v, org] of [['ja', '5591050031'], [2, '5591050032'], ['1', '5591050033']]) {
    const id = w.addLead(org, 'Salong Nej ' + org + ' AB', `info@salong-nej${org}.se`);
    const r = await w.admin(`leads/${id}`, { do_not_call: v });
    assert.equal(r.status, 200, JSON.stringify(v));
    assert.equal(db.prepare('SELECT do_not_call FROM leads WHERE id = ?').get(id).do_not_call, 1, 'control: the flag is set');
    assert.equal(db.prepare("SELECT count(*) n FROM suppress WHERE kind = 'org' AND key = ?").get(org).n, 1, 'suppress row for do_not_call = ' + JSON.stringify(v));
  }
  const id = w.addLead('5591050034', 'Salong Ja Tack AB', 'info@salong-jatack.se');
  assert.equal((await w.admin(`leads/${id}`, { do_not_call: false })).status, 200);
  assert.equal(db.prepare("SELECT count(*) n FROM suppress WHERE key = '5591050034'").get().n, 0, 'control: do_not_call false keeps nothing');
});

test('the admin "kedja" with any truthy value also teaches the block list (was: only true or 1 did; "ja" set the flag but other branches stayed mailable)', async () => {
  const id = w.addLead('5591050041', 'Kedjan Klipp AB', 'info@kedjanklipp.se');
  const r = await w.admin(`leads/${id}`, { chain: 'ja' });
  assert.equal(r.status, 200);
  assert.equal(db.prepare('SELECT chain FROM leads WHERE id = ?').get(id).chain, 1, 'control: the flag is set');
  assert.ok(db.prepare("SELECT 1 FROM blocklist WHERE kind = 'name' AND pattern = ?").get('kedjan klipp ab'), 'the chain name is on the block list');
});

// An ordered flag that is NULL reads as "not a customer" everywhere else (coalesce(ordered, 0) = 0 in FIRST_MAIL_SQL), so
// it gets mailed; the writes that hold a company must reach that row too (was: "AND ordered = 0" skipped it).
const scbRestricts = org => {
  const f0 = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url && url.url || url);
    if (u.includes('scb.test') && u.includes(org)) return Response.json(u.includes('/juridiskaenheter/') ? { reklamSparrTyp: 2, epostSparrTyp: 2 } : [{ reklamSparrTyp: 2, epostSparrTyp: 2 }]);
    return f0(url, init);
  };
  return () => { globalThis.fetch = f0; };
};

test('a reklamspärr found at send time marks the company kontakta inte also when its ordered flag is NULL (was: "AND ordered = 0")', async () => {
  const org = '5591050051', id = w.addLead(org, 'Salong Spärr Nu AB', 'info@salong-sparrnu.se');
  db.prepare('UPDATE leads SET ordered = NULL WHERE id = ?').run(id);
  db.prepare('DELETE FROM outreach_queue').run();
  db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('outreach_plan_2027-01-05', 'test')").run();
  db.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status) VALUES (?, 0, '2027-01-05', '2027-01-05T05:00:00.000Z', 'planned')").run(id);
  const restore = scbRestricts(org);
  try { await worker.scheduled(at('2027-01-05T05:05:00Z'), env); } finally { restore(); }
  const q = db.prepare('SELECT status FROM outreach_queue WHERE lead_id = ?').get(id);
  assert.equal(q.status, 'skipped', 'control: the send was stopped by the SCB check');
  assert.equal(db.prepare('SELECT do_not_call FROM leads WHERE id = ?').get(id).do_not_call, 1, 'marked kontakta inte');
  db.prepare('DELETE FROM outreach_queue').run(); db.prepare("DELETE FROM meta WHERE k LIKE 'outreach_plan_%'").run();
});

test('a reklamspärr found by the hand-send pick marks the company kontakta inte also when its ordered flag is NULL (was: "AND ordered = 0")', async () => {
  const org = '5591050052', id = w.addLead(org, 'Salong Spärr Hand AB', 'info@salong-sparrhand.se', 'salon', 100);
  db.prepare('UPDATE leads SET ordered = NULL WHERE id = ?').run(id);
  const restore = scbRestricts(org);
  let h;
  // n=10: n is the day's total since EW-SEND-REVIEW-2, and the nightly test above already sent a mail today.
  try { h = await (await stats('/api/stats/handsend?n=10')).json(); } finally { restore(); }
  assert.ok(!h.picks.some(p => p.id === id), 'control: not picked');
  assert.ok(db.prepare("SELECT 1 FROM outreach_events WHERE lead_id = ? AND kind = 'restriction'").get(id), 'control: the SCB check ran on it');
  assert.equal(db.prepare('SELECT do_not_call FROM leads WHERE id = ?').get(id).do_not_call, 1, 'marked kontakta inte');
  db.prepare('DELETE FROM mail_log WHERE mode = ?').run('hand');
});

test('marking a chain in the admin also marks a same-name branch whose ordered flag is NULL (was: "AND ordered = 0")', async () => {
  const a = w.addLead('5591050061', 'Kedjan Två AB', 'info@kedjantva.se');
  const b = w.addLead('5591050062', 'Kedjan Två AB', 'info@kedjantva-gavle.se');
  db.prepare('UPDATE leads SET ordered = NULL WHERE id = ?').run(b);
  assert.equal((await w.admin(`leads/${a}`, { chain: true })).status, 200);
  assert.equal(db.prepare('SELECT chain FROM leads WHERE id = ?').get(b).chain, 1, 'the other branch is a chain too');
  assert.equal(Q.decide(db.prepare('SELECT * FROM leads WHERE id = ?').get(b), 0, ctx0()).send, false, 'and is held');
});
