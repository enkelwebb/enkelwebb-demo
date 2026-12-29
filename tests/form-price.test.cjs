// EW-FORM-PRICE-QUIRKS (Atlas, 2026-12-25, from the real-browser check EW-FORM-REDOS-BROWSER): four old faults in the
// order forms' service prices, the same on main and on the release:
//   1. a price ending in a space ('99 kr ', ' 450  kr ') showed '99 kr kr' in the preview;
//   2. a price that is not a number got ' kr' added in the preview ('gratis kr', 'kr 450 kr');
//   3. 'från 300 kr' lost its 'kr' in the field after focus + blur (became 'från 300');
//   4. the preview did not follow the price field (not on typing, not on blur), only the next edit of the service name.
// The rule now: a plain number ('450', '1 200', '450,5', with or without its 'kr') reads 'N kr' and loses the 'kr' only
// while it is edited; any other price stays as the customer wrote it, trimmed, never with an added or doubled 'kr'.
// Runs the forms' own scripts on a small fake DOM (as tests/form-hours.test.cjs). Run: node --test tests/form-price.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
const FORMS = ['enkel-webb-formular-public.html', 'enkel-webb-formular.html'];

// One form with one service row ('Klippning', price field, time select) and the preview's service list
function form(file) {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  const nodes = new Map(), shown = [];
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, { id, value: '', checked: false, disabled: false, style: {}, dataset: {}, textContent: '', innerHTML: '',
      addEventListener() {}, removeAttribute() {}, appendChild(c) { if (id === 'p-svcs') shown.push(c); }, classList: { toggle() {}, add() {}, remove() {} } });
    return nodes.get(id);
  };
  const name = { value: 'Klippning' }, price = { value: '' }, time = { value: '' };
  const row = { querySelector: s => (s.startsWith('select') ? time : name), querySelectorAll: () => [name, price] };
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location: { search: '' },
    setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {}, textContent: '', innerHTML: '' }),
      querySelectorAll: s => (s === '.svc-row' ? [row] : []), querySelector: () => null, addEventListener() {} },
    window: { addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx, { filename: file });
  // the price the preview shows (the text of .mini-svc-price), or null when there is no service card
  const preview = () => {
    el('p-svcs').innerHTML = ''; // updatePreviewSvcs clears it; keep only what it adds next
    const last = shown[shown.length - 1];
    if (!last) return null;
    const m = last.innerHTML.match(/<div class="mini-svc-price"[^>]*>([^<]*)<\/div>/);
    assert.ok(m, 'the service card has a price line');
    return m[1].replace(/&amp;/g, '&');
  };
  const p = {
    html, price,
    focus() { ctx.priceFocus(price); return price.value; },
    blur() { const n = shown.length; ctx.priceBlur(price); p.blurDrew = shown.length > n; return price.value; },
    redraw() { ctx.updatePreviewSvcs(); return preview(); },
    preview, shown,
  };
  return p;
}

// [what the customer types, the field after blur, the field after focus again, the preview]
const CASES = [
  ['450', '450 kr', '450', '450 kr'],
  ['450 kr', '450 kr', '450', '450 kr'],
  ['450kr', '450 kr', '450', '450 kr'],
  ['450 KR', '450 kr', '450', '450 kr'],
  ['1 200', '1 200 kr', '1 200', '1 200 kr'],
  ['1 200 kr', '1 200 kr', '1 200', '1 200 kr'],
  ['450,5', '450,5 kr', '450,5', '450,5 kr'],
  ['1 200,50 kr', '1 200,50 kr', '1 200,50', '1 200,50 kr'],
  // fault 1: a space after the kr
  ['99 kr ', '99 kr', '99', '99 kr'],
  [' 450  kr ', '450 kr', '450', '450 kr'],
  ['450 kr\t', '450 kr', '450', '450 kr'],
  // fault 2: text prices get no kr added
  ['gratis', 'gratis', 'gratis', 'gratis'],
  ['kr 450', 'kr 450', 'kr 450', 'kr 450'],
  ['kr', 'kr', 'kr', 'kr'],
  ['Ring för pris', 'Ring för pris', 'Ring för pris', 'Ring för pris'],
  // fault 3: a text price keeps its own kr through focus + blur
  ['från 300 kr', 'från 300 kr', 'från 300 kr', 'från 300 kr'],
  ['ca 500 kr', 'ca 500 kr', 'ca 500 kr', 'ca 500 kr'],
  ['ca 500kr', 'ca 500kr', 'ca 500kr', 'ca 500kr'],
  ['  från 300 kr  ', 'från 300 kr', 'från 300 kr', 'från 300 kr'],
  ['kr 450 kr', 'kr 450 kr', 'kr 450 kr', 'kr 450 kr'],
  ['450 krkr', '450 krkr', '450 krkr', '450 krkr'],
  // empty
  ['', '', '', ''],
  ['   ', '', '', ''],
];

for (const file of FORMS) {
  for (const [typed, blurred, refocused, shownPrice] of CASES) {
    test(`${file}: price ${JSON.stringify(typed)} -> field ${JSON.stringify(blurred)}, preview ${JSON.stringify(shownPrice)}`, () => {
      const f = form(file);
      f.price.value = typed;
      assert.equal(f.redraw(), shownPrice, 'preview while typed (before blur)');
      assert.equal(f.blur(), blurred, 'field after blur');
      assert.equal(f.preview(), shownPrice, 'preview after blur');
      assert.equal(f.focus(), refocused, 'field after focus again');
      assert.equal(f.blur(), blurred, 'field after the second blur');
      assert.equal(f.focus(), refocused, 'focus + blur round trip is stable');
      assert.equal(f.redraw(), shownPrice, 'preview while focused');
    });
  }

  test(`${file}: the preview never shows a doubled or added kr`, () => {
    const f = form(file);
    for (const [typed] of CASES) {
      f.price.value = typed;
      const shown = f.redraw();
      if (!/kr\s*kr\s*$/i.test(typed)) assert.doesNotMatch(shown, /kr\s*kr\s*$/i, JSON.stringify(typed));
      if (!/kr\s*$/i.test(typed) && !/^[\d\s,]+$/.test(typed.trim())) assert.doesNotMatch(shown, /kr$/i, 'added kr: ' + JSON.stringify(typed));
    }
  });

  // fault 4
  test(`${file}: the preview follows the price field on blur and while typing`, () => {
    const f = form(file);
    f.price.value = '350 kr';
    assert.equal(f.redraw(), '350 kr');
    f.price.value = '400';                       // typed, nothing else edited
    f.blur();
    assert.ok(f.blurDrew, 'priceBlur redraws the preview');
    assert.equal(f.preview(), '400 kr', 'the preview shows the new price after blur');
    const field = f.html.match(/<input aria-label="Pris för tjänst \$\{id\}"[^>]*>/);
    assert.ok(field, 'the price field markup is there');
    assert.match(field[0], /\boninput="updatePreviewSvcs\(\)"/, 'typing in the price field redraws the preview');
    assert.match(field[0], /\bonfocus="priceFocus\(this\)"/);
    assert.match(field[0], /\bonblur="priceBlur\(this\)"/);
    assert.match(field[0], /placeholder="Pris"/, 'Swedish UI text unchanged');
  });
}
