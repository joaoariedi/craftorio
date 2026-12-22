/* global api, errMsg, esc, state, t */
// @ts-check
// #607: the import's end, and the project made active. window.ProjectImportSummary({ answers, costs, cur, docs,
// icon, picks, project, screens, title, workflows }) gives the import, over its state:
// - html(): #720: no review of the answers (every question had its own screen): "Everything is answered", or the
//   questions not seen yet (cur().seen, saved with the picks; a reading that came late, one an answer made appear), one import-unanswered each that opens
//   it and comes back here; #582: one import-project-rule-conflict per rule of the project's AI instructions against the
//   answer about how changes land, with its file:line; what the analyses may cost (project-import-costs.js) and
//   import-activate, the refusal of a project that could not be activated above it (import-activate-error, role=alert;
//   #721: data-lost="true" when the engine was not reached, said as such, no raw error); #773: disabled while a tool is
//   missing (import-activate-blocked says so; the list above it has the install and Check again);
// - pending(): whether questions are left unanswered (the Oracle beside the end then says so, never "every question is answered");
// - onClick(act, btn) / onInput(e) / onKey(e): the end's own fields (the default workflow of an invalid manifest):
//   'draw' (the screen drawn again), true (handled, nothing to draw) or false;
// - patch(): the project's settings with the answers (ImportRules.toSettings: only what exists for the project), over what
//   its record has (updateProject replaces runDefaults, workflowInputs and workflowKinds whole); #582/#720: the test and
//   check commands found (in the files, else in the docs; none in the record) are saved too;
// - activate(): the settings saved (api.updateProject), a project of today's answers marked as given (its wizard saved on
//   summary with picks.answered: its record is already finished, so only that mark ends the Projects card's offer of
//   the questions, projects.js questionsOffered), then the project active (api.finishOnboarding); rejects with the
//   engine's reason, and can be called again. Once active, the analyses import-summary-cost priced start in the background
//   (api.analyzeOnboarding: the project map and the Oracle's turn on the ways of working; the progress tray follows them, #600
//   adds the rest of the deep analysis): a refusal is a toast, the project stays active. A new project has nothing to read.
// Uses app.js globals (api, errMsg, esc, state, t), window.ImportRules, window.Platforms and window.Select.

(function () {
  const K = 'project_import.';
  const COMMANDS = ['check_command', 'test_command'];
  const TESTS_WHERE = 'tests_where';

  /** @param {{ answers: any, costs: any, cur: () => any, docs: any, screens: any, icon: (name: string) => string, picks: () => Record<string, any>, project: () => any, title: (text: string) => string, workflows: any }} deps */
  window.ProjectImportSummary = function ({ answers, costs, cur, docs, screens, icon, picks, project, title, workflows }) {
    const R = window.ImportRules;
    const docsFacts = (/** @type {string} */ key) => screens.docsFacts(cur().onboarding, key);
    const testFact = (/** @type {string} */ key) => cur().onboarding?.readings?.tests?.facts?.find((/** @type {any} */ f) => f.key === key);
    const invalidDefault = () => cur().manifest?.preferenceErrors?.some((/** @type {string} */ error) => /\.ya?ml:\s+default\b/.test(error));

    // ---- the end ------------------------------------------------------------------------------------------------------

    // #582: a command found in the files, else the one the README or AGENTS.md gives, is saved as found
    const saidCommand = (/** @type {string} */ key) => docsFacts(key)[0] || null;
    const fileCommand = (/** @type {string} */ key) => cur().hints?.runDefaults?.[key] || testFact(key)?.value || '';
    const foundCommand = (/** @type {string} */ key) => fileCommand(key) || saidCommand(key)?.value || '';

    // #582: the rules of the project's AI instructions against the answer about how changes land, shown here so the
    // person decides (never found out in the middle of a run); the rule is the project's text, never obeyed
    function ruleConflicts(/** @type {any} */ r) {
      const mode = R.modeOfChanges(answers.value('changes', r));
      const rules = docsFacts('ai_rule').filter((/** @type {any} */ f) => Array.isArray(f.against) && f.against.includes(mode));
      if (!rules.length) return '';
      const items = rules.map((/** @type {any} */ f) => `<li class="pi-rule" data-testid="import-project-rule-conflict">${icon('alert')}
            <span class="text-cut" title="${esc(String(f.value || ''))}">${esc(String(f.value || ''))}</span><code>${esc(String(f.where || ''))}</code></li>`).join('');
      return `<div class="pi-note warn pi-rules"><strong>${esc(t(`${K}rule_conflict_title`))}</strong><p class="muted small">${esc(t(`${K}rule_conflict_text`))}</p><ul class="pi-orders">${items}</ul></div>`;
    }

    const setOf = (/** @type {any} */ r) => workflows.set({
      ci: r.facts.ci, e2e: r.facts.tests === 'unit+e2e', mode: R.modeOfChanges(answers.value('changes', r)), order: answers.value('test_order', r), release: answers.value('release', r),
    });

    // #723: an invalid default flags that value only: every valid workflow the manifest declares stays a choice (one
    // named without a file, e.g. a workspace workflow, is not among the repository's files), else the project's set
    const defaultChoices = (/** @type {any} */ set) => {
      const declared = (cur().manifest?.workflows || []).map((/** @type {any} */ workflow) => workflow?.name).filter(Boolean);
      return declared.length ? [...new Set(declared)] : set.workflows.map((/** @type {any} */ workflow) => workflow.name);
    };
    function defaultWorkflowPick(/** @type {any} */ r) {
      if (!invalidDefault()) return '';
      const set = setOf(r);
      const names = defaultChoices(set);
      const title = t(`${K}default_workflow_prompt`);
      return `<label class="pi-type"><span>${esc(title)}</span>${window.Select.markup('data-testid="import-default-workflow"', names, cur().defaultWorkflow || set.defaultWorkflow)}</label>`;
    }

    /** #720: the questions the person has not seen yet (tests_where with them when it is asked) @param {any} r @returns {string[]} */
    function unanswered(r) {
      const where = answers.testsWhere(r) !== null ? [TESTS_WHERE] : [];
      return [...answers.asked(r), ...where].filter((id) => !cur().seen.has(id));
    }
    const nameOf = (/** @type {string} */ id, /** @type {any} */ r) => String(id === TESTS_WHERE ? t(`${K}tests_where_title`) : r.view[id]?.title || id).replace(/`/g, '');

    function html() {
      const c = cur();
      const r = answers.read();
      const left = unanswered(r);
      const items = left.map((id) => `<li><button type="button" class="pi-unanswered" data-act="sum-change" data-key="${esc(id)}" data-testid="import-unanswered">
            <span class="text-cut">${esc(nameOf(id, r))}</span>${icon('chevron-right')}</button></li>`).join('');
      // #773: a tool still missing: Activate waits for something to change (an install, a tool found by Check again),
      // never offered as a retry that would fail the same way
      const blocked = c.onboarding?.status === 'blocked' && (c.onboarding.missingTools || []).length > 0;
      const list = left.length ? `<p class="pi-sum-filled" id="import-unanswered-title">${esc(t(`${K}end_unanswered`))}</p><ul class="pi-sums" aria-labelledby="import-unanswered-title">${items}</ul>` : '';
      // #721: Activate without the engine: it says the engine was not reached, not that the answers are saved
      const error = !c.activateError ? '' : c.activateLost
        ? `<div class="pi-note error" data-testid="import-activate-error" data-lost="true" role="alert"><strong>${esc(t(`${K}activate_lost`))}</strong><p>${esc(t(`${K}activate_lost_line`))}</p></div>`
        : `<div class="pi-note error" data-testid="import-activate-error" role="alert"><strong>${esc(t(`${K}activate_failed`))}</strong><p class="mono small">${esc(c.activateError)}</p></div>`;
      return `<div class="pi-summary">
          <div class="pi-sum-head">${title(t(`${K}${left.length ? 'end_title_unanswered' : 'end_title'}`))}</div>
          <div class="pi-sum-body">
            <div class="pi-sum-col">
              ${list}
              ${ruleConflicts(r)}${screens.notReady()}${screens.manifestIssues()}${defaultWorkflowPick(r)}
              <div id="import-cost">${costs.html()}</div>${error}${blocked ? `<p class="muted small" data-testid="import-activate-blocked">${esc(t(`${K}activate_blocked`))}</p>` : ''}
              <button type="button" class="btn primary pi-primary pi-activate" data-act="activate" data-testid="import-activate"${c.busy || blocked ? ' disabled' : ''}>${c.busy ? '<span class="spinner" aria-hidden="true"></span>' : ''}${esc(t(`${K}activate`))}</button>
            </div>
            <div id="import-question" class="pi-sum-oracle"></div>
          </div>
        </div>`;
    }

    // ---- the end's own fields -----------------------------------------------------------------------------------------------

    // an unanswered question opens with project-import.js's 'sum-change' (it comes back here): nothing of the end's own
    /** @returns {'draw' | boolean} */
    const onClick = () => false;

    /** @param {any} e @returns {'draw' | boolean} */
    function onInput(e) {
      const el = e.target;
      if (e.type !== 'change' || el?.dataset?.testid !== 'import-default-workflow') return false;
      cur().defaultWorkflow = String(el.value ?? '');
      return true;
    }

    /** @returns {'draw' | boolean} */
    const onKey = () => false;

    // ---- what is saved ------------------------------------------------------------------------------------------------------

    /** @param {any} record the project as saved now */
    function patch(record) {
      const c = cur();
      const r = answers.read();
      const all = Object.fromEntries(R.questions.map((/** @type {any} */ q) => [q.id, answers.value(q.id, r)]));
      const s = R.toSettings(all, r.facts);
      const mode = s.mode;
      const { tests_where: _where, ...run } = record.runDefaults || {};
      const { push_after_merge: _push, ...feature } = record.workflowInputs?.feature || {};
      const set = setOf(r);
      const docsPatch = docs.patch();
      const platform = window.Platforms?.projectPlatform?.({ platform: record.platform, repo: record.repo || c.model.repository })?.id;
      // #582: the command found (in the files, else in the docs) is saved as found; #720: no review shows it any more,
      // so the one the files give is saved too, not left to be read again at each run
      const found = Object.fromEntries(COMMANDS.filter((key) => !(key in c.commands) && !run[key] && foundCommand(key))
        .map((key) => [key, foundCommand(key)]));
      return {
        autoMerge: { ...(record.autoMerge || {}), ...c.manifest?.auto_merge, enabled: !!s.auto_merge?.enabled },
        productionBranch: s.releaseBranch,
        runDefaults: { ...run, ...found, ...c.commands, base_branch: s.baseBranch, mode, ...(answers.testsWhere(r) === 'ci' ? { tests_where: 'ci' } : {}) },
        workflowInputs: {
          ...(record.workflowInputs || {}),
          feature: {
            ...feature,
            ...(s.push_after_merge ? { push_after_merge: s.push_after_merge } : {}),
            test_order: answers.testOrder.toInput[all.test_order] || 'code_first',
            // no tests for now: a run goes on, said as not tested
            ...(all.test_order === 'without' ? { no_tests: 'continue' } : {}),
          },
        },
        ...set,
        ...(invalidDefault() && defaultChoices(set).includes(c.defaultWorkflow) ? { defaultWorkflow: c.defaultWorkflow } : {}),
        ...workflows.patch(record, set, mode),
        ...(c.kind ? { kind: c.kind } : {}),
        ...(s.ask_first ? { sensitivePaths: s.ask_first === 'marked' ? answers.sensitivePaths() : [] } : {}),
        ...(docsPatch ? { docs: docsPatch } : {}),
        ...(platform ? { platform } : {}),
        ...(c.workModel ? { workModel: c.workModel } : {}),
        // only the folder: nothing goes to its repository
        ...(all.source === 'folder' && r.facts.folder === 'with-remote' ? { repo: '' } : {}),
      };
    }

    async function activate() {
      const { idea, projectId, today } = cur();
      const somethingToRead = costs.canAnalyze();
      // #627: read again, a probe may have adjusted its commands since the questions opened
      const now = await Promise.resolve().then(() => api.listProjects()).catch(() => null);
      const record = (Array.isArray(now) && now.find((/** @type {any} */ p) => p.id === projectId)) || project() || {};
      await api.updateProject(projectId, patch(record));
      if (today) await api.saveOnboardingWizard({ projectId, step: 'summary', picks: { ...picks(), answered: true } });
      await api.finishOnboarding(projectId);
      // the screens that read the list see the project active at once
      const list = await Promise.resolve().then(() => api.listProjects()).catch(() => null);
      if (Array.isArray(list) && typeof state !== 'undefined') state.projects = list;
      const inBackground = (/** @type {() => any} */ call) => { Promise.resolve().then(call).catch((e) => window.showToast?.(t('onboarding.action_failed'), errMsg(e))); };
      if (somethingToRead) inBackground(() => api.analyzeOnboarding(projectId));
      // an idea written in the dialog before this import goes to the Inbox, as it did there
      if (idea) inBackground(() => api.createDiscoveryCard(projectId, idea.slice(0, 200), idea, 'idea'));
    }

    return { activate, html, onClick, onInput, onKey, patch, pending: () => unanswered(answers.read()).length > 0 };
  };
})();
