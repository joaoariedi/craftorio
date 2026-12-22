// #690: a code workflow with a Local mode (its `mode` input offers local and remote) lands through push_main, so the
// project's "Push after the merge" (#573, one choice for every workflow of the project) is honoured everywhere:
// a `push_main` step of type push_base, and every `merge: local` transition going to it. A transition that ships
// on its own (`ship:`, release.yaml: it pushes and tags the base itself) is left alone. checkLocalPush(wf) → the
// findings' messages, none for a workflow without a Local mode or without a local merge. scripts/check.js runs it
// on every workflows/*.yaml it loaded (the `workflows` rule).

'use strict';

/** @param {any} wf a loaded workflow (fragments expanded) @returns {string[]} */
function checkLocalPush(wf) {
  const modes = (wf?.inputs?.mode?.enum || []).map(String);
  if (!modes.includes('local') || !modes.includes('remote')) return [];
  const steps = wf.steps || [];
  const merges = steps.flatMap((s) => (s.transitions || []).filter((t) => t.merge === 'local' && !t.ship).map((t) => ({ step: s.id, goto: t.goto })));
  if (!merges.length) return [];
  const push = steps.find((s) => s.id === 'push_main');
  if (!push || push.type !== 'push_base') {
    return ['a Local mode merges into the local base but has no push_main step (type: push_base, fragments/local-merge-pipeline.yaml): add it so Push after the merge is honoured (#690)'];
  }
  return merges.filter((m) => m.goto !== 'push_main')
    .map((m) => `step ${m.step}: its merge: local goes to ${m.goto}, not push_main: Push after the merge would never run (#690)`);
}

module.exports = {
  checkLocalPush,
};
