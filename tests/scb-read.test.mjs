// What the nightly refill says when SCB answers something that isn't JSON (2026-12-22: the first night on
// electricians stopped with only "svar som inte gick att läsa"). The error must say status, type, size and kind,
// and never repeat the answer's text (a register page can hold personal identity numbers).
// Run: node --test tests/scb-read.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readScbJson, ScbError } from '../src/scb.js';

const res = (body, type = 'application/json') => new Response(body, { status: 200, headers: type ? { 'content-type': type } : {} });
const err = async (r) => { try { await readScbJson(r); } catch (e) { return e; } assert.fail('should throw'); };

test('valid JSON is returned as before', async () => {
  assert.deepEqual(await readScbJson(res('{"a":[1,2]}')), { a: [1, 2] });
});

test('a cut-off JSON page says so, without the text', async () => {
  const body = '{"juridiskaEnheter":[{"organisationsnummer":"19850101-1234","namn":"Test';
  const e = await err(res(body, 'application/json; charset=utf-8'));
  assert.ok(e instanceof ScbError);
  assert.equal(e.status, 502);
  assert.match(e.message, /status 200, application\/json, \d+ tecken, avbruten JSON/);
  assert.ok(!e.message.includes('19850101'), 'no register text in the error');
  assert.ok(!e.message.includes('Test'), 'no register text in the error');
});

test('an HTML page (maintenance, gateway) is named as HTML', async () => {
  const e = await err(res('  <!DOCTYPE html><title>Underhåll</title>', 'text/html'));
  assert.match(e.message, /text\/html, \d+ tecken, HTML\)/);
  assert.ok(!e.message.includes('Underhåll'));
});

test('an empty answer and a missing content type', async () => {
  const e = await err(res('', null));
  assert.match(e.message, /0 tecken, tomt\)/);
});

// Passing kinds (2026-12-22, atlas/scb-retry): the nightly refill tries the same page again in 15 minutes.
test('empty, cut-off and broken-off answers are marked passing (retry), and a broken read names its kind', async () => {
  assert.equal((await err(res('', 'application/json'))).retry, true, 'empty 200');
  assert.equal((await err(res('{"jes":[{"orgNr":"5591', 'application/json'))).retry, true, 'cut-off JSON');
  assert.equal((await err(res('<html>Bad gateway</html>', 'text/html'))).retry, true, 'HTML instead of JSON');
  const broken = new Response(new ReadableStream({ start(c) { c.error(new TypeError('socket hang up 19850101-1234')); } }), { status: 200 });
  const e = await err(broken);
  assert.ok(e instanceof ScbError);
  assert.equal(e.retry, true, 'body read that throws');
  assert.match(e.message, /bröts innan det kom fram \(status 200, TypeError\)/);
  assert.ok(!e.message.includes('19850101'), 'only the error kind, never its text');
  const timeout = new Response(new ReadableStream({ start(c) { c.error(new DOMException('timed out', 'TimeoutError')); } }), { status: 200 });
  assert.match((await err(timeout)).message, /TimeoutError/, 'a 30 s timeout is told apart from a reset');
});

test('a key or request error is not passing', () => {
  assert.equal(new ScbError(502, 'SCB godkände inte nyckeln.').retry, false);
  assert.equal(new ScbError(400, 'Ogiltig sidmarkör.').retry, false);
});
