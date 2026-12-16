import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDemo, demoSlug, DEMO_DAYS } from '../src/demo.js';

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
