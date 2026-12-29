import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderDemoFor, templatePath } from '../src/demo.js';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
test('main: every kind renders with source osm, one notice', () => {
  const rows = [{ kind: 'salon', name: 'Salong Prov AB' }, { kind: 'barber', name: 'Prov Barber' }, { kind: 'beauty', name: 'Hudstudio Prov AB' },
    { kind: 'beauty', name: 'Lilja Nails AB' }, { kind: undefined, name: 'X AB' }, { kind: 'trades', name: 'Prov El AB' }, { kind: 'plumbing', name: 'Prov Rör AB' }, { kind: 'painting', name: 'Prov Måleri AB' }];
  for (const r of rows) for (const extra of [{}, { phone: '+46261234567', phone_display: '026-12 34 56', street: 'Storgatan 1', postcode: '80255', website: 'https://www.bokadirekt.se/places/prov-1' }]) {
    const h = renderDemoFor(read(templatePath(r.kind).slice(1) + '.html'), { ...r, ...extra, city: 'Gävle', slug: 'x', source: 'osm' });
    assert.equal(h.split('openstreetmap.org/copyright').length - 1, 1, r.kind);
  }
});
