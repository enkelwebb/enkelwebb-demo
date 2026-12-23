// EW-DEMO-WALK-EL (owner walk of electrician demos, 2026-12-23).
// 1. The order form opened from a trades demo preselected the colour "Svart & guld" with a black and gold swatch, and the
//    customer's receipt said "Färg: Svart & guld". The page they get with that choice is the demo's navy and yellow
//    (ew-design.mjs TRADE_THEMES dark_gold), so the copy they keep named a look they will not get. In trades mode, with the
//    default dark style, the gold option is now named and shown as the demo's colours. Salons keep "Svart & guld".
// 2. "Öppna i Google Maps" under the map button was a 17 px high text link on phones; the trades and salon templates now
//    give it a 44 px tap height like the other buttons.
// Runs the forms' own scripts on a small fake DOM (same harness as tests/form-preview.test.cjs).
// Run: node --test tests/walk-el.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
const FORMS = ['enkel-webb-formular-public.html', 'enkel-webb-formular.html'];

function load(file, search = '', stil = 'dark') {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  const nodes = new Map();
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, { id, value: '', checked: false, disabled: false, style: {}, dataset: {}, textContent: '', innerHTML: '',
      addEventListener() {}, removeAttribute() {}, classList: { toggle() {}, add() {}, remove() {} } });
    return nodes.get(id);
  };
  const checked = { stil, farg: 'gold', font: 'modern' };
  const querySelector = sel => {
    const m = sel.match(/^input\[name="(stil|farg|font)"\]:checked$/);
    return m ? { value: checked[m[1]] } : null;
  };
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location: { search },
    setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {}, textContent: '' }), querySelectorAll: () => [], querySelector, addEventListener() {} },
    window: { addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx, { filename: file });
  return { ctx, el, html };
}

for (const file of FORMS) {
  test(file + ': the gold colour option is inside its label with named parts (the receipt reads the label)', () => {
    const { html } = load(file);
    const label = (html.match(/<label for="farg3">[\s\S]*?<\/label>/) || [])[0] || '';
    assert.match(label, /id="farg3-swatch"/, 'swatch has an id');
    assert.match(label, /<span id="farg3-name">Svart &amp; guld<\/span>/, 'name in a span, salon text by default');
  });

  for (const b of ['el', 'vvs', 'maleri']) {
    test(file + `: ?bransch=${b} names the default colour as the demo's navy and yellow`, () => {
      const { ctx, el } = load(file, '?bransch=' + b);
      ctx.updatePreview();
      assert.match(el('farg3-name').textContent, /^Mörkblå & gul/, 'trades name: ' + el('farg3-name').textContent);
      assert.ok(el('farg3-swatch').style.background.includes('#142B3B') && el('farg3-swatch').style.background.includes('#FFCF32'),
        'navy and yellow swatch: ' + el('farg3-swatch').style.background);
    });
  }

  test(file + ': trades with a light style keep "Svart & guld" (that choice gives the dark and gold pair)', () => {
    const { ctx, el } = load(file, '?bransch=el', 'light');
    el('farg3-name').textContent = 'Mörkblå & gul, som förslaget';
    ctx.updatePreview();
    assert.equal(el('farg3-name').textContent, 'Svart & guld');
    assert.ok(!el('farg3-swatch').style.background.includes('#FFCF32'), 'no yellow swatch');
  });

  test(file + ': salons are not touched', () => {
    const { ctx, el } = load(file);
    ctx.updatePreview();
    assert.equal(el('farg3-name').textContent, '', 'salon label text left as written in the HTML');
    assert.equal(el('farg3-swatch').style.background, undefined, 'salon swatch left as written');
  });
}

for (const tpl of ['mall3.html', 'mall3-vvs.html', 'mall3-maleri.html', 'mall2.html']) {
  test(tpl + ': "Öppna i Google Maps" gets a 44 px tap height', () => {
    const html = fs.readFileSync(path.join(root, tpl), 'utf8');
    assert.match(html, /Öppna i Google Maps<\/a>/, 'link present');
    const rule = (html.match(/\.map-ask-note a\s*\{[^}]*\}/) || [])[0] || '';
    assert.match(rule, /min-height:\s*44px/, 'rule: ' + rule);
    assert.match(rule, /display:\s*inline-(flex|block)/, 'min-height needs a box: ' + rule);
  });
}
