// @ts-check
// What the Product Owner's history (product-owner.js runHistory) reads in each past run's log: its merge conflicts and
// whether it hit the context limit or a test's time. Kept while the log stays the same, and read in slices beforehand
// (warmLogs), so that a question never holds the engine's thread (#975).

'use strict';

const fs = require('fs');
const path = require('path');
const { conflictsOf } = require('../project/repo-performance');
const { lightEvents, warmLight } = require('../../engine/run-log');

// Whether a run hit the context limit (the engine's "context limit: ..." logs) or a test step ran out
// of time (a timeout on a step whose id names tests): a split signal for issues of its size (#124).
function limitsOf(/** @type {string} */ runDir) {
  let hitContext = false;
  let hitTestTime = false;
  /** @type {Record<string, any>[]} */
  let events = [];
  try { events = lightEvents(runDir); } catch { /* a run without its log */ }
  for (const e of events) {
    const msg = String(e.message || e.error || '');
    if (e.type === 'log' && /^context limit/i.test(msg)) hitContext = true;
    if (/test/i.test(String(e.stepId || e.step || '')) && /timed? ?out|time budget|ran far longer/i.test(msg)) hitTestTime = true;
  }
  return { hitContext, hitTestTime };
}

const readFacts = (/** @type {string} */ runDir) => ({ conflicts: conflictsOf(runDir), ...limitsOf(runDir) });

/** @type {Map<string, { sig: string, facts: ReturnType<typeof readFacts> }>} run folder → what its log said */
const kept = new Map();

/** A run's { conflicts, hitContext, hitTestTime }. @param {string | null | undefined} runDir */
function logFacts(runDir) {
  if (!runDir) return { conflicts: { count: 0, files: [], messages: [] }, hitContext: false, hitTestTime: false };
  let sig = '-';
  try { const st = fs.statSync(path.join(runDir, 'events.jsonl')); sig = `${st.mtimeMs}:${st.size}`; } catch { /* none */ }
  const hit = kept.get(runDir);
  if (hit?.sig === sig) return hit.facts;
  const facts = readFacts(runDir);
  kept.set(runDir, { sig, facts });
  return facts;
}

/** Reads the logs of `runs` in slices, one after the other, so that logFacts answers from memory. @param {{ runDir?: string | null }[]} runs */
async function warmLogs(runs) {
  for (const { runDir } of runs) {
    if (!runDir || kept.has(runDir)) continue;
    await warmLight(runDir);
    logFacts(runDir);
  }
}

module.exports = {
  logFacts,
  warmLogs,
};
