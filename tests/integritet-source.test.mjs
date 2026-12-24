// EW-INTEGRITET-SOURCE (2026-12-24). /integritet "Var vi hittar uppgifterna" named only SCB, but the phone opt-out rows the
// 6-month job keeps (name, phone number, ort: "Säga nej", EW-INTEGRITET-PHONENEJ) came from the old call list, which was filled
// from OpenStreetMap (Overpass, admin.html source 'osm'), Google Maps (worker.js googleImport, source 'google') and by hand
// (worker.js source 'manual'). Art. 14 GDPR: say where the data came from. This test fails if the line drifts or goes.
// Run: node --test tests/integritet-source.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../integritet.html', import.meta.url), 'utf8');
const where = (page.match(/<h3>Var vi hittar uppgifterna<\/h3>\s*<p>([\s\S]*?)<\/p>/) || [])[1] || '';

test('"Var vi hittar uppgifterna" names SCB and, for the salons called earlier, OpenStreetMap, Google Maps and manual adds', () => {
  assert.ok(where, 'the "Var vi hittar uppgifterna" paragraph is there');
  assert.ok(where.includes("kommer från SCB:s företagsregister"), 'SCB is still the source for the mail list');
  assert.ok(where.includes('Företag som vi ringde tidigare hittade vi också på OpenStreetMap och Google Maps, eller lade till för hand.'),
    'the source of the kept phone opt-out rows is named');
});

test('the sources the page names match the sources the code has imported from', () => {
  const admin = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
  const worker = readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8');
  assert.match(admin, /source: 'osm'/, 'OSM import (Overpass) in the admin');
  assert.match(worker, /VALUES \('google'/, 'Google Maps import');
  assert.match(worker, /source: 'manual'/, 'manual add');
});
