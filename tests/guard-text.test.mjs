// EW-GUARD-TEXT (2026-12-23): the demo template guards look for the template's own sample words (Norrbergs El AB, Björkvik,
// "Påhittad adress", hair words on a beauty demo, credentials and "bokning online" left as facts). They ran over the whole
// page, company text included, so a real company on "Norrbergsvägen", in Björkvik or named "Norrbergs ..." got no demo and
// no mail (since EW-SEC-c the send-time check refuses them cleanly). The guards must see only the template's own text, and a
// real template leftover must still be caught. Own file, picked up by scripts/ew-site-tests.mjs. Names below are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as demo from '../src/demo.js';
import { displayName } from '../src/names.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const tplOf = kind => read(demo.templatePath(kind).slice(1) + '.html');
const TRADES = Object.keys(demo.TEMPLATE_FOR_KIND);
const base = (kind, o = {}) => ({ kind, name: 'Prov AB', city: 'Gävle', street: 'Storgatan 1', postcode: '80320', slug: 'prov-ab', ...o });
const text = h => h.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const count = (h, s) => h.split(s).length - 1;

// Real-style company text that holds a template guard word, per kind. Each must get its demo, with its own words on it.
const CASES = [
  ...TRADES.flatMap(kind => [
    ['street Norrbergsvägen', kind, { street: 'Norrbergsvägen 5' }, 'Norrbergsvägen 5'],
    ['town Björkvik', kind, { city: 'Björkvik' }, 'Björkvik'],
    ['name Norrbergs ...', kind, { name: kind === 'painting' ? 'Norrbergs Måleri & Tapet AB' : 'Norrbergs Elservice AB' }, null],
    ['name Björkviks ...', kind, { name: 'Björkviks Bygg & Service AB' }, null],
    ['street Påhittad', kind, { street: 'Påhittad adressgränd 1' }, 'Påhittad adressgränd 1'],
    ['name Kostnadsfria ...', kind, { name: 'Kostnadsfria Offerter i Gävle AB' }, null],
    ['name ... garanti', kind, { name: 'Bygg & garanti AB' }, null],
  ]),
  ['street Frisörvägen', 'beauty', { street: 'Frisörvägen 2' }, 'Frisörvägen 2'],
  ['name Klippning ...', 'beauty', { name: 'Hudvård & Klippning i Gävle AB' }, null],
  ['town ... hårvård', 'beauty', { city: 'Ditt Hår-viken' }, null],
  ['nails street Frisörgatan', 'beauty', { name: 'Gävle Nails AB', street: 'Frisörgatan 3' }, 'Frisörgatan 3'],
  ['salon name Bokning online', 'salon', { name: 'Bokning Online Salong AB' }, null],
  ['salon street Bokadirektgatan', 'salon', { street: 'Bokadirektgatan 4' }, 'Bokadirektgatan 4'],
  ['barber street Frisörvägen', 'barber', { street: 'Frisörvägen 2' }, 'Frisörvägen 2'],
];

test('company text holding a template guard word gets its demo (name, street and town on the page)', () => {
  for (const [what, kind, o, shown] of CASES) {
    const row = base(kind, o), who = `${kind} ${what}`;
    for (const phone of [{ phone: '+46705550103', phone_display: '070-555 01 03' }, { phone: null }]) {
      let h;
      assert.doesNotThrow(() => { h = demo.renderDemoFor(tplOf(kind), { ...row, ...phone }); }, `${who}${phone.phone ? '' : ' (no phone)'}: demo refused`);
      const t = text(h);
      assert.ok(t.includes(displayName(row.name)), `${who}: name missing`);
      if (shown) assert.ok(t.includes(shown), `${who}: "${shown}" missing on the page`);
    }
    // the exported single renderers give the same answer as renderDemoFor
    const one = demo.TEMPLATE_FOR_KIND[kind] ? demo.renderTradesDemo : demo.renderDemo;
    assert.doesNotThrow(() => one(tplOf(kind), row), `${who}: ${one.name} refused`);
  }
});

test('a real name is written as it is: no sample word replaced inside it', () => {
  // The name went into the title first, then "Norrbergs El AB" and "Björkvik" were replaced over the whole page, so a real
  // "Björkviks Bygg" became "Sundsvalls Bygg" and "Norrbergs El AB Kiruna" got "Kiruna" twice.
  const names = [
    ['trades', 'Björkviks Bygg & Service AB', ['Sundsvalls Bygg']], ['trades', 'Norrbergs El AB Kiruna', ['Kiruna Kiruna']],
    ['trades', 'Om Norrbergs El HB', ['Om Om Om']],
    ['plumbing', 'Norrbergs Rör AB Kiruna', ['Kiruna Kiruna']], ['plumbing', 'Björkviks VVS AB', ['Sundsvalls VVS']],
    ['painting', 'Norrbergs Måleri AB Umeå', ['Umeå Umeå']], ['painting', 'Björkviks Måleri AB', ['Sundsvalls Måleri']],
    ['salon', 'Salongen Strand Hår AB', ['Hår AB Hår AB']], ['beauty', 'Salongen Strand Hud AB', ['Hud AB Hud AB']],
  ];
  for (const [kind, name, bad] of names) {
    const h = demo.renderDemoFor(tplOf(kind), base(kind, { name, city: 'Sundsvall' })), t = text(h), who = `${kind} ${name}`;
    const title = h.match(/<title>([^<]*)<\/title>/)[1].replace(/&amp;/g, '&');
    assert.equal(title, `Förslag — ${displayName(name)}`, `${who}: title`);
    for (const b of bad) assert.ok(!t.includes(b), `${who}: "${b}" on the page`);
    assert.ok(count(t, displayName(name)) >= 3, `${who}: name stands only ${count(t, displayName(name))} time(s)`);
  }
});

// A real template leftover (sample words the renderer no longer replaces) must still stop the demo, with plain company
// text and with company text that holds the same words.
const inject = (h, where, add) => { assert.ok(h.includes(where), 'test setup: anchor missing'); return h.replace(where, where + add); };
const LEFT = [
  ...TRADES.flatMap(kind => [
    [kind, '<p class="text">Ring Norrbergs idag.</p>', /invented sample facts/],
    [kind, '<p class="text">Påhittad adress</p>', /invented sample facts/],
    [kind, '<p class="text">Vi är godkända. Godkänd för F-skatt</p>', /still stands as a fact/],
    [kind, '<p class="text">Alltid kostnadsfri offert</p>', /still stands as a fact/],
  ]),
  ['beauty', '<p class="section-body">Våra frisörer</p>', /hair salon words/],
  ['beauty', '<p class="section-body">Klippning</p>', /hair salon words/],
  ['salon', '<p class="section-body">Boka via bokning online</p>', /still stands in a demo without a booking page/],
  ['barber', '<p class="service-name">Färgning</p>', /salon colouring/],
];
test('a template leftover still stops the demo, whatever the company text says', () => {
  for (const [kind, add, why] of LEFT) {
    const tpl = inject(tplOf(kind), '</main>', add);
    for (const o of [{}, { name: 'Norrbergs Frisör & Klippning AB', street: 'Frisörvägen 2', city: 'Björkvik' }]) {
      for (const phone of [{ phone: '+46705550103' }, { phone: null }]) {
        const row = base(kind, { ...o, ...phone });
        assert.throws(() => demo.renderDemoFor(tpl, row), why, `${kind} + ${add} (${o.name || 'plain'}): leftover not caught`);
      }
    }
    if (!/still stands/.test(String(why))) {   // the page renderers' own guards, also when called on their own
      const one = demo.TEMPLATE_FOR_KIND[kind] ? demo.renderTradesDemo : demo.renderDemo;
      assert.throws(() => one(tpl, base(kind)), why, `${kind} + ${add}: ${one.name} misses the leftover`);
    }
  }
  // delivery (ew-deliver.mjs) still gets the page renderers' guards
  assert.throws(() => demo.renderDemoFor(inject(tplOf('trades'), '</main>', '<p>Norrbergs</p>'), base('trades', { delivery: true })), /invented sample facts/);
});

test('the guard page takes the same branch as the real one (barber, nails, beauty, booking page, phone)', () => {
  const rows = [
    base('salon', { name: 'Kalles Barbershop AB' }), base('beauty', { name: 'Gävle Nails AB' }), base('beauty', { name: 'Hudvård AB' }),
    base('salon', { website: 'https://www.bokadirekt.se/places/prov-ab-12345' }), base('salon', { phone: '+46705550103' }),
  ];
  for (const row of rows) {
    const h = demo.renderDemoFor(tplOf(row.kind), row);
    assert.ok(h.includes('<title>Förslag — '), JSON.stringify(row));
  }
  // a booking page stays the salon's link; with a leftover "bokning online" the check runs only without one (as before)
  const book = demo.renderDemoFor(tplOf('salon'), rows[3]);
  assert.ok(book.includes('href="https://www.bokadirekt.se/places/prov-ab-12345"'), 'booking link');
});
