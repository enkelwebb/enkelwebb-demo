// EW-LEGAL-GAPS (2026-12-23): the pages say what the code really does, for the legal.md rows that were open (vault
// projects/enkelwebben/legal.md rows 9, 19, 21, 22, 23). Static text checks against the code itself, no network.
// A new outside service in src/, a new lead column or a new demo kind makes a test here fail until the page names it.
// Run: node --test tests/legal-gaps.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { renderDemoFor, templatePath } from '../src/demo.js';
import { ORDERS_RETENTION_SQL } from '../src/orders.js';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const page = read('integritet.html');
const section = id => (page.match(new RegExp(`<section id="${id}">([\\s\\S]*?)</section>`)) || [])[1] || '';
const helpers = section('tjanster');
const outreach = section('kontakt-foretag');
const helperLine = name => (helpers.match(new RegExp(`<li>${name}:([^<]*)</li>`)) || [])[1] || '';

// Every outside host the Worker or the admin calls, and the line on /integritet that covers it. A host that is not here
// fails the first test: say on the page who gets the data first, then add it (legal.md row 9: "if one is ever added,
// its line goes in first").
const HOSTS = {
  'places.googleapis.com': 'Google', 'maps.google.com': 'Google', 'www.google.com': 'Google', 'policies.google.com': null,
  'apiafr.scb.se': 'SCB', 'cloudflare-dns.com': 'Cloudflare',
  // Only used with OUTREACH_MODE "live" and MAIL_API_KEY set; see the Resend test below.
  'api.resend.com': 'Resend',
  // The admin's area search runs in Oliver's own browser and sends only a place name (kommun or län), no company data.
  'overpass.private.coffee': null, 'nominatim.openstreetmap.org': null,
  // The ODbL notice on demos of OSM leads links to OSM's copyright page; nothing is sent there (legal.md row 27).
  'www.openstreetmap.org': null,
  // Links and our own site, nothing is sent to them by the code.
  'enkelwebben.se': null, 'www.w3.org': null, 'www.bokadirekt.se': null, 'www.facebook.com': null, 'www.firma.se': null, 'www.': null, 'http://www.': null,
};

test('/integritet names every outside service the code sends data to', () => {
  const src = readdirSync(new URL('../src/', import.meta.url)).filter(f => /\.(js|html)$/.test(f));
  const found = new Set();
  for (const f of src) for (const m of read('src/' + f).matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) found.add(m[1].toLowerCase());
  for (const h of found) {
    assert.ok(Object.hasOwn(HOSTS, h), `src/ calls ${h}: add it to /integritet "Vilka som hjälper oss" and to HOSTS`);
    const who = HOSTS[h];
    if (who && who !== 'Resend') assert.ok(helperLine(who), `/integritet names ${who} (for ${h})`);
  }
  for (const who of ['Cloudflare', 'Microsoft', 'Anthropic', 'Google', 'SCB']) assert.ok(helperLine(who), 'names ' + who);
});

test('the mail API (Resend) is never used while /integritet does not name it', () => {
  const mode = (read('wrangler.jsonc').match(/"OUTREACH_MODE":\s*"(\w+)"/) || [])[1];
  assert.ok(mode === 'trial' || helperLine('Resend'), `OUTREACH_MODE is ${mode}: name the mail provider on /integritet first`);
});

test('each helper line says what that service really does with the data', () => {
  const cf = helperLine('Cloudflare');
  for (const w of ['webbplatsen och demosidorna', 'beställningarna', 'säljlistan med företagsuppgifter', 'spärrlistan', 'besöksstatistiken', 'kan ta emot mejl'])
    assert.ok(cf.includes(w), 'Cloudflare line names ' + w);
  // src/mailhost.js asks Cloudflare's DNS whether the company's mail domain has a mail server.
  assert.match(read('src/mailhost.js'), /cloudflare-dns\.com/);
  assert.ok(helperLine('Microsoft').includes('skickar mejlen till företag') && helperLine('Microsoft').includes('svar'), 'Microsoft: the outreach mails and replies');
  // Atlas (Claude) writes the drafts in the mailbox, sends them, sorts the replies and reads orders (vault skills ew-handsend, sort-ew-replies).
  const ai = helperLine('Anthropic');
  for (const w of ['skicka mejlen till företag', 'läsa svar och beställningar', 'bygga hemsidan']) assert.ok(ai.includes(w), 'Anthropic line names ' + w);
  assert.match(helperLine('Google'), /först när du trycker på "Visa karta"/);
});

// The columns the SCB import writes (src/scb.js) and the word /integritet uses for each. A new column fails until it is named.
const COLUMN_WORD = {
  source: null, source_id: null, norm_name: null, has_phone: null, chain: null, chain_reason: null, unsure: null, score: null, why: null,
  org_nr: 'organisationsnummer', name: 'namn', phone: 'telefonnummer', phone_display: 'telefonnummer', email: 'mejladress',
  street: 'adress', postcode: 'adress', city: 'kommun', area: 'kommun', kind: 'bransch',
};

test('"Vad vi sparar" names every company field the SCB import stores, and the checks we make', () => {
  const cols = (read('src/scb.js').match(/INSERT OR IGNORE INTO leads \(([^)]*)\)/) || [])[1];
  assert.ok(cols, 'found the SCB insert');
  const keep = (outreach.match(/<h3>Vad vi sparar och hur länge<\/h3>\s*<p>([^.]*)\./) || [])[1] || '';
  assert.ok(keep, 'found the first sentence of "Vad vi sparar"');
  for (const c of cols.split(',').map(s => s.trim())) {
    assert.ok(Object.hasOwn(COLUMN_WORD, c), `src/scb.js stores ${c}: say it on /integritet and add it to COLUMN_WORD`);
    if (COLUMN_WORD[c]) assert.ok(keep.toLowerCase().includes(COLUMN_WORD[c]), `"Vad vi sparar" names ${COLUMN_WORD[c]} (${c})`);
  }
  assert.ok(keep.includes('vad kontrollen av hemsidan och mejladressen visade'), 'the website and mail-host results are named');
  // src/leads.js checkLead: the website SCB or Google gives, else guessSite tries addresses made from the name or mail domain.
  assert.match(read('src/leads.js'), /async function guessSite\(/);
  assert.match(outreach, /via Google och genom att öppna adresser som kan vara företagets egen sida, och om företagets mejladress kan ta emot mejl/);
});

test('both order forms say before Send how to correct, the language, that the order is kept 12 months and how to get it', () => {
  assert.match(ORDERS_RETENTION_SQL, /-12 months/, 'the nightly job deletes orders after 12 months');
  for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
    const h = read(f);
    const send = h.indexOf('class="btn-submit"'), line = h.indexOf('Du kan ändra allt i formuläret fram till att du skickar.');
    assert.ok(send > 0 && line > send && line - send < 800, f + ': the line sits right under the Send button');
    for (const w of ['Avtalet ingås på svenska.', 'Vi sparar beställningen i 12 månader och mejlar dig en kopia om du ber om det.',
      'Du får också en egen kopia att spara när den är skickad.'])
      assert.ok(h.includes(w), `${f}: ${w}`);
    // e-handelslagen 13 §: the terms can be saved and reproduced after sending.
    assert.ok(h.includes('Spara kopian') && h.includes('window.print()'), f + ': copy to save and print');
    assert.ok(h.includes('Beställningen och underlaget raderas efter 12 månader'), f + ': GDPR box says 12 months');
  }
  assert.match(page, /Beställningen och underlaget till hemsidan raderar vi 12 månader efter beställningen\./);
});

// Unchecked facts under a real company's name (legal.md row 19, MFL 10 § and the blacklist): never as plain statements.
const NEVER = ['Auktoriserad elinstallatör', 'Säker Vatten-auktoriserat', 'registrerat hos Elsäkerhetsverket', 'Vi har ansvarsförsäkring',
  'Godkänd för F-skatt', 'Inga överraskningar', 'Skriftlig offert med fast pris', 'Est. 20', 'Alla rättigheter förbehållna'];
const ROWS = [
  { name: 'Hårstudio Prov AB', city: 'Gävle', street: 'Storgatan 1', postcode: '80250', phone: '+46265550101', phone_display: '026-555 01 01', slug: 'a' },
  { name: 'Provs Barbershop AB', city: 'Gävle', slug: 'b' },
  { name: 'Hudstudion Prov AB', city: 'Gävle', kind: 'beauty', slug: 'c' },
  { name: 'Nagelstudio Prov AB', city: 'Gävle', kind: 'nails', slug: 'd' },
  { name: 'Provkretsens El AB', city: 'Vänersborg', kind: 'trades', phone: '+46520555103', phone_display: '0520-55 51 03', slug: 'e' },
  { name: 'Provkretsens El AB', city: 'Vänersborg', kind: 'trades', slug: 'f' },
  { name: 'Provröret VVS AB', city: 'Gävle', kind: 'plumbing', slug: 'g' },
  { name: 'Provpenseln Måleri AB', city: 'Gävle', kind: 'painting', slug: 'h' },
];

test('every kind of demo page says what it is at the top and states no credential, hour or promise as a fact', () => {
  for (const row of ROWS) {
    const h = renderDemoFor(read(templatePath(row.kind).slice(1) + '.html'), row);
    const what = `${row.kind || 'salon'} ${row.name}`;
    const banner = h.indexOf('Inte företagets officiella sida · Texter och priser är exempel');
    assert.ok(banner > 0 && banner < h.indexOf('<main') + 2000, what + ': the banner says it is a proposal with example texts');
    assert.match(h, /<meta name="robots" content="noindex, nofollow"\/>/, what + ': noindex');
    for (const w of NEVER) assert.ok(!h.includes(w), `${what}: still says ${w}`);
    // Every "öppet" lamp or hours line is marked as an example (the real hours come from Google with a source line).
    const text = h.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, '\n');
    for (const l of text.split('\n').map(s => s.trim()).filter(s => /^Öppet (nu|vardagar)|^Vardagar \d/.test(s))) assert.fail(`${what}: unmarked hours "${l}"`);
  }
});
