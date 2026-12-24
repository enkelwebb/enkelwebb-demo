// EW-DEMO-WALK (2026-12-24): a beauty salon that tapped "Beställ sidan" on its demo ("Professionell skönhetsvård",
// "Tid för dig själv", a make-up photo) saw the order form's live preview (desktop) say "Professionell hårvård",
// "Passion för ditt hår" with a long-hair photo; a barbershop saw the long-hair photo too. The preview now shows the
// same words and photo as the demo the owner came from (?tjanster=beauty|barber). Salons and trades are unchanged.
// Run: node --test tests/form-preview-kind.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
function form(search) {
  const html = readFileSync(new URL('enkel-webb-formular.html', root), 'utf8');
  const location = { search };
  const nodes = new Map();
  const el = id => { if (!nodes.has(id)) nodes.set(id, { id, value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, removeAttribute() {} }); return nodes.get(id); };
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location, setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {} }), querySelectorAll: () => [], querySelector: () => null, addEventListener() {} },
    window: { location, addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx);
  return { ctx, el, html };
}

test('beauty: preview says what the beauty demo said, with its photo', () => {
  const { ctx, el } = form('?tjanster=beauty');
  assert.equal(typeof ctx.applyPreviewKind, 'function', 'form has applyPreviewKind()');
  ctx.applyPreviewKind('beauty');
  assert.match(el('p-sub').textContent, /skönhetsvård/);
  assert.equal(el('p-about-h').textContent, 'Tid för dig själv');
  assert.doesNotMatch(el('p-about-p').textContent, /hår/);
  assert.match(el('p-about-img').style.backgroundImage, /makeup-portrait-600\.webp/);
});

test('barber: preview shows the barber photo, hair words stay (the barber demo says hårvård too)', () => {
  const { ctx, el } = form('?tjanster=barber');
  ctx.applyPreviewKind('barber');
  assert.match(el('p-about-img').style.backgroundImage, /barber-haircut-600\.webp/);
  assert.equal(el('p-sub').textContent, '', 'hero text left as the template has it');
});

// EW-DEMO-PORT (2026-12-24): a nail studio's demo says "Professionell nagelvård" with a nail photo (EW-NAILS, EW-NAIL-PHOTO);
// its order form (?tjanster=nails) showed the hair words and the long-hair photo in the preview.
test('nails: preview says what the nail demo said, with its nail photo', () => {
  const { ctx, el } = form('?tjanster=nails');
  ctx.applyPreviewKind('nails');
  assert.equal(el('p-sub').textContent, 'Professionell nagelvård för dig. Boka din tid idag.');
  assert.equal(el('p-about-h').textContent, 'Tid för dig själv');
  assert.equal(el('p-about-p').textContent, 'Vi tar hand om dig. Varje besök är en upplevelse.');
  assert.match(el('p-about-img').style.backgroundImage, /nails-polish-600\.webp/);
  assert.doesNotMatch(el('p-sub').textContent + el('p-about-p').textContent, /hår|skönhet/);
});

test('salon, unknown or odd values change nothing', () => {
  for (const kind of ['', 'salon', 'nails-x', '__proto__', 'constructor', 'toString']) {
    const { ctx, el } = form('');
    ctx.applyPreviewKind(kind);
    assert.equal(el('p-sub').textContent, '', kind);
    assert.equal(el('p-about-img').style.backgroundImage, undefined, kind);
  }
});

test('photos named by the preview exist', () => {
  const html = readFileSync(new URL('enkel-webb-formular.html', root), 'utf8');
  const block = html.slice(html.indexOf('const PREVIEW_KIND'), html.indexOf('function applyPreviewKind'));
  const imgs = [...block.matchAll(/img\/[\w-]+\.webp/g)].map(m => m[0]);
  assert.ok(imgs.length >= 2, 'found the photos');
  for (const p of imgs) assert.ok(existsSync(new URL(p, root)), p);
});

test('page load applies it for salons only (trades have their own preview)', () => {
  const { html } = form('');
  const start = html.indexOf("document.addEventListener('DOMContentLoaded'");
  const body = html.slice(start, html.indexOf('buildHours();', start));
  assert.match(body, /if \(TRADE\) applyTrade\(\);\s*else applyPreviewKind\(getParam\('tjanster'\)\);/);
});
