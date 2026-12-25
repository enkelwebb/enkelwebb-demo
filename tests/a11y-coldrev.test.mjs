// EW-A11Y-COLDREV (2026-12-25): second reader of EW-A11Y-1225 (973553e). Own file, picked up by scripts/ew-site-tests.mjs.
// Fault: 973553e made the hidden order-form radios cover their whole card at all times. A tap or click on a card
// focuses its radio (Chrome), and Chrome then scrolls the whole focused radio, so the whole card, into view: tapping a
// card whose top shows at the bottom of the screen made the page jump (Chrome 375 px: 'Grundpaket'/'Premiumpaket'
// card 167 px on the public form, 118 px on the personal one; style/colour/'Bilder' cards 7-28 px also at 1280 px).
// b9de23b did not jump (0 of 56 taps). Fix: the radio covers its card only while it has keyboard focus
// (:focus-visible), which is when Tab needs the whole card scrolled into view. Measured with Playwright, Chrome and
// WebKit, 375 and 1280 px (vault projects/enkelwebben/log.md, 2026-12-25).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const FORMS = ['enkel-webb-formular.html', 'enkel-webb-formular-public.html'];
const CARD_INPUTS = ['.pkg-card input', '.design-opt input', '.color-opt input', '.radio-opt input'];

// every CSS rule whose selector names a card radio: [selectors[], body]
function cardInputRules(h) {
  const css = [...h.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sels = m[1].split(',').map(s => s.trim());
    if (sels.some(s => CARD_INPUTS.some(c => s.startsWith(c) && !/\+\s*label|~/.test(s)))) out.push([sels, m[2]]);
  }
  return out;
}

test('order forms: a tap on a half-visible card does not scroll the page (the radio covers its card only with keyboard focus)', () => {
  for (const f of FORMS) {
    const rules = cardInputRules(read(f));
    const big = rules.filter(([, b]) => /(?:^|;)\s*(?:width|height)\s*:\s*100%/.test(b));
    assert.ok(big.length >= 1, f + ': there is still a rule that makes the radio cover its card for Tab');
    for (const [sels, b] of big) for (const s of sels) assert.match(s, /:focus-visible$/, f + ': the card-sized radio is only for keyboard focus: ' + s + ' {' + b + '}');
    for (const c of CARD_INPUTS) assert.ok(big.some(([sels]) => sels.includes(c + ':focus-visible')), f + ': ' + c + ':focus-visible covers its card');
    const base = rules.find(([sels, b]) => CARD_INPUTS.every(c => sels.includes(c)) && /position:absolute/.test(b));
    assert.ok(base && /width:1px;height:1px/.test(base[1]) && /pointer-events:none/.test(base[1]) && /opacity:0/.test(base[1]), f + ': otherwise the radio is the 1 px, see-through, click-through dot it was');
  }
});
