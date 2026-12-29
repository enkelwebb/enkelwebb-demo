// EW-RELEASE-PICWALK (2026-12-25): in both order forms a typed name like 'Åsa Öberg' showed as 'Asa Oberg'. Text inputs
// default to line-height:normal, which for the self-hosted Epilogue is shorter than a capital with a mark, so the input
// clipped the ring on Å and the dots on Ö/Ä (zoomed 3x in Chrome and WebKit at 320 and 1280 px with
// %LOCALAPPDATA%\Atlas\tmp\ew-picwalk-1157\capmark.mjs; before: cap-before/all.png, after: cap-14/all.png).
// line-height:1.4 shows the whole mark and keeps the box at 44-45 px on phones (it was 44). Own file, picked up by
// ew-site-tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const RULE = '.field input,.svc-row input,.team-member-header input{line-height:1.4;}';

for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
  test(`${f}: text inputs leave room for the marks on Å, Ä and Ö`, () => {
    const h = read(f);
    assert.ok(h.includes(RULE), 'line-height rule for every text input class');
    // No later rule may put the inputs back on a short line-height.
    const after = h.slice(h.indexOf(RULE) + RULE.length, h.indexOf('</style>'));
    assert.doesNotMatch(after, /input[^{}]*\{[^}]*line-height:\s*(normal|1(\.[0-3]\d*)?)\s*[;}]/, 'no later short line-height on inputs');
    // The inputs still use Epilogue, the font this was measured with.
    assert.match(h, /\.field input,\.field textarea,\.field select\{[^}]*font-family:'Epilogue'/);
  });
}

// EW-COLDREV-LOWS (2026-12-25, cold review LOW 7): the check above only reads the CSS text. This one measures it in Chrome
// and WebKit with the self-hosted Epilogue: for every visible text input, the ink of 'ÅÄÖ' above the baseline (canvas
// measureText) must fit in the space the input's line box gives above the baseline (half the leading + the font ascent).
// With line-height:normal (9847701) the ring on Å sticks out of it, so this fails there.
// Browser part needs Playwright (tests/layout-browser.mjs).
import { inBrowsers, open, skip } from './layout-browser.mjs';

test('order forms: the marks on Å, Ä and Ö fit inside every text input line (Chrome + WebKit, 320 and 1280 px)', { skip, timeout: 170000 }, async () => {
  const problems = [];
  let checked = 0;
  await inBrowsers(async (browser, name, base) => {
    for (const form of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) for (const w of [320, 1280]) {
      const { page, close } = await open(browser, base, `/${form}?paket=grund&bransch=el`, w, 800, { isMobile: name === 'chrome' && w < 800 });
      await page.evaluate(() => document.fonts.ready);
      const rows = await page.evaluate(() => {
        const ctx = document.createElement('canvas').getContext('2d'), out = [];
        for (const e of document.querySelectorAll('.field input, .svc-row input, .team-member-header input')) {
          if (!e.offsetParent || /^(checkbox|radio|hidden|file|range|color)$/.test(e.type)) continue;
          const s = getComputedStyle(e);
          ctx.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
          const ink = ctx.measureText('ÅÄÖ'), font = ctx.measureText('x');
          // the line box height: a number from line-height, or for 'normal' the height of one line in the same font
          let lh = parseFloat(s.lineHeight);
          if (!lh) { const d = document.createElement('div'); d.style.cssText = `position:absolute;font:${s.fontWeight} ${s.fontSize} ${s.fontFamily};line-height:normal;white-space:nowrap`; d.textContent = 'ÅÄÖ'; document.body.append(d); lh = d.getBoundingClientRect().height; d.remove(); }
          const room = (lh - font.fontBoundingBoxAscent - font.fontBoundingBoxDescent) / 2 + font.fontBoundingBoxAscent;
          out.push({ id: e.id || e.name || e.placeholder, ink: ink.actualBoundingBoxAscent, room, font: ctx.font });
        }
        return out;
      });
      await close();
      for (const r of rows) {
        checked++;
        // up to 0.5 px over is not a visible cut: the service name input (weight 400, WebKit 320 px) is 0.3 px over and a
        // 4x screenshot shows the whole ring; line-height:normal was 2 px over and cut the ring off
        if (r.ink > r.room + 0.5) problems.push(`${name} ${form} ${w}px #${r.id}: 'Å' needs ${r.ink.toFixed(1)} px above the baseline, the line gives ${r.room.toFixed(1)}`);
      }
    }
  });
  assert.ok(checked >= 16, `measured ${checked} inputs`);
  assert.deepEqual(problems, [], problems.join('\n'));
});
