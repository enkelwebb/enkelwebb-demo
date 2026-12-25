// Nightly lead refill (E7): the 5-minute job keeps the outreach pool full without anyone clicking "Hämta från SCB".
// Pure functions, no network: which ONE step a tick takes, and how the rotation moves on.
// One step per tick keeps every run small (SCB pages are 1000 rows for all of Sweden).
// Order each tick: (1) free website check of new leads, (2) Google website check within the free caps,
// (3) one SCB page, but only while fewer than factor x the next send day's limit wait for a first mail.
// The rotation reads one industry for a whole group of kommuner at once (SCB's list is per industry for the whole
// country, so one pass serves all four home kommuner), home group first, then the reserve group.

import { stockholmParts } from './sendcal.js';

export const REFILL_DEFAULTS = {
  on: true,
  from: '00:00',          // Stockholm time, the night window (inclusive)
  to: '05:00',            // exclusive
  factor: 3,              // stop for the night when waiting first mails >= factor x the next send day's limit
  minTarget: 30,          // ...but never aim lower than this (Christmas pause: the next send day may be far away)
  maxPagesPerNight: 40,   // safety cap on SCB calls per night
  restartDays: 30,        // after the last group, start over this many days later (new companies, new restrictions)
  scbRetryMin: 15,        // a passing SCB failure (no answer, 5xx, unreadable page): try the same page again this much later
  scbMaxFails: 3,         // ...and stop for the night at this many failures in a row
  googleMaxFails: 3,      // a passing Google failure (no answer, 5xx): the next tick tries again; stop for the night at this many in a row
  niches: ['96210', '96220', '43210', '43221', '43341'],
  groups: [
    { '2181': 'Sandviken', '2180': 'Gävle', '1488': 'Trollhättan', '1487': 'Vänersborg' },
    { '1485': 'Uddevalla', '2080': 'Falun', '2081': 'Borlänge', '1489': 'Alingsås', '1494': 'Lidköping',
      '2182': 'Söderhamn', '2184': 'Hudiksvall', '1490': 'Borås', '0380': 'Uppsala' },
  ],
};

export function refillSettings(over = {}) {
  const s = { ...REFILL_DEFAULTS, ...(over || {}) };
  if (!Array.isArray(s.niches) || !s.niches.length) s.niches = REFILL_DEFAULTS.niches;
  if (!Array.isArray(s.groups) || !s.groups.length) s.groups = REFILL_DEFAULTS.groups;
  return s;
}

// Combination number i -> { group, sni, kommuner }. Group-major: all niches for the home group, then the reserve.
export function combo(i, s) {
  const n = s.niches.length, total = n * s.groups.length;
  if (!(i >= 0 && i < total)) return null;
  return { group: Math.floor(i / n), sni: String(s.niches[i % n]), kommuner: s.groups[Math.floor(i / n)] };
}
export const comboCount = s => s.niches.length * s.groups.length;

export const inWindow = (time, s) => (s.from <= s.to ? time >= s.from && time < s.to : time >= s.from || time < s.to);

// state = { pos, cursor, doneAt, night, pages, added, verified, google, googleStop, googleFails, googleError, stop, scbFails, scbRetryAt, scbError }
export function freshState() { return { pos: 0, cursor: null, doneAt: null, night: null, pages: 0, added: 0, verified: 0, google: 0, googleStop: null, googleFails: 0, googleError: null, stop: null, scbFails: 0, scbRetryAt: null, scbError: null }; }

// A new night resets the night counters (not the rotation).
export function startNight(state, date) {
  const st = { ...freshState(), ...(state || {}) };
  if (st.night === date) return st;
  return { ...st, night: date, pages: 0, added: 0, verified: 0, google: 0, googleStop: null, googleFails: 0, googleError: null, stop: null, scbFails: 0, scbRetryAt: null, scbError: null };
}

// A Google step that threw. A passing failure (err.retry: no answer, 5xx) leaves Google on, so the next tick tries again;
// anything else, or googleMaxFails in a row, stops Google for the night (SCB goes on). (EW-BUILD-TWIN, 2026-12-26)
export function afterGoogleError(state, err, s) {
  const msg = String((err && err.message) || err).slice(0, 200);
  const fails = (state.googleFails || 0) + 1;
  if (!(err && err.retry) || fails >= s.googleMaxFails) return { ...state, googleFails: fails, googleError: msg, googleStop: msg };
  return { ...state, googleFails: fails, googleError: msg };
}

// What to do this tick. facts = { time, date, now (ms), waiting, target, unverified, googleTodo, googleOn, scbOn }
export function nextAction(state, facts, s) {
  if (!s.on) return { action: 'idle', why: 'avstängd' };
  if (!inWindow(facts.time, s)) return { action: 'idle', why: 'utanför nattfönstret' };
  if (facts.unverified > 0) return { action: 'verify' };
  if (facts.googleOn && facts.googleTodo > 0 && !state.googleStop) return { action: 'google' };
  if (!facts.scbOn) return { action: 'idle', why: 'SCB-nyckel saknas' };
  if (facts.waiting >= facts.target) return { action: 'idle', why: `${facts.waiting} väntar på första mejlet (mål ${facts.target})` };
  if (state.pages >= s.maxPagesPerNight) return { action: 'idle', why: `nattens tak på ${s.maxPagesPerNight} SCB-sidor` };
  if (state.stop) return { action: 'idle', why: state.stop };
  if (state.scbRetryAt && facts.now < Date.parse(state.scbRetryAt)) {
    return { action: 'idle', why: `SCB svarade inte som det skulle, försöker igen kl ${stockholmParts(new Date(state.scbRetryAt)).time}` };
  }
  if (state.doneAt) {
    const days = (Date.parse(facts.date) - Date.parse(state.doneAt)) / 864e5;
    if (days < s.restartDays) return { action: 'idle', why: `alla branscher och kommuner hämtade ${state.doneAt}; börjar om om ${Math.ceil(s.restartDays - days)} dagar` };
  }
  return { action: 'scb' };
}

// Waiting target: factor x the next send day's limit, at least minTarget.
export const target = (nextLimit, s) => Math.max(s.minTarget, s.factor * Math.max(0, nextLimit || 0));

// After an SCB page: same combo with the next cursor, or the next combo; past the last one = done until restartDays.
export function afterPage(state, page, facts, s) {
  const st = { ...state, pages: state.pages + 1, added: state.added + (page.added || 0), scbFails: 0, scbRetryAt: null, scbError: null };
  if (state.doneAt) { st.doneAt = null; st.pos = 0; st.cursor = null; }   // restart of the rotation
  if (page.hasMore && page.nextCursor != null) return { ...st, cursor: page.nextCursor };
  const pos = (state.doneAt ? 0 : state.pos) + 1;
  if (pos >= comboCount(s)) return { ...st, pos: 0, cursor: null, doneAt: facts.date };
  return { ...st, pos, cursor: null };
}

// After a failed SCB page. A passing failure (err.retry) keeps pos and cursor and waits scbRetryMin; key and request
// errors, or the scbMaxFails-th failure in a row, stop for the night (the next night tries again).
export function afterScbError(state, err, nowMs, s) {
  const msg = 'SCB: ' + String((err && err.message) || err).slice(0, 200);
  const fails = (state.scbFails || 0) + 1;
  if (!(err && err.retry) || fails >= s.scbMaxFails) return { ...state, scbFails: fails, scbRetryAt: null, scbError: msg, stop: msg };
  return { ...state, scbFails: fails, scbRetryAt: new Date(nowMs + s.scbRetryMin * 60000).toISOString(), scbError: msg };
}
