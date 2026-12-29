// EW-TESTGAP (2026-12-23): the send job checks every planned mail again at its slot, not only when the day is planned.
// The day is planned at the first 5-minute tick (06:00); a "nej tack", a Spärrlista paste, a deletion, a call answered or
// SCB not answering between 06:00 and the slot must stop that mail. Before this file no test reached those branches of
// sendQueued (worker.js): planning-time skips were tested, send-time skips were not. Run: node --test tests/testgap-sendtime.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './testgap-world.mjs';
import { listRows } from './lead-list.mjs';   // the admin's own decoder of GET leads (EW-LEADLIST-SLIM)

const w = await makeWorld();
const { db, admin, day, tick, q, addLead, net } = w;
const org = i => '55910100' + String(i).padStart(2, '0');
const L = {};
for (const [k, i] of [['control', 1], ['nej', 2], ['paste', 3], ['radera', 4], ['scb', 5], ['answered', 6], ['hassite', 7]]) L[k] = addLead(org(i), `Salong ${k} AB`, `info@salong-${k}.se`, 'salon', 100 - i);
const to = id => db.prepare('SELECT email FROM leads WHERE id = ?').get(id)?.email;
const row = (date, id) => q(date).find(r => r.lead_id === id);

test('a planned mail is stopped at its slot by what happened after planning', async () => {
  await tick('2026-12-28T05:00:00Z');   // Mon 28 Dec 06:00 Stockholm: the day is planned
  for (const id of Object.values(L)) assert.equal(row('2026-12-28', id)?.status, 'planned', 'all seven planned: ' + id);

  // Between planning and the first slot (07:00 Stockholm):
  assert.equal((await admin(`leads/${L.nej}`, { do_not_call: true })).status, 200);                                     // Kontakta inte
  assert.equal((await admin('suppress/add', { rows: [{ orgnr: '', email: '', domain: 'salong-paste.se', reason: 'nej tack', note: '' }] })).status, 200);   // Spärrlista paste
  assert.equal((await admin(`leads/${L.radera}/delete`, { erasure: true })).status, 200);                              // Radera
  net.scbDown.add(org(5));                                                                                               // SCB does not answer
  assert.equal((await admin(`leads/${L.answered}/call`, { result: 'answered' })).status, 200);                           // Oliver called, they answered
  assert.equal((await admin(`leads/${L.hassite}`, { outcome: 'has_site' })).status, 200);                                // they already have a site

  await day('2026-12-28', w.env, '05:05', '14:00');
  const sentTo = net.mails.map(m => m.to[0]);
  assert.deepEqual(sentTo, [to(L.control)], 'only the untouched company got a mail');

  assert.deepEqual([row('2026-12-28', L.nej).status, row('2026-12-28', L.nej).reason], ['skipped', 'spärrad']);
  assert.equal(row('2026-12-28', L.paste).status, 'skipped');
  assert.match(row('2026-12-28', L.paste).reason, /spärr|nej tack|domän/i, 'the paste is the reason: ' + row('2026-12-28', L.paste).reason);
  assert.deepEqual([row('2026-12-28', L.radera).status, row('2026-12-28', L.radera).reason], ['skipped', 'företaget är borttaget']);
  assert.deepEqual([row('2026-12-28', L.scb).status, row('2026-12-28', L.scb).reason], ['skipped', 'SCB svarade inte (nät)'], 'SCB silent = no mail (fail closed)');
  assert.equal(db.prepare('SELECT do_not_call FROM leads WHERE id = ?').get(L.scb).do_not_call, 0, 'an SCB outage does not mark the company as refused');
  assert.deepEqual([row('2026-12-28', L.answered).status, row('2026-12-28', L.answered).reason], ['skipped', 'svarade']);
  assert.deepEqual([row('2026-12-28', L.hassite).status, row('2026-12-28', L.hassite).reason], ['skipped', 'avslutad: has_site']);

  // Every send-time skip is in the event log the admin reads (except the deleted company, whose rows are gone with it).
  const skipEv = db.prepare("SELECT lead_id FROM outreach_events WHERE kind = 'skip'").all().map(r => r.lead_id);
  for (const k of ['nej', 'paste', 'scb', 'answered', 'hassite']) assert.ok(skipEv.includes(L[k]), 'skip logged for ' + k);
  // The Kontakta inte click also went to the lasting list (org.nr and the company domain).
  const supp = db.prepare('SELECT kind, key FROM suppress ORDER BY kind, key').all().map(r => r.kind + ':' + r.key);
  assert.ok(supp.includes('org:' + org(2)) && supp.includes('domain:salong-nej.se'), JSON.stringify(supp));
  assert.ok(!db.prepare('SELECT 1 FROM demos WHERE lead_id IN (?, ?, ?, ?, ?)').get(L.nej, L.paste, L.scb, L.answered, L.hassite), 'no demo made for a stopped mail');
});

test('live mode without a mail account sends nothing and keeps the company for another day', async () => {
  net.scbDown.clear();
  const a = addLead(org(11), 'Salong Utan Konto AB', 'info@salong-utankonto.se', 'salon', 99);
  const noAccount = { ...w.env, MAIL_API_KEY: '' };
  const m0 = net.mails.length;
  await day('2026-12-29', noAccount);
  assert.equal(net.mails.length, m0, 'no mail without an account');
  assert.deepEqual([row('2026-12-29', a).status, row('2026-12-29', a).reason], ['skipped', 'inget mejlkonto']);
  assert.equal(db.prepare('SELECT emailed FROM leads WHERE id = ?').get(a).emailed, null, 'not marked e-mailed');
  assert.equal(db.prepare("SELECT count(*) c FROM mail_log WHERE lead_id = ?").get(a).c, 0, 'nothing in the mail log');
});

test('no demo page (template missing) = no first mail, and the reason says so', async () => {
  const b = addLead(org(12), 'Salong Utan Mall AB', 'info@salong-utanmall.se', 'salon', 98);
  const noTemplate = { ...w.env, ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };
  const m0 = net.mails.length;
  await day('2027-01-05', noTemplate);
  assert.equal(net.mails.length, m0, 'no mail without a demo');
  const r = row('2027-01-05', b);
  assert.equal(r.status, 'skipped');
  assert.equal(r.reason, 'ingen demo: Grundmallen kunde inte läsas.');
  assert.equal(db.prepare("SELECT count(*) c FROM mail_log WHERE lead_id = ? AND mode = 'pending'").get(b).c, 0, 'no half-sent row left behind');
});

test('Återställ (reset) on companies that said nej tack or were mailed does not make them mailable again', async () => {
  // Status after test 1: control was mailed, nej is do_not_call with suppress rows. A third one says nej tack via outcome.
  const c = addLead(org(13), 'Salong Avböjde AB', 'info@salong-avbojde.se', 'salon', 97);
  assert.equal((await admin(`leads/${c}`, { outcome: 'not_interested' })).status, 200);
  const r = await admin('reset', { ids: [L.control, L.nej, c] });
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), { reset: 3 });
  const after = db.prepare(`SELECT id, do_not_call, outcome, emailed FROM leads WHERE id IN (${[L.control, L.nej, c].join(',')}) ORDER BY id`).all();
  assert.ok(after.every(x => !x.do_not_call && !x.outcome && !x.emailed), 'reset clears the call fields: ' + JSON.stringify(after));

  // The admin list must still show them as stopped ...
  const list = await (await admin('leads')).json();
  for (const id of [L.control, L.nej, c]) assert.ok(listRows(list).find(x => x.id === id).gate, 'gate still stops lead ' + id);
  // ... and the next day's plan and send must leave them alone.
  const fresh = addLead(org(14), 'Salong Ny AB', 'info@salong-ny.se', 'salon', 10);   // control: the day really runs
  const m0 = net.mails.length;
  await day('2027-01-07', w.env);
  assert.ok(net.mails.slice(m0).some(m => m.to[0] === to(fresh)), 'the control company is mailed that day');
  assert.ok(!net.mails.slice(m0).some(m => [to(L.control), to(L.nej), to(c)].includes(m.to[0])), 'nobody mailed again after a reset');
  for (const id of [L.control, L.nej, c]) assert.ok(!['sent', 'pending'].includes(row('2027-01-07', id)?.status), 'not sent: ' + id);
});

test('reset needs a valid selection', async () => {
  assert.equal((await admin('reset', { ids: [] })).status, 400);
  assert.equal((await admin('reset', { ids: ['x', -1, 0, 1.5] })).status, 400);
  assert.equal((await admin('reset', {})).status, 400);
});

test('nothing unexpected was logged', () => {
  assert.deepEqual(w.errors.filter(e => !/DNS svarade inte/.test(e)), []);
});
