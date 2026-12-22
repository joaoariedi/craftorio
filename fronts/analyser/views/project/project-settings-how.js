/* global $, api, esc, state, t */
// @ts-check
// #608: Project Settings › How it works, the first section: what the project import asked (#607, #720), seen and changed
// later in the same words. project-settings.js draws the section (its #ps-how box), gives its draft and saves what it
// changes with the page's one updateProject; nothing is sent from here.
// - the rows: one project-how-row (a <button data-question="<question id>">) per question that exists for the project, in
//   the import's order (answers.order()), with project-how-label, project-how-value and project-how-reason: the
//   import's reason while the value is the recommended one, else whose it is (the person's, the repository's file, the
//   default); a Fix of another mode than Feature's is said on the row "changes";
// - the values are the page's: the parameters in force with the draft over them, the fields of General and Advanced and
//   the release pick (record()), over the answers the import kept (onboarding.picks.answers), which hold what no setting
//   does and the finer detail of one while it agrees (answers.inForce()). A value changed in another section shows here;
// - project-how-card: a row's click opens the import's own question (window.ProjectImportQuestions) in the section;
//   project-how-back (or another section) leaves it and changes nothing, the focus back on its row; its main button
//   writes the answer, and each other answer that moves with it, in the page's draft (commit, write);
// - project-how-changed: what the answers given here moved, one project-how-changed-item (data-question) each, "before →
//   after" and why (ImportRules.whatChanged; an option that stopped existing says so), shown before Save;
// - project-how-loading while the readings and the manifest are read, project-how-unread when one could not be; a choice
//   that only exists for what was read (ask first, where the tests run) keeps its row while the project has it saved
//   (withSaved());
// - a release style picked in another section says its other answers too (when a version goes out), over the ones kept
//   for the style before it (follow()); picked here, it leaves them, as every answer does with the person's others.
// The push (#573) is "no" unless the project or the repository's file says "yes", whatever the rules recommend.
// window.ProjectSettingsHow = { create(host), forget(), load(project, done) }: create gives one form's section
// ({ changes, click, close, destroy, paint, patch, refreshed, runDefaults, summary }); load reads the facts once per
// project, forget drops them. Uses app.js globals ($, api, esc, state, t), window.ImportRules, window.Icons and, made at
// the first drawing (their scripts load after this one), the import's modules.

(function () {
  const TESTS_WHERE = 'tests_where';
  // the answers said by a short value instead of the option's title: project_import.<question>_<option>_value
  const VALUES = [
    'ai_merge_see_first',
    'publisher_automation',
    'push_no',
    'push_yes',
    'tasks_local',
    'tasks_platform',
    'test_environment_branch',
    'test_environment_local',
  ];
  // the settings whose change the page's save bar already lists (the parameters' draft, the release pick, the field)
  const LISTED = ['production_branch', 'push', 'release', 'test_order'];
  // the settings that say all of their answer: no need to keep it with the import's
  const WHOLE = ['ask_first', 'production_branch', 'push', 'release', 'source', 'test_order', TESTS_WHERE, 'work_branch'];
  const KINDS = ['feature', 'fix'];

  const R = () => window.ImportRules;
  const prose = (/** @type {any} */ s) => window.Question.prose(s);
  const plain = (/** @type {any} */ s) => String(s ?? '').replace(/`/g, '');
  /** a field of the page's form @returns {any} */
  const field = (/** @type {string} */ selector) => $(selector);
  const typed = (/** @type {string} */ selector) => String(field(selector)?.value || '').trim();

  // ---- what is read of the project: once per project, kept across the form's redraws ----
  /** @type {{ id: string, done: boolean, failed: boolean, manifest: any, status: any } | null} */
  let reads = null;
  const forget = () => { reads = null; };
  /** @param {any} p @param {() => void} done called once everything was read, or could not be */
  async function load(p, done) {
    if (reads?.id === p.id) return;
    /** @type {NonNullable<typeof reads>} */
    const mine = { id: p.id, done: false, failed: false, manifest: null, status: null };
    reads = mine;
    const get = (/** @type {() => any} */ fn) => Promise.resolve().then(fn).catch(() => { mine.failed = true; return null; });
    // a project with no onboarding has no readings to ask for (the engine refuses it)
    const [status, manifest] = await Promise.all([
      p.onboarding ? get(() => api.onboardingStatus(p.id)) : null,
      p.folder ? get(() => api.projectManifest({ folder: p.folder })) : null,
    ]);
    if (reads !== mine) return;
    Object.assign(mine, { done: true, manifest: manifest || null, status: status || null });
    done();
  }

  /**
   * One form's section. host: what the page keeps and this section changes with it:
   * - p the record; ready() the workflows were read; hints() projectInputHints';
   * - value(kind, key) → { value, origin } of a parameter in force, the draft over it; mode(kind) the same for the mode;
   *   choose(kind, key, value) puts it in the draft (none when it is what the project has without it);
   * - release() / setRelease(value): the release style; releaseChosen() whether the project picked one;
   * - autoMerge() the saved one ({ enabled }) and autoMergeOrigin(); changed() draws the page again.
   * @param {any} host
   */
  function create(host) {
    const { p } = host;
    const saved = p.onboarding?.picks?.answers;
    /** what a release style says of the other questions @param {string | undefined} style @returns {Record<string, any>} */
    const saidBy = (style) => {
      const { release, ...more } = R().fromSettings({ release: style });
      return more;
    };
    // a project that never went through the questions: what its release style says of them
    const implied = () => (saved || window.OnboardingModel.IMPORT_STEPS.includes(p.onboarding?.step) || !host.releaseChosen() ? {} : saidBy(host.release()));
    const savedRelease = host.release();
    /** the release style the answers kept go with */
    let settled = savedRelease;
    /** the answers with the release style in force: one picked in another section since replaces what the last one said
     * @param {Record<string, any>} given */
    function follow(given) {
      if (host.release() === settled) return given;
      const before = saidBy(settled);
      return { ...Object.fromEntries(Object.entries(given).filter(([id, option]) => before[id] !== option)), ...saidBy(host.release()) };
    }
    /** @type {Record<string, any>} the answers kept, the import's and the ones given here */
    let kept = { ...implied(), ...saved };
    let first = { ...kept };
    /** @type {any} the state the import's modules read (project-import.js fresh()) */
    const cur = {
      answers: {}, corrections: p.onboarding?.picks?.corrections || {}, declaredMode: undefined, filling: false, hints: null, manifest: null,
      model: { repository: '' }, noAgent: false, notes: {}, onboarding: null, projectId: p.id, readsDone: true, returnTo: null, seen: new Set(),
      spentUsd: 0, viaFolder: p.onboarding?.picks?.viaFolder === true,
    };
    /** @type {any} */
    let parts = null;
    /** @type {any} the values in force, until the page changes */
    let cache = null;
    /** @type {{ id: string, before: any } | null} the open card and the values it opened over */
    let open = null;
    let painted = false;
    /** @type {Record<string, { option: string, text: string }>} the answers changed here, as they were */
    const touched = {};
    /** @type {Record<string, { after: string, before: string, text: string, note: string }>} the ones that moved with them */
    let moved = {};
    // what this section alone holds until Save
    /** @type {string[] | undefined} */
    let sensitive;
    /** @type {string | undefined} */
    let testsWhere;
    /** @type {string | undefined} */
    let mode;

    /** the import's modules over this section's state; null without the front that has them */
    function modules() {
      if (parts || !window.ProjectImportAnswers || !window.ProjectImportQuestions || !window.ProjectImportScreens) return parts;
      const none = () => null;
      const repos = window.ProjectImportRepos?.({ pickedProvider: () => '', platformById: none, repoUrl: () => '' });
      /** @type {any} */
      let answers = null;
      const screens = window.ProjectImportScreens?.({
        canNext: () => false, cur: () => cur, folder: null, nameTaken: () => false, newFolder: null, platformName: () => answers.platformName(),
        repos, shownName: () => p.name, stepsLeft: none, terminal: null,
      });
      answers = window.ProjectImportAnswers?.({ cur: () => cur, factsOf: screens.factsOf, project: () => p });
      const done = t('project_import.summary_done');
      const questions = window.ProjectImportQuestions?.({
        answers, cur: () => cur, goOn: commit, heading: { id: 'ps-how-title', level: 4 }, internalFacts: screens.internalFacts,
        mainButton: () => ({ label: done, labelOther: done }), place: '#ps-how-question', redraw: () => { if (open) drawQuestion(true); }, repos, said: screens.said,
      });
      parts = { answers, questions };
      return parts;
    }

    // ---- the values in force ------------------------------------------------------------------------------------

    /** the project's settings as they are on the page now, unsaved changes included */
    function record() {
      const hints = host.hints();
      // an empty field: the branch detected (the hints' run default, unless that is the one saved here and now emptied)
      const base = typed('#ps-base') || (p.runDefaults?.base_branch ? '' : hints?.runDefaults?.base_branch) || hints?.defaultBranch;
      const push = host.value('feature', 'push_after_merge');
      return {
        autoMerge: { enabled: !!field('#ps-auto-merge')?.checked },
        productionBranch: typed('#ps-production-branch') || base, // empty: one branch, the base (#588)
        repo: typed('#ps-repo'),
        runDefaults: {
          base_branch: base,
          mode: host.mode('feature').value,
          tests_where: testsWhere ?? p.runDefaults?.tests_where,
        },
        sensitivePaths: sensitive ?? p.sensitivePaths ?? [],
        workflowInputs: {
          feature: {
            no_tests: host.value('feature', 'no_tests').value,
            // #573: off until the person or the repository's file turns it on
            push_after_merge: ['project', 'repository'].includes(push.origin) ? push.value : 'no',
            test_order: host.value('feature', 'test_order').value,
          },
        },
        workflows: [{ name: 'release', variant: host.release() }],
      };
    }

    /** the readings, with what the saved settings prove: their rows stay, whatever was read */
    function withSaved(/** @type {any} */ status) {
      const readings = { ...status?.readings };
      // the sensitive paths saved stand for the ones read: they are what the card names and "marked" keeps
      if (p.sensitivePaths?.length) {
        const others = (readings.sensitive?.facts || []).filter((/** @type {any} */ f) => f?.key !== 'sensitive');
        const facts = p.sensitivePaths.map((/** @type {string} */ path) => ({ key: 'sensitive', path, value: 'found' }));
        readings.sensitive = { ...readings.sensitive, facts: [...facts, ...others], status: 'done' };
      }
      // last: of two facts with one key the first one is read (factsOf), the reading's own
      if (p.runDefaults?.tests_where === 'ci') readings.saved = { facts: [{ key: 'ci', value: 'pr+release' }], status: 'done' };
      return { ...status, readings };
    }

    const valueIn = (/** @type {string} */ id, /** @type {any} */ r) => (id === TESTS_WHERE ? parts.answers.testsWhere(r) : parts.answers.value(id, r));

    /** every choice of the project: { answers, r (the import's reading), ids, values (by the rules), shown (the settings') } */
    function now() {
      if (cache) return cache;
      const { answers } = modules();
      const settings = record();
      cur.declaredMode ??= settings.runDefaults.mode;
      Object.assign(cur, { hints: host.hints(), manifest: reads?.manifest || p.manifest || null, onboarding: withSaved(reads?.status) });
      const set = answers.inForce(settings, follow(kept));
      const r = answers.read();
      /** @type {string[]} */
      const ids = answers.order(r);
      const values = Object.fromEntries(ids.map((id) => [id, valueIn(id, r)]));
      // a setting the rules say does not exist here is still the one in force
      const lost = (/** @type {string} */ id) => R().known(set[id]) && (r.recs[id]?.unavailable || []).includes(set[id]);
      const shown = Object.fromEntries(ids.map((id) => [id, lost(id) ? set[id] : values[id]]));
      cache = { answers: cur.answers, ids, r, shown, values };
      return cache;
    }

    // ---- the words ----------------------------------------------------------------------------------------------

    const labelOf = (/** @type {string} */ id, /** @type {any} */ r) => r.view[id]?.short || parts.answers.text(`${id}_short`, r);

    /** an answer in the import's words (`code` pieces in backticks) */
    function textOf(/** @type {string} */ id, /** @type {string} */ option, /** @type {any} */ r) {
      if (parts.answers.branches.includes(id)) return `\`${option}\``;
      const base = `${id}_${option}`;
      if (VALUES.includes(base)) return parts.questions.formed(base, 'value', r);
      return r.view[id]?.options.find((/** @type {any} */ o) => o.id === option)?.label || parts.answers.text(`${base}_title`, r);
    }

    /** where a setting's value comes from: project | repository | detected | workflow (nobody chose it) */
    function originOf(/** @type {string} */ id) {
      /** @type {Record<string, () => string>} */
      const origins = {
        ai_merge: () => (!!field('#ps-auto-merge')?.checked === host.autoMerge().enabled ? host.autoMergeOrigin() : 'project'),
        ask_first: () => (sensitive || Array.isArray(p.sensitivePaths) ? 'project' : 'workflow'),
        changes: () => host.mode('feature').origin,
        production_branch: () => (typed('#ps-production-branch') ? 'project' : 'workflow'),
        push: () => host.value('feature', 'push_after_merge').origin,
        release: () => (host.releaseChosen() ? 'project' : 'workflow'),
        test_order: () => host.value('feature', 'test_order').origin,
        work_branch: () => (typed('#ps-base') ? 'project' : 'detected'),
      };
      return origins[id]?.() || 'project';
    }

    function reasonOf(/** @type {string} */ id, /** @type {string} */ option, /** @type {any} */ r) {
      const { answers } = parts;
      const rec = id === TESTS_WHERE ? { option: 'local', reason: answers.text('tests_where_why', r) } : answers.branches.includes(id) ? answers.suggested(id) : r.recs[id];
      if (option === rec.option) return rec.reason;
      const recommended = textOf(id, rec.option, r);
      const origin = originOf(id);
      if (origin === 'repository') return t('project_import.why_manifest');
      if (origin === 'detected') return t('project.how_why_detected', { recommended });
      return t(origin === 'workflow' ? 'project.how_why_default' : 'project.how_why_own', { recommended });
    }

    // beside "How you work": the usual name of it, and Fix when its own mode is another
    function besideChanges(/** @type {any} */ r) {
      const other = host.mode('fix').value;
      const differs = other && other !== host.mode('feature').value
        ? ` <span class="ps-how-beside">${prose(t('project.how_fix_differs', { value: textOf('changes', other, r) }))}</span>` : '';
      return ` <span class="ps-how-beside">${prose(R().wayOfWorking(r.facts, r.given))}</span>${differs}`;
    }

    // ---- the list -----------------------------------------------------------------------------------------------

    function rowHtml(/** @type {string} */ id, /** @type {any} */ n) {
      const option = n.shown[id];
      const warning = id === 'test_environment' ? parts.answers.warning(n.r) : '';
      const reason = warning || reasonOf(id, option, n.r);
      return `<li><button type="button" class="ps-how-row" data-ps-act="how-open" data-question="${esc(id)}" data-testid="project-how-row">
          <span class="ps-how-label" data-testid="project-how-label">${prose(labelOf(id, n.r))}</span>
          <span class="ps-how-main"><span class="ps-how-value" data-testid="project-how-value">${prose(textOf(id, option, n.r))}${id === 'changes' ? besideChanges(n.r) : ''}</span>
            <span class="ps-how-reason${warning ? ' is-warning' : ''}" data-testid="project-how-reason" title="${esc(plain(reason))}">${prose(reason)}</span></span>
          ${window.Icons.icon('chevron-right')}</button></li>`;
    }

    /** what the answers given here moved and still holds */
    const movedNow = (/** @type {any} */ n) => n.ids.filter((/** @type {string} */ id) => moved[id] && n.shown[id] === moved[id].after);
    function movedHtml(/** @type {any} */ n) {
      const items = movedNow(n).map((/** @type {string} */ id) => `<li data-testid="project-how-changed-item" data-question="${esc(id)}">
          <b>${prose(labelOf(id, n.r))}</b>: ${prose(moved[id].text)} → ${prose(textOf(id, n.shown[id], n.r))} <span class="muted">${prose(moved[id].note)}</span></li>`).join('');
      return items ? `<div class="ps-how-changed" data-testid="project-how-changed" role="status"><p>${esc(t('project.how_changed'))}</p><ul>${items}</ul></div>` : '';
    }

    const ready = () => host.ready() && reads?.id === p.id && reads?.done && !!modules();
    function listHtml() {
      if (!ready()) {
        if (reads?.done && host.ready()) return unreadHtml(); // the front with the import's questions is not here
        return `<p class="muted small" data-testid="project-how-loading" role="status"><span class="spinner" aria-hidden="true"></span> ${esc(t('project.how_loading'))}</p>`;
      }
      const n = now();
      return `${reads?.failed ? unreadHtml() : ''}${movedHtml(n)}<ul class="ps-how-rows">${n.ids.map((/** @type {string} */ id) => rowHtml(id, n)).join('')}</ul>`;
    }
    const unreadHtml = () => `<p class="ps-how-unread small" data-testid="project-how-unread" role="status">${window.Icons.icon('circle-alert')}<span>${esc(t('project.how_unread'))}</span></p>`;

    /** the rows drawn again; an open card stays as it is (the conversation with the Oracle, the list being filtered) */
    function paint() {
      painted = true;
      const box = field('#ps-how');
      if (box && !open) box.innerHTML = listHtml();
    }
    /** the page changed: the values are read again */
    function refreshed() { if (!open) cache = null; }

    // ---- the open card ------------------------------------------------------------------------------------------

    const drawQuestion = (/** @type {boolean} */ keep) => { if (open) parts.questions.mount(field('#ps-how-question'), open.id, { keep }); };
    function openCard(/** @type {string} */ id) {
      const box = field('#ps-how');
      if (!box || !ready()) return;
      open = { id, before: now() };
      delete cur.suggestedBranch;
      cur.noAgent = !!window.SetupModel?.noAgentReady(state.cliTools);
      box.innerHTML = `<div class="ps-how-card" data-testid="project-how-card">
          <button type="button" class="btn sm ghost btn-icon" data-ps-act="how-back" data-testid="project-how-back">${window.Icons.icon('arrow-left')}${esc(t('project.how_back'))}</button>
          <div id="ps-how-question"></div></div>`;
      drawQuestion(false);
      field('#ps-how-title')?.focus?.({ preventScroll: true });
      box.scrollIntoView?.({ block: 'nearest' });
    }

    /** the card left: nothing it was being told is kept */
    function close() {
      if (!open) return;
      parts.questions.unmount();
      open = null;
      cache = null;
      paint();
    }
    const focusRow = (/** @type {string} */ id) => field(`#ps-how [data-question="${id}"]`)?.focus?.();

    // ---- an answer given: the page's draft ------------------------------------------------------------------------

    /** @param {string} id @param {string} option */
    function write(id, option) {
      const put = (/** @type {string} */ selector, /** @type {string} */ value) => { const el = field(selector); if (el) el.value = value; };
      /** @type {Record<string, () => void>} */
      const writes = {
        ai_merge: () => {
          const on = option !== 'see_first';
          const el = field('#ps-auto-merge');
          if (el) el.checked = on;
          field('#ps-auto-merge-box')?.classList.toggle('hidden', !on);
        },
        ask_first: () => { sensitive = option === 'none' ? [] : parts.answers.sensitivePaths(); },
        changes: () => {
          const chosen = R().modeOfChanges(option);
          mode = chosen;
          for (const kind of KINDS) host.choose(kind, 'mode', chosen);
        },
        production_branch: () => put('#ps-production-branch', option),
        push: () => host.choose('feature', 'push_after_merge', option),
        release: () => host.setRelease(option),
        source: () => put('#ps-repo', option === 'folder' ? '' : p.repo || ''),
        test_order: () => {
          host.choose('feature', 'test_order', parts.answers.testOrder.toInput[option] || 'code_first');
          // no tests for now: a run goes on, said as not tested (as the import saves it)
          if (option === 'without') host.choose('feature', 'no_tests', 'continue');
          else if (open?.before.shown.test_order === 'without') host.choose('feature', 'no_tests', undefined);
        },
        tests_where: () => { testsWhere = option; },
        work_branch: () => put('#ps-base', option),
      };
      writes[id]?.();
    }

    /**
     * With no production branch set it is the base's, so it goes with the branch picked, unless that one is said to be the
     * test branch: production is then the branch it was, and has to be said.
     * @param {string} id @param {(q: string) => boolean} direct @param {any} before @returns {{ alone: boolean, said: boolean }}
     */
    function followBase(id, direct, before) {
      const r = parts.answers.read();
      const alone = !typed('#ps-production-branch') && !direct('production_branch');
      const tested = alone && id === 'test_environment' && valueIn(id, r) !== 'none';
      // the branch in force: an answer that is the recommended one is not among the given ones
      const base = valueIn('work_branch', r) || before.shown.work_branch;
      if (alone) {
        const { production_branch, ...others } = cur.answers;
        const option = tested ? before.shown.production_branch : base;
        // as every answer, the recommended one is left out
        cur.answers = parts.answers.suggested('production_branch').option === option ? others : { ...others, production_branch: option };
      }
      return { alone, said: tested && before.shown.production_branch !== base };
    }

    /**
     * What the answer just given moved: in `touched` every answer changed, in `moved` the ones nobody picked.
     * @param {(q: string) => boolean} direct @param {any} before @param {any} r @param {(q: string, text: string, gone: boolean) => string} why
     */
    function noteMoved(direct, before, r, why) {
      const after = now();
      for (const q of after.ids) {
        const was = before.shown[q];
        const option = after.shown[q];
        if (direct(q)) delete moved[q];
        if (was === undefined || was === option) continue;
        const text = textOf(q, was, before.r);
        touched[q] ??= { option: was, text };
        if (direct(q)) continue;
        moved[q] = { after: option, before: moved[q]?.before ?? was, note: why(q, text, (r.recs[q]?.unavailable || []).includes(was)), text: moved[q]?.text ?? text };
        if (moved[q].before === option) delete moved[q];
      }
    }

    /** the card's main button: its answer, what the person picked in it, and each other answer that moves with them */
    function commit(/** @type {string} */ id) {
      if (!open) return;
      const { before } = open;
      const given = cur.answers;
      const direct = (/** @type {string} */ q) => q === id || given[q] !== before.answers[q];
      const production = followBase(id, direct, before);
      const r = parts.answers.read();
      const notes = Object.fromEntries(R().whatChanged(r.facts, before.r.given, r.given).map((/** @type {any} */ x) => [x.question, x.note]));
      const by = { answer: textOf(id, valueIn(id, r), r), question: labelOf(id, r) };
      first = follow(first);
      kept = { ...given };
      for (const q of parts.answers.order(r)) {
        const option = valueIn(q, r);
        // an answer whose option no longer exists is not kept
        if (R().known(given[q]) && given[q] !== option) delete kept[q];
        const changed = direct(q) || (before.values[q] !== undefined && before.values[q] !== option);
        if (q === 'production_branch' && production.alone ? production.said : changed) write(q, option);
      }
      settled = host.release();
      cache = null;
      // the option it had stopped existing, the rules' note, else the answer just given
      noteMoved(direct, before, r, (q, option, gone) => (gone ? t('project.how_gone', { ...by, option }) : notes[q] || t('project.how_moved', by)));
      parts.questions.unmount();
      open = null;
      host.changed();
      focusRow(id);
    }

    // ---- what the page asks of the section --------------------------------------------------------------------------

    /** the changes made here the save bar does not list by itself */
    function changes() {
      const ids = Object.keys(touched).filter((id) => !LISTED.includes(id));
      if (!ids.length || open || !ready()) return open ? lastChanges : [];
      const n = now();
      const sameMode = (/** @type {string} */ a, /** @type {string} */ b) => R().modeOfChanges(a) === R().modeOfChanges(b);
      lastChanges = ids.filter((id) => n.ids.includes(id) && n.shown[id] !== touched[id].option && (id !== 'changes' || sameMode(n.shown[id], touched[id].option)))
        .map((id) => ({ kind: null, text: plain(`${labelOf(id, n.r)}: ${touched[id].text} → ${textOf(id, n.shown[id], n.r)}`) }));
      return lastChanges;
    }
    /** @type {{ kind: null, text: string }[]} the save bar's lines while a card is open (nothing changes until it is answered) */
    let lastChanges = [];

    /** the section's part of updateProject's patch: the sensitive paths, and the answers with no setting of their own */
    function patch() {
      /** @type {Record<string, any>} */
      const out = sensitive ? { sensitivePaths: sensitive } : {};
      const ids = Object.keys(touched);
      const answers = { ...first };
      for (const id of ids) { if (R().known(kept[id])) answers[id] = kept[id]; else delete answers[id]; }
      const next = follow(answers);
      // with no import's record, a release style alone needs none: it says its answers again when read (implied())
      const needed = p.onboarding ? ids.length || host.release() !== savedRelease : ids.some((id) => !WHOLE.includes(id));
      if (!needed || JSON.stringify(next) === JSON.stringify(saved || {})) return out;
      // a project that never had an import stays active (finished) and is still offered its questions (projects.js
      // questionsOffered: any step but the import's end)
      const onboarding = p.onboarding || { finished: true, step: 'repository' };
      return { ...out, onboarding: { ...onboarding, picks: { ...onboarding.picks, answers: next } } };
    }

    /** the run defaults changed here; the mode as the import saves it, for the kinds of work with none of their own */
    function runDefaults() {
      return {
        ...(testsWhere ? { tests_where: testsWhere === 'ci' ? 'ci' : null } : {}),
        ...(mode && host.mode('feature').value === mode ? { mode } : {}),
      };
    }

    function summary() {
      if (!painted || !ready()) return '…';
      const { r, shown } = now();
      return plain(`${textOf('changes', shown.changes, r)} · ${R().wayOfWorking(r.facts, r.given)}`);
    }

    /** a click on the section's own controls @param {string} act @param {HTMLElement} el */
    function click(act, el) {
      if (act === 'how-open') openCard(el.dataset.question || '');
      else if (act === 'how-back' && open) { const { id } = open; close(); focusRow(id); }
    }

    return { changes, click, close, destroy: () => parts?.questions.unmount(), paint, patch, refreshed, runDefaults, summary };
  }

  window.ProjectSettingsHow = { create, forget, load };
})();
