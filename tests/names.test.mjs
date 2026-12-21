import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { displayName, displayStreet } from '../src/names.js';
import { renderDemoFor, templatePath, demoSlug } from '../src/demo.js';
import { firstMailText } from '../src/outreach.js';

test('names in capitals are written the normal way; a company\'s own style is kept', () => {
  for (const [from, to] of [
    ['SALONG EXEMPEL AKTIEBOLAG', 'Salong Exempel AB'], ['AKTIEBOLAGET EL-TJÄNST I PROVSTAD', 'AB El-Tjänst i Provstad'],
    ['PROVSTADS VVS & ENERGI AB', 'Provstads VVS & Energi AB'], ['LL EL O LINJEARBETE AKTIEBOLAG', 'LL El o Linjearbete AB'],
    ["ÅBERG'S MÅLERI OCH TAPET MM I PROVSTAD AB", "Åberg's Måleri och Tapet mm i Provstad AB"], ['M I MÅLERI AB', 'M I Måleri AB'],
    ['STUDIO I AB', 'Studio I AB'], ['PROV.KLIPPZZ AB', 'Prov.Klippzz AB'], ['Exempel Måleri Aktiebolag', 'Exempel Måleri AB'],
    ['LXT AB', 'LXT AB'], ['MR 12 AB', 'MR 12 AB'], ['klipp by exempel AB', 'klipp by exempel AB'], ['TL Nails AB', 'TL Nails AB'],
    ['', ''], [null, '']]) assert.equal(displayName(from), to);
});

test('streets: normal case, no apartment number, never an invoice robot\'s address', () => {
  for (const [from, to] of [
    ['STORGATAN 26', 'Storgatan 26'], ['OLOF PALMES GATA 18', 'Olof Palmes gata 18'], ['SÖDRA VÄGEN 18', 'Södra vägen 18'],
    ['DREJARGATAN 15 D', 'Drejargatan 15 D'], ['PROVVÄGEN 25 AJ', 'Provvägen 25 AJ'], ['S:T PERSGATAN 3', 'S:t Persgatan 3'], ['BOX 279', 'Box 279'],
    ['PROVGATAN 3 A LGH 1101', 'Provgatan 3 A'], ['Provgatan 3, lgh 1101', 'Provgatan 3'], ['PROVGATAN 3 B LLGH 1101', 'Provgatan 3 B'], ['INBOX.LEV.1@ARKIV.EXEMPEL.SE', ''], ['Storgatan 5', 'Storgatan 5'], [null, '']])
    assert.equal(displayStreet(from), to);
});

test('demo page and first mail use the normal spelling, the demo address keeps the register name', () => {
  const lead = { name: 'EXEMPEL OCH CO AKTIEBOLAG', street: 'PROVGATAN 3 LGH 1101', postcode: '46130', city: 'Provstad', email: 'info@exempel.example' };
  for (const kind of ['salon', 'barber', 'beauty', 'trades', 'plumbing', 'painting']) {
    const h = renderDemoFor(fs.readFileSync(new URL(`..${templatePath(kind)}.html`, import.meta.url), 'utf8'), { ...lead, kind, slug: demoSlug(lead.name) });
    assert.ok(h.includes('Exempel och Co AB'), kind);
    assert.ok(!/EXEMPEL|PROVGATAN|LGH|AKTIEBOLAG/.test(h), kind + ': register spelling left');
    const m = firstMailText({ ...lead, kind }, 'https://enkelwebben.se/demo/' + demoSlug(lead.name));
    assert.match(m.subject, /^Gjorde ett förslag på hemsida åt Exempel och Co AB$/);
    assert.ok(!m.body.includes('AKTIEBOLAG'));
    assert.match(m.body, /demo\/exempel-och-co-aktiebolag/);
  }
});
