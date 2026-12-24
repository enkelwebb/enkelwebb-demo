// EW-DEMO-COLDREV (2026-12-24): cold review of the release's demo/booking commits (d131d57..5aafca1).
// 1. Delivery: EW-BOOKING-SITES renamed "Boka via Bokadirekt" to "Boka tid" inside salonPage, which ew-deliver.mjs also uses
//    (renderDemoFor with delivery: true). A paid page on Timma/Booksy/... then said "Boka tid", not "Boka online" (the order
//    form's preview and ew-deliver's word, legal row 22), and the vault's deliver.test 'neutral button' failed against the
//    release. Delivered pages keep the template's words; ew-deliver names the button. EW-DEMO-COLDREV-LOWS (2026-12-24):
//    that word is now "Boka tid" in the demo, the form preview and ew-deliver alike (dna.md: salon sites have a "Boka tid" button).
// 2. bookingHost let a few login/admin pages through: an admin label that is not the first one (www.admin.<host>), a login
//    page with an extension or ;parameter (/login.php, /login;jsessionid=1), and a percent-encoded word (/%6Cogin).
//    The order form has the same rule (enkel-webb-formular.html bookingParam); tests/demo-booking-sites.test.mjs keeps them equal.
// 3. A Timma/Booksy demo had no runtime guard against a template word "Bokadirekt" (examplesLeftovers checked only demos
//    without a booking page), so a changed template would name Bokadirekt on a page whose buttons go elsewhere.
// Run: node --test tests/demo-coldrev.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { bookingUrl, renderDemoFor } from '../src/demo.js';

const mall1 = readFileSync(new URL('../mall1.html', import.meta.url), 'utf8');
const TIMMA = 'https://www.timma.se/salongtest';
const row = (website, extra = {}) => ({ name: 'Salong Test AB', city: 'Uppsala', kind: 'salon', phone: '+46181234567', website, slug: 'salong-test-ab', ...extra });
const visible = h => h.split('<body')[1].replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, ' ');

test('delivery keeps the template button words for another booking site, so ew-deliver names it (Boka tid)', () => {
  const d = renderDemoFor(mall1, row(TIMMA, { delivery: true }));
  assert.match(d, /class="btn-gold">\s*Boka via Bokadirekt/, 'delivered page: the template words stay for ew-deliver');
  assert.ok(!/class="btn-gold">\s*Boka tid/.test(d), 'delivered page does not get the demo word');
  // what ew-deliver.mjs does next (EW-BOOKING-TRUE-b, word from EW-DEMO-COLDREV-LOWS): links to the page, "Boka via Bokadirekt" -> "Boka tid"
  const after = d.replace(/href="https:\/\/www\.bokadirekt\.se[^"]*"/g, `href="${TIMMA}"`).replace(/Boka via Bokadirekt/g, 'Boka tid');
  assert.match(after, /class="btn-gold">\s*Boka tid\b/, 'the delivered page says Boka tid, like the demo and the form preview');
  assert.equal([...after.matchAll(new RegExp(`href="${TIMMA.replace(/[.\/]/g, '\\$&')}"`, 'g'))].length, 3, 'three buttons to the Timma page');
  // the demo itself is as the release made it
  assert.match(renderDemoFor(mall1, row(TIMMA)), /class="btn-gold">\s*Boka tid\b/, 'demo still says Boka tid');
});

test('booking pages: no admin label anywhere in the host, no login page with an extension, parameter or %-encoding', () => {
  for (const url of ['https://www.admin.bokadirekt.se/places/x', 'https://salong.partners.fresha.com/x', 'https://www.bokadirekt.se/login.php',
    'https://www.bokadirekt.se/login;jsessionid=1', 'https://www.bokadirekt.se/%6Cogin', 'https://www.timma.se/%4C%6F%67%69%6E/x',
    'https://www.bokadirekt.se/places%2Flogin'])
    assert.equal(bookingUrl(url), null, url);
  for (const url of ['https://www.bokadirekt.se/places/salong-login-hair-12345', 'https://www.bokadirekt.se/places/partners-hair-1',
    'https://salongtest.zoezi.se/booking', 'https://www.bokadirekt.se/places/salong-%C3%A5-1', 'https://www.bokadirekt.se/places/x%zz'])
    assert.equal(bookingUrl(url), new URL(url).href, 'still a salon page: ' + url);
});

test('the order form refuses the same login/admin pages', () => {
  const html = readFileSync(new URL('../enkel-webb-formular.html', import.meta.url), 'utf8');
  for (const url of ['https://www.admin.bokadirekt.se/places/x', 'https://www.bokadirekt.se/login.php', 'https://www.bokadirekt.se/%6Cogin',
    'https://www.bokadirekt.se/places/salong-login-hair-12345', 'https://www.bokadirekt.se/places/x%zz']) {
    const location = { search: '?bokning=' + encodeURIComponent(url) };
    const el = () => ({ value: '', style: {}, dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, removeAttribute() {} });
    const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location, setTimeout() { return 1; }, clearTimeout() {}, alert() {},
      document: { getElementById: el, createElement: () => ({ style: {} }), querySelectorAll: () => [], querySelector: () => null, addEventListener() {} },
      window: { location, addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
    vm.createContext(ctx);
    for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx);
    const ok = /salong-login-hair|x%zz/.test(url);
    assert.equal(ctx.bookingParam(), ok ? new URL(url).href : '', url);
    assert.equal(ctx.bookingParam(), bookingUrl(url) || '', 'same as the demo: ' + url);
  }
});

test('a demo on another booking site throws when the template still names Bokadirekt', () => {
  const tpl = mall1.replace('</main>', '<p>Boka enkelt via Bokadirekt.</p></main>');
  assert.throws(() => renderDemoFor(tpl, row(TIMMA)), /Bokadirekt/);
  assert.throws(() => renderDemoFor(tpl, row('https://booksy.com/sv-se/123_salong-test')), /Bokadirekt/, 'Booksy too');
  // a Bokadirekt demo may name it, and the unchanged template renders
  assert.doesNotThrow(() => renderDemoFor(tpl, row('https://www.bokadirekt.se/places/salong-test-1')));
  assert.doesNotThrow(() => renderDemoFor(mall1, row(TIMMA)));
});
