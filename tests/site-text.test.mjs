// Card ew-mail-vs-site (2026-12-22): the first mail and the site say the same things. Static text checks, no network.
// Run: node --test tests/site-text.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
// Visible text only: no comments, styles or scripts' URLs matter here, but script strings (titles, receipts) do.
const visible = h => h.replace(/<!--[\s\S]*?-->/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
const PAGES = ['index.html', 'integritet.html', '404.html', 'enkel-webb-formular.html', 'enkel-webb-formular-public.html',
  'leveransguide.html', 'lankgenerator.html', 'mall1.html', 'mall2.html', 'mall3.html', 'mall3-vvs.html', 'mall3-maleri.html',
  'src/admin.html', 'src/login.html', 'src/demo-gone.html', 'src/demo.js', 'src/outreach.js'];

test('item 2: one name, EnkelWebben, on every page', () => {
  for (const p of PAGES) assert.ok(!/Enkel Webb\b|ENKEL WEBB\b/i.test(visible(read(p))), p + ' still says "Enkel Webb"');
  for (const p of ['index.html', 'integritet.html', 'enkel-webb-formular.html', 'enkel-webb-formular-public.html', 'mall1.html', 'mall3.html'])
    assert.ok(read(p).includes('EnkelWebben'), p + ' names EnkelWebben');
});

test('item 3: no VAT on top, next to the price cards and in both order summaries', () => {
  const idx = read('index.html');
  assert.equal(idx.split('<p class="price-note">Engångsbetalning · Inga månadsavgifter till EnkelWebben<br>Ingen moms tillkommer · Domän och webbhotell ingår inte</p>').length - 1, 2);
  for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html'])
    assert.ok(/<div class="order-row"><span>Moms<\/span><strong>Ingen moms tillkommer<\/strong><\/div>\s*<div class="order-total">/.test(read(f)), f);
});

test('item 5: changes after delivery cost 300 kr per occasion, our mistakes stay free', () => {
  const price = 'Ändringar efter leverans kostar 300 kr per tillfälle.';
  const correction = 'Fel som vi har gjort rättar vi utan kostnad.';
  const pricing = read('index.html').match(/<section class="pricing"[^>]*>([\s\S]*?)<\/section>/)[1];
  assert.ok(pricing.includes(price) && pricing.includes(correction), 'front page');
  for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
    const html = read(f);
    const terms = html.match(/<div class="legal-text">([\s\S]*?)<\/div>/)[1];
    assert.ok(terms.includes(price) && terms.includes(correction), f + ' terms');
    assert.ok(terms.includes('Grundpaket inkluderar 1 ändringsrunda och Premiumpaket 2 ändringsrundor'), f);
    assert.ok(html.includes('name="villkorsversion" value="v1.4 — 2026-12-22"'), f + ' receipt version');
  }
  // The delivery guide the customer gets with the files says the same price.
  assert.ok(read('leveransguide.html').includes('ändringar efter leverans — en ändring kostar 300 kr per tillfälle, fel som vi har gjort rättar vi utan kostnad'), 'leveransguide');
});

test('item 7 and 13: answer time 24 hours on the front page and both forms', () => {
  const idx = read('index.html');
  assert.ok(idx.includes('fyll i vårt beställningsformulär direkt så återkommer vi inom 24 timmar.'), 'contact section');
  assert.ok(!idx.includes('inom kort'), 'no "inom kort" left');
  for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
    const h = read(f), ok = h.match(/<div id="form-success"[\s\S]*?<\/div>\s*<\/main>/)[0];
    assert.ok(ok.includes('Jag hör av mig inom 24 timmar, och förhandsvisningen kommer inom 48 timmar från att jag har allt underlag.'), f + ': thank-you page says what happens next');
    assert.ok(/återkommer via e-post eller telefon inom 24 timmar\./.test(h), f + ': form says 24 hours');
  }
});

test('item 8: no optional "kontaktar mig" box (the legal basis is the contract, art. 6.1 b)', () => {
  for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
    const h = read(f);
    assert.ok(!h.includes('kontakt_godkand') && !h.includes('kontaktar mig'), f);
    assert.ok(h.includes('name="gdpr_godkand"') && h.includes('art. 6.1 b GDPR'), f + ': GDPR text and box stay');
  }
});

test('item 10: every example has an order button with the right package', () => {
  const want = { 'mall1.html': '?paket=grund', 'mall2.html': '?paket=premium', 'mall3.html': '?paket=grund&amp;bransch=el',
    'mall3-vvs.html': '?paket=grund&amp;bransch=vvs', 'mall3-maleri.html': '?paket=grund&amp;bransch=maleri' };
  for (const [f, q] of Object.entries(want)) {
    const banner = read(f).match(/<div class="demo-banner">[\s\S]*?<\/div>/)[0];
    assert.ok(banner.includes(`<a class="example-order" href="/enkel-webb-formular-public.html${q}">Beställ en sida som den här</a>`), f + ': ' + banner);
  }
  // The public form reads both parameters
  const form = read('enkel-webb-formular-public.html');
  assert.ok(form.includes("get('paket')") && form.includes("get('bransch')"), 'form reads paket and bransch');
});

// W49h (mailbox-day walk 2026-12-22): on the no-demo path the only way to order was the 28-32 px banner link. Every
// example page now ends with the same order button the demos got in W49b, made by a script inside the banner, so the
// banner's removal (ew-deliver.mjs, demo.js, demo-lead.mjs) takes the button with it: no delivery script changes.
test('W49h: every example page ends with a big order button, gone from demos', async () => {
  const cls = { 'mall1.html': 'btn-gold', 'mall2.html': 'btn-primary', 'mall3.html': 'btn btn-dark', 'mall3-vvs.html': 'btn btn-dark', 'mall3-maleri.html': 'btn btn-dark' };
  for (const [f, c] of Object.entries(cls)) {
    const h = read(f);
    const banner = h.match(/<div class="demo-banner">[\s\S]*?<\/div>/)[0];
    const js = (banner.match(/<script>([\s\S]*?)<\/script>/) || [])[1];
    assert.ok(js, f + ': the end-button script sits inside the banner');
    assert.equal(h.split("p.id='example-end'").length, 2, f + ': exactly one, and only in the banner');
    assert.ok(js.includes("querySelector('.demo-banner a.example-order')") && js.includes("a.href=o.getAttribute('href')") && js.includes('a.textContent=o.textContent'), f + ': same link and words as the banner order link');
    assert.ok(js.includes(`a.className='${c}'`), f + ': the template\'s own button style');
    assert.ok(js.includes('min-height:52px') && js.includes('display:inline-flex'), f + ': at least 44 px tall (52, like the demos)');
    // EW-LH 2026-12-23: last thing inside <main> (right above the footer, but inside a landmark: axe 'region')
    assert.ok(js.includes("f=document.querySelector('main')") && js.includes('f.appendChild(p)'), f + ': placed at the end of main, right before the footer');
    // Run it against a tiny fake page: one button at the end of main
    const made = []; let parent = null;
    const footer = { appendChild(node) { made.push(node); parent = this; } };
    const doc = { addEventListener: (e, fn) => { assert.equal(e, 'DOMContentLoaded'); fn(); },
      querySelector: q => q === 'main' ? footer : { getAttribute: () => '/enkel-webb-formular-public.html?paket=x', textContent: 'Beställ en sida som den här' },
      createElement: t => ({ tag: t, style: {}, kids: [], appendChild(k) { this.kids.push(k); } }) };
    new Function('document', js)(doc);
    assert.equal(made.length, 1, f); assert.equal(parent, footer, f);
    const a = made[0].kids[0];
    assert.equal(a.tag, 'a'); assert.equal(a.href, '/enkel-webb-formular-public.html?paket=x'); assert.equal(a.textContent, 'Beställ en sida som den här');
  }
  const { renderDemoFor, templatePath } = await import('../src/demo.js');
  for (const kind of ['salon', 'beauty', 'trades', 'plumbing', 'painting']) {
    const t = read(templatePath(kind).slice(1) + '.html');
    for (const delivery of [false, true])
      assert.ok(!renderDemoFor(t, { name: 'X Prov AB', city: 'Falun', slug: 'x-prov-ab', kind, delivery }).includes('example-end'), kind + (delivery ? ' delivery' : ' demo') + ': no example button');
  }
});

test('item 11 and 12: trades card names the trades there are examples for; step 03 offers the upload help', () => {
  const idx = read('index.html');
  assert.ok(idx.includes('För el, VVS &amp; måleri · från 3&nbsp;000 kr') && !idx.includes('VVS &amp; bygg'), 'trades card');
  assert.ok(idx.includes('Vi levererar klara filer som du laddar upp hos ett webbhotell, eller så gör vi det åt dig för 500 kr.'), 'step 03');
  for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html'])
    assert.ok(read(f).includes('Publiceringshjälp (+500 kr)'), f + ': the upload help really costs 500 kr');
});

test('W56: Oliver and his phone on the first screen, what ordering means, no monthly fees (competitor review 2026-12-22)', () => {
  const idx = read('index.html');
  const hero = idx.match(/<section class="hero"[^>]*>([\s\S]*?)<\/section>/)[1];
  assert.ok(hero.includes('<p class="hero-who">Oliver Norr Wass · enskild firma i Trollhättan · godkänd för F-skatt<br><a href="tel:+46722132687" class="hero-tel">Ring Oliver: +46 72 213 26 87</a></p>'), 'hero: who is behind it and a tel link');
  // The same facts as the contact block and footer, so the hero says nothing new.
  assert.ok(idx.includes('<span class="contact-row-value">+46 72 213 26 87</span>') && idx.includes('drivs av Oliver Norr Wass, godkänd för F-skatt'), 'contact block has the same facts');
  assert.ok(/\.hero-tel \{[^}]*min-height: 44px/.test(idx), 'hero tel link at least 44 px tall');
  assert.ok(/\.hero-actions \.text-link \{[^}]*min-height: 44px/.test(idx), '"Se mallarna" at least 44 px tall');
  const pricing = idx.match(/<section class="pricing"[^>]*>([\s\S]*?)<\/section>/)[1];
  const order = '<p class="price-order">Beställningen blir bindande när du skickar formuläret och godkänner villkoren. Vill du fråga något först? Ring <a href="tel:+46722132687">+46 72 213 26 87</a> eller mejla <a href="mailto:oliver@enkelwebben.se">oliver@enkelwebben.se</a>.</p>';
  assert.ok(pricing.includes(order), 'price section says when the order binds and how to ask first');
  assert.ok(pricing.indexOf(order) < pricing.indexOf('<strong>Du betalar först när du har godkänt förhandsvisningen</strong>'), 'right next to the pay-after-approval line');
  assert.ok(pricing.indexOf('Beställ premiumpaket') < pricing.indexOf(order), 'under the order buttons');
  assert.equal(pricing.split('Inga månadsavgifter till EnkelWebben').length - 1, 2, 'both price cards: no monthly fees');
  const form = read('enkel-webb-formular-public.html');
  const note = '<p class="order-note">Du betalar först när du har godkänt förhandsvisningen. Beställningen blir bindande när du skickar formuläret och godkänner villkoren längst ner. Vill du fråga något först? Ring <a href="tel:+46722132687">+46 72 213 26 87</a> eller mejla <a href="mailto:oliver@enkelwebben.se">oliver@enkelwebben.se</a>.</p>';
  assert.ok(form.includes(note) && form.indexOf(note) < form.indexOf('<p class="req-note">'), 'public form: the note sits at the top, under the intro');
  assert.ok(form.includes("querySelectorAll('.form-title, .form-subtitle, .order-note, .req-note')"), 'the note hides with the intro after sending');
  // The short lines must mean what the terms say.
  assert.ok(form.includes('Beställningen blir bindande när beställaren skickar in detta formulär och godkänner villkoren nedan.'), 'terms: binding on sending + accepting');
});
