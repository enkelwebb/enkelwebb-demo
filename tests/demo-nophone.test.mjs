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
    // the "Kontakta oss" buttons land; wide screens: the end button right under the section (since EW-KONTAKT-DESKTOP-HOURS
    // the Kontakt button there too, no end button). The sentence is plain text.
    if (ORDER_CLASS[kind]) {
      assert.ok(c.includes('Ert nummer och er e-post läggs in här när ni beställer sidan.'), kind + ': plain sentence, no second link');
      assert.equal(c.split('href="/enkel-webb-formular').length, 2, kind + ': one order link in the contact section (the button)');
      // EW-KONTAKT-DESKTOP-HOURS (2026-12-24): wide screens too now show the Kontakt button and no end button (see below)
      assert.ok(c.includes('<p class="demo-contact-order"') && !/\.demo-contact-order\{display:none/.test(h), kind + ': Kontakt button on every screen');
      assert.ok(h.includes('<style>#demo-order{display:none}'), kind + ': no end button on any screen');
      assert.ok(!h.includes('demo-contact-link'), kind + ': no styling left for the old link');
    } else assert.ok(c.includes(`<dt>Telefon</dt><dd>Ert nummer läggs in här när ni <a href="${order}">beställer sidan</a>.</dd>`), kind);
    // every button that would call or book on a real page leads to that section (or a booking page the lead has)
    const ids = new Set([...h.matchAll(/ id="([^"]+)"/g)].map(m => m[1]));
    for (const [, href] of h.matchAll(/<a [^>]*href="#([^"]*)"/g)) assert.ok(ids.has(href), kind + ': #' + href + ' has no target');
    assert.equal(h.split('id="demo-order"').length, 2, kind + ': one end order button, ids unique');
  }
});

// EW-KONTAKT-ANCHOR (2026-12-24): on an iPhone 14 (390 x 664 under Safari's bars) the "Kontakta oss" jump showed the heading
// "Besök oss", Adress and Öppettider, and the gold button ended 163 px below the fold (330 px with Google's 7-day hours; on a
// Pixel 7 too then). On phones the Kontakt block, the one with the button, now comes first in the one-column grid; wide
// screens keep Adress, Öppettider, Kontakt and the end button. Browser check (WebKit iPhone 14/13 mini/SE, Chrome Pixel 7,
// 768 and 1366 px): button at 502-549 px after the jump on an iPhone 14, was 780-827.
test('no-phone salon demos: on phones the Kontakt block with the order button comes first under the heading', () => {
  const salons = [['salon', NAMES.salon], ['barber', NAMES.barber], ['beauty', NAMES.beauty], ['beauty', 'Provnaglar Nagelstudio'],
    ['salon', NAMES.salon, 'https://www.bokadirekt.se/places/prov-1']];
  for (const [kind, name, website] of salons) {
    const h = renderDemoFor(tpl(kind), { ...lead(kind), name, website }), c = contact(h);
    const blocks = c.split('<div class="reveal reveal-delay-').slice(1);
    assert.equal(blocks.length, 3, name + ': three info blocks');
    const own = blocks.filter(b => b.startsWith('3 demo-contact-block">'));
    assert.equal(own.length, 1, name + ': the Kontakt block is marked\n' + c);
    assert.match(own[0], /<p class="info-block-label">Kontakt<\/p>[^]*class="demo-contact-order"[^]*Beställ den här sidan/, name + ': the marked block holds the order button');
    assert.ok(h.includes('@media (max-width:768px){.info-grid>.demo-contact-block{order:-1;transition-delay:0s}}'), name + ': first on phones, no reveal delay there');
    assert.ok(!/@media \(min-width[^{]*\{[^}]*demo-contact-block/.test(h), name + ': wide screens keep the column order');
    assert.ok(h.includes('id="kontakt"') && !h.includes('href="#demo-contact'), name + ': the jump still goes to #kontakt');
  }
  // with a phone, a trades demo and a delivered page nothing moves
  for (const row of [withPhone('salon'), withPhone('beauty'), lead('trades'), { ...lead('salon'), delivery: true }]) assert.ok(!renderDemoFor(tpl(row.kind), row).includes('demo-contact-block'), row.kind);
});

// EW-KONTAKT-DESKTOP-HOURS (2026-12-24): wide screens showed the end button under the section instead of the Kontakt one, and
// after the "Kontakta oss" jump it stood below the fold on a 1366x768 laptop once Google's 7-day hours filled Öppettider
// (871-922 px) and on 1280x720 even with the short example hours (709-760 px). The Kontakt column's button is in view on
// both (and on phones, EW-KONTAKT-ANCHOR), so it is the one order button on every screen; the three columns stay.
test('no-phone salon demos: the Kontakt button is the one order button on wide screens too', () => {
  for (const [kind, name, website] of [['salon', NAMES.salon], ['barber', NAMES.barber], ['beauty', NAMES.beauty], ['beauty', 'Provnaglar Nagelstudio'],
    ['salon', NAMES.salon, 'https://www.bokadirekt.se/places/prov-1']]) {
    const h = renderDemoFor(tpl(kind), { ...lead(kind), name, website }), c = contact(h);
    const css = [...h.matchAll(/<style>([^<]*)<\/style>/g)].map(m => m[1]).join('');
    assert.ok(!/demo-contact-order\{display:none/.test(css), name + ': nothing hides the Kontakt button');
    assert.ok(/(^|\})#demo-order\{display:none\}/.test(css), name + ': the end button is hidden outside any media query');
    assert.ok(!/@media \(min-width[^{]*\{[^}]*demo-contact-block/.test(css), name + ': wide screens keep the column order');
    assert.match(css, /@media \(min-width:769px\)\{\.demo-contact-order \.btn-gold\{[^}]*letter-spacing:[^}]*\}\}/, name + ': the button fits a column there');
    assert.equal(c.split('Beställ den här sidan').length, 2, name + ': one order button in Kontakt');
  }
  // with a phone, a trades demo and a delivered page keep the end button
  for (const row of [withPhone('salon'), withPhone('beauty'), lead('trades'), lead('painting'), { ...lead('salon'), delivery: true }]) {
    const h = renderDemoFor(tpl(row.kind), row);
    assert.ok(!h.includes('#demo-order{display:none}'), row.kind + ': end button stays');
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
