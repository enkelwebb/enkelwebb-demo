// Company names and streets the way a person writes them (Atlas W4, 2026-12-21).
// SCB's register gives every street and about one name in seven in capitals ("CONNYS FRISERSALONG AKTIEBOLAG",
// "OLOF PALMES GATA 18"). Used only where a demo page or a first mail is made: the lead row keeps SCB's own spelling,
// so matching, the blocklist and the demo address (slug) are unchanged. A name with any lower-case word is the company's
// own style and is left alone, except that "Aktiebolag" becomes "AB".

import { tidyCommas, trimCommaSpace, dropLgh } from './linear.js';
const LETTERS = /\p{L}+/gu;
const lower = s => s.toLocaleLowerCase('sv');
const title = s => s[0].toLocaleUpperCase('sv') + lower(s.slice(1));
const allCaps = s => !/\p{Ll}/u.test(s) && /\p{Lu}{4}/u.test(s);

const JOINERS = new Set(['I', 'O', 'OCH', 'MED', 'FÖR', 'PÅ', 'AV', 'MM', 'TILL', 'HOS']);
// Three letters or fewer are usually initials or an abbreviation (VVS, SRT, LL) and stay, except plain words like these.
const SHORT_WORDS = new Set(['EL', 'HÅR', 'SAX', 'RÖR', 'SPA', 'BIL', 'BAD', 'NYA', 'DIN', 'BY', 'HUD', 'KYL', 'CO']);

export function displayName(raw) {
  let s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return s;
  s = s.replace(/(^|\s)aktiebolag(et)?(?=\s|$)/giu, '$1AB');
  // VVS is an acronym, always in capitals: "4A Vvs AB" -> "4A VVS AB", "Rasbo Vvs-teknik" -> "Rasbo VVS-teknik" (EW-WALK-TR-b,
  // 4 of 999 pool names). Only that whole word; "Vvsbolaget" and the rest of a mixed-case name stay as written.
  s = s.replace(/(?<!\p{L})vvs(?!\p{L})/giu, 'VVS');
  if (!allCaps(s.replace(/(^|\s)(AB|HB|KB)(?=\s|$)/g, '$1'))) return s;
  return s.replace(LETTERS, (w, at) => {
    if (w === 'AB' || w === 'HB' || w === 'KB') return w;
    // a joiner stands alone between two words: "I GÄVLE" -> "i Gävle", but "M I MÅLERI" and "STUDIO I AB" keep their I
    if (JOINERS.has(w) && /\p{L}{2}[.,]? $/u.test(s.slice(0, at)) && /^ (?!(AB|HB|KB)(\s|$))\p{L}{2}/u.test(s.slice(at + w.length))) return lower(w);
    if (at > 0 && (w === 'MM' || w === 'OCH')) return lower(w);
    if (w === 'S' && /\p{L}['’´]$/u.test(s.slice(0, at))) return 's';                 // "ÖBERG'S" -> "Öberg's"
    if (w.length <= 3 && !SHORT_WORDS.has(w)) return w;
    return title(w);
  });
}

// The street as a map should read it (EW-WALK-TR-b, 2026-12-23): a post box ("Box 4008"), an apartment ("lgh 1102") or a
// floor ("vån 1", "vån. 2", "våning 3", "3 vån", "2 tr", "3 trappor") is no place on a map, so the map query and its title
// leave them out. The address text on the page keeps what the register or the order says. A floor written number-first
// ("2 tr") counts only after the house number ("Storgatan 5, 2 tr"); in "Storgatan 2 tr" the 2 is the house number.
const MAP_DROP = [
  /(?<!\p{L})box\s+\d+(?![\p{L}\d])/giu,
  /(?<!\p{L})l+gh\.?\s*\d+(?![\p{L}\d])/giu,
  /(?<!\p{L})vån(?:ing)?\.?\s*\d+(?![\p{L}\d])/giu,
];
const FLOOR_AFTER = /(?<![\p{L}\d])\d+\s*(?:vån(?:ing)?|tr(?:p|appor?)?)(?!\p{L})\.?/giu;
export function mapStreet(street) {
  let s = String(street ?? '');
  for (const re of MAP_DROP) s = s.replace(re, ' ');
  const house = s.match(/(?<![\p{L}\d])\d+/u);
  if (house) s = s.replace(FLOOR_AFTER, (m, at) => (at > house.index ? ' ' : m));
  // was .replace(/\s*,[\s,]*/g, ', ').replace(/^[\s,]+|[\s,]+$/g, ''): quadratic on long text (EW-REDOS-RELEASE)
  return trimCommaSpace(tidyCommas(s.replace(/\s+/g, ' ')));
}

const STREET_WORDS = new Set(['GATA', 'VÄG', 'GRÄND', 'STIG', 'TORG', 'PLATS', 'ALLÉ', 'BACKE', 'GÅRD', 'VÅN', 'VÄGEN', 'GATAN', 'TORGET']);
export function displayStreet(raw) {
  // An apartment number points at somebody's home door: never on a public page.
  // was .replace(/[\s,]*(?<!\p{L})l+gh\.?\s*\d+/giu, ''): quadratic on long text (EW-REDOS-OLD)
  const s = dropLgh(String(raw ?? '')).replace(/\s+/g, ' ').trim();
  if (s.includes('@')) return '';                              // an invoice robot's address in the street field: show the town only
  if (!allCaps(s) && !/^BOX \d/.test(s)) return s;
  return s.replace(LETTERS, (w, at) => {
    if (w.length === 1) return w === 'T' && s.slice(at - 2, at) === 'S:' ? 't' : w;   // "15 D" stays, "S:T" -> "S:t"
    if (w.length === 2 && /\d ?$/.test(s.slice(0, at))) return w;                     // "25 AJ"
    if (at > 0 && STREET_WORDS.has(w)) return lower(w);                               // "Olof Palmes gata"
    return title(w);
  });
}
