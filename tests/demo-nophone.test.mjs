// EW-NOPHONE-CTA (2026-12-23): a demo for a company without a phone number in the register sent every "Ring oss" /
// "Kontakta oss" button to a contact section that only said "Ert telefonnummer". There the owner now finds the order
// button (same link and style as the demo's own order buttons). Leads with a phone, and delivered pages, are unchanged.
// Own file, picked up by scripts/ew-site-tests.mjs; not added to any shared npm test line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDemoFor, templatePath } from '../src/demo.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const tpl = kind => read(templatePath(kind).slice(1) + '.html');
const KINDS = ['salon', 'barber', 'beauty', 'trades', 'plumbing', 'painting'];
const NAMES = { salon: 'Provsalongen', barber: 'Provs Barbershop', beauty: 'Hudstudion Prov', trades: 'Prov El AB', plumbing: 'Prov Rör AB', painting: 'Prov Måleri AB' };
const lead = kind => ({ kind, name: NAMES[kind], city: 'Gävle', street: 'Provgatan 3', postcode: '80320', slug: 'prov-' + kind });
const withPhone = kind => ({ ...lead(kind), phone: '+46705550103', phone_display: '070-555 01 03' });
const contact = h => { const i = h.indexOf('id="kontakt"'); return h.slice(i, h.indexOf('</section>', i)); };
const bannerOrder = h => h.match(/<div class="demo-banner">[^]*?<a href="(\/enkel-webb-formular[^"]*)">Beställ sidan<\/a>/)[1];
const ORDER_CLASS = { salon: 'btn-gold', barber: 'btn-gold', beauty: 'btn-gold' };   // trades: btn btn-dark, like #demo-order

test('no-phone demos: the contact section has the order button instead of the "Ert telefonnummer" placeholder', () => {
  for (const kind of KINDS) {
    const h = renderDemoFor(tpl(kind), lead(kind));
    assert.ok(!h.includes('Ert telefonnummer'), kind + ': placeholder left');
    assert.ok(!/href="tel:/.test(h), kind + ': no call link without a number');
    const c = contact(h), order = bannerOrder(h);
    const cls = ORDER_CLASS[kind] || 'btn btn-dark';
    assert.ok(c.includes(`<a class="${cls}" href="${order}"`) && /href="\/enkel-webb-formular[^"]*"[^>]*>Beställ den här sidan<\/a>/.test(c), kind + ': order button in the contact section\n' + c);
    assert.match(c.replace(/<[^>]*>/g, ''), /Ert nummer [^.]*beställer sidan\./, kind + ': says where the number will stand');
    // trades: the row the "Ring oss" jump lands on links the order form itself (the button is further down on phones)
    // salons: one order button on each screen (EW-DEMO-PORT 2026-12-24: phones showed "Beställ den här sidan" in Kontakt and
    // again ~160 px below at the end, plus a "beställer sidan" link in the sentence). Phones: the gold button in Kontakt, where
    // the "Kontakta oss" buttons land; wide screens: the end button right under the section. The sentence is plain text.
    if (ORDER_CLASS[kind]) {
      assert.ok(c.includes('Ert nummer och er e-post läggs in här när ni beställer sidan.'), kind + ': plain sentence, no second link');
      assert.equal(c.split('href="/enkel-webb-formular').length, 2, kind + ': one order link in the contact section (the button)');
      assert.ok(c.includes('<p class="demo-contact-order"') && h.includes('@media (min-width:769px){.demo-contact-order{display:none}}'), kind + ': Kontakt button on phones only');
      assert.ok(h.includes('@media (max-width:768px){#demo-order{display:none}}'), kind + ': end button on wide screens only');
      assert.ok(!h.includes('demo-contact-link'), kind + ': no styling left for the old link');
    } else assert.ok(c.includes(`<dt>Telefon</dt><dd>Ert nummer läggs in här när ni <a href="${order}">beställer sidan</a>.</dd>`), kind);
    // every button that would call or book on a real page leads to that section (or a booking page the lead has)
    const ids = new Set([...h.matchAll(/ id="([^"]+)"/g)].map(m => m[1]));
    for (const [, href] of h.matchAll(/<a [^>]*href="#([^"]*)"/g)) assert.ok(ids.has(href), kind + ': #' + href + ' has no target');
    assert.equal(h.split('id="demo-order"').length, 2, kind + ': one end order button, ids unique');
  }
});

test('no-phone salon with its own booking page: booking buttons stay, the contact section still gets the order button', () => {
  for (const kind of ['salon', 'barber', 'beauty']) {
    const h = renderDemoFor(tpl(kind), { ...lead(kind), website: 'https://www.bokadirekt.se/places/prov-1' });
    assert.ok(h.includes('href="https://www.bokadirekt.se/places/prov-1"'), kind);
    assert.ok(!h.includes('Ert telefonnummer'), kind);
    assert.ok(contact(h).includes(`<a class="btn-gold" href="${bannerOrder(h)}"`), kind);
  }
});

test('demos with a phone: contact section keeps the number, no extra order button (trades: the offer button is one)', () => {
  for (const kind of KINDS) {
    const h = renderDemoFor(tpl(kind), withPhone(kind));
    const c = contact(h);
    assert.ok(c.includes('<a href="tel:+46705550103">070-555 01 03</a>'), kind + ': number in the contact section');
    assert.ok(!c.includes('Ert nummer'), kind + ': nothing added');
    // trades: the mail button that led to its own section is the order button since EW-OFFERT-LINK (tests/demo-offert.test.mjs)
    assert.ok(!h.includes('#demo-order{display:none}'), kind + ': the end button shows on every screen');
    if (ORDER_CLASS[kind]) assert.ok(!c.includes('Beställ den här sidan'), kind + ': nothing added');
    else assert.equal(c.split('Beställ den här sidan').length, 2, kind + ': only the offer button became an order button');
  }
});

test('delivered pages (delivery: true) keep the template text for ew-deliver.mjs to fill', () => {
  for (const kind of KINDS) {
    const h = renderDemoFor(tpl(kind), { ...lead(kind), delivery: true });
    assert.ok(h.includes('Ert telefonnummer'), kind + ': ew-deliver cuts or fills this line');
    assert.ok(!h.includes('Beställ den här sidan') && !h.includes('Ert nummer'), kind + ': no order button on a delivered page');
  }
});
