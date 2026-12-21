// Company names and streets the way a person writes them (Atlas W4, 2026-12-21).
// SCB's register gives every street and about one name in seven in capitals ("CONNYS FRISERSALONG AKTIEBOLAG",
// "OLOF PALMES GATA 18"). Used only where a demo page or a first mail is made: the lead row keeps SCB's own spelling,
// so matching, the blocklist and the demo address (slug) are unchanged. A name with any lower-case word is the company's
// own style and is left alone, except that "Aktiebolag" becomes "AB".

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

const STREET_WORDS = new Set(['GATA', 'VÄG', 'GRÄND', 'STIG', 'TORG', 'PLATS', 'ALLÉ', 'BACKE', 'GÅRD', 'VÅN', 'VÄGEN', 'GATAN', 'TORGET']);
export function displayStreet(raw) {
  // An apartment number points at somebody's home door: never on a public page.
  const s = String(raw ?? '').replace(/[\s,]*(?<!\p{L})l+gh\.?\s*\d+/giu, '').replace(/\s+/g, ' ').trim();
  if (s.includes('@')) return '';                              // an invoice robot's address in the street field: show the town only
  if (!allCaps(s) && !/^BOX \d/.test(s)) return s;
  return s.replace(LETTERS, (w, at) => {
    if (w.length === 1) return w === 'T' && s.slice(at - 2, at) === 'S:' ? 't' : w;   // "15 D" stays, "S:T" -> "S:t"
    if (w.length === 2 && /\d ?$/.test(s.slice(0, at))) return w;                     // "25 AJ"
    if (at > 0 && STREET_WORDS.has(w)) return lower(w);                               // "Olof Palmes gata"
    return title(w);
  });
}
