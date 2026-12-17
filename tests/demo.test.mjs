import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDemo, demoSlug, bookingUrl, orderLink, DEMO_DAYS } from '../src/demo.js';

const mall1 = fs.readFileSync(new URL('../mall1.html', import.meta.url), 'utf8');

test('demo page: salon name and town in, sample salon and invented facts out', () => {
  const h = renderDemo(mall1, { name: 'Hårstudio Åsa', city: 'Gävle' });
  assert.match(h, /<meta name="robots" content="noindex, nofollow"\/>/);
  assert.match(h, /<title>Förslag — Hårstudio Åsa<\/title>/);
  assert.match(h, /Inte företagets officiella sida/);
  assert.match(h, /Välkommen till Hårstudio Åsa i Gävle\./);
  assert.match(h, /bilder på den här sidan är exempel/);
  for (const gone of ['Salongen Strand', 'Karlstad', 'Storgatan 22', 'Drop-in välkomnas', 'hej@salongenstrand', 'instagram.com', 'sendBeacon', 'tel:+46544567890'])
    assert.ok(!h.includes(gone), `still contains ${gone}`);
});

test('demo page: asset paths start at the site root (page lives at /demo/<slug>)', () => {
  const h = renderDemo(mall1, { name: 'X', city: 'Y' });
  assert.ok(!/(href|src|srcset)="(fonts|img)\//.test(h), 'relative href/src left');
  assert.ok(!/url\(['"]?(fonts|img)\//.test(h), 'relative css url left');
  assert.match(h, /href="\/fonts\//);
  assert.match(h, /url\(['"]?\/img\//);
});

test('demo page: company names are escaped, never HTML', () => {
  const h = renderDemo(mall1, { name: 'Klipp & <b>"Färg"</b>', city: 'Ö<script>' });
  assert.ok(!h.includes('<b>"Färg"</b>'));
  assert.ok(!h.includes('Ö<script>'));
  assert.match(h, /Klipp &amp; &lt;b&gt;&quot;Färg&quot;&lt;\/b&gt;/);
});

test('demo page: changed template fails loudly; empty name refused', () => {
  assert.throws(() => renderDemo(mall1.replace(/Salongen Strand/g, 'Annan Salong'), { name: 'X', city: 'Y' }), /Template changed.*name/);
  assert.throws(() => renderDemo(mall1, { name: '  ', city: 'Y' }), /company name/);
  assert.equal(renderDemo(mall1, { name: 'X', city: '' }).includes('Välkommen till X i er ort.'), true);
});

test('demo slug: Swedish letters, punctuation, 60-character cap at a word', () => {
  assert.equal(demoSlug('Hårstudio Åsa & Co AB'), 'harstudio-asa-co-ab');
  assert.equal(demoSlug('  !!  '), '');
  const long = demoSlug('Salong ' + 'Mycket Lång Namn '.repeat(6));
  assert.ok(long.length <= 60 && !long.endsWith('-'), long);
  assert.equal(DEMO_DAYS, 30);
});

test('demo v2: real address, phone and Bokadirekt page when the lead has them (2026-12-17)', () => {
  const h = renderDemo(mall1, { name: 'Hårstudio Åsa', city: 'Gävle', street: 'Drottninggatan 5', postcode: '803 20',
    phone: '+4626123456', phone_display: '026-12 34 56', website: 'https://www.bokadirekt.se/places/harstudio-asa-12345' });
  assert.ok(h.includes('Drottninggatan 5<br>'), 'street');
  assert.ok(h.includes('803 20 Gävle'), 'postcode + town');
  assert.ok(h.includes('<a href="tel:+4626123456">026-12 34 56</a>'), 'phone link');
  assert.ok(!h.includes('href="https://www.bokadirekt.se"'), 'generic Bokadirekt links replaced');
  assert.ok(h.includes('href="https://www.bokadirekt.se/places/harstudio-asa-12345"'), 'own booking page');
  assert.ok(!h.includes('Ert telefonnummer'), 'no placeholder');
  assert.ok(renderDemo(mall1, { name: 'X', city: 'Gävle', street: 'G 1', postcode: '80320' }).includes('803 20 Gävle'), 'postcode spaced');
});

test('demo v2: doubtful facts fall back to the placeholders, never invented', () => {
  const h = renderDemo(mall1, { name: 'X', city: 'Y', phone: '12345', website: 'https://evil.example/bokadirekt.se' });
  assert.ok(h.includes('Ert telefonnummer'), 'bad phone -> placeholder');
  assert.ok(h.includes('href="https://www.bokadirekt.se"'), 'non-Bokadirekt site not linked as booking');
  assert.equal(bookingUrl('http://www.bokadirekt.se/places/a'), null, 'http refused');
  assert.equal(bookingUrl('https://www.bokadirekt.se/'), null, 'bare home page is not their page');
  assert.equal(bookingUrl('https://notbokadirekt.se/places/a'), null, 'look-alike host refused');
  const x = renderDemo(mall1, { name: 'X', city: 'Y', street: '<b>Gata</b> 1', phone_display: '<i>', phone: '+46701234567' });
  assert.ok(x.includes('&lt;b&gt;Gata&lt;/b&gt; 1') && x.includes('>&lt;i&gt;</a>'), 'escaped');
});

test('demo v2: banner links the pre-filled order form (one-click order)', () => {
  const h = renderDemo(mall1, { name: 'Hår & Co AB', city: 'Gävle', street: 'Gatan 1', postcode: '80320', phone: '+4626123456' });
  const m = h.match(/<div class="demo-banner">.*?href="([^"]*enkel-webb-formular[^"]*)"/);
  assert.ok(m, 'order link in banner');
  const u = new URL(m[1].replace(/&amp;/g, '&'), 'https://enkelwebben.se');
  assert.equal(u.pathname, '/enkel-webb-formular');
  assert.equal(u.searchParams.get('namn'), 'Hår & Co AB');
  assert.equal(u.searchParams.get('telefon'), '+4626123456');
  assert.equal(u.searchParams.get('adress'), 'Gatan 1, 80320 Gävle');
  assert.equal(u.searchParams.get('paket'), 'grund');
  assert.equal(new URL(orderLink({ name: 'X', phone: 'bad' }), 'https://e.se').searchParams.has('telefon'), false);
});
