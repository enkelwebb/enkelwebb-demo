// EW-SEC-c (2026-12-23): the check before a demo is saved renders the same lead the visitor will see. Own file, picked
// up by scripts/ew-site-tests.mjs. Names and addresses below are made up (the street names exist in many towns).
// ensureDemo rendered { name, city, kind } only. The demo page also renders the street, phone and booking page, and the
// template guards throw when a street holds a sample word ("Norrbergsvägen": the trades sample firm is "Norrbergs";
// "Frisörvägen" on a beauty page). Such a company passed the check, got its hand-sent draft with the link, and every visit
// of that link answered 500. Now the check fails first: no demo, no draft (the same as a missing template).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, SITE, TOKEN } from './testgap-world.mjs';

const w = await makeWorld();
const { worker, db, env, addLead, admin } = w;
const picks = () => worker.fetch(new Request(SITE + '/api/stats/handsend?n=5', { headers: { authorization: 'Bearer ' + TOKEN } }), env, {}).then(r => r.json());
const visit = slug => worker.fetch(new Request(SITE + '/demo/' + slug), env, {});
const lead = (org, name, kind, street, phone = null) => {
  const id = addLead(org, name, `info@${name.toLowerCase().replace(/[^a-z]/g, '')}.se`, kind);
  db.prepare('UPDATE leads SET street = ?, postcode = ?, phone = ?, phone_display = ? WHERE id = ?')
    .run(street, '80320', phone, phone ? '070-555 01 03' : null, id);
  return id;
};

test('hand-sent picks: a street that trips a template guard gives no draft, not a mailed link that answers 500', async () => {
  const bad = [lead('5591050001', 'Prov El Ett AB', 'trades', 'Norrbergsvägen 5'), lead('5591050002', 'Prov Skönhet Två AB', 'beauty', 'Frisörvägen 2')];
  const good = lead('5591050003', 'Prov El Tre AB', 'trades', 'Storgatan 3', '+46705550103');
  const r = await picks();
  for (const id of bad) {
    const p = r.picks.find(x => x.id === id);
    if (p) assert.fail(`draft made for lead ${id}; its demo answers ${(await visit(p.demo_url.split('/demo/')[1])).status}`);
    assert.ok(r.skipped.some(s => s.id === id && s.why === 'ingen demo'), 'skipped as no demo: ' + JSON.stringify(r.skipped));
    assert.equal(db.prepare('SELECT count(*) n FROM demos WHERE lead_id = ?').get(id).n, 0, 'no demo row');
  }
  const ok = r.picks.find(x => x.id === good);
  assert.ok(ok, 'the control company is picked: ' + JSON.stringify(r).slice(0, 400));
  const page = await visit(ok.demo_url.split('/demo/')[1]);
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes('tel:+46705550103'), 'control demo shows its number');
});

test('admin Skapa demo: the same lead gives a clear error, and no demo row is saved', async () => {
  const id = lead('5591050004', 'Prov El Fyra AB', 'trades', 'Norrbergsvägen 9');
  const res = await admin(`leads/${id}/demo`, {});
  assert.notEqual(res.status, 200, 'demo made: ' + (await res.clone().text()).slice(0, 200));
  assert.equal(db.prepare('SELECT count(*) n FROM demos WHERE lead_id = ?').get(id).n, 0, 'no demo row');
  const okId = lead('5591050005', 'Prov El Fem AB', 'trades', 'Storgatan 5');
  const made = await admin(`leads/${okId}/demo`, {});
  assert.equal(made.status, 200);
  assert.equal((await visit((await made.json()).slug)).status, 200, 'control demo answers');
});
