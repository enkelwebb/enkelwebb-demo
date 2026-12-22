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
  assert.equal((idx.match(/<p class="price-note">Engångsbetalning · Ingen moms tillkommer · Domän och webbhotell ingår inte<\/p>/g) || []).length, 2);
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
    assert.ok(js.includes('f.parentNode.insertBefore(p,f)'), f + ': placed right before the footer');
    // Run it against a tiny fake page: one button before the footer
    const made = []; let parent = null;
    const footer = { parentNode: { insertBefore: (node, ref) => { made.push(node); parent = ref; } } };
    const doc = { addEventListener: (e, fn) => { assert.equal(e, 'DOMContentLoaded'); fn(); },
      querySelector: q => q === 'footer' ? footer : { getAttribute: () => '/enkel-webb-formular-public.html?paket=x', textContent: 'Beställ en sida som den här' },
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
  assert.ok(idx.includes('För el, VVS &amp; måleri · från 3 000 kr') && !idx.includes('VVS &amp; bygg'), 'trades card');
  assert.ok(idx.includes('Vi levererar klara filer som du laddar upp hos ett webbhotell, eller så gör vi det åt dig för 500 kr.'), 'step 03');
  for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html'])
    assert.ok(read(f).includes('Publiceringshjälp (+500 kr)'), f + ': the upload help really costs 500 kr');
});
