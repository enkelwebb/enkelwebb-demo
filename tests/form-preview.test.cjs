// W54b (customer walk W54, 2026-12-22): the order forms' live preview (desktop, right-hand panel) said "Est. 2012 · Karlstad"
// and "sedan 2012" about the customer's own company. It now shows only what the customer typed: the town from the address
// field, or nothing. With ?bransch= the preview uses the trades template's colours and photo (as ew-design.mjs delivers it).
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
  test(file + ': the preview markup and script invent no year or town', () => {
    const { html } = load(file);
    const panel = html.slice(html.indexOf('id="preview-panel"'), html.indexOf('<!-- /page-layout -->'));
    assert.ok(panel.length > 500, 'found the preview panel');
    for (const bad of ['2012', 'Karlstad', 'Storgatan 22', 'Est.']) assert.ok(!panel.includes(bad), 'preview markup says ' + bad);
    const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
    for (const bad of ['Karlstad', 'sedan 2012', 'Est. 2012']) assert.ok(!scripts.includes(bad), 'script writes ' + bad);
  });

  test(file + ': the preview tag shows the town from the address, or nothing', () => {
    const { ctx, el } = load(file);
    for (const [adress, town] of [['Kungsgatan 3, 461 30 Trollhättan', 'Trollhättan'], ['Kungsgatan 3, 46130 Trollhättan', 'Trollhättan'],
      ['Drottninggatan 5, Uppsala', 'Uppsala'], ['Kungsgatan 3 461 30 Ödeshög', 'Ödeshög'], ['Kungsgatan 3', ''], ['', ''], ['Box 12, 461 30', '']]) {
      el('f-adress').value = adress;
      ctx.syncPreview();
      assert.equal(el('p-tag').textContent, town, JSON.stringify(adress));
    }
    el('f-adress').value = '';
    ctx.syncPreview();
    assert.ok(!/Karlstad|Storgatan/.test(el('p-iv1').innerHTML), 'empty address shows no made-up street: ' + el('p-iv1').innerHTML);
  });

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
