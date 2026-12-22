/* global api */
// The shell owns state.runs and calls renderRunScreen while this view is active.
// See run-header.js for progress, gate-panel.js for choices and run-events.js for the event table.

// Gates stay inline above the steps. Local preview puts artifacts next to the choices (#108).
function renderRunGates() {
  const v = selectedView();
  const box = $('#run-gates');
  const paint = () => v.gateAnalyses?.size && window.paintGateAnalyses(box, v.gateAnalyses);
  const gates = [...v.approvals.values()];
  // the gates answered from this window, until approval.resolved confirms them (#603)
  const answered = [...(v.answered?.values() || [])];
  box.classList.toggle('hidden', !gates.length && !answered.length);
  // the interface language too (#30: translated choices and causes redraw on a language change)
  const key = JSON.stringify([state.runId, !!v.past, gates.map((g) => [g.run_id, g.approval_id, g.step_id, g.choices, g.approve, g.reject]),
    answered.map((a) => [a.gate.approval_id, a.note]), window.I18n?.getLanguage?.()]);
  // A run's title can arrive between selecting a choice and confirming it. Refresh only
  // the heading so the choice, draft and focus stay with the same approval.
  const label = v.run ? runLabel(v.run) + ' · ' : '';
  if (box.dataset.key === key) {
    if (box.dataset.runLabel !== label) {
      box.querySelectorAll('[data-gate-run-label]').forEach((node) => { node.textContent = label; });
      box.dataset.runLabel = label;
    }
    paint();
    return;
  }
  box.dataset.runLabel = label;
  box.dataset.key = key;
  // #438: the options in the gate's order (Approve first, Stop / Reject last)
  const choiceRows = (g) => (g.choices ? gateChoices(g).map((c) => ({ c, key: String(c.id), label: c.label }))
    : [{ c: { id: true }, key: 'approve', label: g.approve?.label || t('common.approve') }, { c: { id: false }, key: 'reject', label: g.reject?.label || t('run.reject') }]);
  box.innerHTML = gates.map((raw) => { // #767 the Oracle's advice, when it names an option, is the card's one recommendation
    const g = v.past || typeof runGateAdvised !== 'function' ? raw : runGateAdvised(raw), validation = g.step_id === 'developer_check';
    const ci = !v.past && gates.length === 1 && g.step_id === 'ci_failed';
    const rows = choiceRows(g);
    const buttons = gateOptionsHtml(g, rows, (c) => (typeof c.id === 'boolean' ? `data-testid="run-gate-choice" data-answer="${c.id}"`
      : `data-choice="${esc(c.id)}"${c.intent ? ` data-intent="${esc(c.intent)}" title="${esc(c.title)}"` : ''}${c.feedback_required ? ' data-needs-text="1"' : ''} data-testid="run-gate-choice"`)) + (validation ? '' : window.GateOracle?.gateOracleButtonHtml(g) || '');
    // the text field: open when optional; closed until "Ask for changes" (an answer that needs it) is clicked
    const field = gateFeedbackHtml(g, { textareaClass: 'run-gate-feedback', rows: 3, fallback: t('run.instructions_optional') });
    const { parts, notes, message, envText, card } = runGateContent(g, validation, ci);
    const analysis = `<div class="small hidden" data-gate-analysis="${esc(g.approval_id)}"><b>${t('run.oracle_gate_analysis')}</b><p class="gate-card-what" data-testid="gate-oracle-analysis"></p></div>`;
    const turns = validation || ci ? window.gateNextTurnsHtml?.(g.run_id, g) || '' : '';
    const tools = gateToolsHtml(g, { previewOnly: validation });
    // Keep the decision and its consequences visible. Diagnostics stay available in Details.
    const technical = ci ? analysis + tools : '';
    const main = `${runGateHeadHtml(g, label, validation, ci)}
      ${card}${ci ? '' : analysis}${validation || ci ? '' : tools}<div class="row gate-choices run-gate-actions">${buttons}</div>${field}${envText ? gateFooterHtml({ ...g, message: '', brief: null, shape: g.shape && { ...g.shape, details: [] } }) : gateFooterHtml(g, technical + turns + parts.reportHtml + notes.notesHtml, { fullHtml: message, tools: validation ? tools : '' })}`;
    const side = validation ? '' : gateSideHtml(g), rec = gateShapeOf(g).recommend?.key;
    return `<div class="run-gate ${gateStatusClass(g)}${ci ? ' run-ci-decision' : ''}${validation ? ' run-validation' : ''}${side ? ' run-gate-wide' : ''}" data-testid="run-gate" data-approval="${esc(g.approval_id)}" data-run="${esc(g.run_id)}"${rec ? ` data-recommend="${esc(rec)}"` : ''}>${side ? `<div class="run-gate-main">${main}</div>${side}` : main}</div>`;
  }).join('') + answered.map(({ gate: g, note }) => `<div class="run-gate run-gate-answered" data-testid="run-gate" data-approval="${esc(g.approval_id)}" data-run="${esc(g.run_id)}"><div class="run-gate-head"><b>${esc(note)}</b><span class="muted small mono">${esc(`step: ${g.step_id}`)}</span></div></div>`).join('');
  if (v.past) {
    for (const action of box.querySelectorAll('button, input, textarea, select')) {
      if (action.hasAttribute('data-gate-oracle')) continue;
      action.disabled = true;
      action.title = t('runchat.this_gate_waits_in_another_app');
    }
  } else mountGateSides(box);
  paintGateApps();
  paint();
}

// A gate card's content (split from renderRunGates for the complexity limit): a report (#290: the release summary),
// then the release notes (#224: a release's Ship gate) lead, as Markdown, above the rest of the message; #30: a
// check_environment gate says its cause in one line instead of its card; #166: the "New dependency" gate's
// packages lead its card; #438: the card in its fixed shape, Details last.
function runGateContent(g, validation, ci) {
  const parts = typeof gateReportParts === 'function' ? gateReportParts(g) : { reportHtml: '', message: g.message || '' };
  const notes = window.gateNotesParts?.(g.run_id || g.runId, parts.message) || { notesHtml: '', message: parts.message };
  const message = `<pre class="run-gate-message" data-testid="run-gate-message">${esc(notes.message.replace(/[✖✔]\s?/g, ''))}</pre>`;
  const envText = typeof gateEnvironmentText === 'function' ? gateEnvironmentText(g) : '';
  const card = envText ? `<p class="gate-card-what" data-testid="check-environment-message">${esc(envText)}</p>` : (typeof gateDependenciesHtml === 'function' ? gateDependenciesHtml(g) : '') + gateCardHtml(g.run_id, g, { decisionOnly: validation, deferTurns: ci });
  return { parts, notes, message, envText, card };
}

// A gate card's heading: the question (a CI decision) or "Approval required", the status badge, the run and the step
function runGateHeadHtml(g, label, validation, ci) {
  const badge = validation || ci ? '' : window.gateStatusBadgeHtml?.(g) || '';
  return `<div class="run-gate-head"><b>${ci ? t('run.banner_question') : t('run.approval_required')}</b>${badge}<span class="muted small mono"><span data-gate-run-label>${esc(label)}</span>${esc(`step: ${g.step_id}`)}</span></div>`;
}

// A click on a gate card's button answers that gate (true/false or a choice id) with the run's id,
// so it works for any run in progress. The accepted answer leaves the run's gates at once (the card
// says "Answered", or when a gate answered elsewhere was; the badge and the menu follow, #603);
// approval.resolved only confirms it. A choice that needs the feedback text (feedback_required) is
// not sent without one.
function onRunGateClick(e) {
  if (state.runs.get(state.runId)?.past) return;
  const tool = e.target.closest('[data-gate-tool]');
  if (tool) { onGateTool(e, tool.closest('.run-gate')?.dataset.run); return; }
  if (e.target.closest('[data-gate-feedback-cancel]')) { gateCloseFeedback(e.target.closest('.run-gate')); return; }
  // #438: a radio picks an option; Confirm answers the picked one (the recommended one unless another was picked)
  if (typeof gatePickOption === 'function' && gatePickOption(e.target.closest('.run-gate'), e.target)) return;
  const b = e.target.closest('[data-gate-confirm]') ? gatePickedButton(e.target.closest('.run-gate')) : e.target.closest('button[data-answer], button[data-choice]');
  const card = b?.closest('.run-gate');
  if (!card) return;
  // redesign (2026-11-28): "Ask for changes" first opens the request field; its Send answers the gate
  if (gateOpenFeedback(card, b)) return;
  const answer = b.dataset.choice !== undefined ? b.dataset.choice : b.dataset.answer === 'true';
  const text = card.querySelector('.run-gate-feedback');
  if (b.dataset.needsText && !text?.value.trim()) { showToast(t('run.write_your_request_first'), t('run.textcontent_sends_the_text_to_the', { textContent: b.textContent })); text?.focus({ preventScroll: true }); return; }
  const buttons = card.querySelectorAll('button');
  buttons.forEach((x) => (x.disabled = true));
  const send = () => PasteImage.settle(text)
    .then(() => {
      // intent: "Accept and save to issue #n" (#125); images pasted into the feedback (#130)
      const images = PasteImage.attachments(text);
      const extra = images.length ? [b.dataset.intent || null, images] : b.dataset.intent ? [b.dataset.intent] : [];
      return api.resolveApproval(card.dataset.approval, answer, text?.value || '', card.dataset.run, ...extra);
    })
    .then((ok) => {
      if (ok === false) { buttons.forEach((x) => (x.disabled = false)); showToast(t('run.the_gate_did_not_accept_the'), t('run.it_needs_a_text_or_it')); return; }
      const note = ok?.already_answered ? t('run.already_answered_at', { time: TimeZone.formatTime(ok.answered_at, TimeZone.current()) }) : t('run.answered');
      const run = state.runs.get(card.dataset.run);
      const gate = run?.approvals.get(card.dataset.approval);
      if (gate) { run.approvals.delete(gate.approval_id); (run.answered ||= new Map()).set(gate.approval_id, { gate, note }); }
      const actions = card.querySelector('.run-gate-actions');
      if (actions) actions.textContent = note;
      scheduleRender();
    })
    .catch((err) => { buttons.forEach((x) => (x.disabled = false)); showToast(t('run.could_not_answer_the_gate'), errMsg(err)); });
  // the answer opposite to the gate's recommendation asks once (#213); any other is sent at once
  // (data-recommend on the card: the recommended answer, approve / reject or a choice id)
  const key = typeof answer === 'boolean' ? (answer ? 'approve' : 'reject') : String(answer);
  if (!card.dataset.recommend || key === card.dataset.recommend || b.hasAttribute('data-gate-feedback-send')) { send(); return; }
  confirmRunChoice(card, b, answer).then((ok) => (ok ? send() : buttons.forEach((x) => (x.disabled = false))));
}

// Brings the Run screen's gate card into view and focuses the PR question or the first answer.
function focusRunGate() {
  requestAnimationFrame(() => {
    const card = $('#run-gates .run-gate');
    const notice = card?.closest('.run-notice');
    if (notice?.dataset.prGate === 'closed') {
      notice.dataset.prGate = 'open';
      window.PrMonitorCard.syncGateToggle?.(notice);
    }
    const heading = notice?.dataset.prGate === 'open' && window.PrMonitorCard.gateHeading(card);
    // scrolls the Run view only, never the page (#208: scrollIntoView also scrolled the page sideways)
    const view = card?.closest('.view');
    if (card && view) {
      const c = card.getBoundingClientRect(), v = view.getBoundingClientRect();
      if (c.top < v.top) view.scrollTop -= v.top - c.top;
      else if (c.bottom > v.bottom) view.scrollTop += Math.min(c.bottom - v.bottom, c.top - v.top);
    }
    (heading || card?.querySelector('.run-gate-actions button'))?.focus({ preventScroll: true });
  });
}

function switchTab(tab) {
  if (tab !== 'terminals') window.RunTerminals?.close();
  if (tab !== 'activity') closeRunActivity();
  if (tab !== 'events') window.RunDiagnostics?.close();
  state.tab = tab;
  $('#view-run').querySelectorAll('.tab[data-tab]').forEach((t) => { t.classList.toggle('active', t.dataset.tab === tab); t.setAttribute('aria-selected', String(t.dataset.tab === tab)); });
  for (const panel of ['events', 'artifacts', 'terminals']) $('#tab-' + panel).classList.toggle('hidden', tab !== panel);
  $('#run-activity').classList.toggle('hidden', tab !== 'activity');
  $('#run-layout').classList.toggle('run-layout-summary', tab === 'summary');
  $('#run-layout').classList.toggle('run-layout-events', tab === 'events'); // the table takes the steps' room
  scheduleRender();
}

function renderRunScreen() {
  if ($('#view-run').querySelector('.tab[data-tab].active')?.dataset.tab !== state.tab) switchTab(state.tab); // select the default tab when the run changes
  renderRunTabRow();
  renderRunBanner();
  renderPauseBanner();
  renderHotfixBanner();
  renderChainBanner();
  renderRunGates();
  window.PrMonitorCard?.renderRun(selectedView()); // #809: the PR monitor's card, while the run waits for its merge
  renderRunSummary();
  if (state.tab === 'summary' && $('#run-step-details').open) renderSteps();
  window.RunOverview?.render(selectedView(), { receiptOnly: state.tab !== 'summary' });
  renderSessions();
  // the tab's count follows the selected run even while another tab shows
  const files = window.RunDeliveries?.filesFor?.(state.runId);
  if (state.tab === 'terminals') window.RunTerminals?.render(selectedView());
  else if (state.tab === 'activity') renderRunActivity(selectedView());
  else if (state.tab === 'artifacts') window.RunDeliveries?.render(selectedView(), files);
  else if (state.tab === 'events') {
    window.RunDiagnostics?.render(selectedView());
    renderEvents();
  }
}

function liveDuration(s) {
  if (s.closed_at) return s.duration_ms;
  return Date.now() - (s.localOpenedAt || Date.parse(s.opened_at));
}

// Whether a run has changes to review (#118): a git worktree, or files its developer reported.
function hasChanges(runId) {
  return (state.runs.get(runId)?.events || []).some((e) => e.type === 'worktree.ready' || (e.type === 'step.finished' && Array.isArray(e.output?.files_changed)));
}

// #203: which tests the run wrote and ran, as badges ("Unit tests: Off", warn when off), the
// value's source (workflow default / chosen for this run) on hover; '' for other workflows.
function testsPlanHtml(plan) {
  if (!Array.isArray(plan) || !plan.length) return '';
  return `<div class="small run-tests-plan">${plan.map((p) => `<span class="badge${p.value === 'off' ? ' warn' : ''}" title="${esc(`${p.label}: ${p.value_label} (${p.source})${p.value === 'off' ? ': nothing of it is tested in this run' : ''}`)}">${esc(p.label)}: ${esc(p.value_label)}</span>`).join(' ')}</div>`;
}

// #396: a run that went on to the build without a green suite (the owner's policy on a suite red
// only outside the change, or Continue at the test gate), as a warn badge; its failures and their
// class on hover. '' for a run tested green or without a suite. #71: nothing to test, a neutral badge;
// #81: test files but no test runner, a neutral badge too.
function testedPillHtml(r) {
  if (r.tested === 'no test command') return ` <span class="badge" data-testid="run-tested-pill" title="${esc(t('run.no_test_command_tip'))}">${t('run.no_test_command')}</span>`;
  if (r.tested === 'no tests') return ` <span class="badge" data-testid="run-tested-pill" title="${esc(t('run.no_tests_tip'))}">${t('run.no_tests')}</span>`;
  if (r.tested !== 'not green') return '';
  const fails = (r.testedFailures || []).map((f) => `${f.test}${f.file ? ` (${f.file})` : ''}${f.class ? `: ${f.class}` : ''}`);
  const title = `${t('run.reached_the_build_without_a_green_suite')}${fails.length ? `\n${fails.join('\n')}` : ''}`;
  return ` <span class="badge warn" data-testid="run-tested-pill" title="${esc(title)}">${t('run.not_tested_green')}</span>`;
}

// #304: a suite step with `scope: affected`, its latest round as a card: the scope (the affected test
// files, then the whole suite once), why each file ran (output.selection) and the logs. '' when no
// suite step of the run selected its files. A step that runs the files it lists (the red check: every
// reason is "listed by <step>") reads "Listed tests", not the change's affected set.
const SUITE_REASONS_SHOWN = 6;
function suiteCardsHtml(runId, stepNames) {
  const last = new Map();
  for (const e of state.runs.get(runId)?.events || []) {
    if (e.type === 'step.finished' && e.output?.kind === 'suite' && e.output.selection) last.set(e.step_id, e.output);
  }
  return [...last].map(([stepId, out]) => {
    const sel = out.selection;
    const listed = Object.values(sel.reasons || {}).length > 0 && Object.values(sel.reasons).every((why) => /^listed by /.test(why));
    const scope = t(sel.mode === 'all' ? 'run.suite_whole' : listed ? 'run.suite_listed' : out.affected && out.scope === 'full' ? 'run.suite_affected_then_whole' : 'run.suite_affected_only');
    // #41: the engine's English "listed by <step>" / "the N test file(s) the step lists" redrawn in the interface language
    const reasons = Object.entries(sel.reasons || {}).map(([f, why]) => { const by = /^listed by (.+)$/.exec(why); return [f, by ? t('run.suite_listed_by', { step: agentLabel(by[1], stepNames) }) : why]; });
    const lists = /^the (\d+) test file\(s\) the step lists(?: \(not found: (.+)\))?$/.exec(sel.why || '');
    const why = lists ? t('run.suite_listed_why', { count: Number(lists[1]) }) + (lists[2] ? ` ${t('run.suite_listed_missing', { files: lists[2] })}` : '') : sel.why;
    const more = reasons.length - SUITE_REASONS_SHOWN;
    const list = reasons.length
      ? `<ul>${reasons.slice(0, SUITE_REASONS_SHOWN).map(([f, w]) => `<li><span class="mono text-cut" data-testid="run-suite-file" title="${esc(f)}">${esc(f)}</span>: <span class="text-prose">${esc(w)}</span></li>`).join('')}${more > 0 ? `<li class="muted">${t('run.and_more_more', { more })}</li>` : ''}</ul>`
      : '';
    const logBtn = (log, label, testid) => (log ? `<button type="button" class="link-btn small" data-testid="${testid}" data-suite-log="${esc(log)}" title="${esc(log)}">${label}</button>` : '');
    const affectedLog = out.affected ? out.affected.log : out.scope === 'files' ? out.log : '';
    return `<div class="run-suite-card fit-box" data-testid="run-suite-card">
      <div><b title="${esc(stepId)}">${esc(agentLabel(stepId, stepNames))}</b> <span class="badge" data-testid="run-suite-scope" title="${esc(sel.why || '')}">${esc(scope)}</span>${out.round ? ` <span class="muted small">${t('run.round')} ${esc(out.round)}</span>` : ''}</div>
      <div class="small run-suite-selection" data-testid="run-suite-selection">${list}${why ? `<div class="muted">${esc(why)}</div>` : ''}</div>
      <div class="row">${logBtn(affectedLog, t(listed ? 'run.suite_listed_log' : 'run.suite_affected_log'), 'run-suite-affected-log')}${out.affected && out.scope === 'full' ? logBtn(out.log, t('run.suite_whole_log'), 'run-suite-full-log') : ''}</div>
    </div>`;
  }).join('');
}

// Opens a log of the run (a path relative to its folder); a run recorded without its folder opens the folder.
function openRunLog(runId, rel) {
  const runDir = state.runs.get(runId)?.events?.find((e) => e.type === 'workflow.started')?.run_dir || '';
  const opened = runDir ? api.openPath(`${runDir.replace(/[\\/]+$/, '')}/${rel}`) : api.openRunDir(runId);
  Promise.resolve(opened).catch((e) => showToast(t('run.could_not_open_the_log'), errMsg(e)));
}

// The run's scratch workspace (#201: its agents' checks, not artifacts), read at most every 15 s
// per run: runId → { info: { dir, files, bytes } | null, at }. Shown only while it exists.
const scratchOfRun = new Map();
function askScratch(runId) {
  const cur = scratchOfRun.get(runId);
  if (cur && (cur.pending || Date.now() - cur.at < 15000)) return;
  scratchOfRun.set(runId, { ...(cur || { info: null }), pending: true, at: Date.now() });
  api.runScratch(runId).then((info) => info, () => null).then((info) => {
    scratchOfRun.set(runId, { info, at: Date.now() });
    if (state.run?.id === runId && state.view === 'run') renderRunSummary();
  });
}

function scratchHtml(runId) {
  const s = scratchOfRun.get(runId)?.info;
  if (!s) return '';
  return `<div class="small run-scratch" title="${t('run.a_scratch_copy_of_the_workspace', { dir: esc(s.dir) })}">`
    + `<span class="text-prose">${t('run.scratch_workspace_files', { count: s.files, size: esc(fmtSize(s.bytes)) })}</span> <button class="btn sm ghost" id="btn-run-scratch">${t('run.open_folder')}</button></div>`;
}

// #384: the run that resumed an ended run (its row's resumedBy, runs:list { ids }), read at most every
// 15 s per run: runId → { by: { runId, status } | null, at }. A running run is not asked.
const resumedOfRun = new Map();
function askResumed(r) {
  if (!r.id || r.status === 'running') return;
  const cur = resumedOfRun.get(r.id);
  if (cur && (cur.pending || Date.now() - cur.at < 15000)) return;
  resumedOfRun.set(r.id, { ...(cur || { by: null }), pending: true, at: Date.now() });
  Promise.resolve().then(() => api.listRuns({ ids: [r.id] })).then((d) => d?.runs?.[0]?.resumedBy || null, () => cur?.by || null).then((by) => {
    resumedOfRun.set(r.id, { by, at: Date.now() });
    if (state.run?.id === r.id && state.view === 'run') renderRunSummary();
  });
}

// the inputs the Workflow panel shows without unfolding "Inputs (n)" (redesign 2026-11-28), and whether the owner
// left that fold open (one choice for every run, kept while the app runs)
const RUN_KEY_INPUTS = ['validation', 'mode', 'review'];
let runInputsOpen = false;
function renderRunSummary() {
  const r = state.run;
  if (!r) return;
  askPrStates([r]);
  askScratch(r.id);
  askResumed(r);
  // (#39: a run on a local backlog has no platform to show)
  const all = Object.entries(r.inputs || {}).filter(([k, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length) && !(k === 'git_platform' && v === 'local'));
  // #216: the choices (enum and yes/no inputs) as the shared pills, with their labels; the rest
  // (task, paths, numbers) as key / value
  const wf = (state.workflows || []).find((w) => w.file === r.file || w.name === r.workflow) || null;
  const isChoice = (k) => Array.isArray(wf?.inputs?.[k]?.enum) || wf?.inputs?.[k]?.type === 'boolean';
  // the redesign (2026-11-28, the owner's choice): three choices show (RUN_KEY_INPUTS: validation, mode, review),
  // the others and the free inputs fold under "Inputs (n)", open or closed as the owner left it (runInputsOpen)
  const choices = all.filter(([k]) => isChoice(k));
  const keyPills = WorkflowInputs.inputPills(wf, Object.fromEntries(choices.filter(([k]) => RUN_KEY_INPUTS.includes(k))), { defaults: true });
  const pills = WorkflowInputs.inputPills(wf, Object.fromEntries(choices.filter(([k]) => !RUN_KEY_INPUTS.includes(k))), { defaults: true });
  const inputs = all.filter(([k]) => !isChoice(k));
  const folded = all.filter(([k]) => !RUN_KEY_INPUTS.includes(k)).length;
  // an accepted Write & Review run started from an issue: Save to issue, now or later (#103)
  const saveIssue = r.workflow === 'writer-reviewer' && r.status === 'success' && window.openDuoSaveToIssue ? issuesOfRun(r)[0] : null;
  // its title (editable) and PR first, the workflow under it (#84); a past run opened from disk is read-only
  // the redesign (2026-11-28): the title, its PR and the workflow lead the tab row (renderRunTitle)
  renderRunTitle(r);
  const html = `
    <div class="ro-setup">
    <h3>${t('run.execution_settings')}</h3>
    ${r.project ? `<div class="ro-project text-prose">${t('run.project')} <b>${esc(r.project)}</b></div>` : ''}
    ${(r.issueSaves || []).map((s) => `<div class="small" title="${t('run.the_accepted_document_was_saved_to')}">${t('run.saved_to_issue')} <a href="${esc(s.commentUrl || s.url)}" target="_blank" rel="noopener">#${esc(s.number)}</a> · ${s.mode === 'comment' ? t('run.as_a_comment') : t('run.description_replaced')} · ${esc(dateOf(s.at))}</div>`).join('')}
    ${r.gateWaitMs ? `<div class="small" title="${t('run.time_the_run_waited_for_your')}">${t('run.waiting_for_you_at_gates')} <b>${esc(fmtDur(r.gateWaitMs))}</b></div>` : ''}
    ${scratchHtml(r.id)}
    ${keyPills ? `<div class="run-input-pills run-key-inputs" data-testid="run-key-inputs">${keyPills}</div>` : ''}
    ${folded ? `<details class="run-inputs-more" data-testid="run-inputs-more"${runInputsOpen ? ' open' : ''}><summary class="small">${t('run.inputs_count', { count: folded })}</summary>
    ${pills ? `<div class="run-input-pills">${pills}</div>` : ''}
    <dl class="kv run-inputs">${inputs.map(([k, v]) => `<dt title="${esc(k)}">${esc(k)}</dt>${inputValueCell(v)}`).join('')}</dl></details>` : ''}
    ${inputImagesHtml()}
    </div>
    <div class="ro-tests">
    <h3>${t('run.execution_checks')}</h3>
    ${testedPillHtml(r)}
    ${testsPlanHtml(r.testsPlan)}
    ${suiteCardsHtml(r.id, window.runStepNames?.(r) ?? r.stepNames)}
    ${typeof securityNotesHtml === 'function' ? securityNotesHtml(r.id) : ''}${[window.flakyTestsHtml?.(r.id)].join('')}
    </div>
    ${window.gateScenariosHtml ? window.gateScenariosHtml(r.id) : ''}`.trim();
  // the tab row's actions (run-header.js runActionsHtml: at most two buttons, the rest in its ⋮ menu)
  const actionsHtml = runActionsHtml(r, saveIssue);
  // rendered on every event: rebuilt only when it changes, so a hover popover over an input stays open
  const box = $('#run-summary');
  const row = $('#run-actions');
  // keyed on the run too: its handlers hold that run
  if (row._html !== `${r.id}\n${actionsHtml}`) {
    row._html = `${r.id}\n${actionsHtml}`;
    setRunActions(row, actionsHtml);
    mountRunActions();
  }
  if (box._html === html || box.querySelector('.run-title-input') === document.activeElement) return;
  box._html = html;
  box.innerHTML = html;
  const more = box.querySelector('.run-inputs-more');
  if (more) more.ontoggle = () => { runInputsOpen = more.open; };
  mountInputImages(box);
  // the test writer's E2E scenarios (#143): local-hero has no merge approval to show them at
  if (window.mountGateScenarios) window.mountGateScenarios(box);
  box.querySelectorAll('[data-testid="run-resumed-link"]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); showRun(a.dataset.run); }));
  box.querySelectorAll('[data-suite-log]').forEach((b) => (b.onclick = () => openRunLog(r.id, b.dataset.suiteLog)));
  // #203: the review's security notes, sent to the Security tab (run-security-notes.js)
  if (typeof mountSecurityNotes === 'function') mountSecurityNotes(box, r,() => { if (state.run?.id === r.id && state.view === 'run') renderRunSummary(); });
  if ($('#btn-run-scratch')) $('#btn-run-scratch').onclick = () => api.openPath(scratchOfRun.get(r.id)?.info?.dir).catch((e) => showToast(t('run.could_not_open_the_folder'), errMsg(e)));

  // the tab row's buttons: the same ids and handlers as when they sat in the Workflow panel
  function mountRunActions() {
    $('#btn-run-oracle')?.addEventListener('click', openRunOracle);
    if ($('#btn-run-watch')) $('#btn-run-watch').onclick = () => openSupervisorForCurrent({ watch: true });
    if ($('#btn-run-resume')) $('#btn-run-resume').onclick = () => openResumeDialog(r.id);
    const shell = $('#btn-run-worktree-terminal');
    if (shell) shell.onclick = async () => {
      const dir = runTerminalFolder(r);
      if (!dir) return;
      try { await openWorktreeTerminal(r.id, dir); }
      catch (err) { showToast(t('gate_panel.could_not_do_it'), errMsg(err)); }
    };
    if ($('#btn-run-diff')) $('#btn-run-diff').onclick = () => DiffViewer.open({ runId: r.id, title: r.title || r.workflow || '' });
    $('#btn-run-analytics').onclick = () => window.openAnalytics?.({ tab: 'run', runId: r.id });
    mountReplayMap(r);
    if ($('#btn-run-save-issue')) {
      $('#btn-run-save-issue').onclick = () => window.openDuoSaveToIssue({ runId: r.id, issue: saveIssue, mock: !!r.mock, docSkill: r.inputs?.document_skill || '' });
    }
  }

  function mountReplayMap(run) {
    if ($('#btn-run-replay-map')) $('#btn-run-replay-map').onclick = () => window.Actions.call('replayRunOnMap', run.projectId, run.id); // the city's panels (#245)
    if ($('#btn-run-release-map')) $('#btn-run-release-map').onclick = () => showReleaseOf(run);
  }

  // the tag Ship wrote (tagName: "Sprint 12: beta" is tagged Sprint-12-beta), from the release that lists this run; else the version
  async function showReleaseOf(run) {
    const data = await api.listReleases(run.projectId).catch(() => null);
    const release = (data?.releases || []).find((r) => [].concat(r.runs || []).includes(run.id));
    window.Actions.call('showReleaseOnMap', run.projectId, { to: String(release?.tag || run.inputs.version) });
  }
}

// The images attached to the run's inputs (#129, pasted in the Start drawer #130): read-only
// thumbnails under the inputs (no remove button), read from the run folder (artifacts:read) and
// opened in the image viewer.
function inputImagesHtml() {
  const recorded = selectedView().events?.find((e) => e.type === 'workflow.started')?.attachments || {};
  const files = Object.entries(recorded).flatMap(([input, list]) => (list || []).map((f) => ({ ...f, input })));
  if (!files.length) return '';
  return `<div class="ar-chips paste-chips run-input-images">${files.map((f) => `<span class="ar-chip paste-chip" title="${esc(`${f.input}: ${f.name}`)}">`
    + `<img class="paste-thumb" ${ImageViewer.THUMB} alt="${esc(f.name)}" data-run-image="${esc(f.path)}" /><span>${esc(f.name)}</span><small>${esc(f.input)}</small></span>`).join('')}</div>`;
}
function mountInputImages(box) {
  const imgs = [...box.querySelectorAll('[data-run-image]')];
  if (!imgs.length) return;
  imgs.forEach(async (img) => {
    try { const src = (await api.readArtifact(img.dataset.runImage))?.image; if (src) img.src = src; } catch { /* deleted since */ }
  });
  // every input image of the run, one item each (#182)
  const open = (img) => ImageViewer.open({ title: t('run.input_images'), items: imgs.map((i) => ({ title: i.alt || t('run.input_image'), images: [{ file: i.dataset.runImage, src: i.getAttribute('src') || undefined, label: i.alt }] })), index: imgs.indexOf(img) });
  const row = box.querySelector('.run-input-images');
  row.onclick = (e) => { const img = e.target.closest('[data-run-image]'); if (img) open(img); };
  row.onkeydown = (e) => { const img = e.target.closest('[data-run-image]'); if (img && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(img); } };
}

// A run input in the Details panel: one line cut with an ellipsis (paths keep their end), the full
// text on hover (a scrollable popover for long values). Arrays read as a list (issue URLs as #N).
const ISSUE_URL_RE = /\/(?:issues|pull|merge_requests|-\/issues)\/(\d+)\/?$/;
function inputText(v) {
  if (Array.isArray(v)) {
    const items = v.map((x) => (x && typeof x === 'object' ? JSON.stringify(x) : String(x)));
    const refs = items.map((x) => ISSUE_URL_RE.exec(x)?.[1]);
    return { line: refs.every(Boolean) ? refs.map((n) => `#${n}`).join(', ') : items.join(', '), full: items.join('\n') };
  }
  if (v && typeof v === 'object') return { line: JSON.stringify(v), full: JSON.stringify(v, null, 2) };
  const s = String(v);
  return { line: s.replace(/\s*\n\s*/g, ' ⏎ '), full: s };
}
const looksLikePath = (s) => !/\n/.test(s) && /^(?:[a-zA-Z]:[\\/]|\\\\|\/|~[\\/])/.test(s);
function inputValueCell(v) {
  const { line, full } = inputText(v);
  const long = full.length > 200 || full.includes('\n');
  const text = looksLikePath(line) ? `<span class="kv-path"><bdi>${esc(line)}</bdi></span>` : esc(line);
  return long ? `<dd class="kv-line" data-full="${esc(full)}">${text}</dd>` : `<dd class="kv-line" title="${esc(full)}">${text}</dd>`;
}

// The run's chain (#134): "→ then: <workflow>" on the first run, "← from <run>" on the next one, the
// chain's state once the run ended, and what the owner can do with it: Edit / Cancel while the run
// goes (or "+ When it finishes" to add one), Resume / Edit / Drop when it paused. Edit opens the
// ChainPicker (chain-picker.js) in the banner with Save / Cancel. A finished run's chain is read
// from the service (api.runChain) a moment after it ends: the service acts on it then.
// A saved pipeline's run (#135) also shows the pipeline: each stage with its run and status
// (api.pipelineRun, read again when the run's status or chain changes). A chain set up by hand can
// be saved as a pipeline ("Save as pipeline": name, category, description, then Save / Cancel).
const chainUi = { editing: null, picker: null, busy: false, error: '', workflows: null, savingPipe: null, savedPipe: null, pipes: new Map() };
const PIPE_CATEGORIES = [['build', 'Build'], ['plan', 'Plan'], ['monitor', 'Monitor']];

// The pipeline run a run belongs to, read once per run status and chain state.
function pipelineRunOf(r, pipe) {
  const key = JSON.stringify([pipe.id, r.status, r.chain?.state, r.chain?.nextRunId]);
  const got = chainUi.pipes.get(pipe.id);
  if (got?.key === key || typeof api.pipelineRun !== 'function') return got?.info || null;
  chainUi.pipes.set(pipe.id, { key, info: got?.info || null });
  api.pipelineRun(pipe.id).then((info) => { chainUi.pipes.set(pipe.id, { key, info }); renderChainBanner(); }).catch(() => {});
  return got?.info || null;
}

async function onPauseBannerClick(e) {
  const b = e.target.closest('[data-pause-act]');
  const r = selectedView().run;
  if (!b || !r) return;
  b.disabled = true;
  try {
    if (b.dataset.pauseAct === 'cancel') {
      await api.cancelPauseRun(r.id);
      r.pause = null;
      scheduleRender();
    } else {
      await resumePausedRun(r);
    }
  } catch (err) {
    showToast(b.dataset.pauseAct === 'cancel' ? t('run.could_not_cancel_the_pause') : t('run.could_not_resume_the_run'), errMsg(err));
  } finally {
    b.disabled = false;
  }
}

// Resume of a paused run: where it continues and what each agent's next turn re-reads (#320: a
// prompt cache that expired meanwhile shows the first turn's extra cost, cold_resume_usd), then the
// new run from that point.
async function resumePausedRun(r) {
  let o = null;
  try { o = await api.resumeOptions(r.id); } catch { /* the line without the turns */ }
  const at = o?.paused ? RunProgress.pauseLabel({ state: 'paused', ...o.paused }) : RunProgress.pauseLabel(r.pause);
  const turns = o?.paused?.turns || [];
  const names = { ...(r.display?.agents || {}), ...(r.agentNames || {}) };
  // #121: in the interface language, with the gate card's catalog keys (gate-panel.js)
  const text = (key, en) => I18n.translated(`phone_page.turn_${key}`, en);
  const cont = turns.length ? ` ${SessionCache.continueText(turns, (a) => names[a] || a, text)}.` : '';
  if (!(await confirmDialog(t('run.resume_the_paused_run'), `${at}. ${t('run.resume_continues_there')}${cont}`, t('run.resume')))) return;
  const { runId } = await api.resumeRun(r.id);
  showRun(runId, { running: true });
}

function renderChainBanner() {
  const v = selectedView();
  const r = v.run;
  const box = $('#run-chain');
  if (!r) { box.classList.add('hidden'); return; }
  if (r.status !== 'running' && !v.chainLoaded && typeof api.runChain === 'function') {
    v.chainLoaded = true;
    const wait = r.finishedAt && Date.now() - r.finishedAt < 3000 ? 1500 : 0;
    setTimeout(() => api.runChain(r.id).then((c) => { r.chain = c; renderChainBanner(); }).catch(() => {}), wait);
  }
  const c = r.chain;
  const running = r.status === 'running';
  const editing = chainUi.editing === r.id;
  const savingPipe = chainUi.savingPipe === r.id;
  const family = r.parentRun?.run_id || r.childRuns?.length;
  // #410: a live run without a chain shows none ("+ When it finishes…" is on the tab row)
  const show = !!(c?.then || c?.from) || editing || savingPipe || !!family;
  box.classList.toggle('hidden', !show);
  if (!show) return;
  const pipe = c ? ChainModel.pipelineOf(c, r.id) : null;
  const pipeRun = pipe?.id ? pipelineRunOf(r, pipe) : null;
  const saved = chainUi.savedPipe?.runId === r.id ? chainUi.savedPipe : null;
  const key = JSON.stringify([r.id, r.status, c, editing, savingPipe, saved, pipeRun, window.I18n?.getLanguage?.(), chainUi.busy, chainUi.error, r.parentRun, r.childRuns]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const then = c?.then || null;
  const btn = (act, label, cls = 'ghost') => `<button type="button" class="btn sm ${cls}" data-chain="${act}"${chainUi.busy ? ' disabled' : ''}>${esc(label)}</button>`;
  // a chain set up by hand (not already a pipeline's) can be saved as a pipeline
  const savePipe = then && !pipe && !savingPipe && !saved && typeof api.savePipeline === 'function'
    ? `<button type="button" class="link-btn small" data-chain="save-pipe-open" title="${t('run.save_this_run_s_workflow_and')}">${t('run.save_as_pipeline')}</button>` : '';
  let actions = '';
  let text = '';
  if (editing) {
    actions = `${btn('cancel-edit', t('common.cancel'))}${btn('save', t('common.save'), 'primary')}`;
  } else if (savingPipe) {
    actions = `${btn('cancel-pipe', t('common.cancel'))}${btn('save-pipe', t('run.chain_save_pipeline'), 'primary')}`;
  } else if (running) {
    actions = then ? `${btn('edit', t('run.chain_edit'))}${btn('clear', t('run.chain_cancel'))}` : '';
    if (then) text = t('run.chain_condition');
  } else if (then && c.state === 'paused') {
    actions = `${btn('drop', t('run.chain_drop'))}${btn('edit', t('run.chain_edit'))}${btn('resume', t('run.chain_resume'), 'primary')}`;
    text = c.reason || t('run.chain_paused');
  } else if (then) {
    text = c.reason || '';
    if (c.nextRunId) actions = `<button type="button" class="link-btn small" data-run-link="${esc(c.nextRunId)}">${t('run.open_the_next_run')}</button>`;
  }
  const badges = c ? ChainModel.chainBadgesHtml(c) : '';
  const names = Object.fromEntries((chainUi.workflows || []).map((w) => [w.file, w.name]));
  const strip = pipeRun ? `<div class="chain-banner-pipe"><span class="muted small">${t('run.pipeline')} <b>${esc(pipeRun.name)}</b>${pipeRun.state === 'paused' ? ` · <span class="warn-text">${t('run.paused')}</span>` : ''}</span>
      ${ChainModel.pipelineStagesHtml(pipeRun, { names, runs: pipeRun.runs, current: pipe.stage, pill: StatusPill.statusPill })}</div>` : '';
  // what the owner typed survives a redraw (busy, an error)
  const draft = chainUi.pipeDraft?.runId === r.id ? chainUi.pipeDraft : { name: then ? `${r.workflow || 'Run'} → ${ChainModel.thenLabel(then)}` : '', category: 'build', description: '' };
  const pipeForm = savingPipe ? `<div class="chain-banner-edit pipe-save-form">
      <div class="field"><label for="pipe-save-name">${t('run.name')}</label><input type="text" id="pipe-save-name" value="${esc(draft.name)}" spellcheck="false" /></div>
      <div class="field"><label for="pipe-save-category">${t('run.category')}</label>${window.Select.markup('id="pipe-save-category"', PIPE_CATEGORIES, draft.category)}</div>
      <div class="field pipe-save-desc"><label for="pipe-save-description">${t('run.description')}</label><input type="text" id="pipe-save-description" value="${esc(draft.description)}" placeholder="${t('run.what_the_pipeline_does_shown_when')}" /></div>
      <p class="muted small">${t('run.saved_in_the_workspace_s_pipelines')}</p>
    </div>` : '';
  if (saved) text = t('run.chain_saved', { name: saved.name, file: saved.file });
  box.innerHTML = `<div class="chain-banner-head">
      <span class="chain-banner-title">${then || editing ? t('run.when_it_finishes_2') : !c?.from && family && !running ? t('run.linked_runs') : t('run.chain')}</span>${badges}
      ${text ? `<span class="muted small chain-banner-text" title="${esc(text)}">${esc(text)}</span>` : ''}
      <span class="spacer"></span>${savePipe}${actions}
    </div>
    ${strip}
    ${childRunsStrip(r)}
    ${editing ? '<div class="chain-banner-edit" data-chain-picker></div>' : ''}
    ${pipeForm}
    ${chainUi.error ? `<p class="error small">${esc(chainUi.error)}</p>` : ''}`;
  if (savingPipe) box.querySelector('#pipe-save-name').focus({ preventScroll: true });
  if (editing) {
    const source = () => (chainUi.workflows || []).find((w) => w.name === r.workflow || w.file === r.file) || null;
    chainUi.picker = ChainPicker.mount(box.querySelector('[data-chain-picker]'), { workflows: () => chainUi.workflows || [], source, value: then });
  }
}

// A `type: workflow` step's links (#174): the run that started this one, and each child run with its
// item and status (a child's gate waits for the owner on the child's own Run screen).
function childRunsStrip(r) {
  const p = r.parentRun;
  const kids = r.childRuns || [];
  if (!p?.run_id && !kids.length) return '';
  const link = (id, text, tip) => `<button type="button" class="link-btn small" data-run-link="${esc(id)}" title="${esc(tip)}">${esc(text)}</button>`;
  const parent = p?.run_id ? `<span class="muted small">${t('run.child_run_of')}</span> ${link(p.run_id, p.workflow || p.run_id, `Open run ${p.run_id} (step ${p.step_id || '?'})`)}${Number.isInteger(p.index) ? ` <span class="badge">${t('run.item')} ${p.index + 1}</span>` : ''}` : '';
  const children = kids.length ? `<span class="muted small">${t('run.child_runs')}${childRunsCost(r) ? ` · ${esc(childRunsCostText(r))}` : ''}</span> ${kids.map((k) => {
    const name = k.label || (Number.isInteger(k.index) ? `item ${k.index + 1}` : k.workflow || k.run_id);
    // a resumed parent's children (#175): reused when they had succeeded, else resumed
    const how = k.reused ? `, reused from the previous run` : k.resumed_from ? `, resumes ${k.resumed_from}` : '';
    return k.run_id
      ? `<span class="child-run">${link(k.run_id, name, `Open run ${k.run_id} (${k.workflow || 'workflow'}, step ${k.step_id}${how}${k.cost_usd ? `, ${fmtCost(k.cost_usd, k.cost_approx)}` : ''})`)} ${StatusPill.statusPill(k.status)}${k.reused ? ` <span class="badge">${t('run.reused')}</span>` : k.resumed_from ? ` <span class="badge">${t('run.resumed')}</span>` : ''}</span>`
      : `<span class="child-run muted small">${esc(name)} ${StatusPill.statusPill(k.status)}</span>`;
  }).join('')}` : '';
  return `<div class="chain-banner-pipe child-runs">${parent}${children}</div>`;
}

// What a run's child runs cost so far (#175): the finished ones, their own children included.
// #143 assumption: childRuns[] carry only US$, so Tokens mode hides their cost; a run's tokens are its own sessions' (actualTokens too).
const childRunsCost = (r) => (r?.childRuns || []).reduce((a, c) => a + (+c.cost_usd || 0), 0);
const childRunsCostText = (r) => fmtCost(childRunsCost(r), r.childRuns.some((c) => c.cost_approx)); // #72

async function onChainBannerClick(e) {
  const link = e.target.closest('[data-run-link]');
  if (link) { showRun(link.dataset.runLink); return; }
  const b = e.target.closest('[data-chain]');
  const r = selectedView().run;
  if (!b || !r) return;
  const act = b.dataset.chain;
  chainUi.error = '';
  if (act === 'edit') {
    try { chainUi.workflows ??= (await api.listWorkflows()).filter((w) => !w.error); } catch (err) { chainUi.error = errMsg(err); }
    chainUi.editing = r.id;
    renderChainBanner();
    return;
  }
  if (act === 'cancel-edit') { chainUi.editing = null; renderChainBanner(); return; }
  if (act === 'save-pipe-open') { chainUi.savingPipe = r.id; chainUi.editing = null; renderChainBanner(); return; }
  if (act === 'cancel-pipe') { chainUi.savingPipe = null; chainUi.pipeDraft = null; renderChainBanner(); return; }
  // the form's values before the banner redraws as busy
  const form = act === 'save-pipe' ? { runId: r.id, name: $('#pipe-save-name').value, category: $('#pipe-save-category').value, description: $('#pipe-save-description').value } : null;
  if (form) chainUi.pipeDraft = form;
  chainUi.busy = true;
  renderChainBanner();
  try {
    if (act === 'save-pipe') {
      const out = await api.savePipeline(r.id, form.name, form.description, form.category);
      chainUi.savedPipe = { runId: r.id, ...out };
      chainUi.savingPipe = null;
      chainUi.pipeDraft = null;
    } else if (act === 'save' || act === 'clear') {
      const out = await api.setRunChain(r.id, act === 'save' ? chainUi.picker?.value() || null : null);
      r.chain = { ...(r.chain || {}), ...(out?.chain || {}), from: r.chain?.from || null };
      chainUi.editing = null;
    } else if (act === 'resume') {
      r.chain = await api.resumeChain(r.id);
    } else if (act === 'drop') {
      const out = await api.dropChain(r.id);
      r.chain = { ...(r.chain || {}), ...(out?.chain || {}) };
    }
  } catch (err) {
    chainUi.error = errMsg(err);
  } finally {
    chainUi.busy = false;
    renderChainBanner();
  }
}

// The Run screen's steps: only those that ran, one collapsible section per workflow group (the
// current step's group open), a step in no group on its own; "Show all steps" adds the others.
function renderSteps() {
  const v = selectedView();
  const all = [...v.steps.values()];
  const shown = v.allSteps ? all : all.filter((s) => s.visits > 0);
  const groupOf = new Map(v.groups.flatMap((g) => g.steps.map((id) => [id, g.name])));
  const current = v.trail?.steps.at(-1)?.step || all.find((s) => s.status === 'running' || s.status === 'waiting')?.id;
  const logs = stepLogs(v), stepNames = window.runStepNames?.(v.run) ?? v.run?.stepNames; // #41: once per draw
  const na = stepsThatDontApply(v, all);
  // #465: a deterministic step that wrote a log follows it live, as a session does (read-only)
  const logButtons = (s) => {
    const log = logs.get(s.id);
    if (s.agent || !log?.path) return '';
    const base = log.base ? `<button type="button" class="btn sm ghost" data-term="log" data-log="${esc(log.base)}" title="${esc(t('run.follow_the_base_check_log'))}">${t('run.base_log')}</button>` : '';
    return `<div class="step-term" data-log="${esc(log.path)}">${termButtons('log', `${log.command ? `$ ${log.command}\n` : ''}${log.path}`)}${base}<span class="muted small" data-term-msg></span></div>`;
  };
  // #735: a step (or a fan-out agent of it, the code review's UI reviewer) that can't run with the
  // run's inputs is dimmed and says why
  const naLine = (s) => {
    const own = na.get(s.id);
    const agents = [...na.keys()].filter((id) => id !== s.id && !v.steps.has(id) && na.get(id).step === s.id);
    if (own && !s.visits) return `<br><span class="muted small" data-testid="run-step-doesnt-apply">${esc(t(own.reason))}</span>`;
    return agents.map((id) => `<br><span class="muted small" data-testid="run-agent-doesnt-apply">${esc(agentLabel(id, v.run?.agentNames))}: ${esc(t(na.get(id).reason))}</span>`).join('');
  };
  const item = (s) => `
    <li class="${s.status}${na.has(s.id) && !s.visits ? ' doesnt-apply' : ''}" data-testid="run-step-card" data-step="${esc(s.id)}"${na.has(s.id) && !s.visits ? ' data-doesnt-apply="1"' : ''}>
      <span class="dot"></span>
      <span><span title="${esc(s.id)}">${esc(agentLabel(s.id, stepNames))}</span>${naLine(s)}${window.supervisorAnswerHtml?.(s) || ''}<br><span class="kind"${s.agent ? ` title="${esc(s.agent)}"` : ''}>${s.type === 'human_approval' ? t('run.human_approval') : s.type === 'screenshots' ? t('run.screenshots_no_agent') : s.type === 'suite' ? t('run.test_suite_no_agent') : s.type === 'test_ids' ? t('run.test_id_check_no_agent') : s.type === 'check' ? t('run.rule_checks_no_agent') : s.type === 'release_version' ? t('run.release_version_no_agent') : s.type === 'release_notes' ? t('run.release_notes_no_agent') : s.type === 'project_map' ? t('run.project_map_no_agent') :s.type === 'workflow' ? t('run.child_workflow_runs') : esc(agentLabel(s.agent, v.run?.agentNames))}</span></span>
      <span class="visits">${s.visits ? '×' + s.visits : ''}</span>
      ${logButtons(s)}
    </li>`;
  // in the workflow's step order: a group where its first shown step is
  const sections = [];
  const byGroup = new Map();
  for (const s of shown) {
    const name = groupOf.get(s.id);
    if (name == null) { sections.push({ steps: [s] }); continue; }
    if (!byGroup.has(name)) { byGroup.set(name, { name, steps: [] }); sections.push(byGroup.get(name)); }
    byGroup.get(name).steps.push(s);
  }
  const html = sections.map((sec) => {
    if (sec.name == null) return `<ol class="steps">${item(sec.steps[0])}</ol>`;
    const open = v.openGroups.get(sec.name) ?? sec.steps.some((s) => s.id === current);
    const st = sec.steps.some((s) => s.status === 'running') ? 'running' : sec.steps.some((s) => s.status === 'waiting') ? 'waiting' : sec.steps.some((s) => s.visits) ? 'done' : 'pending';
    return `<details class="step-group ${st}" data-group="${esc(sec.name)}" ${open ? 'open' : ''}>
      <summary><span class="dot"></span><b>${esc(RunProgress.groupName(sec.name, t))}</b><span class="muted small">${sec.steps.filter((s) => s.visits).length}/${sec.steps.length}</span></summary>
      <ol class="steps">${sec.steps.map(item).join('')}</ol>
    </details>`;
  }).join('');
  const hidden = all.length - all.filter((s) => s.visits > 0).length;
  const toggle = hidden ? `<button type="button" class="link-btn small" data-all-steps>${v.allSteps ? t('run.hide_the_steps_that_did_not') : t('run.show_all_steps_hidden_not_run', { hidden })}</button>` : '';
  const box = $('#steps');
  const out = (html || `<p class="muted small">${t('run.no_step_has_run_yet')}</p>`) + toggle;
  if (box.dataset.html === out) return;
  box.dataset.html = out;
  box.innerHTML = out;
  box.querySelectorAll('.step-group > summary').forEach((sum) => (sum.onclick = () => {
    v.openGroups.set(sum.parentElement.dataset.group, !sum.parentElement.open);
  }));
  const btn = box.querySelector('[data-all-steps]');
  if (btn) btn.onclick = () => { v.allSteps = !v.allSteps; renderSteps(); };
  box.querySelectorAll('.step-term [data-term]').forEach((b) => (b.onclick = async () => {
    const wrap = b.closest('.step-term');
    const card = b.closest('[data-step]');
    const label = agentLabel(card.dataset.step, stepNames);
    const msg = await termAction(b, { sessionId: b.dataset.log || wrap.dataset.log, runId: v.run?.id || state.run?.id, label: b.dataset.log ? `${label} base` : label });
    const line = wrap.querySelector('[data-term-msg]');
    line.textContent = msg.text;
    line.classList.toggle('error', !!msg.error);
  }));
}

// #735: the steps and agents the run's inputs rule out (window.RunPlan, packages/shared/run-plan.js):
// id → { reason, step } (`step`: the step whose agent_when names an agent; the step itself otherwise)
function stepsThatDontApply(v, all) {
  const r = v.run || state.run;
  if (!r || typeof window.RunPlan?.stepsThatDontApply !== 'function') return new Map();
  const wf = (state.workflows || []).find((w) => w.file === r.file || w.name === r.workflow) || null;
  const steps = Array.isArray(wf?.steps) ? wf.steps : all.map((s) => ({ id: s.id }));
  const owner = new Map(steps.flatMap((s) => window.RunPlan.agentsOf(s).map((a) => [a, s.id])));
  const list = window.RunPlan.stepsThatDontApply({ inputs: wf?.inputs || {}, steps }, r.inputs || {});
  return new Map(list.map((x) => [x.id, { reason: x.reason, step: owner.get(x.id) || x.id }]));
}

// #465: each deterministic step's log for its terminal buttons: the latest round's (its step.log, else
// the log its output names) and the base check's of that round (step.log with `base`), relative to the
// run folder (packages/shared/run-log-path.js)
function stepLogs(v) {
  const rel = window.runLogPath;
  const out = new Map();
  for (const ev of v.events || []) {
    if (!ev.step_id) continue;
    if (ev.type === 'step.started') out.delete(ev.step_id);
    else if (ev.type === 'step.log' && rel(ev.path)) {
      const cur = out.get(ev.step_id) || {};
      out.set(ev.step_id, ev.base ? { ...cur, base: rel(ev.path) } : { ...cur, path: rel(ev.path), command: ev.command || null });
    } else if (ev.type === 'step.finished' && rel(ev.output?.log) && !out.get(ev.step_id)?.path) {
      out.set(ev.step_id, { ...out.get(ev.step_id), path: rel(ev.output.log), command: ev.output.command || null });
    }
  }
  return out;
}

function renderSessions() {
  const box = $('#sessions');
  if (!state.sessions.size) { box.textContent = t('run.no_sessions_yet_start_a_workflow'); return; }
  const list = [...state.sessions.values()];
  // #233: the part of a cost estimated from attempts stopped before their result, or not recorded
  const estimated = list.reduce((a, s) => a + (Number(s.estimated_cost_usd) || 0), 0);
  const notRecorded = (ss) => ss.some((s) => s.cost_not_recorded || s.costNotRecorded);
  const marks = costMarks; // run-list.js: the badges shared with the run lists and Analytics
  const sum = totals();
  box.innerHTML = list.map((s) => {
    const isOrch = s.id === 'orchestrator';
    const t = s.tokens || {};
    return `
    <div class="session-card ${isOrch ? '' : 'child'} ${state.selected === s.id ? 'selected' : ''}" data-id="${esc(s.id)}" data-agent="${esc(s.agent)}" data-testid="run-session-card">
      <div class="sc-head">
        <span class="name" title="${esc(s.agent)}">${esc(agentLabel(s.agent, selectedView()?.run?.agentNames))}</span>
        <span class="id">${esc(s.id)}</span>
        <span class="status st-${esc(s.status)}" data-status="${esc(s.status)}"><span class="status-dot"></span>${esc(StatusPill.statusLabel(s.status))}</span>
      </div>
      <div class="badges">
        <span class="badge p-${esc(s.simulates || s.provider)}"${s.account ? ` title="${esc(accountTitle(window.RunAccounts?.session(s) || s))}" data-account="${esc(s.account)}"` : ''}>${esc(cliName(s.simulates || s.provider))}</span>
        <span class="badge">${esc(s.model)}</span>
        ${isOrch ? '' : `<span class="badge">${s.turns || 0} ${I18n.t('run.turn_s')}</span>`}
      </div>
      <div class="metrics">
        <div class="metric"><label>${I18n.t('run.open')}</label><b>${fmtDur(liveDuration(s))}</b></div>
        ${isOrch ? `
        <div class="metric"><label>${I18n.t('run.steps')}</label><b>${[...state.steps.values()].reduce((a, x) => a + x.visits, 0)}</b></div>
        <div class="metric"><label>${I18n.t('run.child_sessions')}</label><b>${list.length - 1}</b></div>
        <div class="metric"><label>${I18n.t('run.total_cost')}</label><b data-testid="run-total-cost"${sum.approx && !costInTokens() ? approxTitle() : ''}>${runCostText({ usd: sum.cost, approx: sum.approx, unknown: sum.unknown, partial: sum.partial, tokens: sum.figure }, fmtCost)}${costInTokens() ? '' : marks(estimated, notRecorded(list))}</b>${runPriceHtml(sum.cost, sum.approx, sum.unknown, sum.partial)}${runCostDetail(sum)}</div>${state.run?.childRuns?.length && !costInTokens() ? `
        <div class="metric" title="${I18n.t('run.what_its_child_runs_cost_their')}"><label>${I18n.t('run.child_runs_cost')}</label><b>${childRunsCostText(state.run)}</b></div>` : ''}` : `
        <div class="metric"><label>${I18n.t('run.active')}</label><b>${fmtDur(s.active_ms)}</b></div>
        <div class="metric"><label>${I18n.t('run.in_out')}</label><b>${fmtNum((t.input || 0) + (t.cache_read || 0))} / ${fmtNum(t.output)}</b></div>
        <div class="metric"><label>${I18n.t('run.cost')}</label><b data-testid="session-cost">${sessionCostText(s, fmtCost)}${marks(Number(s.estimated_cost_usd) || 0, notRecorded([s]))}${costEstimateNote(s.cost_estimate)}</b></div>
        ${nextTurnMetric(s)}`}
      </div>
    </div>`;
  }).join('');
  box.querySelectorAll('.session-card').forEach((el) => (el.onclick = () => {
    state.selected = el.dataset.id;
    renderDetail();
  }));
  const toggle = box.querySelector('[data-testid="run-cost-detail-toggle"]');
  if (toggle) toggle.onclick = (e) => { e.stopPropagation(); costDetailOpen = !costDetailOpen; renderSessions(); };
}

// #143: the run's cost detail in the orchestrator card: input + output tokens, the cache tokens apart
// and the tokens per model with their US$ where known (run-list.js costByModelHtml)
let costDetailOpen = false;
const RUN_COST_DETAIL_IDS = { box: 'run-cost-detail-models', model: 'run-cost-detail-model', cache: 'run-cost-detail-cache' };
function runCostDetail(sum) {
  if (!sum.figure) return '';
  const button = `<button type="button" class="btn sm ghost" data-testid="run-cost-detail-toggle" aria-expanded="${costDetailOpen}">${t('run.cost_detail')}</button>`;
  if (!costDetailOpen) return ` ${button}`;
  return ` ${button}<div class="run-cost-detail small" data-testid="run-cost-detail"><div data-testid="run-cost-detail-tokens">${t('run.cost_detail_tokens', { figure: fmtTokCost(sum.figure.total) })}</div>${costByModelHtml(sum.byModel, sum.figure.cache, RUN_COST_DETAIL_IDS)}</div>`;
}

// #320: how the session's next turn starts (session-cache.js), like the run lists' Next turn column
function nextTurnMetric(s) {
  const t = SessionCache.currentTurn(s);
  return `<div class="metric next-turn"${t ? ` data-next-turn="${esc(t.kind)}"` : ''} data-testid="session-next-turn" title="${esc(SessionCache.turnTitle(t))}"><label>${I18n.t('run.next_turn')}</label><b>${esc(SessionCache.turnText(t, Date.now(), (key, en) => I18n.translated(`phone_page.turn_${key}`, en)))}</b></div>`;
}

function detailsBlock(key, cls, label, body) {
  const open = state.openDetails.has(key);
  return `<details class="item ${cls}" data-key="${esc(key)}" ${open ? 'open' : ''}>
    <summary><div class="label">${label}</div></summary><pre>${esc(body)}</pre></details>`;
}

// a sub-agent call (Claude's Agent/Task tool): its type and description in the label
function subagentLabel(item) {
  const input = item.input;
  if (!['Agent', 'Task'].includes(item.name) || !input || typeof input !== 'object') return '';
  return ` · sub-agent ${esc(input.subagent_type || 'general-purpose')}${input.description ? `: ${esc(input.description)}` : ''}`;
}

function renderItem(sid, turn, item, i) {
  const key = `${sid}:${turn}:${i}`;
  switch (item.kind) {
    case 'thinking': return detailsBlock(key, 'thinking', 'thinking', item.text);
    case 'text': return `<div class="item text"><div class="label">${t('run.output')}</div><pre>${esc(item.text)}</pre></div>`;
    case 'tool_call': return `<div class="item tool_call"><div class="label">${t('run.tool')} ${esc(item.name)}${subagentLabel(item)}</div><pre>${esc(typeof item.input === 'string' ? item.input : JSON.stringify(item.input, null, 2))}</pre></div>`;
    case 'tool_result': return detailsBlock(key, 'tool_result', `result${item.is_error ? ' (error)' : ''}`, item.output);
    case 'stderr': return `<div class="item stderr"><div class="label">${t('run.stderr')}</div><pre>${esc(item.text)}</pre></div>`;
    case 'spawn': return `<div class="item spawn"><div class="label">${t('run.process')}</div><pre>${esc(item.command)} ${esc(item.args.join(' '))}\ncwd: ${esc(item.cwd)}</pre></div>`; // i18n-ignore
    default: return `<div class="item raw"><div class="label">${t('run.event')}</div><pre>${esc(item.text || JSON.stringify(item.event))}</pre></div>`;
  }
}

function renderDetail() {
  const box = $('#tab-detail');
  const s = state.sessions.get(state.selected);
  if (!s) { box.textContent = t('run.select_a_session_to_see_prompts'); return; }
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;

  let html = `
    <div class="detail-head">
      <h3 title="${esc(s.agent)}">${esc(agentLabel(s.agent, selectedView()?.run?.agentNames))} <span class="muted small mono">${esc(s.agent)}</span> <span class="badge p-${esc(s.provider)}"${s.account ? ` title="${esc(accountTitle(window.RunAccounts?.session(s) || s))}"` : ''}>${esc(cliName(s.provider))}</span> <span class="badge">${esc(s.model)}</span></h3>
      <div class="detail-actions">
        ${termButtons('live', s.id === 'orchestrator' ? t('run.follow_the_orchestrator_log_in_a_terminal') : t('run.follow_this_session_live_in_a_terminal'))}
        ${s.id === 'orchestrator' ? '' : termButtons('cli', '', cliBlocked(s))}
        ${s.id === 'orchestrator' && canAskRunOracle(state.run) ? `<button type="button" class="btn sm ghost" data-session-oracle data-testid="run-session-oracle">${window.Icons.icon('bot')} ${t('run.oracle_ask')}</button>` : ''}
        <span class="muted small" data-term-msg></span>
      </div>
      <dl class="kv">
        <dt>${t('run.session')}</dt><dd>${esc(s.id)}</dd>
        <dt>${t('run.provider_session')}</dt><dd>${esc(s.provider_session_id || '—')}</dd>
        <dt>${t('run.status')}</dt><dd data-status="${esc(s.status)}">${esc(StatusPill.statusLabel(s.status))}</dd>
        <dt>${t('run.opened_at')}</dt><dd>${esc(timeOf(s.opened_at))}${s.closed_at ? ' → ' + esc(timeOf(s.closed_at)) : ''}</dd>
        <dt>${t('run.duration_active_idle')}</dt><dd>${fmtDur(liveDuration(s))} / ${fmtDur(s.active_ms)} / ${fmtDur(s.idle_ms)}</dd>
        <dt>${t('run.tokens')}</dt><dd>${t('run.in_input_cache_r_w_cache', { input: fmtNum(s.tokens?.input), cache_read: fmtNum(s.tokens?.cache_read), cache_write: fmtNum(s.tokens?.cache_write), output: fmtNum(s.tokens?.output) })} ${fmtNum(s.tokens?.reasoning)}</dd>
        <dt>${t('run.cost')}</dt><dd>${sessionCostText(s, fmtCost)}${costEstimateNote(s.cost_estimate)}</dd>
      </dl>
    </div>`;

  if (s.id === 'orchestrator') {
    html += `<div class="orch-log">${state.orchLog.map((l) =>
      `<div class="line ${esc(l.level)}"><span class="ts">${esc(timeOf(l.ts))}</span><span>${esc(l.text)}</span></div>`).join('')}</div>`;
  } else {
    html += reasoningNote(s);
    html += [...s.turnLog.values()].map((t) => `
      <div class="turn">
        <div class="turn-head">
          <span class="t">${I18n.t('run.turn')} ${t.n}</span><span class="muted">${esc(t.stepId || '')}</span>
          <span class="meta">${t.result ? I18n.t('run.duration_in_value_out_output_cost', { duration: fmtDur(t.result.duration), value: fmtNum((t.result.usage?.input || 0) + (t.result.usage?.cache_read || 0)), output: fmtNum(t.result.usage?.output), cost: costInTokens() ? fmtTokCost(SessionCost.tokenFigure(t.result.usage).total) : t.result.unknown ? I18n.t('run_list.cost_unknown') : fmtCost(t.result.cost) }) : I18n.t('run.in_progress')}</span>
        </div>
        <div class="turn-body">
          ${t.prompt != null ? detailsBlock(`${s.id}:${t.n}:prompt`, 'prompt', 'prompt sent', t.prompt) : ''}
          ${t.items.map((it, i) => renderItem(s.id, t.n, it, i)).join('')}
          ${t.result ? `<div class="usage-row">
              <span>${I18n.t('run.input')} ${fmtNum(t.result.usage?.input)}</span><span>${I18n.t('run.cache_read')} ${fmtNum(t.result.usage?.cache_read)}</span>
              <span>${I18n.t('run.cache_write')} ${fmtNum(t.result.usage?.cache_write)}</span><span>${I18n.t('run.output')} ${fmtNum(t.result.usage?.output)}</span>
              <span>${I18n.t('run.reasoning')} ${fmtNum(t.result.usage?.reasoning)}</span></div>` : ''}
        </div>
      </div>`).join('') || `<p class="empty muted">${t('run.waiting_for_the_first_turn')}</p>`;
  }

  box.innerHTML = html;
  box.querySelector('[data-session-oracle]')?.addEventListener('click', openRunOracle);
  box.querySelectorAll('[data-term]').forEach((b) => (b.onclick = async () => {
    const msg = box.querySelector('[data-term-msg]');
    const runId = state.runId;
    const r = await termAction(b, { sessionId: s.id, runId, label: s.agent });
    // An embedded terminal needs the dock accessible. Leave external launches and errors in the sheet.
    if (!b.dataset.ext && !r.error && state.runId === runId && state.selected === s.id) {
      const dialog = $('#run-session-dialog');
      if (window.Dialog.isOpen(dialog)) window.Dialog.close(dialog, { restore: false });
    }
    if (msg) { msg.textContent = r.text; msg.classList.toggle('error', r.error); }
  }));
  if (atBottom) box.scrollTop = box.scrollHeight;
}

// #117: reasoning tokens counted but no thinking streamed (Codex reports only the count): say so once
function reasoningNote(s) {
  const turns = [...s.turnLog.values()];
  if (!turns.some((x) => Number(x.result?.usage?.reasoning) > 0) || turns.some((x) => (x.items || []).some((it) => it.kind === 'thinking'))) return '';
  return `<p class="muted small" data-testid="session-reasoning-note">${t('run.reasoning_not_shown')}</p>`;
}

registerView({
  id: 'run',
  markup: () => `
      <section id="view-run" class="view hidden">
        <div class="run-tab-row" data-testid="run-tab-row">
          <div class="tabs" role="tablist" aria-label="${t('run.run_view')}">
            <button id="run-tab-summary" class="tab active" type="button" role="tab" aria-selected="true" data-tab="summary" aria-controls="run-panel-summary">${t('run.summary')}</button>
            <button id="run-tab-activity" class="tab" type="button" role="tab" aria-selected="false" data-tab="activity" aria-controls="run-activity">${t('run.activity_tab')}</button>
            <button class="tab" id="run-tab-artifacts" type="button" role="tab" aria-selected="false" data-tab="artifacts" aria-controls="tab-artifacts" data-testid="run-tab-artifacts" title="${t('run.the_files_this_run_produced')}">${t('run.deliveries_tab')} <span id="tab-artifacts-count" class="tab-count hidden"></span></button>
            <button id="run-tab-events" class="tab" type="button" role="tab" aria-selected="false" data-tab="events" aria-controls="tab-events">${t('run.diagnostics_tab')}</button>
            <button id="run-tab-terminals" class="tab" type="button" role="tab" aria-selected="false" data-tab="terminals" aria-controls="tab-terminals" data-testid="run-tab-terminals">${t('run.terminals')}</button>
            <button id="run-mode-3d" class="tab" type="button" role="tab" aria-selected="false" aria-controls="run-panel-3d" data-run3d="run" data-testid="run-3d" title="${t('run.show_this_run_in_3d')}">3D</button>
          </div>
          <div id="run-screen-title" class="run-screen-title" data-testid="run-screen-title"></div>
          <span id="run-screen-status" class="pill pill-idle" data-testid="run-screen-status" data-status="idle">${t('run.idle')}</span>
          <button id="btn-stop" class="btn danger sm hidden" type="button" data-testid="run-stop">${t('run.stop')}</button>
          <div id="run-actions" class="run-actions"></div>
        </div>
        <!-- redesign 2026-11-28: the run's stations (the Roadmap lane's) and its time and cost -->
        <div id="run-progress-row" class="run-progress-row hidden" data-testid="run-progress-row">
          <ol id="run-stations" class="run-stations" aria-label="${t('run.workflow_stations')}"></ol>
          <div class="run-progress-info sr-only">
            <span id="run-stats" class="run-stats mono small" data-testid="run-stats" title="${t('run.time_and_cost_so_far')}"></span>
            <span id="run-screen-id" class="muted mono small run-screen-id" data-testid="run-screen-id"></span>
          </div>
        </div>
        <div id="run-fail-banner" class="fail-banner hidden" data-testid="run-fail-banner"></div>
        <div id="run-pause-banner" class="run-pause-banner hidden" aria-live="polite"></div>
        <div id="run-hotfix-banner" class="run-hotfix-banner hidden" data-testid="run-hotfix-banner" aria-live="polite"></div>
        <div id="run-chain" class="chain-banner hidden" aria-live="polite" data-testid="run-chain-banner"></div>
        <div id="run-gates" class="run-gates hidden" aria-live="polite"></div>
        <div id="run-pr-monitor" class="run-pr-monitor hidden" aria-live="polite"></div>
        <div id="run-layout" class="run-layout run-layout-summary">
          <aside id="run-panel-summary" class="panel config" role="tabpanel" aria-labelledby="run-tab-summary" data-testid="run-side-column">
            <div class="run-overview" data-testid="run-overview" id="run-overview"></div>
            <section>
              <h2>${t('run.workflow')}</h2>
              <div id="run-summary" class="run-summary"><p class="muted small">${t('run.no_workflow_started')}</p></div>
            </section>
            <details id="run-step-details" hidden>
              <summary>${t('run.steps_2')}</summary>
              <div id="steps" class="step-groups" data-testid="run-steps"></div>
            </details>
          </aside>

          <section class="panel detail-panel">
            <div id="run-activity" class="tab-body hidden" role="tabpanel" aria-labelledby="run-tab-activity" data-testid="run-activity"></div>
            <div id="tab-terminals" class="tab-body hidden" role="tabpanel" aria-labelledby="run-tab-terminals"></div>
            ${runEventsMarkup()}
            <div id="tab-artifacts" class="tab-body hidden" role="tabpanel" aria-labelledby="run-tab-artifacts"><div id="run-deliveries"></div><div id="run-delivery-gallery"></div><div id="run-artifact-files"></div></div>
          </section>
        </div>
        ${runSessionDialog()}
        <div id="run-panel-3d" class="hidden" role="tabpanel" aria-labelledby="run-mode-3d"></div>
      </section>`,
  mount() {
    $('#run-gates').onclick = onRunGateClick;
    $('#run-step-details').ontoggle = function () { if (!this.open) this.hidden = true; };
    $('#run-pause-banner').onclick = onPauseBannerClick;
    $('#run-hotfix-banner').onclick = onHotfixBannerClick;
    $('#run-chain').onclick = onChainBannerClick;
    $('#run-actions').onclick = onChainBannerClick;
    $('#run-actions').addEventListener('click', onRunActionsMoreClick); // the ⋮ menu (redesign 2026-11-28)
    $('#btn-stop').onclick = stopRun;
    $('#view-run').querySelectorAll('.tab[data-tab]').forEach((t) => (t.onclick = () => switchTab(t.dataset.tab)));
    $('#run-session-close').onclick = () => window.Dialog.close($('#run-session-dialog'));
    mountRunEvents(); // #407: the Events table (run-events.js)
    $('#tab-detail').addEventListener('toggle', (e) => {
      const key = e.target.dataset?.key;
      if (!key) return;
      e.target.open ? state.openDetails.add(key) : state.openDetails.delete(key);
    }, true);
  },
  show() {
    scheduleRender();
  },
});
