// EW-SEND-LOWS (2026-12-24): two LOW findings from the cold review of the release send path (EW-SEND-REVIEW-2).
// Each test failed on atlas/sender-oliver 28f8eb2 and passes with the fix.
// Run: node --test tests/send-lows.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeWorld } from './testgap-world.mjs';

const DAY = '2027-01-07';   // a Thursday after the launch pause: a normal send day
const planRow = w => w.db.prepare('SELECT v FROM meta WHERE k = ?').get('outreach_plan_' + DAY);
const leads = w => [1, 2, 3].map(i => w.addLead('559112000' + i, `Salong Låg ${i} AB`, `info@salong-lag${i}.se`, 'salon', 99 - i));

// L1: the day was planned before the hold check, so a Pausa, a Nödstopp, an unreadable settings row or a failed settings
// read at the day's first tick saved the plan with limit 0, and after Starta igen nothing went out that day. Now a held
// tick plans nothing; the first tick that isn't held plans the day. Held still sends nothing (fail-closed).
const holds = [
  ['Pausa', async w => w.admin('outreach/pause', {}), async w => w.admin('outreach/resume', {})],
  ['Nödstopp', async w => w.admin('outreach/stop', {}), async w => w.admin('outreach/resume', {})],
  ['an unreadable settings row', async w => { w.db.prepare("INSERT OR REPLACE INTO outreach_settings (id, json, updated) VALUES (1, '{trasig', datetime('now'))").run(); },
    async w => w.admin('outreach/resume', {})],
  ['a failed settings read (D1 error)', async w => w.failOn(/FROM outreach_settings/), async w => w.failOn(null)],
];
for (const [name, hold, release] of holds) {
  test(`L1 ${name} at the day's first tick: nothing planned or sent while held, the day is planned once it is lifted`, async () => {
    const w = await makeWorld();
    leads(w);
    const r = await hold(w);
    if (r) assert.equal(r.status, 200, 'control: the admin button answered');
    await w.day(DAY, w.env, '05:00', '08:00');               // 06:00-09:00 Stockholm, held the whole time
    assert.equal(w.net.mails.length, 0, 'held: nothing sent');
    assert.equal(w.q(DAY).length, 0, 'held: nothing planned');
    assert.equal(planRow(w), undefined, 'held: no day plan saved (it was saved with limit 0)');
    const rel = await release(w);
    if (rel) assert.equal(rel.status, 200, 'control: Starta igen answered');
    await w.day(DAY, w.env, '08:05', '14:00');
    assert.ok(planRow(w) && Number(planRow(w).v) > 0, 'the day is planned on the first tick after the hold: ' + JSON.stringify(planRow(w)));
    assert.equal(w.net.mails.length, 3, 'all three companies mailed after Starta igen the same day');
  });
}

test('L1 a hold that lands after the day is planned still holds every mail (fail-closed) and keeps the plan', async () => {
  const w = await makeWorld();
  leads(w);
  await w.tick(DAY + 'T05:00:00Z');                           // 06:00: planned, first slot later
  assert.equal(w.q(DAY).filter(r => r.status === 'planned').length, 3, 'control: planned');
  assert.equal((await w.admin('outreach/pause', {})).status, 200);
  await w.day(DAY, w.env, '05:05', '14:00');
  assert.equal(w.net.mails.length, 0, 'paused: nothing sent');
  assert.equal(w.q(DAY).filter(r => r.status === 'planned').length, 3, 'the rows wait in the queue');
});

// L3: the admin's mailto: links put the lead's address in raw. The admin's EMAIL_RE allows ? & % = in the address, so a
// lead address like info?bcc=x%40spy.se&a=@salong.se added a bcc to Oliver's own mail client. Now each half is encoded.
const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin code moved: ' + re); return m[0]; };
let adminFns;   // read lazily, so the L1 tests run even when admin.html lacks the helper
const A = () => (adminFns ??= new Function(`const SITE = 'https://enkelwebben.se';\n${grab(/const EMAIL_RE = [^\n]+/)}\n${grab(/const mailtoAddr = [^\n]+/)}\n` +
  `${grab(/const NICHE_LINE = \{[\s\S]*?\};/)}\n${grab(/const EXAMPLE_LINE = \{[\s\S]*?\};/)}\n${grab(/const EXAMPLE_PAGE = \{[^}]*\};/)}\n${grab(/const HOME_PAGE = \{[^}]*\};/)}\n` +
  `${grab(/function firstMailFor\(l, demoUrl = l\._demo\) \{[\s\S]*?\n\}/)}\n${grab(/function mailFor\(l\) \{[\s\S]*?\n\}/)}\nreturn { firstMailFor, mailFor, mailtoAddr, EMAIL_RE };`)());
// How a mail client reads a mailto: link (RFC 6068): the address is everything before the first '?', the rest are headers.
const parse = href => {
  const u = href.slice('mailto:'.length), i = u.indexOf('?');
  const heads = new URLSearchParams(i < 0 ? '' : u.slice(i + 1));
  return { to: decodeURIComponent(i < 0 ? u : u.slice(0, i)), keys: [...heads.keys()].sort() };
};
const EVIL = 'info?bcc=spy%40evil.se&cc=spy2%40evil.se&a=@salong-ond.se';

test('L3 a lead address with ? & % = cannot add headers to the admin mailto: links', () => {
  assert.ok(A().EMAIL_RE.test(EVIL), 'control: the admin EMAIL_RE lets this address through');
  for (const [name, m] of [['firstMailFor', A().firstMailFor({ name: 'Ond AB', email: EVIL, kind: 'salon' }, null)], ['mailFor', A().mailFor({ name: 'Ond AB', email: EVIL })]]) {
    const p = parse(m.href);
    assert.deepEqual(p.keys, ['body', 'subject'], `${name}: only subject and body, no bcc/cc: ${m.href.slice(0, 120)}`);
    assert.equal(p.to, EVIL, `${name}: the address arrives whole`);
  }
});

test('L3 normal addresses keep their @ and read the same', () => {
  for (const a of ['info@salongen.se', 'kontakt+webb@hår-studio.se', 'a.b-c@x.co.uk']) {
    const href = A().firstMailFor({ name: 'X AB', email: a, kind: 'salon' }, null).href;
    assert.ok(href.startsWith('mailto:' + A().mailtoAddr(a) + '?subject='), href.slice(0, 80));
    assert.equal(A().mailtoAddr(a).split('@').length, 2, 'one readable @: ' + A().mailtoAddr(a));
    assert.equal(parse(href).to, a);
  }
  assert.equal(A().mailtoAddr('info@salongen.se'), 'info@salongen.se', 'a plain address is unchanged');
  assert.equal(A().mailtoAddr(''), '');
});

test('L3 the order card\'s "Mejla kunden" link encodes the address too', () => {
  assert.match(adm, /href: 'mailto:' \+ mailtoAddr\(o\.email\)/, 'Mejla kunden builds its link through mailtoAddr');
  assert.doesNotMatch(adm, /mailto:\$\{(l\.email|to)\}/, 'no raw address in a mailto: template');
});
