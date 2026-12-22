// W54b (customer walk W54, 2026-12-22): with ?bransch= the order forms' live preview uses the trades template's colours and
// photo (as ew-design.mjs delivers the page), not the salon look; and the private form has W56's order note too.
// The preview's facts (no made-up year or town): tests/form-preview-facts.test.cjs.
// Runs the forms' own scripts on a small fake DOM. Run: node --test tests/form-preview.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
const FORMS = ['enkel-webb-formular-public.html', 'enkel-webb-formular.html'];

function load(file, search = '') {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  const nodes = new Map();
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, { id, value: '', checked: false, disabled: false, style: {}, dataset: {}, textContent: '', innerHTML: '',
      addEventListener() {}, removeAttribute() {}, classList: { toggle() {}, add() {}, remove() {} } });
    return nodes.get(id);
  };
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location: { search },
    setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {}, textContent: '' }), querySelectorAll: () => [], querySelector: () => null, addEventListener() {} },
    window: { addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx, { filename: file });
  return { ctx, el, html };
}

for (const file of FORMS) {
  test(file + ': ?bransch=el previews the trades look, not the salon one', () => {
    const { ctx, el } = load(file, '?bransch=el');
    ctx.updatePreview();
    assert.equal(el('p-nav').style.background, '#142B3B', 'navy like mall3');
    assert.equal(el('p-navbtn').style.background, '#FFCF32', 'yellow button like mall3');
    assert.ok(el('p-hero').style.background.includes('img/electrician-') && !/salon/.test(el('p-hero').style.background), 'electrician photo in the hero');
    const salon = load(file);
    salon.ctx.updatePreview();
    assert.ok(/salon/.test(salon.el('p-hero').style.background), 'salons keep the salon photo');
  });
}

test('the private form has the same order note as the public one (W56)', () => {
  const note = f => (fs.readFileSync(path.join(root, f), 'utf8').match(/<p class="order-note">.*<\/p>/) || [])[0];
  assert.ok(note(FORMS[0]) && note(FORMS[0]).includes('Beställningen blir bindande'), 'public note');
  assert.equal(note(FORMS[1]), note(FORMS[0]), 'private note is the same');
  const priv = fs.readFileSync(path.join(root, FORMS[1]), 'utf8');
  assert.ok(priv.includes(".form-title, .form-subtitle, .order-note, .req-note')"), 'the note hides with the thank-you');
  assert.ok(/\.order-note\{/.test(priv), 'note has its style');
});
