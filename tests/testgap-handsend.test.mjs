// EW-TESTGAP (2026-12-23): the hand-sent mail picks (Atlas's weekly drafts for Oliver) when SCB does not answer or the
// demo page cannot be made: no draft in either case, and no half-made draft left open. No test reached these before.
// Run: node --test tests/testgap-handsend.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, SITE, TOKEN } from './testgap-world.mjs';

const w = await makeWorld();
const { worker, db, env, net, addLead } = w;
const picks = (e = env) => worker.fetch(new Request(SITE + '/api/stats/handsend?n=3', { headers: { authorization: 'Bearer ' + TOKEN } }), e, {}).then(r => r.json());

test('SCB silent: the company is skipped with the reason, no draft row', async () => {
  const id = addLead('5591040001', 'Salong Tyst SCB AB', 'info@salong-tystscb.se');
  net.scbDown.add('5591040001');
  const r = await picks();
  assert.ok(!r.picks.some(p => p.id === id), 'not picked');
  assert.ok(r.skipped.some(s => s.id === id && /SCB svarade inte/.test(s.why)), JSON.stringify(r.skipped));
  assert.equal(db.prepare("SELECT count(*) n FROM mail_log WHERE lead_id = ?").get(id).n, 0, 'no draft row');
  assert.equal(db.prepare('SELECT do_not_call FROM leads WHERE id = ?').get(id).do_not_call, 0, 'not marked refused');
  net.scbDown.clear();
});

test('no demo template: the draft is dropped with the reason, and comes back once the template works', async () => {
  const id = addLead('5591040002', 'Salong Ingen Mall AB', 'info@salong-ingenmall.se');
  const noTpl = { ...env, ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };
  const r = await picks(noTpl);
  assert.ok(!r.picks.some(p => p.id === id), 'no draft without a demo');
  assert.ok(r.skipped.some(s => s.id === id && s.why === 'ingen demo'), JSON.stringify(r.skipped));
  const row = db.prepare("SELECT mode, error FROM mail_log WHERE lead_id = ?").get(id);
  assert.deepEqual([row.mode, row.error], ['hand_dropped', 'ingen demo: Grundmallen kunde inte läsas.']);
  const again = await picks();
  const p = again.picks.find(x => x.id === id);
  assert.ok(p && /\/demo\//.test(p.demo_url) && p.to === 'info@salong-ingenmall.se', 'picked once the template is back: ' + JSON.stringify(again).slice(0, 300));
});
