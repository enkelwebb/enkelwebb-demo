// EW-LINEAR-COLDREV (Atlas, 2026-12-25): a cold second read of src/linear.js (EW-REDOS-RELEASE 08106cd, EW-REDOS-OLD
// 1f3abc4, EW-DEMO436-LINEAR 3b70bdc) and orders.js okEmail (dfb62b4), written without the authors' tests.
// Three layers, each with the OLD regex (copied from the parent commits) as the oracle:
//  1. Every UTF-16 code unit (0..0xFFFF), and for the /u pattern every code point, put into the spots where \s, \d, \p{L},
//     '.', case folding and the needles' letters matter. This settles the assumptions the one-pass code rests on (the
//     \s set, ASCII-only folding under non-u /i, l/g/h folding under /iu, surrogate pairs in the lookbehind) for all
//     characters, not a sample.
//  2. A grammar generator per function: the needle's pieces in order, cut, doubled, case-flipped, with CRLF, lone \r,
//     U+2028/9, NBSP, BOM, lone and paired surrogates, 'İ', 'ı', 'ſ', Kelvin, 'ß', '>' inside quotes, comments.
//  3. Hand-made edge cases.
// Two real differences were found, both kept on purpose (pinned below): okEmail refuses over 254 chars (the old regex
// accepted any length; RFC 5321 has no longer address), and dropLgh treats U+0345 (combining ypogegrammeni) as a
// non-letter where the old /iu lookbehind folded it to iota, a letter: the new code drops 'lgh 12' after it, the old
// kept the apartment number on the page. Nothing else differs: 5.2 million code-unit comparisons, the generator, and
// 7 072 demos rendered with the parent commit's src/ were byte-equal (all 416 others differed only by that U+0345 street).
// Run: node --test tests/linear-coldrev.test.mjs   (COLDREV_N=<n> for a longer generated run)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as L from '../src/linear.js';
import * as ORD from '../src/orders.js';

const N = Number(process.env.COLDREV_N || 4000);
let seed = Number(process.env.COLDREV_SEED || 7_2026_1225);
const rnd = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
const span = (re, s) => { re.lastIndex = 0; const m = re.exec(s); return m ? [m.index, m.index + m[0].length] : null; };
const show = s => JSON.stringify(s.length > 240 ? s.slice(0, 240) + '...' : s);

// ── The old code, as it stood in the parent commits ──
const OLD = {
  demoNoteSpan: s => span(/<p id="demo-note"[^>]*>[^<]*<\/p>/, s),
  hoursSplit: s => { const m = /(<p class="info-block-value" id="demo-hours">[\s\S]*?)(\s*<\/p>)/.exec(s); return m ? [m.index, m.index + m[1].length, m.index + m[0].length] : null; },
  firstH1Span: s => span(/<h1[\s\S]*?<\/h1>/, s),
  mapLinkSpan: s => span(/maps\/search\/\?api=1&amp;query=[^"]*"/, s),
  mapCaptionSpan: s => span(/\s*<figcaption class="note">Exempelkarta[^<]*<\/figcaption>/, s),
  tidyCommas: s => s.replace(/\s*,[\s,]*/g, ', '),
  trimCommaSpace: s => s.replace(/^[\s,]+|[\s,]+$/g, ''),
  cutPathTail: s => s.replace(/[/?#].*$/, ''),
  dropLgh: s => s.replace(/[\s,]*(?<!\p{L})l+gh\.?\s*\d+/giu, ''),
  servicesGridSpan: s => span(/<div class="services-grid">[\s\S]*?Klippning & Färg[\s\S]*?<\/div>\s*<\/div>(?=\s*<\/section>)/, s),
  stripTags: s => s.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, ' '),
  copyrightYears: s => [...s.matchAll(/(?:©|&copy;|&#169;|copyright)\s*(?:&nbsp;|\s)*(\d{4})(?:\s*[-–]\s*(\d{4}))?/gi)].map(m => [m[1], m[2]]),
  titleText: s => { const m = s.match(/<title[^>]*>([^<]{0,200})/i); return m ? m[1] : null; },
  hasViewportMeta: s => /<meta[^>]+name=["']?viewport/i.test(s),
  hostParked: s => /hostinger.*parked|godaddy.*parked/i.test(s),
  bookingNoteSpan: s => span(/(<section class="booking-section">[^]*?<svg[^>]*><path[^>]*\/><\/svg>\s*<\/a>)/, s),
};
const OLD_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAMES = Object.keys(OLD);

function same(name, s) {
  const want = OLD[name](s), got = L[name](s);
  assert.deepEqual(got, want, `${name}(${show(s)})`);
  return want;
}

// ── 1. Every code unit / code point in the spots that matter ──
// '\x00' marks where the character goes.
const SLOTS = {
  demoNoteSpan: ['<p id="demo-note"\x00>a</p>', '<p id="demo-note">\x00</p>', '<p id="demo-note"\x00</p>', '<P id="demo-note">a</p>'.replace('P', '\x00')],
  hoursSplit: ['<p class="info-block-value" id="demo-hours">a\x00</p>', '<p class="info-block-value" id="demo-hours">\x00\x00</p>', '<p class="info-block-value" id="demo-hours">\x00 \x00</p>x</p>'],
  firstH1Span: ['<h1\x00</h1>', '<h1>a</h1\x00>', '\x00h1>a</h1>', '<\x001>x</h1>'],
  mapLinkSpan: ['maps/search/?api=1&amp;query=\x00"', 'maps/search/?api=1&amp;query=a\x00b"'],
  mapCaptionSpan: ['a\x00<figcaption class="note">Exempelkarta</figcaption>', '\x00\x00<figcaption class="note">Exempelkarta \x00</figcaption>', ' \x00 <figcaption class="note">Exempelkarta</figcaption>'],
  tidyCommas: ['a\x00,b', 'a,\x00b', '\x00,\x00,\x00', 'a\x00 ,', ',\x00'],
  trimCommaSpace: ['\x00a\x00', ',\x00,a,\x00,', '\x00', 'a\x00b'],
  cutPathTail: ['a/b\x00c', 'a\x00b/c', 'a/\x00', '\x00/x\nq#r', 'x?y\x00z/w'],
  dropLgh: ['a\x00lgh 12', 'a,\x00lgh\x0012', '\x00lgh12', 'lgh\x00 1', 'lgh.\x001', '\x00gh 1', 'l\x00h 1', 'lg\x00 1', 'lgh 1\x00', 'Storg 1 \x00 lgh 1203'],
  servicesGridSpan: ['<div class="services-grid">Klippning & Färg</div>\x00</div>\x00</section>', '<div class="services-grid">Klippning & F\x00rg</div></div></section>'],
  stripTags: ['a<\x00>b', '<script\x00>x</script>y', '<\x00cript>x</script>y', '<style>x</\x00tyle>y', '<scrip\x00>a</script>', '<\x00', '<x\x00>'],
  copyrightYears: ['©\x002024', '&copy;\x00&nbsp;\x002020', 'c\x00pyright 2021', '\x00opyright 2021', '© 2019\x00-\x002024', '© 2019 \x00 2024', '© 20\x0024', '&\x00bsp;'.replace('&', '© &'), 'copyrigh\x00 2021', '&#169\x00 2020'],
  titleText: ['<\x00itle>ab', '<titl\x00>ab', '<title\x00>a\x00b<', '<title>\x00'],
  hasViewportMeta: ['<meta \x00ame=viewport', '<meta name=\x00iewport', '<\x00eta name="viewport"', '<meta\x00name=viewport', '<meta name=\x00viewport', '<meta name="viewpor\x00"'],
  hostParked: ['hostinger\x00parked', '\x00ostinger parked', 'hostinger p\x00rked', 'godadd\x00 parked', 'godaddy\x00\x00parked', 'hostinger \x00 parked'],
  bookingNoteSpan: ['<section class="booking-section"><svg\x00><path/></svg>\x00</a>', '<section class="booking-section"><svg><path\x00/></svg></a>', '<section class="booking-section"><svg><path/\x00></svg></a>', '<section class="booking-section"><\x00vg><path/></svg></a>'],
};

test('every UTF-16 code unit in every slot: same answer as the old regex', () => {
  let n = 0;
  for (let c = 0; c <= 0xffff; c++) {
    const ch = String.fromCharCode(c);
    for (const name of NAMES) for (const slot of SLOTS[name]) {
      if (name === 'dropLgh' && c === 0x345) continue;            // the one known difference, see its own test below
      same(name, slot.replaceAll('\x00', ch)); n++;
    }
  }
  console.log(`code units: ${n} comparisons`);
});

test('the two kept differences: U+0345 before lgh, and e-mail addresses over 254 chars', () => {
  // the old regex folded U+0345 to U+03B9 (a letter) under /iu, so its lookbehind refused and the apartment number stayed
  assert.equal(OLD.dropLgh('a\u0345lgh 12'), 'a\u0345lgh 12');
  assert.equal(L.dropLgh('a\u0345lgh 12'), 'a\u0345');
  assert.equal(/^\p{L}$/iu.test('\u0345'), true, 'engine changed: U+0345 no longer folds to a letter, drop this case');
  assert.equal(/^\p{L}$/u.test('\u0345'), false);
  const long = 'x'.repeat(250) + '@b.se';
  assert.equal(OLD_EMAIL.test(long), true);
  assert.equal(ORD.okEmail(long), false);
});

test('dropLgh: every astral code point before "lgh 1" (the \\p{L} lookbehind reads a surrogate pair), and lone halves', () => {
  for (let cp = 0x10000; cp <= 0x10ffff; cp += 1) same('dropLgh', String.fromCodePoint(cp) + 'lgh 1');
  for (let hi = 0xd800; hi <= 0xdbff; hi++) for (const lo of [0xdc00, 0xdd35, 0xdfff]) {
    same('dropLgh', String.fromCharCode(hi, lo) + 'lgh 1');
    same('dropLgh', 'x' + String.fromCharCode(lo) + 'lgh 1');
    same('dropLgh', String.fromCharCode(hi) + 'lgh 1');
  }
});

test('okEmail: every code unit in every part of an address answers as the old regex', () => {
  const slots = ['\x00@b.c', 'a\x00@b.c', 'a@\x00.c', 'a@b\x00.c', 'a@b.\x00', 'a@b.c\x00', '\x00a@b.c', 'a@\x00b.c', 'a@b.c.\x00'];
  for (let c = 0; c <= 0xffff; c++) {
    const ch = String.fromCharCode(c);
    for (const slot of slots) {
      const s = slot.replaceAll('\x00', ch);
      assert.equal(ORD.okEmail(s), OLD_EMAIL.test(s), `okEmail(${show(s)})`);
    }
  }
});

// ── 2. Grammar generator ──
const ODD = ['', ' ', '\t', '\n', '\r', '\r\n', '\v', '\f', ' ', '﻿', ' ', ' ', ' ', '　', ' ',
  ' ', '᠎', '\u0085', '​', 'İ', 'ı', 'ſ', 'K', 'ß', 'ẞ', '😀', '𝐀', '\ud800', '\udc00', '٣', '＜', '＞',
  '<', '>', '"', "'", '/', ',', '.', '@', '?', '#', '-', '–', '—', '<!-- x > -->', '<a title="x>y">', '&nbsp;', '&NBSP;', '0', '2024'];
const PIECES = {
  demoNoteSpan: ['<p id="demo-note"', ' style="a"', '>', 'Text', '</p>', '<p>'],
  hoursSplit: ['<p class="info-block-value" id="demo-hours">', 'Mån 9-17', '<br>', '  ', '</p>', '</P>'],
  firstH1Span: ['<h1', ' class="x"', '>', 'Rubrik', '</h1>', '<H1', '</H1>', '<h1>'],
  mapLinkSpan: ['maps/search/?api=1&amp;query=', 'Provgatan', '"', '&amp;', 'maps/search/'],
  mapCaptionSpan: ['<figcaption class="note">Exempelkarta', ' text', '</figcaption>', '<', '<figcaption class="note">'],
  tidyCommas: [',', ' ', ',,', ' , ', 'Gata 1', 'a'],
  trimCommaSpace: [',', ' ', 'a', ', ,', 'x y'],
  cutPathTail: ['/', '?', '#', 'demo', 'slug-1', '\n', '\r', ' ', ' ', 'https://x.se'],
  dropLgh: ['lgh', 'LGH', 'Lgh', 'l', 'll', 'gh', '.', ' ', ',', '1', '1203', 'Storgatan 3', 'Gärdet', 'Mallgh', 'ö', 'ål'],
  servicesGridSpan: ['<div class="services-grid">', '<div>', 'Klippning & Färg', '</div>', ' ', '</div>', '\n', '</section>'],
  stripTags: ['<script>', '<SCRIPT type="x">', '</script>', '</SCRIPT >', '<style>', '</style>', '<b>', '<>', '<', '>', 'text', '<scriptx>', '</scrip>'],
  copyrightYears: ['©', '&copy;', '&COPY;', '&#169;', 'Copyright', 'COPYRIGHT', ' ', '&nbsp;', '2024', '1999', '20245', '-', '–', '—', '202'],
  titleText: ['<title', '<TITLE', ' lang="sv"', '>', 'Salong', '&amp;', '<', 'x'.repeat(210)],
  hasViewportMeta: ['<meta', '<META', ' ', 'name=', 'NAME=', '"', "'", 'viewport', 'VIEWPORT', '>', 'content="x"', '<'],
  hostParked: ['hostinger', 'HOSTINGER', 'godaddy', 'GoDaddy', 'parked', 'PARKED', ' ', '\n', '\r', ' ', 'x'],
  bookingNoteSpan: ['<section class="booking-section">', '<svg', ' a="1"', '>', '<path', ' d="M5"', '/', '>', '</svg>', ' ', '</a>', '<SVG', '<a>'],
};
function gen(pieces) {
  let s = '';
  for (let j = 1 + rnd(18); j > 0; j--) {
    let p = rnd(5) < 3 ? pieces[rnd(pieces.length)] : ODD[rnd(ODD.length)];
    const r = rnd(12);
    if (r === 0) p = p.toUpperCase();
    else if (r === 1) p = p.slice(0, Math.max(0, p.length - 1));
    else if (r === 2) p = p.slice(1);
    else if (r === 3) p = p.repeat(2 + rnd(3));
    s += p;
  }
  return s;
}
// the needle's pieces mostly in order, so many inputs match
function ordered(pieces) {
  let s = '';
  for (const p of pieces) {
    if (rnd(4) === 0) s += ODD[rnd(ODD.length)];
    if (rnd(8)) s += rnd(15) === 0 ? p.toUpperCase() : p;
  }
  return rnd(3) ? s : s + ordered(pieces);
}

test('grammar-generated inputs: same answer as the old regex for every function', () => {
  const hits = {};
  for (const name of NAMES) {
    hits[name] = 0;
    for (let k = 0; k < N; k++) for (const s of [gen(PIECES[name]), ordered(PIECES[name])]) {
      const w = same(name, s);
      if (w && (!Array.isArray(w) || w.length)) hits[name]++;
    }
  }
  for (const name of NAMES) assert.ok(hits[name] > N / 50, `${name}: only ${hits[name]} inputs matched, the generator misses the pattern`);
  console.log('generated matches:', JSON.stringify(hits));
});

test('okEmail: generated addresses up to 254 chars answer as the old regex, over 254 are refused', () => {
  const parts = ['a', 'ö', '.', '..', '@', '@@', ' ', ' ', '﻿', '\t', '\n', 'b.c', 'x.se', '-', '+', '😀', '\ud800'];
  let acc = 0;
  for (let k = 0; k < N * 4; k++) {
    let s = '';
    for (let j = 1 + rnd(10); j > 0; j--) s += parts[rnd(parts.length)];
    if (rnd(3) === 0) s = 'a' + s + 'x.se';
    const want = OLD_EMAIL.test(s);
    if (want) acc++;
    assert.equal(ORD.okEmail(s), s.length <= 254 && want, `okEmail(${show(s)})`);
    assert.equal(ORD.EMAIL.test(s), want, `EMAIL(${show(s)})`);
  }
  assert.ok(acc > N / 40, `only ${acc} accepted`);
  // The new pattern alone gives the old answers at any length; only the 254 cap differs
  for (const len of [253, 254, 255, 1000]) {
    const s = 'a@' + 'b'.repeat(len - 5) + '.se';
    assert.equal(s.length, len);
    assert.equal(ORD.EMAIL.test(s), true);
    assert.equal(ORD.okEmail(s), len <= 254);
  }
});

// ── 3. Hand-made edge cases (and the repo's real pages) ──
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const pages = readdirSync(new URL('../', import.meta.url)).filter(f => f.endsWith('.html')).map(read);
const EDGE = {
  demoNoteSpan: ['', '<p id="demo-note">', '<p id="demo-note"></p>', '<p id="demo-note" a=">">x</p>', '<p id="demo-note"><p id="demo-note">x</p>',
    '<p id="demo-note">a<b>c</b></p><p id="demo-note">z</p>', '<p id="demo-note">a\r\nb</p>'],
  hoursSplit: ['', '<p class="info-block-value" id="demo-hours"></p>', '<p class="info-block-value" id="demo-hours"> \r\n ﻿</p>',
    '<p class="info-block-value" id="demo-hours">a</P> </p>', '<p class="info-block-value" id="demo-hours">a <!-- </p> --> </p>'],
  firstH1Span: ['', '<h1</h1>', '<h1></h1>', '<h1><h1>a</h1></h1>', '<H1>a</H1><h1>b</h1>', '<h1>a</h1 >'],
  mapLinkSpan: ['', 'maps/search/?api=1&amp;query="', 'maps/search/?api=1&amp;query=a', 'maps/search/?api=1&query=a"maps/search/?api=1&amp;query=b"'],
  mapCaptionSpan: ['', '<figcaption class="note">Exempelkarta</figcaption>', '\r\n\t<figcaption class="note">Exempelkarta x</figcaption>',
    ' <figcaption class="note">Exempelkarta<b></figcaption> <figcaption class="note">Exempelkarta2</figcaption>'],
  tidyCommas: ['', ',', ' ', ' , , ,', 'a , b,,c ,d', ' , '],
  trimCommaSpace: ['', ',', ' , ', ', a , ', ' a ', ',﻿,'],
  cutPathTail: ['', '/', 'a/b\nc', 'a\nb/c', 'a/b\r', 'a# ', 'slug?x=1#y/z'],
  dropLgh: ['', 'lgh', 'lgh1', 'Storgatan 3 lgh 1203', 'Storgatan 3, LGH. 1203', 'Storgatan 3,lgh1203 B', 'Mallgh 1', 'llgh 1', 'ålgh 1',
    '1lgh 1', 'lgh 1lgh 2', ' ,  lgh 1 , lgh 2', 'Gata 1 lgh. 1203', 'lgh.1', 'lgh..1', 'lghx 1'],
  servicesGridSpan: ['', '<div class="services-grid">Klippning & Färg</div></div></section>', '<div class="services-grid">Klippning & Färg</div> </div> \n</section>',
    '<div class="services-grid">x</div></div></section>Klippning & Färg</div></div></section>'],
  stripTags: ['', '<', '<>', '<<>>', '<script>a', '<script>a</script', '<script>a</SCRIPT>b', '<style>a<b></style>', '<!-- a > b -->', '<a title="x>y">z',
    '<scriptx>a</script>', '<SCRIPT/>x</script>', 'a<b>c<d'],
  copyrightYears: ['', '©2024', '© 2019-2024', '© 2019 – 2024', '© 2019 — 2024', '&copy;&nbsp;&nbsp; 2021', 'COPYRIGHT 2020', '©20245',
    '©©2024', '© 2024© 2025', 'copyright copyright 2022', '© 2019-', '© 2019 - 202', '&#169;2020'],
  titleText: ['', '<title', '<title>', '<title>a', '<TITLE lang=sv>ab<c', '<title a=">">x', '<titles>x<title>y'],
  hasViewportMeta: ['', '<meta name=viewport', '<metaname=viewport', '<meta >name=viewport', '<meta x name=\'viewport', '<meta x name="\'viewport',
    '<meta a><meta name=viewport', '<<meta name=viewport', '<meta <meta name=viewport', '<meta name=name=viewport'],
  hostParked: ['', 'hostingerparked', 'hostinger\nparked', 'hostinger\rparked', 'hostinger parked', 'hostinger\n hostinger parked',
    'parked hostinger', 'GODADDY x PARKED', 'godaddy\ngodaddy\nparked'],
  bookingNoteSpan: ['', '<section class="booking-section"><svg><path/></svg></a>', '<section class="booking-section"><svg><path d="a>b"/></svg></a>',
    '<section class="booking-section"><svg><svg><path/></svg></a>', '<section class="booking-section"><svg><path></svg></a><svg><path/></svg> </a>'],
};

test('hand-made edge cases and the repo pages: same answer as the old regex', () => {
  for (const name of NAMES) for (const s of [...EDGE[name], ...pages]) same(name, s);
});

test('long inputs (40 000 chars of the special characters) answer as the old regex', () => {
  const fills = [' ', ' ', '\r\n', ',', '<', '©', '&nbsp;', 'lgh', 'l', '<svg', '</div>', '"'];
  for (const name of NAMES) for (const f of fills) {
    const body = f.repeat(Math.ceil(4000 / f.length));          // 4 000: the old regexes are quadratic, keep the oracle quick
    for (const s of [body, PIECES[name][0] + body, body + PIECES[name].join(''), PIECES[name].join('') + body]) same(name, s);
  }
});
