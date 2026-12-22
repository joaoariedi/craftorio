// The spending budget (#206): an optional cap in US$ per day (the owner's local calendar day,
// settings.timeZone, #273) and per night (the
// Night watch's window, from its start: packages/engine/domains/oracle/oracle-actions.js nightWatch), in settings.json
// (`budget: { dailyUsd, nightlyUsd, raised }`, Settings › Budget). Spending is counted from the runs'
// recorded session costs (live runs included: their sessions so far), real runs only; a session with
// no reported cost (Codex) is priced from its tokens × settings.prices (packages/shared/session-cost.js) and
// the total is marked `estimated`, as is one with a turn of unknown cost (#72).
// The cap stops starts, never runs mid-way or gates: before the roadmap starts an item, `overBudget`
// says whether its estimate (packages/engine/domains/usage/cost-estimate.js) would pass a cap; the roadmap then pauses with
// `pauseMessage` ("Budget reached: $X of $Y today; next stage ≈ $Z"), and the owner picks "Raise for
// today" (`raiseFor`: today's cap becomes what is spent plus the next stage, `raised` for that day
// or that night only) or "Resume anyway" (the roadmap's `budgetWaived`: that roadmap ignores the cap
// until the day or the night ends). The live roadmap's refills check the same cap
// (packages/engine/service/areas/live-roadmap.js). Pure: the service passes the runs and the Night watch state.
// #143: the caps can also be in tokens (`dailyTokens`, `nightlyTokens`: input + output of the real runs'
// sessions, Codex included, the cache left out); a token cap's pause and meter speak in tokens.
// #721: the agents' real turns (the Oracle's, the import's analyses among them, the Product Owner's, the Supervisor
// chat's: their usage.jsonl lines, in no run folder) count too, each at its own time (the service passes them as
// runs: packages/engine/domains/agents/agents-usage.js agentTurnRuns).

const TimeZone = require('../analytics/time-zone');
const I18n = require('@craftorio/shared/i18n');
const { isApprox, sessionCost, sessionTokens } = require('@craftorio/shared/session-cost');

const DEFAULTS = Object.freeze({ dailyUsd: null, nightlyUsd: null, dailyTokens: null, nightlyTokens: null, raised: null });

const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
/** The owner's local calendar day of `d` (YYYY-MM-DD, settings.timeZone, #273; unset: the computer's): the daily budget's period. */
const dayKey = (d = new Date(), timeZone = null) => TimeZone.dayKey(d, timeZone);
const dayStart = (d = new Date(), timeZone = null) => new Date(TimeZone.startOfDay(d, timeZone));
const usd = (n) => `$${round(n).toFixed(2).replace(/\.00$/, '')}`;
// #143: "1.2M tokens" (I18n.formatTokenCost); the engine's messages are English, like the rest of them
const tokensText = (n) => I18n.formatTokenCost(n, 'en');
const amount = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? round(v) : null);
const tokenAmount = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : null);

/** The budget settings, normalized: caps null when unset or 0 (#143: in US$ and/or in tokens). */
function budgetSettings(settings) {
  const b = settings?.budget || {};
  const raised = b.raised && typeof b.raised === 'object' ? b.raised : null;
  return { dailyUsd: amount(b.dailyUsd), nightlyUsd: amount(b.nightlyUsd), dailyTokens: tokenAmount(b.dailyTokens), nightlyTokens: tokenAmount(b.nightlyTokens), raised };
}

/** Whether any cap is set (US$ or tokens). */
const hasCaps = (caps) => !!(caps?.dailyUsd || caps?.nightlyUsd || caps?.dailyTokens || caps?.nightlyTokens);

/** What real runs started at or after `since` cost: { usd, tokens (input + output, #143), estimated, runs }. */
function spentSince(runs, since, { prices = {} } = {}) {
  const from = new Date(since).getTime();
  let total = 0;
  let tokens = 0;
  let estimated = false;
  let count = 0;
  for (const r of runs || []) {
    if (r.mock || !(Date.parse(r.startedAt) >= from)) continue;
    count++;
    for (const s of r.sessions || []) {
      const cost = sessionCost(s, prices);
      if ((!s.cost_usd && cost) || isApprox(s, prices)) estimated = true;
      total += cost || 0;
      tokens += sessionTokens(s).total;
    }
  }
  return { usd: round(total), tokens, estimated, runs: count };
}

/**
 * Today's spending against the caps (`day`), and the night's while the Night watch is on (`night`,
 * null otherwise). `night`: the Night watch state ({ active, startedAt }).
 */
function budgetState({ settings, runs, night = null, now = new Date() }) {
  const b = budgetSettings(settings);
  const prices = settings?.prices || {};
  const today = dayKey(now, settings?.timeZone);
  const raisedDay = b.raised?.day === today ? amount(b.raised.dailyUsd) : null;
  const raisedDayTokens = b.raised?.day === today ? tokenAmount(b.raised.dailyTokens) : null;
  const day = spentSince(runs, dayStart(now, settings?.timeZone), { prices });
  const nightOn = !!(night?.active && night.startedAt);
  const raisedNight = nightOn && b.raised?.night === night.startedAt ? amount(b.raised.nightlyUsd) : null;
  const raisedNightTokens = nightOn && b.raised?.night === night.startedAt ? tokenAmount(b.raised.nightlyTokens) : null;
  const nightSpent = nightOn ? spentSince(runs, night.startedAt, { prices }) : null;
  const cap = (base, raised) => (base ? Math.max(base, raised || 0) : null);
  return {
    day: { key: today, spentUsd: day.usd, limitUsd: cap(b.dailyUsd, raisedDay), spentTokens: day.tokens, limitTokens: cap(b.dailyTokens, raisedDayTokens), raised: !!(raisedDay || raisedDayTokens), estimated: day.estimated },
    night: nightOn ? { since: night.startedAt, spentUsd: nightSpent.usd, limitUsd: cap(b.nightlyUsd, raisedNight), spentTokens: nightSpent.tokens, limitTokens: cap(b.nightlyTokens, raisedNightTokens), raised: !!(raisedNight || raisedNightTokens), estimated: nightSpent.estimated } : null,
  };
}

/**
 * The cap a start of `next` would pass (the night's first, then the day's; a period's US$ cap, then its
 * token cap), or null. `next`: US$ (a number) or { usd, tokens } (#143). A cap already reached stops any
 * start, even one with no estimate (0).
 */
function overBudget(state, next = 0) {
  const nextUsd = typeof next === 'object' && next ? Number(next.usd) || 0 : Number(next) || 0;
  const nextTokens = typeof next === 'object' && next ? Number(next.tokens) || 0 : 0;
  for (const period of ['night', 'day']) {
    const p = state?.[period];
    if (p?.limitUsd && (p.spentUsd >= p.limitUsd || p.spentUsd + nextUsd > p.limitUsd)) return { period, unit: 'usd', spentUsd: p.spentUsd, limitUsd: p.limitUsd, nextUsd: round(nextUsd) };
    if (p?.limitTokens && (p.spentTokens >= p.limitTokens || p.spentTokens + nextTokens > p.limitTokens)) {
      return { period, unit: 'tokens', spentTokens: p.spentTokens, limitTokens: p.limitTokens, nextTokens: Math.round(nextTokens), spentUsd: p.spentUsd, limitUsd: p.limitUsd, nextUsd: round(nextUsd) };
    }
  }
  return null;
}

/**
 * "Budget reached: $38 of $60 today; next stage ≈ $25" (`stage` null: no estimate yet); `stage` is US$
 * or { usd, tokens }: a token cap's message is in tokens (#143).
 */
function pauseMessage(over, stage) {
  const when = over.period === 'night' ? 'tonight' : 'today';
  const inTokens = over.unit === 'tokens';
  const fmt = inTokens ? tokensText : usd;
  const value = stage != null && typeof stage === 'object' ? (inTokens ? stage.tokens : stage.usd) : (inTokens ? null : stage);
  const next = value != null ? `next stage ≈ ${fmt(value)}` : 'next stage: no estimate yet';
  const spent = inTokens ? over.spentTokens : over.spentUsd;
  const limit = inTokens ? over.limitTokens : over.limitUsd;
  return `Budget reached: ${fmt(spent)} of ${fmt(limit)} ${when}; ${next}. Raise for ${over.period === 'night' ? 'tonight' : 'today'}, or resume anyway.`;
}

/**
 * The budget settings after "Raise for today" (or tonight): the period's cap becomes what is spent plus
 * the next stage's estimate, rounded up to the next dollar, for that day (or that night) only; #143: a
 * token cap (`unit: 'tokens'`) becomes the tokens used plus the next stage's tokens.
 */
function raiseFor(settings, { period = 'day', unit = 'usd', spentUsd = 0, nextUsd = 0, spentTokens = 0, nextTokens = 0, night = null, now = new Date() }) {
  const b = budgetSettings(settings);
  const to = unit === 'tokens' ? Math.round((Number(spentTokens) || 0) + (Number(nextTokens) || 0)) + 1 : Math.ceil(round(spentUsd) + round(nextUsd) + 0.001);
  const prefix = period === 'night' ? 'nightly' : 'daily';
  const key = `${prefix}${unit === 'tokens' ? 'Tokens' : 'Usd'}`;
  const [field, value] = period === 'night' ? ['night', night?.startedAt || null] : ['day', dayKey(now, settings?.timeZone)];
  const raised = { ...(b.raised || {}) };
  // a raise of an earlier day (or night) in the other unit must not come back under the new key
  if (raised[field] !== value) delete raised[`${prefix}${unit === 'tokens' ? 'Usd' : 'Tokens'}`];
  Object.assign(raised, { [field]: value, [key]: to });
  return { ...(settings?.budget || {}), raised };
}

/** The period key a "Resume anyway" covers: the night's start while it is on, else today. */
const waiverKey = (state) => (state?.night ? `night:${state.night.since}` : `day:${state.day.key}`);
/** Whether a roadmap's "Resume anyway" still covers now (the same day, or the same night). */
const waived = (roadmap, state) => !!roadmap?.budgetWaived && [`day:${state?.day?.key}`, state?.night ? `night:${state.night.since}` : null].includes(roadmap.budgetWaived);

/** The top bar's line: "$38 / $60 today" (no cap: "$38 today"); the night's while the Night watch is on. */
function meterText(state) {
  const p = state?.night?.limitUsd || state?.night?.limitTokens ? state.night : state?.day;
  if (!p) return '';
  const when = p === state.night ? 'tonight' : 'today';
  // #143: a period capped in tokens only reads in tokens
  if (p.limitTokens && !p.limitUsd) return `${tokensText(p.spentTokens)} / ${tokensText(p.limitTokens)} ${when}`;
  return `${p.estimated ? '≈ ' : ''}${usd(p.spentUsd)}${p.limitUsd ? ` / ${usd(p.limitUsd)}` : ''} ${when}`;
}

module.exports = {
  budgetSettings,
  budgetState,
  dayKey,
  DEFAULTS,
  hasCaps,
  meterText,
  overBudget,
  pauseMessage,
  raiseFor,
  spentSince,
  tokensText,
  waived,
  waiverKey,
};
