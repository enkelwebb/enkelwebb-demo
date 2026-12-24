// EW-BOOKING-SITES (2026-12-24): the demo and the order form knew only Bokadirekt as a salon's own booking page, so the
// "Bara bokningssida" leads (scored 90: their only web presence is Booksy, Timma, Fresha ...) got demo buttons that call
// them instead of going to their own booking page, and an order form with the booking field empty. Now every booking host
// the lead scoring knows (src/booking-hosts.js, also used by src/leads.js) counts: https only, the exact host or a
// subdomain of it, never a login/admin page or a bare home/language page. The order form keeps its own copy of the list
// (a plain page, no imports); this test holds the two the same.
// Run: node --test tests/demo-booking-sites.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { bookingUrl, orderLink, renderDemo, renderDemoFor } from '../src/demo.js';
import { BOOKING_HOSTS } from '../src/booking-hosts.js';
import { classifyUrl } from '../src/leads.js';

const mall1 = readFileSync(new URL('../mall1.html', import.meta.url), 'utf8');
const PAGES = {
  'booksy.com': 'https://booksy.com/sv-se/123456_salong-test_harsalong_12345_uppsala',
  'timma.se': 'https://www.timma.se/salongtest',
  'fresha.com': 'https://www.fresha.com/a/salong-test-uppsala-gatan-1-abc123',
  'treatwell.se': 'https://www.treatwell.se/salong/salong-test/',
  'bokamera.se': 'https://www.bokamera.se/salongtest',
  'zoezi.se': 'https://salongtest.zoezi.se/booking',
};
const BAD = [
  'http://www.timma.se/salongtest',                    // not https
  'https://booksy.com/',                               // home page
  'https://booksy.com/sv-se/',                         // language home page
  'https://www.fresha.com/sv',                         // language home page
  'https://nottimma.se/salongtest',                    // look-alike host
  'https://timma.se.evil.example/salongtest',          // look-alike host
  'https://evil.example/www.timma.se/x',               // host in the path
  'https://user:pw@www.timma.se/salongtest',           // credentials
  'https://booksy.com/biz/login',                      // business login
  'https://www.timma.se/login',                        // login
  'https://www.bokadirekt.se/admin/places/x',          // admin
  'https://partners.fresha.com/salong-test',           // partner (admin) subdomain
  'https://admin.timma.se/salongtest',                 // admin subdomain
  'https://www.bokamera.se/Account/Login',             // login, any case
  'https://www.timma.se/logga-in',                     // Swedish login
];

test('the scoring and the demo use one list of booking hosts', () => {
  for (const host of ['bokadirekt.se', 'timma.se', 'booksy.com', 'fresha.com', 'treatwell.se'])
    assert.ok(Object.prototype.hasOwnProperty.call(BOOKING_HOSTS, host), host);
  for (const host of Object.keys(BOOKING_HOSTS)) {
    const c = classifyUrl('https://www.' + host + '/x');
    assert.ok(c && (c.kind === 'booking' || c.kind === 'bokadirekt'), `leads.js scores ${host} as a booking page`);
  }
});

test('demo links each common booking host as the salon page, https and exact host only', () => {
  for (const [host, url] of Object.entries(PAGES)) assert.equal(bookingUrl(url), new URL(url).href, host);
  assert.equal(bookingUrl('https://www.bokadirekt.se/places/salong-test-1'), 'https://www.bokadirekt.se/places/salong-test-1', 'Bokadirekt still');
  for (const url of BAD) assert.equal(bookingUrl(url), null, url);
});

test('a Timma salon demo: every booking button goes to its Timma page and no button names Bokadirekt', () => {
  const url = PAGES['timma.se'];
  const h = renderDemoFor(mall1, { name: 'Salong Test AB', city: 'Uppsala', kind: 'salon', phone: '+46181234567', website: url, slug: 'salong-test-ab' });
  const links = [...h.matchAll(/<a href="([^"]*)"[^>]*class="(nav-book|hero-cta|btn-gold)"/g)];
  assert.equal(links.length, 3, 'three booking buttons');
  for (const [, href, cls] of links) assert.equal(href, url, cls);
  assert.ok(!/bokadirekt/i.test(h), 'no Bokadirekt word or link left');
  assert.match(h, /class="btn-gold">\s*Boka tid\b/, 'the booking section button says "Boka tid"');
  assert.ok(!/bokning online/i.test(h) || h.includes(url), 'online booking only with their page');
});

test('a Bokadirekt salon demo keeps "Boka via Bokadirekt"', () => {
  const url = 'https://www.bokadirekt.se/places/salong-test-1';
  const h = renderDemoFor(mall1, { name: 'Salong Test AB', city: 'Uppsala', kind: 'salon', phone: '+46181234567', website: url, slug: 'salong-test-ab' });
  assert.match(h, /Boka via Bokadirekt/);
  assert.equal([...h.matchAll(new RegExp(`href="${url.replace(/[.\/]/g, '\\$&')}"`, 'g'))].length, 3);
});

test('order link carries a Booksy page; the order form fills it in', () => {
  const url = PAGES['booksy.com'];
  const link = orderLink({ name: 'Salong Test AB', kind: 'salon', website: url }).replace(/&amp;/g, '&');
  assert.equal(new URL(link, 'https://enkelwebben.se').searchParams.get('bokning'), url);
  const h = renderDemo(mall1, { name: 'Salong Test AB', city: 'Gävle', kind: 'salon', website: url, slug: 'salong-test-ab' });
  const m = h.match(/<div class="demo-banner">.*?href="([^"]*enkel-webb-formular[^"]*)"/);
  assert.equal(new URL(m[1].replace(/&amp;/g, '&'), 'https://enkelwebben.se').searchParams.get('bokning'), url, 'banner link');
});

function formCtx(search) {
  const html = readFileSync(new URL('../enkel-webb-formular.html', import.meta.url), 'utf8');
  const location = { search };
  const nodes = new Map();
  const el = id => { if (!nodes.has(id)) nodes.set(id, { id, value: '', style: {}, dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, removeAttribute() {} }); return nodes.get(id); };
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location, setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {} }), querySelectorAll: () => [], querySelector: () => null, addEventListener() {} },
    window: { location, addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx);
  return ctx;
}

test('the order form has the same booking hosts as the demo', () => {
  const ctx = formCtx('');
  assert.ok(Array.isArray(vm.runInContext('typeof FORM_BOOKING_HOSTS !== "undefined" && FORM_BOOKING_HOSTS', ctx)), 'form lists FORM_BOOKING_HOSTS');
  assert.deepEqual([...vm.runInContext('FORM_BOOKING_HOSTS', ctx)].sort(), Object.keys(BOOKING_HOSTS).sort());
});

test('the order form accepts and refuses exactly what the demo does', () => {
  const all = [...Object.values(PAGES), 'https://www.bokadirekt.se/places/salong-test-1', ...BAD, 'javascript:alert(1)', 'x'];
  for (const url of all)
    assert.equal(formCtx('?bokning=' + encodeURIComponent(url)).bookingParam(), bookingUrl(url) || '', url);
  assert.equal(formCtx('?bransch=el&bokning=' + encodeURIComponent(PAGES['timma.se'])).bookingParam(), '', 'trades: field is the work area');
});
