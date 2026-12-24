// W53 (2026-12-22): what search engines and link previews read. Static checks, no network.
// Run: node --test tests/seo.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const exists = f => existsSync(new URL('../' + f, import.meta.url));
const meta = (html, prop) => (html.match(new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`)) || [])[1];

test('every sitemap page is deployed, indexable and names itself as canonical', () => {
  const locs = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  assert.ok(locs.length >= 3);
  const allow = read('.assetsignore');
  for (const loc of locs) {
    const file = loc === 'https://enkelwebben.se/' ? 'index.html' : loc.replace('https://enkelwebben.se/', '') + '.html';
    assert.match(allow, new RegExp('^!/' + file.replace('.', '\\.') + '$', 'm'), file + ' on the deploy allowlist');
    const html = read(file);
    assert.ok(!/<meta name="robots" content="[^"]*noindex/.test(html), file + ' is not noindex');
    assert.ok(html.includes(`<link rel="canonical" href="${loc}"/>`), file + ' canonical is ' + loc);
  }
  assert.match(read('robots.txt'), /^Sitemap: https:\/\/enkelwebben\.se\/sitemap\.xml$/m);
});

test('share picture: a real 1200x630 JPEG on the indexable pages', () => {
  const jpg = readFileSync(new URL('../img/dela-enkelwebben.jpg', import.meta.url));
  assert.equal(jpg.readUInt16BE(0), 0xFFD8, 'JPEG');
  let i = 2, size;
  while (i < jpg.length) {   // find the frame header (SOF0/SOF2) for the pixel size
    const marker = jpg.readUInt16BE(i), len = jpg.readUInt16BE(i + 2);
    if (marker === 0xFFC0 || marker === 0xFFC2) { size = [jpg.readUInt16BE(i + 7), jpg.readUInt16BE(i + 5)]; break; }
    i += 2 + len;
  }
  assert.deepEqual(size, [1200, 630]);
  // EW-SITEWALK-LOWS: the personal order link from a demo (noindex) gets shared too, so it has the same preview
  for (const f of ['index.html', 'integritet.html', 'enkel-webb-formular-public.html', 'enkel-webb-formular.html']) {
    const html = read(f);
    assert.equal(meta(html, 'og:image'), 'https://enkelwebben.se/img/dela-enkelwebben.jpg', f);
    assert.equal(meta(html, 'twitter:card'), 'summary_large_image', f);
    for (const k of ['og:title', 'og:description']) assert.ok(meta(html, k), f + ' ' + k);
  }
});

test('front page structured data: only facts the page itself shows', () => {
  const html = read('index.html');
  const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data['@type'], 'ProfessionalService');
  assert.equal(data.name, 'EnkelWebben');
  assert.ok(html.includes('href="mailto:' + data.email + '"'), 'e-mail as on the page');
  assert.ok(html.includes('href="tel:' + data.telephone + '"'), 'phone as on the page');
  assert.ok(html.includes(data.founder.name), 'owner as on the page');
  assert.ok(html.includes(data.address.addressLocality), 'town as on the page');
  // No price, offer or terms facts and no ID numbers in the structured data: those live in the page text only.
  assert.ok(!/offers|priceRange|price|vatID|taxID|identifier/i.test(JSON.stringify(data)));
  for (const u of [data.logo, data.image]) assert.ok(exists(u.replace('https://enkelwebben.se/', '')), u);
});

test('front page loads only its own two font families, the visible ones first', () => {
  const html = read('index.html');
  assert.ok(!/<link[^>]*fonts\/fonts\.css/.test(html), 'no render-blocking fonts.css');
  for (const f of html.matchAll(/url\((fonts\/[^)]+)\)/g)) assert.ok(exists(f[1]), f[1]);
  for (const f of html.matchAll(/<link rel="preload" href="([^"]+)" as="font" type="font\/woff2" crossorigin\/>/g)) assert.ok(exists(f[1]), f[1]);
  assert.equal([...html.matchAll(/rel="preload"[^>]*as="font"/g)].length, 2);
});
