import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { shareTags, renderDemo, renderDemoFor, templatePath, demoSlug, bookingUrl, orderLink, DEMO_DAYS } from '../src/demo.js';

const mall1 = fs.readFileSync(new URL('../mall1.html', import.meta.url), 'utf8');

test('demo page: salon name and town in, sample salon and invented facts out', () => {
  const h = renderDemo(mall1, { name: 'Hårstudio Åsa', city: 'Gävle' });
  assert.match(h, /<meta name="robots" content="noindex, nofollow"\/>/);
  assert.match(h, /<title>Förslag — Hårstudio Åsa<\/title>/);
  assert.match(h, /Inte företagets officiella sida/);
  assert.match(h, /Välkommen till Hårstudio Åsa i Gävle\./);
  assert.match(h, /bilder på den här sidan är exempel/);
  for (const gone of ['Salongen Strand', 'Karlstad', 'Storgatan 22', 'Drop-in välkomnas', 'hej@salongenstrand', 'instagram.com', 'tel:+46544567890'])
    assert.ok(!h.includes(gone), `still contains ${gone}`);
  // The site's cookie-free counter stays (plan C6: was the demo opened?); it only sends from enkelwebben.se.
  assert.equal((h.match(/sendBeacon\('\/api\/hit'/g) || []).length, 1);
  assert.match(h, /enkelwebben\\.se\$/);
});

test('demo page: asset paths start at the site root (page lives at /demo/<slug>)', () => {
  const h = renderDemo(mall1, { name: 'X', city: 'Y' });
  assert.ok(!/(href|src|srcset)="(fonts|img)\//.test(h), 'relative href/src left');
  assert.ok(!/url\(['"]?(fonts|img)\//.test(h), 'relative css url left');
  assert.match(h, /href="\/fonts\//);
  assert.match(h, /url\(['"]?\/img\//);
});

test('salon hero on phones: a small crop of the same photo in every salon demo, both urls at the site root (W53b)', () => {
  // mall1's hero is a CSS background: phones get salon-interior-phone (60 kB) in a media query instead of the 1600 (140 kB).
  assert.match(mall1, /@media \(max-width: 600px\) and \(max-aspect-ratio: 3\/4\) \{\s*\.hero-bg \{[^}]*url\('img\/salon-interior-phone\.webp'\)/);
  const phone = fs.statSync(new URL('../img/salon-interior-phone.webp', import.meta.url)).size;
  const big = fs.statSync(new URL('../img/salon-interior-1600.webp', import.meta.url)).size;
  assert.ok(phone < big / 2, `phone photo ${phone} bytes, 1600 ${big}`);
  for (const [what, row] of [['salon', { name: 'Hårstudio Åsa', city: 'Gävle' }], ['barber', { name: 'Provs Barbershop', city: 'Gävle' }],
    ['beauty', { name: 'Hudstudion Prov', city: 'Gävle', kind: 'beauty' }]]) {
    const h = renderDemoFor(mall1, row);
    assert.ok(h.includes("url('/img/salon-interior-1600.webp')") && h.includes("url('/img/salon-interior-phone.webp')"), what);
  }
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

test('demo slug: an apostrophe joins the word (EW-DEMO-SWEEP: johnssons, not johnsson-s)', () => {
  assert.equal(demoSlug("Johnsson's Herrfrisering AB"), 'johnssons-herrfrisering-ab');
  assert.equal(demoSlug("ÖBERG'S GM MÅLERI AKTIEBOLAG"), 'obergs-gm-maleri-aktiebolag');
  assert.equal(demoSlug('L’Anima Hudvård AB'), 'lanima-hudvard-ab');
  assert.equal(demoSlug("Style n' Lab AB"), 'style-n-lab-ab');
});

test('trades demo: a post box stays in the address but never becomes the map pin (EW-DEMO-SWEEP)', () => {
  for (const [file, kind] of [['mall3', 'trades'], ['mall3-vvs', 'plumbing'], ['mall3-maleri', 'painting']]) {
    const tpl = fs.readFileSync(new URL(`../${file}.html`, import.meta.url), 'utf8');
    const box = renderDemoFor(tpl, { kind, name: 'X AB', city: 'Borlänge', street: 'BOX 5038', postcode: '78105', slug: 'x-ab' });
    assert.match(box, /<address>Box 5038<br>781 05 Borlänge<\/address>/, kind);
    assert.ok(!/Box(%20| )5038(%2C|,)/.test(box.replace(/<address>[^]*?<\/address>|<p class="map-ask-address">[^]*?<\/p>/g, '')), kind + ': box in map');
    assert.match(box, /data-title="Karta över Borlänge"/, kind);
    assert.match(box, /query=Borl%C3%A4nge%2C%20Sverige"/, kind);
    const both = renderDemoFor(tpl, { kind, name: 'X AB', city: 'Gävle', street: 'NOBELVÄGEN 2  BOX 975', slug: 'x-ab' });
    assert.match(both, /data-title="Karta över Nobelvägen 2, Gävle"/, kind);
    assert.match(both, /query=Nobelv%C3%A4gen%202%2C%20G%C3%A4vle%2C%20Sverige"/, kind);
    const plain = renderDemoFor(tpl, { kind, name: 'X AB', city: 'Gävle', street: 'BOXHOLMSGATAN 4', slug: 'x-ab' });
    assert.match(plain, /data-title="Karta över Boxholmsgatan 4, Gävle"/, kind + ': a street named Box... stays');
  }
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
  assert.equal(u.searchParams.get('adress'), 'Gatan 1, 803 20 Gävle', 'postcode spaced as on the demo (W49b)');
  assert.equal(u.searchParams.get('paket'), 'grund');
  assert.equal(u.searchParams.has('demo'), false, 'no slug given -> no demo param');
  const withSlug = renderDemo(mall1, { name: 'X', city: 'Y', slug: 'har-co-ab' }).match(/href="([^"]*enkel-webb-formular[^"]*)"/)[1].replace(/&amp;/g, '&');
  assert.equal(new URL(withSlug, 'https://e.se').searchParams.get('demo'), 'har-co-ab', 'order link names the demo');
  assert.equal(new URL(orderLink({ name: 'X', slug: 'Bad Slug!' }), 'https://e.se').searchParams.has('demo'), false, 'odd slug dropped');
  assert.equal(new URL(orderLink({ name: 'X', phone: 'bad' }), 'https://e.se').searchParams.has('telefon'), false);
});

// ── Opening hours and rating from Google, fetched live (2026-12-17) ──
import { hoursLines, ratingLine } from '../src/demo.js';
const G = ['måndag: 09:00 – 18:00', 'tisdag: 09:00 – 18:00', 'onsdag: 09:00 – 18:00', 'torsdag: 09:00 – 19:00',
  'fredag: 09:00 – 18:00', 'lördag: 10:00 – 14:00', 'söndag: Stängt'];

test('demo facts: Google opening hours grouped into short Swedish lines', () => {
  assert.deepEqual(hoursLines(G), ['Mån–Ons 09:00–18:00', 'Tor 09:00–19:00', 'Fre 09:00–18:00', 'Lör 10:00–14:00', 'Sön Stängt']);
  assert.deepEqual(hoursLines(G.map((s, i) => i < 5 ? s.split(':')[0] + ': 10:00–12:00, 13:00–18:00' : s)).slice(0, 1), ['Mån–Fre 10:00–12:00, 13:00–18:00']);
  const all = G.map(s => s.split(':')[0] + ': Öppet dygnet runt');
  assert.deepEqual(hoursLines(all), ['Mån–Sön Öppet dygnet runt']);
});

test('demo facts: odd hours data shows nothing (never guessed)', () => {
  assert.equal(hoursLines(null), null);
  assert.equal(hoursLines(G.slice(0, 6)), null, 'six days');
  assert.equal(hoursLines([...G.slice(1), G[0]]), null, 'wrong day order');
  assert.equal(hoursLines(G.map((s, i) => i ? s : 'måndag: <b>x</b>')), null, 'markup');
  assert.equal(hoursLines(G.map((s, i) => i ? s : 'Monday: 9:00 AM – 6:00 PM')), null, 'English');
});

test('demo facts: rating only when it helps the salon', () => {
  assert.equal(ratingLine(4.75, 123), '4,8 av 5 på Google (123 omdömen)');
  assert.equal(ratingLine(3.9, 200), null, 'under 4');
  assert.equal(ratingLine(5, 4), null, 'too few reviews');
  assert.equal(ratingLine(undefined, undefined), null);
});

test('demo facts: page asks /fakta after load and builds text only', () => {
  const h = renderDemo(mall1, { name: 'X', city: 'Y' });
  assert.ok(h.includes('id="demo-hours"'), 'hours block marked');
  assert.ok(h.includes('id="demo-note"'), 'footer note marked');
  assert.ok(h.includes("+'/fakta'"), 'script asks /fakta');
  assert.ok(h.includes('Källa: Google Maps'), 'Google attribution');
  assert.ok(!/innerHTML/.test(h.slice(h.indexOf('demo-hours'))), 'no innerHTML from the answer');
  assert.ok(h.includes('Mån – Fre &nbsp; 09:00 – 18:00'), 'example hours stay until Google answers');
  assert.equal((h.match(/<\/body>/g) || []).length, 1);
});

const mall3 = fs.readFileSync(new URL('../mall3.html', import.meta.url), 'utf8');
test('trades demo (mall3): company, town, address and phone in; Norrbergs El and Björkvik out', () => {
  const h = renderDemoFor(mall3, { kind: 'trades', name: 'Gävle El & Data AB', city: 'Gävle', street: 'Södra Kungsgatan 12', postcode: '80255', phone: '+46261234567', phone_display: '026-12 34 56', slug: 'gavle-el-data-ab' });
  assert.match(h, /<meta name="robots" content="noindex, nofollow"\/>/);
  assert.match(h, /<title>Förslag — Gävle El &amp; Data AB<\/title>/);
  assert.match(h, /Inte företagets officiella sida/);
  assert.match(h, /Din elektriker i&nbsp;Gävle/);
  assert.match(h, /Södra Kungsgatan 12<br>802 55 Gävle/);
  assert.match(h, /href="tel:\+46261234567"/);
  assert.match(h, /Ring 026-12 34 56/);
  assert.match(h, /data-map="https:\/\/www\.google\.com\/maps\?q=S%C3%B6dra%20Kungsgatan%2012%2C%20G%C3%A4vle%2C%20Sverige&amp;output=embed/);
  assert.match(h, /maps\/search\/\?api=1&amp;query=S%C3%B6dra%20Kungsgatan%2012%2C%20G%C3%A4vle%2C%20Sverige"/);
  assert.match(h, /<p class="map-ask-address">Södra Kungsgatan 12<br>802 55 Gävle<\/p>/);
  assert.match(h, /enkel-webb-formular\?[^"]*demo=gavle-el-data-ab/);
  for (const gone of ['Norrberg', 'norrbergsel', 'Björkvik', 'Verkstadsgatan', 'Påhittad adress', '556xxx', 'demonummer', 'tel:+46000000000', 'Exempelkarta', 'Sjöängen'])
    assert.ok(!h.includes(gone), `still contains ${gone}`);
  assert.equal((h.match(/sendBeacon\('\/api\/hit'/g) || []).length, 1, 'trades demo keeps the counter');
  assert.ok(!/(href|src)="(img|fonts)\//.test(h), 'asset paths start at the root');
  assert.equal((h.match(/<\/body>/g) || []).length, 1);
  assert.match(h, /<ul class="places" aria-label="Orter där vi arbetar"><li>Gävle<\/li><\/ul>/, 'service area keeps its label (no literal $1)');
});
test('demo link preview: own name, says example, right trade picture that exists, not on the paid page (W30)', () => {
  const page = (file, row) => renderDemoFor(fs.readFileSync(new URL(`../${file}.html`, import.meta.url), 'utf8'), { city: 'Falun', slug: 'x', ...row });
  for (const [file, kind, name, photo] of [['mall1', 'salon', 'HÅR & FÄRG "SAX" AB', 'salong'], ['mall1', 'salon', 'Falu Barbershop AB', 'barber'], ['mall1', 'beauty', 'Falu Hud AB', 'skonhet'],
    ['mall3', 'trades', 'X El AB', 'el'], ['mall3-vvs', 'plumbing', 'X Rör AB', 'vvs'], ['mall3-maleri', 'painting', 'X Måleri AB', 'maleri']]) {
    const h = page(file, { kind, name }), og = Object.fromEntries([...h.matchAll(/<meta property="og:(\w+)" content="([^"]*)"\/>/g)].map(m => [m[1], m[2]]));
    assert.equal(og.image, `https://enkelwebben.se/img/dela-${photo}.jpg`, name);
    assert.ok(fs.existsSync(new URL(`../img/dela-${photo}.jpg`, import.meta.url)), photo);
    assert.match(og.title, /^Förslag på hemsida till ./); assert.match(og.description, /exempel.*Inte företagets officiella sida/);
    assert.match(h, /<meta name="robots" content="noindex, nofollow"\/>/);
    assert.ok(!/og:/.test(page(file, { kind, name, delivery: true })), 'the paid page gets its own from ew-extras.mjs');
  }
  assert.match(shareTags({ name: 'HÅR & FÄRG "SAX" AB' }), /till Hår &amp; Färg &quot;Sax&quot; AB"/);
});
test('salon pages: nothing stays invisible when the script fails or the page is printed (W31)', () => {
  for (const f of ['mall1', 'mall2']) {
    const h = fs.readFileSync(new URL(`../${f}.html`, import.meta.url), 'utf8');
    assert.match(h, /<noscript><style>\.reveal\{opacity:1!important/); assert.match(h, /@media print\{\.reveal\{opacity:1!important/);
    assert.ok(h.includes('html:not(.reveal-ready) .reveal{animation:reveal-anyway') && h.indexOf("classList.add('reveal-ready')") > h.indexOf('observer.observe(el)'), f);
  }
});
test('no template and no demo loads a map by itself: address, button and link first, one map per page (W29)', () => {
  for (const [file, kind, n] of [['mall1', null, 0], ['mall2', null, 1], ['mall3', 'trades', 1], ['mall3-vvs', 'plumbing', 1], ['mall3-maleri', 'painting', 1]]) {
    const t = fs.readFileSync(new URL(`../${file}.html`, import.meta.url), 'utf8');
    const pages = [t, ...(kind ? [renderDemoFor(t, { kind, name: 'X Prov AB', city: 'Falun', slug: 'x-prov-ab' })] : [])];
    for (const h of pages) {
      assert.ok(!/<iframe/i.test(h), file + ': no iframe in the page');
      assert.equal((h.match(/class="map-ask-show" data-map="https:\/\/www\.google\.com\/maps\?q=/g) || []).length, n, file);
      assert.equal(h.includes("querySelector('.map-ask-show')"), n === 1, file + ': the button has its script');
    }
    if (kind) assert.match(pages[1], /<p class="map-ask-address">Falun<\/p>[\s\S]*data-map="https:\/\/www\.google\.com\/maps\?q=Falun%2C%20Sverige&amp;/);
  }
});
test('trades demos without phone or street: no made-up number, call buttons lead to the contact section, town only', () => {
  for (const [file, kind] of [['mall3', 'trades'], ['mall3-vvs', 'plumbing'], ['mall3-maleri', 'painting']]) {
    const p = renderDemoFor(fs.readFileSync(new URL(`../${file}.html`, import.meta.url), 'utf8'), { kind, name: 'X Prov AB', city: 'Falun', slug: 'x-prov-ab' });
    assert.ok(!/000-00|href="tel:|demonummer/.test(p), file + ': no made-up number');
    assert.equal((p.match(/<a class="(?:nav-call|btn btn-primary)" href="#kontakt">(?:<span class="call-main">)?<svg[^>]*><use[^>]*\/><\/svg>Ring oss/g) || []).length, 3, file + ': menu, hero and call bar');
    assert.match(p, /<dt>Telefon<\/dt><dd>Ert nummer läggs in här när ni <a href="\/enkel-webb-formular[^"]*">beställer sidan<\/a>\.<\/dd>/);   // EW-NOPHONE-CTA
  }
  const h = renderDemoFor(mall3, { kind: 'trades', name: 'X El AB', city: 'Falun', slug: 'x-el-ab' });
  assert.match(h, /<address>Falun<\/address>/);
  assert.ok(!h.includes('Björkvik') && !h.includes('norrbergsel'));
});

test('trades demo order link opens the form in trade mode (bransch=el); salon demos do not', () => {
  const link = h => new URL(h.match(/href="([^"]*enkel-webb-formular[^"]*)"/)[1].replace(/&amp;/g, '&'), 'https://e.se');
  const t = link(renderDemoFor(mall3, { kind: 'trades', name: 'X El AB', city: 'Falun', slug: 'x-el-ab' }));
  assert.equal(t.searchParams.get('bransch'), 'el');
  assert.equal(t.searchParams.get('demo'), 'x-el-ab');
  assert.equal(link(renderDemoFor(mall1, { name: 'Hår AB', city: 'Falun', slug: 'har-ab' })).searchParams.has('bransch'), false);
  assert.equal(new URL(orderLink({ name: 'X', kind: 'salon' }), 'https://e.se').searchParams.has('bransch'), false);
});

const mall3vvs = fs.readFileSync(new URL('../mall3-vvs.html', import.meta.url), 'utf8');
test('plumber demo (mall3-vvs): company and town in, sample facts and electrician words out, order form in vvs mode', () => {
  assert.equal(templatePath('plumbing'), '/mall3-vvs');
  const h = renderDemoFor(mall3vvs, { kind: 'plumbing', name: 'Gävle Rör & Värme AB', city: 'Gävle', street: 'Norra Kopparslagargatan 3', postcode: '80310', phone: '+46261234567', phone_display: '026-12 34 567', slug: 'gavle-ror-varme-ab' });
  assert.ok(h.includes('Gävle Rör &amp; Värme AB') && h.includes('Din rörmokare i&nbsp;Gävle'));
  assert.ok(!/Norrberg|norrbergs|Björkvik|Din elektriker|elinstallat|elcentral|laddbox|electrician-/i.test(h), 'no sample facts or electrician words');
  assert.match(h, /tel:\+46261234567/);
  const u = new URL(h.match(/href="([^"]*enkel-webb-formular[^"]*)"/)[1].replace(/&amp;/g, '&'), 'https://e.se');
  assert.equal(u.searchParams.get('bransch'), 'vvs');
  assert.equal(u.searchParams.get('demo'), 'gavle-ror-varme-ab');
});

const mall3maleri = fs.readFileSync(new URL('../mall3-maleri.html', import.meta.url), 'utf8');
test('painter demo (mall3-maleri): company and town in, sample facts and electrician words out, order form in maleri mode', () => {
  assert.equal(templatePath('painting'), '/mall3-maleri');
  const h = renderDemoFor(mall3maleri, { kind: 'painting', name: 'Gävle Färg & Måleri AB', city: 'Gävle', phone: '+46261234567', phone_display: '026-12 34 567', slug: 'gavle-farg-maleri-ab' });
  assert.ok(h.includes('Gävle Färg &amp; Måleri AB') && h.includes('Din målare i&nbsp;Gävle'));
  assert.ok(!/Norrberg|norrbergs|Björkvik|elektriker|elinstallat|elcentral|laddbox|electrician-/i.test(h), 'no sample facts or electrician words');
  const u = new URL(h.match(/href="([^"]*enkel-webb-formular[^"]*)"/)[1].replace(/&amp;/g, '&'), 'https://e.se');
  assert.equal(u.searchParams.get('bransch'), 'maleri');
});
test('template per kind: trades -> mall3, everything else -> mall1; salons still render mall1', () => {
  assert.equal(templatePath('trades'), '/mall3');
  for (const k of ['salon', 'beauty', 'barber', undefined, null]) assert.equal(templatePath(k), '/mall1');
  assert.match(renderDemoFor(mall1, { kind: 'salon', name: 'Hår AB', city: 'Gävle' }), /Välkommen till Hår AB i Gävle/);
  assert.throws(() => renderDemoFor(mall1, { kind: 'trades', name: 'X', city: 'Y' }), /mall3/);
});

// Plan C5 (2026-12-17): trades leads land on the front page in their own trade's words.
test("demo banner 'EnkelWebben' link: trades demos open the front page in trade mode, salon demos the plain front page", () => {
  const home = h => h.match(/Förslag från <a href="([^"]*)">EnkelWebben<\/a>/)[1].replace(/&amp;/g, '&');
  const mall3vvsFile = fs.readFileSync(new URL('../mall3-vvs.html', import.meta.url), 'utf8');
  const mall3maleri = fs.readFileSync(new URL('../mall3-maleri.html', import.meta.url), 'utf8');
  assert.equal(home(renderDemoFor(mall3, { kind: 'trades', name: 'X El AB', city: 'Falun', slug: 'x' })), 'https://enkelwebben.se/?bransch=el');
  assert.equal(home(renderDemoFor(mall3vvsFile, { kind: 'plumbing', name: 'X Rör AB', city: 'Falun', slug: 'x' })), 'https://enkelwebben.se/?bransch=vvs');
  assert.equal(home(renderDemoFor(mall3maleri, { kind: 'painting', name: 'X Måleri AB', city: 'Falun', slug: 'x' })), 'https://enkelwebben.se/?bransch=maleri');
  assert.equal(home(renderDemoFor(mall1, { name: 'Hår AB', city: 'Falun', slug: 'har-ab' })), 'https://enkelwebben.se');
  // EW-WALK-b (release walk 2026-12-23 finding 4): beauty demos link the beauty landing page, not the hair salon front page
  assert.equal(home(renderDemoFor(mall1, { kind: 'beauty', name: 'Nagelstudio Lilja AB', city: 'Gävle', slug: 'nagelstudio-lilja-ab' })), 'https://enkelwebben.se/hemsida-for-skonhetssalonger');
  assert.ok(fs.existsSync(new URL('../hemsida-for-skonhetssalonger.html', import.meta.url)), 'the beauty landing page exists');
  assert.equal(home(renderDemoFor(mall1, { kind: 'beauty', name: 'Kungsgatans Barber', city: 'Gävle', slug: 'kungsgatans-barber' })), 'https://enkelwebben.se', 'a barber name on a beauty lead gets the barber demo and the plain front page');
  assert.equal(home(renderDemoFor(mall1, { kind: 'salon', name: 'Falu Barbershop AB', city: 'Falun', slug: 'falu-barbershop-ab' })), 'https://enkelwebben.se');
});

test('front page trade mode and the order forms know the same trades, services and templates', () => {
  const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const tradesIn = (src, what) => {
    const m = src.match(/(?:var|const) TRADES = \{([\s\S]*?)\n\s*\};/);
    assert.ok(m, `TRADES table in ${what}`);
    const out = {};
    for (const [, key, body] of m[1].matchAll(/^\s*(\w+):\s*\{([\s\S]*?)\}(?=,?\s*(?:\n\s*\w+:\s*\{|$))/gm)) {
      out[key] = { svcs: JSON.stringify(body.match(/svcs: \[([^\]]*)\]/)[1].replace(/'/g, '"').split(',').map(s => s.trim())), firma: body.match(/firma: '([^']*)'/)[1] };
    }
    return out;
  };
  const front = tradesIn(index, 'index.html');
  assert.deepEqual(Object.keys(front).sort(), ['el', 'maleri', 'vvs']);
  for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
    const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.deepEqual(tradesIn(src, f), front, `${f} TRADES matches the front page`);
    assert.match(src, /id="hidden-bransch" disabled/, `${f} has the bransch field`);
    assert.match(src, /if \(TRADE\) applyTrade\(\);/, `${f} applies the trade mode`);
  }
  // each trade's template exists and is deployed
  const allow = fs.readFileSync(new URL('../.assetsignore', import.meta.url), 'utf8');
  for (const mall of index.match(/mall: '([^']*)'/g).map(s => s.slice(7, -1))) {
    assert.ok(fs.existsSync(new URL('..' + mall, import.meta.url)), mall);
    assert.match(allow, new RegExp('^!' + mall.replace(/[.]/g, '\\.') + '$', 'm'), `${mall} on the deploy allowlist`);
  }
  for (const img of index.match(/img: '([^']*)'/g).map(s => s.slice(6, -1))) {
    assert.ok(fs.existsSync(new URL('../' + img, import.meta.url)), img);   // img/ is on the allowlist as a whole folder
  }
  // without a known bransch value the script returns before touching anything
  assert.match(index, /if \(!Object\.prototype\.hasOwnProperty\.call\(TRADES, b\)\) return;/);
});

test('barber demo: barber services as marked examples, no colouring (Oliver test 2026-12-20)', async () => {
  const { isBarber } = await import('../src/demo.js');
  for (const n of ['Sax & Skägg Barbershop', 'Kungsgatans Barber', 'Herrfrisören i Ludvika', 'Gentlemen Cuts'])
    assert.ok(isBarber({ name: n }), n);
  for (const n of ['Hårstudio Åsa', 'Salong Lugn', 'Klipp & Färg'])
    assert.ok(!isBarber({ name: n }), n);
  assert.ok(isBarber({ name: 'Klippet', kind: 'barber' }), 'kind barber');
  const h = renderDemo(mall1, { name: 'Sax & Skägg Barbershop', city: 'Trollhättan' });
  for (const s of ['Herrklippning', 'Fade', 'Skägg', 'Exempel på tjänster och priser', "url('/img/barber-haircut-600.webp')"])
    assert.ok(h.includes(s), `missing ${s}`);
  assert.ok(!/<p class="service-name">(Färgning|Klippning & Färg)/.test(h), 'colouring left');
  assert.ok(!h.includes('long-hair-900'), 'salon photo left');
  assert.equal((h.match(/class="service-item/g) || []).length, 3);
  assert.match(h, /<section class="booking-section">/, 'booking section intact');
  assert.match(h, /tjanster=barber/, 'order link pre-fills barber services');
  // Salons are unchanged
  const s = renderDemo(mall1, { name: 'Hårstudio Åsa', city: 'Gävle' });
  assert.ok(s.includes('<p class="service-name">Färgning</p>') && !s.includes('tjanster=barber') && !s.includes('Exempel på tjänster'));
  assert.ok(renderDemoFor(mall1, { name: 'Klippet', city: 'Y', kind: 'barber' }).includes('Herrklippning'), 'renderDemoFor passes kind');
  assert.match(orderLink({ name: 'Barber X' }), /tjanster=barber/);
  assert.doesNotMatch(orderLink({ name: 'Elfirma Barber', kind: 'trades' }), /tjanster/);
});

test('beauty demo (SNI 96.220): beauty services and wording, no hair salon text (2026-12-20)', async () => {
  const { isBeauty } = await import('../src/demo.js');
  assert.ok(isBeauty({ name: 'Nagelstudio Lilja AB', kind: 'beauty' }));
  assert.ok(!isBeauty({ name: 'Hårstudio Åsa', kind: 'salon' }) && !isBeauty({ name: 'X' }), 'only kind beauty');
  assert.ok(!isBeauty({ name: 'Kungsgatans Barber', kind: 'beauty' }), 'a barber name stays barber');
  const h = renderDemoFor(mall1, { name: 'Hudstudio Lilja AB', city: 'Gävle', kind: 'beauty', slug: 'hudstudio-lilja-ab' });
  for (const s of ['Ansiktsbehandling', 'Manikyr', 'Bryn &amp; fransar', 'Exempel på tjänster och priser', "url('/img/makeup-portrait-600.webp')",
    'Professionell skönhetsvård för dig.', 'Tid för<br>dig själv', 'Vi lyssnar, ger råd och tar hand om dig.'])
    assert.ok(h.includes(s) || h.includes(s.replace('&amp;', '&')), `missing ${s}`);
  assert.doesNotMatch(h, /Färgning|Klippning|hårvård|ditt hår|frisör/i, 'hair salon words left');
  assert.ok(!h.includes('long-hair-900'), 'hair photo left');
  assert.equal((h.match(/class="service-item/g) || []).length, 3);
  assert.match(h, /<section class="booking-section">/, 'booking section intact');
  assert.match(h, /tjanster=beauty/, 'order link pre-fills beauty services');
  assert.doesNotMatch(orderLink({ name: 'Kungsgatans Barber', kind: 'beauty' }), /tjanster=beauty/);
  // Salons unchanged
  const s = renderDemoFor(mall1, { name: 'Hårstudio Åsa', city: 'Gävle', kind: 'salon' });
  assert.ok(s.includes('<p class="service-name">Färgning</p>') && !s.includes('tjanster=beauty') && s.includes('Passion för<br>ditt hår'));
  // The order form has the beauty branch
  const form = fs.readFileSync(new URL('../enkel-webb-formular.html', import.meta.url), 'utf8');
  assert.match(form, /get\('tjanster'\) === 'beauty'\)[\s\S]{0,200}addService\('Ansiktsbehandling'/);
});

// W12 (2026-12-21): a demo carries a real company's name, so it may not state unchecked facts about it
test('demos state no credentials, hours or prices as facts; a delivery gets the unmarked page', async () => {
  const { markExamples } = await import('../src/demo.js');
  const file = k => fs.readFileSync(new URL(`..${templatePath(k)}.html`, import.meta.url), 'utf8');
  const lead = { name: 'X Prov AB', city: 'Falun', phone: '+46231234567', phone_display: '023-12 34 567', slug: 'x-prov-ab' };
  for (const kind of ['trades', 'plumbing', 'painting']) {
    const h = renderDemoFor(file(kind), { ...lead, kind });
    assert.match(h, /Inte företagets officiella sida · Texter och priser är exempel · <a href="[^"]*">Beställ sidan/, kind);
    assert.ok(!/Auktoriserad elinstallatör|Säker Vatten-auktoriserat|Vi har en auktoriserad|Företaget är registrerat|Vi har ansvarsförsäkring|Godkänd för F-skatt|branschreglerna|kostnadsfri/i.test(h), kind + ': no unchecked credential or free visit');
    assert.match(h, /F-skatt \(fylls i\)/);
    for (const t of h.match(/js-status-text">[^<]*/g)) assert.match(t, />Exempel: /, kind + ': static hours');
    for (const t of h.match(/open \? '[^']*' : '[^']*'/g).slice(-3)) assert.match(t, /^open \? 'Exempel: .* : 'Exempel: /, kind + ': lamp');
    assert.match(h, /Lördag–söndag stängt <span class="note">\(exempel\)<\/span>/);
    assert.equal(renderDemoFor(file(kind), { ...lead, kind, delivery: true }), (await import('../src/demo.js')).renderTradesDemo(file(kind), { ...lead, kind }), kind + ': delivery page unmarked');
    assert.throws(() => markExamples('<p>annan mall</p>', { kind }), /Template changed/);
  }
  for (const kind of ['salon', 'barber', 'beauty']) {
    const h = renderDemoFor(file(kind), { ...lead, kind });
    assert.match(h, /Texter och priser är exempel/);
    assert.match(h, /max-width:1100px\)\{\.demo-banner\{white-space:normal/, kind + ': the order link stays in view on phones and mid-size screens');
    assert.equal(h.split('Exempel på tjänster och priser. Byts mot era egna.').length, 2, kind + ': services note once');
    assert.match(h, /id="demo-hours">[^]*?Stängt<br>\s*<small[^>]*>Exempel på öppettider<\/small>\s*<\/p>/);
    assert.ok(!h.includes('Boka via Bokadirekt'), kind + ': not said to be on Bokadirekt');
    assert.ok(renderDemoFor(file(kind), { ...lead, kind, website: 'https://www.bokadirekt.se/places/x-1' }).includes('Boka via Bokadirekt'), kind + ': own booking page keeps its name');
    assert.equal(renderDemoFor(file(kind), { ...lead, kind, delivery: true }), renderDemo(file(kind), { ...lead, kind }), kind + ': delivery page unmarked');
  }
});

// EW-SALON-BOOKING (2026-12-23): a salon we found no booking page for may not be shown with "Enkel och snabb bokning online"
// and buttons to Bokadirekt's home page (legal rows 19 and 22). The buttons call the salon (as ew-deliver.mjs does on a
// delivered page without a booking link), or show the contact section when we have no number; a note says so. With an
// own Bokadirekt page nothing changes, and the delivered page keeps the template.
test('salon demos without a booking link say what the booking buttons do; with one they stay as they are', () => {
  const lead = { name: 'Provsalongen AB', city: 'Falun', phone: '+46231234567', phone_display: '023-12 34 567', slug: 'provsalongen-ab' };
  const text = h => h.replace(/<(script|style)[^]*?<\/\1>/g, '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const section = h => (h.match(/<section class="booking-section">[^]*?<\/section>/) || [''])[0];
  const bookBtns = h => h.match(/<a href="[^"]*"[^>]*class="(?:nav-book|hero-cta|btn-gold)"/g) || [];
  for (const kind of ['salon', 'barber', 'beauty']) {
    // With a phone: every booking button calls, the section says so
    const h = renderDemoFor(mall1, { ...lead, kind }), t = text(h), s = text(section(h));
    assert.ok(!h.includes('href="https://www.bokadirekt.se'), kind + ': no button to Bokadirekt\'s home page');
    assert.deepEqual(bookBtns(h).map(b => b.match(/href="([^"]*)"/)[1]), ['tel:+46231234567', 'tel:+46231234567', 'tel:+46231234567'], kind + ': menu, hero and booking button call');
    assert.ok(!bookBtns(h).some(b => b.includes('target=')), kind + ': a call does not open a new tab');
    assert.ok(!/bokning online|Boka online|Boka via Bokadirekt/i.test(t), kind + ': no online booking claimed: ' + (t.match(/.{30}(bokning online|Boka online).{20}/i) || [''])[0]);
    assert.match(s, /Ring oss så hittar vi en tid som passar dig\. Ring och boka/, kind + ': text and button say call');
    assert.match(s, /Knapparna ringer er\. Har ni en bokningssida, till exempel Bokadirekt, leder de dit i stället\./, kind + ': note');
    assert.equal(t.split('Bokadirekt').length, 2, kind + ': Bokadirekt only named in the note');
    // Without a phone: the buttons show the contact section, no number made up
    const n = renderDemoFor(mall1, { name: lead.name, city: lead.city, slug: lead.slug, kind }), ns = text(section(n));
    assert.deepEqual(bookBtns(n).map(b => b.match(/href="([^"]*)"/)[1]), ['#kontakt', '#kontakt', '#kontakt'], kind + ': no phone: contact section');
    assert.ok(!/href="tel:/.test(n) && !n.includes('href="https://www.bokadirekt.se'), kind + ': no phone: no tel link, no Bokadirekt');
    assert.match(ns, /Kontakta oss så hittar vi en tid som passar dig\. Kontakta oss/, kind + ': no phone: text and button');
    assert.match(ns, /Knapparna visar era kontaktuppgifter\. Har ni en bokningssida, till exempel Bokadirekt, leder de dit i stället\./, kind + ': no phone: note');
    assert.ok(!/bokning online|Boka online/i.test(text(n)), kind + ': no phone: no online booking claimed');
    // With their own Bokadirekt page: the template's words and buttons, pointing at their page
    const own = 'https://www.bokadirekt.se/places/provsalongen-1';
    const b = renderDemoFor(mall1, { ...lead, kind, website: own });
    assert.deepEqual(bookBtns(b).map(x => x.match(/href="([^"]*)"/)[1]), [own, own, own], kind + ': own page on every booking button');
    assert.match(text(section(b)), /Enkel och snabb bokning online\. Välj tjänst, välj tid — vi tar hand om resten\. Boka via Bokadirekt/, kind + ': own page keeps the words');
    assert.ok(!b.includes('Knapparna ringer er') && !b.includes('Knapparna visar'), kind + ': own page: no note');
    // The delivered page is built by ew-deliver.mjs from the customer's answers: unmarked
    assert.equal(renderDemoFor(mall1, { ...lead, kind, delivery: true }), renderDemo(mall1, { ...lead, kind }), kind + ': delivery unchanged');
    assert.ok(renderDemo(mall1, { ...lead, kind }).includes('Enkel och snabb bokning online.'), kind + ': the template text is still there for delivery');
  }
});

// EW-ROW19-b (2026-12-23): legal row 19 names promises. Under a real company's name no fixed price, "no surprises" or
// guarantee stands unmarked; the hero's promise carries an example line; the delivered page keeps the template's words.
test('trades demos promise nothing unmarked under the company name (fixed price, no surprises, guarantee)', async () => {
  const { renderTradesDemo } = await import('../src/demo.js');
  const file = k => fs.readFileSync(new URL(`..${templatePath(k)}.html`, import.meta.url), 'utf8');
  const lead = { name: 'Provström El AB', city: 'Trollhättan', street: 'Provgatan 3', postcode: '46130', slug: 'provstrom-el-ab' };
  const text = h => h.replace(/<(script|style)[^]*?<\/\1>/g, '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  for (const kind of ['trades', 'plumbing', 'painting']) {
    const h = renderDemoFor(file(kind), { ...lead, kind }), t = text(h);
    assert.match(h, /<\/h1>\s*<p class="note"[^>]*>Exempel på löfte\. Byts mot ert eget\.<\/p>/, kind + ': hero promise marked as example');
    // "Fast pris" may stand only in the hero promise (marked) and in the quote card, which says 'Exempel' in its head
    const quote = (h.match(/<aside class="quote"[^]*?<\/aside>/) || [''])[0];
    assert.match(quote, /<span>Exempel · nr \d+<\/span>/, kind + ': quote card is an example');
    const rest = text(h.replace(/<h1[^]*?<\/h1>/, '').replace(quote, ''));
    assert.ok(!/fast pris/i.test(rest), kind + ': "fast pris" outside the marked hero and the example quote: ' + (rest.match(/.{40}fast pris.{20}/i) || [''])[0]);
    for (const p of [/Inga överraskningar/i, /garantivillkor/i, /Slutkontroll & garanti/, /vi garanterar/i, /alltid/i, /försäkrat/i, /år i branschen/i, /\bsedan (19|20)\d\d\b/i])
      assert.ok(!p.test(t), `${kind}: unmarked promise ${p}: ${(t.match(new RegExp('.{30}' + p.source + '.{20}', 'i')) || [''])[0]}`);
    assert.match(t, /Slutkontroll .*Här står vilken dokumentation och garanti ni lämnar\./, kind + ': guarantee is the company\'s slot');
    assert.match(t, /Skriftlig offert \(exempel\)/, kind + ': strip row marked');
    assert.match(t, /Exempeltext: texten om er och uppgifterna om (behörighet, )?försäkring/, kind + ': about text marked');
    const d = renderDemoFor(file(kind), { ...lead, kind, delivery: true });
    assert.equal(d, renderTradesDemo(file(kind), { ...lead, kind }), kind + ': delivery unchanged');
    assert.ok(d.includes('Fast pris innan vi börjar.') && d.includes('Slutkontroll &amp; garanti') && !d.includes('Exempel på löfte'), kind + ': the customer\'s page keeps the template words');
  }
});

// W49b (2026-12-22): the customer walk. An order button at the end of every demo, a footer that does not claim the
// company's copyright, the trades call bar out of the way of the hero's own buttons, and the form showing the demo's phone
test('every demo ends with the banner\'s order link and a footer that is not the company\'s own; delivery keeps its footer', () => {
  const file = k => fs.readFileSync(new URL(`..${templatePath(k)}.html`, import.meta.url), 'utf8');
  const lead = { name: 'Provström El AB', city: 'Trollhättan', street: 'Provgatan 3', postcode: '46130', phone: '+46705550103', phone_display: '070-555 01 03', slug: 'provstrom-el-ab' };
  for (const kind of ['salon', 'barber', 'beauty', 'trades', 'plumbing', 'painting']) {
    const h = renderDemoFor(file(kind), { ...lead, kind });
    const banner = h.match(/<div class="demo-banner">[^]*?<a href="(\/enkel-webb-formular[^"]*)">Beställ sidan<\/a>/)[1];
    const end = h.match(/<div id="demo-order"[^>]*><a class="[^"]+" href="([^"]*)">([^<]*)<\/a><\/div>\s*<p id="demo-note"/);
    assert.ok(end, kind + ': order button at the end');
    assert.equal(end[1], banner, kind + ': same prefilled link as the banner');
    assert.equal(end[2], 'Beställ den här sidan', kind + ': the banner\'s words, no price');
    const foot = h.match(/class="footer-copy">([^]*?)<\/(?:span|p)>/)[1];
    assert.ok(!/förbehållna|©|Provström/.test(foot), kind + ': footer claims nothing for the company: ' + foot);
    assert.match(foot, /^Förslag från EnkelWebben/, kind);
    const d = renderDemoFor(file(kind), { ...lead, kind, delivery: true });
    assert.ok(!d.includes('demo-order'), kind + ': no order button on a delivered page');
    assert.match(d, /class="footer-copy">© <span class="js-year">2026<\/span> Provström El AB/, kind + ': delivery keeps the company footer');
  }
  for (const kind of ['trades', 'plumbing', 'painting']) {
    const h = renderDemoFor(file(kind), { ...lead, kind });
    assert.match(h, /\.call-bar\.is-away\{transform:translateY\(110%\);visibility:hidden\}/, kind + ': call bar can step aside');
    assert.match(h, /querySelector\('\.hero \.actions'\)[^<]*classList\.toggle\('is-away'/, kind + ': while the hero buttons show');
    assert.ok(h.includes('<div class="actions">') && h.includes('<div class="call-bar">'), kind + ': the script\'s targets exist');
  }
  const link = o => new URL(orderLink({ name: 'X', ...o }).replace(/&amp;/g, '&'), 'https://e.se').searchParams;
  assert.equal(link({ phone: '+46705550103', phone_display: '070-555 01 03' }).get('telefon'), '070-555 01 03', 'phone as on the demo');
  assert.equal(link({ phone: '+46705550103', phone_display: '070-555 01 04' }).get('telefon'), '+46705550103', 'another number: the checked one');
  assert.equal(link({ phone: '+46705550103', phone_display: '<b>' }).get('telefon'), '+46705550103');
  assert.equal(link({ phone: '+46705550103' }).get('telefon'), '+46705550103');
  assert.equal(link({ street: 'Provgatan 3', postcode: '461 30', city: 'Trollhättan' }).get('adress'), 'Provgatan 3, 461 30 Trollhättan');
});

// EW-DEMO-WALK (2026-12-23): real one-chair salons and barbershops read 'Våra frisörer lyssnar, rådgiver och levererar.'
// under their own name, a claim about staff we never checked (beauty demos already said 'Vi lyssnar ...'). Hair and
// barber demos now use the same staff-free sentence. A delivered Grund page is rendered by the same function
// (ew-deliver.mjs, delivery: true), so one without the owner's own description gets it too; the /mall1 example
// page on the front page keeps the template's text.
test('salon and barber demos claim no staff ("Våra frisörer") under the company name (EW-DEMO-WALK)', () => {
  for (const lead of [{ name: 'LXT AB', city: 'Gävle', kind: 'salon' }, { name: 'Ronys Barber shop AB', city: 'Trollhättan', kind: 'salon' },
    { name: 'Klippet', city: 'Gävle', kind: 'barber' }, { name: 'Nagelstudio Lilja AB', city: 'Gävle', kind: 'beauty' }]) {
    for (const delivery of [false, true]) {
      const h = renderDemoFor(mall1, { ...lead, slug: 'x', delivery });
      assert.doesNotMatch(h, /Våra frisörer|rådgiver och levererar/, `${lead.name} (delivery ${delivery}): staff claim left`);
      assert.ok(h.includes('Vi lyssnar, ger råd och tar hand om dig.'), `${lead.name} (delivery ${delivery}): about sentence missing`);
    }
  }
  assert.match(mall1, /Våra frisörer lyssnar, rådgiver och levererar\./, 'the /mall1 example page keeps its text');
});
