// @ts-check
// When the automatic retrospectives are evaluated (#983): never by going through the recorded runs every minute. The
// channel that owns them (channels/nightwatch.js) calls `check()` once a minute and as things change (a run ended, a
// setting saved, a proposal applied or dismissed); it evaluates only when
// - a run ended since the last evaluation (`check({ ended: true })`, or the index's spendRevision, which also grows for
//   a run another process recorded), or the engine has just started;
// - findings wait and something that could let one start changed (`conditions`): the mode, the caps, the budgets, the
//   prices, the time zone, the provider, the day or the month, the Night watch, the daily cap's room, the reservations,
//   the proposals still open;
// - a run whose log could not be read can be read now, or a start that failed is due again (RETRY_MS, doubled each time).
// Otherwise it reads settings.json, the watch's file and the inbox: nothing that grows with the recorded runs.
// What changes during an evaluation is noticed by the next check: the conditions kept are those of before it.

const path = require('path');
const { nightWatch } = require('../domains/oracle/oracle-actions');
const {
  readRetrospectiveScan,
  waitingRetrospectives,
} = require('../domains/agents/learnings-inbox');
const { retrospectiveLogs } = require('../domains/night/retrospective-evidence');
const { dayKey } = require('../domains/usage/budget');
const {
  readSettings,
  storeFor,
} = require('../domains/workspace');
const { named } = require('../engine/blocking');

const RETRY_MS = 60e3;
const RETRY_MAX_MS = 16 * RETRY_MS;

/** Whether a run's reduced log (retrospectiveLogs.history) has its start and its end. @param {{ type: string }[]} events */
const isWhole = (events) => ['workflow.started', 'workflow.finished'].every((type) => events.some((event) => event.type === type));

/** Whether findings wait, and in one text all that could let one start. @param {any} ws @param {boolean} watching */
function conditions(ws, watching) {
  const { retrospectives, budgets, budget, prices, timeZone, orchestratorProvider } = readSettings(ws);
  const { waits, holds } = waitingRetrospectives(ws.root, retrospectives);
  const night = nightWatch(ws.oracle || path.join(ws.root, 'oracle'));
  const seen = JSON.stringify([
    retrospectives, budgets, budget, prices, timeZone, orchestratorProvider,
    dayKey(new Date(), timeZone), watching, night.active && night.startedAt, holds,
  ]);
  return { waits, seen };
}

/** @param {any} ws */
async function unreadIsWhole(ws) {
  for (const runId of readRetrospectiveScan(ws.root)?.unreadIds || []) {
    if (isWhole(await retrospectiveLogs.history({ dir: path.join(ws.runs, runId), tools: false }))) return true;
  }
  return false;
}

/**
 * @param {any} ctx the service's context (ws)
 * @param {{ allowed: () => boolean, watching: () => boolean, upkeep: (ws: any) => Promise<void>, evaluate: (ws: any) => Promise<boolean> }} on
 *   allowed: the owner's switch; watching: a watch is active; upkeep: the inbox's own, at every check; evaluate: goes
 *   through the runs that ended and the findings that wait → whether a start failed and is to be tried again
 */
function createRetrospectiveWake(ctx, { allowed, watching, upkeep, evaluate }) {
  const fresh = (/** @type {any} */ ws) => ({ ws, ended: true, revision: null, seen: null, retryAt: Infinity, retryMs: RETRY_MS });
  /** @type {{ ws: any, ended: boolean, revision: number | null, seen: string | null, retryAt: number, retryMs: number }} */
  let last = fresh(null);
  /** @type {Promise<void> | null} */
  let running = null;

  async function checkNow(/** @type {any} */ ws) {
    const now = last;
    await upkeep(ws);
    if (ctx.ws !== ws) return;
    const revision = storeFor(ws.runs)?.spendRevision() ?? null;
    const { waits, seen } = conditions(ws, watching());
    const due = now.ended || revision !== now.revision || (waits && seen !== now.seen) || Date.now() >= now.retryAt || await unreadIsWhole(ws);
    if (!due || ctx.ws !== ws) return;
    Object.assign(now, { ended: false, revision, seen });
    let failed = true;
    try { failed = await evaluate(ws); } finally {
      Object.assign(now, failed
        ? { retryAt: Date.now() + now.retryMs, retryMs: Math.min(now.retryMs * 2, RETRY_MAX_MS) }
        : { retryAt: Infinity, retryMs: RETRY_MS });
    }
  }

  /**
   * Evaluates them if something changed; `ended`: a run that may have findings has just ended.
   * @returns {Promise<void> | null} the check in progress
   */
  return function check({ ended = false } = {}) {
    if (!ctx.ws) return null;
    const { ws } = ctx;
    if (last.ws !== ws) last = fresh(ws);
    if (ended) last.ended = true;
    if (running || !allowed()) return running;
    running = named('retrospective check', () => checkNow(ws))
      .catch((/** @type {Error} */ error) => console.error('Automatic retrospective:', error.message))
      .finally(() => { running = null; });
    return running;
  };
}

module.exports = {
  createRetrospectiveWake,
  isWhole,
};
