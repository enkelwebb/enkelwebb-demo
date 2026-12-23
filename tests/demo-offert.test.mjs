// EW-OFFERT-LINK (2026-12-23): on a trades demo the contact section's "Begär offert via mejl" button and the "Er e-post"
// row linked to #kontakt, the section they stand in, so a tap did nothing (with or without a phone). The demo has no
// company e-mail to send to, so there the button is the order button (same link and look as the demo's other order
// buttons) with a line saying what the button becomes on the finished page. Delivered pages (delivery: true) keep the
// template's #kontakt links for scripts/ew-deliver.mjs, which turns them into mailto:<order e-mail> or tel:.
// Own file, picked up by scripts/ew-site-tests.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDemoFor, templatePath, TEMPLATE_FOR_KIND } from '../src/demo.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const tpl = kind => read(templatePath(kind).slice(1) + '.html');
const TRADES = Object.keys(TEMPLATE_FOR_KIND);
const ALL = [...TRADES, 'salon', 'barber', 'beauty'];
const NAMES = { salon: 'Provsalongen', barber: 'Provs Barbershop', beauty: 'Hudstudion Prov', trades: 'Prov El AB', plumbing: 'Prov Rör AB', painting: 'Prov Måleri AB' };
const lead = kind => ({ kind, name: NAMES[kind] || 'Prov AB', city: 'Gävle', street: 'Provgatan 3', postcode: '80320', slug: 'prov-' + kind });
const withPhone = kind => ({ ...lead(kind), phone: '+46705550103', phone_display: '070-555 01 03' });
const contact = h => { const i = h.indexOf('id="kontakt"'); assert.ok(i > 0, 'contact section'); return h.slice(i, h.indexOf('</section>', i)); };
const bannerOrder = h => h.match(/<div class="demo-banner">[^]*?<a href="(\/enkel-webb-formular[^"]*)">Beställ sidan<\/a>/)[1];

test('trades demos (with and without phone): the contact button leads to the order form, not to its own section', () => {
  assert.ok(TRADES.length >= 3, 'trades kinds: ' + TRADES);
  for (const kind of TRADES) for (const row of [lead(kind), withPhone(kind)]) {
    const h = renderDemoFor(tpl(kind), row), c = contact(h), order = bannerOrder(h), who = kind + (row.phone ? ' with phone' : ' no phone');
    assert.ok(!c.includes('Begär offert via mejl</a>'), who + ': no mail button without an e-mail to send to');
    assert.equal(c.split(`<a class="btn btn-dark" href="${order}">Beställ den här sidan</a>`).length, 2, who + ': exactly one order button in the contact section\n' + c);
    assert.ok(c.includes('<p class="note" style="margin-top:12px">På er färdiga sida blir knappen Begär offert via mejl, till er e-post.</p>'), who + ': says what the button becomes');
    assert.ok(c.includes('<dt>E-post</dt><dd>Er e-post</dd>'), who + ': e-mail placeholder is plain text');
    // the buttons elsewhere that lead here (hero "Begär offert", phone bar "Offert") keep going here: now there is an action
    assert.ok(/<a class="btn btn-outline" href="#kontakt">Begär offert<\/a>/.test(h) && /<a class="btn btn-ghost" href="#kontakt">Offert<\/a>/.test(h), who);
  }
});

test('no demo has a link inside the contact section that points at the contact section itself', () => {
  for (const kind of ALL) for (const row of [lead(kind), withPhone(kind), { ...lead(kind), website: 'https://www.bokadirekt.se/places/prov-1' }]) {
    const c = contact(renderDemoFor(tpl(kind), row));
    assert.ok(!/href="#kontakt"/.test(c), kind + ': self link in the contact section\n' + (c.match(/.{0,120}href="#kontakt".{0,80}/) || [''])[0]);
  }
});

test('delivered trades pages keep the #kontakt mail links for ew-deliver (mailto or tel there)', () => {
  for (const kind of TRADES) {
    const h = renderDemoFor(tpl(kind), { ...lead(kind), delivery: true });
    assert.ok(h.includes('<a href="#kontakt">Er e-post</a>'), kind + ': e-mail row for ew-deliver');
    assert.ok(/<a class="btn btn-dark" href="#kontakt"><svg[^>]*><use href="#i-mail"\/><\/svg>Begär offert via mejl<\/a>/.test(h), kind + ': mail button for ew-deliver');
    assert.ok(!h.includes('Beställ den här sidan') && !h.includes('På er färdiga sida'), kind + ': nothing of the demo on a delivered page');
  }
});
