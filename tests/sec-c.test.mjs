// EW-SEC-c (2026-12-23): security review of a183c0c..8e58ca3. Own file, picked up by scripts/ew-site-tests.mjs.
// Names below are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as demo from '../src/demo.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const KINDS = ['salon', 'barber', 'beauty', ...Object.keys(demo.TEMPLATE_FOR_KIND)];
const PHRASE = 'Ert telefonnummer';
const NO_PHONE_TEXT = /Ert nummer (och er e-post )?läggs in här/;   // trades / salon wording

test('a name, town or street that says "Ert telefonnummer" does not break the demo of a company with a number', () => {
  // EW-NOPHONE-CTA chose the no-phone layout with h.includes('Ert telefonnummer') over the whole page, company text included.
  // A lead with a number whose name, town or street held those words then took the no-phone branch, found no placeholder
  // and threw: every visit of that demo answered 500. The send-time check renders without the phone, so it passed and the
  // mail went out with the broken link. Only the placeholder markup the renderers write may count.
  for (const kind of KINDS) {
    const tpl = read(demo.templatePath(kind).slice(1) + '.html');
    for (const field of ['name', 'city', 'street']) {
      const row = { kind, name: 'Prov AB', city: 'Gävle', street: 'Storgatan 1', postcode: '80320', slug: 'prov-1',
        phone: '+46705550103', phone_display: '070-555 01 03' };
      row[field] = (field === 'street' ? `${PHRASE}svägen 3` : `${PHRASE} ${row[field]}`);
      const who = `${kind} ${field}`;
      let h;
      assert.doesNotThrow(() => { h = demo.renderDemoFor(tpl, row); }, who + ': demo throws');
      assert.ok(h.includes('tel:+46705550103'), who + ': the number is on the page');
      assert.ok(!NO_PHONE_TEXT.test(h), who + ': a company with a number got the no-phone text');
      // the same lead without a number still gets the no-phone layout
      const none = demo.renderDemoFor(tpl, { ...row, phone: null, phone_display: null });
      assert.ok(NO_PHONE_TEXT.test(none), who + ': no-phone text missing without a number');
    }
  }
});
