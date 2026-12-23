// EW-WALK-TR-b (polish from the plumber/painter walk, 2026-12-23; vault projects/enkelwebben/demo-walk-tr-2026-12-23.md).
// (3) The painter template's logo was the plumber's water drop; it is now the template's own paint roller (stroke icon).
// (4) "Vvs" in a mixed-case name ("4A Vvs AB", "Rasbo Vvs-teknik AB") is shown as "VVS": an acronym always written in
//     capitals. Only that one word changes; the rest of a mixed-case name stays as the company wrote it.
// (5) A floor ("vån 1", "våning 3", "2 tr") or an apartment number is no place on a map: the map query and the map title
//     leave it out, like the post box. The address text on the page keeps what the register says.
// Run: node --test tests/walk-tr-b.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as demoJs from '../src/demo.js';
const { renderDemoFor, templatePath } = demoJs;
const mapStreet = s => { assert.equal(typeof demoJs.mapStreet, 'function', 'src/demo.js exports mapStreet'); return demoJs.mapStreet(s); };
import { displayName } from '../src/names.js';

const file = k => fs.readFileSync(new URL(`..${templatePath(k)}.html`, import.meta.url), 'utf8');
const logos = h => [...h.matchAll(/<span class="logo-mark"[^>]*><svg[^>]*><use href="#([\w-]+)"/g)].map(m => m[1]);

test('(3) the painter logo is the paint roller, the plumber keeps the drop', () => {
  const maleri = file('painting'), vvs = file('plumbing');
  assert.match(maleri, /<symbol id="i-roller"/, 'painter template has its roller (precondition)');
  assert.deepEqual(logos(maleri), ['i-roller', 'i-roller'], 'painter header + footer logo');
  assert.deepEqual(logos(vvs), ['i-drop', 'i-drop'], 'plumber header + footer logo unchanged');
  // the roller is drawn with lines: the logo mark must stroke it, not fill it (a filled roller is a yellow blob)
  const rule = (maleri.match(/\.logo-mark \.icon \{([^}]*)\}/) || [])[1] || '';
  assert.match(rule, /fill:\s*none/, 'painter logo icon not filled');
  assert.match(rule, /stroke:\s*var\(--yellow\)/, 'painter logo icon stroked in yellow');
  const demo = renderDemoFor(maleri, { kind: 'painting', name: 'Provström Måleri AB', city: 'Gävle', street: '', postcode: '', slug: 'p' });
  assert.deepEqual(logos(demo), ['i-roller', 'i-roller'], 'painter demo');
});

test('(4) "Vvs" becomes "VVS" in a shown name, nothing else changes', () => {
  const cases = [
    ['4A Vvs AB', '4A VVS AB'],
    ['vvs-installationer i Falun AB', 'VVS-installationer i Falun AB'],
    ['Ljungskile vvs AB', 'Ljungskile VVS AB'],
    ['Rasbo Vvs-teknik AB', 'Rasbo VVS-teknik AB'],
    ['Sveaborg VVS AB', 'Sveaborg VVS AB'],
    ['SVEABORG VVS AKTIEBOLAG', 'Sveaborg VVS AB'],
    ['GM VVS & Energi i Gästrikland AB', 'GM VVS & Energi i Gästrikland AB'],
    ['Vvsbolaget Nord AB', 'Vvsbolaget Nord AB'],          // part of a longer word: left as written
    ['Bävvs Rör AB', 'Bävvs Rör AB'],
    ['Salong Vivs', 'Salong Vivs'],
    ['Strömslunds Rör AB', 'Strömslunds Rör AB'],
  ];
  for (const [raw, want] of cases) assert.equal(displayName(raw), want, raw);
});

test('(4) the demo shows "4A VVS AB" in title, header and footer', () => {
  const h = renderDemoFor(file('plumbing'), { kind: 'plumbing', name: '4A Vvs AB', city: 'Trollhättan', street: '', postcode: '', slug: '4a-vvs-ab' });
  assert.ok(!/4A Vvs/.test(h), 'lower-case Vvs left');
  assert.match(h, /<title>Förslag — 4A VVS AB<\/title>/);
  assert.equal((h.match(/4A VVS AB/g) || []).length >= 3, true);
});

test('(5) mapStreet drops floor, apartment and box words, keeps street, number and letter', () => {
  const cases = [
    ['Skolgatan 2 A vån 1', 'Skolgatan 2 A'],
    ['SKOLGATAN 2 A VÅN 1', 'SKOLGATAN 2 A'],
    ['Storgatan 5 vån. 2', 'Storgatan 5'],
    ['Storgatan 5, våning 3', 'Storgatan 5'],
    ['Storgatan 5 3 vån', 'Storgatan 5'],
    ['Storgatan 5, 2 tr', 'Storgatan 5'],
    ['Storgatan 5 1 tr.', 'Storgatan 5'],
    ['Storgatan 5 3 trappor', 'Storgatan 5'],
    ['Storgatan 5 lgh 1102', 'Storgatan 5'],
    ['Storgatan 5, LGH 1102, 2 TR', 'Storgatan 5'],
    ['Nobelvägen 2 Box 975', 'Nobelvägen 2'],
    ['BOX 4008', ''],
    ['Box 5038', ''],
    // not floors: a street name and a lone house number stay as they are
    ['Trödjefjärdsvägen 83', 'Trödjefjärdsvägen 83'],
    ['Våningsvägen 4', 'Våningsvägen 4'],
    ['Trappgatan 2', 'Trappgatan 2'],
    ['Storgatan 2 tr', 'Storgatan 2 tr'],                   // the only number: it is the house number, keep it all
    ['Olof Palmes gata 18', 'Olof Palmes gata 18'],
    ['', ''],
  ];
  for (const [raw, want] of cases) assert.equal(mapStreet(raw), want, raw);
});

test('(5) a painter demo with "vån 1": address shows the floor, map query and title do not', () => {
  for (const kind of ['trades', 'plumbing', 'painting']) {
    const h = renderDemoFor(file(kind), { kind, name: 'Målarproffsen Sandviken AB', city: 'Sandviken', street: 'SKOLGATAN 2 A VÅN 1', postcode: '81131', slug: 'm' });
    assert.match(h, /<address>Skolgatan 2 A vån 1<br>811 31 Sandviken<\/address>/, kind + ': address text keeps the floor');
    assert.match(h, /<p class="map-ask-address">Skolgatan 2 A vån 1<br>811 31 Sandviken<\/p>/, kind + ': map card text keeps it');
    assert.match(h, /data-title="Karta över Skolgatan 2 A, Sandviken"/, kind + ': map title');
    assert.match(h, /maps\?q=Skolgatan%202%20A%2C%20Sandviken%2C%20Sverige&amp;/, kind + ': embed query');
    assert.match(h, /query=Skolgatan%202%20A%2C%20Sandviken%2C%20Sverige"/, kind + ': map link');
    for (const u of h.match(/google\.com\/maps[^"]*/g) || []) assert.ok(!/v%C3%A5n/i.test(u), kind + ': floor in a map URL ' + u);
    assert.match(h, /adress=Skolgatan\+2\+A\+v%C3%A5n\+1%2C/, kind + ': the order form still gets the whole address');
  }
});
