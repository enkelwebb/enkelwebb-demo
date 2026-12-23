// EW-SEC-d-b (2026-12-23): the two leftovers of the EW-SEC-d spärrlista review (vault note
// projects/enkelwebben/sec-d-2026-12-23.md, "Left (not fixed here)").
// (1) The send gate (outreach.js blocked, used by every mail path: nightly engine, 5-minute queue, hand picks, the admin's
//     "Nya att mejla" and demoAgain) looked only at the e-mail domain and the org.nr. The demo page, ensureDemo, the
//     imports and the nightly demo clean-up (suppress.js suppressedBy) also look at the lead's own website. A company held
//     only by its website key (Oliver typed the website by hand, or the key came from a Google/OSM lead with that website
//     that said nej tack by phone) could get a follow-up: follow-ups never pass ensureDemo.
// (2) demoAgain (/api/stats/handsend/demo) answered ok for such a company and put its demo row back, while the page itself
//     answers 404 (demoPage checks suppressedBy). Now an honest 409 in the same words as the other refusals.
// Made-up companies; SQLite as D1, fake network (tests/testgap-world.mjs). Run: node --test tests/sec-d-b.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as O from '../src/outreach.js';
import * as Q from '../src/sequence.js';
import * as SC from '../src/sendcal.js';
import * as SUP from '../src/suppress.js';
import { makeWorld, SITE, TOKEN } from './testgap-world.mjs';

// One shared world, made before any test is declared (node:test starts a test as soon as it is declared, and a second
// world would replace the fake network). Three companies get their first mail on Mon 28 Dec. Then website keys are kept
// for two of them (a Google/OSM lead with that website said nej tack by phone), written straight into the table so no
// org.nr or e-mail key comes with them. The third is the control.
const w = await makeWorld();
const { db, net } = w;
w.db.prepare("INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, '{\"followUps\":1}')").run();
const HELD = w.addLead('5591400021', 'Salong Webb AB', 'salongwebb@gmail.com', 'salon', 99);
const CTRL = w.addLead('5591400022', 'Salong Kontroll AB', 'salongkontroll@gmail.com', 'salon', 98);
const WIX = w.addLead('5591400023', 'Salong Wix AB', 'salongwix@gmail.com', 'salon', 97);
db.prepare("UPDATE leads SET website = 'https://www.salong-webb.se/' WHERE id = ?").run(HELD);
db.prepare("UPDATE leads SET website = 'https://salong-kontroll.se' WHERE id = ?").run(CTRL);
db.prepare("UPDATE leads SET website = 'https://salongwix.wixsite.com/hem' WHERE id = ?").run(WIX);
await w.day('2026-12-28');
const firstTo = net.mails.map(m => m.to[0]).sort();
const slugOf = id => db.prepare("SELECT demo_slug s FROM mail_log WHERE lead_id = ? AND kind = 'first' AND mode = 'sent'").get(id)?.s;
db.prepare("INSERT INTO suppress (kind, key, reason) VALUES ('domain', 'salong-webb.se', 'optout'), ('domain', 'salongwix.wixsite.com', 'optout')").run();
const gate = keys => SUP.asGate(keys.map(([kind, key]) => ({ kind, key })));
const lead = (over = {}) => ({ source: 'scb', org_nr: '5591400001', email: 'salongwebb@gmail.com', norm_name: 'salong webb', ...over });

test('send gate: a lead held only by its own website key is not mailed (same rule as the demo page)', () => {
  const list = gate([['domain', 'salong-webb.se']]);
  // Gmail address (free mail is never a key) and an org.nr that is not on the list: only the website holds it.
  for (const website of ['https://www.salong-webb.se/boka', 'salong-webb.se', 'WWW.SALONG-WEBB.SE.', 'http://boka.salong-webb.se/']) {
    assert.ok(SUP.suppressedBy(lead({ website }), [{ kind: 'domain', key: 'salong-webb.se' }]), 'the demo page holds it: ' + website);
    assert.match(O.blocked(lead({ website }), list) || '', /nej tack sparat/, 'the send gate holds it too: ' + website);
    assert.match(Q.staticGate(lead({ website }), { blocklist: list }) || '', /nej tack sparat/, 'staticGate (queue, hand picks, admin list): ' + website);
  }
  // The company's own subdomain on a site builder is its key; another company on the same builder is not held.
  const wix = gate([['domain', 'salongx.wixsite.com']]);
  assert.ok(O.blocked(lead({ website: 'https://salongx.wixsite.com/start' }), wix), 'own wixsite subdomain');
  assert.equal(O.blocked(lead({ website: 'https://salongy.wixsite.com/start' }), wix), null, 'another wixsite company is still mailed');
  // Controls: no website, another website, a website that only ends in the same letters.
  assert.equal(O.blocked(lead(), list), null, 'no website: not held');
  assert.equal(O.blocked(lead({ website: 'https://annan-salong.se' }), list), null, 'other website: not held');
  assert.equal(O.blocked(lead({ website: 'https://intesalong-webb.se' }), list), null, 'not a suffix match on the name');
});

test('send gate: link pages and platforms are never keys, also when an old row names one (no over-blocking)', () => {
  // Rows from before EW-SEC-d D2 could still hold a platform host. A website there must not hold the company.
  const old = gate([['domain', 'linktr.ee'], ['domain', 'facebook.com'], ['domain', 'bokadirekt.se'], ['domain', 'wixsite.com']]);
  for (const website of ['https://linktr.ee/salongz', 'https://www.facebook.com/salongz', 'https://www.bokadirekt.se/places/salongz-123', 'https://salongz.wixsite.com/x']) {
    assert.equal(O.blocked(lead({ website }), old), null, 'a platform website is not a key: ' + website);
  }
});

test('send gate and suppressedBy give one answer for every lead and key (one rule, not two)', () => {
  const leads = [
    lead(), lead({ website: 'https://www.salong-webb.se' }), lead({ email: 'info@salong-webb.se' }), lead({ email: 'info@post.salong-webb.se' }),
    lead({ org_nr: '5591400002' }), lead({ org_nr: '165591400002' }), lead({ email: 'info@frisörhörnan.se' }), lead({ website: 'frisörhörnan.se' }),
    lead({ website: 'https://linktr.ee/salong-webb' }), lead({ website: 'salongx.wixsite.com' }), lead({ email: 'boka@xn--frisrhrnan-icbh.se' }),
  ];
  const lists = [
    [{ kind: 'domain', key: 'salong-webb.se' }], [{ kind: 'org', key: '5591400002' }], [{ kind: 'domain', key: 'xn--frisrhrnan-icbh.se' }],
    [{ kind: 'domain', key: 'salongx.wixsite.com' }], [{ kind: 'domain', key: 'linktr.ee' }], [],
  ];
  for (const l of leads) for (const list of lists) {
    assert.equal(!!O.blocked(l, SUP.asGate(list)), !!SUP.suppressedBy(l, list), JSON.stringify({ l, list }));
  }
});

test('the rows the old nightly engine reads carry the website, so its gate can see it', async () => {
  const id = w.addLead('5591400010', 'Salong Rad AB', 'salongrad@gmail.com');
  w.db.prepare("UPDATE leads SET website = 'https://salong-rad.se', emailed = date('now', '-10 days') WHERE id = ?").run(id);
  w.db.prepare("INSERT INTO demos (slug, lead_id, name, city) VALUES ('salong-rad', ?, 'Salong Rad AB', 'Gävle')").run(id);
  const day = new Date().toISOString().slice(0, 10);
  const fu = w.db.prepare(O.FOLLOWUP_SQL).all(day, day, 10);
  assert.equal(fu.length, 1);
  assert.equal(fu[0].website, 'https://salong-rad.se', 'FOLLOWUP_SQL selects the website');
  assert.ok(O.blocked(fu[0], gate([['domain', 'salong-rad.se']])), 'and the gate holds the follow-up');
  w.db.prepare("UPDATE leads SET emailed = NULL WHERE id = ?").run(id);
  const first = w.db.prepare(O.FIRST_MAIL_SQL).all(10).find(r => r.id === id);
  assert.equal(first.website, 'https://salong-rad.se', 'FIRST_MAIL_SQL selects the website');
  db.prepare('DELETE FROM demos WHERE lead_id = ?').run(id); db.prepare('DELETE FROM leads WHERE id = ?').run(id);
});


const again = async body => {
  const r = await w.worker.fetch(new Request(SITE + '/api/stats/handsend/demo', { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN }, body: JSON.stringify(body) }), w.env, {});
  return { status: r.status, ...(await r.json()) };
};
const page = async slug => (await w.worker.fetch(new Request(SITE + '/demo/' + slug), w.env, {})).status;

test('demoAgain: a company held by its website key gets an honest no, and its demo row is not put back', async () => {
  assert.deepEqual(firstTo, ['salongkontroll@gmail.com', 'salongwebb@gmail.com', 'salongwix@gmail.com'], 'all three got the first mail before the key');
  for (const id of [HELD, WIX]) {
    const slug = slugOf(id);
    assert.ok(slug, 'first mail had a demo');
    assert.equal(await page(slug), 404, 'the demo page itself is already gone for them');
    for (const who of [String(id), slug, db.prepare('SELECT email e FROM leads WHERE id = ?').get(id).e]) {
      const dry = await again({ who, dry: true });
      assert.equal(dry.status, 409, 'dry: not ok for ' + who);
      const a = await again({ who });
      assert.equal(a.status, 409, 'not ok for ' + who + ': ' + JSON.stringify(a));
      assert.match(a.error, /^Visas inte igen: nej tack sparat/, 'Swedish reason in the usual words');
      assert.equal(a.demo_url, undefined, 'no link handed out');
    }
    // The night clean-up had deleted the row: demoAgain must not write it back.
    db.prepare('DELETE FROM demos WHERE lead_id = ?').run(id);
    assert.equal((await again({ who: String(id) })).status, 409);
    assert.equal(db.prepare('SELECT count(*) c FROM demos WHERE lead_id = ?').get(id).c, 0, 'no demo row written back');
    assert.equal(db.prepare("SELECT count(*) c FROM outreach_events WHERE lead_id = ? AND kind = 'demo_again'").get(id).c, 0, 'nothing logged as shown again');
  }
  // Control: the untouched company still gets its proposal up again.
  const c = await again({ who: String(CTRL) });
  assert.equal(c.status, 200, JSON.stringify(c));
  assert.equal(await page(slugOf(CTRL)), 200);
});

test('follow-up (5-minute queue, followUps 1): a company held only by its website key gets no reminder', async () => {
  const due = Q.nextStep([{ step: 0, day: '2026-12-28' }], SC.settingsWith({ followUps: 1 })).due;
  const before = net.mails.length;
  await w.day(due);
  const fu = net.mails.slice(before).map(m => m.to[0]);
  assert.deepEqual(fu, ['salongkontroll@gmail.com'], 'only the control company gets the reminder');
  for (const id of [HELD, WIX]) {
    const r = db.prepare('SELECT status, reason FROM outreach_queue WHERE lead_id = ? AND step = 1').get(id);
    if (r) assert.equal(r.status, 'skipped', 'held at the slot');
    const skip = db.prepare("SELECT detail FROM outreach_events WHERE lead_id = ? AND kind = 'skip' AND step = 1 ORDER BY id DESC").get(id);
    assert.match(skip?.detail || '', /nej tack sparat/, 'the skip says why');
  }
});
