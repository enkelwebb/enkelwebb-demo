// EW-LOWS-REV2323 (2026-12-25): three LOWs from the cold review of the booking-link cap (6ec9851).
// 1. (vault ew-deliver.mjs) an http link is measured as the https address it becomes.
// 2. The 500-character cap is on the address as it is linked (u.href), not only on the typed text: "å", "ä" and "ö" are
//    %-encoded in a link (6 characters each), so a 140-character link with å can be a 640-character href. The demo
//    (src/demo.js bookingHost), the order forms (bookingHost, linkProblem, ?bokning= prefill) and the Worker treat such
//    a link as too long, like ew-deliver.mjs bookingHref.
// 3. The Worker's cap checked the field name 'bokningslank' exactly, but FIELD_NAME takes any case: 'Bokningslank' or
//    'BOKNINGSLANK' in a hand-made post slipped past the cap. Now any case is capped.
// Run: node --test tests/lows-rev2323.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as ORD from '../src/orders.js';
import { bookingHost, bookingUrl } from '../src/demo.js';

const BASE = 'https://www.bokadirekt.se/places/salong-test-12345';
const sized = n => BASE + '?' + 'x'.repeat(n - BASE.length - 1);
const LONG = sized(501), MAX = sized(500);
const AO = 'https://www.bokadirekt.se/places/salong-' + 'å'.repeat(100);        // 140 typed, 640 as a link
const SHORT_AO = 'https://www.bokadirekt.se/places/frisor-asa-12345'.replace('frisor-asa', 'frisör-åsa');   // short with å: fine
const consent = { villkor_godkanda: 'ja', bestallning_bekraftad: 'ja', gdpr_godkand: 'ja' };
const order = extra => new URLSearchParams({ foretagsnamn: 'Salong Test AB', epost: 'info@test.se', ...consent, ...extra }).toString();

test('sizes are what the test says', () => {
  assert.equal(LONG.length, 501); assert.equal(MAX.length, 500);
  assert.equal(AO.length, 140); assert.equal(new URL(AO).href.length, 640);
  assert.ok(new URL(SHORT_AO).href.length < 100);
});

test('the Worker caps the booking link whatever case its field name has', () => {
  for (const k of ['Bokningslank', 'BOKNINGSLANK', 'bokningsLank']) {
    const r = ORD.parseOrder(order({ [k]: LONG }));
    assert.equal(r.status, 400, k + ': refused');
    assert.match(r.error, /för lång/);
    assert.ok(ORD.parseOrder(order({ [k]: MAX })).order, k + ': 500 characters are fine');
  }
});

test('the Worker measures the link as linked: å/ä/ö %-encoded past 500 is too long', () => {
  assert.equal(ORD.parseOrder(order({ bokningslank: AO })).status, 400);
  assert.ok(ORD.parseOrder(order({ bokningslank: SHORT_AO })).order, 'a short link with å is fine');
  assert.ok(ORD.parseOrder(order({ bokningslank: 'min bokning ' + 'å'.repeat(60) })).order, 'text that is no link: its own length counts');
});

test('the demo links no booking page whose address is over 500 characters as a link', () => {
  assert.equal(bookingHost(AO), null);
  assert.equal(bookingUrl(SHORT_AO), new URL(SHORT_AO).href, 'control: a short link with å is linked');
  assert.equal(bookingUrl(MAX), MAX, 'control: 500 is fine');
});

// The order forms' own scripts on a small fake DOM (as tests/demo-lows.test.mjs)
function form(file, search = '') {
  const html = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const location = { search };
  const nodes = new Map();
  const el = id => { if (!nodes.has(id)) nodes.set(id, { id, value: '', style: {}, dataset: {}, textContent: '', classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, removeAttribute() {} }); return nodes.get(id); };
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location, setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {} }), querySelectorAll: () => [], querySelector: () => null, addEventListener() {} },
    window: { location, addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx);
  return { ctx, html };
}

for (const file of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
  test(file + ': a link over 500 characters as a link gets the "too long" message and no button', () => {
    const { ctx } = form(file);
    assert.equal(ctx.bookingHost(AO), '', 'preview: no button');
    assert.match(ctx.linkProblem(AO), /för lång.*500 tecken/);
    assert.equal(ctx.bookingHost(SHORT_AO), 'www.bokadirekt.se', 'control: short link with å');
    assert.equal(ctx.linkProblem(SHORT_AO), '');
    assert.equal(ctx.linkProblem(MAX), '', 'control: 500 is fine');
  });
}

test('the personal form does not prefill a link over 500 characters as a link', () => {
  assert.equal(form('enkel-webb-formular.html', '?bokning=' + encodeURIComponent(AO)).ctx.bookingParam(), '');
  assert.equal(form('enkel-webb-formular.html', '?bokning=' + encodeURIComponent(SHORT_AO)).ctx.bookingParam(), new URL(SHORT_AO).href);
});
