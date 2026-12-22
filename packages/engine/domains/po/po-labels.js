// @ts-check
// #162: the Product Owner's estimates written as `complexity:n` labels when the owner puts its plan on the
// roadmap (service/channels/roadmap.js: roadmap:propose for "Add all", roadmap:save for one group). The Assign
// button only opens the Assign dialog (the owner may still cancel it): it writes no label. Each item may carry
// `estimated: [{ issue, complexity }]` (po-size.js sizeGroup); only the issues the item plans are labelled (not
// the ones roadmap:propose left out), and an issue that already has a complexity label keeps it. A simulated
// answer sends no `estimated` (backlog-po.js apply). A local issue is labelled in the workspace at once
// (local-backlog.js), before the first await, so the caller may leave the rest running; a platform issue gets the
// label with gh/glab (the label created first when the repository lacks it: issues.js ensureLabel, with the look
// issues.js triageLabel gives it, the same as a plan's issues get at "Create issues", #833) and the synced
// cache is patched. Best effort: a failure is logged and never blocks the roadmap edit. No exec (simulation-only)
// skips the platform calls.

const backlog = require('../backlog/backlog');
const localBacklog = require('../backlog/local-backlog');
const {
  adapterOf,
  cliTarget,
  ensureLabel,
  runCommand,
  triageLabel,
} = require('../backlog/issues');
const { complexityOf, estimatesOf } = require('./po-size');
const {
  isLocalRef,
  issueKey,
  issueKeyOf,
  keyLabel,
  keyRef,
} = require('@craftorio/shared/roadmap-model');


/** An item's issues by issueKey (#207: "L-<n>" a local issue; issue copies, or keys; `opts`: issueKeyOf's). */
const plannedOf = (item, opts) => new Set((Array.isArray(item?.issues) ? item.issues : []).map((i) => issueKeyOf(i, opts)));

/**
 * The estimates of the items of `stages` ([{ items: [{ issues, estimated }] }]) for the issues each item plans,
 * one per issue (the first wins), without the numbers of `leftOut`. `issues`: the backlog's (synced and local),
 * so a bare number resolves as the roadmap's issueOf does (#207: a project with no repository, its local issue).
 * @param {any[]} stages
 * @param {{ leftOut?: number[], issues?: any[] }} [opts]
 */
function estimatesOfStages(stages, { leftOut = [], issues = [] } = {}) {
  const keyOpts = { issues };
  const skip = new Set((leftOut || []).map((n) => issueKeyOf(n, keyOpts)));
  const list = (stages || []).flatMap((s) => s?.items || []).flatMap((item) => {
    const planned = plannedOf(item, keyOpts);
    return (Array.isArray(item?.estimated) ? item.estimated : []).filter((e) => planned.has(issueKeyOf(e?.issue, keyOpts)) && !skip.has(issueKeyOf(e?.issue, keyOpts)));
  });
  // estimatesOf keeps the last of a repeated issue: reversed, the first wins
  return [...estimatesOf(list.reverse(), issues)].map(([issue, complexity]) => ({ issue, complexity })).reverse();
}

/**
 * Labels each estimated issue of `stages` with its estimate. `issues`: the Backlog's synced ones; `leftOut`: the
 * numbers the roadmap did not plan; `platform`/`repo`/`exec`: where a platform issue's label goes (no exec:
 * platform issues are skipped). Answers the labelled numbers.
 * @param {{ dir: string, projectId: string, stages: any[], leftOut?: number[], issues?: any[], platform?: string | null,
 *   repo?: string | null, exec?: ((cli: string, args: string[]) => Promise<any>) | null }} opts
 * @returns {Promise<number[]>}
 */
async function labelEstimates({ dir, projectId, stages, leftOut = [], issues = [], platform = null, repo = null, exec = null }) {
  // #207: by issueKey: a local issue's estimate never labels the platform's issue with its number
  const synced = new Map((issues || []).filter((i) => !isLocalRef(i)).map((i) => [issueKey(i), i]));
  const locals = (localBacklog.readLocalIssues(dir, projectId) || []).map((i) => ({ ...i, local: true }));
  const local = new Map(locals.map((i) => [issueKey(i), i]));
  const done = [];
  const remote = [];
  for (const { issue: key, complexity } of estimatesOfStages(stages, { leftOut, issues: [...synced.values(), ...locals] })) {
    const label = `complexity:${complexity}`;
    const issue = keyRef(key).number;
    if (local.has(key)) {
      if (complexityOf(local.get(key)) != null) continue;
      try {
        localBacklog.labelLocalIssue(dir, projectId, issue, label);
        done.push(issue);
      } catch (e) { console.error('complexity label:', projectId, keyLabel(key), e.message); }
    } else if (synced.has(key) && complexityOf(synced.get(key)) == null) remote.push({ issue, label });
  }
  const adapter = platform ? adapterOf(platform) : null;
  if (!remote.length || !exec || !adapter || !platform || !repo) return done;
  const target = cliTarget(platform, repo);
  /** @type {string[] | null | undefined} */
  let names;
  for (const { issue, label } of remote) {
    try {
      names = await ensureLabel({ platform, repo, exec, label: triageLabel(label), known: names });
      await runCommand(exec, adapter.issueLabelCommand({ target, n: String(issue), label, add: true }));
      backlog.patchCachedIssue(dir, projectId, issue, (i) => ({ ...i, labels: [...(i.labels || []), { name: label, color: null }] }));
      done.push(issue);
    } catch (e) { console.error('complexity label:', projectId, `#${issue}`, e.message); }
  }
  return done;
}

module.exports = {
  estimatesOfStages,
  labelEstimates,
};
