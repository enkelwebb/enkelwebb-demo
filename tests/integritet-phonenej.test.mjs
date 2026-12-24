// EW-INTEGRITET-PHONENEJ (2026-12-24): a salon that said no on the phone (do_not_call, "nej tack", "vill inte bli
// kontaktad") is kept as a block row, not deleted (EW-CALLLIST-NEJ f77e853: that row is what keeps it out of the SCB
// refill). /integritet "Säga nej" says so: name, phone number and ort stay; e-mail, address, links and notes go after
// 6 months (RETENTION_SQL); an erasure deletes the row. This test fails if the page or the retention job drifts.
// Run: node --test tests/integritet-phonenej.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { RETENTION_SQL } from '../src/leads.js';

const page = readFileSync(new URL('../integritet.html', import.meta.url), 'utf8');
const sayNo = (page.match(/<h3>Säga nej<\/h3>\s*<p>([\s\S]*?)<\/p>/) || [])[1] || '';

test('"Säga nej" says what a phone nej keeps, what goes after 6 months, and that an erasure removes it', () => {
  assert.ok(sayNo, 'the "Säga nej" paragraph is there');
  assert.ok(sayNo.includes('Sa ni nej när vi ringde er tidigare, sparar vi också företagets namn, telefonnummer och ort'), 'phone nej: what is kept');
  assert.ok(sayNo.includes('Mejladress, adress, länkar och anteckningar raderar vi efter 6 månader'), 'phone nej: what goes');
  assert.ok(sayNo.includes('tar vi bort även namn, telefonnummer och ort'), 'phone nej: an erasure removes the row');
});

test('the retention job keeps exactly what the page says for a stale phone nej, and deletes an untouched salon', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE leads (id INTEGER PRIMARY KEY, source TEXT, name TEXT, phone TEXT, city TEXT, email TEXT, website TEXT,
    facebook TEXT, instagram TEXT, street TEXT, postcode TEXT, lat REAL, lon REAL, web_url TEXT, web_info TEXT, bokadirekt_url TEXT,
    notes TEXT, web_host TEXT, has_bokadirekt INTEGER, place_id TEXT, mail_host TEXT, mail_host_at TEXT, why TEXT, unsure TEXT, chain_reason TEXT, brand TEXT, ordered INTEGER DEFAULT 0, interested INTEGER DEFAULT 0, do_not_call INTEGER DEFAULT 0, wrong_reason TEXT, outcome TEXT,
    follow_up TEXT, last_call TEXT, emailed TEXT, created_at TEXT, updated_at TEXT)`);
  db.exec(`CREATE TABLE calls (id INTEGER PRIMARY KEY, lead_id INTEGER)`);
  const old = "datetime('now', '-7 months')";
  const full = `'Salong A', '0701234567', 'Uppsala', 'a@salong.se', 'https://salong.se', 'fb', 'ig', 'Gatan 1', '75310', 59.8, 17.6,
    'https://salong.se/', 'info', 'https://bokadirekt.se/a', 'anteckning'`;
  const cols = 'source, name, phone, city, email, website, facebook, instagram, street, postcode, lat, lon, web_url, web_info, bokadirekt_url, notes';
  db.exec(`INSERT INTO leads (id, ${cols}, do_not_call, created_at, updated_at) VALUES (1, 'osm', ${full}, 1, ${old}, ${old})`);
  db.exec(`INSERT INTO leads (id, ${cols}, outcome, created_at, updated_at) VALUES (2, 'google', ${full}, 'not_interested', ${old}, ${old})`);
  db.exec(`INSERT INTO leads (id, ${cols}, created_at, updated_at) VALUES (3, 'osm', ${full}, ${old}, ${old})`);
  for (const sql of RETENTION_SQL) db.exec(sql);
  for (const id of [1, 2]) {
    const r = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
    assert.ok(r, `phone nej ${id} is kept as a block row`);
    assert.deepEqual([r.name, r.phone, r.city], ['Salong A', '0701234567', 'Uppsala'], `phone nej ${id}: namn, telefonnummer och ort stay`);
    for (const c of ['email', 'website', 'facebook', 'instagram', 'street', 'postcode', 'lat', 'lon', 'web_url', 'web_info', 'bokadirekt_url', 'notes'])
      assert.equal(r[c], null, `phone nej ${id}: ${c} is gone after 6 months (mejladress, adress, länkar, anteckningar)`);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM leads WHERE id = 3').get().n, 0, 'a salon that said nothing is deleted after 6 months');
});
