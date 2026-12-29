// EW-LOWS-REV0030 (2026-12-25), item 1 from the cold review of 78c8f9b: the Worker's 500 cap on bokningslank measured an
// http:// link as typed, but ew-deliver.mjs (linkLength) tries such a link as the https address it becomes, one character
// longer. A hand-made post with a 500-character http link passed the Worker and was then dropped at delivery as 501.
// Now the Worker measures the https candidate too, the same rule as ew-deliver.mjs linkLength. The order forms send the
// linkFix value (already https), so form OK still implies Worker OK (tests/rev-0030.test.mjs).
// Run: node --test tests/lows-rev0030.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as ORD from '../src/orders.js';

const consent = { villkor_godkanda: 'ja', bestallning_bekraftad: 'ja', gdpr_godkand: 'ja' };
const order = extra => new URLSearchParams({ foretagsnamn: 'Salong Test AB', epost: 'info@test.se', ...consent, ...extra }).toString();
const at = (start, n) => start + 'x'.repeat(n - start.length);
const HTTP = 'http://www.timma.se/provsalong-lang?', HTTPS = 'https://www.timma.se/provsalong-lang?';

// ew-deliver.mjs linkLength, copied as it is in the vault (EW-LOWS-REV2323): the reference the Worker must agree with.
function deliverLinkLength(raw) {
  const s = String(raw || '').trim();
  let h = ''; try { const u = new URL(s); if (u.protocol === 'http:') u.protocol = 'https:'; h = u.href; } catch {}
  return Math.max(s.length, h.length);
}

test('sizes are what the test says', () => {
  assert.equal(at(HTTP, 500).length, 500);
  assert.equal(deliverLinkLength(at(HTTP, 500)), 501);
  assert.equal(deliverLinkLength(at(HTTP, 499)), 500);
});

test('a 500-character http link (501 as https) is refused by the Worker, any case of the field name', () => {
  for (const key of ['bokningslank', 'Bokningslank', 'BOKNINGSLANK']) {
    const r = ORD.parseOrder(order({ [key]: at(HTTP, 500) }));
    assert.equal(r.status, 400, key + ': ' + JSON.stringify(r));
    assert.equal(r.error, ORD.BOOKING_TOO_LONG);
  }
  assert.equal(ORD.parseOrder(order({ bokningslank: 'HTTP://' + at(HTTP, 500).slice(7) })).error, ORD.BOOKING_TOO_LONG, 'HTTP:// in capitals');
});

test('controls: 499 http (500 as https) and 500 https are taken', () => {
  assert.ok(ORD.parseOrder(order({ bokningslank: at(HTTP, 499) })).order);
  assert.ok(ORD.parseOrder(order({ bokningslank: at(HTTPS, 500) })).order);
  assert.ok(ORD.parseOrder(order({ bokningslank: '  ' + at(HTTP, 499) + '  ' })).order, 'spaces around do not count');
});

test('Worker OK exactly when ew-deliver linkLength is at most 500, over many edge inputs', () => {
  const inputs = [];
  for (const n of [495, 498, 499, 500, 501, 502]) {
    inputs.push(at(HTTP, n), at(HTTPS, n), at('http://www.timma.se:80/', n), at('http://www.timma.se:443/', n),
      at('http://www.timma.se/./a/../', n), at('bokadirekt.se/places/', n), at('ftp://example.se/', n));
    inputs.push('http://www.timma.se/salong-' + 'å'.repeat(Math.floor((n - 27) / 6)) + 'x'.repeat((n - 27) % 6));
  }
  for (const s of inputs) {
    const r = ORD.parseOrder(order({ bokningslank: s }));
    const want = deliverLinkLength(s) <= ORD.BOOKING_MAX;
    assert.equal(!!r.order, want, `${s.slice(0, 30)}... (${s.length} typed, ${deliverLinkLength(s)} as linked): ${r.error || 'ok'}`);
  }
});
