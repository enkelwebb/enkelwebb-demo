// EW-RELEASE-PICWALK (2026-12-25): in both order forms a typed name like 'Åsa Öberg' showed as 'Asa Oberg'. Text inputs
// default to line-height:normal, which for the self-hosted Epilogue is shorter than a capital with a mark, so the input
// clipped the ring on Å and the dots on Ö/Ä (zoomed 3x in Chrome and WebKit at 320 and 1280 px with
// %LOCALAPPDATA%\Atlas\tmp\ew-picwalk-1157\capmark.mjs; before: cap-before/all.png, after: cap-14/all.png).
// line-height:1.4 shows the whole mark and keeps the box at 44-45 px on phones (it was 44). Own file, picked up by
// ew-site-tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const RULE = '.field input,.svc-row input,.team-member-header input{line-height:1.4;}';

for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
  test(`${f}: text inputs leave room for the marks on Å, Ä and Ö`, () => {
    const h = read(f);
    assert.ok(h.includes(RULE), 'line-height rule for every text input class');
    // No later rule may put the inputs back on a short line-height.
    const after = h.slice(h.indexOf(RULE) + RULE.length, h.indexOf('</style>'));
    assert.doesNotMatch(after, /input[^{}]*\{[^}]*line-height:\s*(normal|1(\.[0-3]\d*)?)\s*[;}]/, 'no later short line-height on inputs');
    // The inputs still use Epilogue, the font this was measured with.
    assert.match(h, /\.field input,\.field textarea,\.field select\{[^}]*font-family:'Epilogue'/);
  });
}
