// EW-COLDREV-LOWS (2026-12-25, cold review LOW 3): the fuzz tests' shared generator (tests/seeded-rnd.mjs) reaches the top
// values for any n up to 2^30, and gives the same draws as before for n up to 32768, so the fuzz tests keep their inputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seededRnd } from './seeded-rnd.mjs';

test('small n: the same draws as the old one-liner (fuzz inputs unchanged)', () => {
  let seed = 20261225;
  const old = n => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 16) % n; };
  const rnd = seededRnd(20261225);
  for (let i = 0; i < 20000; i++) { const n = [2, 10, 37, 1000, 32768][i % 5]; assert.equal(rnd(n), old(n), 'draw ' + i); }
});

test('big n: values above 32767 and in the top 1 % are reached, the whole range is covered', () => {
  for (const n of [32769, 100000, 1000000, 0x40000000]) {
    const rnd = seededRnd(7);
    let max = 0, top = 0;
    const buckets = new Array(10).fill(0);
    for (let i = 0; i < 20000; i++) { const v = rnd(n); assert.ok(v >= 0 && v < n && Number.isInteger(v)); max = Math.max(max, v); if (v >= n * 0.99) top++; buckets[Math.floor(v / n * 10)]++; }
    assert.ok(max >= 32768, `n=${n}: max ${max} never above 15 bits`);
    assert.ok(top > 0, `n=${n}: top 1 % never drawn`);
    for (const b of buckets) assert.ok(b > 1500, `n=${n}: uneven tenths ${buckets.join(',')}`);
  }
});

test('n outside 1..2^30 is refused, not silently cut', () => {
  const rnd = seededRnd(1);
  for (const n of [0, -1, 1.5, 0x40000001, NaN]) assert.throws(() => rnd(n), RangeError, String(n));
});
