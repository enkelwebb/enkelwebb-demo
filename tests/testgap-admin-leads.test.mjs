// EW-TESTGAP (2026-12-23): admin edits of a company and the lead imports, on the paths no test reached before:
// the field checks in updateLead (bad e-mail, bad date, unknown package/reason, empty name), Kontakta inte together with a
// new e-mail, the call log, adding a company by hand, Kontrollera igen, and the chain checks of the imports and the site check.
// Run: node --test tests/testgap-admin-leads.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './testgap-world.mjs';
import { listRows } from './lead-list.mjs';   // the admin's own decoder of GET leads (EW-LEADLIST-SLIM)

const w = await makeWorld();
const { db, admin, addLead, net } = w;
const lead = id => db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
const page = words => `<html><head><title>Salong</title></head><body><h1>Välkommen</h1><p>${'Vi klipper och färgar i Gävle sedan 1999. '.repeat(words)}</p></body></html>`;

test('updateLead: unknown company is 404, nothing to save is 400', async () => {
  assert.equal((await admin('leads/9999', { notes: 'x' })).status, 404);
  const id = addLead('5591020001', 'Salong Fält AB', 'info@salong-falt.se');
  assert.equal((await admin(`leads/${id}`, {})).status, 400);
  assert.equal((await admin(`leads/${id}`, { not_a_field: 1, id: 5, score: 100 })).status, 400, 'only editable fields count');
  assert.equal(lead(id).score, 90, 'score not writable from the admin');
});

test('updateLead: every field type is checked on the server', async () => {
  const id = addLead('5591020002', 'Salong Typer AB', 'info@salong-typer.se');
  const r = await admin(`leads/${id}`, { email: 'inte en adress', follow_up: '2027-13-99x', package: 'gratis', wrong_reason: 'drop table', has_bokadirekt: '', name: '   ', phone: '070-123 45 67', city: '  Sandviken  ', notes: 'a'.repeat(5000) });
  assert.equal(r.status, 200);
  const l = lead(id);
  assert.equal(l.email, null, 'a bad e-mail is not stored');
  assert.equal(l.follow_up, null, 'a bad date is not stored');
  assert.equal(l.package, null, 'an unknown package is not stored');
  assert.equal(l.wrong_reason, null, 'an unknown reason is not stored');
  assert.equal(l.has_bokadirekt, null, 'empty = unknown');
  assert.equal(l.name, 'Salong Typer AB', 'an empty name never blanks the company');
  assert.deepEqual([l.phone, l.phone_display], ['+46701234567', '070-123 45 67']);
  assert.equal(l.city, 'Sandviken');
  assert.equal(l.notes.length, 4000, 'notes capped');
  await admin(`leads/${id}`, { email: 'Info@Salong-Typer.se', follow_up: '2027-01-15', package: 'premium+pub', wrong_reason: 'closed', has_bokadirekt: true, name: 'Salong Typer & Co AB' });
  const m = lead(id);
  assert.deepEqual([m.email, m.follow_up, m.package, m.wrong_reason, m.has_bokadirekt, m.name], ['Info@Salong-Typer.se', '2027-01-15', 'premium+pub', 'closed', 1, 'Salong Typer & Co AB']);
  assert.match(m.norm_name, /co/, 'norm_name follows the new name: ' + m.norm_name);
});

// BUG found by EW-TESTGAP (fails on 1597ed3): the e-mail check ran before the trim, so an address pasted with a space or a
// line break around it ("info@x.se ") was not stored and the company's existing address was wiped (set to NULL).
test('an e-mail pasted with spaces or a line break is kept (trimmed), not wiped', async () => {
  const id = addLead('5591020009', 'Salong Klistra AB', 'info@salong-klistra.se');
  await admin(`leads/${id}`, { email: ' kontakt@salong-klistra.se ' });
  assert.equal(lead(id).email, 'kontakt@salong-klistra.se');
  await admin(`leads/${id}`, { email: 'bokning@salong-klistra.se\r\n' });
  assert.equal(lead(id).email, 'bokning@salong-klistra.se');
  await admin(`leads/${id}`, { email: 'två ord@salong-klistra.se' });
  assert.equal(lead(id).email, null, 'a space inside the address is still refused');
});

test('Kontakta inte with a corrected e-mail in the same save blocks the new address too', async () => {
  const id = addLead('5591020003', 'Salong Byte AB', 'info@gammal-doman.se');
  await admin(`leads/${id}`, { do_not_call: true, email: 'kontakt@ny-doman.se' });
  const keys = db.prepare('SELECT kind, key FROM suppress').all().map(r => r.kind + ':' + r.key);
  assert.ok(keys.includes('org:5591020003'), JSON.stringify(keys));
  assert.ok(keys.includes('domain:ny-doman.se'), 'the address saved with the click is the one blocked: ' + JSON.stringify(keys));
  // Removing Kontakta inte in the admin does not lift the lasting list (only Spärrlista > Ta bort does).
  await admin(`leads/${id}`, { do_not_call: false });
  assert.ok(db.prepare("SELECT 1 FROM suppress WHERE kind = 'org' AND key = '5591020003'").get(), 'lasting list kept');
  const list = await (await admin('leads')).json();
  assert.ok(listRows(list).find(x => x.id === id).gate, 'still stopped in Nya att mejla');
});

test('Skapa demo: never for a company that said nej tack (row or lasting list), 404 for an unknown one', async () => {
  assert.equal((await admin('leads/99999/demo', {})).status, 404);
  const a = addLead('5591020010', 'Salong Nej Demo AB', 'info@salong-nejdemo.se');
  db.prepare('UPDATE leads SET do_not_call = 1 WHERE id = ?').run(a);
  let r = await admin(`leads/${a}/demo`, {});
  assert.equal(r.status, 409); assert.match((await r.json()).error, /nej tack/);
  const b = addLead('5591020011', 'Salong Spärr Demo AB', 'info@salong-sparrdemo.se');
  db.prepare("INSERT INTO suppress (kind, key, reason) VALUES ('org', '5591020011', 'optout')").run();
  r = await admin(`leads/${b}/demo`, {});
  assert.equal(r.status, 409, 'the lasting list stops it even when the row was never marked');
  assert.ok(!db.prepare('SELECT 1 FROM demos WHERE lead_id IN (?, ?)').get(a, b), 'no demo stored');
  const c = addLead('5591020012', 'Salong Ja Demo AB', 'info@salong-jademo.se');
  r = await admin(`leads/${c}/demo`, {});
  assert.equal(r.status, 200, 'control: a normal company gets its demo');
  assert.match((await r.json()).url, /\/demo\/salong-ja-demo/);
});

test('chain off clears the chain reason; marking a chain blocks its name and domain', async () => {
  const id = addLead('5591020004', 'Klippkedjan Gävle AB', 'info@klippkedjan.se');
  db.prepare("UPDATE leads SET chain = 1, chain_reason = 'test', web_host = 'klippkedjan.se' WHERE id = ?").run(id);
  await admin(`leads/${id}`, { chain: false });
  assert.deepEqual([lead(id).chain, lead(id).chain_reason], [0, null]);
  const twin = addLead('5591020005', 'Klippkedjan Sandviken AB', 'info@klippkedjan.se');
  db.prepare("UPDATE leads SET web_host = 'klippkedjan.se' WHERE id = ?").run(twin);
  await admin(`leads/${id}`, { chain: true });
  assert.equal(lead(twin).chain, 1, 'the same website elsewhere is marked a chain too');
  assert.ok(db.prepare("SELECT 1 FROM blocklist WHERE kind = 'domain' AND pattern = 'klippkedjan.se'").get());
});

test('call log: unknown result refused; busy and answered counted', async () => {
  const id = addLead('5591020006', 'Salong Samtal AB', 'info@salong-samtal.se');
  assert.equal((await admin(`leads/${id}/call`, { result: 'hung up angrily' })).status, 400);
  assert.equal(lead(id).attempts, 0);
  let r = await (await admin(`leads/${id}/call`, { result: 'busy' })).json();
  assert.deepEqual([r.lead.attempts, r.lead.answered, r.lead.reviewed], [1, 0, 1]);
  r = await (await admin(`leads/${id}/call`, { result: 'answered' })).json();
  assert.deepEqual([r.lead.attempts, r.lead.answered], [2, 1]);
  assert.equal(db.prepare('SELECT count(*) n FROM calls WHERE lead_id = ?').get(id).n, 2);
});

test('adding a company by hand: stored, site checked, refused when on the lasting list or nameless', async () => {
  net.sites['salong-handen.se'] = page(5);
  let r = await admin('leads', { name: 'Salong Handen', city: 'Gävle', website: 'salong-handen.se', phone: '026-10 20 30', email: 'hej@salong-handen.se' });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.added, 1);
  assert.ok(d.lead && d.lead.source === 'manual' && d.lead.name === 'Salong Handen');
  assert.equal(d.lead.web_status, 'ok', 'the site check ran: ' + d.lead.web_status);
  assert.ok(d.lead.web_checked_at);
  assert.equal((await admin('leads', { city: 'Gävle' })).status, 400, 'no name');
  db.prepare("INSERT INTO suppress (kind, key, reason) VALUES ('domain', 'sade-nej.se', 'optout')").run();
  r = await admin('leads', { name: 'Salong Nej', email: 'info@sade-nej.se' });
  assert.equal(r.status, 409);
  assert.ok(!db.prepare("SELECT 1 FROM leads WHERE name = 'Salong Nej'").get(), 'not stored');
});

test('Kontrollera igen and Kontrollera: the site check reruns, at most 3 companies a call', async () => {
  const id = addLead('5591020007', 'Salong Igen AB', 'info@salong-igen.se');
  db.prepare("UPDATE leads SET website = 'https://salong-igen.se', web_status = 'ok', web_checked_at = '2026-01-01 00:00:00' WHERE id = ?").run(id);
  net.sites['salong-igen.se'] = page(0);   // the site is now empty = parked
  const r = await (await admin(`leads/${id}/recheck`, {})).json();
  assert.equal(r.lead.web_status, 'parked');
  assert.notEqual(lead(id).web_checked_at, '2026-01-01 00:00:00');
  const ids = [1, 2, 3, 4, 5].map(i => addLead('559102010' + i, `Salong Kö ${i} AB`, `info@salong-ko${i}.se`));
  // Their own sites answer at once (EW-D1-BUDGET): with every address unreachable, the 40 external fetches a call may use
  // run out on the third company, and this test is about the cap of 3 (tests/net-budget.test.mjs covers the budget).
  for (let i = 1; i <= 5; i++) net.sites[`salong-ko${i}.se`] = page(5);
  const v = await (await admin('verify', { ids })).json();
  assert.equal(v.checked, 3, 'never more than 3 per call');
});

test('imports: rows without a name are counted invalid, known chains and suppressed companies are caught', async () => {
  db.prepare("INSERT INTO blocklist (pattern, kind, note) VALUES ('harkedjan', 'name', 'test')").run();
  db.prepare("INSERT INTO suppress (kind, key, reason) VALUES ('domain', 'borta.se', 'optout')").run();
  const r = await (await admin('import', { area: 'Gävle', leads: [
    { name: '', source_id: 'osm1' }, { source_id: 'osm2' }, { name: '   ', source_id: 'osm2b' },
    { name: 'Hårkedjan Gävle', source_id: 'osm3' },
    { name: 'Salong Borta', website: 'https://www.borta.se/om', source_id: 'osm4' },
    { name: 'Salong Ny', source_id: 'osm5', phone: '026-11 22 33' },
  ] })).json().catch(() => null);
  assert.ok(r, 'import answered');
  assert.equal(r.invalid, 3, JSON.stringify(r));
  assert.equal(r.chains, 1);
  assert.equal(r.suppressed, 1);
  assert.equal(r.added, 2);
  assert.equal(db.prepare("SELECT chain FROM leads WHERE source_id = 'osm3'").get().chain, 1);
  assert.ok(!db.prepare("SELECT 1 FROM leads WHERE source_id = 'osm4'").get(), 'the suppressed company is not stored');
});

test('site check: a blocked domain or the same site in another town makes a chain; a crash leaves the row unchecked', async () => {
  db.prepare("INSERT INTO blocklist (pattern, kind, note) VALUES ('storkedja.se', 'domain', 'test')").run();
  net.sites['storkedja.se'] = page(5);
  net.sites['tvillingsalong.se'] = page(5);
  const ins = db.prepare("INSERT INTO leads (source, source_id, name, norm_name, website, city, kind, score) VALUES ('osm', ?, ?, ?, ?, ?, 'salon', 50)");
  const a = Number(ins.run('v1', 'Storkedja Gävle', 'storkedja gavle', 'https://storkedja.se', 'Gävle').lastInsertRowid);
  const b = Number(ins.run('v2', 'Tvilling Gävle', 'tvilling gavle', 'https://tvillingsalong.se', 'Gävle').lastInsertRowid);
  const c = Number(ins.run('v3', 'Tvilling Falun', 'tvilling falun', 'https://tvillingsalong.se', 'Falun').lastInsertRowid);
  await admin('verify', { ids: [a, b] });
  assert.equal(lead(a).chain, 1); assert.match(lead(a).chain_reason, /kedja \(storkedja\.se\)/);
  assert.equal(lead(b).chain, 0, 'alone so far');
  await admin('verify', { ids: [c] });
  assert.equal(lead(c).chain, 1); assert.match(lead(c).chain_reason, /Samma hemsida som en salong i Gävle/);
  assert.equal(lead(b).chain, 1, 'the first one is marked too'); assert.match(lead(b).chain_reason, /Falun/);
  // A crash inside the check (here: a site whose answer cannot be read) never stops the batch.
  net.sites['trasig.se'] = () => { throw new TypeError('socket hang up'); };
  const d = Number(ins.run('v4', 'Trasig', 'trasig', 'https://trasig.se', 'Gävle').lastInsertRowid);
  const v = await admin('verify', { ids: [d] });
  assert.equal(v.status, 200);
  assert.ok(['dead', 'unchecked'].includes(lead(d).web_status), lead(d).web_status);
});
