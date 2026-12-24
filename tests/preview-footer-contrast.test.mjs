// EW-SITEWALK-LOWS (2026-12-24): the order-form preview footer text is readable in every look (WCAG AA, 4.5:1).
// The light looks have a dark footer, so they carry footerMid / footerAccent; the preview uses those there.
// Run: node --test tests/preview-footer-contrast.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lum = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
  .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  .reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

for (const file of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
  test(file + ': footer name and copyright reach 4.5:1 in every look', () => {
    const src = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    const themes = Function('return ' + src.match(/const THEMES = (\{[\s\S]*?\r?\n\});/)[1])();
    assert.equal(Object.keys(themes).length, 6);
    assert.match(src, /p-footer-logo'\)\.style\.color = t\.footerAccent \|\| t\.accent;/);
    assert.match(src, /p-footer-copy'\)\.style\.color = t\.footerMid \|\| t\.mid;/);
    for (const [k, t] of Object.entries(themes)) {
      const copy = ratio(t.footerMid || t.mid, t.footerBg), logo = ratio(t.footerAccent || t.accent, t.footerBg);
      assert.ok(copy >= 4.5, `${k} copyright ${copy.toFixed(2)}:1`);
      assert.ok(logo >= 4.5, `${k} footer name ${logo.toFixed(2)}:1`);
    }
  });
}
