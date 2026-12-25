// EW-REDOS-OLD (2026-12-25): the four slow spots redos-scan lists as "old" (already on main before the release branch):
// src/names.js displayStreet (/[\s,]*(?<!\p{L})l+gh\.?\s*\d+/giu), src/leads.js analyzeHtml and its line-241 tag strip,
// src/demo.js 264 (services grid). analyzeHtml reads fetched lead websites (untrusted, up to 250 000 chars), so its other
// slow regexes went too: the copyright years (3 s on '©' + 40 000 spaces), the title, the viewport meta and PARKED's two
// '.*' parts. Same method as tests/redos-release.test.mjs: every OLD regex is the oracle for its new one-pass function on
// many generated inputs (pieces of the pattern, every \s character, case, å ä ö, surrogates, real pages of this repo),
// and the old whole functions (copied here) are the oracle for the new ones. Run: node --test tests/redos-old.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as L from '../src/linear.js';
import { displayStreet } from '../src/names.js';
import { analyzeHtml } from '../src/leads.js';
import { BOOKING_HOSTS } from '../src/booking-hosts.js';
import { seededRnd } from './seeded-rnd.mjs';

// Math.imul: a plain * loses low bits past 2^53, so the sequence looped after a few hundred to 10 466 steps; high bits (>>> 16), the low ones repeat fast (S-TEST-RNG-LOWBITS).
const rnd = seededRnd(20261226);   // tests/seeded-rnd.mjs: same draws as before for n up to 32768, 30 bits above
const SPACES = ['\t', '\n', '\v', '\f', '\r', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', '　', '﻿'];
// Characters that case folding could trip on (Kelvin sign, long s, dotted/dotless i), Swedish letters, an astral letter
// (a surrogate pair, a letter for \p{L}), lone surrogates, non-\s look-alikes
const ODD = ['K', 'ſ', 'İ', 'ı', 'å', 'ä', 'ö', 'Å', 'Ä', 'Ö', '𝐀', '\ud835', '\udc00', '\u0085', '​', '­', '\0'];
function gen(pieces, count, maxParts = 14) {
  const out = [''];
  const alphabet = [...pieces, ...SPACES, ...ODD, 'a', 'x', 'Z', '<', '>', '"', "'", '/', ',', '.', '-', '–', '#', '0', '7', '2019'];
  for (let k = 0; k < count; k++) {
    let s = '';
    const parts = 1 + rnd(maxParts);
    for (let j = 0; j < parts; j++) {
      let p = rnd(3) ? pieces[rnd(pieces.length)] : alphabet[rnd(alphabet.length)];
      if (rnd(4) === 0) p = rnd(2) ? p.toUpperCase() : [...p].map(c => (rnd(2) ? c.toUpperCase() : c)).join('');
      s += rnd(5) === 0 ? p.repeat(1 + rnd(4)) : p;
    }
    out.push(s);
  }
  return out;
}
const span = (re, s) => { const m = re.exec(s); return m ? [m.index, m.index + m[0].length] : null; };
const N = 6000;

// The repo's own pages: real html with <script>, <style>, <title>, <meta name="viewport">, © lines
const pages = readdirSync(new URL('../', import.meta.url)).filter(f => f.endsWith('.html'))
  .map(f => readFileSync(new URL('../' + f, import.meta.url), 'utf8'));
// Long hostile text: the scanner's attacks (redos-scan.mjs on 08106cd) and the worst ones found by hand
const BIG = 40000;
const rep = (s, n = BIG) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
const ATTACKS = {
  street: ' '.repeat(BIG - 1) + '\0',
  streetComma: rep(' ,'),
  streetTab: '\t'.repeat(BIG),
  lt: rep('<R'),
  ltOnly: rep('<'),
  script: rep('<script'),
  style: rep('<style'),
  copy: '©' + ' '.repeat(BIG),
  copyword: 'copyright' + '\n'.repeat(BIG),
  title: rep('<title'),
  meta: rep('<meta'),
  metaName: rep('<meta name='),
  hostinger: rep('hostinger'),
  godaddy: rep('godaddy'),
  grid: rep('<div class="services-grid">Klippning & Färga'),
  gridDivs: '<div class="services-grid">Klippning & Färg' + rep('</div> '),
};
const extra = [...Object.values(ATTACKS).map(a => a.slice(0, 3000)), ...pages];

test('dropLgh equals the old displayStreet replace', () => {
  const re = /[\s,]*(?<!\p{L})l+gh\.?\s*\d+/giu;
  let hits = 0;
  const streets = ['Storgatan 5 lgh 1102', 'Kungsg. 3, LGH 1102', 'Vägen 2,,  lgh. 12 B', 'Box 4008', 'Sållgh 12', 'Allgh 3', 'llgh5', ''];
  for (const s of [...gen([' lgh ', 'lgh', 'LGH', 'l', 'L', 'gh', 'g', 'h', '.', ',', ' , ', '12', 'Storgatan 5'], N), ...streets, ...extra]) {
    const want = s.replace(re, '');
    if (want !== s) hits++;
    assert.equal(L.dropLgh(s), want, JSON.stringify(s.slice(0, 200)));
  }
  assert.ok(hits > N / 50, `only ${hits} inputs changed: the oracle needs more matching cases`);
  console.log(`dropLgh: ${hits} changed`);
});

test('servicesGridSpan gives the same span as the old regex', () => {
  const re = /<div class="services-grid">[\s\S]*?Klippning & Färg[\s\S]*?<\/div>\s*<\/div>(?=\s*<\/section>)/;
  let hits = 0;
  const pieces = ['<div class="services-grid">', 'Klippning & Färg', '</div>', '</section>', ' ', '\n  ', '<div>', 'Klippning'];
  // the pattern's parts in order, each sometimes left out, doubled or broken, with filler and spaces between
  const parts = ['<div class="services-grid">', 'Klippning & Färg', '</div>', '</div>', '</section>'];
  const fill = ['', ' ', '\n    ', '\t', '<p>x</p>', '</div>', '</div> ', 'Klippning & Färg', '<div class="services-grid">', ' ', ' ', 'a'];
  const shaped = [];
  for (let k = 0; k < N; k++) {
    let s = '';
    for (const p of parts) {
      s += fill[rnd(fill.length)];
      const r = rnd(10);
      s += r === 0 ? '' : r === 1 ? p + p : r === 2 ? p.slice(0, -1) : r === 3 ? p.toUpperCase() : p;
    }
    shaped.push(s + fill[rnd(fill.length)]);
  }
  for (const s of [...gen(pieces, N), ...shaped, ...extra]) {
    const want = span(re, s);
    if (want) hits++;
    assert.deepEqual(L.servicesGridSpan(s), want, JSON.stringify(s.slice(0, 200)));
  }
  assert.ok(hits > N / 50, `only ${hits} matched`);
  console.log(`servicesGridSpan: ${hits} matched`);
});

test('stripTags equals the old tag strip replace', () => {
  const re = /<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi;
  let hits = 0;
  const pieces = ['<script', '</script>', '<style', '</style>', '<', '>', '<>', '<p>', '</p', 'text', '<SCRIPT>', '</STYLE>', '<scrip'];
  for (const s of [...gen(pieces, N), ...extra]) {
    const want = s.replace(re, ' ');
    if (want !== s) hits++;
    assert.equal(L.stripTags(s), want, JSON.stringify(s.slice(0, 200)));
  }
  assert.ok(hits > N / 50, `only ${hits} changed`);
});

test('copyrightYears gives the same groups as the old matchAll', () => {
  const re = /(?:©|&copy;|&#169;|copyright)\s*(?:&nbsp;|\s)*(\d{4})(?:\s*[-–]\s*(\d{4}))?/gi;
  let hits = 0;
  const pieces = ['©', '&copy;', '&#169;', 'copyright', 'Copyright', '&nbsp;', '&NBSP;', ' ', '2019', '2026', '-', '–', ' - ', '20', '12345', '&nbsp'];
  for (const s of [...gen(pieces, N), ...extra]) {
    const want = [...s.matchAll(re)].map(m => [m[1], m[2]]);
    if (want.length) hits++;
    assert.deepEqual(L.copyrightYears(s), want, JSON.stringify(s.slice(0, 200)));
  }
  assert.ok(hits > N / 50, `only ${hits} matched`);
  console.log(`copyrightYears: ${hits} matched`);
});

test('titleText gives the same group as the old title match', () => {
  const re = /<title[^>]*>([^<]{0,200})/i;
  let hits = 0;
  const pieces = ['<title', '<title>', '<TITLE lang="sv">', '</title>', '>', '<', 'Salong', 'x'.repeat(150)];
  for (const s of [...gen(pieces, N), ...extra]) {
    const m = s.match(re);
    if (m) hits++;
    assert.equal(L.titleText(s), m ? m[1] : null, JSON.stringify(s.slice(0, 200)));
  }
  assert.ok(hits > N / 50, `only ${hits} matched`);
});

test('hasViewportMeta equals the old viewport test', () => {
  const re = /<meta[^>]+name=["']?viewport/i;
  let hits = 0;
  const pieces = ['<meta', '<meta ', ' name=', 'name=', '"', "'", 'viewport', 'VIEWPORT', '>', '<meta name="viewport"', 'nam', 'e='];
  for (const s of [...gen(pieces, N), ...extra]) {
    const want = re.test(s);
    if (want) hits++;
    assert.equal(L.hasViewportMeta(s), want, JSON.stringify(s.slice(0, 200)));
  }
  assert.ok(hits > N / 50, `only ${hits} matched`);
});

test('hostParked equals the two .* parts of the old PARKED', () => {
  const re = /hostinger.*parked|godaddy.*parked/i;
  let hits = 0;
  const pieces = ['hostinger', 'godaddy', 'parked', 'PARKED', 'GoDaddy', ' ', '\n', '\r', ' ', 'park', 'x'];
  for (const s of [...gen(pieces, N), ...extra]) {
    const want = re.test(s);
    if (want) hits++;
    assert.equal(L.hostParked(s), want, JSON.stringify(s.slice(0, 200)));
  }
  assert.ok(hits > N / 50, `only ${hits} matched`);
});

// The whole old functions, as they were on 08106cd, for the end-to-end comparison
const OLD_PARKED = /(domänen (är|ar) (till salu|parkerad)|domain (is )?for sale|this domain (is|may be) (for sale|parked)|parked (free|domain)|domainnameshop|webbhotell hos loopia|denna domän|sidan är under uppbyggnad|under construction|coming soon|kommer snart|hostinger.*parked|godaddy.*parked|sedoparking|default web site page|apache2 (ubuntu|debian) default page|welcome to nginx|it works!)/i;
const OLD_PARKED_TITLE = /(parkerad hos|domain reserved|hosted by one\.com|^internet\.se$)/i;
const OLD_PARKED_TEXT = /(det finns inget p[åa] den h[äa]r dom[äa]nen [äa]n|dom[äa]nen [a-z0-9.-]+\.[a-z]{2,} [äa]r parkerad)/i;
const OLD_BUILDERS = [[/wixstatic\.com|wix\.com/i, 'Wix'], [/squarespace/i, 'Squarespace'], [/wp-content|wordpress/i, 'WordPress'],
  [/one\.com/i, 'One.com'], [/jimdo/i, 'Jimdo'], [/webnode/i, 'Webnode'], [/hemsida24/i, 'Hemsida24'], [/strikingly/i, 'Strikingly'],
  [/shopify/i, 'Shopify'], [/sites\.google\.com/i, 'Google Sites']];
function oldAnalyzeHtml(html, now = new Date()) {
  const info = {};
  const t = html.match(/<title[^>]*>([^<]{0,200})/i);
  info.title = t ? t[1].replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim() : '';
  info.viewport = /<meta[^>]+name=["']?viewport/i.test(html);
  const years = [...html.matchAll(/(?:©|&copy;|&#169;|copyright)\s*(?:&nbsp;|\s)*(\d{4})(?:\s*[-–]\s*(\d{4}))?/gi)]
    .flatMap(m => [m[1], m[2]]).filter(Boolean).map(Number).filter(y => y > 1995 && y <= now.getFullYear() + 1);
  info.year = years.length ? Math.max(...years) : null;
  if (/new Date\(\)\.getFullYear\(\)|getFullYear\(\)/.test(html) && info.year && info.year < now.getFullYear()) info.year = null;
  const bd = html.match(/https?:\/\/(?:www\.)?bokadirekt\.se\/[^"'\s<>)]+/i);
  info.bokadirekt = bd ? bd[0].slice(0, 300) : null;
  const other = Object.entries(BOOKING_HOSTS).find(([h]) => h !== 'bokadirekt.se' && new RegExp('https?://(?:[a-z0-9-]+\\.)?' + h.replace('.', '\\.'), 'i').test(html));
  info.booking = other ? other[1] : null;
  const b = OLD_BUILDERS.find(([re]) => re.test(html));
  info.builder = b ? b[1] : null;
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, ' ').replace(/\s+/g, ' ').trim();
  info.parked = (OLD_PARKED.test(html.slice(0, 60000)) && html.length < 60000) || OLD_PARKED_TITLE.test(info.title) || OLD_PARKED_TEXT.test(text.slice(0, 20000));
  info.textLength = text.length;
  return info;
}
function oldDisplayStreet(raw) {
  const LETTERS = /\p{L}+/gu;
  const lower = s => s.toLocaleLowerCase('sv');
  const title = s => s[0].toLocaleUpperCase('sv') + lower(s.slice(1));
  const allCaps = s => !/\p{Ll}/u.test(s) && /\p{Lu}{4}/u.test(s);
  const STREET_WORDS = new Set(['GATA', 'VÄG', 'GRÄND', 'STIG', 'TORG', 'PLATS', 'ALLÉ', 'BACKE', 'GÅRD', 'VÅN', 'VÄGEN', 'GATAN', 'TORGET']);
  const s = String(raw ?? '').replace(/[\s,]*(?<!\p{L})l+gh\.?\s*\d+/giu, '').replace(/\s+/g, ' ').trim();
  if (s.includes('@')) return '';
  if (!allCaps(s) && !/^BOX \d/.test(s)) return s;
  return s.replace(LETTERS, (w, at) => {
    if (w.length === 1) return w === 'T' && s.slice(at - 2, at) === 'S:' ? 't' : w;
    if (w.length === 2 && /\d ?$/.test(s.slice(0, at))) return w;
    if (at > 0 && STREET_WORDS.has(w)) return lower(w);
    return title(w);
  });
}

test('analyzeHtml gives the same info as the old one on real pages and generated html', () => {
  const now = new Date('2026-12-25T12:00:00Z');
  const pieces = ['<title>', '</title>', '<meta name="viewport" content="x">', '<script>x</script>', '<style>a{}</style>', '© 2019',
    '&copy; 2015 - 2024', 'Copyright&nbsp;2026', '<p>', 'Välkommen', 'https://www.bokadirekt.se/places/x', 'wix.com', 'hostinger',
    'parked', 'Domänen x.se är parkerad', 'coming soon', 'getFullYear()', '\n'];
  let n = 0;
  for (const s of [...gen(pieces, 2000, 30), ...extra]) {
    assert.deepEqual(analyzeHtml(s, now), oldAnalyzeHtml(s, now), JSON.stringify(s.slice(0, 200)));
    n++;
  }
  console.log(`analyzeHtml: ${n} pages`);
});

test('displayStreet gives the same street as the old one', () => {
  const pieces = ['STORGATAN', 'Storgatan', ' 5', ' LGH 1102', ', lgh. 12', 'BOX 4008', 'S:T ', 'OLOF PALMES GATA', ' 25 AJ', ',', ' ', 'ÅÄÖ', 'kund@x.se'];
  for (const s of [...gen(pieces, N), null, undefined, 12, ...extra.map(e => e.slice(0, 2000))]) {
    assert.equal(displayStreet(s), oldDisplayStreet(s), JSON.stringify(String(s).slice(0, 200)));
  }
});

test('every new function and the four spots stay fast on long hostile text', () => {
  const runs = [
    ['displayStreet spaces', () => displayStreet(ATTACKS.street)], ['displayStreet " ,"', () => displayStreet(ATTACKS.streetComma)],
    ['displayStreet tabs', () => displayStreet(ATTACKS.streetTab)],
    ...['lt', 'ltOnly', 'script', 'style', 'copy', 'copyword', 'title', 'meta', 'metaName', 'hostinger', 'godaddy']
      .map(k => [`analyzeHtml ${k}`, () => analyzeHtml(ATTACKS[k])]),
    // a fetched page may be up to 250 000 chars (readLimited in src/leads.js)
    ['analyzeHtml lt 250k', () => analyzeHtml(rep('<R', 250000)), 100], ['analyzeHtml copy 250k', () => analyzeHtml('©' + ' '.repeat(250000)), 100],
    ['servicesGridSpan grid', () => L.servicesGridSpan(ATTACKS.grid)], ['servicesGridSpan divs', () => L.servicesGridSpan(ATTACKS.gridDivs)],
  ];
  for (const [what, run, limit = 30] of runs) {   // the old code: 0.4-3.3 s at 40 000 chars, minutes at 250 000
    run();
    const t = performance.now();
    run();
    const ms = performance.now() - t;
    assert.ok(ms < limit, `${what}: ${ms.toFixed(1)} ms`);
  }
});
