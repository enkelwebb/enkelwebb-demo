// EW-SEC-c (2026-12-23): the check before a demo is saved renders the same lead the visitor will see. Own file, picked
// up by scripts/ew-site-tests.mjs. Names and addresses below are made up (the street names exist in many towns).
// ensureDemo rendered { name, city, kind } only. The demo page also renders the street, phone and booking page, and the
// template guards throw when a street holds a sample word ("Norrbergsvägen": the trades sample firm is "Norrbergs";
// "Frisörvägen" on a beauty page). Such a company passed the check, got its hand-sent draft with the link, and every visit
// of that link answered 500. Now the check fails first: no demo, no draft (the same as a missing template).
// EW-GUARD-TEXT (2026-12-23): the template guards no longer look at company text, so these streets now get their demo.
// The tests keep the rule EW-SEC-c set: a draft is made only when the demo it links answers 200 with the lead's own facts.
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

test('hand-sent picks: a street holding a template sample word gets a draft whose demo answers 200 and shows it', async () => {
  const rows = [[lead('5591050001', 'Prov El Ett AB', 'trades', 'Norrbergsvägen 5'), 'Norrbergsvägen 5'],
    [lead('5591050002', 'Prov Skönhet Två AB', 'beauty', 'Frisörvägen 2'), 'Frisörvägen 2'],
    [lead('5591050003', 'Prov El Tre AB', 'trades', 'Storgatan 3', '+46705550103'), 'tel:+46705550103']];
  const r = await picks();
  for (const [id, shown] of rows) {
    const p = r.picks.find(x => x.id === id);
    assert.ok(p, `no draft for lead ${id}: ` + JSON.stringify(r.skipped));
    const page = await visit(p.demo_url.split('/demo/')[1]);
    assert.equal(page.status, 200, `lead ${id}: its demo answers ${page.status}`);
    assert.ok((await page.text()).includes(shown), `lead ${id}: "${shown}" missing on its demo`);
  }
});

test('admin Skapa demo: a lead on Norrbergsvägen gets its demo, and it answers 200', async () => {
  for (const [org, name, street] of [['5591050004', 'Prov El Fyra AB', 'Norrbergsvägen 9'], ['5591050005', 'Prov El Fem AB', 'Storgatan 5']]) {
    const id = lead(org, name, 'trades', street);
    const made = await admin(`leads/${id}/demo`, {});
    assert.equal(made.status, 200, name + ': ' + (await made.clone().text()).slice(0, 200));
    assert.equal(db.prepare('SELECT count(*) n FROM demos WHERE lead_id = ?').get(id).n, 1, name + ': one demo row');
    const page = await visit((await made.json()).slug);
    assert.equal(page.status, 200, name + ': demo answers');
    assert.ok((await page.text()).includes(street), name + ': street on the demo');
  }
});
