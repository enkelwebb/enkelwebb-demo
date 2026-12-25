// EW-REDOS-USER-REST (Atlas, 2026-12-25): the rest of the release's SLOW regexes that read a visitor's, a customer's or an
// outside service's text (A-REDOS-TRIAGE, vault projects/atlas/redos-triage-2026-12-25.md, section 'EW release'):
//   src/worker.js recordHit   path.replace(/\/+$/, '')                     visit beacon path (cut to 120 chars first)
//   src/demo.js hoursLines    .replace(/\s*[–-]\s*/g, '–')                 Google opening hours (60 chars at most)
//   src/safety.js isAuthError /\b(401|403)\b|auth|...|sender.*not.*(allowed|verified)/i   mail error text (300 chars)
//   both order forms townOf   s.match(/\d{3}\s?\d{2}\s+([^\d,]+)$/)       the customer's own address field
//   both order forms price    v.replace(/\s*kr$/i, '')                     the customer's own price fields
// Each one tried every start of a long run (spaces, slashes, 'sender'/'not'): about 1 s at 40 000 chars. The callers cap
// most of them, but the pattern was still quadratic. Now each is one pass, and the OLD regex is the oracle here: an edge
// list (empty, CRLF, unicode, very long, the attack string) and seeded random inputs must give exactly what it gave,
// captures included. Run: node --test tests/redos-user-rest.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as L from '../src/linear.js';
import * as S from '../src/safety.js';
import { hoursLines } from '../src/demo.js';
import { seededRnd } from './seeded-rnd.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const FORMS = ['enkel-webb-formular-public.html', 'enkel-webb-formular.html'];
const N = 40000;
const FAST = 20;   // ms for one call at 40 000 chars (the old regexes took 330-1955 ms)

// Math.imul: a plain * loses low bits past 2^53, so the sequence looped after a few hundred to 10 466 steps; high bits (>>> 16), the low ones repeat fast (S-TEST-RNG-LOWBITS).
const rnd = seededRnd(20261225);   // tests/seeded-rnd.mjs: same draws as before for n up to 32768, 30 bits above
const gen = (alpha, max) => { let s = ''; const len = rnd(max + 1); for (let j = 0; j < len; j++) s += alpha[rnd(alpha.length)]; return s; };
const ms = f => { const t0 = performance.now(); f(); return performance.now() - t0; };
const SPACES = [' ', '\t', '\n', '\r', '\r\n', '\v', '\f', ' ', ' ', ' ', ' ', ' ', ' ', '　', '﻿'];
const NOT_SPACE = ['​', '\u0085', '᠎'];   // look like spaces, are not \s
const UNI = ['å', 'Ö', 'é', '😀', '\ud800', '\udc00', 'ß', 'İ', 'ı', 'ſ', 'K', '\0'];
const LONG = s => s.repeat(Math.ceil(N / s.length)).slice(0, N);
let counts = {};
const count = (k, n) => { counts[k] = (counts[k] || 0) + n; };

// The forms' own scripts on a small fake DOM (the same harness as tests/form-hours.test.cjs)
function page(file) {
  const html = read(file);
  const nodes = new Map();
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, { id, value: '', checked: false, disabled: false, style: {}, dataset: {}, textContent: '', innerHTML: '',
      addEventListener() {}, removeAttribute() {}, appendChild() {}, classList: { toggle() {}, add() {}, remove() {} } });
    return nodes.get(id);
  };
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location: { search: '' },
    setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {}, textContent: '', innerHTML: '' }), querySelectorAll: () => [], querySelector: () => null, addEventListener() {} },
    window: { addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx, { filename: file });
  return ctx;
}
const PAGES = Object.fromEntries(FORMS.map(f => [f, page(f)]));

// ── the old code, as it was at atlas/sender-oliver dfb62b4 (the oracles) ──
const OLD_SLASH = s => s.replace(/\/+$/, '');
const OLD_DASH = s => s.replace(/\s*[–-]\s*/g, '–');
const OLD_AUTH = msg => /\b(401|403)\b|auth|unauthori[sz]ed|forbidden|credentials|sender.*not.*(allowed|verified)/i.test(String(msg || ''));
const OLD_ZIP = /\d{3}\s?\d{2}\s+([^\d,]+)$/;
const OLD_KR = v => v.replace(/\s*kr$/i, '');
function oldTownOf(adress) {
  const s = String(adress || '').trim();
  const zip = s.match(/\d{3}\s?\d{2}\s+([^\d,]+)$/);
  if (zip) return zip[1].trim();
  const parts = s.split(',').map(p => p.trim()).filter(Boolean);
  const last = parts.length > 1 ? parts[parts.length - 1] : '';
  return /\d/.test(last) ? '' : last;
}
const DAY_SV = ['måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag', 'lördag', 'söndag'];
const DAY_SHORT = ['Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör', 'Sön'];
function oldHoursLines(weekdayDescriptions) {
  if (!Array.isArray(weekdayDescriptions) || weekdayDescriptions.length !== 7) return null;
  const times = [];
  for (let i = 0; i < 7; i++) {
    const m = String(weekdayDescriptions[i] || '').match(/^\s*([a-zåäö]+)\s*:\s*(.{1,60})$/i);
    if (!m || m[1].toLowerCase() !== DAY_SV[i]) return null;
    const t = m[2].replace(/[   ]/g, ' ').replace(/\s*[–-]\s*/g, '–').replace(/\s+/g, ' ').trim();
    if (!/^(Stängt|Öppet dygnet runt|(\d{1,2}[:.]\d{2}–\d{1,2}[:.]\d{2})(, \d{1,2}[:.]\d{2}–\d{1,2}[:.]\d{2})*)$/i.test(t)) return null;
    times.push(t.charAt(0).toUpperCase() + t.slice(1));
  }
  const out = [];
  for (let i = 0; i < 7;) {
    let j = i;
    while (j + 1 < 7 && times[j + 1] === times[i]) j++;
    out.push(`${j > i ? DAY_SHORT[i] + '–' + DAY_SHORT[j] : DAY_SHORT[i]} ${times[i]}`);
    i = j + 1;
  }
  return out;
}
// The price fields' rule since EW-FORM-PRICE-QUIRKS (tests/form-price.test.cjs): a plain number loses its kr on focus and gets
// ' kr' on blur; any other price is only trimmed. Written with the old kr regex, so the one-pass dropKr is still checked through them.
// EW-PRICE-ONE-RULE (2026-12-25, tests/price-one-rule.test.cjs): a plain number is digits in one run or in groups of three, with an
// optional ',decimals', and the whole kronor come out in groups of three; written here with split() instead of the forms' regex.
const OLD_PLAIN = v => {
  const raw = v.trim().replace(/\s*kr$/i, '').trim();
  const [whole, dec, more] = raw.split(',');
  if (more !== undefined || (dec !== undefined && !/^[0-9]+$/.test(dec))) return '';
  const parts = whole.split(/\s+/);
  if (!parts.every(p => /^[0-9]+$/.test(p)) || (parts[0].length > 1 && parts[0][0] === '0')) return '';
  if (parts.length > 1 && (parts[0].length > 3 || parts.slice(1).some(p => p.length !== 3))) return '';
  const d = parts.join(''), groups = [];
  for (let i = d.length; i > 0; i -= 3) groups.unshift(d.slice(Math.max(0, i - 3), i));
  return groups.join(' ') + (dec !== undefined ? ',' + dec : '');
};
const OLD_PRICE_FOCUS = v => OLD_PLAIN(v) || v.trim();
const OLD_PRICE_BLUR = v => { const n = OLD_PLAIN(v); return n ? n + ' kr' : v.trim(); };

// ── timing: red on the old code, green now ──
test('the attack strings at 40 000 chars run fast (each under 20 ms)', () => {
  const cases = [
    ['dropEndSlashes', () => L.dropEndSlashes('/'.repeat(N) + 'a')],
    ['dropEndSlashes (all slashes)', () => L.dropEndSlashes('/'.repeat(N))],
    ['joinDashes', () => L.joinDashes(' '.repeat(N) + 'a')],
    ['joinDashes (spaces around dashes)', () => L.joinDashes(LONG('  -  ') + 'a')],
    ['isAuthError sender x', () => S.isAuthError('sender'.repeat(N / 6))],
    ['isAuthError sender + not x', () => S.isAuthError('sender' + 'not'.repeat(N / 3))],
    ['isAuthError sender not x', () => S.isAuthError('sender not '.repeat(N / 11))],
    ['isAuthError 40x', () => S.isAuthError('40'.repeat(N / 2))],
  ];
  for (const f of FORMS) {
    const P = PAGES[f];
    cases.push([f + ' townOf', () => P.townOf('00000' + ' '.repeat(N) + '1')]);
    cases.push([f + ' townOf (digits)', () => P.townOf(LONG('11111 '))]);
    cases.push([f + ' priceFocus', () => P.priceFocus({ value: ' '.repeat(N) + 'a' })]);
    cases.push([f + ' priceBlur', () => P.priceBlur({ value: ' '.repeat(N) + 'a' })]);
  }
  for (const [name, f] of cases) {
    f();                                            // warm up
    const t = ms(f);
    assert.ok(t < FAST, `${name} took ${t.toFixed(1)} ms at ~${N} chars`);
  }
});

// ── oracles ──
test('dropEndSlashes gives what s.replace(/\\/+$/, "") gave', () => {
  const edge = ['', '/', '//', '/demo/', '/demo//', '/demo/x', '/demo/x/', '/demo/x///', 'a/\n', 'a/\r\n', '/\n/', '/å/', '/😀/',
    '/'.repeat(N), '/'.repeat(N) + 'a', LONG('/a') , LONG('a/') + '/', ' /', '/ '];
  for (const s of edge) assert.equal(L.dropEndSlashes(s), OLD_SLASH(s), JSON.stringify(s.slice(0, 40)));
  const alpha = ['/', '/', '/', 'a', 'd', '.', '-', '_', '\n', '\r', ' ', ...UNI.slice(0, 4)];
  for (let i = 0; i < 20000; i++) { const s = gen(alpha, 14); assert.equal(L.dropEndSlashes(s), OLD_SLASH(s), JSON.stringify(s)); }
  count('dropEndSlashes', edge.length + 20000);
});

test('joinDashes gives what s.replace(/\\s*[–-]\\s*/g, "–") gave', () => {
  const edge = ['', '-', '–', '—', ' - ', '09.00 - 18.00', '09.00 – 18.00', '09.00 – 18.00', '9–17, 18 - 20', '--', ' -- ',
    '- -', '\r\n-\r\n', 'a​-​b', 'ö - å', '😀-😀', ' '.repeat(N) + 'a', ' '.repeat(N) + '-', LONG('  -  ') + 'a', LONG(' -'), '\ud800 -'];
  for (const s of edge) assert.equal(L.joinDashes(s), OLD_DASH(s), JSON.stringify(s.slice(0, 40)));
  const alpha = ['-', '–', '—', '1', '0', ':', '.', 'a', ',', ...SPACES, ...SPACES, ...NOT_SPACE, ...UNI.slice(0, 5)];
  for (let i = 0; i < 30000; i++) { const s = gen(alpha, 16); assert.equal(L.joinDashes(s), OLD_DASH(s), JSON.stringify(s)); }
  count('joinDashes', edge.length + 30000);
});

test('hoursLines gives what the old hoursLines gave', () => {
  const pick = a => a[rnd(a.length)];
  const times = ['09:00–18:00', '09:00 – 18:00', '09:00 - 18:00', '9.00-17.00', '09:00 – 18:00', '10:00–14:00, 15:00–19:00',
    '10:00 –14:00 ,15:00- 19:00', 'Stängt', 'stängt', 'Öppet dygnet runt', '09:00 —18:00', '', ' ', '-', '09:00 -- 18:00',
    '09:00 - 18:00', '09:00 -\r\n18:00', '😀', '1:00–2:00', '12:00–13:00 ', ' '.repeat(58) + '-'];
  const cases = [null, [], 'x', Array(7).fill('måndag: Stängt')];
  for (let i = 0; i < 4000; i++) {
    const t = pick(times);
    cases.push(DAY_SV.map((d, k) => `${rnd(9) ? '' : ' '}${rnd(7) ? d : d.toUpperCase()}${pick(['', ' '])}:${pick([' ', '', '  '])}${rnd(3) ? t : pick(times)}${k === rnd(30) ? 'x' : ''}`));
  }
  let shown = 0;
  for (const c of cases) {
    const want = oldHoursLines(c);
    if (want) shown++;
    assert.deepEqual(hoursLines(c), want, JSON.stringify(c));
  }
  assert.ok(shown > 300, `enough accepted weeks (${shown})`);
  count('hoursLines', cases.length);
});

test('isAuthError gives what the old regex gave', () => {
  const edge = [undefined, null, 0, 1, 401, 403, 4013, '', 'x', '401', '403', '402', '4010', '1401', '_401', '401_', 'a401', '401a', '-401-',
    ' 403 ', '\n401\r\n', 'é401é', 'Error 401 Unauthorized', '403 Forbidden', 'AUTH failed', 'Authentication required', 'unauthorised',
    'Invalid credentials', 'sender not allowed', 'Sender address not verified', 'SENDER IS NOT ALLOWED', 'sender\nnot allowed',
    'sender not\nallowed', 'sender not\r\nverified', 'sender not verified', 'sendernotallowed', 'sendenot allowed', 'not sender allowed',
    'sender allowed not', 'sender not allowe', 'senders are not verified', 'ſender not allowed', 'sender not aKllowed',
    '550 5.7.1 Message rejected', 'Mailbox full', '😀 sender 😀 not 😀 verified', 'sender'.repeat(N / 6), 'sender' + 'not'.repeat(N / 3),
    'sender' + 'not'.repeat(N / 3) + 'verified', 'sender not\nsender not allowed', 'sender not x\r\nsender NOT verified', 'sender not\nnot allowed',
    'sender x\nsender not allowed', 'sender not\u2029x\u2028sender not verified', 'not allowed\nsender not allowed', 'sender not\n'.repeat(N / 11) + 'allowed', '40'.repeat(N / 2), '40'.repeat(N / 2) + '1'];
  for (const s of edge) assert.equal(S.isAuthError(s), OLD_AUTH(s), JSON.stringify(String(s).slice(0, 40)));
  const tok = ['sender', 'Sender', 'SENDER', 'send', 'er', 'not', 'NOT', 'no', 't', 'allowed', 'ALLOWED', 'allow', 'ed', 'verified', 'Verified',
    'verifie', '401', '403', '40', '4', '1', '3', '0', '_', 'a', 'x', ' ', ' ', '\n', '\r', '\r\n', ' ', ' ', 'au', 'th', 'ut', 'h',
    'forbidden', 'credential', 's', 'ſ', 'K', 'é', '😀', ':', '.'];
  let yes = 0;
  for (let i = 0; i < 40000; i++) {
    let s = ''; const k = rnd(14);
    for (let j = 0; j < k; j++) s += tok[rnd(tok.length)];
    const want = OLD_AUTH(s);
    if (want) yes++;
    assert.equal(S.isAuthError(s), want, JSON.stringify(s));
  }
  // several lines, each with some of the parts: the answer depends on which line holds all three
  const part = ['sender', 'not', 'allowed', 'verified', 'x ', 'Sender ', '\n', '\r\n', '\u2028'];
  for (let i = 0; i < 20000; i++) {
    let s = ''; const k = 2 + rnd(10);
    for (let j = 0; j < k; j++) s += part[rnd(part.length)];
    const want = OLD_AUTH(s);
    if (want) yes++;
    assert.equal(S.isAuthError(s), want, JSON.stringify(s));
  }
  assert.ok(yes > 3000 && yes < 55000, `both answers well represented (${yes} true)`);
  count('isAuthError', edge.length + 60000);
});

for (const f of FORMS) {
  const P = PAGES[f];
  test(`${f}: zipTownSpan gives the old regex's match (start, $0, $1)`, () => {
    const same = s => {
      const m = s.match(OLD_ZIP), z = P.zipTownSpan(s);
      if (!m) return assert.equal(z, null, JSON.stringify(s));
      assert.ok(z, 'a match for ' + JSON.stringify(s));
      assert.deepEqual([z[0], s.slice(z[0]), s.slice(z[1])], [m.index, m[0], m[1]], JSON.stringify(s));
      return true;
    };
    const edge = ['', ' ', '12345', '12345 ', '12345  ', '12345 a', '123 45 Ort', 'Gatan 1, 123 45 Ort', 'Gatan 1, 12345 Ort', 'Gatan 1, 123 45  Ort ',
      'Gatan 1, 123 45 Ort, Sverige', '123 45 Ort 2', '123 45,Ort', '1234 5 Ort', '12 345 Ort', '123  45 Ort', '0123 45 Ort', '9123 45 Ort',
      '123\t45\tOrt', '123\n45\nOrt', '123 45\r\nOrt', '123\r\n45 Ort', '123 45 Åre', '123 45 😀', '123 45 \ud800', '123 45 Malmö',
      '123 45　東京', '123 45﻿Ort', '123 45​Ort', '111 11 222 22 Ort', '11111 22222 Ort', '123 45 Ort\n', '123 45 \n',
      '00000' + ' '.repeat(N) + '1', '00000' + ' '.repeat(N), '00000 ' + ' '.repeat(N) + 'a', LONG('11111 '), LONG('1 '), LONG('9') + ' Ort',
      'x'.repeat(N) + '123 45 Ort', '123 45 ' + 'Ö'.repeat(N)];
    let matched = 0;
    for (const s of edge) if (same(s)) matched++;
    const alpha = ['1', '2', '0', '9', '1', '2', ' ', ' ', ' ', ',', 'a', 'Å', 'ö', '-', ...SPACES, ...NOT_SPACE, ...UNI.slice(3, 6)];
    for (let i = 0; i < 30000; i++) {
      let s = gen(alpha, 14);
      if (rnd(2)) s += `${rnd(1000).toString().padStart(3, '0')}${rnd(2) ? ' ' : ''}${rnd(100).toString().padStart(2, '0')}${gen(alpha.slice(6), 4)}`;
      if (same(s)) matched++;
    }
    assert.ok(matched > 3000, `enough matches (${matched})`);
    count(f + ' zipTownSpan', edge.length + 30000);
  });

  test(`${f}: townOf gives what the old townOf gave`, () => {
    const alpha = ['1', '2', '3', '4', '5', ' ', ' ', ',', ', ', 'Gatan ', 'Ort', 'Åre', ...SPACES, ...UNI.slice(0, 3)];
    const inputs = [undefined, null, '', 'Storgatan 1, 123 45 Uppsala', 'Storgatan 1, Uppsala', 'Uppsala', 'a, b, 3', ' 123 45 Ort ',
      '00000' + ' '.repeat(N) + '1', LONG('11111 ')];
    for (let i = 0; i < 20000; i++) inputs.push(gen(alpha, 10));
    for (const s of inputs) assert.equal(P.townOf(s), oldTownOf(s), JSON.stringify(s));
    count(f + ' townOf', inputs.length);
  });

  test(`${f}: dropKr gives what v.replace(/\\s*kr$/i, "") gave, and the price fields follow the price rule`, () => {
    const edge = ['', 'k', 'r', 'kr', 'KR', 'Kr', 'kR', ' kr', '350 kr', '350kr', '350  kr', '350\tkr', '350\r\nkr', '350 kr ', '350 kr\n',
      '350 krr', '350 kkr', 'kr kr', ' kr kr', 'Kr', 'kʀ', '350 kr', '350　kr', '350﻿kr', '350​kr', '350 Ö kr',
      '😀 kr', '\udc00kr', ' '.repeat(N) + 'a', ' '.repeat(N) + 'kr', ' '.repeat(N), LONG(' kr'), LONG('kr ') + 'kr'];
    const alpha = ['k', 'K', 'r', 'R', 'kr', 'kr', ' kr', '1', '0', ',', '.', 'a', 'K', 'ſ', ...SPACES, ...NOT_SPACE, ...UNI.slice(0, 3)];
    const inputs = [...edge];
    for (let i = 0; i < 30000; i++) inputs.push(gen(alpha, 10));
    for (const v of inputs) {
      assert.equal(P.dropKr(v), OLD_KR(v), JSON.stringify(v.slice(0, 40)));
      const a = { value: v }, b = { value: v };
      P.priceFocus(a);
      assert.equal(a.value, OLD_PRICE_FOCUS(v), 'focus ' + JSON.stringify(v.slice(0, 40)));
      P.priceBlur(b);
      assert.equal(b.value, OLD_PRICE_BLUR(v), 'blur ' + JSON.stringify(v.slice(0, 40)));
    }
    count(f + ' dropKr + price fields', inputs.length);
  });
}

test('the old patterns are gone from the live code', () => {
  assert.ok(!read('src/worker.js').includes("replace(/\\/+$/, '')"), 'worker.js beacon path');
  assert.ok(read('src/worker.js').includes('dropEndSlashes(path)'), 'worker.js uses dropEndSlashes');
  assert.ok(!read('src/demo.js').includes(".replace(/\\s*[–-]\\s*/g, '–')"), 'demo.js hours');
  assert.ok(!read('src/safety.js').includes('(allowed|verified)/i.test('), 'safety.js isAuthError');
  for (const f of FORMS) {
    const h = read(f);
    assert.ok(!h.includes('const zip = s.match(/\\d{3}\\s?\\d{2}\\s+([^\\d,]+)$/)'), f + ' townOf');
    assert.ok(!h.includes("replace(/\\s*kr$/i,'')"), f + ' price fields');
  }
});

test('input counts', () => { console.log('oracle inputs: ' + JSON.stringify(counts)); });
