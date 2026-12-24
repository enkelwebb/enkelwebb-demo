// External fetches per invocation (EW-D1-BUDGET, 2026-12-24). Workers Free allows 50 subrequests per invocation; a
// redirect hop counts as one too (developers.cloudflare.com/workers/platform/limits/, dateModified 2026-12-22). D1 is an
// internal service with its own limit (1 000 queries per invocation on Free, a db.batch() counting as one:
// developers.cloudflare.com/d1/platform/limits/, dateModified 2026-12-23), so only fetch() to the outside counts here.
// The Worker counts its own fetch() calls and stops at NET_BUDGET, 10 under the limit for redirect hops. Past it, the
// fetch is refused before it is made (NetBudgetError) and the callers stop and carry the rest to the next tick or click:
// a refused fetch is never read as "no website", "SCB did not answer" or "no mail server", and never as a failed mail.
export const NET_BUDGET = 40;

export class NetBudgetError extends Error {
  constructor(msg = 'för många anrop utåt i en körning (Workers Free: 50); resten tas i nästa körning') { super(msg); this.name = 'NetBudgetError'; }
}
// Our own refusal, or the platform's ("Too many subrequests.") should the count ever be off.
export const isNetLimit = e => !!e && (e instanceof NetBudgetError || e.name === 'NetBudgetError' || /too many subrequests/i.test(String(e.message || e)));

// A counting fetch for one invocation. fetchFn is looked up at call time (tests swap globalThis.fetch).
export function netBudget(max = NET_BUDGET, fetchFn = (...a) => globalThis.fetch(...a)) {
  let used = 0;
  const f = async (...a) => {
    if (used >= max) throw new NetBudgetError();
    used++;
    try { return await fetchFn(...a); }
    catch (e) { if (isNetLimit(e)) { used = max; throw new NetBudgetError(); } throw e; }
  };
  f.left = () => max - used;
  f.used = () => used;
  return f;
}
// The invocation's counting fetch (env.NET, set by the Worker's fetch and scheduled handlers), else plain fetch.
export const netOf = env => (env && env.NET) || ((...a) => globalThis.fetch(...a));
export const netLeft = env => (env && env.NET ? env.NET.left() : Infinity);
