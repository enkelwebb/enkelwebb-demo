// EW-LIGHT-ACCENTS (2026-12-24): in every look of the order-form preview the accent text, the text on accent buttons, the booking
// band and the 'Live-förhandsvisning' label reach WCAG AA 4.5:1 (axe found 1.0-4.46:1 in the light looks before).
// The light accents are the shades the delivered page gets (vault scripts/ew-design.mjs THEMES accent).
// Run: node --test tests/preview-light-accents.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = c => c.map(v => v / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const white = (alpha, bg) => rgb(bg).map(c => 255 * alpha + c * (1 - alpha));
const DELIVERED = { soft_sand: '#80634F', soft_pink: '#955475', light_gold: '#866A1C', light_forest: '#3D5A45' };

for (const file of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
  const src = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const themes = Function('return ' + src.match(/const THEMES = (\{[\s\S]*?\r?\n\});/)[1])();

  test(file + ': accent text and buttons reach 4.5:1 in every light look', () => {
    for (const [k, t] of Object.entries(themes)) {
      if (k.startsWith('dark')) continue;
      assert.equal(t.accent, DELIVERED[k], `${k} accent is the delivered page's shade`);
      assert.equal(t.bookingBg, t.accent, `${k} booking band is the accent`);
      for (const bg of ['bg', 'nav', 'aboutBg', 'svcBg', 'infoBg']) {
        const r = ratio(rgb(t.accent), rgb(t[bg]));
        assert.ok(r >= 4.5, `${k} accent on ${bg} ${r.toFixed(2)}:1`);
      }
      const btn = ratio(rgb(t.bg), rgb(t.accent));
      assert.ok(btn >= 4.5, `${k} button text on accent ${btn.toFixed(2)}:1`);
      const sub = ratio(white(0.92, t.bookingBg), rgb(t.bookingBg));
      assert.ok(sub >= 4.5, `${k} booking subtitle ${sub.toFixed(2)}:1`);
      const bar = ratio(rgb(t.mid), rgb(t.bg));
      assert.ok(bar >= 4.5, `${k} preview label / mid on bg ${bar.toFixed(2)}:1`);
      const foot = ratio(rgb(t.footerAccent || t.accent), rgb(t.footerBg));
      assert.ok(foot >= 4.5, `${k} footer name ${foot.toFixed(2)}:1`);
    }
  });

  test(file + ': booking band and preview label use the readable colours on light looks', () => {
    assert.match(src, /p-booking-accent'\)\.style\.color = isDark \? t\.accent : 'rgba\(255,255,255,0\.92\)';/);
    assert.match(src, /p-booking-sub'\)\.style\.color = isDark \? 'rgba\(255,255,255,0\.65\)' : 'rgba\(255,255,255,0\.92\)';/);
    assert.match(src, /bar\.style\.color = isDark \? '' : t\.mid;/);
  });
}
