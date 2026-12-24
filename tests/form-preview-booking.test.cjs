// EW-BOOKING-TRUE-b (2026-12-23, legal row 22): the order forms' live preview said "Enkel och snabb bokning online via
// Bokadirekt" and "Boka via Bokadirekt" whatever booking link the customer typed, or none. It now shows what the delivered
// page will say (scripts/ew-deliver.mjs in the vault): a Bokadirekt page keeps the words, another booking page gets words
// that name no service, no page gets the phone (or e-mail) wording. Trades keep their quote box. The salon package card
// promises a button to their own booking page, not to Bokadirekt. Run: node --test tests/form-preview-booking.test.cjs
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

const BD = ['Enkel och snabb bokning online via Bokadirekt.', 'Boka via Bokadirekt →'];
const OTHER = ['Enkel och snabb bokning online.', 'Boka tid →'];   // "Boka tid" since EW-DEMO-COLDREV-LOWS (was "Boka online")
const CALL = ['Ring oss så hittar vi en tid som passar dig.', 'Ring och boka →'];
const MAIL = ['Mejla oss så hittar vi en tid som passar dig.', 'Mejla och boka →'];

for (const file of FORMS) {
  test(file + ': the booking preview follows the typed booking link', () => {
    const { ctx, el } = load(file);
    for (const [link, tel, mail, want] of [
      ['https://www.bokadirekt.se/places/provsalongen-1', '070-123 45 67', '', BD],
      ['bokadirekt.se/places/provsalongen-1', '', '', BD],                     // still typing, before https:// is added
      ['https://bokadirekt.se/places/x', '', 'a@b.se', BD],
      ['https://www.timma.se/provsalongen', '070-123 45 67', '', OTHER],
      ['https://provsalongen.fresha.com/', '', '', OTHER],
      ['https://www.bokadirekt.se.example.com/x', '', '', OTHER],              // not Bokadirekt, only looks like it
      ['', '070-123 45 67', 'a@b.se', CALL],
      ['', '', 'a@b.se', MAIL],
      ['', '', '', CALL],
      ['inte en länk', '070-123 45 67', '', CALL],
    ]) {
      el('f-bokning').value = link; el('f-telefon').value = tel; el('f-epost').value = mail;
      ctx.syncPreview();
      assert.deepEqual([el('p-booking-sub').textContent, el('p-booking-btn').textContent], want, JSON.stringify([link, tel, mail]));
    }
  });

  test(file + ': the markup starts with the no-link words and the package card names no booking service', () => {
    const { html } = load(file);
    const sub = html.match(/id="p-booking-sub">([^<]*)</)[1], btn = html.match(/id="p-booking-btn">([^<]*)</)[1];
    assert.deepEqual([sub, btn], CALL, 'an empty form shows what an order without a link gets');
    const card = html.match(/<label for="pkg1">[\s\S]*?<\/label>/)[0];
    assert.ok(!card.includes('Bokadirekt'), 'Grund card: ' + (card.match(/<li>[^<]*Bokadirekt[^<]*<\/li>/) || [''])[0]);
    assert.match(card, /<li>Bokningsknapp till din bokningssida<\/li>/);
  });

  test(file + ': a trades firm keeps its quote box in the preview', () => {
    const { ctx, el } = load(file, '?bransch=el');
    el('p-booking-sub').textContent = 'offert-ruta'; el('p-booking-btn').textContent = 'offert-knapp';
    el('f-bokning').value = ''; el('f-telefon').value = '070-123 45 67';
    ctx.syncPreview();
    assert.deepEqual([el('p-booking-sub').textContent, el('p-booking-btn').textContent], ['offert-ruta', 'offert-knapp']);
  });
}
