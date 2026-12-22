// @ts-check
// Run attempts (#199): the runs a Retry replaced, folded under the latest attempt, pure (no DOM, no
// files, never changes what it is given). The rule for a list of runs: the sidebar's run list
// (packages/ui-kit/run-meta.js, renderNavRuns) reads it; it loads in node (require) and in the
// renderer (<script>, window.RunAttempts), like roadmap-model.js. It also takes the Runs screen's
// rows (runId), but that screen does not fold them: it is paginated (an attempt and the run it
// replaced may sit on different pages) and already marks each retried run with its Retry badge
// (retryOf, #112). There is no separate run picker any more: the sidebar's list is it.
//
// group(runs) → [{ run, attempt, earlier }]
//   runs: plain run objects, `id` (the sidebar's) or `runId` (the Runs screen's rows), status,
//   workflow, project/projectId, issues ([{ number }] or numbers), startedAt (ms or ISO), and
//   optionally retryOf (the run a roadmap Retry replaced, #112), resumedFrom (#789: the run it resumes) and
//   waiting (true: at a gate).
//   A later run replaces an earlier one when it names it in retryOf (a roadmap Retry) or resumedFrom (a
//   Resume: a paused run continued shows once, under the run that continued it), or when it
//   runs the same non-empty issues with the same workflow in the same project after the earlier one
//   failed or was interrupted (a Retry by hand; a cancelled run was the owner's choice, not replaced).
//   A run waiting at a gate or still running is never folded. One entry per latest attempt, in the
//   order the runs came in; earlier: the replaced runs, newest first; attempt: 1 + how many it
//   replaced (the roadmap card's "attempt n", earlierRuns + 1, #384). Nothing is dropped: every run
//   is either an entry's run or in one entry's earlier.
(function (root) {
  const idOf = (r) => r?.id || r?.runId || null;
  const projectOf = (r) => String(r?.projectId || r?.project?.id || r?.project || '');
  const issuesKey = (r) => (r?.issues || []).map((i) => Number(typeof i === 'object' && i ? i.number : i)).filter(Number.isFinite).sort((a, b) => a - b).join(',');
  const timeOf = (r) => (typeof r?.startedAt === 'number' ? r.startedAt : Date.parse(r?.startedAt)) || 0;
  // a run a later one may replace: not at a gate, not still running
  const foldable = (r) => !r.waiting && r.status !== 'running';
  const sameItem = (a, b) => !!issuesKey(a) && issuesKey(a) === issuesKey(b) && a.workflow === b.workflow && projectOf(a) === projectOf(b);

  /** @param {any[]} runs @returns {{ run: any, attempt: number, earlier: any[] }[]} */
  function group(runs) {
    const list = Array.from(runs || []);
    const byId = new Map(list.map((r) => [idOf(r), r]));
    // oldest first (ties: input order), so a run's predecessor is always resolved before it
    const order = list.map((r, i) => ({ r, i })).sort((a, b) => timeOf(a.r) - timeOf(b.r) || a.i - b.i).map((x) => x.r);
    const prevOf = new Map(); // newer run → the run it replaced
    const replaced = new Set();
    order.forEach((b, k) => {
      const named = b.retryOf || b.resumedFrom ? byId.get(b.retryOf || b.resumedFrom) : null;
      const prev = named && named !== b && timeOf(named) <= timeOf(b)
        ? named
        : order.slice(0, k).reverse().find((a) => ['failed', 'interrupted'].includes(a.status) && sameItem(a, b));
      if (!prev || replaced.has(prev) || !foldable(prev)) return;
      replaced.add(prev);
      prevOf.set(b, prev);
    });
    return list.filter((r) => !replaced.has(r)).map((run) => {
      const earlier = [];
      for (let p = prevOf.get(run); p; p = prevOf.get(p)) earlier.push(p);
      return { run, attempt: earlier.length + 1, earlier };
    });
  }

  const api = { group };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RunAttempts = api;
})(typeof window !== 'undefined' ? window : globalThis);
