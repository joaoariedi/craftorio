/* global esc, t */
// @ts-check
// #606: the markup of the new full-screen project import's screens (project-import.js holds the state and the events).
// window.ProjectImportScreens({ canNext, cur, folder, nameTaken, newFolder, platformName, repos, shownName, stepsLeft, terminal }) gives
// the import, over its state (`cur()`; #776: the facts' sentences in the words of the platform platformName() names, where a
// fact was seen said as a place, the project's folder for '.'):
// - header(): the <header> bar: import-back (aria-label), "New project" and the project's name once known,
//   import-later ("Continue later", from the reading on, once the project exists) and, from "What I understood" on, the
//   steps left (import-steps);
// - factsOf(onboarding): the facts of the readings done, one per key; title(text): the screen's h1;
// - question(ready): a question's place (#import-question, project-import-questions.js mounts it there), or import-question-
//   waiting while what it needs is still being read;
// - choose(): the GitHub / GitLab pills (import-provider-<id>, the picked one aria-pressed; GitHub first: the registry's
//   order), #import-repo-filter over the slot #import-repo-slot (repoList()), #import-url + import-url-continue (any
//   git address), import-error (the refusal in the interface language, git's own line under it; #721: a folder's under
//   a folder's title, import-error-nested naming the repositories a folder holds), the notice of a
//   project that exists already, import-use-folder and import-new-empty. A new project (cur().mode 'new') shows its
//   name #import-name, the slot #import-name-note (nameNote(): the folder and import-name-taken) and #import-actions;
// - repoList(): import-repo-list, one import-repo button per repository of the picked provider whose owner/name holds
//   the filter (project-import-repos.js filterQuery: a pasted address keeps only that repository), data-repo =
//   owner/name; a repository already in Craftorio is data-taken="true", disabled, "already in Craftorio";
// - folder(): #import-folder-path (typed, or Choose…), import-folder-state data-state = git | no-git | missing with the
//   engine's sentence (project-import-folder.js), #import-name and #import-actions;
// - actions(): the slot #import-actions: import-continue ("Continue" for a folder, "Create project" for a new one),
//   disabled until it can go on;
// - reading(): the Oracle (import-oracle: its face and introduction), import-clone-progress (data-status = the clone
//   job's status) with the terminal toggle import-terminal (project-import-terminal.js), the fork offer (import-fork)
//   and the push warning (import-push-warning, import-switch-ssh), import-reading-progress ("n of 6") and one
//   import-fact per fact of a #599 reading done (data-key, import-fact-where: the file or command it was seen in, or
//   #776 import-fact-place: a place said in words, "seen in the project's folder"), one import-order-found
//   per text of the README or the AI instructions that tries to give orders (#582: its file:line, never obeyed),
//   #582 import-docs-read (the text files read, the limit, the Markdown left), one import-contradiction (what was said,
//   its file:line, the files' answer kept) or import-suggestion (the files do not show it) per thing said and not
//   confirmed, #775 import-manifest-problems (one import-manifest-problem per problem of .craftorio/project.yaml, in the
//   person's language), import-docs-turn (the AI turn's cost), import-no-ai, import-next; docsFacts(onboarding, key): every fact `key` of the docs reading (#582);
// - understood(): one import-understood-line per fact read by code (data-key; data-corrected="true" with the person's
//   correction over it), import-correct → import-correct-input + import-correct-done / -cancel; the line
//   data-key="workflows" (the repository's own workflows, import-accept-repo-workflows); import-no-ai; import-confirm.
// - notReady() (on the reading, "What I understood" and the end): #719 import-missing-tools, one import-missing-tool per
//   tool the machine lacks (data-tool); #773: with the folder of the project's copy (import-tool-folder), a language
//   runtime named with the project's setup command, the dependencies' install (import-install-deps, its command
//   import-deps-command, import-deps-failed; #869 import-deps-lockfile, import-deps-fallback) and import-recheck-tools.
// Uses app.js globals (esc, t), window.OnboardingModel, window.Platforms, window.Robots and window.Icons.

(function () {
  // the engine's folder states (project-import-folder.js) as the import says them
  /** @type {Record<string, string>} */
  const FOLDER_STATES = { 'empty-repository': 'no-git', file: 'file', missing: 'missing', plain: 'no-git', repository: 'git', unreadable: 'missing' };
  // a refused import's cause (the engine's code) in the interface language
  /** @type {Record<string, string>} */
  const ERRORS = {
    'folder-too-large': 'project_import.error_folder_too_large',
    'nested-repository': 'project_import.error_nested_repository',
    'not-a-git-repo': 'project_import.error_not_a_git_repo',
    // #777: text that is neither a folder's path nor a repository's address (project-import.js, never sent)
    'not-an-address': 'project_import.error_not_an_address',
    'repo-no-access': 'project_import.error_repo_no_access',
    'repo-not-found': 'project_import.error_repo_not_found',
  };
  // the #599 facts (packages/engine/domains/project/import-readings.js FACT_READING) by name
  /** @type {Record<string, string>} */
  const FACTS = {
    baseBranch: 'project_import.fact_base_branch',
    build_command: 'project_import.line_build_command',
    ci: 'project_import.fact_ci',
    history: 'project_import.fact_history',
    landing: 'project_import.fact_landing',
    languages: 'project_import.line_language',
    near_empty: 'project_import.fact_near_empty',
    mainPublishes: 'project_import.fact_main_publishes',
    mergeHistory: 'project_import.fact_merge_history',
    mergePolicy: 'project_import.fact_merge_policy',
    online: 'project_import.fact_online',
    people: 'project_import.fact_people',
    previews: 'project_import.fact_previews',
    purpose: 'project_import.fact_purpose',
    rc: 'project_import.fact_rc',
    releaseBranch: 'project_import.fact_release_branch',
    releaseBranches: 'project_import.fact_release_branches',
    sensitive: 'project_import.fact_sensitive',
    tagPublishes: 'project_import.fact_tag_publishes',
    testBranch: 'project_import.fact_test_branch',
    tests: 'project_import.fact_tests',
    tests_pass_empty: 'project_import.fact_tests_pass_empty',
    upstream: 'project_import.fact_upstream',
    uses_ai: 'project_import.fact_uses_ai',
    versions: 'project_import.fact_versions',
  };
  const AI_JOBS = ['profile', 'projectMap'];
  // #582: the docs reading's facts that are lists, not one fact per key (import-readings.js readDocs)
  const DOCS_LISTS = [
    'ai_must',
    'ai_must_not',
    'ai_rule',
    'ai_tool',
    'ask_first',
    'base_branch',
    'check_command',
    'change_process',
    'contradiction',
    'docs_not_read',
    'docs_read',
    'manifest_problem',
    'needs',
    'order_found',
    'orders_left_out',
    'suggestion',
    'test_command',
  ];
  const INTERNAL_FACTS = new Set(['platformCadence', 'platformPublishes']);
  // #720: the facts the import works out besides the readings (project-import-answers.js facts()), said as a proof too
  const WORKED_OUT = ['canPush', 'folder', 'remote'];
  // #720: the facts said as one sentence per value (project_import.said_<fact>_<value>); a value left out is one that does
  // not matter to the person (history yes, no release candidates…) and is not said
  /** @type {Record<string, any[]>} */
  const SAID_VALUES = {
    canPush: ['no'],
    ci: ['none', 'release', 'pr+release'],
    folder: ['with-remote', 'local-only'],
    history: ['empty'],
    landing: ['direct', 'reviewed', 'fork'],
    mergeHistory: ['maintainer', 'bot'],
    mergePolicy: ['maintainer'],
    online: [false],
    previews: ['yes'],
    rc: ['yes'],
    releaseBranches: ['yes'],
    remote: ['platform', 'other', 'none'],
    tagPublishes: ['yes'],
    tests: ['unit', 'unit+e2e', 'few', 'none'],
    uses_ai: ['yes'],
  };
  // #776: the places a reading names that are not a file nor a command (import-readings.js), in the interface language
  /** @type {Record<string, string>} */
  const PLACES = {
    '.': 'project_import.seen_in_project_folder',
    'platform checks': 'project_import.seen_in_platform_checks',
    'platform deployments': 'project_import.seen_in_platform_deployments',
    'platform repository metadata': 'project_import.seen_in_platform_metadata',
  };
  // #720: the facts of "The team" (the rest are "The project")
  const TEAM_FACTS = ['landing', 'mergeHistory', 'mergePolicy', 'people', 'uses_ai'];
  const MAX_REPOS = 8;
  const snake = (/** @type {string} */ s) => String(s).replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/[^a-z0-9]+/gi, '_').toLowerCase();

  /** @param {{ canNext: () => boolean, cur: () => any, folder: any, nameTaken: () => boolean, newFolder: any, platformName: () => string, repos: any, shownName: () => string, stepsLeft: () => { at: number, total: number } | null, terminal: any }} deps */
  window.ProjectImportScreens = function ({ canNext, cur, folder, nameTaken, newFolder, platformName, repos, shownName, stepsLeft, terminal }) {
    const M = window.OnboardingModel;
    const icon = (/** @type {string} */ name) => window.Icons.icon(name);
    const SPINNER = '<span class="spinner" aria-hidden="true"></span>';
    const platformById = (/** @type {string} */ id) => window.Platforms?.findPlatform?.(id) || null;
    const providers = () => (window.Platforms?.PLATFORMS || []).filter((/** @type {any} */ p) => p.cli).map((/** @type {any} */ p) => p.id);
    const factLabel = (/** @type {string} */ key) => (FACTS[key] ? t(FACTS[key]) : key);
    const job = (/** @type {string} */ id) => cur().onboarding?.jobs?.[id] || {};

    /** a fact's value as words: yes / no, lists joined @param {any} v @returns {string} */
    function valueText(v) {
      if (v === true) return t('project_import.value_yes');
      if (v === false) return t('project_import.value_no');
      if (Array.isArray(v)) return v.length ? v.map(valueText).join(', ') : t('project_import.value_none');
      if (v && typeof v === 'object') return Object.values(v).map(valueText).join(', ');
      return v === null || v === undefined || v === '' ? t('project_import.value_none') : String(v);
    }

    /** @param {any[]} facts */
    const noProduction = (facts) => window.ImportRules.nothingGoesToProduction(Object.fromEntries(facts.map((f) => [f.key, f.value])));

    /**
     * #776: "seen in" a place that is not a file nor a command (the project's folder for its root '.', the platform's
     * data), in the interface language; '' for a file or a command (said as code)
     * @param {any} where
     */
    const placeOf = (where) => { const at = String(where ?? '').trim(); return at && !PLACES[at] ? '' : t(PLACES[at || '.']); };
    /** where a fact was seen: its place in words, else "seen in" the file or command as code @param {any} where */
    function placeHtml(where) {
      const place = placeOf(where);
      return place ? `<span data-testid="import-fact-place">${esc(place)}</span>` : `${esc(t('project_import.seen_in'))} <code data-testid="import-fact-where">${esc(String(where))}</code>`;
    }

    /** @param {any} f @param {boolean} publishesNothing */
    function shownFact(f, publishesNothing) {
      if (f.key === 'mergeHistory') return t(f.value === 'bot' ? 'project_import.ai_merge_why_merge_bot' : 'project_import.ai_merge_why_merge_history');
      if (f.key === 'mergePolicy') return f.excerpt || t('project_import.ai_merge_why_merge_policy');
      if (f.key === 'previews') return t('project_import.test_environment_preview_now');
      if (f.key === 'mainPublishes' && f.evidence) {
        const { branch, production: count, provider, source, sampled } = f.evidence;
        const key = source === 'checks' ? 'publication_checks' : provider ? 'publication_count_provider' : 'publication_count';
        const publication = t(`project_import.${key}`, { branch, count, provider });
        return sampled ? t('project_import.publication_sample', { publication }) : publication;
      }
      if (f.key === 'releaseBranch' && publishesNothing) {
        return t('project_import.production_branch_none');
      }
      return valueText(f.value);
    }

    // a text's `code` pieces (a branch, a file, a command) as code
    const prose = (/** @type {any} */ s) => window.Question.prose(s);

    /**
     * #720: what the sentences need of the other facts: the production branch, a test branch, nothing published;
     * #776: whether main itself publishes nothing (one sentence says it, with the production branch)
     * @param {any[]} list
     */
    function contextOf(list) {
      const value = (/** @type {string} */ key) => list.find((f) => f.key === key)?.value;
      return {
        main: value('releaseBranch') || window.ImportRules.namesOf({}).main,
        mainUnpublished: value('mainPublishes') === 'nothing' && known(value('releaseBranch')),
        publishesNothing: noProduction(list),
        testBranch: value('testBranch') === 'yes',
      };
    }

    /**
     * #720: a fact as one short sentence in the interface language (`code` pieces in backticks), '' for a fact that does
     * not matter to the person or that another sentence already says (testBranch with the work branch)
     * @param {any} f @param {Context} ctx @param {Record<string, any>} [names]
     */
    function sentence(f, ctx, names = {}) {
      const v = f.value;
      if (INTERNAL_FACTS.has(f.key)) return '';
      const own = SENTENCES[f.key];
      if (own) return own(f, ctx);
      if (['build_command', 'purpose', 'upstream'].includes(f.key)) return known(v) ? sayFact(snake(f.key), { value: String(v) }) : '';
      return (SAID_VALUES[f.key] || []).includes(v) ? sayFact(`${snake(f.key)}_${snake(String(v))}`, names) : '';
    }
    // #776: in the platform's own words (GitLab: merge request), the platform named when a sentence names it
    const sayFact = (/** @type {string} */ name, /** @type {Record<string, any>} */ params = {}) => {
      const platform = params.platform || platformName();
      return window.ImportRules.platformWords(t(`project_import.said_${name}`, { ...params, platform }), platform);
    };

    /** @typedef {{ main: string, mainUnpublished: boolean, publishesNothing: boolean, testBranch: boolean }} Context */
    /** #720: the facts whose sentence is not a value's own @type {Record<string, (f: any, ctx: Context) => string>} */
    const SENTENCES = {
      // the reading says where work lands, a test branch or straight on production's (#606: each fact is shown)
      baseBranch: (f, ctx) => {
        if (!known(f.value)) return '';
        return sayFact(ctx.testBranch && f.value !== ctx.main ? 'base_branch' : 'base_branch_main', { branch: f.value });
      },
      languages: (f) => { const text = factValue(f, false); return text ? sayFact('languages', { languages: text }) : ''; },
      mainPublishes: (f, ctx) => {
        if (f.value === 'customers' && f.evidence) return shownFact(f, false);
        // #776: main publishing nothing is said once, with the production branch (releaseBranch's sentence)
        if (f.value === 'nothing' && ctx.mainUnpublished && !ctx.publishesNothing) return '';
        return ['nothing', 'customers', 'test'].includes(f.value) ? sayFact(`main_publishes_${f.value}`, { branch: f.evidence?.branch || ctx.main }) : '';
      },
      near_empty: () => sayFact('near_empty'),
      people: (f) => {
        const count = typeof f.count === 'number' ? f.count : (typeof f.value === 'number' ? f.value : 0);
        if (count > 0) return sayFact('people_count', { count });
        return ['one', 'many'].includes(f.value) ? sayFact(`people_${f.value}`) : '';
      },
      // nothing published: the sentence of mainPublishes says it already; #776: the production branch that publishes
      // nothing yet says both, never "production" next to "nothing is published"
      releaseBranch: (f, ctx) => (ctx.publishesNothing ? '' : sayFact(ctx.mainUnpublished ? 'release_branch_unpublished' : 'release_branch', { branch: f.value })),
      sensitive: (f) => (f.value === 'found' ? sayFact('sensitive_found', { where: f.path || f.where }) : ''),
      // #776: one command passes, several pass
      tests_pass_empty: (f) => (Array.isArray(f.value) && f.value.length ? sayFact('tests_pass_empty', { commands: f.value.map((/** @type {string} */ c) => `\`${c}\``).join(', '), count: f.value.length }) : ''),
    };
    const known = (/** @type {any} */ v) => window.ImportRules.known(v);

    /** the facts of the readings done, one per key, in the readings' order (#582: the docs' lists apart) @param {any} o */
    function factsOf(o) {
      const seen = new Set();
      const out = [];
      for (const r of Object.values(o?.readings || {})) {
        if (r?.status !== 'done' || !Array.isArray(r.facts)) continue;
        for (const f of r.facts) if (f?.key && !DOCS_LISTS.includes(f.key) && !seen.has(f.key)) { seen.add(f.key); out.push(f); }
      }
      return out;
    }

    /** #582: every fact `key` of the docs reading done (order_found, ai_rule, test_command…) @param {any} o @param {string} key */
    const docsFacts = (o, key) => (o?.readings?.docs?.status === 'done' && Array.isArray(o.readings.docs.facts) ? o.readings.docs.facts.filter((/** @type {any} */ f) => f?.key === key) : []);

    // #582: the texts of the README or the AI instructions that try to give orders: pointed at, never obeyed
    function ordersFound() {
      const found = docsFacts(cur().onboarding, 'order_found');
      if (!found.length) return '';
      const items = found.map((/** @type {any} */ f) => `<li class="pi-order" data-testid="import-order-found">
            ${icon('alert')}<span>${esc(t('project_import.order_found'))} <code>${esc(String(f.where || ''))}</code><br><q class="text-prose">${esc(String(f.value || ''))}</q></span></li>`).join('');
      const more = Number(docsFacts(cur().onboarding, 'orders_left_out')[0]?.value) || 0;
      const left = more ? `<p class="muted small">${esc(t('project_import.orders_left_out', { count: more }))}</p>` : '';
      return `<div class="pi-note warn"><strong>${esc(t('project_import.orders_title'))}</strong><p class="muted small">${esc(t('project_import.orders_text'))}</p><ul class="pi-orders">${items}</ul>${left}</div>`;
    }

    // #582: what the README or the AI instructions say and the files do not: a contradiction (the files' answer kept)
    // or a suggestion (the files do not show it), each with where it was said
    function saidChecks() {
      const o = cur().onboarding;
      const code = (/** @type {any} */ s) => `\`${String(s ?? '')}\``;
      const item = (/** @type {any} */ f, /** @type {string} */ kind) => {
        // a contradiction the files give no answer to says so, never an empty `kept`
        const key = kind === 'contradiction' && (f.kept == null || f.kept === '') ? 'contradiction_unanswered' : kind;
        const text = prose(t(`project_import.${key}`, { kept: code(f.kept), said: code(kind === 'contradiction' ? f.said : f.value), where: code(f.where) }));
        return `<li class="pi-order" data-testid="import-${kind}">${icon(kind === 'contradiction' ? 'alert' : 'info')}<span>${text}</span></li>`;
      };
      const items = [...docsFacts(o, 'contradiction').map((f) => item(f, 'contradiction')), ...docsFacts(o, 'suggestion').map((f) => item(f, 'suggestion'))];
      if (!items.length) return '';
      return `<div class="pi-note"><strong>${esc(t('project_import.said_title'))}</strong><p class="muted small">${esc(t('project_import.said_text'))}</p><ul class="pi-orders">${items.join('')}</ul></div>`;
    }

    // #582: which of the project's text files were read, within which limit, and how many Markdown files were not
    function docsRead() {
      const o = cur().onboarding;
      const read = docsFacts(o, 'docs_read')[0];
      if (!read) return '';
      const files = Array.isArray(read.value) ? read.value : [];
      const left = Number(docsFacts(o, 'docs_not_read')[0]?.count) || 0;
      const limit = `${Math.round((Number(read.limit) || 0) / 1024)} KB`;
      // #776: each count with its own plural ("1 file", "2 files")
      const text = [t('project_import.docs_read', { count: files.length, limit }), left ? t('project_import.docs_not_read', { count: left }) : ''].filter(Boolean).join(' ');
      return `<p class="muted small" data-testid="import-docs-read" title="${esc(files.join(', '))}">${esc(text)}</p>`;
    }

    // #582: the docs reading's one AI turn on the README and what it cost (project-says-turn.js); none: read by code
    function docsTurn() {
      const turn = cur().onboarding?.readings?.docs?.turn;
      if (turn?.status !== 'done') return '';
      // a cost the CLI did not tell is none, never $0.00
      const usd = turn.costUsd == null ? NaN : Number(turn.costUsd);
      const cost = Number.isFinite(usd) ? window.I18n.formatCost(usd) : t('project_import.value_none');
      return `<p class="muted small" data-testid="import-docs-turn">${esc(t('project_import.docs_turn', { cost }))}</p>`;
    }

    /** the AI's failed job (no AI CLI, or it failed), or null @param {any} o */
    const aiFailure = (o) => AI_JOBS.map((id) => o?.jobs?.[id]).find((j) => j?.status === 'failed') || null;

    // ---- the header ------------------------------------------------------------------------------------------------

    function header() {
      const c = cur();
      const name = String(shownName() || '').trim();
      const later = c.projectId && !['choose', 'folder'].includes(c.screen);
      const steps = stepsLeft();
      const left = steps ? steps.total - 1 - steps.at : 0;
      const progress = steps ? `<span class="pi-steps" data-testid="import-steps"><span class="pi-dots" aria-hidden="true">${Array.from({ length: steps.total }, (_x, i) => `<i${i <= steps.at ? ' class="on"' : ''}></i>`).join('')}</span><span class="muted small">${esc(left ? t('project_import.steps_left', { count: left }) : t('project_import.last_step'))}</span></span>` : '';
      return `<header class="pi-header">
          <button type="button" class="btn ghost pi-back" data-act="back" data-testid="import-back" aria-label="${esc(t('project_import.back'))}">${icon('arrow-left')}</button>
          <p class="pi-crumb"><span class="muted">${esc(t('project_import.title'))}</span>${name ? `<span class="muted" aria-hidden="true">/</span><strong class="text-cut" title="${esc(name)}">${esc(name)}</strong>` : ''}</p>
          ${progress}${later ? `<button type="button" class="btn ghost" data-act="later" data-testid="import-later">${esc(t('project_import.later'))}</button>` : ''}
        </header>`;
    }

    const title = (/** @type {string} */ text) => `<h1 id="project-import-title" class="pi-title" tabindex="-1">${esc(text)}</h1>`;

    // ---- choose ----------------------------------------------------------------------------------------------------

    /** a refused import (no project made), in the interface language; #777: a cause the import names (a repository not
     * found or not reachable…) is that one sentence, never git's own `fatal:` line; only a refusal it cannot name shows
     * the engine's line under it; #721: a folder's refusal under a title that fits a folder, and the folder holding other
     * repositories said whole in the interface language (the engine's English sentence left out) */
    function errorBlock() {
      const e = cur().error;
      if (!e) return '';
      const folder = /^file:\/\//i.test(String(cur().model?.repository || ''));
      const named = ERRORS[e.code];
      const key = named || (folder ? 'project_import.error_failed_folder' : 'project_import.error_failed');
      const nested = e.code === 'nested-repository' && Array.isArray(e.nested) && e.nested.length
        ? `<p data-testid="import-error-nested">${esc(t('project_import.error_nested_repository_line', { folders: e.nested.join(', ') }))}</p>` : '';
      return `<div class="pi-note error" data-testid="import-error" role="alert">
          <strong>${esc(t(key))}</strong>
          ${nested || (e.reason && !named ? `<p class="mono small text-cut" title="${esc(e.reason)}">${esc(e.reason)}</p>` : '')}
        </div>`;
    }

    function existsBlock() {
      const c = cur();
      if (!c.exists) return '';
      return `<div class="pi-note" data-testid="import-exists" role="status">
          <strong>${esc(t('project_import.exists', { name: shownName() || c.exists }))}</strong>
          <div class="pi-actions-row"><button type="button" class="btn" data-act="open-existing" data-project="${esc(c.exists)}">${esc(t('project_import.open_existing'))}</button></div>
        </div>`;
    }

    function choose() {
      const c = cur();
      if (c.mode === 'new') return newProject();
      const off = c.busy ? ' disabled' : '';
      const pill = (/** @type {string} */ id) => `<button type="button" class="pi-pill${c.provider === id ? ' active' : ''}" data-act="provider" data-provider="${esc(id)}" data-testid="import-provider-${esc(id)}" aria-pressed="${c.provider === id}">${esc(platformById(id)?.label || id)}</button>`;
      return `<div class="pi-column pi-centered">
          ${title(t('project_import.choose_title'))}
          <p class="muted pi-line">${esc(t('project_import.choose_line'))}</p>
          <div class="pi-pills" role="group" aria-label="${esc(t('project_import.provider_label'))}">${providers().map(pill).join('')}</div>
          <label class="pi-field"><span>${esc(t('project_import.filter_label'))}</span>
            <input id="import-repo-filter" data-testid="import-repo-filter" type="search" autocomplete="off" value="${esc(c.filter)}" placeholder="${esc(t('project_import.filter_placeholder'))}"></label>
          <div id="import-repo-slot" class="pi-repo-slot"></div>
          <div class="pi-field"><label for="import-url">${esc(t('project_import.url_label'))}</label>
            <div class="pi-inline"><input id="import-url" data-testid="import-url" type="text" autocomplete="off" spellcheck="false" value="${esc(c.url)}" placeholder="${esc(t('project_import.url_placeholder'))}">
              <button type="button" class="btn" data-act="url-continue" data-testid="import-url-continue"${off}>${c.busy ? SPINNER : ''}${esc(t('project_import.url_continue'))}</button></div></div>
          ${errorBlock()}${existsBlock()}
          <div class="pi-quiet">
            <button type="button" class="link-btn" data-act="use-folder" data-testid="import-use-folder"${off}>${icon('folder')} ${esc(t('project_import.folder_title'))}</button>
            <button type="button" class="link-btn" data-act="new-empty" data-testid="import-new-empty"${off}>${icon('plus')} ${esc(t('project_import.new_empty'))}</button>
          </div>
        </div>`;
    }

    function repoList() {
      const c = cur();
      const provider = c.provider;
      const account = (c.accounts || []).find((/** @type {any} */ a) => a.provider === provider);
      const mine = c.repos[provider];
      if (!Array.isArray(mine)) {
        if (c.accounts && !account?.signedIn) return `<p class="muted small" data-testid="import-repos-signed-out">${esc(t('project_import.repos_signed_out', { cli: platformById(provider)?.cli || provider }))}</p>`;
        return `<p class="muted small" role="status">${SPINNER} ${esc(t('project_import.repos_loading'))}</p>`;
      }
      const text = String(c.filter || '').trim();
      const query = repos.filterQuery(text);
      const all = query === null ? [] : mine.filter((/** @type {any} */ r) => String(r.name || '').toLowerCase().includes(query));
      if (!all.length) return text ? `<p class="muted small" data-testid="import-repo-none">${esc(t('project_import.repos_none'))}</p>` : '';
      const host = platformById(provider)?.host || '';
      const named = (/** @type {string} */ name) => { const cut = name.lastIndexOf('/'); return `<span class="muted">${esc(name.slice(0, cut + 1))}</span>${esc(name.slice(cut + 1))}`; };
      const item = (/** @type {any} */ r) => {
        const name = String(r.name || '');
        const taken = c.takenRepos.has(`${host}/${name}`.toLowerCase());
        const meta = taken ? t('project_import.already_in_craftorio')
          : [t(r.private ? 'onboarding.repo_private' : 'onboarding.repo_public'), repos.updatedAgo(r.updatedAt)].filter(Boolean).join(' · ');
        return `<li><button type="button" class="pi-repo" data-act="pick-repo" data-repo="${esc(name)}" data-testid="import-repo"${taken ? ' data-taken="true" disabled aria-disabled="true"' : ''}${c.busy ? ' disabled' : ''}>
            <span class="pi-repo-name text-cut" title="${esc(name)}">${named(name)}</span><span class="muted small${taken ? ' pi-taken' : ''}">${esc(meta)}</span></button></li>`;
      };
      const more = all.length > MAX_REPOS ? `<p class="muted small">${esc(t('project_import.repos_more', { n: all.length - MAX_REPOS }))}</p>` : '';
      return `<ul class="pi-repos" data-testid="import-repo-list" aria-label="${esc(t('project_import.filter_label'))}">${all.slice(0, MAX_REPOS).map(item).join('')}</ul>${more}`;
    }

    function newProject() {
      const c = cur();
      return `<div class="pi-column pi-centered">
          ${title(t('project_import.new_title'))}
          <p class="muted pi-line">${esc(t('project_import.new_line'))}</p>
          <label class="pi-field"><span>${esc(t('onboarding.name_label'))}</span>
            <input id="import-name" data-testid="import-name" type="text" autocomplete="off" value="${esc(c.model.name)}" aria-describedby="import-name-note"></label>
          <div id="import-name-note" class="pi-name-note"></div>
          ${errorBlock()}
          <div id="import-actions" class="pi-actions"></div>
        </div>`;
    }

    /** the new project's folder or, when a project or the engine holds the name, import-name-taken */
    function nameNote() {
      if (cur().mode !== 'new') return '';
      if (nameTaken()) return `<p class="error small" data-testid="import-name-taken" role="alert">${esc(newFolder.takenText() || t('project_import.name_taken', { name: cur().model.name.trim() }))}</p>`;
      return `<p class="mono small muted text-cut" title="${esc(newFolder.path())}">${esc(newFolder.path())}</p>`;
    }

    // ---- folder ----------------------------------------------------------------------------------------------------

    function folderState() {
      const s = folder.state();
      if (!cur().folderPath.trim() || s === 'unknown') return `<p class="muted small">${esc(t('project_import.folder_line'))}</p>`;
      if (s === 'reading') return `<p class="muted small" role="status">${SPINNER} ${esc(t('onboarding.folder_state_reading'))}</p>`;
      return `<p class="pi-folder-state small" data-testid="import-folder-state" data-state="${esc(FOLDER_STATES[s] || s)}" role="status">${esc(t(folder.stateKey(s)))}</p>`;
    }

    function folderScreen() {
      const c = cur();
      return `<div class="pi-column pi-centered">
          ${title(t('project_import.folder_title'))}
          <div class="pi-field"><label for="import-folder-path">${esc(t('project_import.folder_label'))}</label>
            <div class="pi-inline"><input id="import-folder-path" data-testid="import-folder-path" type="text" autocomplete="off" spellcheck="false" value="${esc(c.folderPath)}" placeholder="${esc(t('project_import.folder_placeholder'))}">
              <button type="button" class="btn" data-act="pick-folder" data-testid="import-pick-folder">${esc(t('project_import.folder_choose'))}</button></div>
            ${folderState()}</div>
          <label class="pi-field"><span>${esc(t('onboarding.name_label'))}</span>
            <input id="import-name" data-testid="import-name" type="text" autocomplete="off" value="${esc(c.model.name)}"></label>
          ${errorBlock()}${existsBlock()}
          <div id="import-actions" class="pi-actions"></div>
        </div>`;
    }

    /** @param {boolean} can */
    function actions(can) {
      const c = cur();
      const label = c.mode === 'new' ? 'project_import.create' : 'project_import.continue';
      return `<button type="button" class="btn primary pi-primary" data-act="continue" data-testid="import-continue"${can ? '' : ' disabled'}>${c.busy ? SPINNER : ''}${esc(t(label))}</button>`;
    }

    // ---- reading ---------------------------------------------------------------------------------------------------

    function oracle() {
      const face = window.Robots?.svg ? window.Robots.svg('oracle', 'idle', { bubble: false, plaque: '' }) : '';
      return `<aside class="pi-oracle" data-testid="import-oracle" aria-label="${esc(t('project_import.oracle_label'))}">
          <span class="oracle-avatar pi-face" aria-hidden="true">${face}</span>
          <p class="pi-bubble">${esc(t('project_import.oracle_intro'))}</p>
        </aside>`;
    }

    function noAi() {
      const j = aiFailure(cur().onboarding);
      if (!j && !cur().noAgent) return '';
      const why = j ? M.jobFailure(j, t('onboarding.no_reason')) : { key: 'project_import.no_ai_cli' };
      return `<div class="pi-note" data-testid="import-no-ai" role="status"><strong>${esc(t('project_import.no_ai'))}</strong><p class="muted small">${esc(t(why.key, why.params))}</p></div>`;
    }

    // #738: a repository the person cannot push to: a fork, or working locally
    function forkOffer() {
      const o = cur().onboarding;
      if (!M.forkPending(o)) return '';
      const off = cur().busy ? ' disabled' : '';
      const failed = o.fork.status === 'failed' ? `<p class="small">${esc(t('onboarding.fork_failed', { error: o.fork.reason || t('onboarding.no_reason') }))}</p>` : '';
      const notice = o.fork.origin ? t('onboarding.fork_notice_original', { repo: o.fork.origin, upstream: o.fork.repo }) : t('onboarding.fork_notice', { repo: o.fork.repo || '' });
      return `<div class="pi-note warn" data-testid="import-fork">
          <strong>${esc(notice)}</strong>${failed}
          <div class="pi-actions-row"><button type="button" class="btn primary" data-act="fork-create" data-testid="import-create-fork"${off}>${esc(t('onboarding.fork_create'))}</button>
            <button type="button" class="btn" data-act="work-locally" data-testid="import-work-locally"${off}>${esc(t('onboarding.fork_work_locally'))}</button></div>
        </div>`;
    }

    // #79 / #198: the clone cannot push; Switch to SSH when its SSH address can
    function pushWarning() {
      const check = cur().onboarding?.pushCheck;
      if (!check || check.ok !== false) return '';
      const off = cur().busy || check.status === 'fixing' ? ' disabled' : '';
      const command = check.setupGit?.command || '';
      const fix = check.fixKey ? window.I18n.translated(check.fixKey, check.fix || '', check.fixParams || {}) : check.fix || '';
      const buttons = [
        command ? `<button type="button" class="btn" data-act="push-fix" data-testid="import-push-fix"${off}>${esc(t('onboarding.push_fix', { command }))}</button>` : '',
        check.switchToSsh?.url ? `<button type="button" class="btn primary" data-act="push-switch-ssh" data-testid="import-switch-ssh" title="${esc(check.switchToSsh.url)}"${off}>${esc(t('onboarding.push_switch_ssh'))}</button>` : '',
      ].join('');
      return `<div class="pi-note warn" data-testid="import-push-warning" role="alert">
          <strong>${esc(t('onboarding.push_notice'))}</strong>
          ${fix ? `<p class="small">${esc(fix)}</p>` : ''}
          ${buttons ? `<div class="pi-actions-row">${buttons}</div>` : ''}
        </div>`;
    }

    function cloneProgress() {
      const c = cur();
      const o = c.onboarding;
      const status = job('clone').status || 'waiting';
      const name = shownName() || '';
      const failed = o?.status === 'failed';
      const key = failed ? 'project_import.clone_failed' : status === 'running' ? 'project_import.clone_running'
        : status === 'waiting' ? 'project_import.clone_waiting' : 'project_import.clone_done';
      const mark = failed ? icon('circle-alert') : status === 'running' || status === 'waiting' ? SPINNER : icon('check');
      const retry = failed ? `<p class="mono small muted text-cut" title="${esc(o.reason || '')}">${esc(o.reason || '')}</p>
          <div class="pi-actions-row"><button type="button" class="btn" data-act="retry" data-testid="import-retry">${esc(t('project_import.retry'))}</button></div>` : '';
      return `<div class="pi-clone" data-testid="import-clone-progress" data-status="${esc(failed ? 'failed' : status)}">
          <p class="pi-clone-line">${mark}<span>${esc(t(key, { name }))}</span></p>${retry}
          ${terminal.html()}
        </div>`;
    }

    function reading() {
      const c = cur();
      const o = c.onboarding;
      const readings = Object.values(o?.readings || {});
      const n = readings.filter((/** @type {any} */ r) => ['done', 'failed'].includes(r?.status)).length;
      const list = factsOf(o);
      const ctx = contextOf(list);
      const facts = list.map((f) => [f, sentence(f, ctx)]).filter(([, said]) => said).map(([f, said]) => `<li class="pi-fact" data-testid="import-fact" data-key="${esc(f.key)}">
            <span class="pi-fact-value">${prose(said)}</span>
            <span class="muted small">${placeHtml(f.where)}</span></li>`).join('');
      return `<div class="pi-two">
          <div class="pi-column">
            ${title(t('project_import.reading_title', { name: shownName() || '' }))}
            ${forkOffer()}${pushWarning()}
            ${cloneProgress()}${notReady()}
            <p class="muted small" data-testid="import-reading-progress">${esc(t('project_import.reading_progress', { n, total: readings.length || 6 }))}</p>
            <ul class="pi-facts" aria-live="polite">${facts}</ul>
            ${manifestProblems()}${docsTurn()}${docsRead()}${saidChecks()}${ordersFound()}${noAi()}
            <div class="pi-actions"><button type="button" class="btn primary pi-primary" data-act="next" data-testid="import-next"${canNext() ? '' : ' disabled'}>${esc(t('project_import.next'))}</button></div>
          </div>
          ${oracle()}
        </div>`;
    }

    // ---- understood ------------------------------------------------------------------------------------------------

    /** @param {any} f @param {boolean} publishesNothing */
    function factValue(f, publishesNothing) {
      if (f.key === 'languages') {
        const label = f.staticSite ? t('project_import.language_static_site') : window.ProjectsView.languageNames(f.value);
        return [f.framework, label].filter(Boolean).join(' · ');
      }
      if (f.key === 'people' && typeof f.count === 'number') return String(f.count);
      if (f.key === 'near_empty') return t('project_import.near_empty_missing');
      return shownFact(f, publishesNothing);
    }

    // #773: one missing tool: a language runtime named with the project's setup command, a dependency's tool with the
    // exact install, else its hint; each with the folder of the project's copy to run it in
    /** @param {{ tool: string, install?: string, folder?: string, runtime?: string, setup?: string, dependencies?: boolean }} m */
    function toolItem({ tool, install, folder, runtime, setup, dependencies }) {
      const where = folder ? ` <span class="muted small">${esc(t('project_import.tool_where'))} <code data-testid="import-tool-folder">${esc(folder)}</code></span>` : '';
      const text = runtime ? `${esc(t('project_import.runtime_missing', { runtime }))}${install ? ` ${esc(t('project_import.tool_install', { install }))}` : ''} ${esc(t('project_import.runtime_setup'))} <code>${esc(setup || '')}</code>`
        : dependencies ? `${esc(t('project_import.tool_missing', { tool }))} ${esc(t('project_import.tool_dependencies'))} <code>${esc(install || '')}</code>`
          : `${esc(t('project_import.tool_missing', { tool }))} ${esc(t(install ? 'project_import.tool_install' : 'project_import.tool_on_path', { install }))}`;
      return `<li data-testid="import-missing-tool" data-tool="${esc(tool)}">${text}${where}</li>`;
    }

    // #773: the dependencies' install in the project's copy (api.installOnboardingDeps): its command and folder, while it
    // runs a spinner, a failed one's reason; #869: the newer lockfiles passed over (their manager is not installed,
    // import-deps-lockfile) and the install that ran when the lockfile was out of sync with package.json
    // (import-deps-fallback, after a successful install too)
    /** @param {any} deps */
    function depsOffer(deps) {
      if (!deps) return '';
      const fallback = deps.fallback ? `<p class="small" data-testid="import-deps-fallback">${esc(t('project_import.deps_fallback', { reason: deps.outOfSync || '' }))} <code>${esc(deps.fallback)}</code></p>` : '';
      if (!['missing', 'installing', 'failed'].includes(deps.status)) return fallback;
      const running = deps.status === 'installing';
      const skipped = (deps.skipped || []).map((/** @type {any} */ s) => `<p class="small" data-testid="import-deps-lockfile">${esc(t('project_import.deps_lockfile_skipped', { skipped: s.lockfile, skippedManager: s.manager, lockfile: deps.lockfile || '', manager: deps.manager || '' }))}</p>`).join('');
      const failed = deps.status === 'failed' ? `<p class="small warn-text" data-testid="import-deps-failed">${esc(t('onboarding.deps_failed', { reason: deps.reason || '' }))}</p>` : '';
      return `<p class="small">${esc(t('project_import.deps_where'))} <code>${esc(deps.folder || '')}</code> <code data-testid="import-deps-command">${esc(deps.command || '')}</code></p>${skipped}${fallback}${failed}
          <button type="button" class="btn sm" data-act="install-deps" data-testid="import-install-deps"${running ? ' disabled' : ''}>${running ? SPINNER : ''}${esc(t(running ? 'onboarding.deps_installing' : 'project_import.deps_install'))}</button>`;
    }

    // #719: what keeps the project inactive; #773: where to run what makes each tool there, the dependencies' install,
    // and Check again (the engine reads the machine again: a tool installed outside the app)
    function notReady() {
      const o = cur().onboarding;
      const tools = o?.missingTools || [];
      if (!tools.length) return '';
      return `<div class="pi-note warn" data-testid="import-missing-tools" role="status"><strong>${esc(t('project_import.tools_not_ready'))}</strong>
          <ul>${tools.map(toolItem).join('')}</ul>${depsOffer(o.deps)}
          <button type="button" class="btn ghost sm" data-act="recheck-tools" data-testid="import-recheck-tools"${cur().busy ? ' disabled' : ''}>${esc(t('project_import.tools_recheck'))}</button></div>`;
    }

    // #775: a manifest problem in the person's language: the field, the value given and what Craftorio takes there;
    // another problem says Craftorio could not use that part, with the parser's detail
    /** @param {{ text: string, field?: string, value?: any, allowed?: string[] }} p */
    function problemText(p) {
      if (p.field) {
        const allowed = (p.allowed || []).map((a) => `\`${a}\``).join(', ');
        const value = p.value == null || typeof p.value === 'object' ? '' : String(p.value);
        return value ? t('project_import.manifest_value_invalid', { field: p.field, value, allowed }) : t('project_import.manifest_value_missing', { field: p.field, allowed });
      }
      return t('project_import.manifest_problem_other', { detail: String(p.text || '').replace(/^[^:]+:\s*/, '') });
    }

    // #775: the manifest's problems, told by the docs reading (never only on the last screen)
    function manifestProblems() {
      const found = docsFacts(cur().onboarding, 'manifest_problem');
      if (!found.length) return '';
      const items = found.map((/** @type {any} */ f) => `<li data-testid="import-manifest-problem">${icon('alert')}<span>${prose(problemText({ text: f.value, field: f.field, value: f.given, allowed: f.allowed }))}</span></li>`).join('');
      return `<div class="pi-note warn" data-testid="import-manifest-problems"><strong>${esc(t('project_import.manifest_problems_title'))}</strong> <code>${esc(String(found[0].where || ''))}</code><ul class="pi-orders">${items}</ul></div>`;
    }

    function manifestIssues() {
      const m = cur().manifest;
      const errors = [...(m?.errors || []), ...(m?.preferenceErrors || [])];
      if (!errors.length) return '';
      const problems = errors.map((text) => (m?.problems || []).find((/** @type {any} */ p) => p.text === text) || { text });
      return `<div class="pi-note warn" data-testid="import-manifest-errors"><strong>${esc(t('project_import.manifest_invalid'))}</strong><ul>${problems.map((p) => `<li>${prose(problemText(p))}</li>`).join('')}</ul><p>${esc(t('project_import.manifest_review'))}</p></div>`;
    }

    /** #720: a fact's line of "What I understood": its sentence (or what the person said instead) and its Correct @param {any} f @param {string} said */
    function line(f, said) {
      const c = cur();
      const corrected = Object.prototype.hasOwnProperty.call(c.corrections, f.key);
      const label = said ? said.replace(/`/g, '') : factLabel(f.key);
      if (c.correcting?.key === f.key) {
        return `<li class="pi-understood editing" data-testid="import-understood-line" data-key="${esc(f.key)}"><span class="pi-line-value">${prose(said)}</span>
            <span class="pi-inline"><input id="import-correct-input" data-testid="import-correct-input" type="text" autocomplete="off" value="${esc(c.correcting.text)}" aria-label="${esc(label)}">
              <button type="button" class="btn primary sm" data-act="correct-done" data-testid="import-correct-done">${esc(t('project_import.correct_done'))}</button>
              <button type="button" class="btn ghost sm" data-act="correct-cancel" data-testid="import-correct-cancel">${esc(t('project_import.correct_cancel'))}</button></span></li>`;
      }
      const text = corrected ? esc(t('project_import.said_corrected', { text: c.corrections[f.key] })) : prose(said);
      const source = corrected ? `<span class="badge" data-testid="import-corrected">${esc(t('project_import.corrected'))}</span>`
        : `<span class="muted small">${placeHtml(f.where)}</span>`;
      return `<li class="pi-understood" data-testid="import-understood-line" data-key="${esc(f.key)}"${corrected ? ' data-corrected="true"' : ''}>
          <span class="pi-line-value">${text}</span>${source}
          <button type="button" class="link-btn small" data-act="correct" data-key="${esc(f.key)}" data-testid="import-correct">${esc(t('project_import.correct'))}</button></li>`;
    }

    // #142: the repository's own workflows, to review and accept (Workflows › Definitions at the first one not accepted)
    function workflowsLine() {
      const entries = M.repoWorkflowEntries(cur().repoWorkflows);
      if (!entries.length) return '';
      const waiting = entries.find((/** @type {any} */ e) => !e.accepted);
      const names = entries.map(M.repoWorkflowName).filter(Boolean).join(', ');
      const act = waiting ? `<button type="button" class="btn sm" data-act="review-accept" data-file="${esc(waiting.file || '')}" data-testid="import-accept-repo-workflows">${esc(t('onboarding.review_and_accept'))}</button>`
        : `<span class="badge">${esc(t('project_import.workflows_accepted'))}</span>`;
      return `<li class="pi-understood" data-testid="import-understood-line" data-key="workflows"><span class="pi-line-label">${esc(t('project_import.fact_workflows'))}</span>
          <strong class="pi-line-value text-cut" title="${esc(names)}">${esc(names)}</strong>${act}</li>`;
    }

    function understood() {
      const c = cur();
      const facts = factsOf(c.onboarding);
      const ctx = contextOf(facts);
      const said = facts.map((f) => /** @type {[any, string]} */ ([f, sentence(f, ctx)])).filter(([f, s]) => s || Object.prototype.hasOwnProperty.call(c.corrections, f.key));
      // #720: two blocks, the project and the team, one sentence per line
      const group = (/** @type {string} */ id, /** @type {[any, string][]} */ items) => (items.length ? `<section class="pi-understood-group" data-testid="import-understood-group" data-group="${id}">
            <h2 class="pi-group-title">${esc(t(`project_import.understood_${id}`))}</h2>
            <ul class="pi-lines">${items.map(([f, s]) => line(f, s)).join('')}</ul></section>` : '');
      const team = said.filter(([f]) => TEAM_FACTS.includes(f.key));
      const groups = group('project', said.filter(([f]) => !TEAM_FACTS.includes(f.key))) + group('team', team);
      const workflows = workflowsLine();
      return `<div class="pi-column pi-centered">
          ${title(t('project_import.understood_title'))}
          <p class="muted pi-line">${esc(t('project_import.understood_line'))}</p>
          ${notReady()}${manifestIssues()}${noAi()}
          ${groups || workflows ? `${groups}${workflows ? `<ul class="pi-lines">${workflows}</ul>` : ''}` : `<p class="muted" data-testid="import-understood-empty">${esc(t('project_import.nothing_read'))}</p>`}
          <div class="pi-actions"><button type="button" class="btn primary pi-primary" data-act="confirm" data-testid="import-confirm"${c.busy ? ' disabled' : ''}>${esc(t('project_import.confirm'))}</button></div>
        </div>`;
    }

    // ---- a question ------------------------------------------------------------------------------------------------

    /** @param {boolean} ready */
    const question = (ready) => (ready ? '<div id="import-question"></div>'
      : `<div class="pi-column pi-centered" data-testid="import-question-waiting">${title(t('project_import.question_waiting_title'))}
          <p class="muted pi-line" role="status">${SPINNER} ${esc(t('project_import.question_waiting'))}</p></div>`);

    /**
     * #720: a fact of the readings as its sentence and where it was seen, else one of `facts` (the import works some out
     * besides the readings: remote, canPush, folder); null when it is not known or not said
     * @param {string} key @param {Record<string, any>} [facts]
     */
    function said(key, facts = {}) {
      const list = factsOf(cur().onboarding);
      const f = list.find((x) => x.key === key) || (WORKED_OUT.includes(key) && known(facts[key]) ? { key, value: facts[key] } : null);
      // the platform's name is the import's own (shownNames: the platform's label, else the address's host)
      const text = f ? sentence(f, contextOf(list), { platform: facts.platform }) : '';
      // #776: a place that is not a file nor a command is said in words (`place`), never "seen in ."
      const place = f && known(f.where) ? placeOf(f.where) : '';
      return text ? { text, where: place ? '' : String(f.where || ''), place } : null;
    }

    return { actions, choose, docsFacts, factsOf, folder: folderScreen, header, internalFacts: INTERNAL_FACTS, manifestIssues, nameNote, notReady, question, reading, repoList, said, title, understood };
  };
})();
