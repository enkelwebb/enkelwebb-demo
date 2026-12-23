// EW-BARBER-WORD (release walk 2, 2026-12-23): the order form opened from a barber demo (?tjanster=barber) said
// "Lägg till salongens frisörer" and "+ Lägg till frisör". The barber demo itself never says frisör or salong, so the team
// step now says "barberarna" / "+ Lägg till barberare". Hair salons keep frisörer; beauty and nails keep "medarbetare".
// Runs the form's own start-up code (DOMContentLoaded) on a small fake DOM. Run: node --test tests/barber-form.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const FORM = path.join(__dirname, '..', 'enkel-webb-formular.html');

// The words the customer sees in the team step after the page has started, for one ?query
function teamStep(search) {
  const html = fs.readFileSync(FORM, 'utf8');
  const nodes = new Map();
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, { id, value: '', checked: false, disabled: false, style: {}, dataset: {}, textContent: '', innerHTML: '',
      addEventListener() {}, removeAttribute() {}, classList: { toggle() {}, add() {}, remove() {} } });
    return nodes.get(id);
  };
  // the team note and button start with the words written in the markup
  for (const id of ['team-note', 'team-add']) {
    const m = html.match(new RegExp(`<[a-z]+\\b[^>]*\\bid="${id}"[^>]*>([^<]*)<`));
    assert.ok(m, `the form has #${id}`);
    el(id).textContent = m[1];
  }
  let ready = null;
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location: { search },
    setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {}, textContent: '' }), querySelectorAll: () => [], querySelector: () => null,
      addEventListener(e, fn) { if (e === 'DOMContentLoaded') ready = fn; } },
    window: { addEventListener() {}, scrollTo() {}, location: { search } }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx, { filename: 'enkel-webb-formular.html' });
  assert.equal(typeof ready, 'function', 'the form starts on DOMContentLoaded');
  // the parts that draw rows and the preview are tested elsewhere; here only the words matter
  const services = [];
  ctx.addService = n => services.push(n);
  for (const fn of ['applyTrade', 'buildHours', 'startDraft', 'setupChecks', 'updatePreview', 'updatePreviewSvcs', 'syncPreview', 'syncState'])
    ctx[fn] = () => {};
  ready();
  return { note: el('team-note').textContent, add: el('team-add').textContent, services };
}

test('barber form: the team step says barberare, no frisör', () => {
  const t = teamStep('?paket=grund&tjanster=barber');
  assert.deepEqual(t.services, ['Herrklippning', 'Fade', 'Skägg'], 'it is the barber branch');
  assert.ok(t.note.startsWith('Lägg till barberarna. Namn och roll räcker.'), t.note);
  assert.equal(t.add, '+ Lägg till barberare');
  assert.doesNotMatch(t.note + t.add, /frisör|salong/i);
});

test('hair salon form keeps frisörer; beauty and nails keep medarbetare', () => {
  const salon = teamStep('?paket=grund');
  assert.deepEqual(salon.services, ['Klippning', 'Färgning', 'Klippning & Färg']);
  assert.ok(salon.note.startsWith('Lägg till salongens frisörer. Namn och roll räcker.'), salon.note);
  assert.equal(salon.add, '+ Lägg till frisör');
  for (const kind of ['beauty', 'nails']) {
    const t = teamStep('?tjanster=' + kind);
    assert.ok(t.note.startsWith('Lägg till de som jobbar hos er. Namn och roll räcker.'), kind + ': ' + t.note);
    assert.equal(t.add, '+ Lägg till medarbetare', kind);
  }
});
