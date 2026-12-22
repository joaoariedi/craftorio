// @ts-check
// #161: the head counts the issues prioritized and waiting for the Product Owner (po-queue.js, data-testid="roadmap-po-queue").
// The Roadmap screen (#106; Code & Build › Roadmap since #254, drawn by backlog.js): a project's ordered stages of runs (packages/engine/domains/roadmap/roadmap.js), each stage started
// when the previous one has finished and merged; the bar names the base's known failures (#405, packages/engine/domains/project/base-health.js). A stage's items are lanes (the stage block's
// redesign of 2026-11-27, proposal C; one card per item before it, #282): one group per workflow and ending (lanesHtml), the workflow's stations as columns named once, one row per item (rowHtml).
// A row: its issues' titles (what leads: one issue on up to two lines, several as their count then a line each, linked, #110), one muted line when there is something to say (its
// status when no station says it, #266: Planned, Skipped, "Failed to start"; who works; the fix round; the attempt), its error, an input its start would refuse (#133), then what the owner must do (Move on, Retry / Skip,
// Resume run) | its lane (RunProgress.pipeline: a glyph per station, not reached, not run, the Validated mode's "Your check" gate, sent back, done; the station the run is at is a
// pill that opens the run there; a merged run's last station, Merge or Open PR (#792), is done and names the merged commit, #614) | Progress (backlog-roadmap-meters.js: a ring with
// the estimated percent, then two bars, cost and time, filled to what is spent of the estimate) | the control that opens the row. The open row (panelHtml): cost, time and progress
// (one meter each: the estimate, or the real value against it with a verdict and a bar; the time of a run at work is its live timer; the cost of a run at work follows the live
// channel's backlog:state, #615), the run's summary, "Open run →" (the run chip), the map, the Oracle, the mode toggle with its icons (saved at once on planned and failed items,
// locked while the item runs), the ending badge (#792: how its run ends; #195: its title says when that differs from the default), Simulated, the complexity (the total of its
// issues' `complexity:n` labels), the earlier runs, the chain and the other inputs, the Product Owner's reason (#105), then Edit / move / Remove and the Edit form. The
// other inputs are edited in an Edit form built from the workflow's input definitions (api.listWorkflows, loaded once) by WorkflowInputs (workflow-inputs.js,
// #116: human labels, pills, switches, show_if), with Save / Cancel. The plan is edited too: stages and items up/down or by drag, an issue dragged from one
// item to another, items removed, a stage renamed or given a note. Start (optionally simulated), Pause, Stop, Clear; Retry / Skip on a failed item (#804: a Skip that would resume the roadmap and start work says what starts, and can stay paused: skipDialog, kept-work-dialog.js). A
// stage's head has its number, its name, its state and what its items say in chips (stageChipsHtml), then its estimate; its actions are in its ⋮ menu (#282, #748: ui-kit's Menu, grouped):
// Disable / Enable (#284: skipped while the roadmap runs, dimmed, "Disabled"), Run this stage (#141) | Stop when finished, Stop now | Release after this stage | Move up / down | Show
// the stage on the map (#375), the note | Remove from roadmap; a release block's ⋮ (#210): Open run | Stop (its run going) or Remove from roadmap. A Product Owner proposal (#105, JSON; #405: in a drawer opened from the header) is added or replaces the roadmap as planned (#446: no plain queue). Every edit saves the whole list of stages (api.saveRoadmap); the service keeps each item's runs by id.
// #287: every save sends the roadmap's `updatedAt` the screen read; when the roadmap was written elsewhere since, the service applies only this edit, or
// refuses it (`conflict`): the screen shows the reason and the stored roadmap, the Edit form stays open with the values typed (`kept`), or, when its item is
// gone, those values show in the "Not saved" box (`lost`, roadmap-save-conflict). `changedElsewhere` words what changed for the open form's notice
// (backlog.js staleNotice). "Group by epic" (#138, shown when the backlog has epics) lists the items under their issues' epics, each with its stage and the
// epic's items done. Live roadmap (#164): a box under the last stage with its switch (on only while running: turning it on otherwise asks to start the
// roadmap) and the last refill; `liveBanner` is the banner backlog.js shows on top of every view while it is on. When it finishes (#134): an item's chain (its run's `then`) is a badge, and the Edit form has the ChainPicker (chain-picker.js), mounted by mountChain.
// Cost (#205, #206): each item's open row shows its estimate ("≈ $X", tooltip: how and from how many runs; "no estimate yet" without history), its real cost once it has
// a run, and the Product Owner's Cost step (a badge: the tests, screenshots and grouping it chose); a stage its estimate, in its head. A roadmap the
// budget cap paused offers "Raise for today" and "Resume anyway" (api.roadmapBudget). Time (#215): the estimated time next to the cost ("≈ 1 h 45 min"; a
// stage: its longest item); once the run ends, "$22.21 of ≈ $15.18 ▲ +46%" and "3 h 41 min of ≈ 1 h 45 min" coloured by Estimates.verdict (estimates.js:
// green at or under, amber up to +25%, red above, with an arrow), the difference and the longest step in the tooltip; while it runs, "on track", then amber
// or red once past it. A finished stage shows its real total against its estimate the same way. The header sums them up (#421, #750: roadmap-summary.js stats,
// the numbers band Stages | Left | Forecast | Spent, "—" when unknown) and the view band's "By release" (test ids: roadmap-summary-by-release, its list
// roadmap-summary-releases, one roadmap-summary-release-row per cut line). Inputs (#216): the item's inputs as WorkflowInputs.inputPills ("Unit tests: Run existing").
// What it shows (#217, #268): html()'s `view` ({ epic, showAll, since }, remembered by backlog.js). The Planned | All switch: Planned (showAll off) is the
// open work, every item but the done and skipped ones, a stage with nothing left hidden, and only the latest release (#425); All is every item and release.
// The date range (`since`: last 24 hours by default … Total) filters by an item's last activity (added, its run's start, its run's end): in Planned the open
// items show whatever their date and the range picks the finished items folded under a stage's green "+n done" chip (#267: a click unfolds that stage only,
// remembered per stage id while it has something to fold); in All it filters every item. The header counts "N of M items · last 24 hours"; the epic keeps
// only its items. Stage numbers and edits use the real indexes. Pages (#268): about 15 stages (60 items) at a time, from a little before the current stage (#552: the running one); a "Loading…" row loads the next page
// when it comes near the screen (mounted), "earlier stages" the page above; a change of the view goes back to the first page, a re-read keeps them.
// An item with a run (#194) has its progress in the ring of its Progress cell: the estimated % (RunProgress.estimateProgress over the item's `run` from the service:
// its trail and its workflow's typical step times), coloured by the run's state (running, waiting, failed, done); the step it is at and the run's summary (estimate,
// elapsed and time left, now, gate, run id) are in its open row (progressHtml; #236: a station has the app's hover card of who worked there, so no native title).
// The run's timer (#272, in the time meter since #282): "23:41", gate waits left out, frozen at the end; tick() moves it every second, green within the item's
// time estimate, amber up to 130% of it, red beyond. A run sent back to a step it had done (a fix round) keeps the progress it had earned and says "Review asked for
// fixes · round 2" in the row's line, "Round 2" on its pill: the same run, not a new one. A refused start (#196: kept work, the item that paused the roadmap, an error
// without a run) offers Retry / Skip like a failed run; the bar's "Show the item" scrolls to the item that paused it. Start, Resume and Run this stage list
// the items whose workflow pushes while the default development workflow (#195, DefaultWorkflow) merges locally: switch them to the default, or start anyway.
// Cut lines (#260, #555, docs/features/release.md): "Release here" (a stage's ⋮ menu, the #cut-line-modal dialog of backlog.js) adds a release entry after the
// stage, drawn folded (RoadmapModel.foldReleases) as a dashed line (its run's state and link, ↑ ↓, Rename and Remove while no run is going) then its card,
// planned included. A finished stage hidden by the open-work filter still shows its waiting line, so does the view grouped by epic. Planned: the latest only
// (#425). The stage whose run is in progress is the Current one; the first open stage, when another, shows Next (#552). The header (#269, #750: one card in four bands): the state's dot and pill, then on the right Start / Resume or Pause, Stop (asks first), a ⋮ menu from MENU
// (Simulated in dev mode, Clear, Restore an earlier version…; arrows, Esc) | the numbers | the activity | the view (epic, releases, the date range, Planned |
// All, Group by epic; the count). A pause by an item's failure is the error alert (#270, alerts(): Retry / Skip); other pause notes are activity lines. Ask the Oracle
// (#271): a failed, interrupted, stopped or unstarted card has "Ask the Oracle about this failure" (gate-oracle.js). Undo (#281): each edit's toast has Undo
// (app.js showToast's action; api.undoRoadmap); "Restore an earlier version…" lists the versions kept before each edit.
// Rendered into #bl-list by backlog.js (mode 'roadmap'), which passes `ctx`
// ({ projectId, setData, render, setError, setShowAll, setSince, setEpic, showRoadmap }). Uses app.js globals (esc, state, errMsg, simulationMode, confirmDialog,
// fmtDur, agentLabel, scheduleRender, showToast), run-list.js's (progressAvatar, robotAvatar, PERSON_SVG, ENGINE_SVG), choiceDialog and skipDialog (kept-work-dialog.js), RoadmapModel, RunProgress, StatusPill, DefaultWorkflow and GateOracle.
// load: after views/backlog/backlog-roadmap-meters.js (window.RoadmapMeters as it loads)
/* global api */
(() => {
  // #503: the kit's icons (packages/ui-kit/icons.js), by role
  const kitIcon = (name) => window.Icons.icon(name);
  const ICON = {
    auto: kitIcon('zap'),
    // #269: the bar's Pause and Stop, each in its data-icon element (roadmap-board.feature reads it)
    pause: `<span data-icon="pause" aria-hidden="true">${kitIcon('pause')}</span>`,
    stop: `<span data-icon="stop" aria-hidden="true">${kitIcon('stop')}</span>`,
    validated: kitIcon('eye'),
  };
  // the lanes' line icons: a station's glyph by its state (the owner's gate, sent back, done), a group's workflow, the
  // row's open control
  const LI = {
    back: kitIcon('undo'), done: kitIcon('check'), gate: kitIcon('user'), open: kitIcon('chevron-down'), workflow: kitIcon('flow'),
  };
  // #748: the menus' icons (ui-menu-icon draws them in its fixed column)
  const MI = {
    clear: kitIcon('eraser'), down: kitIcon('arrow-down'), map: kitIcon('map'), note: kitIcon('pencil'), openRun: kitIcon('arrow-right'),
    pause: kitIcon('pause'), power: kitIcon('power'), release: kitIcon('scissors'), remove: kitIcon('trash'), run: kitIcon('play'),
    stop: kitIcon('stop'), up: kitIcon('arrow-up'), versions: kitIcon('history'),
  };
  const COMPLEXITY = /^complexity\s*[:=/-]?\s*(\d+)/i;
  // an item's issues (RoadmapModel.itemIssues: an item stored before #163 is its own one issue)
  const refs = (x) => RoadmapModel.itemIssues(x);
  const keyed = (...a) => (window.I18n?.keyed ? window.I18n.keyed(...a) : a[1]), itemError = (x) => keyed(x?.errorKey, x?.error, x?.errorParams); // #519: roadmap-text.js
  const may = (r, stage, x) => RoadmapModel.allowedActions(r, stage, x); // #349: the model decides the buttons
  const editable = (x) => may(null, null, x).edit.allowed;
  // #237: the stage run on its own (#141), or -1 when there is none or it is over (no unfinished item,
  // or no longer in the roadmap): such a scope is dropped by the engine, a Resume runs the roadmap
  const scopedStage = (r) => RoadmapModel.scopedStage(r);
  const clone = (stages) => JSON.parse(JSON.stringify(stages || []));
  // inputs the Backlog fills itself when the run starts (as backlog.js's skipInput): never edited here
  const skipInput = (k, def) => k === 'task' || k === 'issue' || k === 'issues' || def.type === 'run' || ((def.type || 'string') === 'string' && /path|dir/i.test(k));

  // The workflows' input definitions (file → workflow), loaded once when the Roadmap is first drawn,
  // again for another project: the project's repository workflows are in its list (#485).
  let workflows = null;
  let workflowsOf = null;
  let loading = false;
  function loadWorkflows(rerender, projectId = null) {
    if (projectId !== workflowsOf && !loading) { workflows = null; workflowsOf = projectId; }
    if (workflows || loading) return;
    loading = true;
    api.listWorkflows(projectId ? { projectId } : undefined)
      .then((list) => { workflows = new Map((list || []).filter((w) => !w.error).map((w) => [w.file, w])); rerender?.(); })
      .catch(() => { workflows = new Map(); })
      .finally(() => { loading = false; });
  }
  // #785: the project's run defaults: what the Edit form shows for what the item did not choose
  let runDefaults = null;
  let hintsFor = null;
  function loadHints(rerender, projectId) {
    if (projectId === hintsFor || typeof api.projectInputHints !== 'function') return;
    hintsFor = projectId;
    runDefaults = null;
    if (projectId) WorkflowInputs.hintsOf(projectId).then((h) => { if (hintsFor === projectId) { runDefaults = h?.runDefaults || null; rerender?.(); } }).catch((e) => { if (hintsFor === projectId) hintsFor = null; console.error('roadmap project hints:', e); }); // the next render tries again
  }
  // #630: an item saved under an old workflow name (software-development.yaml, ...) means its alias
  const fileOf = (x) => (!x.workflow || workflows?.has(x.workflow) ? x.workflow : window.DefaultWorkflow?.aliasOf(x.workflow)?.file || x.workflow);
  const wfOf = (x) => WorkflowInputs.localized(workflows?.get(fileOf(x))); // #36: inputs and stations in the interface language, when drawn
  const inputDefs = (x) => wfOf(x)?.inputs || {};

  // #792: how the item's run ends (pr, local, fork, null: it does neither), by the run's own rule; the default's the same way, the project's run defaults over its Feature entry
  const itemEnding = (x) => window.DefaultWorkflow?.runEnding(wfOf(x), WorkflowInputs.resolved(inputDefs(x), x.inputs, runDefaults), fileOf(x) === x.workflow ? null : DefaultWorkflow.aliasOf(x.workflow)) ?? null;
  const defaultNow = (def = window.DefaultWorkflow?.current(), wf = workflows?.get(def?.file)) => (wf ? { ...def, ending: DefaultWorkflow.runEnding(wf, WorkflowInputs.resolved(wf.inputs || {}, {}, { ...def.inputs, ...runDefaults })) } : def);
  const ENDING = { fork: ['backlog_roadmap.ending_fork', 'backlog_roadmap.ending_fork_line', 'backlog_roadmap.ending_default_fork'], local: ['backlog_roadmap.ending_local', 'backlog_roadmap.ending_local_line', 'backlog_roadmap.ending_default_local'], pr: ['backlog_roadmap.ending_pr', 'backlog_roadmap.ending_pr_line', 'backlog_roadmap.ending_default_pr'] };
  const pushesAgainstDefault = (x, def = defaultNow()) => def?.ending === 'local' && fileOf(x) !== def.file && wfOf(x)?.merge === 'remote'; // #195: it pushes (a branch, a PR/MR, CI minutes) while the default merges locally
  const refusedStart = (x) => RoadmapModel.refusedStart(x);
  const retryable = (x, r) => may(r, null, x).retry.allowed; // #196: a failed run or a refused start, never while its run is alive
  // #271: "Ask the Oracle about this failure" on an item whose run failed, was interrupted or stopped, or that could not start; never on a
  // planned (no ended run), running, waiting or done one. The button and what it asks are the gate button's code (gate-oracle.js).
  const RUN_FAILED = new Set(['failed', 'cancelled', 'interrupted']);
  const askable = (x) => x.status === 'failed' || refusedStart(x) || (x.status === 'planned' && RUN_FAILED.has(x.run?.status));
  const askOracleHtml = (x) => (askable(x) && window.GateOracle?.failureButtonHtml ? window.GateOracle.failureButtonHtml(x, 'data-rm-ask-oracle data-testid="roadmap-ask-oracle"') : '');
  // #269: the bar's ⋮ menu (open or not) and its entries: a new action is a line here, the bar stays; #421: its summary's
  // "By release" list; #391: its Pause menu (after this stage, or now) and the "Pausing after stage" badge with its Cancel pause
  let [menuOpen, byReleaseOpen, pauseOpen, simulate, proposalOpen] = /** @type {[boolean, boolean, boolean, boolean | null, boolean]} */ ([false, false, false, null, false]); // #750: Simulated, a ⋮ entry (null: the default); #405: the proposal drawer
  const simulating = (r) => (simulate ?? (!!state.simulationOnly || !!r?.simulated)) && simulationMode();
  const pauseHtml = (r) => `<span class="bl-menu-wrap rm-pause-wrap"><button class="btn sm btn-icon warn-ghost" type="button" data-rm="pause" title="${t('backlog_roadmap.pause_after_this_stage_or_now')}" aria-haspopup="menu" aria-expanded="${pauseOpen}">${ICON.pause}${t('backlog_roadmap.pause')}</button>${pauseOpen ? Menu.menuHtml(RoadmapModel.pauseChoices(r).map((c) => ({ id: `pause-${c.after}`, iconHtml: c.after === 'stage' ? MI.pause : MI.stop, label: c.label, title: c.hint, testid: `roadmap-pause-${c.after === 'stage' ? 'after-stage' : 'now'}`, attrs: `data-rm="pause-${esc(c.after)}"` })), { className: 'rm-menu rm-pause-menu', testid: 'roadmap-pause-menu', label: t('backlog_roadmap.pause_the_roadmap') }) : ''}</span>`; // #748: the shared menu, each hint in its tooltip
  const pausingHtml = (r, at = RoadmapModel.pausingAfterStage(r)) => (at < 0 ? '' : `<span class="badge warn" data-testid="roadmap-pausing-badge">${t('backlog_roadmap.pausing_after_stage')} ${at + 1}</span> <button class="btn sm ghost" type="button" data-rm="cancel-pause" data-testid="roadmap-cancel-pause" title="${t('backlog_roadmap.take_the_pause_back_the_roadmap')}">${t('backlog_roadmap.cancel_pause')}</button>`);
  const MENU = [{ id: 'simulate', label: 'backlog_roadmap.simulated', title: 'backlog_roadmap.simulated_tip', show: (r, acts) => simulationMode() && (acts.start.allowed || acts.resume.allowed), checked: simulating },
    { id: 'clear', label: 'backlog_roadmap.clear', title: 'backlog_roadmap.clear_tip', show: (r) => r.stages.length > 0 },
    { id: 'versions', label: 'backlog_roadmap.restore_an_earlier_version', title: 'backlog_roadmap.restore_an_earlier_version_tip', show: () => true }];
  // the item whose Edit form is open; its "add input" pair is shown; the stage whose note is edited; #287: the values of an Edit
  // form whose save was refused ({ id, inputs, mock }); a refused edit whose item is gone ({ item, reason }), its values shown apart
  let [editing, adding, noteEditing, kept, lost] = /** @type {[any, any, any, Record<string, any> | null, Record<string, any> | null]} */ ([null, false, null, null, null]);
  // #138: the items grouped by their issues' epics instead of by stage (remembered)
  const BY_EPIC_KEY = 'craftorio.roadmapByEpic';
  let byEpic = (() => { try { return localStorage.getItem(BY_EPIC_KEY) === '1'; } catch { return false; } })();

  /** The badges of an issue card: its place in the roadmap ("Roadmap: stage 2") and the release that shipped it (#260, "Released v1.4"). */
  function badge(i) {
    const released = i.released ? `<span class="badge bl-released" data-testid="issue-released" title="${esc(t('backlog_roadmap.shipped_with_the_release_released', { released: i.released }))}">${t('backlog_roadmap.released')} ${esc(i.released)}</span>` : '';
    if (!i.roadmap) return released;
    return `<span class="badge bl-roadmap" data-status="${esc(i.roadmap.status)}" title="${esc(`${i.roadmap.name}: ${i.roadmap.status}`)}">${t('backlog_roadmap.roadmap_stage')} ${i.roadmap.stage}${i.roadmap.status === 'planned' ? '' : ` · ${esc(StatusPill.statusLabel(i.roadmap.status))}`}${i.roadmap.disabled ? t('backlog_roadmap.disabled_2') : ''}</span>${released}`;
  }

  // An id as people read it (#245, display-name.js; `names`: the run's own names for them)
  const readable = (id, names) => (typeof displayName === 'function' ? displayName(id, names) : String(id || ''));

  /** A workflow's short name for its badge ("Local hero", "Software dev", "AI development local hero"); the file is in the tooltip. */
  function shortWorkflow(file) {
    const base = String(file || '').replace(/\.ya?ml$/i, '');
    if (base === 'software-development') return 'Software dev';
    return readable(base.replace(/^software-development-/, ''));
  }

  /** The sum of the item's issues' `complexity:n` labels (null when none has one). */
  function complexity(x, byNumber) {
    const known = refs(x).map((i) => (byNumber.get(i.number)?.labels || [])
      .map((l) => String(l?.name ?? l).match(COMPLEXITY)).find(Boolean)).filter(Boolean).map((m) => Number(m[1]));
    return known.length ? known.reduce((a, c) => a + c, 0) : null;
  }

  // The mode (#282, in the Workflow band): the workflow's enum values as a toggle with their icons,
  // saved at once on an editable item; the same toggle with its buttons off on an item that runs
  // ("locked while it runs") or ran. Next to it, what the chosen mode does.
  // #630: feature's toggle is its `validation` input (WorkflowInputs.modeInput)
  const modeIn = (x) => WorkflowInputs.modeInput(inputDefs(x), x.inputs);
  const modeOf = (x) => String(modeIn(x).value ?? modeIn(x).def?.default ?? '');
  function modeHtml(x, locked) {
    const { def, value: raw } = modeIn(x);
    const values = Array.isArray(def?.enum) ? def.enum.map(String) : raw != null ? [String(raw)] : [];
    if (!values.length) return '';
    const value = String(raw ?? def?.default ?? values[0]);
    // the workflow's labels for its values (`options`, e.g. auto → Automatic; WorkflowInputs, #116)
    const text = (v) => WorkflowInputs.optionLabel(def || {}, v);
    const help = def?.description ? `. ${def.description}` : '';
    const fixed = locked || values.length < 2;
    const running = x.status === 'running' || !!x.waiting;
    const title = fixed ? `${running ? t('backlog_roadmap.mode_locked_while_the_item_runs') : t('backlog_roadmap.mode')} ${text(value)}${help}` : `${t('backlog_roadmap.mode_saved_at_once')}${help}`;
    // the mode's sentence in the input's description ("Automatic: … . Validated: … ."; #36: localized, wfOf): in the toggle's title too, so
    // the open row shows only the lock's words (is-lock)
    const note = running ? t('backlog_roadmap.locked_while_it_runs') : WorkflowInputs.optionHint(def, value);
    return `<div class="rm-wf-row"><span class="seg sm rm-mode-seg${fixed ? ' locked' : ''}" role="group" aria-label="${running ? t('backlog_roadmap.mode_locked_while_the_item_runs') : t('backlog_roadmap.mode_2')}" data-testid="roadmap-mode" title="${esc(title)}">${values.map((v) =>
      `<button type="button" class="rm-mode-${esc(v)}${v === value ? ' active' : ''}" data-mode="${esc(v)}"${fixed ? '' : ` data-rm-mode="${esc(v)}"`} aria-pressed="${v === value}"${fixed ? ' disabled' : ''}>${ICON[v] || ''}${esc(text(v))}</button>`).join('')}</span>${note ? `<span class="rm-mode-note muted${running ? ' is-lock' : ''}">${esc(note)}</span>` : ''}</div>`;
  }

  // what an item spent against its estimate: the meters, the run's timer, a stage's estimate, the Progress cell (backlog-roadmap-meters.js)
  const { RELEASE_STATIONS, artLater, blockState, clock, costMeter, costOf, fillArt, inTokens, meterHtml, mins, money, percentOf, plannedFacts, progressCellHtml, releaseGoing, releaseLineHtml, shortDate, stageCostHtml, tick, timeMeter, tokens, zone } = window.RoadmapMeters;
  // #750: the header's money (its numbers and By release) in the interface's locale, the app's format elsewhere
  const cost = (n) => window.I18n?.formatCost?.(n) ?? money(n);
  // the open row's three meters: cost, time, and the run's progress (0% before it starts); `v`: runView(x)
  const metersHtml = (x, running, v) => `<div class="rm-meters">${costMeter(x, running)}${timeMeter(x, running, v?.clock)}${v ? progressHtml(x, v) : meterHtml('progress', { verdict: 'none', value: '0%', ratio: 0 })}</div>`;
  // #205: the Product Owner's Cost step and what it chose for this item (a badge of the Workflow band)
  function costStepHtml(x) {
    const c = x.cost;
    if (!c) return '';
    const tip = [`Cost: ${c.name}`, Object.entries(c.inputs || {}).map(([k, v]) => `${k}: ${v}`).join(', '), c.grouping, ...(c.notAdjustable || [])].filter(Boolean).join('\n');
    return `<span class="badge rm-cost rm-cost-${Number(c.level) || 3}" title="${esc(tip)}">${esc(c.name)}${c.grouping ? t('backlog_roadmap.grouped') : ''}</span>`;
  }

  // The Product Owner's reason for the group and for the mode (#105): one line, expandable.
  function reasonHtml(x) {
    if (!x.reason && !x.modeReason) return '';
    const head = x.reason ? `<span class="muted">${t('backlog_roadmap.why')}</span> ${esc(x.reason)}` : `<span class="muted">${t('backlog_roadmap.mode')}</span> ${esc(x.modeReason)}`;
    return `<details class="rm-reason small"><summary title="${t('backlog_roadmap.the_product_owner_s_reason_click')}">${head}</summary>
      ${x.reason && x.modeReason ? `<p><span class="muted">${t('backlog_roadmap.mode')}</span> ${esc(x.modeReason)}</p>` : ''}</details>`;
  }

  // The Edit form: the workflow's inputs (but the mode, which has its toggle) drawn by WorkflowInputs
  // (#116: human labels, pills / switches, show_if against the item's mode); inputs the workflow
  // does not define (added with "add input") as text.
  function formHtml(raw) {
    // #287: a refused save keeps what the owner typed, not the stored values
    const x = kept?.id === raw.id ? { ...raw, inputs: /** @type {Record<string, any>} */ (kept).inputs, mock: /** @type {Record<string, any>} */ (kept).mock } : raw;
    const defs = inputDefs(x);
    const key = modeIn(x).key;
    const fields = Object.fromEntries(Object.entries(defs).filter(([k, def]) => k !== key && !skipInput(k, def || {})));
    for (const k of Object.keys(x.inputs || {})) if (k !== key && k !== 'mode' && !defs[k]) fields[k] = {};
    const { values, sources } = WorkflowInputs.resolved(fields, x.inputs, runDefaults); // #785: each value with its source
    const grid = Object.keys(fields).length
      ? WorkflowInputs.formHtml(fields, {
        values, sources, context: modeIn(x).context, autofocus: !adding,
        id: (k) => `rm-f-${x.id}-${k}`, attrs: (k) => `data-rm-field="${esc(k)}"`,
      })
      : `<p class="small muted">${t('backlog_roadmap.this_workflow_has_no_other_inputs')}</p>`;
    const add = adding
      ? `<div class="field rm-add"><label>${t('backlog_roadmap.new_input')}</label><div class="row"><input type="text" data-rm-newname placeholder="${t('backlog_roadmap.name')}" aria-label="${t('backlog_roadmap.new_input_name')}" autofocus /><input type="text" data-rm-newvalue placeholder="${t('backlog_roadmap.value')}" aria-label="${t('backlog_roadmap.new_input_value')}" /></div></div>`
      : `<button class="link-btn small" type="button" data-rm-addinput>${t('backlog_roadmap.add_input')}</button>`;
    // #262: each agent's provider / model / effort for this item's run, folded unless one was changed
    const wfDef = wfOf(x);
    const changed = Object.keys(x.agentOverrides || {}).length;
    const agents = wfDef && window.AgentOverrides
      ? `<details class="rm-agents"${changed ? ' open' : ''}><summary class="small">${t('backlog_roadmap.agents')}${changed ? t('backlog_roadmap.changed_changed_for_this_run', { changed }) : ''}</summary>${AgentOverrides.html(wfDef, { prefix: `rm-ao-${x.id}`, values: x.agentOverrides, hideLegend: true })}</details>`
      : '';
    return `
      <div class="rm-form" role="group" aria-label="${t('backlog_roadmap.edit_the_inputs_of_this_item')}"${WorkflowInputs.scopeAttrs(modeIn(x).context)}>
        ${WorkflowInputs.differHtml(WorkflowInputs.differing(defs, x.inputs, runDefaults), defs)}
        <div class="rm-form-grid wi-grid">${grid}</div>
        ${add}
        ${agents}
        <div class="rm-chain" data-rm-chain="${esc(x.id)}"></div>
        <div class="rm-form-actions">
          <label class="check small sim-only"><input type="checkbox" data-rm-field-mock${x.mock ? ' checked' : ''} /><span>${t('backlog_roadmap.simulation')}</span></label>
          <span class="spacer"></span>
          <button class="btn sm ghost" type="button" data-rm-cancel>${t('common.cancel')}</button>
          <button class="btn sm primary" type="button" data-rm-save>${t('common.save')}</button>
        </div>
      </div>`;
  }

  // ---- the run's progress (#194) ------------------------------------------------------------------------
  const dur = (ms) => (ms == null ? 'unknown' : fmtDur(ms));

  // The estimate of an item's run, from the service's `run` (trail, typical step times) and the
  // workflow's steps in order (api.listWorkflows); null without a run.
  function estimate(x) {
    const run = x.run;
    if (!x.runId || !run) return null;
    const path = (wfOf(x)?.steps || []).map((st) => st.id);
    const est = RunProgress.estimateProgress({ steps: run.progress || [], path, typical: run.stepTimes || {}, status: run.status, startedAt: run.startedAt, keep: true });
    return x.waiting && est.state === 'running' ? { ...est, state: 'waiting' } : est;
  }

  const runClock = (run) => RunProgress.runClock(run); // the run's working time, gate waits left out (#272)
  // what the run chip and the status block's pill say (RoadmapModel)
  const chipStatus = (x) => RoadmapModel.chipStatus(x);
  const pillStatus = (x, est) => RoadmapModel.pillStatus(x, est);

  // What the card says about an item's run (null without one): its estimate, where it is (the group
  // or the step's readable name, #245: the id only in tooltips), its fix round (#272: `round` > 1 while
  // the run is back at a step it had done, `sender`: what sent it back), its working time and who works.
  function runView(x) {
    const est = estimate(x);
    if (!est) return null;
    const run = x.run;
    const last = (run.progress || []).at(-1);
    const groupOf = new Map((run.groups || []).flatMap((g) => (g.steps || []).map((id) => [id, RunProgress.groupName(g.name, t)])));
    const where = est.step ? groupOf.get(est.step) || readable(est.step, run.stepNames) : t('backlog_roadmap.run_starting');
    const whereId = est.step && !groupOf.has(est.step) ? ` (${est.step})` : '';
    const label = { waiting: t('status_pill.status_waiting'), failed: t('backlog_roadmap.failed_at', { where }), stopped: t('backlog_roadmap.stopped_at', { where }), done: t('backlog_roadmap.done_2') }[est.state] || where; // #36
    const round = /** @type {number} */ (est.round) > 1 && est.state !== 'done' ? est.round : 0;
    const sender = round && est.sentBackBy ? groupOf.get(est.sentBackBy) || readable(est.sentBackBy, run.stepNames) : '';
    // who works there: the human at a gate, else the step's first agent (the engine when none yet)
    const first = last?.agents?.[0];
    const human = last?.type === 'human_approval' || est.state === 'waiting';
    const who = human ? t('backlog_roadmap.you_human_gate') : first ? agentLabel(first.agent, run.agentNames) : 'the orchestrator';
    return { est, run, where, whereId, label, round, sender, clock: runClock(run), human, worker: human || !first ? '' : agentLabel(first.agent, run.agentNames), who };
  }

  // The run's progress in the open row: the Progress meter (the estimated percent, the step the run is at, its bar) and the
  // run's summary, folded (#236: what the ring's popover said). No agent here: the stations show who works.
  function progressHtml(x, v) {
    const { est, run, where, label } = v;
    const round = v.round ? `round ${v.round}${v.sender ? ` · fix round after ${v.sender}` : ''}` : '';
    const basis = est.basis === 'history'
      ? t('backlog_roadmap.progress_basis_history', { done: est.done, total: est.total, count: run.history })
      : t('backlog_roadmap.progress_basis_even', { done: est.done, total: est.total });
    const summary = [
      `Estimate: ${est.state === 'done' ? 100 : est.percent}%${est.state === 'done' ? ' (finished)' : ''}`,
      `Elapsed ${dur(est.elapsedMs)}${est.state === 'done' ? '' : ` · about ${dur(est.leftMs)} left`}`,
      v.clock ? `Working time (gate waits left out): ${mins(Math.floor(v.clock.ms / 60000))}` : '',
      round ? `Same run, ${round}` : '',
      `Now: ${label}${v.whereId}${est.state === 'running' || est.state === 'waiting' ? ` (${v.who})` : ''}`,
      // the gate's "What happened" line (#213)
      est.state === 'waiting' && run.gate ? `Gate: ${run.gate}` : '',
      `Run ${x.runId}${run.mock ? ' (simulated)' : ''}`,
    ].filter(Boolean);
    const pct = percentOf(v);
    // beside the percent: the step (the row's pill already says Running, Waiting for you, Failed)
    const step = est.state === 'done' ? '' : est.state === 'failed' || est.state === 'stopped' ? t('backlog_roadmap.run_at', { where }) : where;
    return `${meterHtml('progress', { verdict: est.state, value: `${pct}%`, note: step, noteId: 'roadmap-progress-step', ratio: pct / 100, title: `${label}${v.whereId}` })}
      <details class="rm-reason rm-summary small"><summary data-testid="roadmap-run-summary-toggle">${t('backlog_roadmap.the_run_s_summary')}</summary><div class="rm-run-summary" data-testid="roadmap-run-summary">${summary.map((l) => `<div>${esc(l)}</div>`).join('')}<div class="muted">${esc(t('backlog_roadmap.progress_how', { basis }))}</div></div></details>`;
  }

  // ---- what the owner must do about an item, under its titles ---------------------------------------------
  // Move on past an item whose run waits at a human gate (#395: the gate stays the owner's), Retry / Skip on one that did not
  // finish (#196, a failed run or a refused start; #797: Skip alone on an item that waits for its PR's merge, its run
  // succeeded: nothing to retry), Resume its run that ended without finishing (#288). `r`: the roadmap (which item paused it).
  function ownerActionsHtml(x, r) {
    const [can, again] = [may(r, null, x), retryable(x, r)];
    const moveOn = can.park.allowed ? `<button class="btn sm ghost" type="button" data-rm-item="park" data-testid="roadmap-item-move-on" title="${t('backlog_roadmap.the_next_stage_starts_without_this')}">${t('backlog_roadmap.move_on')}</button>` : '';
    const retry = again ? `<button class="btn sm primary" type="button" data-rm-item="retry" title="${refusedStart(x) ? t('backlog_roadmap.start_it_again_when_an_ended') : t('backlog_roadmap.run_it_again_a_new_run')}">${t('backlog_roadmap.retry')}</button>` : '';
    const skip = can.skip.allowed ? `<button class="btn sm ghost" type="button" data-rm-item="skip" title="${t('backlog_roadmap.count_it_as_finished_the_roadmap')}">${t('backlog_roadmap.skip')}</button>` : '';
    const resume = again && x.runId && ['interrupted', 'failed', 'cancelled'].includes(x.run?.status)
      ? `<button class="btn sm ghost" type="button" data-rm-resume="${esc(x.runId)}" data-testid="roadmap-item-resume" title="${t('backlog_roadmap.resume_its_run_runid_from_a', { runId: esc(x.runId) })}">${t('backlog_roadmap.resume_run')}</button>` : '';
    const allow = x.status === 'planned' && window.RoadmapFiles?.waitsOnFiles(x) && !x.allowSharedFiles ? `<button class="btn sm ghost" type="button" data-rm-item="allow-shared-files" data-testid="roadmap-item-allow-shared-files" title="${esc(t('backlog_roadmap.allow_shared_files_hint'))}">${esc(t('backlog_roadmap.allow_shared_files'))}</button>` : ''; // #381: the owner's override of a same-file wait
    const all = `${moveOn}${retry}${skip}${resume}${allow}`;
    return all ? `<div class="rm-fail-actions">${all}</div>` : '';
  }
  // #381: why a planned item does not start yet (roadmap-schedule.js markWaits: a dependency, a cycle, a link outside the roadmap, a running item on the same expected file, #618: said in plain words)
  const waitHtml = (x) => (x.status === 'planned' && window.RoadmapFiles ? window.RoadmapFiles.waitHtml(x) : '') + filesHtml(x);
  // #640: the item's files after a merge, and the order built again with the free lane (backlog-roadmap-base-files.js)
  const filesHtml = (x) => (x.status === 'planned' && window.RoadmapFiles ? window.RoadmapFiles.itemHtml(x) : '');
  const orderHtml = (r) => (window.RoadmapFiles ? window.RoadmapFiles.orderHtml(r) : '');

  // #797: the PR an item waits for, on the platform (a PR known only by its number has no URL when its project has no repository)
  const prLinkHtml = (x) => (x.pr?.url ? `<a class="link-btn small" href="${esc(x.pr.url)}" target="_blank" rel="noopener" draggable="false" data-testid="roadmap-item-pr-link" title="${t('backlog_roadmap.open_pr')}">${esc(x.pr.number ? `#${x.pr.number}` : t('backlog_roadmap.open_pr'))}</a>` : '');

  // #395: a parked item's line, "Parked at <gate>": it opens the run at its gate (backlog.js: any
  // [data-run]); a run interrupted there (a closed app) is resumed first, as the gate card says
  function parkedHtml(x) {
    if (x.status !== 'parked' || !x.runId) return '';
    const gate = x.parked?.gate || x.run?.gate || 'its gate';
    const interrupted = x.run?.status === 'interrupted';
    const tip = interrupted ? `Its run ${x.runId} was interrupted at this gate: open it and Resume it first, then answer the gate` : `Open the run ${x.runId} at its gate: the gate is still yours to answer`;
    return `<button class="link-btn small rm-parked" type="button" data-testid="roadmap-item-parked" data-run="${esc(x.runId)}" data-workflow="${esc(x.workflowName || '')}" title="${esc(tip)}">${t('backlog_roadmap.parked_at')} ${esc(gate)}${interrupted ? t('backlog_roadmap.resume_its_run_first') : ''}</button>`;
  }
  // #395: the bar's count of the items the roadmap moved past while their runs wait at a gate
  function parkedBadgeHtml(r) {
    const n = r.stages.flatMap((s) => s.items).filter((x) => x.status === 'parked').length;
    return n ? ` <span class="badge warn" data-testid="roadmap-parked-count" title="${t('backlog_roadmap.the_roadmap_moved_on_past_these')}">${n} ${t('backlog_roadmap.parked_at_a_gate')}</span>` : '';
  }

  // ---- the lane (2026-11-27; #282 the pipeline): the workflow's stations, the columns of its group ---------
  // One station per group of the workflow and per step in no group, in the workflow's order (RunProgress.pipeline: fixed
  // stations with a round counter, not the visited trail; the trail stays on the Run screen). A track runs from the row's
  // first station to its last, and each station draws one glyph by its state: not reached a hollow dot, not run a muted dash and
  // one that does not apply a faded column (#168: its card says so, with no would-be agents), the Validated mode's gate the owner's icon in amber (where a validated run will stop, before the run starts too), the one
  // that sent the run back a return arrow, done a green check. The station the run is at is a pill (Running, "Round 2" in a
  // fix round, Waiting for you, Stopped, Failed): the row's status, and a button that opens the run there. Who worked at a
  // station (stationAvatars) shows on hover or focus of its glyph, never always.
  const STATION_ROBOT = { running: 'thinking', waiting: 'waiting', failed: 'error', stopped: 'sleeping' };
  const stationWord = (state) => t({ done: 'backlog_roadmap.station_done', skipped: 'backlog_roadmap.station_not_run', na: 'backlog_roadmap.station_does_not_apply', todo: 'backlog_roadmap.station_not_reached', gate: 'backlog_roadmap.station_waits_for_you', running: 'backlog_roadmap.station_running', waiting: 'backlog_roadmap.station_waiting_for_you', failed: 'backlog_roadmap.station_failed', stopped: 'backlog_roadmap.station_stopped', back: 'backlog_roadmap.station_asked_for_fixes' }[state]);
  const groupsOf = (x, run) => RunProgress.endingGroups(RunProgress.runGroups(run?.groups, wfOf(x)?.groups), itemEnding(x)); // the groups its run recorded (else the workflow's), named after how it ends (#792, #1011)
  function stationsOf(x, v) {
    const wf = wfOf(x);
    const run = v?.run;
    // the workflow as installed; a run of a workflow that is not: what its trail and its groups say (#29: startStep's station leads)
    const steps = wf?.steps?.length ? wf.steps : [...new Map((run?.progress || []).map((e) => [e.step, { id: e.step, type: e.type }])).values()];
    const status = !run || run.status === 'running' || run.status === 'pending' ? 'running' : run.status;
    const list = RunProgress.pipeline({ steps, groups: groupsOf(x, run), mode: modeOf(x) || null, values: x.inputs || null, start: RunProgress.startStep({ steps, inputs: inputDefs(x), values: x.inputs }), progress: run?.progress || [], status, sentBackBy: v?.round ? v.est.sentBackBy : null, merged: run?.mergedCommit || null }); // #614
    // the roadmap knows the gate before the trail says so
    return x.waiting ? list.map((st) => (st.state === 'running' ? { ...st, state: 'waiting' } : st)) : list;
  }
  const avatarHtml = (cls, art, tip, card) => `<span class="rp-av${cls}" data-testid="roadmap-station-agent"${tip ? ` tabindex="0" aria-label="${esc(tip)}"` : ' aria-hidden="true"'}>${art}${card ? `<span class="rp-card" role="tooltip">${card}</span>` : ''}</span>`;
  function stationAvatars(st, x, run) {
    const you = () => avatarHtml(' human', PERSON_SVG, 'You (human gate)', `<span><b>${t('backlog_roadmap.you_human_gate')}</b></span><span class="muted">${t('backlog_roadmap.the_run_waits_here_until_you')}</span>`);
    if (st.state === 'skipped' || st.state === 'na') return ''; // #168: not run or does not apply, nobody would work there
    if (st.gate) return you();
    if (st.agents.length) { // who worked there, as the runs list draws them (the same robots and hover cards; #168: the roadmap's test id)
      const chip = { status: STATION_ROBOT[st.state] ? st.state : 'done' };
      return st.agents.slice(0, 3).map((a) => (typeof progressAvatar === 'function'
        ? progressAvatar(a, chip, run.agentNames, run.workflow, run.stepNames).replace('data-testid="progress-agent"', 'data-testid="roadmap-station-agent"')
        : avatarHtml(a.human ? ' human' : a.provider ? '' : ' engine', a.human ? PERSON_SVG : a.provider ? robotAvatar(a.provider, a.model, STATION_ROBOT[st.state] || 'idle', run.workflow, a.agent) : ENGINE_SVG))).join('');
    }
    if (st.human) return you();
    // not reached yet: the agents the workflow gives its steps (the engine's gear for a step without one)
    const wf = wfOf(x);
    const byId = new Map((wf?.steps || []).map((s) => [s.id, s]));
    const keys = [...new Set(st.steps.flatMap((id) => {
      const s = byId.get(id);
      return !s || s.type === 'human_approval' ? [] : s.agents?.length ? s.agents : s.agent ? [s.agent] : [];
    }))].slice(0, 3);
    if (!keys.length) return avatarHtml(' engine', ENGINE_SVG, 'The orchestrator', `<span><b>${t('backlog_roadmap.the_orchestrator')}</b></span><span class="muted">${t('backlog_roadmap.a_step_the_engine_runs_itself')}</span>`);
    const names = Object.fromEntries(Object.entries(wf.agents || {}).filter(([, a]) => a?.display).map(([k, a]) => [k, a.display]));
    return keys.map((k) => {
      const a = wf.agents?.[k] || {};
      const name = agentLabel(k, names);
      const what = `${a.provider || 'agent'}${a.model ? `/${a.model}` : ''}`;
      return avatarHtml(a.provider ? '' : ' engine', a.provider ? robotAvatar(a.provider, a.model, 'idle', x.workflow, k) : ENGINE_SVG, `${name} · ${what}`, `<span><b>${esc(name)}</b></span><span class="muted">${esc(what)}</span>`);
    }).join('');
  }
  const AT = { running: 'pill-running', waiting: 'rm-pill-waiting', failed: 'pill-failed', stopped: 'pill-idle' }; // the states of the station a run is at, and its pill
  // the localized workflow's names win over run.stepNames recorded in its English (#36, #41): the file as read
  const stationName = (st, x, run) => (st.gate ? t('backlog_roadmap.your_check') : st.grouped ? RunProgress.groupName(st.name, t) : readable(st.name, WorkflowInputs.stepNamesOf(run?.stepNames, workflows?.get(fileOf(x))) || {}));
  // `name`: its column's; `sid`: the row's status id (the pill's data-status); `edge`: first | last (where the track starts and ends)
  function stationHtml(st, x, v, name, sid, edge) {
    const run = v?.run || null;
    const round = 1 < st.round ? t('backlog_roadmap.station_round', { round: st.round }) : '';
    const merged = st.merged ? t('backlog_roadmap.merged_commit', { commit: String(st.merged).slice(0, 7) }) : ''; // #614; #236: in its card and its name, never a native title over the card
    const pillAt = run && AT[st.state];
    const text = pillAt ? (st.state === 'running' && 1 < st.round ? t('backlog_roadmap.pill_round', { round: st.round }) : StatusPill.statusLabel(st.state)) : '';
    // #213: the pill's label may be cut with an ellipsis in a narrow column: its full text in the card (no native title, #236)
    const pillText = text && text.toLowerCase() !== String(stationWord(st.state)).toLowerCase() ? `<span class="muted">${esc(text)}</span>` : '';
    const who = `<span class="rm-st-who" role="tooltip"><b>${esc(name)}</b><span class="muted">${esc(stationWord(st.state))}</span>${pillText}${merged ? `<span class="muted">${esc(merged)}</span>` : ''}${artLater(stationAvatars(st, x, run), `${x.id}|${st.name}`)}</span>`; // #748: the robots' art when the card shows (fillArt)
    let glyph = `<span class="rm-st-glyph" role="img" tabindex="0" aria-label="${esc(`${name}: ${stationWord(st.state)}${round}${merged ? `, ${merged}` : ''}`)}">${LI[st.state] || ''}</span>`;
    if (pillAt) {
      const at = st.gate ? st.host : st; // a click opens the run there (the gate: at the station that holds it)
      glyph = `<button type="button" class="pill ${AT[st.state]} rm-st-pill" data-rm-chip="${esc(at.name)}" data-grouped="${at.grouped ? '1' : ''}" aria-label="${esc(t('backlog_roadmap.open_the_run_at_station', { name, state: stationWord(st.state), round }))}"><span${st.state === 'running' ? ' class="status-dot"' : ''} data-status="${esc(sid)}" data-testid="status-label">${esc(text)}</span></button>`;
    }
    return `<div class="rm-station st-${st.state}${st.gate ? ' gate' : ''}${edge}" data-testid="roadmap-station" data-step="${esc(st.name)}" data-state="${st.state}">${glyph}${who}</div>`;
  }
  // #236: a station's card is placed in the window as it shows (run-list.js placePopover: position fixed, so the group's
  // sideways scroll never clips it), under its glyph or pill
  const placeWho = (e) => {
    const st = e.target?.closest?.('.rm-station');
    const who = fillArt(st?.querySelector(':scope > .rm-st-who')); // #748: the robots' art, once the card shows
    if (who && typeof placePopover === 'function') requestAnimationFrame(() => placePopover(who, st.querySelector('.rm-st-glyph, .rm-st-pill'), { gap: 6 }));
  };
  for (const type of ['mouseover', 'focusin']) document.addEventListener?.(type, placeWho);
  // a row's lane: its stations (`sts`) under its group's columns (`cols`); a column the row has no station for stays empty
  function laneHtml(x, v, sts, cols, sid) {
    if (!sts.length) return `<div class="rm-lane rm-pipe-none small muted"${workflows ? ' data-testid="roadmap-pipeline"' : ''}>${workflows ? t('backlog_roadmap.no_pipeline_to_show_this_workflow') : ''}</div>`;
    const [mine, run] = [new Map(sts.map((st) => [st.key, st])), v?.run || null];
    const [from, to] = [sts[0], sts.at(-1)].map((st) => cols.findIndex((c) => c.key === st.key));
    const cells = cols.map((c, k) => {
      const st = mine.get(c.key);
      return st ? stationHtml(st, x, v, c.name, sid, `${k === from ? ' first' : ''}${k === to ? ' last' : ''}`) : `<div class="rm-station st-none${from < k && k < to ? '' : ' off'}"></div>`;
    }).join('');
    return `<div class="rm-lane" role="group" aria-label="${t('backlog_roadmap.the_workflow_s_pipeline')}" data-testid="roadmap-pipeline"${run ? ` data-rm-progress="${esc(x.runId)}" data-workflow="${esc(run.workflow || x.workflowName || '')}"` : ''}>${cells}</div>`;
  }

  // ---- the open row (2026-11-27): a panel under the row, across its group --------------------------------
  // Left: the three meters (cost, time, progress) and the run's summary, then what opens from here: the run ("Open run →",
  // #266 the run chip: its state and its workflow said to a screen reader only, the row and the group show them), the map
  // (#375), the Oracle on what did not finish (#271), the PR (#797), the Test stage (#702), the parked work (#395), then the PR
  // monitor's card (#809). Right: the mode, the ending badge (#792: how its run ends; #195: its title says when that differs
  // from the default) with Simulated, the complexity, the earlier runs (#384), then "no tests" (#71), the chain (#134), the
  // Product Owner's Cost step (#205) and the other inputs (#216, WorkflowInputs.inputPills). Under both: the merge wait, the
  // Product Owner's reason (#105), Edit / move / Remove and the Edit form. Not drawn (#285): the "Update the app after this"
  // switch of #279 (data-testid="roadmap-update-after"), which the E2E steps assert absent on every row.
  const wfName = (x) => readable(String(x.run?.workflow || fileOf(x) || '').replace(/\.ya?ml$/i, ''));
  const wfFull = (x) => (x.workflowName && x.workflowName !== x.workflow ? `${x.workflowName} (${x.workflow})` : x.workflow);
  function endingHtml(x) {
    const [end, def] = [itemEnding(x), defaultNow()];
    const differs = !!end && !!def?.ending && def.ending !== end; // #195: the badge stands out and its title says so
    const badge = end ? `<span class="badge rm-wf${differs ? ' rm-wf-push' : ''}" data-testid="roadmap-item-ending" data-ending="${end}" title="${esc(`${wfFull(x)}. ${t(ENDING[end][1])}${differs ? ` ${t(ENDING[def.ending][2], { file: def.file })}` : ''}`)}">${end === 'local' ? '' : '<span aria-hidden="true">⇡ </span>'}${t(ENDING[end][0])}</span>` : '';
    return `${badge}${RoadmapModel.isSimulated(x) ? `<span class="badge p-mock">${t('backlog_roadmap.simulated')}</span>` : ''}`;
  }
  // #384: the item's earlier runs (a run resumed, a retry), oldest first: each opens its run (backlog.js: any [data-run]);
  // `runHistory` ({ runId, status }) from the service, else its `runs` without a status
  const earlierOf = (x) => x.runHistory || RoadmapModel.earlierRuns(x).map((runId) => ({ runId, status: null }));
  function runHistoryHtml(x) {
    const entry = (h) => `<button class="link-btn small rm-run-history-entry" type="button" data-testid="roadmap-run-history-entry" data-run="${esc(h.runId)}" data-workflow="${esc(x.workflowName || '')}" title="${esc(t('backlog_roadmap.open_the_earlier_run_runid', { runId: h.runId }))}"><span class="mono">${esc(String(h.runId).slice(9))}</span>${h.status ? ` ${StatusPill.statusPill(h.status)}` : ''}</button>`;
    return earlierOf(x).length ? `<span class="rm-run-history" data-testid="roadmap-run-history">${earlierOf(x).map(entry).join('')}</span>` : '';
  }
  // `e`: the row's entry (rowHtml); `editingNow`: its Edit form is open
  function panelHtml(e, byNumber, r, locked, editingNow) {
    const { x, s, n, v } = e;
    const gate = x.waiting && x.run?.gate ? x.run.gate : '';
    const chip = x.runId ? `<button class="btn sm rm-run-chip" type="button" data-testid="run-chip" data-run="${esc(x.runId)}" data-workflow="${esc(x.workflowName || '')}" title="${esc(t('backlog_roadmap.open_the_run_runid_of_workflow', { runId: x.runId, workflow: x.workflow }))}"><span class="sr-only">${StatusPill.statusPill(chipStatus(x), { title: gate })} ${esc(wfName(x))}</span><span class="rm-open-run">${t('backlog_roadmap.open_run')}</span></button>` : '';
    const map = `<button type="button" class="btn sm ghost rm-map" data-rm-map-item="${esc(x.id)}" data-testid="show-on-map" title="${t('backlog_roadmap.open_the_project_city_with_the')}">${t('backlog_roadmap.show_on_the_map')}</button>`;
    const fact = (label, value, id = '') => (value ? `<dt>${label}</dt><dd${id ? ` data-testid="${id}"` : ''}>${value}</dd>` : '');
    const size = complexity(x, byNumber);
    const meta = `${window.BacklogLive?.testedHtml(x) ?? ''}${x.then ? ChainModel.chainBadgesHtml({ then: x.then }) : ''}${costStepHtml(x)}${WorkflowInputs.inputPills(wfOf(x) || null, x.inputs, { skip: ['mode'] })}`;
    const edit = locked || editingNow ? '' : `<button class="link-btn small" type="button" data-rm-edit title="${t('backlog_roadmap.edit_this_item_s_inputs')}">${t('backlog_roadmap.edit')}</button>`;
    const move = locked ? '' : `<button class="btn sm ghost" type="button" data-rm-move="up" title="${t('backlog_roadmap.earlier_in_the_stage_or_into')}" aria-label="${t('backlog_roadmap.earlier_in_the_stage')}"${n === 0 && s === 0 ? ' disabled' : ''}>${window.Icons.icon('arrow-up')}</button><button class="btn sm ghost" type="button" data-rm-move="down" title="${t('backlog_roadmap.later_in_the_stage_or_into')}" aria-label="${t('backlog_roadmap.later_in_the_stage')}">${window.Icons.icon('arrow-down')}</button><button class="link-btn small" type="button" data-rm-remove title="${t('backlog_roadmap.take_this_item_out_of_the')}">${t('common.remove')}</button>`;
    return `
          <div class="rm-panel-cols">
            <div class="rm-panel-main">
              ${metersHtml(x, x.status === 'running' || !!x.waiting, v)}
              <div class="rm-panel-open">${chip}${map}${askOracleHtml(x)}${prLinkHtml(x)}${window.RoadmapTestStage?.html(x) || ''}${parkedHtml(x)}</div>
              ${window.RoadmapPrCard?.html(x) || ''}
            </div>
            <dl class="rm-facts">${fact(t('backlog_roadmap.mode_2'), modeHtml(x, locked))}${fact(t('backlog_roadmap.ending_label'), endingHtml(x))}${fact(t('backlog_roadmap.complexity'), size != null ? `<span title="${t('backlog_roadmap.the_complexity_is_the_sum_of')}">${size}</span>` : '', 'roadmap-complexity')}${fact(t('backlog_roadmap.earlier_runs'), runHistoryHtml(x))}${fact(t('backlog_roadmap.inputs_label'), meta ? `<div class="rm-meta">${meta}</div>` : '')}</dl>
          </div>
          ${x.pr?.state === 'unknown' ? `<div class="small muted rm-error" data-testid="roadmap-item-merge-wait">${esc(x.pr.detail)}</div>` : ''}${window.RoadmapMergeWait?.stackedHtml(x) ?? ''}
          ${reasonHtml(x)}${window.BacklogIssueType?.fallbackHtml(x) ?? ''}
          ${edit || move ? `<div class="rm-actions">${edit}${move}</div>` : ''}
          ${editingNow ? formHtml(x) : ''}`;
  }

  // ---- a row (2026-11-27; #282 the item card): one roadmap item, its run ----------------------------------
  // The run cell: its issues' titles (one issue: "#n title" on up to two lines; several: their count, then a line each;
  // linked, #110), one muted line only when there is something to say (noteHtml), the item's error (a failed run, a refused
  // start #196: whole in its tooltip and in the open row), then what the owner must do (ownerActionsHtml). Then its lane, its
  // Progress cell and the control that opens the row (openRows: remembered across the redraws; an Edit form opens its row).
  // A row waiting for the owner is tinted amber, a done row is dimmed. `e`: { x, s (its stage's index), n (its place in the
  // stage), v (runView), sts (stationsOf), off (#284: its stage is disabled), badge (grouped by epic: its stage) }.
  const openRows = new Set();
  // #159: a Security item's findings ("<package> <version>", like the Security tab), one small line each, cut with "…".
  // #187: the same label is one line ("×8" when it repeats); past FINDINGS_SHOWN lines the others are drawn hidden behind
  // "Show more (+n)" (openFindings: the rows whose list is open, remembered across the redraws like openRows)
  const openFindings = new Set();
  const FINDINGS_SHOWN = 3;
  const findingsToggleText = (open, lines) => (open ? t('backlog_roadmap.findings_show_less') : t('backlog_roadmap.findings_show_more', { n: lines - FINDINGS_SHOWN }));
  function findingsHtml(x) {
    const counts = new Map();
    for (const f of Array.isArray(x.findings) ? x.findings : []) {
      const label = f.label || f.id;
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    if (!counts.size) return '';
    const open = openFindings.has(x.id);
    const lines = [...counts].map(([label, n], i) => `<li data-testid="roadmap-item-finding" title="${esc(label)}"${!open && FINDINGS_SHOWN <= i ? ' hidden' : ''}>${esc(label)}${1 < n ? ` <span class="rm-finding-count">×${n}</span>` : ''}</li>`);
    const toggle = FINDINGS_SHOWN < lines.length
      ? `<button type="button" class="link-btn small rm-findings-more" data-rm-findings="${esc(x.id)}" data-testid="roadmap-item-findings-toggle" aria-expanded="${open}" draggable="false">${esc(findingsToggleText(open, lines.length))}</button>` : '';
    return `<ul class="rm-findings" data-testid="roadmap-item-findings">${lines.join('')}</ul>${toggle}`;
  }
  // #187: a row's findings unfolded or folded in the page (no redraw, as toggleRow), remembered for the next draws
  function toggleFindings(c, btn) {
    const id = btn.dataset.rmFindings;
    const open = !openFindings.delete(id);
    if (open) openFindings.add(id);
    const lines = Array.from(btn.closest('[data-item]').querySelectorAll('[data-testid="roadmap-item-finding"]'));
    lines.forEach((li, i) => { li.hidden = !open && FINDINGS_SHOWN <= i; });
    btn.setAttribute('aria-expanded', String(open));
    btn.textContent = findingsToggleText(open, lines.length);
  }

  // The row's one muted line: its status when no station says it (Planned, Done, Skipped, "Failed to start", #266: a label, never
  // an id), who works at the station, the fix round (#272: "Review asked for fixes · round 2", the same run), what a gate asks,
  // the attempt when the item ran before (#384: "attempt 2"; its earlier runs are in the open row)
  function noteHtml(e, sid) {
    const { x, v } = e;
    const at = v ? e.sts.find((st) => AT[st.state]) : null;
    const attempt = x.runId ? earlierOf(x).length + 1 : 1;
    const parts = [
      e.badge || '',
      at ? '' : `<span data-status="${esc(sid)}" data-testid="status-label">${esc(StatusPill.statusLabel(sid))}</span>`,
      at && sid !== at.state ? esc(StatusPill.statusLabel(sid)) : '', // what the pill does not say: Interrupted, Cancelled, "Parked at a gate" (#395)
      v?.run.suiteWait ? esc(window.BacklogLive?.slotWaitText(v.run.suiteWait) ?? '') // #645: its turn to test on this computer
        : at?.state === 'running' && !v.round ? esc(t('backlog_roadmap.station_working', { worker: v.worker || t('backlog_roadmap.orchestrator') })) : '',
      v?.round ? `<span data-testid="roadmap-round">${esc(`${v.sender ? `${v.sender} ${stationWord('back')} · ` : ''}${t('backlog_roadmap.round_n', { round: v.round })}`)}</span>` : '',
      x.waiting && v?.run.gate ? esc(v.run.gate) : '',
      1 < attempt ? esc(t('backlog_roadmap.attempt_n', { n: attempt })) : '',
      x.status === 'waiting_merge' ? `<span class="badge" data-testid="run-queue-state" title="${esc(t('run_slots.hint'))}">${esc(t('run_slots.queue_state'))}</span>` : '', // #423: holds no run slot
    ].filter(Boolean);
    return parts.length ? `<div class="rm-note muted">${parts.join(' · ')}</div>` : '';
  }
  function rowHtml(e, cols, byNumber, r) {
    const { x, s, v } = e;
    const status = x.waiting ? 'waiting' : x.status;
    const [locked, refused, issues] = [!editable(x), refusedStart(x), refs(x)];
    const editingNow = !locked && editing === x.id;
    const open = editingNow || openRows.has(x.id);
    const sid = v ? pillStatus(x, v.est) : refused ? 'failed_to_start' : chipStatus(x);
    const owns = issues.map((i) => byNumber?.get(RoadmapModel.isLocalRef(i) ? RoadmapModel.issueKey(i) : i.number)); // #207: L-n
    const titles = issues.map((i, k) => {
      const label = RoadmapModel.issueLabel(i), own = owns[k], name = i.title || (RoadmapModel.isLocalRef(i) ? own?.title : ''), title = name && name !== `#${i.number}` && name !== label ? name : '';
      const text = i.url ? `<a class="rm-title" href="${esc(i.url)}" target="_blank" rel="noopener" draggable="false">${esc(title || t('backlog_roadmap.open_the_issue'))}</a>` : `<span class="rm-title">${esc(title)}</span>`;
      return `<li class="rm-issue"${locked || editingNow ? '' : ` draggable="true" data-drag-issue="${i.number}" data-from="${esc(x.id)}"`} title="${esc(`${label} ${title}`.trim())}"><span class="rm-num mono" data-testid="roadmap-item-issue-id">${esc(label)}</span>${text}${window.BacklogIssueType?.typeChip(own || i) || ''}${window.BacklogOutside?.badge(own || i) || ''}${window.BacklogSimulated?.cardBadge([own]) || ''}</li>`;
    }).join('');
    const count = 1 < issues.length ? `<span class="rm-issues-foot muted" data-testid="roadmap-issues-foot">${plural(issues.length, 'backlog_roadmap.issues_count')}</span>` : '';
    const error = x.error ? `<div class="small rm-error ${x.status === 'failed' || refused ? 'error' : 'muted'}${r.pausedBy === x.id ? ' rm-error-paused' : ''}" title="${esc(itemError(x))}">${esc(itemError(x))}${refused
      ? `<div class="rm-error-hint muted">${t('backlog_roadmap.retry_starts_it_again_when_an')}</div>` : ''}</div>` : '';
    const refusedInputs = x.inputErrors?.length ? t('backlog_roadmap.input_refused', { errors: x.inputErrors.join('; ') }) : ''; // #133: before the start refuses them
    const inputWarning = refusedInputs ? `<div class="small rm-error warn-text" data-testid="roadmap-item-input-warning" title="${esc(refusedInputs)}">${esc(refusedInputs)}</div>` : '';
    // the row carries its status id (E2E steps count the planned, done, running and skipped rows)
    return `
      <div class="rm-item${e.off ? ' rm-item-off' : ''} rm-${esc(status)}" data-testid="roadmap-item" data-status="${esc(status)}" data-item="${esc(x.id)}" data-stage="${s}"${open ? ' data-open' : ''}${locked || editingNow ? '' : ' draggable="true" data-drag-item'}>
        <div class="rm-row">
          <div class="rm-cell-run">${count}<ul class="rm-titles${1 < issues.length ? '' : ' one'}">${titles}</ul>${findingsHtml(x)}${noteHtml(e, sid)}${error}${inputWarning}${waitHtml(x)}${ownerActionsHtml(x, r)}</div>
          ${laneHtml(x, v, e.sts, cols, sid)}
          ${progressCellHtml(x, v)}
          <button type="button" class="rm-open" data-rm-open data-testid="roadmap-item-toggle" aria-expanded="${open}" aria-label="${t('backlog_roadmap.run_details')}" title="${t('backlog_roadmap.run_details')}">${LI.open}</button>
        </div>
        <div class="rm-panel" data-testid="roadmap-item-panel"${open ? '' : ' hidden'}>${panelHtml(e, byNumber, r, locked, editingNow)}</div>
      </div>`;
  }
  // a row opened or closed in the page (as a stage's menu: no redraw, the scroll and the focus stay), remembered for the next draws
  function toggleRow(c, btn) {
    const row = btn.closest('[data-item]');
    if (editing === row.dataset.item) return; // its Edit form keeps it open: Cancel or Save first
    const open = !openRows.delete(row.dataset.item);
    if (open) openRows.add(row.dataset.item);
    btn.setAttribute('aria-expanded', String(open));
    row.toggleAttribute('data-open', open);
    row.querySelector('.rm-panel').hidden = !open;
  }

  // ---- the lanes (2026-11-27): a stage's rows, one group per workflow -------------------------------------
  // The group's key is the workflow, how its run ends (RunProgress.endingGroups) and its stages' names (runGroups); the
  // roadmap's own order of the items is kept inside each group. Its head: the workflow's name, how many runs, the ending.
  // Under it the stations' names, once, then the rows. A group's columns are every station of its rows, in the workflow's
  // order (a mode's gate, a later start step: a row that has no such station leaves the cell empty). The lane block has one
  // width whatever the number of stations, so the Progress column lines up across the groups; a narrow group scrolls sideways.
  function groupHtml(g, byNumber, r) {
    const heads = g.cols.map((c) => `<span title="${esc(c.name)}">${esc(c.name)}</span>`).join('');
    return `
      <section class="rm-group" data-testid="roadmap-workflow" aria-label="${esc(wfName(g.x))}">
        <div class="rm-group-head">${LI.workflow}<span class="rm-wf-name" data-testid="roadmap-workflow-name" title="${esc(wfFull(g.x))}">${esc(wfName(g.x))}</span><span class="muted small">${plural(g.rows.length, 'backlog_roadmap.runs_count')}${g.end ? ` · ${t(ENDING[g.end][0])}` : ''}</span></div>
        <div class="rm-group-scroll"><div class="rm-group-rows">
          <div class="rm-row rm-cols" aria-hidden="true"><span class="rm-cell-run" data-testid="roadmap-run-label">${t('backlog_roadmap.run_label')}</span><div class="rm-lane">${heads}</div><span class="rm-cell-progress">${t('backlog_roadmap.progress_column')}</span><span></span></div>
          ${g.rows.map((e) => rowHtml(e, g.cols, byNumber, r)).join('')}
        </div></div>
      </section>`;
  }
  // `entries`: [{ x, s, n, off?, badge? }] in the order to draw
  function lanesHtml(entries, byNumber, r) {
    const groups = new Map();
    for (const e of entries) {
      e.v = runView(e.x);
      e.sts = stationsOf(e.x, e.v);
      const end = itemEnding(e.x);
      const key = [wfName(e.x), fileOf(e.x) || '', end || '', ...groupsOf(e.x, e.v?.run).map((gr) => gr.name)].join('|'); // by the names the run was drawn with: a run of the workflow's earlier name (#630) or earlier stage names (#1011) has its own group
      const g = groups.get(key) || groups.set(key, { x: e.x, end, cols: [], rows: [] }).get(key);
      let at = -1;
      for (const st of e.sts) {
        const k = g.cols.findIndex((c) => c.key === st.key);
        if (k < 0) g.cols.splice(at += 1, 0, { key: st.key, name: stationName(st, e.x, e.v?.run) }); else at = k;
      }
      g.rows.push(e);
    }
    return [...groups.values()].map((g) => groupHtml(g, byNumber, r)).join('');
  }

  // "Stages 1–2", "Stages 1, 3", "Stage 2" (0-based indexes in)
  function stagesText(list) {
    const n = list.map((s) => s + 1);
    if (n.length === 1) return t('backlog_roadmap.stage_n', { stage: n[0] });
    return t('backlog_roadmap.stages_list', { stages: n.every((x, k) => !k || x === n[k - 1] + 1) ? `${n[0]}–${n[n.length - 1]}` : n.join(', ') });
  }

  // "#240 Agent inboxes (done), #246+#247 (done)": the items a stage's "+n done" chip folds
  const foldedNames = (items) => items.map((x) => {
    const of = refs(x);
    return `${of.length === 1 ? `${RoadmapModel.issueLabel(of[0])} ${of[0].title || ''}`.trim() : of.map(RoadmapModel.issueLabel).join('+')} (${x.status})`;
  }).join(', ');

  // ---- the stage's ⋮ menu (#282): its rarely used actions, out of the head -------------------------------
  // #748: the shared menu (packages/ui-kit/menu.js), grouped; a refused entry stays, aria-disabled, its reason in its
  // tooltip only. Opened and closed in the page, never by a redraw. #284: a finished stage has nothing to hold back.
  let [stageMenu, stageBinding, barBinding] = /** @type {[any, Record<string, any> | null, Record<string, any> | null]} */ ([null, null, null]); // the id of the stage whose menu is open; its Menu.bindMenu; the bar's (bindMenus)
  function stageMenuBody(stage, s, count, r, done) {
    const off = !!stage.disabled;
    const acts = may(r, stage); // with a stage, start is "Run this stage" (#141)
    const e = (id, icon, label, why, attrs, extra = {}) => ({ id, iconHtml: MI[icon], label: t(`backlog_roadmap.${label}`), title: extra.title ?? t(`backlog_roadmap.${label}_tip`), disabledReason: why || '', attrs, ...extra });
    const sep = { divider: true };
    // #136: "Open run" first, one per item with a run (the chip's data-run: backlog.js's openRun opens it), the one waiting
    // for the owner, then a running one, first; named after its issue when there are several. None: no entry, no divider.
    const rank = (x) => (x.waiting ? 0 : x.status === 'running' ? 1 : 2);
    const withRun = (stage.items || []).filter((x) => x.runId).sort((a, b) => rank(a) - rank(b));
    const itemName = (x) => { const of = refs(x); return of.length === 1 ? `${RoadmapModel.issueLabel(of[0])} ${brief(of[0].title || '', 32)}`.trim() : numbers(x); };
    const runs = withRun.map((x) => e('open-run', 'openRun', 'open_run_2', '', `data-run="${esc(x.runId)}" data-workflow="${esc(x.workflowName || '')}"`, {
      label: withRun.length > 1 ? t('backlog_roadmap.open_run_item', { item: itemName(x) }) : t('backlog_roadmap.open_run_2'),
      title: t('backlog_roadmap.open_the_run_runid_of_workflow', { runId: x.runId, workflow: x.workflow }),
      testid: 'roadmap-stage-open-run',
    }));
    return Menu.menuHtml([
      ...runs,
      sep,
      off ? e('enable', 'power', 'enable', '', 'data-rm-toggle-stage data-testid="roadmap-stage-toggle" aria-pressed="true"') : done ? null : e('disable', 'power', 'disable', acts.disable.reason, 'data-rm-toggle-stage data-testid="roadmap-stage-toggle" aria-pressed="false"'),
      e('run', 'run', 'run_this_stage', acts.start.reason, 'data-rm-run-stage'),
      sep,
      done ? null : e('pause', 'pause', 'stop_when_finished', acts.pauseStage.reason, 'data-rm-pause-stage data-testid="roadmap-stage-pause"'),
      done ? null : e('stop', 'stop', 'stop_now', acts.stopStage.reason, 'data-rm-stop-stage data-testid="roadmap-stage-stop"'),
      sep,
      stage.release?.name ? null : e('release', 'release', 'release_after_this_stage', '', 'data-rm-release="add"'),
      sep,
      e('up', 'up', 'move_up', s === 0 ? t('backlog_roadmap.it_is_the_first_stage') : '', 'data-rm-stage="up"'),
      e('down', 'down', 'move_down', s === count - 1 ? t('backlog_roadmap.it_is_the_last_stage') : '', 'data-rm-stage="down"'),
      sep,
      e('map', 'map', 'show_the_stage_on_the_map', '', `data-rm-map-stage="${s}"`, { title: t('backlog_roadmap.colour_each_item_of_this_stage'), testid: 'show-stage-on-map' }), // #375
      e('note', 'note', stage.note ? 'edit_note' : 'add_note', '', 'data-rm-addnote', { title: t('backlog_roadmap.add_note_tip') }),
      sep,
      e('remove', 'remove', 'remove_from_roadmap', acts.removeStage.reason, 'data-rm-remove-stage', { danger: true, testid: 'roadmap-stage-remove' }),
    ], { className: 'rm-stage-menu', label: t('backlog_roadmap.stage_value_actions', { value: s + 1 }) });
  }
  function stageMenuHtml(stage, s, count, r, done) {
    const open = stageMenu === stage.id;
    const button = `<button class="btn sm ghost rm-menu-btn" type="button" data-rm-stage-menu="${esc(stage.id)}" data-testid="roadmap-stage-menu" aria-label="${t('backlog_roadmap.stage_actions')}" title="${t('backlog_roadmap.stage_actions')}" aria-haspopup="menu" aria-expanded="${open}">${window.Icons.icon('more')}</button>`;
    return `<span class="bl-menu-wrap rm-stage-menu-wrap">${button}${open ? stageMenuBody(stage, s, count, r, done) : ''}</span>`;
  }
  // #210: a release block's ⋮, opened and closed as a stage's (its id `release:<version>`, its facts on its button): Open run;
  // while its run goes (checking, at its Ship gate) Stop, never Remove; else "Remove from the roadmap" (its entry, cut line and block).
  // #253: a block placed from a release run with no entry (failed, held) is removed by its version
  /** @param {Record<string, string | undefined>} d the block's ⋮ button's dataset */
  function releaseMenuBody({ rmReleaseMenu: version, releaseRun: run, releaseEntry: entry, releaseStatus: status }) {
    const e = (id, icon, label, title, attrs, extra = {}) => ({ id, iconHtml: MI[icon], label: t(`backlog_roadmap.${label}`), title, testid: `roadmap-release-${id === 'open' ? 'open-run' : id}`, attrs: `data-rm-release-action="${id}" data-rm-release-name="${esc(version)}" ${attrs}`, ...extra });
    const remove = entry ? `data-rm-release-entry="${esc(entry)}"` : `data-rm-release-version="${esc(version)}"`;
    return Menu.menuHtml([run ? e('open', 'openRun', 'open_run_2', t('backlog_roadmap.open_the_release_run_runid', { runId: run }), `data-rm-release-run="${esc(run)}"`) : null, { divider: true },
      releaseGoing(status) ? (run ? e('stop', 'stop', 'stop', t('backlog_roadmap.stop_the_release_run'), `data-rm-release-stop="${esc(run)}"`) : null)
        : e('remove', 'remove', 'remove_from_the_roadmap', entry ? t('backlog_roadmap.the_stages_below_no_longer_wait') : '', remove, { danger: true }),
    ], { className: 'rm-stage-menu rm-release-menu', label: t('backlog_roadmap.release_actions') });
  }
  function releaseMenuHtml(x) {
    if (!x.runId && !x.entry) return ''; // nothing to offer (a shipped release placed by its items' runs, its run deleted)
    const [open, d] = [stageMenu === `release:${x.version}`, { rmReleaseMenu: x.version, releaseRun: x.runId || '', releaseEntry: x.entry || '', releaseStatus: x.status || '' }];
    const button = `<button class="btn sm ghost rm-menu-btn" type="button" data-rm-release-menu="${esc(x.version)}" data-release-run="${esc(d.releaseRun)}" data-release-entry="${esc(d.releaseEntry)}" data-release-status="${esc(d.releaseStatus)}" data-testid="roadmap-release-menu" aria-label="${t('backlog_roadmap.release_actions')}" title="${t('backlog_roadmap.release_actions')}" aria-haspopup="menu" aria-expanded="${open}">${window.Icons.icon('more')}</button>`;
    return `<span class="bl-menu-wrap rm-release-menu-wrap">${button}${open ? releaseMenuBody(d) : ''}</span>`;
  }

  // #697: the Next stage before the running one also says it waits for it (it starts when that one is finished)
  const waitsBadge = (next, current) => (next < current ? `<span class="badge" data-testid="roadmap-stage-waits">${t('backlog_roadmap.waits_for_stage', { stage: current + 1 })}</span>` : '');
  // `scoped`: the index of the stage run on its own (#141), -1 when none; `r`: the roadmap; `shown`: what the view draws of
  // it (visibleStages, pageOf): its `items`, its finished items `folded` under the "+n done" chip (#267; `open`: unfolded, drawn
  // in their place among the rows), `cut`: only its first rows (#268, the rest comes with the next page).
  // The head (2026-11-27), one line: "Stage n", the name, the state, then what its items say, counted, only what is not zero
  // (stageChipsHtml); at the right its estimate and its ⋮ menu ("Show the stage on the map" is an entry). Its note under it.
  // A disabled stage (#284, `stage.disabled`) is skipped while the roadmap runs: still listed in its place, dimmed, with a
  // "Disabled" badge, never the current one.
  // #552: `current` is the stage whose run is in progress (else the first open one), `next` the first
  // open stage when another one runs (its Next badge, no highlight), -1 when none.
  const CHIPS = [['waiting', 'backlog_roadmap.chip_waiting'], ['failed', 'backlog_roadmap.chip_failed'], ['running', 'backlog_roadmap.chip_running']];
  const chipOf = (x) => (x.waiting || x.status === 'waiting_merge' ? 'waiting' : x.status === 'failed' || refusedStart(x) ? 'failed' : x.status);
  function stageChipsHtml(stage) {
    const count = (kind) => stage.items.filter((x) => chipOf(x) === kind).length;
    const chip = (kind, text) => `<span class="rm-chip" data-testid="roadmap-stage-chip" data-chip="${kind}">${esc(text)}</span>`;
    return CHIPS.filter(([kind]) => count(kind)).map(([kind, key]) => chip(kind, plural(count(kind), key))).join('')
      + (count('done') ? chip('done', t('backlog_roadmap.chip_done', { count: count('done'), total: stage.items.length })) : '');
  }
  function stageHtml(stage, s, count, current, byNumber, scoped, r, shown, next = -1) {
    const done = !RoadmapModel.hasUnfinished(stage);
    const off = !!stage.disabled;
    const { items, folded, open, cut = Infinity } = shown;
    const n = folded.length;
    const chip = n && cut >= items.length
      ? `<button type="button" class="rm-done-chip" data-rm-done="${esc(stageKey(stage, s))}" data-testid="roadmap-done-chip" aria-expanded="${open}" aria-label="${t(open ? 'backlog_roadmap.done_items_hide' : 'backlog_roadmap.done_items_show', { count: n, stage: s + 1 })}" title="${esc(foldedNames(folded))}">${open ? t('backlog_roadmap.hide_n', { n }) : `+${n}`} ${t('backlog_roadmap.done')}</button>` : '';
    // the rows in the roadmap's own order, the unfolded finished ones among them
    const drawn = new Set([...items.slice(0, cut), ...(open ? folded.slice(0, Math.max(0, cut - items.length)) : [])]);
    const rows = lanesHtml(stage.items.map((x, k) => ({ x, s, n: k })).filter((e) => drawn.has(e.x)), byNumber, r) + chip;
    const noteOpen = noteEditing != null && noteEditing === stage.id;
    const note = noteOpen
      ? `<input type="text" class="rm-note small" data-rm-note value="${esc(stage.note || '')}" placeholder="${t('backlog_roadmap.why_this_order')}" aria-label="${t('backlog_roadmap.stage_note')}" autofocus />`
      : stage.note ? `<p class="rm-note-text small muted">${esc(stage.note)} <button class="link-btn small" type="button" data-rm-addnote>${t('backlog_roadmap.edit_2')}</button></p>` : '';
    // #368: paused after the current turn (the service's stage.pause): waiting for a turn, or paused since
    const pause = stage.pause ? `<p class="rm-stage-pause small" data-testid="roadmap-stage-pause-state" data-state="${esc(stage.pause.state)}">${esc(RunProgress.pauseLabel(stage.pause))}</p>` : '';
    const stateBadge = s === scoped ? `<span class="badge ${r.state === 'running' ? 'live' : 'warn'}">${r.state === 'running' ? t('backlog_roadmap.running_this_stage_only') : t('backlog_roadmap.this_stage_only_paused')}</span>`
      : s === current ? `<span class="badge live" data-testid="roadmap-stage-current">${t('backlog_roadmap.current')}</span>`
        : s === next ? `<span class="badge" data-testid="roadmap-stage-next">${t('backlog_roadmap.next')}</span>${waitsBadge(next, current)}` : done ? `<span class="badge" data-status="done">${t('backlog_roadmap.done_2')}</span>` : '';
    // #131: the badge turns the stage on (the menu's Enable, toggleStage: saved at once, Undo in its toast); "· Enable" on hover / focus is CSS
    const offBadge = off ? `<button type="button" class="badge warn rm-disabled-badge" data-rm-toggle-stage data-testid="roadmap-stage-disabled" aria-label="${t('backlog_roadmap.enable_stage_n', { stage: s + 1 })}" title="${t('backlog_roadmap.enable_tip')}" data-enable="${t('backlog_roadmap.enable')}"><span class="rm-disabled-icon" aria-hidden="true">${MI.power}</span>${t('backlog_roadmap.disabled')}</button>` : '';
    return `
      <section class="rm-stage${s === current ? ' current' : ''}${s === scoped ? ' scoped' : ''}${done ? ' finished' : ''}${off ? ' disabled' : ''}" data-stage="${s}" data-drop-stage="${s}" data-testid="roadmap-stage"${off ? ' data-disabled="true"' : ''}${s === current ? ' data-current="true"' : ''}>
        <div class="rm-stage-head">
          <span class="muted small">${t('backlog_roadmap.stage')} ${s + 1}</span>
          <input type="text" class="rm-name" data-rm-name value="${esc(stage.name)}" placeholder="${t('backlog_roadmap.name_optional')}" aria-label="${t('backlog_roadmap.stage_name')}" />
          ${offBadge}${stateBadge}${stageChipsHtml(stage)}
          <span class="spacer"></span>${stageCostHtml(stage, done)}
          ${stageMenuHtml(stage, s, count, r, done)}
        </div>
        ${pause}${note}${[window.RoadmapMergeWait?.html(r, s, { byNumber, refs, modeOf })].join('')}
        <div class="rm-items">${rows}</div>
      </section>`;
  }

  // ---- cut lines (#260): "Release here" after a stage, the stages below wait for its release run ----
  // a line's state: [badge tone, label, what it means]
  const RELEASE_STATE = {
    running: ['live', 'release run in progress', 'The whole unit and E2E suites run, then its Ship gate waits for you'],
    held: ['warn', 'on hold', 'Its release run ended without shipping: resume that run from its Ship gate, or Resume the roadmap to check the release again'],
    failed: ['warn', 'release run failed', 'Its release run failed: open it, then Resume the roadmap to check the release again'],
    shipped: ['', 'shipped', 'Pushed and tagged: the stages below run'],
  };
  // `where`: says after which stage it sits (the view grouped by epic shows no stages); `count`: the
  // stages (#555: a release not running nor shipped moves before this stage or after the next, ↑ ↓);
  // `lead`: the index in `leadReleases` of a release with no stage of its own before it (renamed and
  // removed, not moved: the stage before it already has its cut line)
  function cutLineHtml(stage, s, where = false, count = 0, lead = -1) {
    const rel = stage.release;
    if (!rel?.name) return '';
    const [tone, label, help] = RELEASE_STATE[rel.status] || ['', '', 'The stages below wait until this release shipped'];
    const locked = RoadmapModel.isLockedRelease(rel);
    const move = (dir, key) => `<button class="link-btn small" type="button" data-rm-release="${dir}" aria-label="${esc(t(key, { name: rel.name }))}" title="${esc(t(key, { name: rel.name }))}">${kitIcon(`arrow-${dir}`)}</button>`;
    const moves = locked || where || lead >= 0 ? '' : (s > 0 ? move('up', 'backlog_roadmap.move_the_release_up') : '') + (s < count - 1 ? move('down', 'backlog_roadmap.move_the_release_down') : '');
    return `
      <div class="rm-cut${rel.status === 'shipped' ? ' shipped' : ''}" data-testid="roadmap-cut-line" ${lead >= 0 ? `data-cut-lead="${lead}"` : `data-cut-stage="${s}"`} title="${esc(help)}">
        <span class="rm-cut-label"><span aria-hidden="true">✂</span> ${t('backlog_roadmap.release_here')}</span>
        <b class="rm-cut-name">${esc(rel.name)}</b>
        ${where ? `<span class="muted small">${t('backlog_roadmap.after_stage')} ${s + 1}</span>` : ''}
        ${label ? `<span class="badge ${tone}">${esc(label)}</span>` : ''}
        ${rel.runId ? `<button class="link-btn small" type="button" data-rm-release-run="${esc(rel.runId)}" title="${t('backlog_roadmap.open_the_release_run_runid', { runId: esc(rel.runId) })}">${t('backlog_roadmap.open_the_run')}</button>` : ''}
        ${moves}${locked ? '' : `<button class="link-btn small" type="button" data-rm-release="edit" aria-label="${t('backlog_roadmap.rename_the_release_name', { name: esc(rel.name) })}">${t('backlog_roadmap.rename')}</button>
        <button class="link-btn small" type="button" data-rm-release="remove" aria-label="${t('backlog_roadmap.remove_the_cut_line_name', { name: esc(rel.name) })}" title="${t('backlog_roadmap.the_stages_below_no_longer_wait')}">${t('common.remove')}</button>`}
      </div>`;
  }

  // ---- releases on the Roadmap (#291): a block after its stage, a dashed version line, a filter ------
  // A release looks like a stage with a single card, its release run, but is not one: no number, no
  // drop target; #210: a ⋮ menu (releaseMenuBody). `data.releases` (backlog.js, the service's
  // roadmapReleases): { releases: [{ version, status, runId (the release run), mock, runs (run ids in
  // the release), date, tag, commit, issues, cost, tests, startedAt, durationMs, runCost, stations:
  // { unit, e2e, fix, ship } (rounds), station (where the run is) }] }, or { error } when the history
  // could not be read. A cut line whose release run started (`stage.release.runId`) places its
  // release (named like the line) and its row gives way to the block. Its states: backlog-roadmap-meters.js.
  // an item's runs (RoadmapModel.itemRuns); where each release goes and the filter's choice: RoadmapModel.releaseView
  const itemRuns = (x) => RoadmapModel.itemRuns(x); // #273 the owner's zone, shortDate, clock: backlog-roadmap-meters.js

  // The head's count while a release is chosen: its stages and runs shown, the runs of the release the
  // roadmap does not have (runs started elsewhere), a link to the release on the Releases screen.
  function releaseCountHtml(r, rv, vis) {
    const stages = vis.filter((x) => x.items.length).length;
    const shown = new Set(vis.flatMap((x) => x.items).flatMap(itemRuns).filter((id) => rv.runs.has(id)));
    const inRoadmap = new Set(r.stages.flatMap((s) => s.items).flatMap(itemRuns));
    const outside = rv.chosen ? (rv.chosen.runs || []).filter((id) => id !== rv.chosen.runId && !inRoadmap.has(id)).length : 0;
    const name = rv.chosen ? t('backlog_roadmap.release_version', { version: rv.chosen.version }) : t('backlog_roadmap.next_release');
    const rest = outside ? plural(outside, 'backlog_roadmap.runs_outside_the_roadmap') : '';
    return `<span class="small muted rm-count" data-testid="roadmap-count">${esc(name)}: ${plural(stages, 'backlog_roadmap.stages_count')} · ${plural(shown.size, 'backlog_roadmap.runs_count')}${rest}${rv.chosen?.status === 'shipped' && !rv.chosen.mock ? ` <button class="link-btn small" type="button" data-rm-open-releases title="${t('backlog_roadmap.the_release_on_the_releases_screen')}">${t('backlog_roadmap.open_in_releases')}</button>` : ''}</span>`;
  }

  // The filter row's Releases select: All, Next release, each shipped release newest first; not drawn
  // without any release; disabled with the reason when the history could not be read.
  function releaseFilterHtml(data, rv) {
    const attrs = `data-rm-release-filter data-testid="roadmap-release-filter" aria-label="${t('backlog_roadmap.releases')}"`;
    if (data?.releases?.error) return `<select class="rm-release-filter" ${attrs} title="${esc(t('backlog_roadmap.the_releases_could_not_be_read', { error: data.releases.error }))}" disabled><option>${t('backlog_roadmap.releases_could_not_be_read')}</option></select>`;
    if (!rv.list.length) return '';
    const shipped = rv.list.filter((x) => x.status === 'shipped' && x.date).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const options = [['', t('backlog_roadmap.all')], ['next', t('backlog_roadmap.next_release_not_shipped')], ...shipped.map((x) => [x.version, `${x.version} · ${shortDate(x.date)}`])];
    return `<label class="rm-release-pick small"><span class="muted">${t('backlog_roadmap.release')}</span><select class="rm-release-filter${rv.choice ? ' active' : ''}" ${attrs} title="${t('backlog_roadmap.show_the_stages_and_items_whose')}">${options.map(([id, label]) =>
      `<option value="${esc(id)}"${id === rv.choice ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select></label>`;
  }

  // The release block: its state, its release run's stations with their rounds, its time, cost and
  // fixes, "Open run" (at the Ship gate, the gate waits there: nothing here answers it).
  // #555: a planned release (its release entry, no run yet) has the same card: Planned, the stages it closes and its estimate
  function releaseBlockHtml(x) {
    const [tone, label, help] = blockState(x);
    const name = t('backlog_roadmap.release_version', { version: x.version });
    const going = releaseGoing(x.status);
    const rounds = x.stations || {};
    const stations = x.runId ? `<ol class="rm-release-stations" aria-label="${t('backlog_roadmap.the_release_run_s_stations')}">${RELEASE_STATIONS.map(([id, text]) => {
      const n = Number(rounds[id]) || 0;
      const here = going && x.station === id;
      return `<li class="rm-release-station${n ? ' visited' : ''}${here ? ' current' : ''}"${here ? ' aria-current="step"' : ''}>${esc(text)}${n > 1 ? ` <span class="muted">×${n}</span>` : ''}${here && x.status === 'waiting' ? t('backlog_roadmap.waits_for_you') : ''}</li>`;
    }).join('')}</ol>` : '';
    const fixes = Number(rounds.fix) || 0;
    const tests = ['unit', 'e2e'].map((k) => x.tests?.[k]).every((t) => !t) ? ''
      : [['unit', 'Unit'], ['e2e', 'E2E']].filter(([k]) => x.tests?.[k]).map(([k, t]) => `${t} ${x.tests[k].passed ?? 0} passed${x.tests[k].failed ? `, ${x.tests[k].failed} failed` : ''}`).join(' · ');
    const facts = x.status === 'planned' ? plannedFacts(x) : [x.durationMs ? mins(Math.max(1, Math.round(x.durationMs / 60000))) : '', costOf(x.runTokens, x.runCost), fixes ? plural(fixes, 'backlog_roadmap.fixes_count') : '', tests].filter(Boolean).join(' · ');
    return `
      <section class="rm-release is-${esc(x.status)}" data-testid="roadmap-release-block" data-release="${esc(x.version)}" role="group" tabindex="0" aria-label="${esc(`${name}, ${label}`)}">
        <div class="rm-release-card" data-testid="roadmap-release-card" title="${esc(help)}">
          <div class="rm-release-head">
            <span class="rm-release-icon" aria-hidden="true">◆</span><b class="rm-release-name">${esc(name)}</b>
            ${x.mock ? `<span class="badge p-mock">${t('backlog_roadmap.simulated')}</span>` : ''}<span class="badge ${tone}" data-status="${esc(x.status)}">${esc(label)}</span>
            <span class="spacer"></span>
            ${x.runId ? `<button class="btn sm ${x.status === 'waiting' ? 'primary' : 'ghost'}" type="button" data-rm-release-run="${esc(x.runId)}" title="${esc(x.status === 'waiting' ? t('backlog_roadmap.open_the_release_run_at_its') : t('backlog_roadmap.open_the_release_run_runid', { runId: x.runId }))}">${t('backlog_roadmap.open_run_2')}</button>` : ''}${releaseMenuHtml(x)}
          </div>
          ${stations}
          ${facts ? `<div class="small muted rm-release-facts">${esc(facts)}</div>` : ''}
        </div>
      </section>`;
  }

  // #555: a planned release's dashed line is its cut line, drawn before its card (releaseLineHtml: backlog-roadmap-meters.js)
  const releaseHtml = (x) => releaseBlockHtml(x) + (x.status === 'planned' ? '' : releaseLineHtml(x));

  // ---- what the Roadmap shows (#217, #268): Planned | All, the date range, the epic filter, in pages ------
  // a parked item (#395) still needs the owner at its gate: it stays with the open work
  const finished = (x) => RoadmapModel.isFinished(x) && x.status !== 'parked';
  // the date ranges (RoadmapModel.SINCE) and an item's last activity in one (RoadmapModel.inRange)
  const inRange = (x, v, now) => RoadmapModel.inRange(x, v.rangeMs, now);
  // #267: the stages whose "+n done" chip is unfolded, by stage id (kept across the re-reads of the file)
  const unfolded = new Set();
  const stageKey = (stage, s) => String(stage.id || `#${s}`);
  // #268: the pages drawn of the current view (`key`): `more` pages after the first, `earlier` before
  // it; RoadmapModel.pageOf cuts the visible stages into them
  let pages = { key: '', more: 0, earlier: 0, fresh: false }, drawnAt = null; // #426: the real indexes of the stages html() drew
  /** The next page (the "Loading…" row came near the screen); the owner redraws. */
  function loadMore() {
    pages.more += 1;
  }
  const NO_EPIC = 'none'; // BacklogEpics.NONE
  // the item belongs to the epic filter ('' every item, NO_EPIC an issue in no epic, else an epic's id)
  function inEpic(x, epic, byNumber) {
    if (!epic) return true;
    return refs(x).some((i) => {
      const e = byNumber.get(i.number)?.epic || '';
      return epic === NO_EPIC ? !e : e === epic;
    });
  }
  /**
   * The stages the view shows: [{ stage, s (its real index), items (the ones drawn, in order), folded
   * (Planned: its finished items of the date range, under the "+n done" chip), open (the chip is
   * unfolded: they are drawn too) }]. `v`: { epic, showAll, rangeMs, runs }; `runs` (#291: a release
   * chosen, its run ids): only the items with a run in it, finished or not, and the stages that have one.
   */
  function visibleStages(r, v, byNumber, now) {
    const out = [];
    r.stages.forEach((stage, s) => {
      if (!stage.items.length && !v.epic && !v.runs) { out.push({ stage, s, items: [], folded: [], open: false }); return; }
      const mine = stage.items.filter((x) => inEpic(x, v.epic, byNumber) && (!v.runs || itemRuns(x).some((id) => v.runs.has(id))));
      if (v.showAll || v.runs) {
        const items = mine.filter((x) => inRange(x, v, now));
        if (items.length) out.push({ stage, s, items, folded: [], open: false });
        return;
      }
      const items = mine.filter((x) => !finished(x));
      const folded = mine.filter((x) => finished(x) && inRange(x, v, now));
      const key = stageKey(stage, s);
      // nothing left to fold (or to show): the stage's choice is forgotten
      if (!items.length || !folded.length) unfolded.delete(key);
      if (items.length) out.push({ stage, s, items, folded, open: unfolded.has(key) });
    });
    return out;
  }
  // After backlog.js drew the view: the "Loading…" row asks for the next page when it comes near the
  // screen (as the runs list's does), never while the owner edits (`ownerBusy`: a field with the
  // focus, an open Edit form, a drag: a redraw would lose it; the next draw asks again); a view just
  // changed whose page starts below earlier stages shows its current stage.
  let observer = null;
  function mounted(list, rerender, ownerBusy = busy) {
    bindMenus(list, rerender);
    observer?.disconnect();
    observer = null;
    const row = list?.querySelector('[data-rm-load-more]');
    if (row && typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver((entries) => {
        if (!entries.some((e) => e.isIntersecting) || ownerBusy()) return;
        loadMore();
        rerender();
      }, { rootMargin: '300px' });
      observer.observe(row);
    }
    if (!pages.fresh) return;
    pages.fresh = false;
    if (list?.querySelector('[data-rm-earlier]')) list.querySelector('.rm-stage.current')?.scrollIntoView({ block: 'nearest' });
  }

  // ---- Live roadmap (#164, packages/engine/domains/roadmap/live-roadmap.js) ----------------------------------------------------
  const plural = (n, key) => t(key, { count: n }); // a plural catalog entry ({ one, other }) picked by n
  // the last refill in a few words: [text, tone] (tone: '' | 'warn' | 'error')
  function refillText(r) {
    const f = r.liveRefill;
    if (!f) return [t(r.state === 'running' ? 'backlog_roadmap.refill_none_yet_running' : 'backlog_roadmap.refill_none_yet'), ''];
    if (f.status === 'refilling') return [t('backlog_roadmap.refill_now'), ''];
    if (f.status === 'added') return [t('backlog_roadmap.refill_last', { time: clock(f.at), stages: plural(f.added || 0, 'backlog_roadmap.stages_count') }), ''];
    if (f.status === 'budget') return [t('backlog_roadmap.refill_budget_reached'), 'warn'];
    if (f.status === 'failed') return [t('backlog_roadmap.refill_failed', { time: clock(f.at) }), 'error'];
    return [String(f.message || '').replace(/^Live roadmap: /, ''), ''];
  }

  /** The banner at the top of the Backlog (every view) while the roadmap is live; '' when it is not. */
  function liveBanner(r) {
    if (!r?.live) return '';
    const [text, tone] = refillText(r);
    const idle = r.state !== 'running';
    return `<span class="bl-live-dot${idle ? ' idle' : ''}" aria-hidden="true"></span>
      <span class="bl-live-text"><b>${t('backlog_roadmap.live_roadmap')}</b>${t('backlog_roadmap.refills_itself_from_the_backlog')} <span class="${tone ? `${tone}-text` : ''}" title="${esc(r.liveRefill?.message || '')}">${esc(text)}</span>${idle ? ` · <span class="muted">${t('backlog_roadmap.roadmap')} ${esc(r.state)}</span>` : ''}</span>
      <span class="spacer"></span>
      <button class="btn sm ghost" type="button" data-live-off title="${t('backlog_roadmap.the_current_stages_finish_nothing_more')}">${t('backlog_roadmap.turn_off')}</button>`;
  }

  // The box under the last stage: the switch, what it does, and its state.
  function liveBox(r) {
    const [text, tone] = refillText(r);
    const since = r.live && r.liveSince ? ` · on since ${clock(r.liveSince)}${r.liveBy ? ` by ${esc(r.liveBy)}` : ''}` : '';
    const hint = r.live ? `${esc(text)}${since}` : t(r.state === 'running' ? 'backlog_roadmap.live_off_running' : 'backlog_roadmap.live_off_idle');
    return `
      <div class="rm-live${r.live ? ' on' : ''}" role="group" aria-label="${t('backlog_roadmap.live_roadmap')}">
        <label class="switch" title="${r.live ? t('backlog_roadmap.turn_off_the_current_stages_finish') : t('backlog_roadmap.turn_on_the_roadmap_refills_itself')}"><input type="checkbox" role="switch" data-rm-live aria-label="${t('backlog_roadmap.live_roadmap')}"${r.live ? ' checked' : ''} /><span></span></label>
        <div class="rm-live-body">
          <div><b>${t('backlog_roadmap.live_roadmap')}</b>${r.live ? ` <span class="badge rm-live-badge">${t('backlog_roadmap.live')}</span>` : ''}</div>
          <div class="small muted">${t('backlog_roadmap.when_the_last_stage_ends_the')}</div>
          <div class="small ${tone ? `${tone === 'error' ? 'error' : 'warn-text'}` : 'muted'} rm-live-state" title="${esc(r.liveRefill?.message || '')}">${hint}</div>
        </div>
      </div>`;
  }

  // The switch: on asks to start a roadmap not running and says what a real refill costs; off goes at once.
  async function setLive(ctx, r, on) {
    try {
      if (on) {
        const simulated = r.state === 'running' ? !!r.simulated || !!state.simulationOnly : simulating(r);
        const cost = simulated ? 'Simulated: the Product Owner answers without a model call.' : 'Each refill is a Product Owner answer and real runs: they cost money (Settings › Live roadmap caps the daily spend).';
        if (r.state !== 'running') {
          if (!await confirmDialog(t('backlog_roadmap.start_the_roadmap_and_go_live'), t('backlog_roadmap.only_a_running_roadmap_can_go', { cost }), t('backlog_roadmap.start_and_go_live'))) return;
          if (!await window.RoadmapBaseNotice.started(ctx, simulated, null, true)) return;
        } else if (!simulated && !await confirmDialog(t('backlog_roadmap.go_live'), t('backlog_roadmap.when_the_last_stage_ends_the_2', { cost }), t('backlog_roadmap.go_live'))) return;
      }
      ctx.setData(await api.setRoadmapLive(ctx.projectId, on));
    } catch (err) {
      failed(ctx, 'live', err);
    } finally {
      ctx.render();
    }
  }

  /**
   * The Roadmap view (into #bl-list): its bar, the stages in order. `rerender`
   * redraws once the workflows are loaded. `view` (#217, #268): what backlog.js remembers, { epic,
   * showAll, since, project (its id: another project starts at its first page) }: Planned (showAll off) is the open work, a stage's finished items of the date
   * range folded; All is every item of the range; the epic keeps only its items and hides the stages
   * left empty. A change of the view goes back to the first page.
   */
  function html(data, rerender, view = {}) {
    loadWorkflows(rerender, view.project || null);
    loadHints(rerender, view.project || null);
    const { SINCE, cardCount } = RoadmapModel;
    const [since, rangeMs] = SINCE.find(([id]) => id === view.since) || SINCE[0];
    const sinceText = t(`backlog_roadmap.since_text_${since}`); // #750: "last 24 hours" in the interface's language
    const r = roadmapOf(data) || { state: 'planned', stages: [] };
    // #291: the releases, and the one the Releases filter chose
    const rv = RoadmapModel.releaseView(data?.roadmap || r, data, view.release || '', !!view.showAll); // #425: Planned, the latest only
    const v = { epic: view.epic || '', showAll: !!view.showAll, since, rangeMs, runs: rv.runs };
    const key = `${view.project || ''}|${v.showAll ? 'all' : 'planned'}|${since}|${v.epic}|${rv.choice}`;
    if (pages.key !== key) pages = { key, more: 0, earlier: 0, fresh: true };
    // #38: a local issue also under its key ("L-<n>"), so its card finds its title and its `simulated` mark
    const byNumber = new Map((data?.issues || []).flatMap((i) => [[i.number, i], ...(RoadmapModel.isLocalRef(i) ? [[RoadmapModel.issueKey(i), i]] : [])]));
    const { scoped, current, next } = RoadmapModel.highlight(r); // #141, #552: the running stage is current, the first open one Next
    const offStages = r.stages.filter((s) => s.disabled);
    const offOpen = offStages.filter(RoadmapModel.hasUnfinished);
    const acts = may(r);
    // #750: the header is one card (rm-head) in four bands: 1 the state and the actions | 2 the numbers (BacklogLive.statsHtml) | 3 the
    // activity (BacklogLive.activityHtml: the base check, the pause note, the base's known failures; absent with nothing) | 4 the view
    // #269: the state is a dot before the title (blue and pulsing while running, amber paused, red paused by a failure, grey planned,
    // green done), readable in its tooltip; #750: then its coloured pill; a stage run on its own (#141) still named in a badge after it
    const pausedByFailure = failedPause(r);
    const dotState = pausedByFailure ? 'failed' : ['running', 'paused', 'done'].includes(r.state) ? r.state : 'planned';
    const stateLabel = pausedByFailure ? t('backlog_roadmap.paused_by_a_failure') : StatusPill.statusLabel(r.state);
    const [dotTitle, dataState] = [`${stateLabel}${r.simulated ? t('backlog_roadmap.simulated_2') : ''}`, pausedByFailure ? 'paused-failed' : dotState];
    const dot = `<span class="rm-state-dot is-${dotState}" data-testid="roadmap-state-dot" data-state="${dataState}" role="img" aria-label="${esc(dotTitle)}" title="${esc(dotTitle)}"><span class="sr-only">${esc(stateLabel)}</span></span>`;
    // not StatusPill.statusPill: the approved design has Running green (StatusPill's is blue) and Paused amber; `pill-warn` names
    // the amber for the header's readers (its colour is pill-paused's)
    const pill = `<span class="pill ${{ running: 'pill-success', done: 'pill-success', paused: 'pill-paused pill-warn', failed: 'pill-failed' }[dotState] || 'pill-idle'}" data-testid="roadmap-state-pill" data-state="${dataState}">${esc(stateLabel)}</span>`;
    const scopeBadge = pausingHtml(r) || (scoped >= 0
      ? `<span class="badge ${r.state === 'running' ? 'live' : r.state === 'paused' ? 'warn' : ''}" data-status="${esc(r.state)}">${t('backlog_roadmap.only_stage_n', { value: scoped + 1 })}${r.simulated ? t('backlog_roadmap.simulated_2') : ''}</span>`
      : r.simulated ? `<span class="badge p-mock">${t('backlog_roadmap.simulated')}</span>` : '');
    const prs = RoadmapModel.mergeWaits(r); // #797: what the next stage waits for
    const merging = r.stages.flatMap((s) => s.items).filter((x) => x.status === 'waiting_merge').length; // #423: "0/3 working · 1 waiting for merge"
    const failures = (window.RoadmapBaseNotice?.html(data) ?? '') + (window.PoQueue?.roadmapHtml(view.project || null, rerender) ?? '') + (prs ? `<div class="small muted rm-head-line" data-testid="roadmap-merge-wait">${esc(t('backlog_roadmap.merge_wait', { prs }))}</div>` : '') + (data?.slots && (data.slots.used || merging || data.slots.onCi) ? `<div class="small muted rm-head-line" data-testid="run-slots-summary" title="${esc(t('run_slots.hint'))}">${esc(t('run_slots.summary_merge', { used: data.slots.used, max: data.slots.max, waiting: merging }))}${data.slots.onCi ? esc(t('run_slots.on_ci', { count: data.slots.onCi })) : ''}</div>` : '') + (data?.baseFailures?.length ? `<details class="small rm-base-failures rm-head-line" data-testid="base-failures"><summary><span class="warn-text">${plural(data.baseFailures.length, 'backlog_roadmap.known_failures_count')} ${t('backlog_roadmap.on_the_base')}</span> <span class="link-btn" data-testid="base-failures-link">${t('backlog_roadmap.details')}</span></summary><ul>${data.baseFailures.map((f) => `<li><span class="mono">${esc(f.test)}</span> · <span class="muted" title="${esc(f.file)}">${esc(f.file)}</span>${f.issue?.url ? ` · <a href="${esc(f.issue.url)}" target="_blank" rel="noopener">${esc(f.issue.number ? `#${f.issue.number}` : t('backlog_roadmap.issue'))}</a>` : f.issue?.number ? ` · <span class="mono">#${esc(f.issue.number)}</span>` : ''}</li>`).join('')}</ul></details>` : '');
    const menuItems = MENU.filter((m) => m.show(r, acts));
    const menu = `<span class="bl-menu-wrap rm-menu-wrap"><button class="btn sm ghost rm-menu-btn" type="button" data-rm-menu data-testid="roadmap-menu-button" aria-label="${t('backlog_roadmap.roadmap_actions')}" title="${t('backlog_roadmap.more_actions')}" aria-haspopup="menu" aria-expanded="${menuOpen}">${window.Icons.icon('more')}</button>${menuOpen ? Menu.menuHtml(menuItems.map((m) => ({ id: m.id, iconHtml: MI[m.id], checked: m.checked?.(r), label: t(m.label), title: t(m.title), attrs: `data-rm="${m.id}"` })), { className: 'rm-menu', testid: 'roadmap-menu', label: t('backlog_roadmap.roadmap_actions') }) : ''}</span>`;
    // band 1: on the right only the controls, always in this order: Start / Resume (primary) or Pause (amber), Stop (red), ⋮; #405: with no stage,
    // Plan Backlog issues (primary, to the Backlog's board); Ask the Product Owner for a proposal before the ⋮ (not on an empty local roadmap, #39)
    const row = `<div class="rm-head-row" data-testid="roadmap-bar">${dot}<b>${t('backlog_roadmap.roadmap_2')}</b>${pill}${scopeBadge}${parkedBadgeHtml(r)}<span class="spacer"></span><span class="rm-head-controls">${r.stages.length ? '' : `<button class="btn sm primary" type="button" data-rm-plan-backlog data-testid="roadmap-plan-backlog">${t('backlog_roadmap.plan_backlog_issues')}</button>`}${acts.start.allowed || acts.resume.allowed
      ? `<button class="btn sm primary" type="button" data-rm="start"${-1 < scoped && acts.resume.allowed ? ` title="${t('backlog_roadmap.resume_stage_value_only', { value: scoped + 1 })}"` : ''}>${t(acts.resume.allowed ? 'backlog_roadmap.resume' : 'backlog_roadmap.start')}</button>` : ''}${acts.pause.allowed ? pauseHtml(r) : ''}${acts.stop.allowed
      ? `<button class="btn sm btn-icon ghost danger" type="button" data-rm="stop" title="${t('backlog_roadmap.back_to_a_plan_nothing_starts')}">${ICON.stop}${t('backlog_roadmap.stop')}</button>` : ''}${view.local && !r.stages.length ? '' : window.BacklogLive?.proposalButtonHtml() ?? ''}${menu}</span></div>`;
    const epics = data?.epics || [];
    const grouped = byEpic && epics.length > 0 && r.stages.length > 0;
    const toggle = epics.length && r.stages.length ? `<label class="check small rm-by-epic" title="${t('backlog_roadmap.show_the_roadmap_s_items_under')}"><input type="checkbox" data-rm-by-epic${grouped ? ' checked' : ''} /><span>${t('backlog_roadmap.group_by_epic')}</span></label>` : '';
    // #268: the Planned | All switch (the remembered open-work flag) and the date range
    const SWITCH = [
      ['planned', t('backlog_roadmap.planned'), t('backlog_roadmap.planned_tip')],
      ['all', t('backlog_roadmap.all'), t('backlog_roadmap.all_tip')],
    ];
    const viewSeg = r.stages.length ? `<span class="seg sm rm-view-seg" role="group" aria-label="${t('backlog_roadmap.roadmap_items')}">${SWITCH.map(([id, label, tip]) => {
      const on = (id === 'all') === v.showAll;
      return `<button type="button"${on ? ' class="active"' : ''} data-rm-view="${id}" aria-pressed="${on}" title="${esc(tip)}">${label}</button>`;
    }).join('')}</span>` : '';
    const sinceSelect = r.stages.length ? `<select class="rm-since" data-rm-since data-testid="roadmap-date-filter" aria-label="${t('backlog_roadmap.date_range')}" title="${t('backlog_roadmap.filter_by_each_item_s_last')}">${SINCE.map(([id]) =>
      `<option value="${id}"${id === since ? ' selected' : ''}>${esc(t(`backlog_roadmap.since_${id}`))}</option>`).join('')}</select>` : ''; // #750: in the interface's language
    const now = Date.now();
    const vis = visibleStages(r, v, byNumber, now); drawnAt = vis.map((x) => x.s);
    const allItems = r.stages.filter((s) => !s.disabled).flatMap((s) => s.items);
    const offItems = offStages.flatMap((s) => s.items).length;
    const shownItems = vis.reduce((a, x) => a + (x.stage.disabled ? 0 : cardCount(x)), 0);
    const epicName = v.epic === NO_EPIC ? t('backlog_roadmap.with_no_epic') : t('backlog_roadmap.in_epic_name', { name: epics.find((e) => e.id === v.epic)?.title || v.epic });
    const count = !r.stages.length ? ''
      : rv.choice ? releaseCountHtml(r, rv, vis)
        : `<span class="small muted rm-count" data-testid="roadmap-count"${v.epic ? ` title="${esc(t('backlog_roadmap.items_epic', { epic: epicName }))}"` : ''}>${t('backlog_roadmap.shown_of_items', { shown: shownItems, count: allItems.length })} ${esc(sinceText)}${offItems ? ` · <button class="link-btn small" type="button" data-rm-show-disabled title="${esc(plural(offItems, 'backlog_roadmap.items_count'))}">${plural(offStages.length, 'backlog_roadmap.disabled_apart_count')}</button>` : ''}</span>`;
    // #291: with a release chosen Planned | All does not apply, the date range does
    const nothing = rv.choice ? `<div class="empty-state" data-testid="roadmap-release-empty"><b>${t('backlog_roadmap.no_stage_of_this_release', { range: rangeMs ? t('backlog_roadmap.in_the_range', { range: sinceText }) : '', epic: v.epic ? ` ${esc(epicName)}` : '' })}</b>
      <p class="muted">${rangeMs ? t('backlog_roadmap.the_date_range_hides_the_release') : t('backlog_roadmap.pick_another_epic')}</p>${rangeMs ? `<button class="btn sm ghost" type="button" data-rm-all-time>${t('backlog_roadmap.show_all_time')}</button>` : ''}</div>`
      : `<div class="empty-state"><b>${t(v.showAll ? 'backlog_roadmap.no_roadmap_items' : 'backlog_roadmap.no_open_roadmap_items', { range: v.showAll && rangeMs ? t('backlog_roadmap.in_the_range', { range: sinceText }) : '', epic: v.epic ? ` ${esc(epicName)}` : '' })}</b>
      <p class="muted">${v.showAll ? t('backlog_roadmap.pick_a_longer_date_range_or') : t('backlog_roadmap.done_and_skipped_items_are_under')}</p>${v.showAll ? '' : `<button class="btn sm ghost" type="button" data-rm-view="all">${t('backlog_roadmap.show_all_items')}</button>`}</div>`;
    // the page to draw; #260: each drawn stage with its cut line; a hidden (finished) stage's line
    // still shows while its release has not shipped (between the drawn stages, and beyond them when
    // the page reaches that end of the roadmap)
    const page = RoadmapModel.pageOf(vis, current, pages, next); // #552: the running stage, and the Next one when it fits
    const drawn = new Map(page.drawn.map((x) => [x.s, x]));
    const from = page.earlier ? page.drawn[0]?.s ?? 0 : 0;
    const to = page.more ? page.drawn.at(-1).s : r.stages.length - 1;
    // #291: a release block (and its version line) after its stage, in place of its cut line once its
    // release run started; with a release chosen, no other line, and its block last when its stage is
    // not drawn (or it has none)
    // #555: a planned release keeps its cut line, its card right after it; a release with no stage of
    // its own before it (`leadReleases`) is drawn the same way after the one before it (first: before stage 1)
    const ran = (rel) => !!rel?.id && rv.list.some((x) => x.cut && x.entry === rel.id && x.status !== 'planned');
    const cutLine = (stage, s, lead) => (rv.choice || ran(stage.release) ? '' : cutLineHtml(stage, s, false, r.stages.length, lead));
    const leads = r.leadReleases || [];
    const leadIds = new Set(leads.map((e) => e.id));
    const placed = (x) => x.at >= 0 && (!rv.choice || drawn.has(x.at));
    const blocksAfter = (s) => rv.shown.filter((x) => placed(x) && x.at === s && !leadIds.has(x.entry)).map(releaseHtml).join('');
    const leadAfter = (s, shownStage) => leads.map((rel, k) => (rel.after !== s ? ''
      : (shownStage || (!v.epic && rel.status !== 'shipped') ? cutLine({ release: rel }, s, k) : '') + rv.shown.filter((x) => x.entry === rel.id && placed(x)).map(releaseHtml).join(''))).join('');
    const staged = (from === 0 ? leadAfter(-1, true) : '') + r.stages.map((stage, s) => {
      if (s < from || s > to) return '';
      const x = drawn.get(s);
      if (x) return stageHtml(stage, s, r.stages.length, current, byNumber, scoped, r, x, next) + cutLine(stage, s) + blocksAfter(s) + leadAfter(s, true);
      return (!v.epic && stage.release?.status !== 'shipped' ? cutLine(stage, s) : '') + blocksAfter(s) + leadAfter(s, false);
    }).join('') + (rv.choice ? rv.shown.filter((x) => !placed(x)).map(releaseHtml).join('') : '')
      // #291: the release's block is always drawn, so the empty state goes next to it when the date
      // range or the epic hides every stage of the release
      + (rv.choice && !page.drawn.length && (rangeMs || v.epic) ? nothing : '');
    const earlier = page.earlier ? `<button class="link-btn small rm-earlier" type="button" data-rm-earlier title="${t('backlog_roadmap.draw_the_stages_before_these')}">↑ ${plural(page.earlier, 'backlog_roadmap.earlier_stages_count')}</button>` : '';
    const loadingRow = page.more ? `<div class="rm-loading small muted" role="status" data-rm-load-more data-testid="roadmap-loading">${t('backlog_roadmap.loading')}</div>` : '';
    const stages = !r.stages.length
      ? `<div class="empty-state"><b>${t('backlog_roadmap.no_roadmap_yet')}</b><p class="muted">${t('backlog_roadmap.select_issues_assign_workflow_then_add')}</p></div>`
      // grouped by epic: no stages to draw the lines between, so the ones still waiting lead the list
      : grouped ? r.stages.map((stage, s) => (stage.release?.status !== 'shipped' ? cutLineHtml(stage, s, true) : '')).join('') + byEpicHtml(r, epics, byNumber, v, (x) => (v.showAll ? inRange(x, v, now) : !finished(x)))
        : staged.trim() ? `${earlier}${staged}${loadingRow}` : nothing;
    const liveHtml = r.stages.length ? liveBox(r) : '';
    // #750: band 4 (view): the epic (`view.epicOptions`: [{ id, title, count }]), Releases, By release, the date range, Planned | All,
    // Group by epic on the left; the count on the right (`view.synced`: the Board toolbar's "Synced … from GitHub", hidden here)
    const options = view.epicOptions || [];
    const epicSelect = options.length ? `<select class="rm-epic${v.epic ? ' active' : ''}" data-rm-epic aria-label="${t('backlog_roadmap.epic')}" title="${t('backlog_roadmap.show_the_items_of_one_epic')}"><option value="">${t('backlog_roadmap.all_epics')}</option>${options.map((o) =>
      `<option value="${esc(o.id)}"${o.id === v.epic ? ' selected' : ''}>${esc(o.title)} (${o.count})</option>`).join('')}</select>` : '';
    const left = `${epicSelect}${r.stages.length ? releaseFilterHtml(data, rv) : ''}${window.RoadmapSummary?.byReleaseHtml(r, { open: byReleaseOpen, money: cost, minutes: mins, tokens: inTokens() ? tokens : null }) || ''}${sinceSelect}${viewSeg}${toggle}`;
    const filters = left || count || view.synced ? `<div class="rm-head-filters" data-testid="filter-row">${left}${view.synced ? `<span class="spacer muted small rm-synced" title="${esc(view.synced)}">${esc(view.synced)}</span>` : '<span class="spacer"></span>'}${count}</div>` : '';
    const live = window.BacklogLive, act = live ? live.activityHtml(r, data, { clock, pausedByFailure, failures, offOpen: offOpen.length }) : failures;
    const head = `<div class="rm-head" data-testid="roadmap-head">${row}${live?.statsHtml(r, { minutes: mins, money: cost }) || ''}${act}${filters}</div>`;
    // #354: the files and lines most runs change (#150) moved to the project's Conflict map tab: a link under the stages
    const cmapHtml = window.ProjectConflictMap ? window.ProjectConflictMap.linkHtml() : '';
    return `<div class="rm">${head}${lostHtml()}${stages}${orderHtml(r)}${liveHtml}${cmapHtml}${live?.proposalDrawerHtml(proposalOpen) ?? ''}</div>`; // #405: the proposal drawer, outside the header
  }

  // #287: a save refused because its item (or its stage) was removed elsewhere: the reason and the
  // values the owner typed, read-only, so the item can be planned again with them; Dismiss closes it
  function lostHtml() {
    if (!lost) return '';
    const x = lost.item;
    const defs = inputDefs(x);
    const key = modeIn(x).key;
    const fields = Object.fromEntries(Object.entries(defs).filter(([k, def]) => k !== key && !skipInput(k, def || {})));
    for (const k of Object.keys(x.inputs || {})) if (k !== key && k !== 'mode' && !defs[k]) fields[k] = {};
    const grid = Object.keys(fields).length
      ? WorkflowInputs.formHtml(fields, { values: x.inputs || {}, context: modeIn(x).context, id: (k) => `rm-lost-${k}` })
      : '';
    return `<div class="rm-conflict" role="alert" data-testid="roadmap-save-conflict">
      <p>${esc(lost.reason)}</p>
      ${grid ? `<p class="small muted">${t('backlog_roadmap.the_values_of_your_edit_of', { x: esc(numbers(x)) })}</p><fieldset class="rm-form-grid wi-grid" disabled>${grid}</fieldset>` : ''}
      <div class="rm-conflict-actions"><button class="btn sm ghost" type="button" data-rm-conflict-dismiss>${t('common.dismiss')}</button></div>
    </div>`;
  }

  // #287: what changed in the roadmap between two reads, for the open Edit form's notice ("1 item
  // updated elsewhere"); '' when its stages and items did not change (a run's progress only)
  function changedElsewhere(before, after) {
    const items = (r) => new Map((r?.stages || []).flatMap((s) => (s.items || []).map((x) => [x.id, { s: s.id, x }])));
    const content = ({ s, x }) => JSON.stringify([s, x.workflow, x.inputs || {}, !!x.mock, x.then || null, refs(x).map((i) => i.number)]);
    const head = (s) => JSON.stringify([s.name || '', s.note || '', s.release?.name || '', !!s.disabled]);
    const [was, now] = [items(before), items(after)];
    const added = [...now.keys()].filter((id) => !was.has(id)).length;
    const removed = [...was.keys()].filter((id) => !now.has(id)).length;
    const updated = [...now.keys()].filter((id) => was.has(id) && content(was.get(id)) !== content(now.get(id))).length;
    const stagesBefore = new Map((before?.stages || []).map((s) => [s.id, s]));
    const stages = (after?.stages || []).filter((s) => stagesBefore.has(s.id) && head(stagesBefore.get(s.id)) !== head(s)).length;
    const parts = [[added, 'backlog_roadmap.items_added_count'], [removed, 'backlog_roadmap.items_removed_count'], [updated, 'backlog_roadmap.items_updated_count'], [stages, 'backlog_roadmap.stages_changed_count']].filter(([n]) => n).map(([n, key]) => plural(n, key));
    return parts.length ? t('backlog_roadmap.changed_elsewhere', { changes: parts.join(', ') }) : '';
  }

  // #270: a pause by an item (its run failed, or its start was refused: "Could not start #14: …")
  const failedPause = (r) => r?.state === 'paused' && !!r.pausedBy;
  /**
   * What the roadmap tells the page's alerts (backlog.js, alerts.js): paused by an item is an error,
   * with that item's Retry / Skip and "Show the item" (`shown`: the Roadmap is on screen; elsewhere
   * "Open the Roadmap"). It leaves when the roadmap goes on.
   */
  function alerts(data, ctx, { shown = true } = {}) {
    const r = roadmapOf(data);
    if (!failedPause(r) || !r.error) return [];
    const item = r.stages.flatMap((s) => s.items).find((x) => x.id === r.pausedBy);
    const act = (action) => async () => {
      try {
        if (action === 'park') await moveOn(ctx, item);
        else await itemAction(ctx, r.pausedBy, action, r);
      } catch (err) { failed(ctx, 'edit', err); }
      ctx.render();
    };
    return [{
      id: `roadmap-paused:${ctx.projectId}:${r.pausedBy}`,
      level: 'error',
      title: t('backlog_roadmap.roadmap_paused'),
      text: keyed(r.errorKey, r.error, r.errorParams, item?.error && r.errorParams?.error === item.error ? { error: itemError(item) } : {}),
      dismissible: false,
      actions: [
        // #395: its run waits at a gate (interrupted there by a closed app): the roadmap may go on without it
        ...(item && may(r, null, item).park.allowed ? [
          { label: t('backlog_roadmap.move_on'), title: t('backlog_roadmap.the_next_stage_starts_without_this'), onClick: act('park') },
        ] : []),
        ...(item && retryable(item, r) ? [
          { label: t('backlog_roadmap.retry'), primary: true, title: t('backlog_roadmap.start_the_item_that_paused_the'), onClick: act('retry') },
          { label: t('backlog_roadmap.skip'), title: t('backlog_roadmap.count_it_as_finished_the_roadmap'), onClick: act('skip') },
        ] : []),
        shown
          ? { label: t('backlog_roadmap.show_the_item'), title: t('backlog_roadmap.scroll_to_the_item_that_paused'), onClick: () => showItem(r.pausedBy) }
          : { label: t('backlog_roadmap.open_the_roadmap'), onClick: () => ctx.showRoadmap?.() },
      ],
    }];
  }

  // #138: the items under their issues' epics (an item of issues in two epics shows under both; "No
  // epic" last), each with its stage; editing stays in the stage view. `v`: the view's filter (#217);
  // `shows`: the items the view keeps (#268: Planned | All, the date range).
  function byEpicHtml(r, epics, byNumber, v = {}, /** @type {(item: any) => boolean} */ shows = () => true) {
    const sections = [...epics.map((e) => ({ id: e.id, title: e.title })), { id: '', title: t('backlog_roadmap.no_epic') }].map((e) => {
      if (v.epic && v.epic !== (e.id || NO_EPIC)) return '';
      const rows = [];
      r.stages.forEach((stage, s) => stage.items.forEach((x, n) => {
        const ids = new Set(refs(x).map((i) => byNumber.get(i.number)?.epic || ''));
        if (!ids.has(e.id) || !shows(x)) return;
        // #284: an item of a disabled stage says so and is dimmed here too
        rows.push({ x, s, n, off: !!stage.disabled, badge: `<span class="badge${stage.disabled ? ' warn' : ''}" title="${stage.disabled ? t('backlog_roadmap.its_stage_in_the_roadmap_disabled') : t('backlog_roadmap.its_stage_in_the_roadmap')}">${t('backlog_roadmap.stage_2')} ${s + 1}${stage.disabled ? t('backlog_roadmap.disabled_2') : ''}</span>` });
      }));
      if (!rows.length) return '';
      const items = r.stages.flatMap((st) => st.items).filter((x) => refs(x).some((i) => (byNumber.get(i.number)?.epic || '') === e.id));
      const done = items.filter((x) => x.status === 'done').length;
      return `<section class="rm-stage rm-epic">
          <div class="rm-stage-head"><b title="${esc(e.title)}">${esc(e.title)}</b>${e.id ? ` <span class="badge bl-epic" title="${t('backlog_roadmap.epic_id', { id: esc(e.id) })}">${esc(e.id)}</span>` : ''}
            <span class="spacer"></span><span class="muted small">${t('backlog_roadmap.done_of_items', { done, count: items.length })}</span></div>
          <div class="rm-items">${lanesHtml(rows, byNumber, r)}</div>
        </section>`;
    }).join('');
    return sections;
  }

  // ---- edits: a copy of the stages, changed, then saved whole ------------------------------
  function locate(stages, el) {
    const box = el.closest('[data-item]');
    const s = Number((box || el.closest('[data-stage]')).dataset.stage);
    const n = box ? stages[s].items.findIndex((x) => x.id === box.dataset.item) : -1;
    return { s, n };
  }

  function moveItem(stages, s, n, dir) {
    const [item] = stages[s].items.splice(n, 1);
    const to = n + dir;
    if (to >= 0 && to <= stages[s].items.length) { stages[s].items.splice(to, 0, item); return; }
    // past the stage's edge: into the previous/next drawn stage (#426: never a hidden one; a new last stage when there is none)
    const t = RoadmapModel.drawnNeighbour(stages, s, dir, drawnAt);
    if (t < 0 && dir < 0) { stages[s].items.unshift(item); return; }
    const at = t < 0 ? stages.push({ name: '', note: '', items: [] }) - 1 : t;
    if (dir < 0) stages[at].items.push(item); else stages[at].items.unshift(item);
  }

  // #163: an issue dragged onto another item (why it can't join, the move): RoadmapModel's, pure
  const dropProblem = (stages, d, toId) => RoadmapModel.dropProblem(stages, d, toId);
  const moveIssue = (stages, number, fromId, toId) => RoadmapModel.moveIssue(stages, number, fromId, toId);

  /** The inputs of the Edit form `form` applied to `item` (its fields, the new name + value pair, Simulation). */
  function applyForm(item, form) {
    const inputs = { ...item.inputs };
    for (const el of form.querySelectorAll('[data-rm-field]')) {
      const k = el.dataset.rmField;
      // a switch: true/false for a boolean, "true"/"false" for an enum of those strings
      const v = el.type === 'checkbox' ? (el.dataset.wiFlag === 'text' ? String(el.checked) : el.checked) : el.value.trim();
      // #785: a key the item did not save stays out while it shows what the item gets anyway
      const unsaved = !String(inputs[k] ?? '').trim();
      if (v === '' || (unsaved && WorkflowInputs.sameValue(v, WorkflowInputs.shownDefault(k, inputDefs(item)[k], runDefaults)))) delete inputs[k];
      else inputs[k] = v;
    }
    const name = form.querySelector('[data-rm-newname]')?.value.trim();
    if (name) {
      if (!/^[\w.-]+$/.test(name)) throw new Error('An input name has letters, digits, "_", "." or "-" only.');
      inputs[name] = form.querySelector('[data-rm-newvalue]')?.value.trim() || '';
    }
    item.inputs = inputs;
    const mock = form.querySelector('[data-rm-field-mock]');
    if (mock) item.mock = mock.checked;
    // #262: only what differs from the workflow's agents
    if (window.AgentOverrides && form.querySelector('[data-ao-agent]')) {
      const agentOverrides = AgentOverrides.read(form);
      if (Object.keys(agentOverrides).length) item.agentOverrides = agentOverrides; else delete item.agentOverrides;
    }
    if (chainPicker) {
      const then = chainPicker.value();
      if (then) item.then = then; else delete item.then;
    }
  }

  // The Edit form's "When it finishes" (#134): mounted into the open form after each draw.
  // A redraw of the same open form (e.g. "+ add input") keeps what was picked.
  let chainPicker = null;
  let chainFor = null;
  function mountChain(data) {
    const box = /** @type {HTMLElement} */ (document.querySelector('#bl-list [data-rm-chain]'));
    const item = box && (data?.roadmap?.stages || []).flatMap((st) => st.items || []).find((x) => x.id === box.dataset.rmChain);
    if (!item) { chainPicker = null; chainFor = null; return; }
    const value = chainFor === item.id && chainPicker ? chainPicker.value() : item.then || null;
    const list = () => [...(workflows?.values() || [])];
    chainPicker = ChainPicker.mount(box, { workflows: list, source: () => workflows?.get(item.workflow) || null, value });
    chainFor = item.id;
  }

  // An edit's error: in the screen's error line and the console, never an unhandled rejection (#163).
  function failed(ctx, what, err) {
    console.error(`roadmap ${what}:`, err);
    ctx.setError(errMsg(err));
  }

  // `edit` (#281): { label, detail?, quiet? }: what the edit did, in the roadmap's words: the line of
  // the version kept before it (packages/engine/domains/roadmap/roadmap-history.js) and the title of its toast with Undo (not for a
  // `quiet` one: a mode, an input, a note).
  // #287 `r`: the roadmap the edit was made on (its updatedAt is the save's base); `edit.form`: the
  // item with the Edit form's values, kept when the save is refused; `edit.dialog` (#454): a dialog
  // shows a refusal itself (the screen still shows the stored roadmap). → the service's answer
  // #555: the screen draws and edits the roadmap folded (RoadmapModel.foldReleases: each release entry
  // as the cut line of the stage before it); a save puts the releases no stage carries back in their places
  const roadmapOf = (data) => RoadmapModel.foldReleases(data?.roadmap);
  const withLead = (r, stages) => RoadmapModel.unfoldReleases(r?.leadReleases, stages);
  async function save(ctx, r, stages, /** @type {Record<string, any> | null} */ edit = null) {
    let out = null;
    try {
      out = await api.saveRoadmap(ctx.projectId, withLead(r, stages), edit?.label || null, r?.updatedAt || null);
      ctx.setData(out);
      if (out?.conflict) { if (!edit?.dialog) refused(ctx, out, edit?.form); }
      else if (edit && !edit.quiet) undoToast(ctx, out, edit.label, edit.detail);
    } catch (e) { failed(ctx, 'save', e); }
    ctx.render();
    return out;
  }
  // #287: a save the service refused (the roadmap changed elsewhere in a way the edit cannot be
  // applied to): the screen shows the stored roadmap (set by save) and the reason; the Edit form
  // stays open with the values typed, or they show in the "Not saved" box when its item is gone
  function refused(ctx, out, item) {
    const reason = out.conflict.reason || 'The roadmap changed elsewhere: nothing was saved.';
    const stays = item && (out.roadmap?.stages || []).some((s) => (s.items || []).some((x) => x.id === item.id));
    lost = item && !stays ? { item, reason } : null;
    if (lost) return;
    if (item) {
      editing = item.id;
      kept = { id: item.id, inputs: item.inputs, mock: item.mock };
    }
    ctx.setError(reason);
  }

  // #195: before a start (Start, Resume, Run this stage; `scope`: a stage id), the items still to run
  // whose workflow pushes while the default development workflow merges locally are listed: Switch
  // them to the default (saved, then the start goes on), Start anyway, or Cancel. → the roadmap to
  // start from (the switched one), or null when cancelled.
  async function checkPushes(ctx, r, scope) {
    const items = r.stages.filter((st) => !st.disabled && (!scope || st.id === scope)).flatMap((st) => st.items).filter((x) => editable(x) && pushesAgainstDefault(x));
    if (!items.length) return r;
    const def = DefaultWorkflow.current();
    const names = items.map((x) => `${refs(x).map(RoadmapModel.issueLabel).join(' + ')} (${shortWorkflow(x.workflow)})`);
    const choice = await choiceDialog(
      plural(items.length, 'backlog_roadmap.items_will_push'),
      t('backlog_roadmap.items_push_while_default_merges', { count: items.length, items: names.join(', '), name: def.name }),
      [
        { id: 'switch', label: t('backlog_roadmap.switch_them_to_file', { file: DefaultWorkflow.label(def.file) }), line: t('backlog_roadmap.switch_line', { file: def.file }), primary: true },
        { id: 'anyway', label: t('backlog_roadmap.start_anyway'), line: t('backlog_roadmap.start_anyway_line') },
      ],
    );
    if (!choice) return null;
    if (choice === 'anyway') return r;
    const ids = new Set(items.map((x) => x.id));
    const stages = clone(r.stages);
    for (const x of stages.flatMap((st) => st.items)) if (ids.has(x.id)) Object.assign(x, { workflow: def.file, workflowName: def.name });
    const out = await api.saveRoadmap(ctx.projectId, withLead(r, stages), null, r.updatedAt || null);
    ctx.setData(out);
    // #287: refused (the roadmap changed elsewhere): nothing starts, the reason shows
    if (out?.conflict) { refused(ctx, out); return null; }
    return roadmapOf(out) || r;
  }

  // The bar's Pause (#391: its menu, after the stage or now; Cancel pause takes it back) and Stop (#269: asks first); true: done
  async function pauseAct(ctx, act) {
    if (act === 'pause') {
      [pauseOpen, menuOpen] = [!pauseOpen, false];
      ctx.render();
      focusMenu(pauseOpen ? '[role="menuitem"]' : '[data-rm="pause"]', '.rm-pause-wrap');
      return true;
    }
    if (act === 'stop' && !await confirmDialog(t('backlog_roadmap.stop_the_roadmap'), t('backlog_roadmap.the_roadmap_goes_back_to_a'), t('backlog_roadmap.stop'))) return true;
    const id = ctx.projectId;
    pauseOpen = false;
    ctx.setData(await (act === 'stop' ? api.pauseRoadmap(id, true) : act === 'cancel-pause' ? api.cancelRoadmapPause(id) : api.pauseRoadmap(id, false, act === 'pause-now' ? 'now' : 'stage')));
  }

  // The stage menu's Pause after current step (#368): one click, nothing is lost; its pause line says what it waits for. Its Stop (#412, `stop`): its live runs stop (stopRuns, run-controls.js, asks first); the engine then pauses the roadmap.
  async function pauseStage(ctx, stages, target, stop = false) {
    const { s } = locate(stages, target);
    if (stages[s]) await (stop ? stopRuns((stages[s].items || []).filter((x) => x.status === 'running' && x.runId).map((x) => x.runId), `${t('backlog_roadmap.stage_2')} ${s + 1}`) : api.pauseRoadmapStage(ctx.projectId, stages[s].id).then((d) => ctx.setData(d)));
  }

  // #284: Disable / Enable a stage: skipped while the roadmap runs; saved at once, Undo in its toast
  async function toggleStage(ctx, r, stages, target) {
    const { s } = locate(stages, target);
    if (!stages[s]) return;
    const off = !stages[s].disabled;
    stages[s].disabled = off; // always sent: a save that does not mention it keeps what is stored
    await save(ctx, r, stages, { label: t(off ? 'backlog_roadmap.disabled_stage_n' : 'backlog_roadmap.enabled_stage_n', { stage: s + 1 }), detail: off ? t('backlog_roadmap.the_roadmap_skips_it_while_it') : t('backlog_roadmap.it_runs_in_its_turn_again') });
  }

  // Run this stage (#141): only stage `s`'s items start, with Start's simulated choice and real-run
  // confirmation; earlier stages not done ask first (the Product Owner's order is a recommendation).
  async function runStage(ctx, r, s) {
    const stage = r.stages[s];
    if (!stage) return;
    const earlier = r.stages.slice(0, s).map((x, n) => (RoadmapModel.isOpen(x) ? n : -1)).filter((n) => n >= 0);
    if (earlier.length && !await confirmDialog(t('backlog_roadmap.run_stage_value_out_of_order', { value: s + 1 }), t('backlog_roadmap.earlier_stages_not_done', { count: earlier.length, stages: stagesText(earlier) }), t('backlog_roadmap.run_this_stage'))) return;
    if (!await checkPushes(ctx, r, stage.id)) return;
    const simulated = simulating(r);
    const real = !simulated && stage.items.some((x) => !x.mock && editable(x));
    if (real && !await confirmDialog(t('backlog_roadmap.run_stage_value', { value: s + 1 }), t('backlog_roadmap.its_items_run_as_real_runs'), t('backlog_roadmap.run'))) return;
    await window.RoadmapBaseNotice.started(ctx, simulated, stage.id);
  }

  // #194, #282: a station of an item's pipeline opens its run with that group open (the Run screen's steps).
  function openRunAt(el) {
    const box = el.closest('[data-rm-progress]');
    const runId = box.dataset.rmProgress;
    window.showRun(runId, { workflow: box.dataset.workflow || undefined });
    if (el.dataset.grouped) state.runs.get(runId)?.openGroups?.set(el.dataset.rmChip, true);
    scheduleRender();
  }

  // #196: the bar's "Show the item": the item that paused the roadmap, scrolled into view and marked.
  function showItem(id) {
    flashTo([.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#bl-list [data-item]'))].find((x) => x.dataset.item === id), 'center');
  }
  function flashTo(el, block) {
    if (!el) return;
    el.scrollIntoView({ block, behavior: 'smooth' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1600);
  }
  // #750: the header's "N disabled apart": the first disabled stage, scrolled to and marked; the next pages load until it is drawn
  // and, when the view hides it (Planned: nothing open in it), All shows it
  function showDisabled({ ctx }) {
    const find = () => document.querySelector('#bl-list .rm-stage.disabled');
    const loadUntilFound = () => {
      for (let k = 0; !find() && document.querySelector('#bl-list [data-rm-load-more]') && k < 100; k += 1) { loadMore(); ctx.render(); }
      return find();
    };
    let el = loadUntilFound();
    if (!el && ctx.setShowAll) { ctx.setShowAll(true); el = loadUntilFound(); }
    flashTo(el, 'start');
  }

  // Retry or Skip an item (its card's buttons, the paused roadmap's alert): a retry that would redo an
  // ended run's kept work asks first (#112, #170): resume that run or start from scratch; a skip that would start work too (#804, `r`: the roadmap): go on or stay paused
  async function itemAction(ctx, itemId, action, r = null) {
    const next = action === 'skip' ? RoadmapModel.nextAfterSkip(r, itemId) : null;
    const choice = next ? await skipDialog(next) : 'go_on';
    if (!choice) return;
    let out = await api.roadmapItem(ctx.projectId, itemId, action, ...(choice === 'stay' ? [undefined, true] : []));
    if (out?.kept) {
      if (await keptWorkDialog(out.kept) !== 'scratch') return;
      out = await api.roadmapItem(ctx.projectId, itemId, action, true);
    }
    ctx.setData(out);
    return out;
  }

  // #395 Move on (the card's button, the paused roadmap's alert): asks first, then parks the item; its   // gate keeps waiting for the owner, and Undo in the toast puts it back in its stage
  async function moveOn(ctx, x) {
    if (!x) return;
    const gate = x.run?.gate ? ` ("${brief(x.run.gate, 60)}")` : '';
    if (!await confirmDialog(t('backlog_roadmap.move_on_past_x', { x: numbers(x) }), t('backlog_roadmap.the_next_stage_starts_without_the', { gate }), t('backlog_roadmap.move_on'))) return;
    const out = await itemAction(ctx, x.id, 'park');
    undoToast(ctx, out, `Moved on past ${numbers(x)}`, 'Its run still waits at its gate for you.');
  }

  // ---- the ⋮ menus (#269 the bar's, #282 a stage's) and the earlier versions (#281) ----------------------
  const focusMenu = (sel, wrap = '.rm-menu-wrap') => /** @type {HTMLElement | null} */ (document.querySelector(`#bl-list ${wrap} ${sel}`))?.focus({ preventScroll: true });
  const menuIdOf = (b) => (b.dataset.rmReleaseMenu != null ? `release:${b.dataset.rmReleaseMenu}` : b.dataset.rmStageMenu); // #210: a release block's too
  const stageButtonOf = (id) => ['stage', 'release'].flatMap((k) => [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll?.(`#bl-list [data-rm-${k}-menu]`) || [])]).find((b) => menuIdOf(b) === id) || null;
  // #748: the stage menu opens and closes in the page, never by a redraw (scroll, paged cards, the stage stay put);
  // without its button in the page, the next draw shows it open; #131: placed in the window (Menu.place), a scroll closes it
  function openStageMenu(r, id) {
    const [btn, s] = [stageButtonOf(id), r.stages.findIndex((st) => st.id === id)];
    stageMenu = id;
    const release = btn?.dataset.rmReleaseMenu != null;
    if (!btn || (s < 0 && !release)) return;
    const wrap = /** @type {HTMLElement} */ (btn.closest('.bl-menu-wrap'));
    if (!wrap.querySelector('.rm-stage-menu')) wrap.insertAdjacentHTML('beforeend', release ? releaseMenuBody(btn.dataset) : stageMenuBody(r.stages[s], s, r.stages.length, r, !RoadmapModel.hasUnfinished(r.stages[s])));
    const menu = /** @type {HTMLElement} */ (wrap.querySelector('.rm-stage-menu'));
    btn.setAttribute('aria-expanded', 'true');
    Menu.place(menu, btn);
    stageBinding = Menu.bindMenu(menu, { anchor: btn, onClose: (why) => closeStageMenu(why === 'escape') });
    /** @type {HTMLElement | null} */ (menu.querySelector('[role="menuitem"]'))?.focus({ preventScroll: true });
  }
  // `keep`: the menu stays in the page, hidden (an entry's click still finds its stage), until the click is done
  function closeStageMenu(focus = false, keep = false) {
    const id = stageMenu;
    stageBinding?.close();
    [stageMenu, stageBinding] = [null, null];
    for (const menu of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll?.('#bl-list .rm-stage-menu') || [])) { if (keep) menu.hidden = true; else menu.remove(); }
    const btn = id != null ? stageButtonOf(id) : null;
    btn?.setAttribute('aria-expanded', 'false');
    if (focus) btn?.focus({ preventScroll: true });
    return id != null;
  }
  /** Closes the open ⋮ menu (a click elsewhere on the page): a stage's in the page; true when the bar's was open (to redraw). */
  function closeMenu() {
    const was = menuOpen || pauseOpen;
    closeStageMenu(); [menuOpen, pauseOpen] = [false, false];
    return was;
  }
  const focusBarButton = (pause) => focusMenu(...(pause ? ['[data-rm="pause"]', '.rm-pause-wrap'] : ['[data-rm-menu]']));
  /** Escape with the focus outside the open ⋮ menu (inside it, Menu.bindMenu has the keys): closes it, the focus back on its button. True when the key was the menu's. */
  function onKeyDown(e, ctx) {
    if (e.defaultPrevented || e.key !== 'Escape') return false; // the menu's own keys (Menu.bindMenu)
    if (stageMenu != null) { e.preventDefault?.(); closeStageMenu(true); return true; }
    const pause = pauseOpen;
    if (!closeMenu()) return false;
    e.preventDefault?.(); ctx.render(); focusBarButton(pause);
    return true;
  }
  // #748: a draw replaces the open menus' elements: they get the shared menu's keyboard and outside click again; the bar's close by a redraw (their outside: the page around the list)
  function bindMenus(list, rerender) {
    [barBinding, stageBinding].forEach((b) => b?.close());
    const bar = (menuOpen || pauseOpen) ? list?.querySelector?.(`${pauseOpen ? '.rm-pause-wrap' : '.rm-menu-wrap'} > .ui-menu`) : null;
    if (bar) Menu.place(bar, list.querySelector(pauseOpen ? '[data-rm="pause"]' : '[data-rm-menu]')); // #131: in the window too
    barBinding = bar ? Menu.bindMenu(bar, { anchor: list, onClose: (why) => { const pause = pauseOpen; [menuOpen, pauseOpen] = [false, false]; rerender(); if (why === 'escape') focusBarButton(pause); } }) : null;
    const [menu, btn, at] = stageMenu == null ? [] : [list?.querySelector?.('.rm-stage-menu:not([hidden])'), stageButtonOf(stageMenu), document.activeElement];
    if (menu && btn) Menu.place(menu, btn);
    stageBinding = menu && btn ? Menu.bindMenu(menu, { anchor: btn, onClose: (why) => closeStageMenu(why === 'escape') }) : null;
    if (stageBinding && (!at || at === document.body || at.isConnected === false)) menu.querySelector('[role="menuitem"]')?.focus({ preventScroll: true });
  }

  // #281: Undo in an edit's toast puts back what it changed (api.undoRoadmap → domains/roadmap/roadmap-undo.js), or says why it cannot
  function undoToast(ctx, out, title, detail) {
    if (!out?.edit?.id) return;
    const run = async () => {
      const back = await api.undoRoadmap(ctx.projectId, out.edit.id);
      if (ctx.current?.() === false) return; // the screen moved to another project meanwhile: its data stays, the undo was done
      ctx.setData(back);
      ctx.render();
    };
    window.showToast?.(title, detail || '', null, null, { action: { label: t('common.undo'), run } });
  }
  const numbers = (x) => refs(x).map(RoadmapModel.issueLabel).join(', '); // #207: "L-n" for a local issue
  const brief = (text, max = 40) => (String(text).length > max ? `${String(text).slice(0, max - 1)}…` : String(text));
  const stageName = (stage, s) => (stage?.name ? `stage "${brief(stage.name)}"` : `stage ${s + 1}`);

  // "Restore an earlier version…" (#281, the #rm-versions-modal dialog of backlog.js): the roadmap before each of the last edits,
  // newest first; Restore follows Undo's rule (the service refuses with the reason) and can itself be undone from its toast.
  const timeOf = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: zone() }); };
  async function openVersions(ctx) {
    const q = (sel) => document.querySelector(sel);
    const [modal, list, error] = [q('#rm-versions-modal'), q('#rm-versions'), q('#rm-versions-error')];
    if (!modal) return;
    const close = () => modal.classList.add('hidden');
    error.textContent = '';
    list.innerHTML = `<li class="muted small">${t('backlog_roadmap.loading')}</li>`;
    modal.classList.remove('hidden');
    q('#btn-rm-versions-close').onclick = close;
    q('#btn-rm-versions-close').focus({ preventScroll: true });
    let versions = [];
    try { versions = await api.roadmapVersions(ctx.projectId) || []; } catch (err) { error.textContent = errMsg(err); }
    list.innerHTML = versions.length
      ? versions.map((v) => `<li class="rm-version" data-testid="roadmap-version"><span class="rm-version-what" title="${esc(t('backlog_roadmap.the_roadmap_as_it_was_before', { label: v.label }))}"><b>${esc(v.label)}</b><span class="muted small">${esc(timeOf(v.at))}</span></span><button class="btn sm" type="button" data-rm-restore="${esc(v.id)}" title="${t('backlog_roadmap.put_the_roadmap_back_as_it')}">${t('backlog_roadmap.restore')}</button></li>`).join('')
      : `<li class="muted small">${t('backlog_roadmap.no_earlier_version_yet_one_is')}</li>`;
    list.onclick = async (e) => {
      const btn = e.target.closest('[data-rm-restore]');
      if (!btn) return;
      btn.disabled = true;
      try {
        const out = await api.restoreRoadmapVersion(ctx.projectId, btn.dataset.rmRestore);
        ctx.setData(out);
        close();
        ctx.render();
        undoToast(ctx, out, 'Restored an earlier version', 'The roadmap is as it was before that edit; items that started since kept their runs.');
      } catch (err) {
        // refused (an issue is planned elsewhere now, the version is gone): nothing changed
        error.textContent = errMsg(err);
        btn.disabled = false;
      }
    };
  }

  // The owner's buttons; true when the click was the roadmap's. A click outside the ⋮ or Pause menu (#391) closes it.
  async function onClick(e, ctx, data) {
    // a menu entry that is off says why (its tooltip): nothing to do, its menu stays
    if (e.target.closest('[role="menuitem"][aria-disabled="true"]')) return true;
    const closing = (menuOpen && !e.target.closest('.rm-menu-wrap')) || (pauseOpen && !e.target.closest('.rm-pause-wrap')) || (byReleaseOpen && !e.target.closest('.rm-by-release'));
    if (closing) menuOpen = pauseOpen = byReleaseOpen = false; // #421: the summary's By release list too
    // #282: a stage's menu closes on any click but its own button's: hidden at once (the click's
    // action may open a dialog), not redrawn, so the clicked control stays in the page (a checkbox
    // still gets its change, an entry still finds its stage); removed once the action is done (#748)
    const closingStage = stageMenu != null && !e.target.closest('[data-rm-stage-menu]') && !e.target.closest('[data-rm-release-menu]');
    if (closingStage) closeStageMenu(false, true);
    const mine = await clicked(e, ctx, data);
    if (closingStage) for (const m of document.querySelectorAll?.('#bl-list .rm-stage-menu[hidden]') || []) m.remove();
    // the bar's menu closes by a redraw: a stage menu just opened by this click opens again on the new list
    if (closing) { const id = stageMenu; closeStageMenu(); ctx.render(); if (id != null) openStageMenu(roadmapOf(data), id); }
    return mine;
  }
  // #432: the roadmap's clicks, in order: the first entry whose `selector` matches the click (or whose `acts` has the
  // clicked control's `data-rm`) runs with the click's context and the matched element. CLICKS act at once; EDITS work on
  // a copy of the stages and return 'handled' when they are done, or nothing: the roadmap is redrawn, a form or note focused
  const matched = (list, target, act) => {
    for (const h of list) {
      const el = h.acts ? (h.acts.includes(act) ? target.closest('[data-rm]') : null) : target.closest(h.selector);
      if (el) return [h, el];
    }
    return [];
  };
  async function clicked(e, ctx, data) {
    // #354: the Conflict map link opens the project's page on its tab (drawn with or without a roadmap)
    if (window.ProjectConflictMap?.onLinkClick(e)) return true;
    const r = roadmapOf(data);
    if (!r) return false;
    const c = { ctx, r, data, target: e.target };
    const [click, at] = matched(CLICKS, e.target);
    if (click) { click.run(c, at); return true; }
    c.act = e.target.closest('[data-rm]')?.dataset.rm;
    c.stages = clone(r.stages);
    try {
      const [edit, el] = matched(EDITS, e.target, c.act);
      if (!edit) return false;
      if (await edit.run(c, el) === 'handled') return true;
    } catch (err) {
      failed(ctx, 'edit', err);
    }
    ctx.render();
    // the form or note just opened: its first control gets the focus
    /** @type {HTMLElement | null} */ (document.querySelector('.rm [autofocus]'))?.focus({ preventScroll: true });
    return true;
  }
  // #748: no redraw (the bar's open menu closes in onClick)
  function toggleStageMenu({ r }, el) {
    const id = menuIdOf(el);
    const opening = stageMenu !== id;
    closeStageMenu(!opening);
    if (opening) openStageMenu(r, id);
  }
  function askOracleClicked({ ctx, r }, el) {
    const id = el.closest('[data-item]')?.dataset.item;
    const stage = r.stages.findIndex((s) => s.items.some((x) => x.id === id));
    const item = r.stages[stage]?.items.find((x) => x.id === id);
    if (item) window.GateOracle?.askAboutFailure({ item, roadmap: r, stage, project: ctx.projectId, run: state.runs?.get?.(item.runId)?.run || null });
  }
  function earlierClicked({ ctx }, el) {
    const first = el.closest('.rm')?.querySelector('.rm-stage')?.dataset.stage;
    pages.earlier += 1;
    ctx.render();
    document.querySelector(`#bl-list .rm-stage[data-stage="${first}"]`)?.scrollIntoView({ block: 'start' });
  }
  const CLICKS = [
    // #465: the base check's "View terminal" (#750) follows its suite log; #750: "N disabled apart" goes to the first disabled stage
    { selector: '.rm-base-check [data-term]', run: (c, btn) => window.BacklogLive.baseCheckTerm(c, btn) },
    { selector: '[data-rm-show-disabled]', run: showDisabled },
    // #269: the ⋮ button opens its menu (the first entry, plain or on/off, gets the focus) or closes it; #421: the summary's By release list
    { selector: '[data-rm-menu]', run: ({ ctx }) => { [menuOpen, pauseOpen] = [!menuOpen, false]; ctx.render(); focusMenu(menuOpen ? `:is(${window.Menu?.ENTRY || '[role="menuitem"]'})` : '[data-rm-menu]'); } },
    { selector: '[data-rm-summary-releases]', run: ({ ctx }) => { byReleaseOpen = !byReleaseOpen; ctx.render(); } },
    // #405: the header's Product Owner proposal drawer (its field gets the focus) and, with no stage, Plan Backlog issues (the Backlog's board)
    { selector: '[data-rm-proposal-open], [data-rm-proposal-close]', run: ({ ctx }, el) => { proposalOpen = 'rmProposalOpen' in el.dataset; ctx.render(); if (proposalOpen) /** @type {HTMLElement | null} */ (document.querySelector?.('#rm-proposal'))?.focus({ preventScroll: true }); } },
    { selector: '[data-rm-plan-backlog]', run: ({ ctx }) => ctx.showBoard?.() },
    { selector: '[data-rm-stage-menu]', run: toggleStageMenu }, // #282: a stage's ⋮ button, the same way (one menu open at a time)
    { selector: '[data-rm-release-menu]', run: toggleStageMenu }, // #210: a release block's
    { selector: '[data-rm-release-stop]', run: (c, el) => stopRuns([el.dataset.rmReleaseStop], t('backlog_roadmap.release_version', { version: el.dataset.rmReleaseName })) }, // #210: asks first (run-controls.js)
    { selector: '[data-rm-ask-oracle]', run: askOracleClicked }, // #271: the Oracle asked about the item's failure (gate-oracle.js)
    // #268: the Planned | All switch (and the empty state's "Show all items"); #375: an item's or a stage's footprint on the project city
    { selector: '[data-rm-view]', run: ({ ctx }, el) => ctx.setShowAll?.(el.dataset.rmView === 'all') },
    { selector: '[data-rm-map-item], [data-rm-map-stage]', run: ({ ctx, r, data }, el) => window.ProjectCityImpact?.fromRoadmap(ctx.projectId, r, data.issues, el.dataset) },
    { selector: '[data-rm-all-time]', run: ({ ctx }) => ctx.setSince?.('total') }, // #291: a release's empty state (its runs older than the date range): all time
    // #267: a stage's "+n done" chip unfolds its finished items, that stage only
    { selector: '[data-rm-done]', run: ({ ctx }, el) => { if (!unfolded.delete(el.dataset.rmDone)) unfolded.add(el.dataset.rmDone); ctx.render(); } },
    { selector: '[data-rm-earlier]', run: earlierClicked }, // #268: the page above; the stage that led the list stays where the owner reads
    // the pill of the station a run is at (#282) opens the run there
    { selector: '[data-rm-chip]', run: (c, el) => openRunAt(el) },
    { selector: '[data-rm-open]', run: toggleRow }, // a row's open control: its panel, in the page
    { selector: '[data-rm-findings]', run: toggleFindings }, // #187: a Security row's Show more / Show less (not its panel)
    // a link to an item of the roadmap inside the Roadmap (the paused roadmap's "Show the item" is the page alert's since #270)
    { selector: '[data-rm-goto]', run: (c, el) => showItem(el.dataset.rmGoto) },
    { selector: '[data-rm-release-run]', run: (c, el) => window.showRun(el.dataset.rmReleaseRun) }, // #260: a cut line's release run (#291: the release block's Open run)
    { selector: '[data-rm-open-releases]', run: () => showView('releases') }, // #291: a shipped release on the Releases screen
    { selector: '[data-rm-refresh]', run: (state, el) => window.RoadmapFiles.refreshClick(state, el) },
    { selector: '[data-rm-merge-wait]', run: ({ ctx, r }, el) => itemAction(ctx, el.dataset.item, el.dataset.rmMergeWait, r) }, // #807: the merge notice's Move on / Stack
    // #288: an item's ended run, resumed from a step (Resume from step…, resume-dialog.js)
    { selector: '[data-rm-resume]', run: (c, el) => { if (typeof openResumeDialog === 'function') openResumeDialog(el.dataset.rmResume); } },
  ];
  async function startClicked({ ctx, r }) {
    const simulated = simulating(r);
    // Resume on a stage run on its own (#141) goes on with that stage only
    // (a finished scope is not sent: #237); #243: a Resume's confirm says Resume
    const at = r.state === 'paused' ? scopedStage(r) : -1;
    const scope = at >= 0 ? r.stages[at].id : null;
    if (!await checkPushes(ctx, r, scope)) return 'handled';
    const real = !simulated && r.stages.some((s) => !s.disabled && (!scope || s.id === scope) && s.items.some((x) => !x.mock && editable(x)));
    const [title, body, label] = r.state !== 'paused'
      ? [t('backlog_roadmap.start_the_roadmap'), t('backlog_roadmap.start_the_roadmap_confirm'), t('backlog_roadmap.start')]
      : at >= 0
        ? [t('backlog_roadmap.resume_stage_title', { stage: at + 1 }), t('backlog_roadmap.resume_stage_confirm', { stage: at + 1 }), t('backlog_roadmap.resume')]
        : [t('backlog_roadmap.resume_the_roadmap'), t('backlog_roadmap.resume_the_roadmap_confirm'), t('backlog_roadmap.resume')];
    if (real && !await confirmDialog(title, body, label)) return 'handled';
    await window.RoadmapBaseNotice.started(ctx, simulated, scope);
  }
  // #206: the budget cap paused it; real runs start again (they cost money)
  async function budgetClicked({ ctx, act }) {
    if (act === 'budget-resume' && !await confirmDialog(t('backlog_roadmap.resume_anyway'), t('backlog_roadmap.the_roadmap_goes_on_past_the'), t('backlog_roadmap.resume'))) return 'handled';
    ctx.setData(await api.roadmapBudget(ctx.projectId, act === 'budget-raise' ? 'raise' : 'resume'));
  }
  async function clearClicked({ ctx, r }) {
    menuOpen = false; ctx.render();
    if (!await confirmDialog(t('backlog_roadmap.clear_the_roadmap'), t('backlog_roadmap.every_stage_is_removed_runs_in'), t('backlog_roadmap.clear'))) return 'handled';
    const out = await api.clearRoadmap(ctx.projectId); ctx.setData(out);
    undoToast(ctx, out, t('backlog_roadmap.cleared_the_roadmap'), plural(r.stages.length, 'backlog_roadmap.stages_removed'));
  }
  async function proposeClicked({ ctx, r, act }) {
    const text = /** @type {HTMLTextAreaElement | null} */ (document.querySelector('#rm-proposal'))?.value.trim();
    if (!text) return 'handled';
    let proposal;
    try { proposal = JSON.parse(text); } catch { throw new Error(t('backlog_roadmap.the_proposal_is_not_valid_json')); }
    if (act === 'replace' && r.stages.length && !await confirmDialog(t('backlog_roadmap.replace_the_roadmap'), t('backlog_roadmap.the_current_stages_are_removed_and'), t('backlog_roadmap.replace'))) return 'handled';
    const out = await api.proposeRoadmap(ctx.projectId, proposal, act === 'replace');
    proposalOpen = false; ctx.setData(out); // #405: the drawer closes once applied
    if (out.dropped?.length || out.awaitingOwner?.length) ctx.setError([[out.dropped, 'backlog_roadmap.already_in_the_roadmap_left_out'], [out.awaitingOwner, 'backlog.outside_issues_awaiting_approval']].filter(([l]) => l?.length).map(([l, key]) => t(key, { issues: l.map((n) => `#${n}`).join(', ') })).join(' · ')); // #90: unapproved outside issues too
    if (act === 'replace') undoToast(ctx, out, t('backlog_roadmap.replaced_the_roadmap'), plural(r.stages.length, 'backlog_roadmap.stages_gave_way'));
  }
  async function itemClicked({ ctx, r, stages, target }, el) {
    const [id, act] = [target.closest('[data-item]').dataset.item, el.dataset.rmItem];
    const item = act === 'allow-shared-files' && stages.flatMap((s) => s.items).find((x) => x.id === id); // #381: the owner's override, saved with Undo
    if (act === 'allow-shared-files') { if (item) { item.allowSharedFiles = true; await save(ctx, r, stages, { label: t('backlog_roadmap.allowed_shared_files_of_item', { item: numbers(item) }) }); } }
    else if (act === 'park') await moveOn(ctx, r.stages.flatMap((s) => s.items).find((x) => x.id === id));
    else await itemAction(ctx, id, act, r);
  }
  // the mode toggle: saved at once, on planned and failed items only
  async function modeClicked({ ctx, r, stages, target }, el) {
    const { s, n } = locate(stages, target);
    const item = stages[s]?.items[n];
    if (!item || !editable(item)) return 'handled';
    item.inputs = { ...item.inputs, [modeIn(item).key]: el.dataset.rmMode };
    if (modeIn(item).old) delete item.inputs.mode; // #630: an old `mode: validated` gives way to the validation picked
    await save(ctx, r, stages, { label: t('backlog_roadmap.changed_the_mode_of_item', { item: numbers(item) }), quiet: true });
    return 'handled';
  }
  async function saveClicked({ ctx, r, stages, target }) {
    const { s, n } = locate(stages, target);
    const item = stages[s]?.items[n];
    if (!item || !editable(item)) return 'handled';
    // #785: "Use the project's values": the saved values that differ go, at once, with Undo
    const useProject = !!target.closest('[data-wi-use-project]');
    if (useProject) item.inputs = Object.fromEntries(Object.entries(item.inputs).filter(([k]) => !WorkflowInputs.differing(inputDefs(item), item.inputs, runDefaults).includes(k)));
    else applyForm(item, target.closest('.rm-form'));
    editing = null; adding = false; kept = null;
    lost = null;
    await save(ctx, r, stages, { label: t(useProject ? 'backlog_roadmap.used_the_project_values_of_item' : 'backlog_roadmap.edited_the_inputs_of_item', { item: numbers(item) }), quiet: !useProject, form: item });
    return 'handled';
  }
  // #260: a cut line after the stage: named in the dialog (add, rename) or removed, saved at once
  async function releaseClicked({ ctx, r, data, stages }, el) {
    const lead = el.closest('[data-cut-lead]');
    if (lead) return leadReleaseClicked({ ctx, r, data, stages }, el, Number(lead.dataset.cutLead));
    const cut = el.closest('[data-cut-stage]');
    const stage = stages[cut ? Number(cut.dataset.cutStage) : locate(stages, el).s];
    if (!stage) return 'handled';
    const dir = { up: -1, down: 1 }[el.dataset.rmRelease];
    if (dir) {
      const name = RoadmapModel.moveRelease(stages, stages.indexOf(stage), dir); // #555: onto a stage with no cut line
      if (name != null) await save(ctx, r, stages, { label: t('backlog_roadmap.moved_the_release_name', { name }) });
    } else if (el.dataset.rmRelease === 'remove') {
      const name = stage.release?.name || ''; if (!await confirmDialog(t('backlog_roadmap.remove_the_cut_line'), t('backlog_roadmap.the_stages_after_it_no_longer', { name }), t('common.remove'))) return 'handled';
      delete stage.release; await save(ctx, r, stages, { label: t('backlog_roadmap.removed_the_cut_line_name', { name }).trim(), detail: t('backlog_roadmap.the_stages_after_it_no_longer_2') });
    } else {
      // #454: saved from the open dialog with a toast and Undo; refused (#287), the dialog stays with the
      // name and the reason, and the next try is made on the stored roadmap the answer carried
      const from = stage.release?.name || '';
      const at = stages.indexOf(stage);
      let base = { r, stages };
      // the dialog's suggestion reads the stages folded, as `at` counts them
      await ReleaseName.cutLineDialog(from, ctx, { ...data, roadmap: r }, at, async (name) => {
        const target = stage.id ? base.stages.find((s) => s.id === stage.id) : base.stages[at];
        // the stage was removed in the stored roadmap: nothing to save, the dialog says so
        if (!target) return 'The stage was removed elsewhere: nothing was saved.';
        target.release = { ...target.release, name }; // #555: a rename keeps the release entry (its id)
        const label = from ? t('backlog_roadmap.renamed_the_cut_line_name', { from, name }) : t('backlog_roadmap.set_the_cut_line_name', { name });
        const out = await save(ctx, base.r, base.stages, { label, dialog: true });
        if (!out?.conflict) return null;
        const stored = roadmapOf(out);
        base = { r: stored, stages: clone(stored?.stages || []) };
        return out.conflict.reason || 'The roadmap changed elsewhere: nothing was saved.';
      });
    }
    return 'handled';
  }
  // #555: a release with no stage of its own before it (`leadReleases[k]`): renamed or removed
  async function leadReleaseClicked({ ctx, r, data, stages }, el, k) {
    const leads = clone(r.leadReleases || []);
    const [rel, act] = [leads[k], el.dataset.rmRelease];
    const keep = (edit) => save(ctx, { ...r, leadReleases: leads }, stages, edit);
    if (rel && act === 'remove') {
      if (!await confirmDialog(t('backlog_roadmap.remove_the_cut_line'), t('backlog_roadmap.the_stages_after_it_no_longer', { name: rel.name }), t('common.remove'))) return 'handled';
      leads.splice(k, 1);
      await keep({ label: t('backlog_roadmap.removed_the_cut_line_name', { name: rel.name }).trim(), detail: t('backlog_roadmap.the_stages_after_it_no_longer_2') });
    } else if (rel && act === 'edit') {
      await ReleaseName.cutLineDialog(rel.name, ctx, { ...data, roadmap: r }, Math.max(0, rel.after), async (name) => {
        leads[k] = { ...rel, name };
        const out = await keep({ label: t('backlog_roadmap.renamed_the_cut_line_name', { from: rel.name, name }), dialog: true });
        return out?.conflict ? out.conflict.reason || 'The roadmap changed elsewhere: nothing was saved.' : null;
      });
    }
    return 'handled';
  }
  async function stageMoveClicked({ ctx, r, stages, target }, el) {
    const { s } = locate(stages, target);
    const up = el.dataset.rmStage === 'up';
    const t = RoadmapModel.moveStage(stages, s, up ? -1 : 1, drawnAt); // #426: past the stages the view hides; #555: the releases stay
    if (t < 0) return 'handled';
    await save(ctx, r, stages, { label: I18n.t(up ? 'backlog_roadmap.moved_stage_up' : 'backlog_roadmap.moved_stage_down', { stage: s + 1 }), detail: I18n.t('backlog_roadmap.it_is_stage_n_now', { stage: t + 1 }) });
    return 'handled';
  }
  async function itemMoveClicked({ ctx, r, stages, target }, el) {
    const { s, n } = locate(stages, target);
    const up = el.dataset.rmMove === 'up';
    const what = stages[s]?.items[n] ? numbers(stages[s].items[n]) : t('backlog_roadmap.an_item');
    moveItem(stages, s, n, up ? -1 : 1);
    await save(ctx, r, stages, { label: t(up ? 'backlog_roadmap.moved_item_up' : 'backlog_roadmap.moved_item_down', { what }) });
    return 'handled';
  }
  async function removeClicked({ ctx, r, stages, target }) {
    const { s, n } = locate(stages, target);
    const [gone] = stages[s].items.splice(n, 1);
    // its stage goes with its last item (the service drops empty stages): the toast says so
    const detail = stages[s].items.length ? '' : t('backlog_roadmap.its_stage_went_too', { stage: stageName(stages[s], s) });
    await save(ctx, r, stages, { label: gone ? t('backlog_roadmap.removed_value_from_the_roadmap', { value: numbers(gone) }) : t('backlog_roadmap.removed_an_item_from_the_roadmap'), detail });
    return 'handled';
  }
  // #748 "Remove from roadmap": asks first; the stage, its items and its cut line leave the roadmap, never the issues
  async function removeStageClicked({ ctx, r, stages, target }) {
    const { s } = locate(stages, target);
    const stage = stages[s];
    if (!stage || !may(r, r.stages[s]).removeStage.allowed) return 'handled';
    const cut = stage.release?.name ? ` ${t('backlog_roadmap.remove_stage_release', { name: stage.release.name })}` : '';
    if (!await confirmDialog(t('backlog_roadmap.remove_stage_and_items', { stage: s + 1, count: (stage.items || []).length }), `${t('backlog_roadmap.remove_stage_detail')}${cut}`, t('common.remove'))) return 'handled';
    stages.splice(s, 1);
    await save(ctx, r, stages, { label: t('backlog_roadmap.removed_stage_from_the_roadmap', { stage: stageName(stage, s) }) });
    return 'handled';
  }
  // #210 a release block's "Remove from the roadmap": asks first, then the service drops its entry (a locked one too); its run stays in the history.
  // #253: a block with no entry (placed from its run) is removed by its version (the service marks it in removedReleases)
  async function removeReleaseClicked({ ctx }, el) {
    const version = el.dataset.rmReleaseName;
    const entry = el.dataset.rmReleaseEntry || null;
    if (!await confirmDialog(t('backlog_roadmap.remove_release_from_roadmap', { name: t('backlog_roadmap.release_version', { version }) }), '', t('common.remove'))) return 'handled';
    try { const out = await api.removeRoadmapRelease(ctx.projectId, entry, entry ? null : version); ctx.setData(out); undoToast(ctx, out, t('backlog_roadmap.removed_the_cut_line_name', { name: version }), entry ? t('backlog_roadmap.the_stages_after_it_no_longer_2') : ''); } catch (err) { failed(ctx, 'save', err); }
    ctx.render(); return 'handled';
  }
  const EDITS = [
    { acts: ['start'], run: startClicked },
    { acts: ['base-update', 'base-continue'], run: ({ ctx, act }) => window.RoadmapBaseNotice.choose(ctx, act === 'base-update' ? 'update' : 'continue') }, // #805
    { selector: '[data-rm-run-stage]', run: async ({ ctx, r, stages, target }) => { await runStage(ctx, r, locate(stages, target).s); } },
    { selector: '[data-rm-pause-stage], [data-rm-stop-stage]', run: async ({ ctx, stages, target }) => { await pauseStage(ctx, stages, target, !!target.closest('[data-rm-stop-stage]')); } },
    { selector: '[data-rm-remove-stage]', run: removeStageClicked },
    { selector: '[data-rm-release-entry], [data-rm-release-version]', run: removeReleaseClicked }, // #210, #253
    { acts: ['budget-raise', 'budget-resume'], run: budgetClicked },
    { acts: ['pause', 'pause-stage', 'pause-now', 'cancel-pause', 'stop'], run: async ({ ctx, act }) => (await pauseAct(ctx, act) ? 'handled' : undefined) },
    { acts: ['simulate'], run: ({ ctx, r }) => { simulate = !simulating(r); ctx.render(); focusMenu('[data-rm="simulate"]'); return 'handled'; } }, // #750: the ⋮ menu stays open
    { acts: ['clear'], run: clearClicked },
    { acts: ['versions'], run: async ({ ctx }) => { menuOpen = false; ctx.render(); await openVersions(ctx); return 'handled'; } },
    { acts: ['propose', 'replace'], run: proposeClicked },
    { selector: '[data-rm-item]', run: itemClicked },
    { selector: '[data-rm-mode]', run: modeClicked },
    { selector: '[data-rm-edit]', run: ({ target }) => { editing = target.closest('[data-item]').dataset.item; adding = false; kept = null; } },
    { selector: '[data-rm-cancel]', run: () => { editing = null; adding = false; kept = null; } },
    { selector: '[data-rm-addinput]', run: () => { adding = true; } },
    { selector: '[data-rm-conflict-dismiss]', run: () => { lost = null; } },
    { selector: '[data-rm-save]', run: saveClicked },
    { selector: '[data-wi-use-project]', run: saveClicked },
    { selector: '[data-rm-release]', run: releaseClicked },
    { selector: '[data-rm-toggle-stage]', run: async ({ ctx, r, stages, target }) => { await toggleStage(ctx, r, stages, target); return 'handled'; } },
    { selector: '[data-rm-addnote]', run: ({ r, stages, target }) => { noteEditing = r.stages[locate(stages, target).s]?.id ?? null; } },
    { selector: '[data-rm-stage]', run: stageMoveClicked },
    { selector: '[data-rm-move]', run: itemMoveClicked },
    { selector: '[data-rm-remove]', run: removeClicked },
  ];

  // The stage's name and note: saved when they change (the Edit form saves with its Save button).
  async function onChange(e, ctx, data) {
    const r = roadmapOf(data);
    const el = e.target;
    if (r && el.matches('[data-rm-live]')) {
      await setLive(ctx, r, el.checked);
      return true;
    }
    // #268: the date range (remembered by the owner)
    if (el.matches('[data-rm-since]')) {
      ctx.setSince?.(el.value);
      return true;
    }
    if (el.matches('[data-rm-by-epic]')) {
      byEpic = el.checked;
      try { localStorage.setItem(BY_EPIC_KEY, byEpic ? '1' : ''); } catch { /* storage unavailable */ }
      ctx.render();
      return true;
    }
    // #269: the filter row's epic (backlog.js keeps the choice, shared with the Board)
    if (el.matches('[data-rm-epic]')) {
      ctx.setEpic?.(el.value);
      return true;
    }
    // #291: the Releases filter (remembered by backlog.js with the others)
    if (el.matches('[data-rm-release-filter]')) {
      ctx.setRelease?.(el.value);
      return true;
    }
    if (!r || !el.closest('.rm-stage')) return false;
    const name = el.matches('[data-rm-name]');
    if (!name && !el.matches('[data-rm-note]')) return false;
    try {
      const stages = clone(r.stages);
      const { s } = locate(stages, el);
      const before = stages[s].name || '';
      if (name) stages[s].name = el.value;
      else { stages[s].note = el.value; noteEditing = null; }
      await save(ctx, r, stages, name
        ? { label: t('backlog_roadmap.renamed_stage_value', { value: s + 1 }), detail: `${before ? `"${brief(before)}"` : 'No name'} → ${el.value.trim() ? `"${brief(el.value.trim())}"` : 'no name'}` }
        : { label: t('backlog_roadmap.changed_the_note_of_stage_value', { value: s + 1 }), quiet: true });
    } catch (err) {
      failed(ctx, 'edit', err);
      ctx.render();
    }
    return true;
  }

  // Drag: an item onto another stage (or item: before it), an issue onto another item. While
  // dragging, the target under the cursor is marked (#163): the item an issue joins, the line where
  // an item lands, or a refused item with its reason (`data-drop-why`).
  let dragging = null;
  let over = null; // { key, ok }: the target marked last
  let marked = [];
  function clearMarks() {
    for (const el of marked) { el.classList.remove('rm-drop-target', 'rm-drop-before', 'rm-drop-end', 'rm-drop-denied'); delete el.dataset.dropWhy; }
    marked = [];
    over = null;
  }
  function mark(el, cls, why) {
    el.classList.add(cls);
    if (why) el.dataset.dropWhy = why;
    marked.push(el);
  }
  function onDragStart(e) {
    const issue = e.target.closest('[data-drag-issue]');
    const item = e.target.closest('[data-drag-item]');
    if (issue) dragging = { issue: Number(issue.dataset.dragIssue), from: issue.dataset.from };
    else if (item) dragging = { item: item.dataset.item };
    else return;
    e.stopPropagation();
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', JSON.stringify(dragging));
  }
  function onDragOver(e, data) {
    const stageEl = dragging ? e.target.closest('[data-drop-stage]') : null;
    if (!stageEl) { clearMarks(); return; }
    const itemEl = e.target.closest('[data-item]');
    const key = itemEl ? `item:${itemEl.dataset.item}` : `stage:${stageEl.dataset.dropStage}`;
    if (over?.key !== key) {
      clearMarks();
      let ok = true;
      if (dragging.issue) {
        const why = dropProblem(roadmapOf(data)?.stages, dragging, itemEl?.dataset.item);
        ok = !why;
        // its own item stays unmarked while the drag has just started there; once the cursor has
        // left it, coming back shows why it is refused ("already in this item")
        const home = itemEl?.dataset.item === dragging.from;
        if (!home) dragging.left = true;
        if (!home || dragging.left) mark(itemEl || stageEl, ok ? 'rm-drop-target' : 'rm-drop-denied', why);
      } else if (itemEl?.dataset.item === dragging.item) {
        ok = false;
      } else if (itemEl) {
        mark(itemEl, 'rm-drop-before');
      } else {
        mark(stageEl, 'rm-drop-end');
      }
      over = { key, ok };
    }
    if (over.ok) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
  }
  // The drag ended (dropped or cancelled): the marks go.
  function onDragEnd() {
    dragging = null;
    clearMarks();
  }
  async function onDrop(e, ctx, data) {
    const d = dragging;
    onDragEnd();
    const r = roadmapOf(data);
    const stageEl = e.target.closest('[data-drop-stage]');
    if (!d || !r || !stageEl) return;
    e.preventDefault();
    try {
      const stages = clone(r.stages);
      const targetItem = e.target.closest('[data-item]')?.dataset.item;
      const t = Number(stageEl.dataset.dropStage);
      let label;
      if (d.issue) {
        const why = dropProblem(stages, d, targetItem);
        if (why) { ctx.setError(why); ctx.render(); return; }
        const onto = stages.flatMap((st) => st.items).find((x) => x.id === targetItem);
        label = `Moved #${d.issue} ${onto ? `into the item of ${numbers(onto)}` : `to stage ${t + 1}`}`;
        moveIssue(stages, d.issue, d.from, targetItem);
      } else {
        const s = stages.findIndex((st) => st.items.some((x) => x.id === d.item));
        if (s < 0 || targetItem === d.item) return;
        const [item] = stages[s].items.splice(stages[s].items.findIndex((x) => x.id === d.item), 1);
        const at = targetItem ? stages[t].items.findIndex((x) => x.id === targetItem) : -1;
        stages[t].items.splice(at < 0 ? stages[t].items.length : at, 0, item);
        label = `Moved ${numbers(item)} ${s === t ? `within stage ${t + 1}` : `to stage ${t + 1}`}`;
      }
      await save(ctx, r, stages, { label });
    } catch (err) {
      failed(ctx, 'drop', err);
      ctx.render();
    }
  }

  /** A new stage at the end with the assign dialog's issues: one item (group) or one per issue; `reason`/`modeReason`/`origin`: the Product Owner's. */
  // then: the items' chain (#134), from the Assign dialog's "When it finishes"
  async function addStage(ctx, data, { issues: asked, workflow, workflowName, inputs, mock, group, reason, modeReason, origin, then, cost, agentOverrides, estimated, workflowFallback }) {
    // #253: an epic groups issues, it is never planned as work
    const issues = asked.filter((i) => !i?.isEpic);
    if (!issues.length) return;
    const r = roadmapOf(data);
    const stages = clone(r?.stages);
    const why = { ...(reason ? { reason } : {}), ...(modeReason ? { modeReason } : {}), ...(origin ? { origin } : {}), ...(then ? { then } : {}), ...(cost ? { cost } : {}), ...(estimated?.length ? { estimated } : {}), // #162
      ...(workflowFallback ? { workflowFallback } : {}), // #278: the PO's note on a type's missing workflow
      // #262: the provider / model / effort per agent chosen in the Assign dialog
      ...(agentOverrides && Object.keys(agentOverrides).length ? { agentOverrides } : {}) };
    const items = group ? [{ workflow, workflowName, inputs, mock, issues, ...why }] : issues.map((n) => ({ workflow, workflowName, inputs, mock, issues: [n], ...why }));
    stages.push({ name: '', note: '', items });
    const out = await api.saveRoadmap(ctx.projectId, withLead(r, stages), `Added ${issues.map((i) => `#${i.number}`).join(', ')} to the roadmap`, data?.roadmap?.updatedAt || null);
    ctx.setData(out);
    if (out?.conflict) refused(ctx, out);
  }

  // #204: a live reload waits while the owner drags, edits an item or a stage's note, or has a ⋮ menu
  // open (#282: a redraw would take the focus from its entries); Reload in the Edit form's "The
  // roadmap changed" notice closes the form (its values were not saved).
  const busy = () => !!(dragging || editing || noteEditing || menuOpen || pauseOpen || stageMenu != null);
  function closeEdit() {
    editing = null;
    adding = false;
    kept = null;
    noteEditing = null;
  }

  window.BacklogRoadmap = {
    addStage,
    alerts,
    badge,
    busy,
    changedElsewhere,
    closeEdit,
    closeMenu,
    dropProblem,
    html,
    liveBanner,
    loadMore,
    mergeState: (data, light) => window.BacklogLive?.mergeState(data, light) ?? null, // #491 backlog-live.js
    mountChain,
    mounted,
    moveIssue,
    onChange,
    onClick,
    onDragEnd,
    onDragOver,
    onDragStart,
    onDrop,
    onKeyDown,
    patch: (list, markup) => window.BacklogLive?.patch(list, markup) ?? ((list.innerHTML = markup), false),
    tick,
  };
})();
