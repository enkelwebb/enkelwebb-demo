// EW-INTEGRITET-SUPPRESS (2026-12-23): /integritet says what the lasting do-not-contact list (src/suppress.js) keeps,
// so the privacy page and the product cannot silently drift apart. Static text checks, no network.
// Run: node --test tests/integritet-suppress.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { suppressKeys, REASONS } from '../src/suppress.js';

const page = readFileSync(new URL('../integritet.html', import.meta.url), 'utf8');
const sayNo = (page.match(/<h3>Säga nej<\/h3>\s*<p>([\s\S]*?)<\/p>/) || [])[1] || '';
// The page word for every kind of key the list can hold.
const WORD = { org: 'organisationsnummer', domain: 'företagets domän' };

test('"Säga nej" names every field the lasting list keeps, and that it is kept for good, also after an erasure', () => {
  assert.ok(sayNo, 'the "Säga nej" paragraph is there');
  for (const w of Object.values(WORD)) assert.ok(sayNo.includes(w), 'names ' + w);
  assert.ok(sayNo.includes('och datum på en spärrlista'), 'names the date');
  assert.ok(sayNo.includes('Spärrlistan sparar vi för gott, också om ni ber oss radera era övriga uppgifter'), 'kept for good, also after an erasure');
  assert.ok(!sayNo.includes('webbadress'), 'no website: a website is never a key (it can be a shared host)');
});

test('every kind of key src/suppress.js writes has its word on the page', () => {
  const kinds = new Set(suppressKeys({ org_nr: '556677-8899', email: 'info@firma.se', domain: 'https://www.annan.se/x' }).map(k => k.kind));
  assert.deepEqual([...kinds].sort(), ['domain', 'org'], 'the list keeps org.nr and company domain only');
  for (const k of kinds) assert.ok(WORD[k] && sayNo.includes(WORD[k]), 'page names kind ' + k);
  // Nothing personal becomes a key: a free mailbox and a personnummer-shaped number give nothing.
  assert.deepEqual(suppressKeys({ org_nr: '19850101-1234', email: 'anna@gmail.com' }), []);
  assert.deepEqual(REASONS, ['optout', 'erasure'], 'reasons are nej tack and erasure, both covered by the paragraph');
});

