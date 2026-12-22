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
