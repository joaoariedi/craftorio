/* global api */
// The gate panel every run screen shares (#108, #115, #119): the Run screen's gate cards
// (views/run/), the run chat (views/runchat/) and Write & Review (views/duo/). A gate's choices
// (gateChoices), every gate's summary card (gateCardHtml, gateButtonsHelpHtml, confirmGateAnswer:
// #213), the developer's brief instead of the long message (gateBriefHtml) with the test
// writer's E2E scenarios for the Dev/QA (gateScenariosHtml, mountGateScenarios, #143), the Artifacts
// side panel of a gate that tries the change (gateSideHtml, mountGateSides) and the gate's tools
// (gateToolsHtml, onGateTool): Run App with its one-click confirmation and its fields, the
// terminal toggle, Show the diff (the diff viewer, diff-viewer.js, #118) and the worktree's folder
// and shell; paintGateApps keeps Run App's state on every gate shown. #30: a choice's `label_key` and a
// check_environment gate's cause (gateEnvironmentText) read the interface language. Uses app.js globals ($, esc,
// state, api, errMsg, showToast), openTerminal (term-dock.js) and DiffViewer.

// The gates that try the change (`local_preview: true` on the step) get Run App and the side panel.
const gateTriesChange = (g) => !!(g.run_app || g.runApp || g.local_preview || g.localPreview) && !!(g.work_dir || g.workDir);

// The right column of such a gate: an Artifacts panel (artifacts-panel.js) mounted by mountGateSides.
function gateSideHtml(g, runId = g.run_id) {
  if (!gateTriesChange(g)) return '';
  return `<aside class="run-gate-side" data-gate-side="${esc(g.approval_id || g.approvalId)}" data-run="${esc(runId || '')}" data-diff="${g.diff_base || g.diffBase ? '1' : ''}"></aside>`;
}

// The latest step output of a live run that matches (the developer's: summary, issues, test_notes…).
function lastOutput(runId, match) {
  const evs = state.runs.get(runId)?.events || [];
  for (let i = evs.length - 1; i >= 0; i--) {
    const o = evs[i].type === 'step.finished' ? evs[i].output : null;
    if (o && typeof o === 'object' && match(o)) return o;
  }
  return null;
}

// The output of a `type: screenshots` step (#144) when it is the last step that ran before the
// gate (gates' own answers skipped): { folder, round, taken, errors, reason, message }, else null.
function lastCapture(runId) {
  const evs = state.runs.get(runId)?.events || [];
  for (let i = evs.length - 1; i >= 0; i--) {
    const o = evs[i].type === 'step.finished' ? evs[i].output : null;
    if (!o || typeof o !== 'object' || 'approved' in o || 'choice' in o) continue;
    return o.kind === 'screenshots' ? o : null;
  }
  return null;
}

// Mounts the Artifacts panel of every gate side in root: the run's files newest first, and at a
// gate with diff_base the changed files (each opens the diff viewer at that file) and the developer's notes. Right
// after a screenshots step (developer_check), that step's latest round leads the panel.
function mountGateSides(root) {
  mountGateScenarios(root);
  if (!window.ArtifactsPanel) return;
  root.querySelectorAll('[data-gate-side]').forEach((el) => {
    if (el.classList.contains('ap')) return; // already mounted
    const { gateSide: approval, run: runId, diff } = el.dataset;
    const dev = lastOutput(runId, (o) => o.test_notes || o.evidence_plan);
    const notes = [[t('gate_panel.test_notes'), dev?.test_notes], [t('gate_panel.evidence_plan'), dev?.evidence_plan]]
      .filter(([, x]) => x).map(([title, x]) => ({ title, text: typeof x === 'string' ? x : JSON.stringify(x, null, 2) }));
    const onChange = (file) => DiffViewer.open({ runId, approvalId: approval, file });
    const panel = ArtifactsPanel.mount(el, { runId, flat: true, extras: { notes, changes: diff ? t('gate_panel.loading') : null, onChange, capture: lastCapture(runId) } });
    if (diff) {
      // the files the developer reported: a simulated run's only changes (#115), whatever git says
      // of its folder, and a real run's fallback when its worktree cannot be listed
      const reported = window.DiffViewerModel.reportedFiles(state.runs.get(runId)?.events);
      const simulated = !!state.runs.get(runId)?.run?.mock;
      const showReported = () => panel.setExtras({ ...panel.extras, changes: reported.map((file) => ({ file, added: null, deleted: null })), changesReported: simulated ? 'simulated' : 'reported' });
      if (simulated) showReported(); // even empty: git's diff of the folder is not the simulation's
      else {
        Promise.resolve(api.gateChanges(runId, approval))
          .then((list) => panel.setExtras({ ...panel.extras, changes: list || [] }))
          .catch((e) => (reported.length ? showReported() : panel.setExtras({ ...panel.extras, changes: t('gate_panel.could_not_list_them', { error: errMsg(e) }) })));
      }
    }
  });
}
window.mountGateSides = mountGateSides;

// A short list instead of the gate's long message (#108): the developer's summary in one sentence
// and one line per issue (done / not done + one sentence), the full message expandable.
// fullHtml: the message as the screen shows it. '' when there is no such output to summarise.
function gateBriefHtml(runId, g, fullHtml) {
  if (!gateTriesChange(g)) return '';
  const out = lastOutput(runId, (o) => Array.isArray(o.issues) || (o.summary && o.files_changed));
  const scenarios = gateScenariosHtml(runId, g);
  if (!out && !scenarios) return '';
  const first = (s) => String(s || '').trim().split(/(?<=[.!?])\s+|\n/)[0];
  const ref = (u) => { const m = /\/(?:issues|pull|merge_requests)\/(\d+)/.exec(String(u)); return m ? `#${m[1]}` : String(u); };
  const issues = (out?.issues || []).map((i) => `<li class="${i.done ? 'ok' : 'not'}"><span class="gate-issue-state">${i.done ? t('gate_panel.done') : t('gate_panel.not_done')}</span>
    <b title="${esc(i.issue)}">${esc(ref(i.issue))}</b> ${esc(first(i.summary))}</li>`).join('');
  return `<div class="run-gate-brief">${out?.summary ? `<p>${esc(first(out.summary))}</p>` : ''}${issues ? `<ul class="gate-issues">${issues}</ul>` : ''}${scenarios}
    <details class="run-gate-full"><summary class="small">${t('gate_panel.full_message')}</summary>${fullHtml}</details></div>`;
}
window.gateBriefHtml = gateBriefHtml;

// A gate's answers as buttons say them (#213): an Approve / Reject gate's labels and help
// (`approve` / `reject` on the gate), else its choices; `key` is what a recommendation names
// (approve, reject or the choice id).
function gateAnswers(g) {
  if (g.approve || g.reject || !g.choices) {
    return [
      { id: true, key: 'approve', label: g.approve?.label || t('common.approve'), help: g.approve?.help || '' },
      { id: false, key: 'reject', label: g.reject?.label || t('gate_panel.reject'), help: g.reject?.help || '' },
    ];
  }
  // #30: a choice whose workflow names a catalog key (`label_key`) reads it in the interface language
  // (the YAML label is the English fallback the engine renders); #36: its help the same way (`help_key`);
  // #165: with the run's values the engine rendered for them (label_params, help_params)
  return g.choices.map((c) => ({ ...c, label: c.label_key ? t(c.label_key, c.label_params) : c.label, key: String(c.id), help: c.help_key ? t(c.help_key, c.help_params) : c.help || '' }));
}

// #30: a check_environment gate's cause (`environment` on the gate: { reason, dir, command, manager?,
// install? }), in the interface language at every draw; '' for any other gate. npm ci for npm, the
// manager's own install for pnpm and yarn
function gateEnvironmentText(g) {
  const env = g?.environment;
  if (!env) return '';
  if (env.reason !== 'deps_missing') return t('engine.check_command_missing', { command: env.command || '' });
  return env.manager && env.manager !== 'npm' && env.install
    ? t('engine.check_deps_missing_with', { install: env.install, dir: env.dir })
    : t('engine.check_deps_missing', { dir: env.dir });
}
window.gateEnvironmentText = gateEnvironmentText;

// #166: the "New dependency" gate's packages (`dependencies` on the gate: { packages, reason }, the
// dependency_check's output): one line per package, its name leading, its version, what changed and the
// developer's reason, the checks' findings as badges (a malicious id or a failed signature in red, a warning in
// yellow) and the alternatives the developer named; "not checked" instead of "clean checks" when OSV or the
// signatures did not run (and which checks, under the list), "approved earlier" on a package the owner already
// approved in the run, an alias's installed name; every package that asks for attention (`attention`: the
// engine lists them first), then clean ones up to 30, then "and N more"; '' for any other gate.
const GATE_MAX_PACKAGES = 30;
function gateDependenciesHtml(g) {
  const deps = g?.dependencies;
  if (!deps || !Array.isArray(deps.packages) || !deps.packages.length) return '';
  const badge = (text, cls, testid, title = '') => `<span class="badge ${cls}"${testid ? ` data-testid="${testid}"` : ''}${title ? ` title="${esc(title)}"` : ''}>${esc(text)}</span>`;
  const warning = (p, w) => {
    if (w === 'typosquat') return t('gate_panel.dependency_typosquat', { name: p.similar_to || '' });
    if (w === 'install_script') return t('gate_panel.dependency_install_script', { script: p.installScript || '' });
    if (w === 'not_from_registry') return t('gate_panel.dependency_not_from_registry', { source: p.source || '' });
    return t(`gate_panel.dependency_${w}`);
  };
  const empty = (p) => (p.osv === 'not_checked' || p.signature === 'not_checked'
    ? badge(t('gate_panel.dependency_not_checked'), 'warn', '')
    : badge(t('gate_panel.dependency_clean'), 'gate-dep-ok', ''));
  const attention = Number.isInteger(deps.attention) ? deps.attention : deps.packages.length;
  const shown = deps.packages.slice(0, Math.max(GATE_MAX_PACKAGES, attention));
  const lines = shown.map((p) => {
    const change = p.change === 'changed' ? t('gate_panel.dependency_changed', { version: p.previous || '' }) : t('gate_panel.dependency_added');
    const bad = [
      ...((p.malicious || []).length ? [badge(t('gate_panel.dependency_malicious', { ids: p.malicious.join(', ') }), 'gate-dep-bad', 'dependency-gate-warning')] : []),
      ...(p.signature === 'failed' ? [badge(t('gate_panel.dependency_signature_failed'), 'gate-dep-bad', 'dependency-gate-warning')] : []),
    ];
    const warnings = (p.warnings || []).map((w) => badge(warning(p, w), 'warn', 'dependency-gate-warning', w === 'low_downloads' && p.weekly_downloads != null ? String(p.weekly_downloads) : ''));
    const advisories = (p.advisories || []).length ? [badge(t('gate_panel.dependency_advisories', { ids: p.advisories.join(', ') }), 'warn', '')] : [];
    const findings = [...bad, ...warnings, ...advisories];
    const reason = p.reason || (p.change === 'added' ? deps.reason : '');
    const alternatives = (p.alternatives || []).length ? `<p class="muted small">${esc(t('gate_panel.dependency_alternatives', { names: p.alternatives.join(', ') }))}</p>` : '';
    return `<li class="gate-dep" data-testid="dependency-gate-package">
      <div class="gate-dep-head"><b class="mono" title="${esc(`${p.name}@${p.version}`)}">${esc(p.name)}</b> <span class="mono muted small">${esc(p.version)}</span>
        ${p.alias ? badge(t('gate_panel.dependency_alias', { name: p.alias }), '', '') : ''}${badge(change, '', '')}${p.direct ? badge(t('gate_panel.dependency_direct'), '', '') : ''}${p.approved ? badge(t('gate_panel.dependency_approved'), 'gate-dep-ok', '') : ''}</div>
      ${reason ? `<p class="small">${esc(t('gate_panel.dependency_reason'))}: ${esc(reason)}</p>` : ''}
      <div class="badges">${findings.length ? findings.join('') : empty(p)}</div>${alternatives}</li>`;
  }).join('');
  const more = deps.packages.length > shown.length ? `<p class="muted small">${esc(t('gate_panel.dependency_more', { count: deps.packages.length - shown.length }))}</p>` : '';
  const notChecked = Array.isArray(deps.not_checked) && deps.not_checked.length
    ? `<p class="muted small">${esc(t('gate_panel.dependency_not_checked_list', { checks: deps.not_checked.join('; ') }))}</p>` : '';
  return `<div class="gate-deps" data-testid="dependency-gate"><ul class="gate-deps-list">${lines}</ul>${more}${notChecked}</div>`;
}
window.gateDependenciesHtml = gateDependenciesHtml;

// #124: a gate answer's label in the interface language, from what the engine recorded with it
// (label: the button's own text, label_key: its catalog key); an event without them (an older run)
// tries the bundled gates' engine.<step>_<answer> key, else shows the answer's id.
const gateAnswerText = (step, answer, rec = {}) => I18n.translated(rec.label_key || `engine.${step}_${answer}`, rec.label || '', rec.label_params) || String(answer ?? '');

// #124: the answer the supervisor on call would have taken, held back for the owner (it is not the
// gate's recommended one and it merges or pushes), shown under the workflow's recommendation
function heldSupervisorAnswerHtml(g) {
  const sup = g.supervisor?.answer && g.supervisor.answered === false ? g.supervisor : null;
  if (!sup) return '';
  const label = gateAnswerText(g.stepId || g.step_id || g.step, sup.answer, sup);
  return `<p class="gate-card-rec" data-testid="gate-supervisor-recommendation" title="${esc(sup.reason || '')}"><b>${t('gate_panel.recommended_by_supervisor')}</b>
    <b>${esc(label)}</b>${sup.reason ? `. ${esc(sup.reason)}` : ''}</p>`;
}

// #124: on the Run screen's step card (Details), a gate the supervisor on call answered alone: who, the
// answer's label and why. `s` is the step app.js keeps, `s.supervisor` the gate's step.finished output.
function supervisorAnswerHtml(s) {
  const o = s?.supervisor;
  if (!o) return '';
  const label = gateAnswerText(s.id, o.choice ?? (o.approved ? 'approve' : 'reject'), o);
  return `<br><span class="muted small" data-testid="gate-supervisor-answer" data-step="${esc(s.id)}" title="${esc(o.reason || '')}">${esc(t('runchat.supervisor_answered_gate', { answer: label }))}${o.reason ? ` ${esc(o.reason)}` : ''}</span>`;
}
window.supervisorAnswerHtml = supervisorAnswerHtml;

// The top of every human gate's card (#213, #438's fixed shape), in the run chat and on the Run screen: what
// happened as its title, the recommendation in its own block (the supervisor's or the workflow's: the
// option's label and why; or "No recommendation: <what is missing>"), the answer the supervisor held back,
// "Before answering: …" (an action only the person can take), Continue's next turns and, at a gate that tries
// the change, its E2E scenarios. The options, Confirm and the collapsed Details follow (gateOptionsHtml,
// gateFooterHtml). No ✖ / ✔ in the text: the card's border colour says the status (gateStatusClass).
// g: the gate record, its event or a run chat gate (shape, brief).
// The card's recommendation block: the option and who recommends it (#767: the Oracle, when its advice is the
// gate's recommendation, run.js runGateAdvised), or why there is none; '' with neither.
function gateRecommendationHtml(g, shape) {
  const s = shape || gateShapeOf(g);
  const bySup = !g.shape && g.brief?.recommendation?.source === 'supervisor' || (!!g.supervisor && g.supervisor.answered !== false && !!g.supervisor.recommend);
  const byOracle = s.recommend?.by === 'oracle';
  const label = s.recommend ? s.options.find((o) => o.key === s.recommend.key)?.label || s.recommend.key : '';
  const who = byOracle ? t('gate_panel.recommended_by_oracle') : bySup ? t('gate_panel.recommended_by_supervisor') : t('gate_panel.recommended');
  return s.recommend
    ? `<div class="gate-card-rec gate-recommendation" data-testid="gate-recommendation"${byOracle ? ' data-by="oracle"' : ''}><span${bySup && !byOracle ? ' data-testid="gate-supervisor-recommendation"' : ''}${s.recommend.reason ? ` title="${esc(s.recommend.reason)}"` : ''}><b>${who}</b> <b>${esc(label)}</b></span></div>`
    : s.noRecommendation ? `<div class="gate-card-rec gate-recommendation muted" data-testid="gate-recommendation"><b>${t('gate_panel.no_recommendation')}</b> ${esc(s.noRecommendation)}</div>` : '';
}
window.gateRecommendationHtml = gateRecommendationHtml;

function gateCardHtml(runId, g, { decisionOnly = false, deferTurns = false } = {}) {
  const s = gateShapeOf(g);
  const turns = decisionOnly || deferTurns ? '' : gateNextTurnsHtml(runId, g);
  const recHtml = gateRecommendationHtml(g, s);
  const supHtml = g.supervisor ? heldSupervisorAnswerHtml(g) : '';
  const before = s.before ? `<p class="gate-card-action small" data-testid="gate-before-answering"><b>${t('gate_panel.before_answering')}</b> ${esc(s.before)}</p>` : '';
  const scenarios = !decisionOnly && gateTriesChange(g) ? gateScenariosHtml(runId, g) : '';
  return `<div class="gate-card"><p class="gate-card-what" data-testid="gate-what" title="${esc(s.what)}">${esc(s.what)}</p>${decisionOnly && s.recommend ? '' : recHtml}${supHtml}${before}${turns}${scenarios}</div>`;
}
window.gateCardHtml = gateCardHtml;

// Paint analyses in place to preserve the gate's selected choice and feedback in progress (#714).
window.paintGateAnalyses = function paintGateAnalyses(box, analyses) {
  for (const panel of box.querySelectorAll('[data-gate-analysis]')) {
    const text = analyses.get(panel.dataset.gateAnalysis)?.text;
    const body = panel.querySelector('[data-testid="gate-oracle-analysis"]');
    if (text && body.textContent !== text) {
      body.textContent = text;
      panel.classList.remove('hidden');
    }
  }
};

// #320: what Continue will re-read, one entry per agent with an open session (session-cache.js
// agentNextTurns: a handoff agent's closed session with its note counts as fresh): "Continue:
// developer fresh from note ~20K · reviewer resumes cold ~140K ≈ $0.70". Information only: it never
// answers or changes the gate. '' for an answered gate or a run whose sessions this screen lacks.
function gateNextTurnsHtml(runId, g) {
  const run = state.runs.get(runId);
  if (!run?.sessions || g.resolved || g.closed) return '';
  const now = Date.now();
  const turns = SessionCache.agentNextTurns([...run.sessions.values()], now);
  const names = run.run?.agentNames;
  // #117: in the interface language, with the phone page's catalog keys (mobile-gates-page.js)
  const text = (key, en) => I18n.translated(`phone_page.turn_${key}`, en);
  const entries = turns.map(({ agent, turn }) => `<span class="next-turn" data-next-turn="${esc(turn.kind)}" title="${esc(SessionCache.turnTitle(turn))}">${esc(agentLabel(agent, names))} ${esc(SessionCache.gateTurnText(turn, text))}</span>`);
  const lead = SessionCache.continueLead(turns, text);
  const cold = turns.filter((x) => x.turn.cost_usd > 0);
  const usd = cold.reduce((a, x) => a + x.turn.cost_usd, 0);
  return `<p class="gate-next-turns small" data-testid="gate-next-turns"><b>${t('gate_panel.continue')}</b> ${[lead && esc(lead), ...entries].filter(Boolean).join(' · ')}${cold.length > 1 ? t('gate_panel.value_in_all', { value: usd.toFixed(2) }) : ''}</p>`;
}
window.gateNextTurnsHtml = gateNextTurnsHtml;

// A gate's report (#290: the release run's summary at its Ship gate), which the engine puts first in
// the message: rendered as Markdown on its own, then the rest of the message.
// g: the gate record, its event or a run chat gate (report, message) → { reportHtml, message }
function gateReportParts(g) {
  const message = String(g.message || '');
  const report = String(g.report || '');
  // #588: the Ship gate says to which branch the version goes and what goes up, by the branch's real name
  const shipHtml = g.ship?.target ? `<div class="gate-ship small" data-testid="gate-ship"><p><b>${esc(t('gate_panel.ship_goes_to'))}</b> <span class="badge mono" data-testid="ship-target-branch">${esc(g.ship.target)}</span></p>`
    + `<pre class="gate-ship-commits" data-testid="ship-goes-up">${esc(g.ship.goes_up || '')}</pre>`
    // #613: what origin's work branch got while the suites ran (its own line, then the new changes)
    + (g.ship.remote_moved ? `<pre class="gate-ship-commits" data-testid="release-remote-moved">${esc(g.ship.remote_moved)}</pre>` : '')
    + '</div>' : '';
  if (!report) return { reportHtml: shipHtml, message };
  const html = typeof markdownHtml === 'function' ? markdownHtml(report) : `<pre>${esc(report)}</pre>`;
  return {
    // the only gate report today is the release summary: its test id names it
    reportHtml: `<div class="gate-report md" data-testid="release-summary">${html}</div>${shipHtml}`,
    message: message.startsWith(report) ? message.slice(report.length).trim() : message,
  };
}
window.gateReportParts = gateReportParts;

// #224: the release notes a release run's `type: release_notes` step drafted (its `notes`: the files and
// the new changelog section), which its Ship gate's message holds: rendered as Markdown on their own and
// taken out of the rest of the message. No such step in the live run: '' and the message as it is.
// runId: the gate's run; message: the message left after gateReportParts → { notesHtml, message }
function gateNotesParts(runId, message) {
  const text = String(message || '');
  const notes = String(lastOutput(runId, (o) => o.kind === 'release_notes')?.notes || '').trim();
  if (!notes || !text.includes(notes)) return { notesHtml: '', message: text };
  const html = typeof markdownHtml === 'function' ? markdownHtml(notes) : `<pre>${esc(notes)}</pre>`;
  return {
    notesHtml: `<div class="gate-report gate-notes md" data-testid="release-notes">${html}</div>`,
    message: text.replace(notes, '').replace(/\n{3,}/g, '\n\n').trim(),
  };
}
window.gateNotesParts = gateNotesParts;

// What each button does (#213), under the buttons: one line per answer that has a help text.
// (The Run screen and the run chat say it inside each button since the redesign: gateChoiceButtonHtml.)
function gateButtonsHelpHtml(g) {
  const rows = gateAnswers(g).filter((a) => a.help);
  return rows.length ? `<ul class="gate-card-buttons muted small">${rows.map((a) => `<li><b>${esc(a.label)}</b>: ${esc(a.help)}</li>`).join('')}</ul>` : '';
}
window.gateButtonsHelpHtml = gateButtonsHelpHtml;

// ---- the run screen redesign (2026-11-28): a gate's answers as cards, its request field on demand -------
// The help of an answer (#213) by its id (true / false, a choice id); '' without one.
function gateHelpOf(g, id) {
  return gateAnswers(g).find((a) => String(a.id) === String(id) || a.key === String(id))?.help || '';
}
window.gateHelpOf = gateHelpOf;
// One answer as a card: its label, then what it does under it (the line gateButtonsHelpHtml listed under
// the buttons). `attrs`: the screen's own data-* hooks (raw markup); `primary`: the accent one (the first).
// Its accessible name is the label alone (aria-label), the help its description (aria-describedby): a screen reader
// says "Ship", then what it does, and a button is still found by its name.
let gateChoiceSeq = 0;
// #438: `badgeHtml` (raw markup) goes after the label in one head line; `helpTestId` names the help line.
function gateChoiceButtonHtml({ label, help = '', primary = false, chosen = false, attrs = '', badgeHtml = '', helpTestId = '' }) {
  const helpId = help ? `gate-choice-help-${++gateChoiceSeq}` : '';
  const labelHtml = `<span class="gate-choice-label">${esc(label)}</span>`;
  return `<button type="button" class="btn gate-choice${primary ? ' primary' : ''}${chosen ? ' chosen' : ''}" aria-label="${esc(label)}"${helpId ? ` aria-describedby="${helpId}"` : ''} ${attrs}>${badgeHtml ? `<span class="gate-choice-head">${labelHtml}${badgeHtml}</span>` : labelHtml}${help ? `<span${helpTestId ? ` data-testid="${helpTestId}"` : ''} class="gate-choice-help" id="${helpId}">${esc(help)}</span>` : ''}</button>`;
}
window.gateChoiceButtonHtml = gateChoiceButtonHtml;

// ---- #438: the gate's fixed shape (what happened, recommendation, options, details) ---------------------
// The gate's shape as the engine recorded it (packages/engine/engine/run/gate-shape.js), or one built from an
// older record (its brief: headline, recommendation, user_action; its message's lines as details). Its options
// carry `key` (approve / reject or the choice id) and the label and consequence in the interface language.
// gateFacts: the facts of an older record's text, the engine's rule (packages/shared/gate-facts.js, loaded before
// this file; a page without it gets the text's lines). gateKeyOf: an answer's key (true / 'true' → approve,
// false / 'false' → reject, else the choice id), the one mapping of the screens (the run chat's too).
const gateFacts = (text) => (window.GateFacts ? window.GateFacts.factsOf(text) : String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
const gateKeyOf = (id) => (id === true || id === 'true' ? 'approve' : id === false || id === 'false' ? 'reject' : String(id));
window.gateKeyOf = gateKeyOf;
// The recommended option's key and reason, from the recorded shape or an older record's brief; null when it names
// none of the options
function gateShapeRecommend(s, b, options) {
  const rec = s ? s.recommend && { key: gateKeyOf(s.recommend.option), reason: s.recommend.reason, by: s.recommend.by }
    : b.recommendation?.answer && { key: b.recommendation.answer, reason: b.recommendation.reason };
  // #767 by: 'oracle' when the Oracle's advice is the recommendation (run.js runGateAdvised)
  return rec && options.some((o) => o.key === rec.key) ? { key: rec.key, reason: rec.reason || '', ...(rec.by ? { by: rec.by } : {}) } : null;
}
function gateShapeOf(g) {
  const s = g?.shape && typeof g.shape === 'object' ? g.shape : null;
  const b = g?.brief || {};
  const step = g?.step_id || g?.stepId || '';
  const yesNo = g?.approve || g?.reject || !g?.choices;
  const own = (key) => (s?.options || []).find((o) => gateKeyOf(o.id) === key);
  const options = gateAnswers(g || {}).map((a) => ({
    key: a.key, id: a.id, label: a.label,
    consequence: own(a.key)?.consequence || a.help || I18n.translated(`engine.${step}_${a.key}_help`, '') || '',
  }));
  const recommend = gateShapeRecommend(s, b, options);
  const facts = s ? (s.details || []) : [...gateFacts(b.body), ...gateFacts(g?.message)];
  const what = String((s ? s.what : b.headline) || gateFacts(g?.message)[0] || '').replace(/[✖✔]\s*/g, '');
  return {
    what, recommend, options, yesNo: !!yesNo,
    noRecommendation: recommend ? '' : (s ? s.no_recommendation : b.recommendation?.reason) || '',
    before: (s ? s.before : b.user_action) || '',
    details: facts.filter((d, i, all) => d && d !== what && all.indexOf(d) === i),
  };
}
window.gateShapeOf = gateShapeOf;

// The card's border colour (#438): failed (a failure, an escalation), attention (a decision only the owner
// takes), ready (a change to approve), waiting (anything else). One class, gate-status-<status>. The engine
// records it (shape.status, run/gates.js gateStatus); an older record without it is guessed from its step with
// the engine's rule (packages/shared/gate-facts.js gateStatusOf, loaded before this file).
const GATE_STATUSES = ['attention', 'failed', 'ready', 'waiting'];
function gateStatusClass(g) {
  if (GATE_STATUSES.includes(g?.shape?.status)) return `gate-status-${g.shape.status}`;
  const status = window.GateFacts ? window.GateFacts.gateStatusOf({
    id: g?.step_id || g?.stepId, kind: g?.kind, by: g?.by, dependencies: g?.dependencies, raw: g?.raw, diagnosed: !!(g?.supervisor || g?.diagnosis),
  }) : 'waiting';
  return `gate-status-${status}`;
}
window.gateStatusClass = gateStatusClass;
// The same status as a badge in the gate's header (Failed / Attention / Ready / Waiting), as in the mockups
function gateStatusBadgeHtml(g) {
  const status = gateStatusClass(g).replace('gate-status-', '');
  return `<span class="badge gate-status-badge gate-status-badge-${status}" data-testid="gate-status" data-status="${status}">${esc(t(`gate_panel.status_${status}`))}</span>`;
}
window.gateStatusBadgeHtml = gateStatusBadgeHtml;

// The options as a choice list, in the gate's order (#438): each a row with its radio (the recommended one
// pre-selected), its answer button (run-gate-choice: a click still answers at once) with its label and its
// consequence under it, and the recommendation's reason under the recommended one. rows: the screen's answers
// in order, [{ c, key, label }] (c: the choice, { id, intent, title, feedback_required }, or { id: true / false });
// attrsOf(c): its data-* hooks; `answered`: the gate is closed; chosenOf(c): the answer given (the run chat).
function gateOptionsHtml(g, rows, attrsOf, { answered = false, chosenOf = () => false } = {}) {
  const shape = gateShapeOf(g);
  const rec = answered ? null : shape.recommend;
  const name = `gate-pick-${String(g.approval_id || g.approvalId || '').replace(/\W/g, '')}-${++gateChoiceSeq}`;
  const row = (c, key, label, help) => {
    const on = !!rec && rec.key === key && !c.intent;
    // the Recommended badge right after the label, inside the row's line (as in the mockups); the button's name stays the label.
    // #767 the Oracle's recommendation wears the Oracle's own badge (run-header.js renderRunOracle), never a second one
    const badge = on && rec.by !== 'oracle' ? ` <span class="badge gate-recommended-badge" data-testid="gate-recommended-badge">${esc(t('gate_panel.recommended_badge'))}</span>` : '';
    return `<div class="gate-option${on ? ' recommended' : ''}" data-testid="gate-option"${on ? ' data-recommended="true"' : ''}><input type="radio" class="gate-option-radio" name="${name}" aria-label="${esc(label)}"${on ? ' checked' : ''}${answered ? ' disabled' : ''}>`
      + gateChoiceButtonHtml({ label, help, primary: on, chosen: chosenOf(c), badgeHtml: badge, helpTestId: 'gate-option-consequence', attrs: `${attrsOf(c)} aria-checked="${on}"${on ? ' data-recommended="true"' : ''}` })
      + `${on && rec.reason ? `<p class="gate-option-why small"><b>${esc(t('gate_panel.why_recommended'))}</b> ${esc(rec.reason)}</p>` : ''}</div>`;
  };
  const list = rows.map(({ c, key, label }) => row(c, key, label, c.intent ? '' : shape.options.find((x) => x.key === key)?.consequence || ''));
  return `<div class="gate-option-list" role="radiogroup" aria-label="${esc(shape.what)}">${list.join('')}</div>`;
}
window.gateOptionsHtml = gateOptionsHtml;

// One Confirm (answers the selected option, the recommended one unless another was picked) and the
// collapsed Details: the gate's report and release notes (#290, #224) first when it has them (extraHtml: the
// release summary leads the Ship gate, #481), then one fact per item and its whole message folded once more
// (fullHtml, "Full message").
function gateFooterHtml(g, extraHtml = '', { answered = false, fullHtml = '', tools = '' } = {}) {
  const shape = gateShapeOf(g), facts = shape.details;
  // the row stays when the gate is answered: the run chat's in-place redraw is positional (#206), so the
  // Details the owner opened keeps its place and stays open. Confirm names the selected option ("Confirm: Stop the
  // run", gatePickOption follows a new pick); its accessible name stays "Confirm".
  const picked = shape.recommend ? shape.options.find((o) => o.key === shape.recommend.key)?.label || '' : '';
  // disabled until an option is selected (a gate without a recommendation pre-selects none; gatePickOption enables it)
  const confirm = answered ? '' : `<button type="button" class="btn primary gate-confirm" data-gate-confirm data-testid="gate-confirm" aria-label="${esc(t('gate_panel.confirm'))}"${picked ? '' : ' disabled'}>${esc(picked ? `${t('gate_panel.confirm')}: ${picked}` : t('gate_panel.confirm'))}</button>`;
  return `<div class="gate-confirm-row">${confirm}${tools}</div><details class="run-gate-full gate-details" data-testid="gate-details"><summary class="small">${esc(facts.length ? t('gate_panel.details_count', { count: facts.length }) : t('gate_panel.details'))}</summary>`
    + `${extraHtml}${facts.length ? `<ul class="gate-details-list small">${facts.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}`
    + `${fullHtml ? `<details class="gate-full-message"><summary class="small muted">${esc(t('gate_panel.full_message'))}</summary>${fullHtml}</details>` : ''}</details>`;
}
window.gateFooterHtml = gateFooterHtml;

// A click on an option's radio selects it (aria-checked follows on its answer button); → true when it was one
function gatePickOption(card, target) {
  const radio = target?.closest?.('.gate-option-radio');
  if (!radio || !card) return false;
  card.querySelectorAll('.gate-option').forEach((o) => {
    const btn = o.querySelector('.gate-choice');
    if (btn) btn.setAttribute('aria-checked', String(o.contains(radio)));
  });
  const confirm = card.querySelector('[data-gate-confirm]');
  // "Confirm: <option>" follows the pick (gateFooterHtml)
  if (confirm) {
    confirm.textContent = `${t('gate_panel.confirm')}: ${radio.getAttribute('aria-label') || ''}`;
    confirm.disabled = false;
  }
  return true;
}
window.gatePickOption = gatePickOption;
// The answer button of the selected option (Confirm); null when none is selected
const gatePickedButton = (card) => card?.querySelector('.gate-option-radio:checked')?.closest('.gate-option')?.querySelector('button[data-answer], button[data-choice]') || null;
window.gatePickedButton = gatePickedButton;
// The gate's text field (`feedback`), its label and placeholder in the interface language (label_key,
// placeholder_key; the YAML texts are the English fallback).
const gateFeedbackLabel = (fb, fallback) => (fb?.label_key ? t(fb.label_key) : fb?.label) || fallback;
const gateFeedbackPlaceholder = (fb) => (fb?.placeholder_key ? t(fb.placeholder_key) : fb?.placeholder) || '';
// The field under the answers: open from the start when it is optional; when an answer needs it
// (`feedback_required`, Ask for changes) it stays closed until that answer is clicked (gateOpenFeedback),
// then shows with Cancel and "Send: <answer>", the button that answers the gate with the text.
// `textareaClass` / `rows` / `disabled`: the screen's; `fallback`: the label without one in the workflow.
function gateFeedbackHtml(g, { textareaClass = '', rows = 3, disabled = false, fallback = '' } = {}) {
  if (!g.feedback) return '';
  const required = (g.choices || []).some((c) => c.feedback_required);
  const area = `<label class="duo-ask-label">${esc(gateFeedbackLabel(g.feedback, fallback))}</label>
      <textarea class="duo-ask-text${textareaClass ? ` ${textareaClass}` : ''}" rows="${rows}" placeholder="${esc(gateFeedbackPlaceholder(g.feedback))}"${disabled ? ' disabled' : ''}></textarea>`;
  if (!required) return area;
  return `<div class="gate-feedback hidden" data-gate-feedback>${area}
      <div class="row gate-feedback-actions"><button type="button" class="btn sm ghost" data-gate-feedback-cancel>${t('gate_panel.cancel_request')}</button><button type="button" class="btn sm primary" data-gate-feedback-send data-testid="gate-feedback-send"></button></div></div>`;
}
window.gateFeedbackHtml = gateFeedbackHtml;
// A click on an answer that needs the text while the field is closed opens it instead of answering: the
// send button takes that answer's hooks (its data-* attributes, but its test id) and label, the text gets
// the focus. true when it opened (the screen then stops: nothing is sent yet). Cancel closes it again.
function gateOpenFeedback(card, button) {
  const box = card?.querySelector('[data-gate-feedback]');
  if (!box || !button?.dataset.needsText || !box.classList.contains('hidden')) return false;
  const send = box.querySelector('[data-gate-feedback-send]');
  for (const { name, value } of [...button.attributes]) if (name.startsWith('data-') && name !== 'data-testid') send.setAttribute(name, value);
  send.textContent = t('gate_panel.send_request', { choice: button.querySelector('.gate-choice-label')?.textContent || button.textContent });
  box.classList.remove('hidden');
  card.querySelectorAll('.gate-choice').forEach((b) => b.setAttribute('aria-expanded', String(b === button)));
  box.querySelector('textarea')?.focus({ preventScroll: true });
  // the field into view in the box that scrolls it (the Run screen's gates, run.css; the chat), never the page (#208)
  const scroller = box.closest('.run-gates, .rc-scroll');
  if (scroller) {
    const b = box.getBoundingClientRect(), s = scroller.getBoundingClientRect();
    if (b.bottom > s.bottom) scroller.scrollTop += Math.min(b.bottom - s.bottom + 8, b.top - s.top);
  }
  return true;
}
window.gateOpenFeedback = gateOpenFeedback;
function gateCloseFeedback(card) {
  const box = card?.querySelector('[data-gate-feedback]');
  if (!box) return;
  box.classList.add('hidden');
  card.querySelectorAll('.gate-choice[aria-expanded]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}
window.gateCloseFeedback = gateCloseFeedback;

// The answer clicked against the gate's recommendation (#213): the opposite one asks once
// ("The supervisor recommends Stop the run. Merge anyway?"); resolves true to send it.
// answer: true / false (Approve / Reject) or a choice id. gateAgainstRecommendation says, without
// waiting, whether it asks: the screens send any other answer at once, as before.
// #438: the recommendation is the gate's shape's (gateShapeOf), the brief's on an older record
function gateAgainstRecommendation(g, answer) {
  const rec = g ? gateShapeOf(g).recommend : null;
  return !!rec?.key && gateKeyOf(answer) !== rec.key;
}
window.gateAgainstRecommendation = gateAgainstRecommendation;
async function confirmGateAnswer(g, answer) {
  if (!gateAgainstRecommendation(g, answer)) return true;
  const shape = gateShapeOf(g);
  const key = gateKeyOf(answer);
  const clicked = gateAnswers(g).find((a) => a.key === key)?.label || key;
  const params = { answer: shape.options.find((o) => o.key === shape.recommend.key)?.label || shape.recommend.key, reason: shape.recommend.reason, clicked };
  const rec = { reason: shape.recommend.reason };
  const sup = g.brief?.recommendation?.source === 'supervisor';
  const text = rec.reason ? t(sup ? 'gate_panel.supervisor_recommends_reason' : 'gate_panel.workflow_recommends_reason', params) : t(sup ? 'gate_panel.supervisor_recommends' : 'gate_panel.workflow_recommends', params);
  return confirmDialog(`${clicked}?`, text, clicked);
}
window.confirmGateAnswer = confirmGateAnswer;

// The test writer's E2E scenarios (#143), for the Dev/QA at a gate that tries the change: the
// counts, then one row per scenario (status pill, name, the reason of a failed or skipped one),
// each expanding to its Given/When/Then and its screenshots (read by mountGateScenarios). Before
// the test step ran (developer_check's first visits) it says when they come. '' when no step
// output has `scenarios` and the gate's message does not mention them (a workflow without E2E).
const SCENARIO_PILL = { passed: 'pill-success', failed: 'pill-failed', skipped: 'pill-cancelled', pending: 'pill-idle' };
// pending (#199): written and checked by the run, run at release by the E2E release workflow
const scenarioLabel = (k) => ({ passed: t('gate_panel.scenario_passed'), failed: t('gate_panel.scenario_failed'), skipped: t('gate_panel.scenario_skipped'), pending: t('gate_panel.scenario_pending') })[k] || k;
function gateScenariosHtml(runId, g = {}) {
  const out = lastOutput(runId, (o) => Array.isArray(o.scenarios));
  const head = (extra) => `<div class="gate-scenarios-head"><b>${t('gate_panel.e2e_scenarios')}</b> <span class="muted small">${t('gate_panel.for_the_dev_qa')}</span>${extra}</div>`;
  if (!out) {
    const expected = /E2E scenarios/.test(String(g.message || ''));
    return expected ?`<div class="gate-scenarios">${head('')}<p class="muted small">${t('gate_panel.none_yet_the_test_writer_writes')}</p></div>` : '';
  }
  const list = out.scenarios.filter((s) => s && typeof s === 'object' && s.name);
  const note = out.e2e_note ? `<p class="muted small gate-scenarios-note" title="${esc(out.e2e_note)}">${esc(out.e2e_note)}</p>` : '';
  if (!list.length) return `<div class="gate-scenarios">${head('')}<p class="muted small">${t('gate_panel.no_scenario_for_this_change')}</p>${note}</div>`;
  const count = (k) => list.filter((s) => s.status === k).length;
  const counts = Object.keys(SCENARIO_PILL).filter(count).map((k) => `<span class="pill ${SCENARIO_PILL[k]}">${count(k)} ${scenarioLabel(k)}</span>`).join(' ');
  const runDir = state.runs.get(runId)?.events?.find((e) => e.type === 'workflow.started')?.run_dir || '';
  const file = (p) => (/^([a-zA-Z]:)?[\\/]/.test(p) || !runDir ? p : `${runDir.replace(/[\\/]+$/, '')}/${p}`);
  const step = (t) => {
    const m = /^(Given|When|Then|And|But)\b\s*(.*)$/i.exec(String(t).trim());
    return `<li>${m ? `<b>${esc(m[1])}</b> ${esc(m[2])}` : esc(t)}</li>`;
  };
  const rows = list.map((s) => {
    const status = SCENARIO_PILL[s.status] ? s.status : 'skipped';
    const shots = (Array.isArray(s.screenshots) ? s.screenshots : []).map((p) => String(typeof p === 'object' && p ? p.path : p || '')).filter(Boolean);
    const imgs = shots.length ? `<div class="gate-scenario-shots">${shots.map((p) => `<img ${window.ImageViewer?.THUMB || 'tabindex="0"'} alt="${esc(`${s.name}: ${p.split('/').pop()}`)}" data-gate-shot="${esc(file(p))}" data-gate-scenario="${esc(s.name)}" />`).join('')}</div>` : '';
    const key = `${runId}\n${s.feature || ''}\n${s.name}`;
    return `<details class="gate-scenario st-${status}" data-scenario-key="${esc(key)}"${openScenarios.has(key) ? ' open' : ''}><summary><span class="pill ${SCENARIO_PILL[status]}">${scenarioLabel(status)}</span>
      <span class="gate-scenario-name" title="${esc(s.feature ? `${s.name} (${s.feature})` : s.name)}">${esc(s.name)}</span>${s.reason ? `<span class="muted small gate-scenario-reason" title="${esc(s.reason)}">${esc(s.reason)}</span>` : ''}${shots.length ? `<span class="badge">${t('gate_panel.screenshots_count', { count: shots.length })}</span>` : ''}</summary>
      <ol class="gate-scenario-steps">${(s.steps || []).map(step).join('')}</ol>${s.feature ? `<div class="muted small" title="${esc(s.feature)}">${esc(s.feature)}</div>` : ''}${imgs}</details>`;
  }).join('');
  return `<div class="gate-scenarios">${head(` ${counts}`)}${rows}${note}</div>`;
}
// also the run's summary (views/run/), where a workflow without a merge approval shows them
window.gateScenariosHtml = gateScenariosHtml;

// The scenarios' screenshots in root (gateScenariosHtml): read once found (artifacts:read), each
// opening the image viewer with the other screenshots of its scenario; a missing file says so.
const scenarioShots = new Map(); // file -> data URL
const openScenarios = new Set(); // the expanded ones (data-scenario-key), kept when a gate is drawn again
function mountGateScenarios(root) {
  root.querySelectorAll('details[data-scenario-key]').forEach((d) => {
    d.ontoggle = () => (d.open ? openScenarios.add(d.dataset.scenarioKey) : openScenarios.delete(d.dataset.scenarioKey));
  });
  root.querySelectorAll('img[data-gate-shot]').forEach(async (img) => {
    const box = img.closest('.gate-scenario-shots');
    if (box && !box.onclick) {
      const open = (el) => {
        const all = [...box.querySelectorAll('img[data-gate-shot]')];
        // every screenshot of the scenario, one item each (#182)
        const title = t('gate_panel.scenario_title', { name: el.dataset.gateScenario });
        ImageViewer.open({ title, items: all.map((i) => ({ title, images: [{ file: i.dataset.gateShot, src: i.getAttribute('src') || undefined, label: i.alt }] })), index: all.indexOf(el) });
      };
      box.onclick = (e) => { const el = e.target.closest('img[data-gate-shot]'); if (el) open(el); };
      box.onkeydown = (e) => { const el = e.target.closest('img[data-gate-shot]'); if (el && e.key === 'Enter') open(el); };
    }
    if (img.getAttribute('src')) return;
    let src = scenarioShots.get(img.dataset.gateShot);
    if (!src) {
      try { src = (await api.readArtifact(img.dataset.gateShot))?.image || null; } catch { src = null; }
      if (src) scenarioShots.set(img.dataset.gateShot, src);
    }
    // a missing file: the image stays hidden (a later mount retries it) behind a line that says so
    const missing = img.nextElementSibling?.classList.contains('gate-scenario-missing') ? img.nextElementSibling : null;
    img.hidden = !src;
    if (src) { img.src = src; missing?.remove(); } else if (!missing) {
      img.after(Object.assign(document.createElement('span'), { className: 'muted small gate-scenario-missing', textContent: t('gate_panel.screenshot_not_found', { file: img.dataset.gateShot.split(/[\\/]/).pop() }), title: img.dataset.gateShot }));
    }
  });
}
window.mountGateScenarios = mountGateScenarios;

// A gate's choices (Run screen, run chat, Write & Review chat). A gate with save_to_issue in a run
// about an issue (#125) also offers "Accept and save to issue #n", right after the choice it
// answers: the same choice with intent save_to_issue (the Save to issue preview opens when the run ends).
function gateChoices(gate) {
  // #30: label_key read in the interface language, as gateAnswers does
  const choices = gate.choices?.map((c) => (c.label_key ? { ...c, label: t(c.label_key, c.label_params) } : c)) || [{ id: true, label: gate.approve?.label || t('common.approve') }, { id: false, label: gate.reject?.label || t('gate_panel.reject') }];
  const save = gate.save_to_issue;
  const at = save?.issue ? choices.findIndex((c) => String(c.id) === String(save.choice)) : -1;
  if (at < 0) return choices;
  const extra = {
    id: save.choice, intent: 'save_to_issue', label: t('gate_panel.accept_and_save_to_issue_number', { number: save.issue.number }),
    title: t('gate_panel.accepts_the_document_then_previews_the', { number: save.issue.number }),
  };
  return [...choices.slice(0, at + 1), extra, ...choices.slice(at + 1)];
}

// What a gate offers besides its answers (Run screen and run chat); none of them answers it:
// Run locally (#70: `local_preview` on the gate, the project's or workflow's command in the run's
// worktree, stopped when the gate is answered), the worktree's folder, a terminal there and its diff
// (`diff_base` on the gate).
// g: the approval.requested event (local_preview, run_app, work_dir, diff_base) or a run chat gate (localPreview, runApp, workDir, diffBase).
// Run App (#108) shows on every gate with `local_preview: true`, configured or not: without a
// config it opens a setup prefilled from the worktree. Its state (running / stopped / failed),
// Stop, the terminal toggle and Open URL are painted by paintGateApps from the run's events.
function gateToolsHtml(g, { previewOnly = false, disabled = false, runId = g.run_id || g.runId || '' } = {}) {
  const lp = g.local_preview || g.localPreview || null;
  const dir = g.work_dir || g.workDir || null;
  const base = dir ? g.diff_base || g.diffBase || null : null;
  if (!lp && !dir) return '';
  const off = disabled ? ' disabled' : '';
  const how = lp ? `${lp.install ? t('gate_panel.install_then', { install: lp.install }) : ''}${lp.command}` : '';
  const runApp = !!lp || (!!(g.run_app || g.runApp) && !!dir);
  if (previewOnly && !runApp) return '';
  function previewControls() {
    return `<button type="button" class="btn sm" data-gate-tool="preview" title="${esc(lp ? t('gate_panel.how_in_dir_runs_in_simulation', { how, dir }) : t('gate_panel.asks_once_the_command_the_repository'))}"${off}>${esc(runAppLabel(lp))}</button>
    <span class="gate-app-state" data-gate-app-state></span>
    <button type="button" class="btn sm ghost hidden" data-gate-tool="stop" title="${t('gate_panel.stop_this_run_s_app')}"${off}>${t('gate_panel.stop')}</button>
    <button type="button" class="btn sm ghost hidden" data-gate-tool="app-term" title="${t('gate_panel.show_or_hide_the_app_s')}"${off}>${t('gate_panel.terminal')}</button>
    <a class="small${lp?.url ? '' : ' hidden'}" data-gate-app-url href="${esc(lp?.url || '#')}" target="_blank" rel="noopener">${t('gate_panel.open')} ${esc(lp?.url || t('gate_panel.url'))}</a>
    ${previewOnly ? '' : `<label class="muted small" title="${t('gate_panel.the_copy_uses_your_real_workspace')}"><input type="checkbox" data-gate-real${off}> ${t('gate_panel.real_workspace')}</label>`}`;
  }
  const run = runApp ? previewControls() : '';
  const open = !previewOnly && dir ? `<button type="button" class="btn sm ghost" data-gate-tool="folder" title="${esc(dir)}"${off}>${t('gate_panel.open_the_worktree')}</button>
    <button type="button" class="btn sm ghost" data-gate-tool="shell" title="${t('gate_panel.a_terminal_in_dir', { dir: esc(dir) })}"${off}>${t('gate_panel.terminal_there')}</button>` : '';
  const diff = !previewOnly && base ? `<button type="button" class="btn sm ghost" data-gate-tool="diff" title="${esc(t('gate_panel.review_the_branch_s_changes_since', { base, base2: base }))}"${off}>${t('gate_panel.show_the_diff')}</button>` : '';
  const more = runApp ? '<div class="gate-app-error error small hidden" data-gate-app-error></div><div class="gate-app-setup hidden" data-gate-setup></div>' : '';
  return `<div class="row gate-tools" data-dir="${esc(dir || '')}" data-approval="${esc(g.approval_id || g.approvalId)}" data-run="${esc(runId)}">${run}${diff}${open}${more}</div>`;
}

const runAppLabel = (lp) => (lp?.command ? t('gate_panel.run_app_command', { command: lp.command }) : t('gate_panel.run_app_setup'));

// Run App's state on every gate shown (Run screen, run chat): the run view's `preview`, kept from
// local_preview.started / .stopped and from a start that failed (e.g. the port already in use).
function paintGateApps() {
  document.querySelectorAll('.gate-tools[data-run]').forEach((box) => {
    const st = box.querySelector('[data-gate-app-state]');
    if (!st) return;
    const p = state.runs.get(box.dataset.run)?.preview || null;
    const status = p && (!p.approval || p.approval === box.dataset.approval) ? p.status : null;
    st.className = `gate-app-state${status ? ` st-${status}` : ''}`;
    st.textContent = { running: t('gate_panel.app_running'), stopped: t('gate_panel.app_stopped'), failed: t('gate_panel.app_failed') }[status] || '';
    st.title = p?.command || '';
    box.querySelector('[data-gate-tool="stop"]')?.classList.toggle('hidden', status !== 'running');
    box.querySelector('[data-gate-tool="app-term"]')?.classList.toggle('hidden', !status || !dock.tabs.some((t) => t.key === `preview:${box.dataset.run}:${box.dataset.approval}`));
    const link = box.querySelector('[data-gate-app-url]');
    if (link && p?.url && status) { link.href = p.url; link.textContent = t('gate_panel.open_url', { url: p.url }); link.classList.remove('hidden'); }
    const err = box.querySelector('[data-gate-app-error]');
    if (err) { err.textContent = status === 'failed' ? p.error || '' : ''; err.classList.toggle('hidden', !(status === 'failed' && p.error)); }
  });
}
window.paintGateApps = paintGateApps;
Actions.register('paintGateApps', paintGateApps); // #245: the frame repaints them on local_preview events (app.js)

function setRunPreview(runId, preview) {
  const v = state.runs.get(runId);
  if (v) v.preview = preview;
  paintGateApps();
}

// The commands of a config as the confirmation shows them: `npm ci` + `npm start` (in apps/web)
const runAppCommandHtml = (c) => `${c.install ? `<code>${esc(c.install)}</code> + ` : ''}<code>${esc(c.command)}</code>${c.cwd ? t('gate_panel.in_folder', { folder: `<code>${esc(c.cwd)}</code>` }) : ''}`;

// Run App's one-click confirmation (#115), a popover over the gate (never above its choices): a
// declared command (the repository's .craftorio/local-preview.yaml or the workflow's) the owner has
// not confirmed for this project yet, or changed since; or one detected from the worktree
// (localPreview:info → suggestConfig in packages/engine/domains/local/local-preview.js), saved as the project's Local preview
// on Run. A monorepo's apps: the owner picks one (stored as cwd). Everything that will run is shown
// in full, the env variables too, and a command the repository declares is marked (#481, SEC-22):
// a branch can change it, so it is never confirmed blind.
function runAppConfirmHtml(info, cfg) {
  const apps = info.suggestion?.apps || [];
  const pick = apps.length > 1 ? `<label class="small">${t('gate_panel.app')} <select data-setup-app>${apps.map((a, i) => `<option value="${i}"${a.cwd === cfg.cwd ? ' selected' : ''}>${esc(a.cwd)}</option>`).join('')}</select></label>` : '';
  const from = info.config ? info.from : cfg.from;
  const source = info.config ? info.source || '' : 'detected';
  const sourceLabel = { repo: t('gate_panel.source_repo'), project: t('gate_panel.source_project'), workflow: t('gate_panel.source_workflow') }[source] || t('gate_panel.source_detected');
  const badge = `<span class="badge${source === 'repo' ? ' warn' : ''}" data-testid="run-app-confirm-source" data-source="${esc(source)}">${sourceLabel}</span>`;
  const lead = info.changed ? `<div class="small gate-app-changed">${t('gate_panel.the_declared_run_command_changed_since')}</div>` : '';
  const saved = !info.config && info.project ? t('gate_panel.saved_as_local_preview_of', { name: esc(info.project.name) }) : '';
  const install = cfg.install ? `<div>${runAppInstallHtml(info)}</div>` : '';
  const vars = Object.entries(cfg.env || {});
  const line = (label, body) => `<div><span class="muted">${label}</span> ${body}</div>`;
  const what = `<div class="gate-app-what small">${cfg.install ? line(t('gate_panel.install_label'), `<code data-testid="run-app-confirm-install">${esc(cfg.install)}</code>`) : ''}${line(t('gate_panel.command_label'), `<code data-testid="run-app-confirm-command">${esc(cfg.command)}</code>`)}${vars.length ? line(t('gate_panel.with_env'), vars.map(([k, v]) => `<code data-testid="run-app-confirm-env">${esc(k)}=${esc(v)}</code>`).join(' ')) : ''}</div>`;
  const run = !info.config && info.project ? t('gate_panel.save_as_this_project_s_run') : t('gate_panel.run');
  return `<div class="gate-app-confirm" data-testid="run-app-confirm">${lead}<div>${badge}</div><div>${t('gate_panel.run_with_cfg_value', { cfg: runAppCommandHtml(cfg), value: from ? ` <span class="muted small">${t('gate_panel.from_from', { from: esc(from) })}</span>` : '' })}</div>${what}${pick}${install}
    <div class="muted small">${t('gate_panel.it_runs_this_repository_s_command')}${saved}</div>
    <div class="row"><button type="button" class="btn sm primary" data-gate-tool="app-run">${run}</button><button type="button" class="btn sm ghost" data-gate-tool="app-edit">${t('gate_panel.edit')}</button><button type="button" class="btn sm ghost" data-gate-tool="app-cancel">${t('common.cancel')}</button></div></div>`;
}

// Whether the install step runs in this worktree now (#119, localPreview:info's install): a badge and why.
function runAppInstallHtml(info) {
  const s = info.install;
  if (!s || s.state === 'none') return '';
  const [head, ...why] = String(s.text).split(': ');
  return `<span class="badge${s.state === 'will-run' ? ' warn' : ''}">${s.state === 'will-run' ? t('gate_panel.install_will_run') : t('gate_panel.install_skipped')}</span> <span class="muted small">${esc(why.join(': ') || head)}</span>`;
}

// Run App's fields (Edit, or nothing found): install / command / URL / folder, saved as the
// project's Local preview and optionally written to the repository's .craftorio/local-preview.yaml.
function runAppSetupHtml(info, cfg = {}) {
  const input = (k, label, ph, hint = '') => `<label class="small">${label}<input data-setup="${k}" value="${esc(cfg[k] || '')}" placeholder="${esc(ph)}" spellcheck="false">${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;
  const found = cfg.from ? t('gate_panel.from_source', { from: esc(cfg.from) }) : info.suggestion || info.config ? '' : t('gate_panel.nothing_found_in_the_worktree');
  return `<div class="muted small">${found} ${info.project ? t('gate_panel.saving_makes_it_the_run_app_of', { name: esc(info.project.name) }) : t('gate_panel.this_run_has_no_project_it')}</div>
    ${input('install', t('gate_panel.install_label'), t('gate_panel.install_placeholder'), runAppInstallHtml(info))}
    ${input('command', t('gate_panel.command_label'), 'npm start')}
    ${input('url', t('gate_panel.url_label'), 'http://localhost:3000')}
    ${input('cwd', t('gate_panel.folder_label'), 'apps/web')}
    ${info.project ? `<label class="small gate-app-check"><input type="checkbox" data-setup-repo> ${t('gate_panel.also_write_it_to')} <code>${t('gate_panel.craftorio_local_preview_yaml')}</code> ${t('gate_panel.a_change_you_commit')}</label>` : ''}
    <div class="row"><button type="button" class="btn sm primary" data-gate-tool="app-save">${info.project ? t('gate_panel.save_as_this_project_s_run') : t('gate_panel.run')}</button><button type="button" class="btn sm ghost" data-gate-tool="app-cancel">${t('common.cancel')}</button></div>`;
}

// After Save (#119): said once, so the owner knows what the next Run App does.
const runAppSavedToast = (cfg) => showToast(t('gate_panel.saved_as_this_project_s_run'), t('gate_panel.next_time_run_app_starts_command', { command: cfg.command }));

// Shows the popover in one of its two forms; Esc closes it.
function showRunAppSetup(setup, info, cfg, mode) {
  setup._info = info;
  setup._cfg = cfg;
  setup.dataset.mode = mode;
  setup.dataset.project = info?.project?.id || '';
  setup.innerHTML = mode === 'confirm' ? runAppConfirmHtml(info, cfg) : runAppSetupHtml(info, cfg);
  setup.classList.remove('hidden');
  if (setup.closest?.('.run-validation')) setup.scrollIntoView({ block: 'nearest' });
  const app = setup.querySelector('[data-setup-app]');
  if (app) app.onchange = () => showRunAppSetup(setup, info, info.suggestion.apps[+app.value], 'confirm');
  setup.onkeydown = (ev) => { if (ev.key === 'Escape') { setup.classList.add('hidden'); setup.closest('.gate-tools')?.querySelector('[data-gate-tool="preview"]')?.focus({ preventScroll: true }); } };
  (setup.querySelector(mode === 'confirm' ? '[data-gate-tool="app-run"]' : '[data-setup="command"]'))?.focus({ preventScroll: true });
}

// confirm: the owner clicked Run on the confirmation of a command not confirmed for the project yet
async function startRunApp(box, runId, approval, config = null, confirm = false) {
  const real = !!box.querySelector('[data-gate-real]')?.checked;
  if (real && !(await confirmDialog(t('gate_panel.run_on_your_real_workspace'), t('gate_panel.the_local_copy_will_use_your'), t('gate_panel.run_on_it')))) return;
  try {
    await openTerminal({ kind: 'preview', runId, sessionId: approval, label: t('gate_panel.run_app'), open: (cols, rows) => api.startLocalPreview(runId, approval, real, cols, rows, config, confirm) });
  } catch (err) {
    setRunPreview(runId, { status: 'failed', approval, error: errMsg(err) });
    throw err;
  }
  paintGateApps();
}

function toggleGateTerminal(runId, approval) {
  const tab = dock.tabs.find((t) => t.key === `preview:${runId}:${approval}`);
  if (!tab) { showToast(t('gate_panel.no_terminal'), t('gate_panel.run_app_has_not_started_here')); return; }
  const shown = !$('#term-dock').classList.contains('hidden') && !dock.collapsed && dock.active === tab;
  if (shown) setDockCollapsed(true);
  else { showDock(); activateTab(tab); }
}

function openWorktreeTerminal(runId, dir) {
  return openTerminal({ kind: 'shell', runId, sessionId: dir, label: t('gate_panel.worktree'), open: (cols, rows) => api.termOpen({ kind: 'shell', folder: dir, cols, rows }) });
}

async function onGateTool(e, runId) {
  const b = e.target.closest('[data-gate-tool]');
  const box = b?.closest('.gate-tools');
  if (!box || b.disabled) return;
  const { dir, approval } = box.dataset;
  const setup = box.querySelector('[data-gate-setup]');
  try {
    if (b.dataset.gateTool === 'folder') await api.openPath(dir);
    else if (b.dataset.gateTool === 'shell') {
      await openWorktreeTerminal(runId, dir);
    } else if (b.dataset.gateTool === 'diff') {
      DiffViewer.open({ runId, approvalId: approval });
    } else if (b.dataset.gateTool === 'stop') {
      if (!await api.stopLocalPreview(runId)) showToast(t('gate_panel.no_local_preview'), t('gate_panel.this_run_has_no_local_preview'));
    } else if (b.dataset.gateTool === 'app-term') {
      toggleGateTerminal(runId, approval);
    } else if (b.dataset.gateTool === 'app-cancel') {
      setup?.classList.add('hidden');
    } else if (b.dataset.gateTool === 'app-edit') {
      showRunAppSetup(setup, setup._info || {}, setup._cfg || {}, 'edit');
    } else if (b.dataset.gateTool === 'app-run') {
      const info = setup._info || {};
      const cfg = setup._cfg;
      setup.classList.add('hidden');
      // a declared command: confirmed for the project; a detected one: saved as its Local preview
      if (info.config) { await startRunApp(box, runId, approval, null, true); return; }
      const { from, apps, ...clean } = cfg;
      if (setup.dataset.project) { await api.saveLocalPreview(runId, approval, clean, false); runAppSavedToast(clean); }
      const run = box.querySelector('[data-gate-tool="preview"]');
      if (run) run.textContent = runAppLabel(clean);
      await startRunApp(box, runId, approval, setup.dataset.project ? null : clean, true);
    } else if (b.dataset.gateTool === 'app-save') {
      const val = (k) => setup.querySelector(`[data-setup="${k}"]`)?.value.trim() || '';
      const cfg = { install: val('install') || null, command: val('command'), url: val('url') || null, cwd: val('cwd') || null, env: setup._cfg?.env };
      if (!cfg.command) { showToast(t('gate_panel.write_the_command_first'), t('gate_panel.run_app_runs_that_command_in')); setup.querySelector('[data-setup="command"]')?.focus({ preventScroll: true }); return; }
      const writeRepo = !!setup.querySelector('[data-setup-repo]')?.checked;
      if (setup.dataset.project) {
        const saved = await api.saveLocalPreview(runId, approval, cfg, writeRepo);
        if (saved?.file) showToast(t('gate_panel.wrote_the_run_command'), t('gate_panel.file_commit_it_so_everyone_gets', { file: saved.file }));
        else runAppSavedToast(cfg);
      }
      setup.classList.add('hidden');
      const run = box.querySelector('[data-gate-tool="preview"]');
      if (run) run.textContent = runAppLabel(cfg);
      // saved: the service reads the project's config; no project: this time only
      await startRunApp(box, runId, approval, setup.dataset.project ? null : cfg, true);
    } else if (b.dataset.gateTool === 'preview') {
      const info = (await api.localPreviewInfo(runId, approval)) || {};
      if (info.repoError) showToast(t('gate_panel.could_not_read_the_run_command'), info.repoError);
      if (info.config && info.confirmed) {
        b.textContent = runAppLabel(info.config);
        await startRunApp(box, runId, approval);
        return;
      }
      // asks once: a declared command not confirmed yet (or changed), a detected one, else the fields
      const cfg = info.config || info.suggestion;
      showRunAppSetup(setup, info, cfg || {}, cfg ? 'confirm' : 'edit');
    }
  } catch (err) {
    showToast(t('gate_panel.could_not_do_it'), errMsg(err));
  }
}
