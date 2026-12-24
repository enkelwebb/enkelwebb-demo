// EW-DEMO-WALK (2026-12-24): a salon demo whose booking buttons go to the salon's own Bokadirekt page sent the owner to an
// order form with "Länk till din bokningssida" empty, so the owner had to find and paste the link the demo already showed
// (and a page ordered without it gets no booking button). The order link now carries it (?bokning=) and the personal order
// form fills it in: only an https Bokadirekt page (the demo's own rule, bookingUrl), never for trades (the field is "Område").
// Run: node --test tests/demo-booking-prefill.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { orderLink, renderDemo } from '../src/demo.js';

const BD = 'https://www.bokadirekt.se/places/salong-test-12345';
const param = link => new URL(link.replace(/&amp;/g, '&'), 'https://enkelwebben.se').searchParams.get('bokning');

test('order link carries the salon booking page the demo links', () => {
  assert.equal(param(orderLink({ name: 'Salong Test AB', kind: 'salon', website: BD })), BD);
  assert.equal(param(orderLink({ name: 'Hud Test AB', kind: 'beauty', website: BD })), BD, 'beauty too');
  assert.equal(param(orderLink({ name: 'Test Barber AB', kind: 'salon', website: BD })), BD, 'barber too');
});

test('order link leaves out anything the demo would not link as a booking page', () => {
  for (const website of [null, '', 'https://www.salongtest.se', 'http://www.bokadirekt.se/places/x', 'https://www.bokadirekt.se/', 'not a url'])
    assert.equal(param(orderLink({ name: 'Salong Test AB', kind: 'salon', website })), null, String(website));
  for (const kind of ['trades', 'plumbing', 'painting'])
    assert.equal(param(orderLink({ name: 'Firma Test AB', kind, website: BD })), null, kind + ': the field is "Område ni jobbar i"');
});

test('the demo banner order link has the booking page', () => {
  const mall1 = readFileSync(new URL('../mall1.html', import.meta.url), 'utf8');
  const h = renderDemo(mall1, { name: 'Salong Test AB', city: 'Gävle', kind: 'salon', website: BD, slug: 'salong-test-ab' });
  const m = h.match(/<div class="demo-banner">.*?href="([^"]*enkel-webb-formular[^"]*)"/);
  assert.ok(m, 'order link in the banner');
  assert.equal(param(m[1]), BD);
  const none = renderDemo(mall1, { name: 'Salong Test AB', city: 'Gävle', kind: 'salon', slug: 'salong-test-ab' }).match(/<div class="demo-banner">.*?href="([^"]*enkel-webb-formular[^"]*)"/);
  assert.equal(param(none[1]), null, 'no booking page, no parameter');
});

// The personal order form (the one demos link to), its own scripts on a small fake DOM
function form(search) {
  const html = readFileSync(new URL('../enkel-webb-formular.html', import.meta.url), 'utf8');
  const location = { search };
  const nodes = new Map();
  const el = id => { if (!nodes.has(id)) nodes.set(id, { id, value: '', style: {}, dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, removeAttribute() {} }); return nodes.get(id); };
  let ready = null;
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location, setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {} }), querySelectorAll: () => [], querySelector: () => null,
      addEventListener(type, fn) { if (type === 'DOMContentLoaded') ready = fn; } },
    window: { location, addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx);
  return { ctx, el, ready, html };
}

test('order form reads ?bokning= only as an https Bokadirekt page, never for trades', () => {
  assert.equal(typeof form('').ctx.bookingParam, 'function', 'form has bookingParam()');
  assert.equal(form('?bokning=' + encodeURIComponent(BD)).ctx.bookingParam(), BD);
  for (const bad of ['https://evil.example/book', 'http://www.bokadirekt.se/places/x', 'https://www.bokadirekt.se/', 'javascript:alert(1)', 'https://user:pw@www.bokadirekt.se/places/x', 'x'])
    assert.equal(form('?bokning=' + encodeURIComponent(bad)).ctx.bookingParam(), '', bad);
  assert.equal(form('?bransch=el&bokning=' + encodeURIComponent(BD)).ctx.bookingParam(), '', 'trades: field is the work area');
});

test('order form fills the booking field from the link when the page loads', () => {
  const { html } = form('');
  const start = html.indexOf("document.addEventListener('DOMContentLoaded'");
  const body = html.slice(start, html.indexOf('buildHours();', start));
  assert.ok(start > 0 && body.length > 100, 'found the page-load prefill');
  assert.match(body, /bookingParam\(\)/, 'prefill calls bookingParam()');
  assert.match(body, /getElementById\('f-bokning'\)\.value\s*=/, 'and writes the booking field');
});
