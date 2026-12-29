// EW-GATE-CPU-b-review (2026-12-23): a single-lead save (POST leads/<id>, leads/<id>/call, leads/<id>/recheck) hands the
// page a fresh row through putLead. Before this fix that row had no gate field, and admin.html firstMail read the missing
// field as "nothing stops it" (!undefined), so a lead the spärr holds (personal address, nej tack, spärrad domän) showed up
// in 'Nya att mejla' with a 'Skriv mejl' button right after Oliver saved a note on it. Now:
//  1. every route that returns one lead row returns it with the same gate the lead list gives (leadGate);
//  2. firstMail fails closed: only gate === null (worked out, nothing stops it) counts as mailable.
// Made-up companies; SQLite as D1; no network.
// Run: node --test tests/gate-cpu-b-review.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeWorld } from './testgap-world.mjs';
import { listRows } from './lead-list.mjs';   // the admin's own decoder of GET leads (EW-LEADLIST-SLIM)

const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin code moved: ' + re); return m[0]; };
const firstMail = new Function(`${grab(/const EMAIL_RE = [^\r\n]*/)}\n${grab(/const FIRST_WEB = [^\r\n]*/)}\n${grab(/const firstMail = l => [\s\S]*?;\r?\n/)}\nreturn firstMail;`)();

function org(i) {
  const base = '559' + String(200000 + i).padStart(6, '0');
  let s = 0; for (let j = 0; j < 9; j++) { const d = +base[j] * (j % 2 ? 1 : 2); s += d > 9 ? d - 9 : d; }
  return base + ((10 - s % 10) % 10);
}

test('single-lead routes return the same gate as the lead list, so a held lead never looks mailable after a save', async () => {
  const w = await makeWorld();
  const personal = w.addLead(org(1), 'Salong Ett AB', 'anna.svensson@salong-ett.se');
  const blocked = w.addLead(org(2), 'Salong Två AB', 'info@salong-tva.se');
  const fine = w.addLead(org(3), 'Salong Tre AB', 'info@salong-tre.se');
  w.db.prepare("INSERT INTO blocklist (pattern, kind, note) VALUES ('salong-tva.se', 'domain', 't')").run();
  const list = new Map(listRows(await (await w.admin('leads')).json()).map(l => [l.id, l]));
  assert.equal(list.get(personal).gate, 'personlig e-postadress (bara allmänna företagsadresser)');
  assert.equal(list.get(blocked).gate, 'spärrad domän');
  assert.equal(list.get(fine).gate, null);
  for (const id of [personal, blocked, fine]) assert.equal(firstMail(list.get(id)), id === fine, `list row ${id}`);

  const one = async (path, body) => { const r = await w.admin(path, body); assert.equal(r.status, 200, path); return (await r.json()).lead; };
  for (const id of [personal, blocked, fine]) {
    const saved = await one(`leads/${id}`, { notes: 'ringde, inget svar' });
    assert.equal(saved.gate, list.get(id).gate, `save ${id} keeps the gate`);
    assert.equal(firstMail(saved), id === fine, `after save ${id}`);
    const called = await one(`leads/${id}/call`, { result: 'no_answer' });
    assert.equal(called.gate, list.get(id).gate, `call ${id} keeps the gate`);
    assert.equal(firstMail(called), id === fine, `after call ${id}`);
  }
  const rechecked = await one(`leads/${blocked}/recheck`, {});
  assert.equal(rechecked.gate, 'spärrad domän', 'recheck keeps the gate');
  assert.equal(firstMail(rechecked), false);
  // A manual lead (not SCB) gets null, as in the list.
  const added = await w.admin('leads', { name: 'Salong Fyra', city: 'Gävle' });
  assert.equal(added.status, 200);
  const a = (await added.json()).lead;
  assert.ok(a && a.gate === null, 'manual lead: gate null');
});

test('firstMail fails closed: a row without a worked-out gate is never listed', () => {
  const row = { source: 'scb', email: 'info@salong.se', emailed: null, email_ok: 0, interested: 0, ordered: 0, do_not_call: 0,
    chain: 0, wrong_reason: null, outcome: null, web_status: 'none' };
  assert.equal(firstMail({ ...row, gate: null }), true, 'gate worked out and nothing stops it');
  assert.equal(firstMail({ ...row }), false, 'gate field missing');
  assert.equal(firstMail({ ...row, gate: undefined }), false, 'gate undefined');
  assert.equal(firstMail({ ...row, gate: 'spärrad domän' }), false, 'held');
});
