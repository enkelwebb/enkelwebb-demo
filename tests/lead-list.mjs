// Shared by the tests that read the admin's lead list (GET /api/admin/leads). Not a test itself.
// Since EW-LEADLIST-SLIM (2026-12-23) the list comes as { cols, rows } (rows as arrays); this decodes it with the admin's
// own listRows, taken from src/admin.html, so the tests see the rows exactly as the page does (_slim: true, no gate field
// where the server sent false).
import { readFileSync } from 'node:fs';

const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const m = adm.match(/function listRows\(d\) \{[\s\S]*?\r?\n\}/);
if (!m) throw new Error('admin.html listRows moved');
export const listRows = new Function(m[0] + '\nreturn listRows;')();
