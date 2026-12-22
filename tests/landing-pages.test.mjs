// W55 (2026-12-22): the five "hemsida för <bransch>" landing pages for search. Static checks, no network.
// Every price, package and terms fact on them is copied from index.html and the order form's terms; these tests fail
// if a page drifts from what the front page says, or loses its title, h1, canonical or order button.
// Run: node --test tests/landing-pages.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const PAGES = [
  { slug: 'hemsida-for-frisorer', h1: 'Hemsida för frisörer', bransch: null, demos: ['/mall1.html', '/mall2.html'] },
  { slug: 'hemsida-for-skonhetssalonger', h1: 'Hemsida för skönhetssalonger', bransch: null, demos: ['/mall1.html', '/mall2.html'] },
  { slug: 'hemsida-for-elektriker', h1: 'Hemsida för elektriker', bransch: 'el', demos: ['/mall3.html'] },
  { slug: 'hemsida-for-vvs', h1: 'Hemsida för VVS-firmor', bransch: 'vvs', demos: ['/mall3-vvs.html'] },
  { slug: 'hemsida-for-malare', h1: 'Hemsida för målare', bransch: 'maleri', demos: ['/mall3-maleri.html'] },
];
const index = read('index.html');
const styleOf = h => (h.match(/<style>([\s\S]*?)<\/style>/) || [])[1];
const text = h => h.replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

for (const p of PAGES) {
  test(p.slug + ': title, description, h1, canonical and Open Graph', () => {
    const h = read(p.slug + '.html');
    assert.ok(h.startsWith('<!DOCTYPE html>') && h.includes('<html lang="sv">'), 'Swedish HTML page');
    const title = (h.match(/<title>([^<]+)<\/title>/) || [])[1] || '';
    assert.ok(title.startsWith(p.h1) && title.length <= 70, 'title starts with the search phrase: ' + title);
    const desc = (h.match(/<meta name="description" content="([^"]+)"/) || [])[1] || '';
    assert.ok(desc.length >= 100 && desc.length <= 170 && desc.includes('3 000 kr'), 'meta description 100-170 chars with the price: ' + desc.length);
    assert.equal((h.match(/<h1[\s>]/g) || []).length, 1, 'exactly one h1');
    assert.ok(h.includes(`<h1>${p.h1}</h1>`), 'h1 answers the search');
    assert.ok(h.includes(`<link rel="canonical" href="https://enkelwebben.se/${p.slug}"/>`), 'canonical without .html, like the sitemap');
    assert.ok(h.includes(`<meta property="og:url" content="https://enkelwebben.se/${p.slug}"/>`), 'og:url');
    for (const k of ['og:type', 'og:locale', 'og:site_name', 'og:title', 'og:description', 'og:image']) assert.ok(h.includes(`property="${k}"`), k);
    const img = (h.match(/property="og:image" content="https:\/\/enkelwebben\.se\/([^"]+)"/) || [])[1];
    assert.ok(img && existsSync(new URL('../' + img, import.meta.url)), 'og:image file exists: ' + img);
    assert.ok(!/noindex/i.test(h), 'the page may be indexed');
  });

  test(p.slug + ': order buttons go to the public form with the front page\'s query', () => {
    const h = read(p.slug + '.html');
    const q = paket => '/enkel-webb-formular-public.html' + (paket || p.bransch ? '?' : '') +
      [paket && 'paket=' + paket, p.bransch && 'bransch=' + p.bransch].filter(Boolean).join('&amp;');
    for (const paket of ['grund', 'premium', '']) assert.ok(h.includes(`href="${q(paket)}"`), 'order link ' + (paket || 'without package') + ': ' + q(paket));
    assert.ok(h.includes('>Beställ grundpaket') && h.includes('>Beställ premiumpaket') && h.includes('>Beställ din hemsida'), 'order button texts');
    if (p.bransch) assert.ok(new RegExp(`bransch: '${p.bransch}'|\\b${p.bransch}:\\s*\\{`).test(read('enkel-webb-formular-public.html')), 'the form knows bransch=' + p.bransch);
    for (const d of p.demos) {
      assert.ok(h.includes(`href="${d}"`), 'links its demo ' + d);
      assert.ok(existsSync(new URL('..' + d, import.meta.url)), d + ' exists');
    }
    assert.ok(h.includes('href="/"'), 'links back to the front page');
    for (const o of PAGES.filter(o => o !== p)) assert.ok(h.includes(`href="/${o.slug}"`), 'links the other trade page ' + o.slug);
  });

  test(p.slug + ': prices and terms say exactly what the front page says', () => {
    const h = read(p.slug + '.html'), t = text(h);
    // Same price lines as the front page's price cards
    assert.ok(h.includes('<p class="price-amount">3 000<span class="kr"> kr</span></p>') && index.includes('<p class="price-amount">3 000<span class="kr"> kr</span></p>'), '3 000 kr');
    assert.ok(h.includes('<p class="price-amount">5 000<span class="kr"> kr</span></p>') && index.includes('<p class="price-amount">5 000<span class="kr"> kr</span></p>'), '5 000 kr');
    const note = '<p class="price-note">Engångsbetalning · Inga månadsavgifter till EnkelWebben<br>Ingen moms tillkommer · Domän och webbhotell ingår inte</p>';
    assert.equal(index.split(note).length - 1, 2, 'front page has the same price notes');
    assert.equal(h.split(note).length - 1, 2, 'both price notes as on the front page');
    for (const s of ['Tillval: publiceringshjälp +500 kr', 'Ändringar efter leverans kostar 300 kr per tillfälle.', 'Fel som vi har gjort rättar vi utan kostnad.',
      'Du betalar först när du har godkänt förhandsvisningen', 'Sedan får du en faktura med 14 dagars betalningsvillkor.',
      'Förhandsvisning inom 48 h från komplett underlag', 'från ungefär 350 kr om året utan moms (pris i december 2026)',
      'EnkelWebben är en enskild firma i Trollhättan som drivs av Oliver Norr Wass, godkänd för F-skatt.',
      'Inga månadsavgifter till EnkelWebben', 'Oliver Norr Wass · enskild firma i Trollhättan · godkänd för F-skatt Ring Oliver: +46 72 213 26 87',
      'Beställningen blir bindande när du skickar formuläret och godkänner villkoren. Vill du fråga något först? Ring +46 72 213 26 87 eller mejla oliver@enkelwebben.se .',
      'Företagsuppgifter: Oliver Norr Wass (enskild firma) · Godkänd för F-skatt · Mjölnaregatan 16 lgh 2407, 461 32 Trollhättan']) {
      assert.ok(t.includes(s), 'says: ' + s);
      assert.ok(text(index).includes(s), 'the front page still says: ' + s + ' (update the landing pages if it changed)');
    }
    // Only prices the site already states: 3 000, 5 000, 500, 300, 350 kr.
    const amounts = new Set([...t.matchAll(/(\d[\d ]*)\s?kr\b/g)].map(m => m[1].replace(/\s/g, '')));
    for (const a of amounts) assert.ok(['3000', '5000', '500', '300', '350'].includes(a), 'unexpected amount ' + a + ' kr');
    // No invented proof: no customer counts, ratings, rankings or guarantees.
    assert.ok(!/nöjda kunder|\d+\s?\+|stjärnor|betyg|garanti|bäst i|nummer ett|marknadsledande/i.test(t), 'no invented claims');
  });
}

test('the package lists match the front page (salons) and its ?bransch= mode (trades)', () => {
  const salonGrund = [...index.matchAll(/<li class="price-feature">.*?<\/svg>([^<]+)<\/li>/g)].map(m => m[1].replace(/&amp;/g, '&'));
  const tradeGrund = (index.match(/\['Karta som visar var ni finns', 'Era egna bilder som referensjobb', 'Omdömen från era kunder'\]/) || [])[0];
  assert.ok(tradeGrund, 'front page trade mode still adds the three trade features');
  assert.ok(index.includes("['Allt i grundpaketet', 'Längre texter om företaget och tjänsterna', '2 ändringsrundor ingår']"), 'front page trade premium list');
  const listOf = h => [...h.matchAll(/<ul class="price-features">([\s\S]*?)<\/ul>/g)].map(m => [...m[1].matchAll(/<\/svg>([^<]+)<\/li>/g)].map(x => x[1].replace(/&amp;/g, '&')));
  for (const p of PAGES) {
    const [g, pr] = listOf(read(p.slug + '.html'));
    if (!p.bransch) assert.deepEqual([...g, ...pr], salonGrund, p.slug);
    else {
      assert.deepEqual(pr, ['Allt i grundpaketet', 'Längre texter om företaget och tjänsterna', '2 ändringsrundor ingår'], p.slug + ' premium');
      for (const f of ['Knapp för offertförfrågan', 'Karta som visar var ni finns', 'Era egna bilder som referensjobb', 'Omdömen från era kunder', '1 ändringsrunda ingår'])
        assert.ok(g.includes(f), p.slug + ' grund: ' + f);
      assert.ok(!g.some(f => /Bokadirekt/.test(f)), p.slug + ': no Bokadirekt for trades');
    }
  }
});

test('the five pages share one stylesheet and differ in their copy', () => {
  const pages = PAGES.map(p => read(p.slug + '.html'));
  for (const h of pages) assert.equal(styleOf(h), styleOf(pages[0]), 'same <style> on every landing page');
  const intros = pages.map(h => (h.match(/<div class="prose">([\s\S]*?)<\/div>/) || [])[1]);
  assert.equal(new Set(intros).size, PAGES.length, 'each page has its own intro text');
  for (const h of pages) assert.ok(h.includes('href="/fonts/fonts.css"') && !/src="img\//.test(h) && !/href="img\//.test(h), 'root-absolute asset paths');
});

// A page that is not deployed or not in the sitemap fails the suite (lines added at the W55 merge, 2026-12-22).
test('every landing page is deployed (.assetsignore) and in the sitemap', () => {
  const ignore = read('.assetsignore'), sitemap = read('sitemap.xml');
  for (const p of PAGES) {
    assert.ok(ignore.split(/\r?\n/).includes(`!/${p.slug}.html`), '.assetsignore allows ' + p.slug);
    assert.ok(sitemap.includes(`<loc>https://enkelwebben.se/${p.slug}</loc>`), 'sitemap lists ' + p.slug);
  }
});

// W54b (customer walk W54, 2026-12-22): on a phone a new tab left the visitor where Back did nothing. The example opens in
// the same tab and Back returns to the landing page. The front page's "Hemsida för:" links are wide enough to tap (VVS was 25 px).
test('landing pages open their examples in the same tab', () => {
  for (const p of PAGES) {
    const h = read(p.slug + '.html');
    const toDemo = [...h.matchAll(/<a\b[^>]*href="\/mall[^"]*"[^>]*>/g)].map(m => m[0]);
    assert.ok(toDemo.length >= p.demos.length, p.slug + ': links its examples');
    for (const a of toDemo) assert.ok(!/target=/.test(a), p.slug + ': example link opens in the same tab: ' + a);
  }
});

test('the front page footer trade links have a tap area wider than their word', () => {
  const css = styleOf(index);
  assert.ok(/\.footer-trades a\s*\{[^}]*padding-inline:\s*(1\d|[2-9]\d)px/.test(css), '.footer-trades a has padding-inline >= 10px (VVS is 25 px wide)');
});
