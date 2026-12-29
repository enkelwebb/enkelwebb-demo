// EW-REL-REVIEW (2026-12-23): faults found in the cold review of the mailbox-day release 8a188ce..0138ec5
// (EW-NOPHONE-CTA, EW-TRADES-HOURS, EW-RADERA-ERASURE, EW-NAILS, EW-OFFERT-LINK). Own file, picked up by
// scripts/ew-site-tests.mjs. Names below are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as demo from '../src/demo.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const mall1 = read('mall1.html');

test('isNails: "Nails" written together with studio, bar, art, design is a nail studio too', () => {
  // EW-NAILS took "Nailbar" and "Nailstudio" but not the plural written together ("Nailsbar", "NailsStudio"), so those
  // studios still got the facial-first beauty set and the form ?tjanster=beauty.
  for (const name of ['Lilja Nailsbar AB', 'Exempel NailsStudio AB', 'Nailsart Exempel AB', 'Nailsdesign by Exempel', 'Exempel Nailslounge AB']) {
    assert.ok(demo.isNails({ name, kind: 'beauty' }), `${name} is a nail studio`);
    const h = demo.renderDemoFor(mall1, { name, city: 'Gävle', kind: 'beauty', slug: 'x' });
    assert.ok(h.includes('<p class="service-name">Gellack</p>') && h.includes('tjanster=nails') && !h.includes('Ansiktsbehandling'), name);
  }
  // words that only look like it stay out
  for (const name of ['Snails Hud AB', 'Nailsah Hudvård AB', 'Exempel Snailspa AB']) assert.ok(!demo.isNails({ name, kind: 'beauty' }), name);
});

test('every demo kind and lead shape renders, with names that try to break the HTML, and has no self link in the contact section', () => {
  // The four paths of the release together: no phone (EW-NOPHONE-CTA), trades contact button (EW-OFFERT-LINK),
  // nails (EW-NAILS), with and without a booking page, and a hostile name, city and street.
  const evil = `</script><img src=x onerror=alert(1)> "Q" & 'S' $& $1`;
  let n = 0;
  for (const kind of ['salon', 'barber', 'beauty', ...Object.keys(demo.TEMPLATE_FOR_KIND)]) {
    const tpl = read(demo.templatePath(kind).slice(1) + '.html');
    for (const name of ['Lilja Nails AB', 'Hår & Nails AB', evil + ' Nails', evil])
      for (const phone of [null, '+46705550103'])
        for (const website of [null, 'https://www.bokadirekt.se/places/prov-1', 'javascript:alert(1)']) {
          const row = { kind, name, phone, phone_display: phone ? '070-555 01 03' : null, website, city: evil, street: evil, postcode: '80320', slug: 'prov-1' };
          const h = demo.renderDemoFor(tpl, row), who = `${kind} ${name.slice(-12)} ${phone} ${website}`;
          n++;
          assert.ok(!h.includes('<img src=x') && !h.includes('</script><img'), who + ': hostile text left raw');
          assert.ok(!/href="javascript:/i.test(h), who + ': javascript link');
          const at = h.indexOf('id="kontakt"'), c = h.slice(at, h.indexOf('</section>', at));
          assert.ok(at > 0 && !/href="#kontakt"/.test(c), who + ': self link in the contact section');
          assert.ok(h.includes('Beställ den här sidan'), who + ': order button');
          assert.equal(h.includes('Gellack'), demo.isNails(row), who + ': nail services exactly on nail studios');
        }
  }
  assert.ok(n >= 100, 'renders: ' + n);
});
