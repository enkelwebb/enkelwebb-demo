// EW-WALK-EL-b (2026-12-23): the electrician walk's taste suggestions that make an owner more likely to order
// (vault projects/enkelwebben/demo-walk-el-2026-12-23.md, suggestions 1, 3 and 4).
// 1. No-phone trades demos: the hero lamp said "Exempel: öppet nu, vi svarar i telefon till 16.00" right under "Ring oss",
//    which leads to "Ert nummer läggs in här". It now says "Exempel: öppet nu till 16.00", the words a delivered page without
//    a number gets (vault scripts/ew-deliver.mjs). Demos with a number keep the phone line.
// 3. The quote card said "..., villa i Norrby", a place that does not exist in most towns: demos say "..., villa".
//    The template (example page) and delivery are unchanged.
// 4. The trades order form showed the salon colour names and light swatches ("Ljus beige / sand", "Mjuk rosa / lila") for
//    colour pairs that give a dark brown and a plum page; every option now shows the trade pair it delivers (TRADE_LOOK)
//    with a name for it, and the receipt (it reads the label) says the same. Values sent and salons are unchanged.
// Own file, picked up by scripts/ew-site-tests.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { renderDemoFor, templatePath } from '../src/demo.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const tpl = kind => read(templatePath(kind).slice(1) + '.html');
const TRADES = ['trades', 'plumbing', 'painting'];
const NAMES = { trades: 'Prov El AB', plumbing: 'Prov Rör AB', painting: 'Prov Måleri AB' };
const lead = kind => ({ kind, name: NAMES[kind], city: 'Gävle', street: 'Provgatan 3', postcode: '80320', slug: 'prov-' + kind });
const withPhone = kind => ({ ...lead(kind), phone: '+46705550103', phone_display: '070-555 01 03' });

// ── 1. hero lamp ──
test('no-phone trades demos: the hero lamp does not promise phone answers', () => {
  for (const kind of TRADES) {
    const h = renderDemoFor(tpl(kind), lead(kind));
    assert.ok(!/svarar i telefon/.test(h), kind + ': "svarar i telefon" left on a page without a number');
    assert.ok(h.includes("'Exempel: öppet nu till 16.00' : 'Exempel: stängt just nu. Mejla, så ringer vi upp nästa vardag'"), kind + ': lamp text');
  }
});

test('trades demos with a number keep "vi svarar i telefon"', () => {
  for (const kind of TRADES) {
    const h = renderDemoFor(tpl(kind), withPhone(kind));
    assert.ok(h.includes("'Exempel: öppet nu, vi svarar i telefon till 16.00'"), kind);
  }
});

// ── 3. quote card ──
test('trades demos: the quote card names no invented place ("villa", not "villa i Norrby")', () => {
  for (const kind of TRADES) for (const row of [lead(kind), withPhone(kind)]) {
    const h = renderDemoFor(tpl(kind), row);
    assert.ok(!h.includes('Norrby'), kind + ': Norrby left');
    assert.match(h, /<p class="quote-job">[^<]*, villa<\/p>/, kind + ': quote job ends in "villa"');
  }
});

test('the templates and delivery keep their own quote text', () => {
  for (const kind of TRADES) {
    assert.ok(tpl(kind).includes(', villa i Norrby</p>'), kind + ': template unchanged');
    assert.ok(renderDemoFor(tpl(kind), { ...withPhone(kind), delivery: true }).includes(', villa i Norrby</p>'), kind + ': delivery input unchanged (ew-deliver handles it)');
  }
});

// ── 4. colour names on the trades form ──
const FORMS = ['enkel-webb-formular-public.html', 'enkel-webb-formular.html'];
function load(file, search, checked) {
  const html = read(file);
  const nodes = new Map();
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, { id, value: '', checked: false, disabled: false, style: {}, dataset: {}, textContent: '', innerHTML: '',
      addEventListener() {}, removeAttribute() {}, classList: { toggle() {}, add() {}, remove() {} } });
    return nodes.get(id);
  };
  const querySelector = sel => {
    const m = sel.match(/^input\[name="(stil|farg|font)"\]:checked$/);
    return m ? { value: checked[m[1]] } : null;
  };
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location: { search },
    setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {}, textContent: '' }), querySelectorAll: () => [], querySelector, addEventListener() {} },
    window: { addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx, { filename: file });
  return { ctx, el, html };
}
// What each pick gives on a trades page (ew-design.mjs TRADE_THEMES, mirrored in the forms' TRADE_LOOK): [name, deep, button]
const BROWN = ['Brun & sand', '#3A2F28', '#E8D3B0'], PLUM = ['Plommon & rosa', '#3D2331', '#F0C6DA'];
const EXPECT = {
  dark:  { farg1: BROWN, farg2: PLUM, farg3: ['Mörkblå & gul, som förslaget', '#142B3B', '#FFCF32'], farg4: ['Mörkgrön / natur', '#1F2F27', '#C9DBCB'] },
  light: { farg1: BROWN, farg2: PLUM, farg3: ['Svart & guld', '#1C1A17', '#D9B95C'], farg4: ['Mörkgrön / natur', '#2C4433', '#CFE3C4'] },
  soft:  { farg1: BROWN, farg2: PLUM, farg3: BROWN, farg4: ['Mörkgrön / natur', '#2C4433', '#CFE3C4'] },
};
const SALON = { farg1: 'Ljus beige / sand', farg2: 'Mjuk rosa / lila', farg3: 'Svart &amp; guld', farg4: 'Mörkgrön / natur' };

for (const file of FORMS) {
  test(file + ': every colour label has a named swatch and name (the receipt reads the label), salon words by default', () => {
    const { html } = load(file, '', { stil: 'dark', farg: 'gold', font: 'modern' });
    for (const [id, name] of Object.entries(SALON)) {
      const label = (html.match(new RegExp(`<label for="${id}">[\\s\\S]*?<\\/label>`)) || [])[0] || '';
      assert.match(label, new RegExp(`<div class="cswatch" id="${id}-swatch"`), id + ': swatch id\n' + label);
      assert.ok(label.includes(`<span id="${id}-name">${name}</span>`), id + ': name span with the salon text\n' + label);
    }
  });

  for (const b of ['el', 'vvs', 'maleri']) for (const stil of Object.keys(EXPECT)) {
    test(file + `: ?bransch=${b}, style ${stil}: each colour option shows and names the pair the trade page gets`, () => {
      const { ctx, el } = load(file, '?bransch=' + b, { stil, farg: 'gold', font: 'modern' });
      ctx.updatePreview();
      for (const [id, [name, deep, button]] of Object.entries(EXPECT[stil])) {
        assert.equal(el(id + '-name').textContent, name, `${id} name`);
        const bg = el(id + '-swatch').style.background || '';
        assert.ok(bg.includes(deep) && bg.includes(button), `${id} swatch ${bg} should show ${deep} and ${button}`);
      }
    });
  }

  test(file + ': salons are not touched', () => {
    const { ctx, el } = load(file, '', { stil: 'light', farg: 'sand', font: 'modern' });
    ctx.updatePreview();
    for (const id of Object.keys(SALON)) {
      assert.equal(el(id + '-name').textContent, '', id + ': salon label left as written in the HTML');
      assert.equal(el(id + '-swatch').style.background, undefined, id + ': salon swatch left as written');
    }
  });
}
