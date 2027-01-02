// EW-UPLOAD-HELP-DATE (Oliver, card ew-outbound-block answer 3A, 2027-01-02): upload help (500 kr) is a video call that
// can't happen during his exams, so both order forms say "bokas efter 16 januari" next to the add-on and in the order
// summary. The note removes itself from 17 January 00:00 Stockholm time. Run: node --test tests/upload-help-date.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const FORMS = ['enkel-webb-formular.html', 'enkel-webb-formular-public.html'];
const UNTIL = '2027-01-17T00:00:00+01:00';
const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

// Runs the form's own hideExpiredPubWhen on fake notes, at the given time; returns the notes still there
function notesLeft(html, nowIso) {
  const m = html.match(/function hideExpiredPubWhen\(now\) \{[\s\S]*?\n\}/);
  assert.ok(m, 'the form has hideExpiredPubWhen');
  const live = new Set();
  const notes = [...html.matchAll(/<span class="pub-when" data-until="([^"]+)">/g)].map((x, i) => {
    const el = { i, getAttribute: a => (a === 'data-until' ? x[1] : null), remove() { live.delete(el); } };
    live.add(el); return el;
  });
  const ctx = { Date, isNaN, document: { querySelectorAll: () => [...live] } };
  vm.createContext(ctx);
  vm.runInContext(m[0] + `\nhideExpiredPubWhen(new Date(${JSON.stringify(nowIso)}));`, ctx);
  return { total: notes.length, left: live.size };
}

for (const f of FORMS) {
  test(`${f}: the add-on and the summary row both say bokas efter 16 januari`, () => {
    const html = read(f);
    const radio = html.match(/<input type="radio" name="publicering" value="ja"[\s\S]*?<\/label>/);
    assert.ok(radio && radio[0].includes(`data-until="${UNTIL}">, bokas efter 16 januari</span>`), 'note next to Ja tack');
    const row = html.match(/<div class="order-row" id="pub-row"[\s\S]*?<\/div>/);
    assert.ok(row && row[0].includes(`data-until="${UNTIL}">, bokas efter 16 januari</span>`), 'note in the summary row');
    assert.ok(html.indexOf('hideExpiredPubWhen();') > html.indexOf('id="pub-row"'), 'the clean-up runs after the notes exist');
  });
  test(`${f}: the note shows until 16 January and is gone from 17 January`, () => {
    const html = read(f);
    assert.deepEqual(notesLeft(html, '2027-01-03T12:00:00+01:00'), { total: 2, left: 2 });
    assert.deepEqual(notesLeft(html, '2027-01-16T23:59:00+01:00'), { total: 2, left: 2 });
    assert.deepEqual(notesLeft(html, '2027-01-17T00:00:00+01:00'), { total: 2, left: 0 });
    assert.deepEqual(notesLeft(html, '2027-02-01T10:00:00+01:00'), { total: 2, left: 0 });
  });
}
