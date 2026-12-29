// EW-FORM-HTTPS (2026-12-23): the order forms took an http:// booking link and their preview said "Boka online", but the
// delivered page only links https (scripts/ew-deliver.mjs in the vault tries http on https, else leaves the link out). The
// forms now write https:// in the field (when the field is left and on sending), so the preview, the order and the delivered
// page agree. A link with a user name or password (https://namn:losen@...) is stopped with a Swedish line under the field and
// the preview shows the phone/mail words, as delivery leaves such a link out. The demo renderer (src/demo.js bookingUrl) never
// puts such a link on its buttons either. Run: node --test tests/form-booking-https.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
const FORMS = ['enkel-webb-formular-public.html', 'enkel-webb-formular.html'];

function load(file, search = '') {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  const nodes = new Map();
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, { id, name: id === 'f-bokning' ? 'bokningslank' : id, value: '', checked: false, disabled: false,
      style: {}, dataset: {}, textContent: '', innerHTML: '', addEventListener() {}, removeAttribute() {}, classList: { toggle() {}, add() {}, remove() {} } });
    return nodes.get(id);
  };
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location: { search },
    setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {}, textContent: '' }), querySelectorAll: () => [], querySelector: () => null, addEventListener() {} },
    window: { addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx, { filename: file });
  return { ctx, el, html };
}
const linkRule = (ctx, el) => ctx.formChecks().find(([x]) => x === el('f-bokning'))[1];

const OTHER = ['Enkel och snabb bokning online.', 'Boka tid →'];   // "Boka tid" since EW-DEMO-COLDREV-LOWS (was "Boka online")
const BD = ['Enkel och snabb bokning online via Bokadirekt.', 'Boka via Bokadirekt →'];
const CALL = ['Ring oss så hittar vi en tid som passar dig.', 'Ring och boka →'];
const MAIL = ['Mejla oss så hittar vi en tid som passar dig.', 'Mejla och boka →'];
const LOGIN = 'Ta bort inloggningen ur länken (det som står före @). Skriv bokningssidans vanliga adress, den som dina kunder öppnar.';
const WHOLE = 'Skriv hela adressen till bokningssidan, t.ex. https://www.bokadirekt.se/places/…';

for (const file of FORMS) {
  test(file + ': an http:// booking link is written as https:// in the field, the preview already shows that button', () => {
    const { ctx, el } = load(file);
    for (const [typed, want] of [
      ['http://www.timma.se/provsalongen', 'https://www.timma.se/provsalongen'],
      ['  HTTP://www.timma.se/provsalongen?x=1 ', 'https://www.timma.se/provsalongen?x=1'],
      ['http:/bokadirekt.se/places/prov-1', 'https://bokadirekt.se/places/prov-1'],     // one slash too few
      ['bokadirekt.se/places/prov-1', 'https://bokadirekt.se/places/prov-1'],           // as before: no start at all
      ['https://www.timma.se/provsalongen', 'https://www.timma.se/provsalongen'],       // left as it is
      ['min bokning', 'min bokning'],                                                    // no address: left for the error line
    ]) {
      el('f-bokning').value = typed;
      ctx.normaliseLink(el('f-bokning'));
      assert.equal(el('f-bokning').value, want, JSON.stringify(typed));
    }
    for (const [link, want] of [['http://www.timma.se/prov', OTHER], ['http://www.bokadirekt.se/places/prov-1', BD], ['HTTP://bokadirekt.se/places/prov-1', BD]]) {
      el('f-bokning').value = link; el('f-telefon').value = '070-123 45 67'; el('f-epost').value = '';
      ctx.syncPreview();
      assert.deepEqual([el('p-booking-sub').textContent, el('p-booking-btn').textContent], want, link + ': preview before the field is left');
      ctx.normaliseLink(el('f-bokning'));
      ctx.syncPreview();
      assert.deepEqual([el('p-booking-sub').textContent, el('p-booking-btn').textContent], want, link + ': same preview after https:// is written');
      assert.match(el('f-bokning').value, /^https:\/\//);
      assert.equal(linkRule(ctx, el)(el('f-bokning')), '', link + ': no error line');
    }
  });

  test(file + ': a booking link with a user name or password is stopped, and the preview shows what the page will do', () => {
    const { ctx, el } = load(file);
    for (const link of ['https://kund:hemligt@www.timma.se/prov', 'https://kund@www.bokadirekt.se/places/prov-1', 'http://kund:hemligt@www.timma.se/prov', 'kund:hemligt@www.timma.se/prov']) {
      el('f-bokning').value = link;
      ctx.normaliseLink(el('f-bokning'));
      if (/^https?:/.test(link)) assert.equal(linkRule(ctx, el)(el('f-bokning')), LOGIN, link);
      else assert.notEqual(linkRule(ctx, el)(el('f-bokning')), '', link + ': stopped all the same');
      for (const [tel, mail, want] of [['070-123 45 67', '', CALL], ['', 'a@b.se', MAIL]]) {
        el('f-telefon').value = tel; el('f-epost').value = mail;
        ctx.syncPreview();
        assert.deepEqual([el('p-booking-sub').textContent, el('p-booking-btn').textContent], want, link + ': no "Boka online" for a link delivery leaves out');
      }
    }
    // Controls: the plain link passes, junk keeps its old line, an empty field is fine
    for (const [link, want] of [['https://www.timma.se/prov', ''], ['min bokning', WHOLE], ['ftp://www.timma.se/prov', WHOLE], ['', '']]) {
      el('f-bokning').value = link;
      assert.equal(linkRule(ctx, el)(el('f-bokning')), want, JSON.stringify(link));
    }
  });

  test(file + ': trades keep the area field as free text (no https:// added)', () => {
    const { ctx, el } = load(file, '?bransch=el');
    Object.assign(el('f-bokning'), { name: 'omrade', value: 'http://uppsala' });
    ctx.normaliseLink(el('f-bokning'));
    assert.equal(el('f-bokning').value, 'http://uppsala');
    assert.equal(linkRule(ctx, el)(el('f-bokning')), '');
  });
}

test('demo renderer: a Bokadirekt link with a login is not used for the buttons (src/demo.js bookingUrl)', async () => {
  const { bookingUrl } = await import('../src/demo.js');
  assert.equal(bookingUrl('https://www.bokadirekt.se/places/prov-1'), 'https://www.bokadirekt.se/places/prov-1');
  for (const no of ['https://kund:hemligt@www.bokadirekt.se/places/prov-1', 'https://kund@www.bokadirekt.se/places/prov-1', 'https://:x@bokadirekt.se/places/prov-1'])
    assert.equal(bookingUrl(no), null, no);
});
