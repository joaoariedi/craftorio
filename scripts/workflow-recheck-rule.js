// #671 (owner, 2026-12-11): after the developer resolves a merge conflict, every workflow checks the result again
// before the merge: both sides passed alone, only their combination is new. checkRecheckAfterResolve(wf) walks a
// loaded workflow (fragments expanded) from its `resolve_merge` step as the engine would, the transition taken being
// the first whose `when` holds, every step answering green (GREEN) and the owner approving any gate on the way, for
// a resolution that only combines both sides and for one that changes behaviour. A walk that reaches a local merge
// (or push_main) without the `suite` step is a finding. A workflow with no resolve_merge or no Local mode gives none.
// scripts/check.js runs it on every workflows/*.yaml it loaded (the `workflows` rule); walk and GREEN are what
// packages/engine/test/workflow/recheck-after-resolve-671.test.js drives the bundled workflows with.

'use strict';

const { evalExpr, render } = require('@craftorio/engine/engine/workflow');

let composed = false;
// the filters the domains add to the transitions (security_blockers…), as a run's start installs them
function useFilters() {
  if (composed) return;
  require('@craftorio/engine/domains/run').useRunComposition();
  composed = true;
}

// what any step answers when all is well: a machine step (suite, build, scans), a review (approved, feature's
// parallel one, perf's and refactor's), the test writer, a verification, revert's regression check
const GREEN = {
  status: 'pass', approved: true, verdict: 'approved', tests_status: 'pass', security_findings: [], findings: [],
  results: { reviewer: { verdict: 'approved', findings: [], security_findings: [] } },
  same_behaviour: true, gain_real: true, simpler_structure: true, regression_gone: true, tasks: [],
  build_status: 'success', vulnerabilities: { critical: 0, high: 0, moderate: 0, low: 0 },
};

// a resolution as the developer answers it
const resolution = (behaviourChanged) => ({ resolved: true, blocked: false, summary: 'Resolved.', files_changed: ['src/a.js'], behaviour_changed: behaviourChanged });

const MAX_STEPS = 60;

/**
 * The steps a run walks from `start` until its work merges locally, push_main is reached, a step in `stopAt` is
 * reached, or the run ends. Every step answers GREEN but the ones in `outputs`; a human gate is approved.
 * @param {any} wf a loaded workflow
 * @param {string} start a step id
 * @param {{ inputs: object, outputs?: object, vars?: object, stopAt?: string[] }} opts
 * @returns {{ visited: any[], last: any }} last: the transition that ended the walk (null: none, or stopped)
 */
function walk(wf, start, { inputs, outputs = {}, vars = {}, stopAt = [] }) {
  useFilters();
  const stepOf = (id) => (wf.steps || []).find((s) => s.id === id);
  const ctx = { inputs, vars: { ...vars }, worktree_dir: null, steps: Object.fromEntries(Object.entries(outputs).map(([id, output]) => [id, { output, visits: 1 }])) };
  const visited = [];
  let step = stepOf(start);
  while (step && visited.length < MAX_STEPS) {
    const previous = visited.at(-1)?.id;
    visited.push(step);
    if (visited.length > 1 && (stopAt.includes(step.id) || step.id === 'push_main')) return { visited, last: null };
    const output = outputs[step.id] || GREEN;
    ctx.steps[step.id] = { output, visits: (ctx.steps[step.id]?.visits || 0) + 1 };
    const gate = step.type === 'human_approval';
    const scope = { ...ctx, output, action_error: null, previous_step: previous, approved: gate, rejected: false };
    const tr = (step.transitions || []).find((t) => t.when === undefined || evalExpr(t.when, scope));
    if (!tr || tr.merge || tr.goto === 'end') return { visited, last: tr || null };
    for (const [k, v] of Object.entries(tr.set || {})) ctx.vars[k] = render(String(v), scope);
    step = stepOf(tr.goto);
  }
  return { visited, last: null };
}

const defaultsOf = (wf) => Object.fromEntries(Object.entries(wf.inputs || {}).filter(([, d]) => d?.default !== undefined).map(([k, d]) => [k, d.default]));

/** @param {any} wf a loaded workflow (fragments expanded) @returns {string[]} the findings' messages */
function checkRecheckAfterResolve(wf) {
  const steps = wf?.steps || [];
  if (!steps.some((s) => s.id === 'resolve_merge')) return [];
  const modes = (wf.inputs?.mode?.enum || []).map(String);
  if (modes.length && !modes.includes('local')) return [];
  const inputs = { ...defaultsOf(wf), task: 'x', base_branch: 'main', mode: 'local', e2e_tests: 'off' };
  const findings = [];
  for (const behaviourChanged of [false, true]) {
    const w = walk(wf, 'resolve_merge', { inputs, outputs: { resolve_merge: resolution(behaviourChanged) } });
    const lands = w.last?.merge === 'local' || w.visited.at(-1)?.id === 'push_main';
    if (!lands || w.visited.some((s) => s.id === 'suite')) continue;
    const route = w.visited.map((s) => s.id).join(' > ');
    findings.push(`a resolved merge conflict${behaviourChanged ? ' that changed behaviour' : ''} reaches the merge without the suite (${route}): go to the suite step first (#671)`);
  }
  return findings;
}

module.exports = {
  checkRecheckAfterResolve,
  GREEN,
  walk,
};
