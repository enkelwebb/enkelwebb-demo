// EW-PRICE-ONE-RULE (Atlas, 2026-12-25, from the cold review coldrev-2026-12-25 LOW 1 + LOW 2): one price rule for the order
// form's field and preview, the confirmation table the customer gets after sending, and the delivered page
// (vault scripts/ew-deliver.mjs; the vault's projects/enkelwebben/price-one-rule.test.mjs runs all three against each other).
// The rule: a plain Swedish number (digits in one run or in groups of three, optional ',decimals', with or without its kr)
// reads 'N kr' with the whole kronor in groups of three; anything else stays as written, trimmed.
// Before: plainPrice used isNaN, so 'Infinity', '1e3', '0x10' and '1,' got ' kr'; and the confirmation table printed the
// field as sent, so '450,5' sent with Enter while the field still had focus read '450,5 kr' in the preview but '450,5' there.
// Runs the forms' own scripts on a small fake DOM (as tests/form-price.test.cjs). Run: node --test tests/price-one-rule.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
const FORMS = ['enkel-webb-formular-public.html', 'enkel-webb-formular.html'];

// [what the customer types, what every place shows]
const CASES = [
  ['450', '450 kr'],
  ['450,5', '450,5 kr'],
  ['1 200', '1 200 kr'],
  [' 300 ', '300 kr'],
  ['gratis', 'gratis'],
  ['från 300 kr', 'från 300 kr'],
  ['Infinity', 'Infinity'],
  ['1e3', '1e3'],
  ['0x10', '0x10'],
  ['1,', '1,'],
  ['', ''],
  // more plain numbers
  ['450 kr', '450 kr'], ['450kr', '450 kr'], ['450 KR', '450 kr'], ['99 kr ', '99 kr'],
  ['1200', '1 200 kr'], ['1234567', '1 234 567 kr'], ['1 234 567', '1 234 567 kr'], ['1  200', '1 200 kr'], ['1 200', '1 200 kr'],
  ['1 200,50 kr', '1 200,50 kr'], ['12000,5', '12 000,5 kr'], ['0', '0 kr'], ['0,5', '0,5 kr'],
  // more text, kept as written
  ['ca 500 kr', 'ca 500 kr'], ['kr 450', 'kr 450'], ['kr', 'kr'], ['Ring för pris', 'Ring för pris'], ['   ', ''],
  ['12 34', '12 34'], ['1 2000', '1 2000'], ['0450', '0450'], ['1.5', '1.5'], ['1.200', '1.200'], ['-50', '-50'], ['+50', '+50'],
  ['1,5,5', '1,5,5'], [',5', ',5'], ['450:-', '450:-'], ['300-500', '300-500'], ['NaN', 'NaN'], ['-Infinity', '-Infinity'],
  ['1e3 kr', '1e3 kr'], ['0x10 kr', '0x10 kr'], ['0b11', '0b11'], ['１２３', '１２３'], ['450 kr kr', '450 kr kr'],
];

function load(file) {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  const legal = { innerText: 'Villkor\n\nText', textContent: '' };
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location: { search: '' },
    setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: () => ({ value: '', checked: false, style: {}, dataset: {}, textContent: '', innerHTML: '',
      addEventListener() {}, removeAttribute() {}, appendChild() {}, classList: { toggle() {}, add() {}, remove() {} } }),
      createElement: () => ({ style: {}, textContent: '', innerHTML: '' }),
      querySelectorAll: () => [], querySelector: s => (s === '.legal-text' ? legal : null), addEventListener() {} },
    window: { addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx, { filename: file });
  return { html, ctx };
}
// The confirmation table's 'Tjänster och priser' row for one service with this price (and no time)
function receiptPrice(ctx, price) {
  const fields = [['tjanst_1', 'Klippning'], ['pris_1', price], ['tid_1', '']];
  const payload = { get: k => (fields.find(([n]) => n === k) || [])[1] ?? null, entries: () => fields[Symbol.iterator]() };
  const sec = ctx.receiptSections(payload).find(s => /^Tjänster/.test(s.title));
  assert.ok(sec, 'the confirmation has a service section');
  return sec.rows[0][1];
}

for (const file of FORMS) {
  const { ctx } = load(file);
  for (const [typed, want] of CASES) {
    test(`${file}: ${JSON.stringify(typed)} reads ${JSON.stringify(want)} in the preview and on the confirmation`, () => {
      assert.equal(ctx.priceText(typed), want, 'preview (priceText)');
      const field = { value: typed };
      ctx.priceBlur(field);
      assert.equal(field.value, want, 'field after blur');
      const focused = { value: typed };
      ctx.priceFocus(focused);                     // sent with Enter while the field has focus
      assert.equal(receiptPrice(ctx, focused.value), want, 'confirmation, sent while the field had focus');
      assert.equal(receiptPrice(ctx, field.value), want, 'confirmation, sent after blur');
      assert.equal(receiptPrice(ctx, typed), want, 'confirmation, the field as typed');
      assert.equal(ctx.priceText(want), want, 'the rule gives the same text again');
    });
  }
}

test('both forms carry the same plainPrice, priceText and dropKr, byte for byte', () => {
  const fn = (html, name) => {
    const m = html.match(new RegExp('\\n(function ' + name + '\\([\\s\\S]*?\\n\\})'));
    assert.ok(m, name + ' is there');
    return m[1].replace(/\r\n/g, '\n');
  };
  const [a, b] = FORMS.map(f => fs.readFileSync(path.join(root, f), 'utf8'));
  for (const name of ['dropKr', 'plainPrice', 'priceText', 'priceFocus', 'priceBlur']) assert.equal(fn(a, name), fn(b, name), name);
  assert.doesNotMatch(fn(a, 'plainPrice'), /isNaN/, 'no isNaN: it lets Infinity, 1e3 and 0x10 through');
});

test('a long digit run is still fast', () => {
  const { ctx } = load(FORMS[0]);
  for (const v of ['1'.repeat(40000), '1'.repeat(40000) + 'a', '1 '.repeat(20000) + 'x', '1' + ' 000'.repeat(10000) + ',']) {
    const t = process.hrtime.bigint();
    ctx.priceText(v);
    assert.ok(Number(process.hrtime.bigint() - t) / 1e6 < 50, 'slow at ' + v.length + ' chars');
  }
});
