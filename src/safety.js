// Outreach safety and volume rules (S4, Oliver's scheduling brief 2026-12-18, part 9 + Atlas's design notes).
// Pure functions over counts; the Worker reads the counts from outreach_events and stores the result in settings.
import { authErrorText } from './linear.js';

export const BOUNCE_MAX = 0.02;     // pause when hard bounces are above 2 % ...
export const BOUNCE_MIN_SENT = 20;  // ... of at least 20 sent mails
export const RAISE_MIN_SENT = 30;   // step up only after at least 30 mails in the last 7 days
export const RAISE_MAX = 0.25;      // never more than +25 % a week after the launch

// counts = { sent, bounce_hard, complaint, auth_error } since the last resume (or the last 30 days).
// Returns null (keep going) or the reason to pause.
export function pauseReason(counts) {
  const sent = counts.sent || 0, hard = counts.bounce_hard || 0;
  if ((counts.complaint || 0) > 0) return 'spamklagomål: undersök innan något mer skickas';
  if ((counts.auth_error || 0) > 0) return 'mejlkontot nekade inloggning eller sändning';
  if (sent >= BOUNCE_MIN_SENT && hard / sent > BOUNCE_MAX) return `för många studsar: ${hard} av ${sent} (${(100 * hard / sent).toFixed(1)} %)`;
  return null;
}

// A send error that means the account itself is wrong (not one bad address): pause at once.
// Was /\b(401|403)\b|auth|unauthori[sz]ed|forbidden|credentials|sender.*not.*(allowed|verified)/i, which backtracks
// quadratically on many 'sender'/'not' (EW-REDOS-USER-REST, 2026-12-25); authErrorText gives the same answer in one pass.
export const isAuthError = msg => authErrorText(String(msg || ''));

// Weekly volume step (run once a week, on the first send day of the week). week = counts for the last 7 days.
// During the launch: launchLevel moves up a quarter of the range (never past the high end).
// After the launch: dailyMax grows at most 25 % (never above maxDaily). Never on a week with a bounce problem,
// a complaint, a pause or too few mails to tell. Returns { change: {...settings to set} | null, why }.
export function weeklyStep(week, settings, inLaunch, maxDaily = 100) {
  const sent = week.sent || 0;
  if (settings.paused || settings.emergencyStop) return { change: null, why: 'pausat' };
  if (sent < RAISE_MIN_SENT) return { change: null, why: `för få mejl för att bedöma (${sent} av ${RAISE_MIN_SENT})` };
  if ((week.complaint || 0) > 0) return { change: null, why: 'klagomål i veckan' };
  if ((week.bounce_hard || 0) / sent >= BOUNCE_MAX) return { change: null, why: 'studsar på 2 % eller mer' };
  if (inLaunch) {
    const lvl = Math.min(1, (Number(settings.launchLevel) || 0) + 0.25);
    return lvl > (Number(settings.launchLevel) || 0) ? { change: { launchLevel: lvl }, why: `inom lanseringens spann: nivå ${lvl}` } : { change: null, why: 'redan högst i spannet' };
  }
  const now = Number(settings.dailyMax) || 0, next = Math.min(maxDaily, Math.floor(now * (1 + RAISE_MAX)));
  return next > now ? { change: { dailyMax: next }, why: `+${next - now} per dag (högst +25 %)` } : { change: null, why: 'redan på taket' };
}

// The numbers Atlas reads every Sunday (part 8), from event rows { kind, step, industry, kommun, day, hour }.
export function summarize(rows) {
  const by = (key) => {
    const out = {};
    for (const r of rows) { const k = r[key] ?? 'okänt'; (out[k] ??= {})[r.kind] = ((out[k] ??= {})[r.kind] || 0) + 1; }
    return out;
  };
  const total = {};
  for (const r of rows) total[r.kind] = (total[r.kind] || 0) + 1;
  const sent = total.sent || 0, rate = k => (sent ? +((total[k] || 0) / sent).toFixed(4) : null);
  return { total, rates: { bounce_hard: rate('bounce_hard'), reply: rate('reply'), decline: rate('decline'), complaint: rate('complaint') },
    byWeekday: by('weekday'), byHour: by('hour'), byIndustry: by('industry'), byKommun: by('kommun'), byStep: by('step') };
}
