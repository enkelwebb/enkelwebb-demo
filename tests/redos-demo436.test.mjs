// EW-DEMO436-LINEAR (2026-12-25): the salon booking note in src/demo.js examplesPage (line 436) found its place with
// /(<section class="booking-section">[^]*?<svg[^>]*><path[^>]*\/><\/svg>\s*<\/a>)/. With no match the engine retries from
// every '<section class="booking-section">', each time to the end: quadratic (redos-scan: 34 ms at 40 000 chars, 0.87 s at
// 200 000), so the release gate failed on it. Only our own template html reaches it, but the gate is a hard line.
// Now bookingNoteSpan in src/linear.js, one pass. Same method as tests/redos-old.test.mjs: the OLD regex is the oracle for
// the new function on many generated inputs (the pattern's parts in order, broken, doubled, upper case, attributes, nested
// tags, every \s character) and the repo's real pages; the demo pages are byte-equal for every salon lead shape.
// Run: node --test tests/redos-demo436.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as L from '../src/linear.js';
import { renderDemo, renderDemoFor, markExamples, templatePath } from '../src/demo.js';
import { seededRnd } from './seeded-rnd.mjs';

const OLD = /(<section class="booking-section">[^]*?<svg[^>]*><path[^>]*\/><\/svg>\s*<\/a>)/;
// Math.imul: a plain * loses low bits past 2^53, so the sequence looped after a few hundred to 10 466 steps; high bits (>>> 16), the low ones repeat fast (S-TEST-RNG-LOWBITS).
const rnd = seededRnd(20261225);   // tests/seeded-rnd.mjs: same draws as before for n up to 32768, 30 bits above
const SPACES = ['\t', '\n', '\v', '\f', '\r', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', '　', '﻿'];
const span = (re, s) => { const m = re.exec(s); return m ? [m.index, m.index + m[0].length] : null; };
const N = 8000;
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const pages = readdirSync(new URL('../', import.meta.url)).filter(f => f.endsWith('.html')).map(read);

const OPEN = '<section class="booking-section">';
const PARTS = [OPEN, '<svg', ' width="16"', '>', '<path', ' d="M5 12h14M12 5l7 7-7 7"', '/', '>', '</svg>', ' ', '</a>'];
const FILL = ['', ' ', '\n      ', '\t', '<p>x</p>', '<svg>', '<svg/>', '<path/>', '</svg>', '</a>', '>', '/', '/>', '<', OPEN,
  '<a href="#">', '<span><b>i</b></span>', '<SVG>', ' ', ' ', 'a', '\u0085', '​'];

function shaped() {
  let s = '';
  for (const p of PARTS) {
    s += rnd(6) ? '' : FILL[rnd(FILL.length)];
    const r = rnd(40);
    s += r === 0 ? '' : r === 1 ? p + p : r === 2 ? p.slice(0, -1) : r === 3 ? p.toUpperCase() : r === 4 ? p + FILL[rnd(FILL.length)] : p;
    if (p === ' ' && rnd(2)) s += SPACES[rnd(SPACES.length)].repeat(1 + rnd(3));
  }
  return s + FILL[rnd(FILL.length)];
}
function loose() {
  const alphabet = [...PARTS, ...FILL, ...SPACES];
  let s = '';
  for (let j = 1 + rnd(16); j > 0; j--) s += alphabet[rnd(alphabet.length)];
  return s;
}

test('bookingNoteSpan gives the same span as the old regex', () => {
  const edge = [
    '', OPEN, OPEN + '<svg><path/></svg></a>', OPEN + '<svg><path/></svg> \n\t</a>', OPEN.toUpperCase() + '<svg><path/></svg></a>',
    OPEN + '<SVG><path/></svg></a>', OPEN + '<svg a="1"><path d="x" /></svg></a>', OPEN + '<svg><path></svg></a>',
    OPEN + '<svg><path/></svg><svg><path/></svg></a>', OPEN + '<svg>\n<path/></svg></a>', OPEN + '<svg><path/>\n</svg></a>',
    OPEN + '<svg><path/></svg></a', OPEN + '<svg><pat/></svg></a>', OPEN + '<svg><path></path></svg></a>',
    OPEN + '<svg/><path/></svg></a>', OPEN + '<svg><path d="a>b"/></svg></a>', OPEN + '<svg><path/></svg>x</a>',
    '<section class="booking-section" id="b"><svg><path/></svg></a>', OPEN + OPEN + '<svg><path/></svg></a>',
    OPEN + '<div><a><svg><path/></svg></a></div>' + OPEN + '<svg><path/></svg></a>', '<svg><path/></svg></a>' + OPEN,
    OPEN + '<svg<svg><path/></svg></a>', OPEN + '<svg><path<path/></svg></a>', OPEN + '<svg><path/' + '/></svg></a>',
    OPEN + '<svg><path/></svg>  ﻿</a>', OPEN + '<svg><path/></svg>\u0085</a>', OPEN + '<svg><path/></svg>​</a>',
  ];
  const inputs = [...edge, ...pages];
  for (let k = 0; k < N; k++) inputs.push(shaped(), loose(), loose() + shaped() + loose());
  let hits = 0;
  for (const s of inputs) {
    const want = span(OLD, s);
    if (want) hits++;
    assert.deepEqual(L.bookingNoteSpan(s), want, JSON.stringify(s.slice(0, 300)));
  }
  assert.ok(hits > N / 20, `only ${hits} matched: the oracle needs more matching cases`);
  console.log(`bookingNoteSpan: ${hits} of ${inputs.length} matched`);
});

// Every salon shape that reaches the booking note (no booking page), on both salon templates, gives the page the old
// regex gave: the old code is rebuilt here from the new page by taking the note out and putting it back the old way.
test('salon demos: the booking note sits where the old regex put it, on mall1 and mall2', () => {
  const NOTE = /\n {6}<p class="section-body" style="margin:24px auto 0;font-size:14px">Knapparna (?:ringer er|visar era kontaktuppgifter)\. Har ni en bokningssida, till exempel Bokadirekt, leder de dit i stället\.<\/p>/;
  const names = ['Provsalongen', 'Provs Barbershop', 'Hudstudion Prov', 'Nagelstudio Prov', 'Frisör <b>&amp; "Co"</b>'];
  const kinds = [undefined, 'salon', 'barber', 'beauty'];
  let n = 0;
  for (const tplFile of ['mall1.html', 'mall2.html']) {
    const tpl = read(tplFile);
    if (!tpl.includes(OPEN)) continue;
    for (const name of names) for (const kind of kinds) for (const phone of [null, '+46705550103']) for (const source of [undefined, 'osm']) {
      const row = { name, kind, city: 'Gävle', street: 'Provgatan 3', postcode: '80320', slug: 'prov', source,
        ...(phone ? { phone, phone_display: '070-555 01 03' } : {}) };
      let h;
      try { h = renderDemoFor(tpl, row); } catch (e) { if (tplFile === 'mall2.html') continue; throw e; }
      const m = h.match(NOTE);
      assert.ok(m, `${tplFile} ${name} ${kind}: booking note missing`);
      const without = h.slice(0, m.index) + h.slice(m.index + m[0].length);
      const rebuilt = without.replace(OLD, (x, a) => a + m[0]);
      assert.equal(rebuilt, h, `${tplFile} ${name} ${kind}: the note is not where the old regex puts it`);
      n++;
    }
  }
  assert.ok(n >= 40, `only ${n} demos checked`);
  console.log(`booking note: ${n} demos byte-equal to the old placement`);
});

test('bookingNoteSpan stays fast on long hostile text', () => {
  const rep = (s, len) => s.repeat(Math.ceil(len / s.length)).slice(0, len);
  const BIG = 200000;
  const attacks = {
    scanner: rep(OPEN + '<svg', BIG) + '\0',                    // redos-scan's attack (34 ms at 40 000 chars before)
    svgOnly: OPEN + rep('<svg', BIG),
    svgGt: OPEN + rep('<svg>', BIG),
    pathNoSlash: OPEN + rep('<svg><path>', BIG),
    noSvgEnd: OPEN + rep('<svg><path/>', BIG),
    noA: OPEN + rep('<svg><path/></svg> ', BIG),
    spaces: OPEN + '<svg><path/></svg>' + ' '.repeat(BIG),
    openOnly: rep(OPEN, BIG),
  };
  for (const [what, s] of Object.entries(attacks)) {
    L.bookingNoteSpan(s);
    const t = performance.now();
    const got = L.bookingNoteSpan(s);
    const ms = performance.now() - t;
    assert.equal(got, null, what);
    assert.ok(ms < 30, `${what}: ${ms.toFixed(1)} ms at ${s.length} chars`);
  }
});

// The whole examples step on a salon page whose booking button lost its arrow, with the scanner's attack in a comment
// before it: it must throw "Template changed" at once, not after a quadratic search (about 0.9 s before)
test('markExamples throws at once on a hostile page without the booking arrow', () => {
  const rep = (s, len) => s.repeat(Math.ceil(len / s.length)).slice(0, len);
  const BIG = 200000;
  const row = { name: 'Provsalongen', city: 'Gävle', street: 'Provgatan 3', postcode: '80320', slug: 'prov' };
  const base = renderDemo(read(templatePath('salon').slice(1) + '.html'), row);
  const at = base.indexOf(OPEN), end = base.indexOf('</section>', at);
  const section = base.slice(at, end), broken = section.replace('<path d="M5 12h14M12 5l7 7-7 7"/>', '');
  assert.ok(at > 0 && broken !== section && base.includes('<!-- BOOKING CTA -->'), 'template moved: fix this test');
  const page = (base.slice(0, at) + broken + base.slice(end))
    .replace('<!-- BOOKING CTA -->', () => '<!-- ' + rep(OPEN + '<svg', BIG) + ' -->');
  assert.ok(page.length > BIG && !OLD.test(page.slice(page.indexOf(' -->'))), 'attack in the page, no booking arrow after it');
  const t = performance.now();
  assert.throws(() => markExamples(page, row), /nothing matched for "booking note"/);
  const ms = performance.now() - t;
  assert.ok(ms < 150, `markExamples: ${ms.toFixed(1)} ms at ${page.length} chars`);
  console.log(`markExamples on the hostile page: ${ms.toFixed(1)} ms at ${page.length} chars`);
});
