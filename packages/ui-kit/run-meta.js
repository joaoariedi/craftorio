// What every list shows of a run (#84): its issues (issuesOfRun, issueRefs), its display title
// (runTitle, runLabel, runTitleHtml with the pencil and editRunTitle, the inline rename), its PR
// (runPr, prBadge, askPrStates: the PR states the lists show, read on demand) and the record of
// both from the service (state.runMeta: noteRunMeta, onRunMeta on 'run:meta'). Moved out of app.js;
// its names stay globals (window.runTitle, runTitleHtml, runPrBadge, noteRunMeta, askPrStates for
// the screens). Uses app.js globals ($, esc, state, errMsg, showToast, scheduleRender), RunBadges
// (run-badges.js) and renderRunListsSoon (run-list.js), all read when called, never as it loads.
// The sidebar's run list (#199, moved out of app.js): navRunsList, navRunState and renderNavRuns,
// one card per item with its earlier attempts folded under it (RunAttempts, run-attempts.js).

// The issues a run implements (Backlog; several for a group) and their "#53, #65" label. Runs
// recorded before groups have a single `issue`.
const issuesOfRun = (r) => r?.issues || (r?.issue ? [r.issue] : []);
// #207: a local issue reads "L-<n>", the platform's "#<n>" (roadmap-model.js issueLabel)
const issueRefs = (r) => issuesOfRun(r).map((i) => globalThis.RoadmapModel?.issueLabel?.(i) ?? `#${i.number}`).join(', ');
// The run's display title (#84): the owner's, else its issue or its task's first line, else the
// workflow. r: a run list item ({ runId }) or a window run view ({ id }).
const runMetaOf = (r) => state.runMeta.get(r?.runId || r?.id) || {};
// #806 a workflow's name as the person reads it: its `workflow_names.<id>` text (pt-BR "Escrita de documento" for
// write-doc), else its id
const workflowName = (id) => (id ? globalThis.I18n?.translated?.(`workflow_names.${String(id).replace(/-/g, '_')}`, String(id)) || String(id) : '');
const runTitle = (r) => runMetaOf(r).title || r?.title || RunBadges.defaultTitle(r) || workflowName(r?.workflow) || 'workflow';
const runPr = (r) => runMetaOf(r).pr || r?.pr || null;
// "title · workflow · project" of a run, for toasts, dialogs and tooltips
const runLabel = (r) => {
  const title = runTitle(r);
  const flow = workflowName(r?.workflow);
  return [title, flow && flow !== title ? flow : null, r?.project].filter(Boolean).join(' · ');
};
// Records what the service says of runs (lists, runs:active, run:meta); a PR without its state
// keeps the state already known for the same URL.
function noteRunMeta(list) {
  for (const r of list || []) {
    const id = r?.runId;
    if (!id) continue;
    const cur = state.runMeta.get(id) || {};
    const next = { ...cur };
    if ('title' in r) { next.title = r.title; next.customTitle = r.customTitle || null; }
    if ('pr' in r) next.pr = r.pr && !r.pr.state && cur.pr?.url === r.pr.url && cur.pr.state ? { ...r.pr, ...pickKeys(cur.pr, ['state', 'detail', 'checkedAt']) } : r.pr;
    state.runMeta.set(id, next);
  }
}
const pickKeys = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
function onRunMeta(m) {
  noteRunMeta([m]);
  renderRunListsSoon();
  scheduleRender();
  window.runChatRefreshHead?.();
  window.renderBacklogCards?.();
}
// The PR states the lists show and the service has not read yet (finished runs: on demand, cached
// by the service), one request per run at a time.
const prAsked = new Set();
function askPrStates(list) {
  for (const r of list || []) {
    const id = r?.runId || r?.id;
    const pr = runPr(r);
    if (!pr?.url || pr.state || prAsked.has(id)) continue;
    prAsked.add(id);
    Promise.resolve(api.runPrState?.(id))
      .then((p) => { if (p) onRunMeta({ runId: id, pr: p }); })
      .catch(() => {})
      .finally(() => setTimeout(() => prAsked.delete(id), 60 * 1000));
  }
}
const prBadge = (r, opts) => RunBadges.prBadgeHtml(runPr(r), opts);
// The title with its pencil (shown on hover): a click edits it inline, Enter saves, Esc cancels,
// an empty title goes back to the default. #437: the text ends in "…" where room is short (next to a
// status pill), its whole text in its title.
const PENCIL_SVG = window.Icons.icon('pencil');
function runTitleHtml(r, runId = r?.runId || r?.id) {
  return `<span class="run-title" data-title-run="${esc(runId)}"><span class="run-title-text" data-testid="run-title-text" title="${esc(runTitle(r))}">${esc(runTitle(r))}</span><button type="button" class="icon-btn run-title-edit" data-title-edit title="${t('run_meta.rename_this_run_only_its_display')}">${PENCIL_SVG}</button></span>`;
}
function editRunTitle(btn) {
  const box = btn.closest('[data-title-run]');
  const runId = box.dataset.titleRun;
  const meta = state.runMeta.get(runId) || {};
  const input = document.createElement('input');
  input.className = 'run-title-input';
  input.value = meta.customTitle || box.querySelector('.run-title-text').textContent;
  input.placeholder = t('run_meta.default_title');
  box.replaceChildren(input);
  input.focus({ preventScroll: true });
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const value = input.value.trim();
    input.remove(); // every place draws the title again below
    if (save) {
      try { onRunMeta(await api.setRunTitle(runId, value)); } catch (e) { showToast(t('run_meta.could_not_rename_the_run'), errMsg(e)); }
    }
    $('#run-summary')._html = null; // drawn again even when nothing changed (Esc)
    if ($('#run-screen-title')) $('#run-screen-title')._html = null; // the Run screen's tab row (redesign 2026-11-28)
    window.runChatRefreshHead?.();
    renderRunListsSoon();
    scheduleRender();
  };
  input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
  input.onclick = (e) => e.stopPropagation();
  input.onblur = () => finish(true);
}
// The runs the sidebar lists under Run: in progress, or failed/interrupted/paused (they need attention:
// resume, supervisor, and are otherwise unreachable here), or waiting at a gate. A run that
// finished leaves the list, even when it is the one shown in the top bar.
// #741: a document run (write-doc of a Documents item: runs:active `document`, else DocModel's rule) is never a card
// here while it works or waits: the queue uses the engine's document records for items that need you.
// Failed, interrupted and paused document runs still show. A write-doc run without an item is a common run.
const navRunIsDoc = (v) => !!v?.run && (v.run.document === true || (typeof DocModel === 'object' && !!DocModel?.isDocItemRun?.(v.run)));
// #785: an automatic retrospective that failed or was interrupted is not a card either: nothing to resume, it is a
// note on the Run screen (run-header.js renderRunBanner), not a factory failure among the real runs
const navRunsList = () => [...state.runs.values()].filter((v) => v.run && (['running', 'failed', 'interrupted', 'paused'].includes(v.run.status) || v.approvals.size) && !(navRunIsDoc(v) && (v.run.status === 'running' || v.approvals.size)) && !(v.run.automaticRetrospective && ['failed', 'interrupted'].includes(v.run.status)));
// The Run item's dot (#142): what is in progress across runs, not the run shown in the top bar.
// A gate wins (it needs the owner), then a running run, then a failed/interrupted one still listed.
// #741: document decisions are supplied separately by the queue, so the active list does not count a second card.
function navRunState(list) {
  const waiting = list.filter((v) => v.approvals.size && !navRunIsDoc(v)).length;
  const running = list.filter((v) => v.run.status === 'running').length;
  const failed = list.length - list.filter((v) => v.approvals.size || v.run.status === 'running').length;
  if (waiting) return { status: 'waiting', title: t('app.runs_waiting_for_you', { count: waiting }) };
  if (running) return { status: 'active', title: t('app.runs_in_progress', { count: running }) };
  if (failed) return { status: 'failed', title: t('app.runs_failed_open_to_resume', { count: failed }) };
  return { status: 'idle', title: t('app.no_run_in_progress') };
}

function renderNavRuns() {
  const all = navRunsList();
  const byId = new Map(all.map((v) => [v.run.id, v]));
  // grouped over every run the window knows (a finished latest attempt still folds the run it
  // replaced), then only the groups whose latest attempt is listed are shown
  const known = [...state.runs.values()].filter((v) => v.run);
  const groups = typeof RunAttempts === 'object'
    ? RunAttempts.group(known.map((v) => ({ ...v.run, waiting: v.approvals.size > 0 }))).filter((g) => byId.has(g.run.id)).map((g) => ({ v: byId.get(g.run.id), attempt: g.attempt, earlier: g.earlier }))
    : all.map((v) => ({ v, attempt: 1, earlier: [] }));
  const list = groups.map((g) => g.v);
  askPrStates(list.map((v) => v.run));
  window.RunQueue?.setActive?.(groups);
}

window.runTitle = runTitle;
window.runTitleHtml = runTitleHtml;
window.runPrBadge = prBadge;
window.noteRunMeta = noteRunMeta;
window.askPrStates = askPrStates;
// #245: what the frame (app.js) asks of a run's title, issues and the sidebar's runs, through actions.js
Actions.register('editRunTitle', editRunTitle);
Actions.register('issuesOfRun', issuesOfRun);
Actions.register('noteRunMeta', noteRunMeta);
Actions.register('renderNavRuns', renderNavRuns);
Actions.register('runLabel', runLabel);
