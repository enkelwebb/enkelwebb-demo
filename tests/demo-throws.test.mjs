// EW-DEMO-THROWS (2026-12-25): a cold reviewer rendered src/ over every template with generated leads and saw 5,304 of
// 12,376 renders throw (4,420 on mall2.html). Rebuilt here: every one of those throws is a template the Worker never pairs
// with that lead (mall2 for anyone, mall1 for a trade, mall3* for a salon, the el/vvs page for a painter and back) or a lead
// with no name (ensureDemo answers 400 on an empty slug before rendering). The pairs the Worker does make (templatePath)
// rendered all 999 SCB pool leads in 5 shapes each with no error. One real throw was found on those pairs: a lone UTF-16
// surrogate in a trade lead's street or town (an admin edit, or str()'s slice(0, n) cutting an emoji in two) made
// encodeURIComponent throw "URI malformed" in the map link, so that demo URL would answer 500. The map query now encodes
// the well-formed form of the text (a lone surrogate becomes U+FFFD); well-formed text is unchanged.
// Own file, picked up by scripts/ew-site-tests.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDemoFor, templatePath, TEMPLATE_FOR_KIND, demoSlug } from '../src/demo.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const tpl = kind => read(templatePath(kind).slice(1) + '.html');
// Every kind a lead row can carry: SCB gives salon/beauty/trades/plumbing/painting, OSM/manual/Google salon or barber,
// and an old or odd row may have none or another word (templatePath sends those to mall1).
const KINDS = [undefined, null, '', 'salon', 'barber', 'beauty', 'trades', 'plumbing', 'painting', 'other'];
const NAMES = ['Provsalongen', 'Provs Barbershop', 'Hudstudion Prov', 'Nagelstudio Prov', 'PROV EL AKTIEBOLAG', 'Prov Rör & Måleri HB',
  'Norrbergs Prov', 'Salongen Strand Prov', 'Ert telefonnummer', 'Frisör <b>&amp; "Co"</b>', '$& $1 Prov', 'x'.repeat(200)];
const shapes = (kind, name) => {
  const base = { kind, name, city: 'Gävle', street: 'Provgatan 3', postcode: '80320', slug: demoSlug(name) };
  return [base, { ...base, phone: '+46705550103', phone_display: '070-555 01 03' }, { ...base, street: '', postcode: '', city: '' },
    { ...base, street: 'Box 5038' }, { ...base, website: 'https://www.bokadirekt.se/places/prov-1' }, { ...base, website: 'https://booksy.com/sv-se/1_prov' },
    { ...base, source: 'osm' }, { ...base, delivery: true }];
};

test('the Worker never picks mall2 for a demo, and every template it does pick renders every lead shape', () => {
  assert.ok(!Object.values(TEMPLATE_FOR_KIND).includes('/mall2'));
  let n = 0;
  for (const kind of KINDS) {
    assert.notEqual(templatePath(kind), '/mall2', String(kind));
    const t = tpl(kind);
    for (const name of NAMES) for (const row of shapes(kind, name)) {
      const h = renderDemoFor(t, row);
      assert.ok(h.includes('<title>Förslag — '), `${kind} ${name}`);
      n++;
    }
  }
  assert.equal(n, KINDS.length * NAMES.length * 8);
});

test('a template the renderer is not made for throws instead of leaving its sample facts (mall2, crossed pairs)', () => {
  const row = { name: 'Provsalongen', city: 'Gävle', street: 'Provgatan 3', postcode: '80320', slug: 'provsalongen' };
  assert.throws(() => renderDemoFor(read('mall2.html'), { ...row, kind: 'salon' }), /Template changed: nothing matched for "name"/);
  assert.throws(() => renderDemoFor(read('mall1.html'), { ...row, kind: 'trades' }), /Template changed/);
  assert.throws(() => renderDemoFor(read('mall3.html'), { ...row, kind: 'salon' }), /Template changed/);
  assert.throws(() => renderDemoFor(read('mall3.html'), { ...row, kind: 'painting' }), /Template changed/);
  assert.throws(() => renderDemoFor(read('mall3-maleri.html'), { ...row, kind: 'trades' }), /Template changed/);
});

test('a lone surrogate in a trade lead\'s street or town still gives a demo, with U+FFFD in the map query', () => {
  for (const kind of ['trades', 'plumbing', 'painting']) {
    for (const bad of [{ street: 'Provgatan 3 \ud83d' }, { city: 'G\udc00vle' }, { street: '\ud800', city: '\udfff' }]) {
      const row = { kind, name: 'Prov AB', city: 'Gävle', street: 'Provgatan 3', postcode: '80320', slug: 'prov-ab', ...bad };
      let h;
      assert.doesNotThrow(() => { h = renderDemoFor(tpl(kind), row); }, `${kind} ${JSON.stringify(bad)}`);
      assert.match(h, /maps\/search\/\?api=1&amp;query=[^"]*%EF%BF%BD/, `${kind}: map query carries U+FFFD`);
    }
  }
  // Well-formed text, emoji pairs included, gives the same query as before
  const ok = renderDemoFor(tpl('trades'), { kind: 'trades', name: 'Prov AB', city: 'Gävle', street: 'Provgatan 3 😀', slug: 'prov-ab' });
  assert.ok(ok.includes('query=' + encodeURIComponent('Provgatan 3 😀, Gävle, Sverige') + '"'));
});
