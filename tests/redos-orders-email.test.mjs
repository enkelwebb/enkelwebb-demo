// EW-ORDERS-EMAIL-REDOS (2026-12-25): the order endpoint (receiveOrder -> parseOrder) checked the e-mail field with
// /^[^\s@]+@[^\s@]+\.[^\s@]+$/. The first [^\s@]+ after '@' may swallow dots, so with no match the engine tries the tail
// after every dot: quadratic. Any visitor's POST reaches it with up to MAX_VALUE (20 000) chars: 167 ms Worker CPU per
// request (869 ms at 40 000; A-REDOS-TRIAGE). Now: over 254 chars (RFC 5321, the longest address there is) is refused
// before any regex, and the pattern is a linear one with exactly the same answers as the old one (the first part after
// '@' can no longer pass a dot, so only the first dot after the domain's first character is tried).
// The OLD regex is the oracle on an edge list and on generated inputs up to 254 chars.
// Run: node --test tests/redos-orders-email.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as ORD from '../src/orders.js';
import { seededRnd } from './seeded-rnd.mjs';

const OLD = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const base = { foretagsnamn: 'Salong Test AB', villkor_godkanda: 'ja', bestallning_bekraftad: 'ja', gdpr_godkand: 'ja', telefon: '070-000 00 00' };
const body = o => new URLSearchParams(o).toString();
const N = 20000;   // MAX_VALUE: the longest value parseOrder keeps

// Hostile e-mail fields at the cap: dots with something the tail can never pass, so every dot is a new try for the old regex.
const hostile = n => [
  'a@' + '.\0'.repeat(n).slice(0, n - 3) + '@',
  'a@' + 'a.'.repeat(n).slice(0, n - 3) + '@',
  'a@' + '.'.repeat(n - 3) + '@',
  'x@' + 'b.'.repeat(n).slice(0, n - 4) + ' x',
];

test('a 20 000-char hostile e-mail field is refused fast (under 20 ms per order)', () => {
  for (const epost of hostile(N)) {
    assert.ok(epost.length <= N + 1);
    const text = body({ ...base, epost });
    const t0 = performance.now();
    const r = ORD.parseOrder(text);
    const ms = performance.now() - t0;
    assert.equal(r.status, 400, 'refused');
    assert.ok(ms < 20, `parseOrder took ${ms.toFixed(1)} ms on a ${epost.length}-char hostile e-mail`);
  }
});

test('the e-mail pattern itself is linear: 40 000 hostile chars in under 20 ms', () => {
  for (const s of hostile(40000)) {
    const t0 = performance.now();
    ORD.EMAIL.test(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 20, `EMAIL.test took ${ms.toFixed(1)} ms on ${s.length} chars`);
  }
});

const EDGE = [
  'info@test.se', 'a@b.c', 'a@b', 'a@b.', 'a@.b', 'a@.b.c', 'a@b..c', 'a@b.c.', 'a@..', 'a@...', 'a@..x', 'a@.', '@b.c', 'a@@b.c',
  'a@b@c.d', 'a b@c.d', 'a@b c.d', 'a@b.c d', ' a@b.c', 'a@b.c ', 'a@b.c\n', '\ta@b.c', 'a@b .c', 'a@b.c ', 'a@b.c﻿',
  'förnamn.efternamn@företag.se', 'åsa@ä.ö', 'kalle+order@gmail.com', 'kalle.anka@mail.sub.domain.co.uk', 'x@y.z.w.v',
  'a.b.c@d.e', '.a@b.c', 'a.@b.c', '"quoted"@b.c', 'a@[127.0.0.1]', 'a@127.0.0.1', 'a@b-c.d-e', 'a@b_c.d', 'a@b.c-',
  'a@-b.c', 'user%host@b.c', 'a@b.c/d', 'a@b.c?x=1', 'a@xn--fiq228c.com', 'a@b.\0', 'a@\0.\0', '\0@\0.\0', 'a@b\0.c',
  'a@' + 'b.'.repeat(126), 'a@' + 'b'.repeat(250) + '.c', 'a@b.' + 'c'.repeat(250), 'a'.repeat(248) + '@b.se', '',
  '.', '@', '@.', 'a@', 'a@b.c.d.e.f.g.h', 'a@b.c..', 'a@b...c', 'a@.b.', 'ab@.', 'ab@x.', 'ab@.x', 'ab@..x', 'ab@x..',
];

test('same answer as the old regex on the edge list (up to 254 chars)', () => {
  for (const s of EDGE) {
    if (s.length > 254) continue;
    assert.equal(ORD.okEmail(s), OLD.test(s), JSON.stringify(s));
  }
});

// Math.imul: a plain * loses low bits past 2^53, so the sequence looped after a few hundred to 10 466 steps; high bits (>>> 16), the low ones repeat fast (S-TEST-RNG-LOWBITS).
const rnd = seededRnd(20261225);   // tests/seeded-rnd.mjs: same draws as before for n up to 32768, 30 bits above
const ALPHA = ['a', 'b', 'å', '.', '.', '.', '@', '@', ' ', '\t', '\n', ' ', '　', '﻿', '-', '+', '_', '\0', '"', 'Ö'];

test('same answer as the old regex on 30 000 generated inputs up to 254 chars', () => {
  let accepted = 0;
  for (let i = 0; i < 30000; i++) {
    let s = '';
    const len = i < 29000 ? 1 + rnd(14) : 200 + rnd(55);
    for (let j = 0; j < len; j++) s += ALPHA[rnd(ALPHA.length)];
    // Half of them get an address shape around the noise, so plenty of them are accepted too.
    if (rnd(2)) s = s.replace(/[@\s]/g, '').slice(0, 120) + '@' + s.replace(/[@\s]/g, 'x').slice(0, 120);
    if (s.length > 254) s = s.slice(0, 254);
    const want = OLD.test(s);
    if (want) accepted++;
    assert.equal(ORD.okEmail(s), want, JSON.stringify(s));
  }
  assert.ok(accepted > 3000, `too few accepted inputs to compare (${accepted})`);
});

test('over 254 chars is refused, 254 is not', () => {
  const ok254 = 'a'.repeat(254 - '@test.se'.length) + '@test.se';
  assert.equal(ok254.length, 254);
  assert.equal(ORD.okEmail(ok254), true);
  assert.equal(ORD.okEmail('a' + ok254), false);
  assert.ok(ORD.parseOrder(body({ ...base, epost: ok254 })).order);
  assert.equal(ORD.parseOrder(body({ ...base, epost: 'a' + ok254 })).status, 400);
});

test('orders keep working: real addresses go through parseOrder, bad ones are refused', () => {
  for (const epost of ['info@test.se', 'kalle+order@gmail.com', 'förnamn@företag.se', 'a.b@mail.sub.domain.co.uk', '  info@test.se  ']) {
    const r = ORD.parseOrder(body({ ...base, epost }));
    assert.ok(r.order, epost);
    assert.equal(r.order.email, epost.trim());
  }
  for (const epost of ['inte-en-adress', 'a@b', 'a b@c.se', 'a@b@c.se']) assert.equal(ORD.parseOrder(body({ ...base, epost })).status, 400, epost);
  assert.ok(ORD.parseOrder(body({ ...base, epost: '' })).order, 'phone only is still enough');
});
