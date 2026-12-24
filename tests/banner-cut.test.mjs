// EW-BANNER-CUT (2026-12-24): the salon demos' fixed banner is one line with '…'. With the note "Texter och priser är
// exempel" its text needs ~781 px (phone font) / ~1035 px (desktop font, 0.2em spacing), so at 561-1030 px the line ended
// in '…' and cut its "Beställ sidan" link, and at 320-370 px two lines were not enough (the link sat on a hidden third
// line). The banner now wraps to two lines up to 1100 px (text centred, so where one line fits it sits in the middle) and to three under 380 px, and the menu and the anchor jump
// move down with it. Measured in Chrome + WebKit with %LOCALAPPDATA%\Atlas\tmp\ew-banner\banner.mjs.
// Own file, picked up by scripts/ew-site-tests.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDemoFor, templatePath } from '../src/demo.js';

const tpl = kind => fs.readFileSync(new URL('../' + templatePath(kind).slice(1) + '.html', import.meta.url), 'utf8');
const lead = kind => ({ kind, name: 'Provsalongen', city: 'Gävle', street: 'Provgatan 3', postcode: '80320', slug: 'prov-' + kind });
const rule = (h, max) => (h.match(new RegExp(`@media \\(max-width:${max}px\\)\\{([^@<]*)\\}`)) || [])[1] || '';

test('salon demos: the banner wraps (and the menu and anchor jump follow) wherever one line cuts "Beställ sidan"', () => {
  for (const kind of ['salon', 'barber', 'beauty']) {
    const h = renderDemoFor(tpl(kind), lead(kind));
    assert.match(h, /<a href="\/enkel-webb-formular[^"]*">Beställ sidan<\/a>/, kind + ': order link in the banner');
    const two = rule(h, 1100);
    assert.match(two, /\.demo-banner\{white-space:normal;height:44px;line-height:16px;padding:6px;display:flex;align-items:center;justify-content:center\}/, kind + ': two lines up to 1100 px, one line centred where it fits (1024-1100 px)');
    assert.match(two, /\.demo-banner\+nav\{top:44px\}/, kind + ': menu under the two-line banner');
    // banner + menu exactly (44 + 88 px on 769-1100, 44 + 80 on phones): with 140 the Kontakt jump left the gold order button
    // 1 px under the fold at 800x600 (539-601 px; 531-593 with 132)
    assert.match(two, /html\{scroll-padding-top:132px\}/, kind + ': anchors clear banner + menu (44 + 88 px on 769-1100)');
    const three = rule(h, 379);
    assert.match(three, /\.demo-banner\{height:60px\}/, kind + ': three lines on the narrowest phones');
    assert.match(three, /\.demo-banner\+nav\{top:60px\}/, kind + ': menu under the three-line banner');
    // 60 + 80 px menu = 140: no extra room here, or on a 568 px tall iPhone SE (1st gen) the Kontakt jump left the gold
    // 'Beställ den här sidan' button 13 px under the fold (519-581 px with 156; 503-565 with 140, as before the banner change)
    assert.ok(!/scroll-padding-top:156px/.test(three), kind + ': no 156 px anchor offset on the narrowest phones');
    assert.match(three, /html\{scroll-padding-top:140px\}/, kind + ': anchors clear banner + menu exactly (60 + 80 px)');
    assert.ok(!/max-width:560px\)\{\.demo-banner/.test(h), kind + ': old 560 px rule replaced');
    // the note is whole: nothing cut it shorter to fit
    assert.match(h, /Förslag från <a [^>]*>EnkelWebben<\/a> · Inte företagets officiella sida · Texter och priser är exempel · <a /, kind + ': disclaimer whole');
  }
});

test('trades demos and delivered pages keep their banner as before', () => {
  for (const kind of ['trades', 'plumbing', 'painting']) assert.ok(!renderDemoFor(tpl(kind), lead(kind)).includes('max-width:1100px){.demo-banner'), kind);
  for (const kind of ['salon', 'beauty']) assert.ok(!renderDemoFor(tpl(kind), { ...lead(kind), delivery: true }).includes('max-width:1100px){.demo-banner'), kind + ' delivery');
});
