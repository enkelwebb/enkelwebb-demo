// EW-WALK-TR (owner walk of plumber and painter demos, 2026-12-23).
// A painter's demo said under "Om oss": "Exempeltext: texten om er och uppgifterna om behörighet, försäkring och F-skatt
// fylls i med era egna". A painter needs no behörighet and the page has no behörighet slot (the strip shows
// "Noggrant förarbete", the list "Rätt färg för underlaget", "Skyddat hem", "Er försäkring", "F-skatt"), so the note
// promised a box that is not there. Painters now read "försäkring och F-skatt"; electricians and plumbers, who have
// the slot, keep "behörighet". The /mall3-maleri example page says the same. Delivery is unchanged (ew-deliver.mjs
// removes the note it gets from renderTradesDemo, which this does not touch).
// Run: node --test tests/walk-tr.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDemoFor, renderTradesDemo, templatePath } from '../src/demo.js';

const file = k => fs.readFileSync(new URL(`..${templatePath(k)}.html`, import.meta.url), 'utf8');
const text = h => h.replace(/<(script|style)[^]*?<\/\1>/g, '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const lead = { name: 'Provström Måleri AB', city: 'Sandviken', street: 'Skolgatan 2 A', postcode: '81133', slug: 'provstrom-maleri-ab' };
const about = t => (t.match(/Exempeltext:[^.]*\./) || [''])[0];

test('a painter demo names only the facts its page has a place for (no behörighet)', () => {
  const t = text(renderDemoFor(file('painting'), { ...lead, kind: 'painting' }));
  assert.ok(!/Er behörighet|auktoris/i.test(t), 'painter page has no behörighet slot (precondition)');
  assert.ok(!/behörighet/i.test(t), 'painter demo still mentions behörighet: ' + about(t));
  assert.match(t, /Exempeltext: texten om er och uppgifterna om försäkring och F-skatt fylls i med era egna/, 'painter: about text marked');
});

test('electricians and plumbers keep behörighet in the note: their page has the slot', () => {
  for (const kind of ['trades', 'plumbing']) {
    const t = text(renderDemoFor(file(kind), { ...lead, name: 'Provström AB', kind }));
    assert.match(t, /Er behörighet/, kind + ': slot on the page');
    assert.match(t, /Exempeltext: texten om er och uppgifterna om behörighet, försäkring och F-skatt fylls i med era egna/, kind + ': note unchanged');
  }
});

test('the painter example page (/mall3-maleri) does not name behörighet either', () => {
  const note = (file('painting').match(/<p class="note">Demotext:[^<]*<\/p>/) || [''])[0];
  assert.ok(note, 'demo note found');
  assert.ok(!/behörighet/.test(note), 'mall3-maleri: ' + note);
  for (const kind of ['trades', 'plumbing']) assert.match(file(kind), /<p class="note">Demotext: företaget och uppgifterna om behörighet/, kind + ' template unchanged');
});

test('delivery of a painter page is unchanged by the demo note (ew-deliver removes its own note)', () => {
  for (const kind of ['trades', 'plumbing', 'painting']) {
    const d = renderDemoFor(file(kind), { ...lead, kind, delivery: true });
    assert.equal(d, renderTradesDemo(file(kind), { ...lead, kind }), kind + ': delivery = renderTradesDemo');
    assert.match(d, /<p class="note">Exempeltext: behörighet[^<]*<\/p>/, kind + ': ew-deliver.mjs about-note cut still matches');
  }
});
