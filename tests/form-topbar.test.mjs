// EW-RELEASE-PICWALK (2026-12-25): on 320 px phones the order form's sticky bar read 'ENKELWEBBEN — / BESTÄLLNINGSFORM /
// ULÄR': the word (about 213 px in Syne caps with 0.1em spacing) does not fit beside the price chip under 380 px, and
// .topbar-logo's overflow-wrap:anywhere broke it mid-word onto a third line. Under 380 px the bar now says
// 'EnkelWebben — Beställning'. The parts sit in ONE wrapper span: .topbar-logo a is inline-flex, so loose spans became
// separate flex items ('ENKELWEB / BEN —' beside 'BESTÄLL / NING', seen in a picture). Measured in Chrome and WebKit at
// 300-440 px (every 5 px) with %LOCALAPPDATA%\Atlas\tmp\ew-picwalk-1157\topbar.mjs: no word on two lines, bar 48 px.
// The public form's 'Beställ din hemsida' wraps between words and needs nothing. Own file, picked up by ew-site-tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('order form bar: short word under 380 px, never split mid-word', () => {
  const h = read('enkel-webb-formular.html');
  assert.match(h, /<div class="topbar-logo"><a href="\/"><span>EnkelWebben — <span class="tb-long">Beställningsformulär<\/span><span class="tb-short">Beställning<\/span><\/span><\/a><\/div>/,
    'one wrapper span inside the inline-flex link, long and short word');
  assert.match(h, /\.tb-short\{display:none;\}/, 'short word hidden by default');
  assert.match(h, /@media\(max-width:379px\)\{\.tb-long\{display:none;\}\.tb-short\{display:inline;\}\}/, 'short word under 380 px');
  assert.match(h, /\.topbar-logo a\{display:inline-flex;/, 'the link is still inline-flex (why the wrapper span is needed)');
  assert.match(h, /<title>EnkelWebben — Beställningsformulär<\/title>/, 'tab title unchanged');
});

test('public form bar keeps its words', () => {
  assert.match(read('enkel-webb-formular-public.html'), /<div class="topbar-logo"><a href="\/">EnkelWebben — Beställ din hemsida<\/a><\/div>/);
});
