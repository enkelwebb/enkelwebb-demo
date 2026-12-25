// EW-REDOS-RELEASE (2026-12-25): redos-scan on origin/main...atlas/sender-oliver (29210da) found 8 regexes that backtrack
// quadratically (one cubic) on long text: src/demo.js 316, 411, 475, 524, 525, src/names.js 50 (two), src/worker.js 1631.
// They are now one-pass functions in src/linear.js. This file runs each OLD regex as the oracle against the new function on
// many generated inputs (pieces of the patterns, every \s character, line ends, the scanner's own attack strings) and
// asserts the same answer, then times the new function on the scanner's 40 000-char attacks. Run: node --test tests/redos-release.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../src/linear.js';
import { mapStreet } from '../src/names.js';

// Seeded generator, so a failure can be replayed
let seed = 20261225;
// Math.imul: a plain * loses low bits past 2^53, so the sequence looped after a few hundred to 10 466 steps; high bits (>>> 16), the low ones repeat fast (S-TEST-RNG-LOWBITS).
const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 16) % n; };   // high bits: an LCG's low bits repeat with a short period
const SPACES = ['\t', '\n', '\v', '\f', '\r', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', '　', '﻿'];
function gen(pieces, count, maxParts = 14) {
  const out = [''];
  const alphabet = [...pieces, ...SPACES, 'a', 'x', '<', '>', '"', '/', ',', '#', '?', 'p', '0', '\u0085', '​'];
  for (let k = 0; k < count; k++) {
    let s = '';
    const parts = 1 + rnd(maxParts);
    for (let j = 0; j < parts; j++) {
      const p = rnd(3) ? pieces[rnd(pieces.length)] : alphabet[rnd(alphabet.length)];   // mostly the pattern's own pieces
      s += rnd(5) === 0 ? p.repeat(1 + rnd(4)) : p;
    }
    out.push(s);
  }
  return out;
}
const span = (re, s) => { const m = re.exec(s); return m ? [m.index, m.index + m[0].length] : null; };
const N = 6000;

// The scanner's attacks (redos-scan.mjs on 29210da) and the html the code really gets
const ATTACKS = {
  note: '<p id="demo-note"'.repeat(2351) + '<><p id="demo-note"></p>',
  hours: '/p><p class="info-block-value" id="demo-hours">'.repeat(833) + '/p>' + '\t'.repeat(833),
  h1: '<h1'.repeat(13333),
  link: 'maps/search/?api=1&amp;query='.repeat(1379),
  caption: ' '.repeat(39987) + '</figcaption>',
  comma: '\t'.repeat(39998) + '\0,',
  trim: '\0' + '\t'.repeat(39997) + '\t\0',
  tail: '#'.repeat(39998) + '\n#',
};
const templates = ['mall1.html', 'mall2.html', 'mall3.html', 'mall3-vvs.html', 'mall3-maleri.html']
  .map(f => readFileSync(new URL('../' + f, import.meta.url), 'utf8'));
const extra = [...Object.values(ATTACKS).map(a => a.slice(0, 3000)), ...templates];

const CASES = [
  ['demoNoteSpan', /<p id="demo-note"[^>]*>[^<]*<\/p>/, L.demoNoteSpan, ['<p id="demo-note"', '<p id="demo-note" class="x">', '</p>', '<', '>', 'text']],
  ['firstH1Span', /<h1[\s\S]*?<\/h1>/, L.firstH1Span, ['<h1', '</h1>', '<h1>', '</h1', 'h1>']],
  ['mapLinkSpan', /maps\/search\/\?api=1&amp;query=[^"]*"/, L.mapLinkSpan, ['maps/search/?api=1&amp;query=', '"', 'q%20', 'maps/search/']],
  ['mapCaptionSpan', /\s*<figcaption class="note">Exempelkarta[^<]*<\/figcaption>/, L.mapCaptionSpan,
    ['<figcaption class="note">Exempelkarta', '</figcaption>', '<figcaption class="note">', 'Exempelkarta', ' text ']],
];

for (const [name, re, fn, pieces] of CASES) {
  test(`${name} gives the same span as the old regex`, () => {
    let n = 0, hits = 0;
    for (const s of [...gen(pieces, N), ...extra]) { const want = span(re, s); assert.deepEqual(fn(s), want, JSON.stringify(s.slice(0, 200))); n++; if (want) hits++; }
    assert.ok(n > N && hits > N / 50, `only ${hits} of ${n} inputs matched: the oracle needs more matching cases`);
    console.log(`${name}: ${n} inputs, ${hits} matched`);
  });
}

test('hoursSplit gives the same two groups as the old regex', () => {
  const re = /(<p class="info-block-value" id="demo-hours">[\s\S]*?)(\s*<\/p>)/;
  const open = '<p class="info-block-value" id="demo-hours">';
  let hits = 0;
  for (const s of [...gen([open, '</p>', '</p', 'Mån-Fre 9-17', '<br>'], N), ...extra]) {
    const m = re.exec(s);
    if (m) hits++;
    assert.deepEqual(L.hoursSplit(s), m ? [m.index, m.index + m[1].length, m.index + m[0].length] : null, JSON.stringify(s.slice(0, 200)));
  }
  assert.ok(hits > N / 50, `only ${hits} matched`);
  console.log(`hoursSplit: ${hits} matched`);
});

const strings = gen([',', ' , ', ',,', 'Storgatan 5', 'lgh 1102', '/', '?', '#', 'https://x.se/demo/'], N);
test('tidyCommas and trimCommaSpace equal the old replaces', () => {
  for (const s of [...strings, ...extra]) {
    assert.equal(L.tidyCommas(s), s.replace(/\s*,[\s,]*/g, ', '), JSON.stringify(s));
    assert.equal(L.trimCommaSpace(s), s.replace(/^[\s,]+|[\s,]+$/g, ''), JSON.stringify(s));
  }
});

test('mapStreet equals the old chain on streets and generated text', () => {
  const old = s => s.replace(/\s+/g, ' ').replace(/\s*,[\s,]*/g, ', ').replace(/^[\s,]+|[\s,]+$/g, '');
  // mapStreet's last step only; the drops before it are unchanged, so check the whole function on inputs they leave alone too
  for (const s of [...strings, 'Storgatan 5, 2 tr', ' , Box 4008 ,, Uppsala , ', 'Skolgatan 2 A vån 1', 'Kungsg. 3 lgh 1102, ', '']) {
    const want = (() => {
      let t = s;
      for (const re of [/(?<!\p{L})box\s+\d+(?![\p{L}\d])/giu, /(?<!\p{L})l+gh\.?\s*\d+(?![\p{L}\d])/giu, /(?<!\p{L})vån(?:ing)?\.?\s*\d+(?![\p{L}\d])/giu]) t = t.replace(re, ' ');
      const house = t.match(/(?<![\p{L}\d])\d+/u);
      if (house) t = t.replace(/(?<![\p{L}\d])\d+\s*(?:vån(?:ing)?|tr(?:p|appor?)?)(?!\p{L})\.?/giu, (m, at) => (at > house.index ? ' ' : m));
      return old(t);
    })();
    assert.equal(mapStreet(s), want, JSON.stringify(s));
  }
});

test('cutPathTail equals the old /[/?#].*$/ replace', () => {
  for (const s of [...strings, ...extra, 'abc\n/x', '/x\r\ny', 'a/b c', 'a/b ', 'a#b\u0085c', 'slug?x=1#y']) {
    assert.equal(L.cutPathTail(s), s.replace(/[/?#].*$/, ''), JSON.stringify(s.slice(0, 200)));
  }
});

test('every new function stays fast on the scanner attacks at 40 000 chars', () => {
  const runs = [
    ['note', () => L.demoNoteSpan(ATTACKS.note)], ['hours', () => L.hoursSplit(ATTACKS.hours)], ['h1', () => L.firstH1Span(ATTACKS.h1)],
    ['link', () => L.mapLinkSpan(ATTACKS.link)], ['caption', () => L.mapCaptionSpan(ATTACKS.caption)],
    ['comma', () => L.tidyCommas(ATTACKS.comma)], ['trim', () => L.trimCommaSpace(ATTACKS.trim)], ['tail', () => L.cutPathTail(ATTACKS.tail)],
    ['mapStreet', () => mapStreet(ATTACKS.comma)], ['mapStreet trim', () => mapStreet(ATTACKS.trim)],
  ];
  for (const [what, run] of runs) {
    run();
    const t = performance.now();
    run();
    const ms = performance.now() - t;
    assert.ok(ms < 30, `${what}: ${ms.toFixed(1)} ms`);
  }
  // and the old answers on the same attacks (slow, but run once to prove the same result)
  assert.deepEqual(L.mapCaptionSpan(ATTACKS.caption), span(/\s*<figcaption class="note">Exempelkarta[^<]*<\/figcaption>/, ATTACKS.caption));
  assert.equal(L.tidyCommas(ATTACKS.comma), ATTACKS.comma.replace(/\s*,[\s,]*/g, ', '));
  assert.equal(L.cutPathTail(ATTACKS.tail), ATTACKS.tail.replace(/[/?#].*$/, ''));
});
