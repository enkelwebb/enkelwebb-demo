// EW-NAILS (2026-12-23): nail studios get nail services in their demo and in the order form opened from it.
// EW-DEMO-WALK found that 15 of the 118 beauty leads (SNI 96.220) in the pool are nail studios (all 15 say nail/nails in
// the name) but got the beauty set with a facial treatment first. Prices: ranges from six public Swedish nail studio price
// lists, read 2026-12-23 (vault projects/enkelwebben/nails-services-2026-12-23.md). Names below are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as demo from '../src/demo.js';

const { renderDemoFor, orderLink, isBeauty } = demo;
const mall1 = fs.readFileSync(new URL('../mall1.html', import.meta.url), 'utf8');
const form = fs.readFileSync(new URL('../enkel-webb-formular.html', import.meta.url), 'utf8');
const services = h => [...h.matchAll(/<p class="service-name">([^<]*)<\/p>\s*<p class="service-desc">[^<]*<\/p>\s*<p class="service-price">([^<]*)<\/p>/g)].map(m => [m[1], m[2]]);

const NAIL_NAMES = ['Lilja Nails AB', 'Nails by Exempel AB', 'Exempel Nail & Eyelash Studio AB', 'Exempel Nails & Lashes AB', 'Right Nail Exempel AB',
  'exempel nails AB', 'NAGELSTUDIO LILJA AB', 'Lyxnaglar i Gävle AB', 'Exempel Nailbar AB', 'Exempel Nailstudio AB', 'Manikyrstudion Exempel AB', 'Naglar & Fransar Exempel AB'];
// beauty leads that are not nail studios, including names with a word that only looks like "nail"
const NOT_NAILS = ['Hudstudion Prov AB', 'Exempel Estetik AB', 'Exempel Face & Body AB', 'Snail Skin Spa AB', 'Nailah Hudvård AB', 'Exempel Fotvård AB',
  'Studio Eyes N\' Brows Exempel AB', 'Exempel Lashes and Beauty AB', 'Dagny Lindell AB'];

test('isNails: a beauty lead whose name says nails, nothing else', () => {
  assert.equal(typeof demo.isNails, 'function', 'demo.js exports isNails');
  for (const name of NAIL_NAMES) assert.ok(demo.isNails({ name, kind: 'beauty' }), `${name} is a nail studio`);
  for (const name of NOT_NAILS) assert.ok(!demo.isNails({ name, kind: 'beauty' }), `${name} is not a nail studio`);
  // Only beauty leads (SNI 96.220) switch: a hair salon or barber with nails in the name keeps its own page, trades never
  for (const [name, kind] of [['Hår & Nails Exempel AB', 'salon'], ['Lilja Nails AB', 'salon'], ['Lilja Nails AB', undefined],
    ['Nails & Barber Exempel', 'beauty'], ['Nails Exempel', 'barber'], ['Nagel El AB', 'trades'], ['Naglar VVS AB', 'plumbing']])
    assert.ok(!demo.isNails({ name, kind }), `${name} (${kind}) stays as it is`);
  assert.ok(!demo.isNails() && !demo.isNails({}), 'no lead = no nails');
});

test('nail studio demo: nail services with example prices, no facial, order link pre-fills nails', () => {
  const lead = { name: 'Lilja Nails AB', city: 'Gävle', kind: 'beauty', slug: 'lilja-nails-ab', phone: '+46705550101', phone_display: '070-555 01 01' };
  const h = renderDemoFor(mall1, lead);
  assert.deepEqual(services(h), [['Gellack', '450 kr'], ['Nagelförlängning', '600 kr'], ['Påfyllning', '550 kr']]);
  for (const s of ['Exempel på tjänster och priser. Byts mot era egna.', 'Professionell nagelvård för dig.', 'Tid för<br>dig själv',
    'Vi lyssnar, ger råd och tar hand om dig.', 'gelé eller akryl'])
    assert.ok(h.includes(s), `missing ${s}`);
  assert.doesNotMatch(h, /Ansiktsbehandling|Bryn & fransar|skönhetsvård för dig/, 'facial-first beauty set left');
  assert.doesNotMatch(h, /Färgning|Klippning|hårvård|ditt hår|frisör/i, 'hair salon words left');
  assert.equal((h.match(/class="service-item/g) || []).length, 3);
  // both order buttons (banner and end of page) open the form with the nail services
  assert.equal((h.match(/href="\/enkel-webb-formular\?[^"]*tjanster=nails/g) || []).length, 2);
  assert.doesNotMatch(h, /tjanster=beauty/);
  assert.match(orderLink(lead), /tjanster=nails/);
  // still a beauty demo otherwise (beauty landing page), but with a nail photo and a nail share picture (EW-NAIL-PHOTO)
  assert.ok(isBeauty(lead));
  assert.ok(h.includes('https://enkelwebben.se/hemsida-for-skonhetssalonger'));
  assert.ok(h.includes("url('/img/nails-polish-600.webp')"), 'the about photo is the nail photo');
  assert.ok(h.includes('content="https://enkelwebben.se/img/dela-naglar.jpg"'), 'the share picture is the nail photo');
  assert.doesNotMatch(h, /makeup-portrait-600\.webp|dela-skonhet\.jpg/, 'no makeup photo left on a nail demo');
  // a delivery is built from the same function: it renders (the order's own services replace these in ew-deliver.mjs)
  const d = renderDemoFor(mall1, { ...lead, delivery: true });
  assert.ok(d.includes('<div class="services-grid">') && d.includes('Gellack'));
});

test('other beauty, hair and barber demos keep their own services', () => {
  const b = renderDemoFor(mall1, { name: 'Hudstudion Prov AB', city: 'Gävle', kind: 'beauty', slug: 'hudstudion-prov-ab' });
  assert.deepEqual(services(b).map(s => s[0]), ['Ansiktsbehandling', 'Manikyr', 'Bryn & fransar']);
  assert.ok(b.includes('Professionell skönhetsvård för dig.') && b.includes('tjanster=beauty') && !b.includes('tjanster=nails'));
  const s = renderDemoFor(mall1, { name: 'Hår & Nails Exempel AB', city: 'Gävle', kind: 'salon', slug: 'x' });
  assert.ok(s.includes('<p class="service-name">Färgning</p>') && !/tjanster=/.test(s), 'a hair salon with nails in the name stays a hair salon');
  const r = renderDemoFor(mall1, { name: 'Nails & Barber Exempel', city: 'Gävle', kind: 'beauty', slug: 'x' });
  assert.ok(r.includes('Herrklippning') && r.includes('tjanster=barber') && !r.includes('Gellack'), 'a barber name stays barber');
});

test('EW-NAIL-PHOTO: only nail studios get the nail photo; beauty, hair and barber photos stay', () => {
  const photos = h => ({ about: (h.match(/\.about-img \{[^}]*url\('\/img\/([^']+)'\)/) || [])[1], share: (h.match(/img\/(dela-[a-z]+\.jpg)/) || [])[1] });
  const lead = (name, kind) => ({ name, city: 'Gävle', kind, slug: 'x' });
  assert.deepEqual(photos(renderDemoFor(mall1, lead('Lilja Nails AB', 'beauty'))), { about: 'nails-polish-600.webp', share: 'dela-naglar.jpg' });
  assert.deepEqual(photos(renderDemoFor(mall1, lead('Lyxnaglar i Gävle AB', 'beauty'))), { about: 'nails-polish-600.webp', share: 'dela-naglar.jpg' });
  assert.deepEqual(photos(renderDemoFor(mall1, lead('Hudstudion Prov AB', 'beauty'))), { about: 'makeup-portrait-600.webp', share: 'dela-skonhet.jpg' });
  assert.deepEqual(photos(renderDemoFor(mall1, lead('Hår & Nails Exempel AB', 'salon'))), { about: 'long-hair-900.webp', share: 'dela-salong.jpg' });
  assert.deepEqual(photos(renderDemoFor(mall1, lead('Nails & Barber Exempel', 'beauty'))), { about: 'barber-haircut-600.webp', share: 'dela-barber.jpg' });
  // a delivered nail studio page (ew-deliver.mjs builds the Grund page from renderDemoFor with delivery: true) keeps the nail photo
  assert.ok(renderDemoFor(mall1, { ...lead('Lilja Nails AB', 'beauty'), delivery: true }).includes("url('/img/nails-polish-600.webp')"));
  // the files are there, real images of the same size and weight class as the other demo photos, and credited
  const webp = fs.readFileSync(new URL('../img/nails-polish-600.webp', import.meta.url));
  assert.equal(webp.toString('ascii', 0, 4) + webp.toString('ascii', 8, 12), 'RIFFWEBP');
  assert.ok(webp.length > 5000 && webp.length < 80000, `nails-polish-600.webp is ${webp.length} bytes`);
  const jpg = fs.readFileSync(new URL('../img/dela-naglar.jpg', import.meta.url));
  assert.ok(jpg[0] === 0xff && jpg[1] === 0xd8 && jpg.length < 60000, `dela-naglar.jpg is a small JPEG (${jpg.length} bytes)`);
  const credits = fs.readFileSync(new URL('../img/CREDITS.md', import.meta.url), 'utf8');
  assert.match(credits, /`nails-polish-600\.webp` \| https:\/\/images\.unsplash\.com\/photo-1457972729786-0411a3b2b626[^|]*Kris Atomic, Unsplash License/);
  assert.match(credits, /naglar = nails-polish-600/);
  assert.match(credits, /unsplash\.com\/photos\/person-doing-manicure-Xa8fX8bQCgs[^|]*unsplash\.com\/license read 2026-12-23/, 'photo page and licence page with the date read');
});

test('the order form opened from a nail demo pre-fills the same services and prices as the demo', () => {
  const branch = form.match(/get\('tjanster'\) === 'nails'\)\s*\{([\s\S]*?)\n  \}/);
  assert.ok(branch, 'the form has a tjanster=nails branch');
  const calls = [...branch[1].matchAll(/addService\('([^']*)','([^']*)','([^']*)'\)/g)].map(m => m.slice(1));
  const shown = services(renderDemoFor(mall1, { name: 'Lilja Nails AB', city: 'Gävle', kind: 'beauty', slug: 'x' }));
  assert.deepEqual(calls.map(c => [c[0], c[1]]), shown, 'names and prices match the demo');
  for (const [, , dur] of calls) assert.match(dur, /^(\d+min|\dh( \d+min)?)$/, `duration ${dur} is one of the form's options`);
  // a nail studio has no hairdressers either (same wording as the beauty branch, W49)
  assert.match(branch[1], /replace\('salongens frisörer', 'de som jobbar hos er'\)/);
  assert.match(branch[1], /team-add'\)\.textContent = '\+ Lägg till medarbetare'/);
  // the nails branch comes before the plain salon default, so the example check (ew-order-examples.mjs) reads it as its own set
  assert.ok(form.indexOf("=== 'nails')") < form.indexOf("addService('Klippning','350 kr','30min')"));
});
