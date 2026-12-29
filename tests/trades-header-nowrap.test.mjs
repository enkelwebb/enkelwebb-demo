// EW-RELEASE-PICWALK (2026-12-25): a trades demo for 'Provfärg Måleri & Fasadservice i Västra Götaland AB' (52 characters;
// SCB names this long exist) squeezed the computer-size header at 1280 px: 'Om / oss', 'Exempel: öppet / nu' and the phone
// button '070-555 01 / 07' each broke over two lines (picture walk, 1280 px). Links, status and phone button now never wrap
// and the company name takes the lines it needs (2 lines at 1100-1440 px, 4 at 1001 px; header 106-135 px). Measured in
// Chrome and WebKit at 801-1440 px with %LOCALAPPDATA%\Atlas\tmp\ew-picwalk-1157\navwrap.mjs. Own file, run by ew-site-tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDemoFor, templatePath } from '../src/demo.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const RULE = /\.nav-links a, \.nav-status \{ white-space: nowrap; \}\s*\.logo \{ min-width: 0; \}/;

test('trades templates: header links, status and phone button never wrap', () => {
  for (const f of ['mall3.html', 'mall3-vvs.html', 'mall3-maleri.html']) {
    const h = read(f);
    assert.match(h, RULE, f);
    assert.ok(h.search(RULE) < h.indexOf('@media (max-width: 1000px)'), f + ': base rule, before the smaller-screen rules');
  }
});

test('a long-named trades demo keeps the rule', () => {
  const name = 'Provfärg Måleri & Fasadservice i Västra Götaland AB';
  for (const kind of ['trades', 'plumbing', 'painting']) {
    const h = renderDemoFor(read(templatePath(kind).slice(1) + '.html'), { kind, name, city: 'Trollhättan', street: 'Färggränd 5', postcode: '46136', phone: '+46705550107', phone_display: '070-555 01 07', slug: 'prov-' + kind });
    assert.match(h, RULE, kind);
    assert.ok(h.includes('Provfärg Måleri &amp; Fasadservice i Västra Götaland AB') || h.includes(name), kind + ': name on the page');
  }
});

// EW-COLDREV-LOWS (2026-12-25, cold review LOW 7): the checks above only read the CSS text. This one measures the rendered
// header in Chrome and WebKit, so another rule that brings the fault back turns it red (it fails on 9847701).
// Browser part needs Playwright (tests/layout-browser.mjs).
import { readPage as readLayoutPage, inBrowsers, open, skip } from './layout-browser.mjs';

test('trades header with a 52-character name: no link, status or phone button split, name clear of the menu (Chrome + WebKit)', { skip, timeout: 170000 }, async () => {
  const virtual = {};
  for (const kind of ['trades', 'plumbing', 'painting'])
    virtual['/hdr-' + kind] = renderDemoFor(readLayoutPage(templatePath(kind).slice(1) + '.html'), { kind, name: 'Provfärg Måleri & Fasadservice i Västra Götaland AB', city: 'Trollhättan', street: 'Färggränd 5', postcode: '46136', phone: '+46705550107', phone_display: '070-555 01 07', slug: 'prov-' + kind });
  const problems = [];
  await inBrowsers(async (browser, name, base) => {
    for (const p of Object.keys(virtual)) for (const w of [801, 1001, 1280, 1440]) {
      const { page, close } = await open(browser, base, p, w, 800);
      await page.evaluate(() => document.fonts.ready);
      const r = await page.evaluate(() => {
        const split = [];
        for (const e of document.querySelectorAll('.nav-links a, .nav-status')) {
          if (!e.offsetParent) continue;
          // text only (a status dot or an icon sits at its own height and is not a second line)
          const tops = new Set(), walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
          for (let n; (n = walker.nextNode());) { if (!n.textContent.trim()) continue; const rg = document.createRange(); rg.selectNodeContents(n); for (const x of rg.getClientRects()) if (x.width > 1) tops.add(Math.round(x.top / 8)); }
          if (tops.size > 1) split.push(e.innerText.replace(/\s+/g, ' '));
        }
        const logo = document.querySelector('.site-header .logo').getBoundingClientRect(), links = document.querySelector('.nav-links').getBoundingClientRect();
        return { split, overlap: Math.round(logo.right - links.left), over: document.documentElement.scrollWidth - innerWidth };
      });
      await close();
      if (r.split.length) problems.push(`${name} ${p} ${w}px: split over two lines: ${r.split.join(' | ')}`);
      if (r.overlap > 0) problems.push(`${name} ${p} ${w}px: name runs ${r.overlap} px into the menu`);
      if (r.over > 0) problems.push(`${name} ${p} ${w}px: ${r.over} px sideways scroll`);
    }
  }, virtual);
  assert.deepEqual(problems, [], problems.join('\n'));
});
