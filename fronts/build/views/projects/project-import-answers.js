/* global t */
// @ts-check
// #607: the project import's answers: what the rules (packages/shared/import-rules.js) are given and what they say with the
// person's answers over it. No markup, no channel. window.ProjectImportAnswers({ cur, factsOf, project }) gives the import,
// over its state (`cur()`: onboarding, corrections, answers, manifest, notes, seen, viaFolder; project(): the record):
// - read() → { facts, given, recs, view, names, team }, computed anew at each call:
//   - facts: every fact of the readings done (factsOf), then what the repository declares (.craftorio/project.yaml
//     `branches`), then the corrections of "What I understood" (correctedValue), then the branches the person picked
//     (answers.work_branch, answers.production_branch); canPush from the state's access.push ("no" once the fork offer
//     was declined, #865: working locally never pushes), remote and the names the
//     texts show (repo, platform, ciName, file…) from the project's address. A project with no address has no `remote`:
//     nothing is locked, it may be put online later; its platform's name is the platforms in general (#776);
//   - given: the decided answers (decided()) under the person's own; recs / view: ImportRules.recommend / view with them,
//     a decided answer being the recommended one, with its own reason;
// - decided(): what is settled before the person answers: the fork offer's "Work locally" (local), else what the
//   repository's manifest declares (its mode, its test order, its auto-merge), which wins over what the history says;
// - value(id, read?) the answer in force (the person's while it exists for the project, else the recommended one);
//   own(id) whether the person gave it; asked(read?) the ids of the questions with a screen, in order;
// - branches: the questions whose answer is a branch (#720); suggested(id) their recommendation as read, without the
//   person's own pick (read(skip) leaves those answers out); only the corrections that changed a fact are `corrected`;
// - answer(id, option): only what differs from the recommended answer is kept (so a later answer recomputes the rest);
//   notes[<question>] says what it changed on the questions already seen (ImportRules.whatChanged);
// - pickBranch(name, marked): the work branch, `marked` (the option of test_environment marked now) kept as the answer;
// - fromProject(record, hints) → a project of today's settings as answers (ImportRules.fromSettings);
//   inForce(record, kept) (#608, the project's settings › How it works): the state's answers set to the ones in force, the
//   record's settings over the answers kept: a setting that holds less than its answer (mode, auto-merge) keeps the
//   answer while both agree, else the setting wins; one that says the recommended answer is left out, as answer() does, so it
//   still moves with the others; returns each setting's answer. cur().declaredMode: the way of working the project
//   already has, which exists for it whatever the readings say;
// - order(read?) → the questions with a screen, tests_where after ai_merge when it exists;
//   fromClassic(picks) → the answers of an import left half done in the dialog before this one;
// - platformName(): that platform's name, for the texts said outside the rules (the readings' sentences, #776);
// - testsWhere(read?) → 'local' | 'ci' | null: null when it does not exist (no pull request, or no CI on them);
// - text(key, read, extra?) a catalog text with the names filled, one person or a team; warning(read) the line about a work
//   branch that looks wrong (idle for IDLE_DAYS, or production's), '' else.
// Uses app.js globals (t, uiLocale), window.ImportRules, window.OnboardingModel and window.Platforms.

(function () {
  const DAY = 86400000;
  const IDLE_DAYS = 60;
  const K = 'project_import.';
  // the CI's name from the file it was read in
  /** @type {[RegExp, string][]} */
  const CI_NAMES = [
    [/^\.github\/workflows\//, 'GitHub Actions'],
    [/^\.gitlab-ci\.yml/, 'GitLab CI'],
    [/^\.circleci\//, 'CircleCI'],
    [/^azure-pipelines/, 'Azure Pipelines'],
    [/^Jenkinsfile/, 'Jenkins'],
  ];
  const isFile = (/** @type {any} */ where) => /\.[a-z]+(:\d+)?$/i.test(String(where || ''));
  // the feature workflow's test_order input and the question's answer, both ways (project-import-summary.js saves it)
  /** @type {Record<string, string>} */
  const ANSWER_OF_ORDER = { code_first: 'after', e2e_first: 'before' };
  const TEST_ORDER = {
    toAnswer: ANSWER_OF_ORDER,
    toInput: Object.fromEntries(Object.entries(ANSWER_OF_ORDER).map(([input, answer]) => [answer, input])),
  };

  /** @param {{ cur: () => any, factsOf: (onboarding: any) => any[], project: () => any }} deps */
  window.ProjectImportAnswers = function ({ cur, factsOf, project }) {
    const R = window.ImportRules;
    const M = window.OnboardingModel;
    const known = R.known;

    /** a correction's text as the fact's value the rules read; undefined when it says none of them @param {string} key @param {string} text */
    function correctedValue(key, text) {
      const given = String(text || '').trim();
      if (['baseBranch', 'releaseBranch'].includes(key)) return given || undefined;
      const values = R.FACTS[key];
      if (!values || !given) return undefined;
      const low = given.toLowerCase();
      const same = values.find((/** @type {any} */ v) => String(v).toLowerCase() === low);
      if (same !== undefined) return same;
      if (key === 'people' && /\d/.test(low)) return Number(low.match(/\d+/)?.[0]) > 1 ? 'many' : 'one';
      const says = (/** @type {string} */ name) => low === t(`${K}value_${name}`).toLowerCase();
      if (says('yes')) return [true, 'yes', 'found'].find((v) => values.includes(v));
      if (says('no') || says('none')) return [false, 'no', 'none', 'nothing'].find((v) => values.includes(v));
      return undefined;
    }

    /** the `changes` option a run mode stands for, by whether people work alone @param {any} mode @param {any} people */
    const changesOfMode = (mode, people) => (mode === 'remote' && people === 'one' ? 'solo-pr' : mode === 'local' && people === 'many' ? 'team-direct' : mode);

    const manifest = () => cur().manifest;
    const repoUrl = () => { const url = String(project()?.repo || cur().model.repository || ''); return M.isGitUrl(url) ? url : ''; };
    const platform = () => (repoUrl() ? window.Platforms?.projectPlatform?.({ platform: project()?.platform, repo: repoUrl() }) || null : null);

    function decided() {
      const fork = cur().onboarding?.fork?.status;
      /** @type {Record<string, { option: string, reason: string }>} */
      const out = {};
      const declare = (/** @type {string} */ id, /** @type {any} */ option) => {
        const q = R.questions.find((/** @type {any} */ x) => x.id === id);
        if (q?.options?.includes(option)) out[id] = { option, reason: t(`${K}why_manifest`) };
      };
      const m = manifest();
      const inputs = { ...(m?.mode ? { mode: m.mode } : {}), ...(m?.importInputs || { ...m?.kinds?.fix?.inputs, ...m?.kinds?.feature?.inputs }) };
      const seen = factsOf(cur().onboarding);
      const existingFork = seen.some((/** @type {any} */ f) => f.key === 'landing' && f.value === 'fork');
      if (fork === 'declined') out.changes = { option: 'local', reason: t(`${K}changes_why_work_locally`) };
      else if ((!existingFork || inputs.mode === 'fork') && !['created', 'reused'].includes(fork)) {
        const people = seen.find((/** @type {any} */ f) => f.key === 'people')?.value;
        declare('changes', changesOfMode(inputs.mode, people));
      }
      declare('test_order', TEST_ORDER.toAnswer[String(inputs.test_order)]);
      if (typeof m?.auto_merge?.enabled === 'boolean') declare('ai_merge', R.fromSettings({ auto_merge: m.auto_merge }).ai_merge);
      return out;
    }

    /** the platform's name the texts show: its label, else its address's host, else the platforms in general (#776) @param {any} [at] */
    const platformName = (at = repoUrl() ? window.Platforms?.parseRepoUrl?.(repoUrl()) : null) => platform()?.label || at?.host || t(`${K}platform_general`);

    /** the names the texts show, from the project's address and where the facts were seen @param {any[]} list */
    function shownNames(list) {
      const where = (/** @type {string} */ key) => String(list.find((f) => f.key === key)?.where || '');
      const at = repoUrl() ? window.Platforms?.parseRepoUrl?.(repoUrl()) : null;
      const ci = CI_NAMES.find(([re]) => re.test(where('ci')))?.[1];
      const versions = list.find((f) => f.key === 'versions')?.value;
      /** @type {Record<string, any>} */
      const names = {
        ciName: ci || t(`${K}ci_general`),
        next: !versions || versions === 'none' ? '1.0.0' : 'x.y.z', // i18n-ignore
        // #776: a project with no address names no platform of its own, never a raw {platform}
        platform: platformName(at),
        repo: at?.path,
        // the address the platform's words are found by when its name is only a host (ImportRules.platformWords)
        repoUrl: repoUrl() || undefined,
      };
      if (isFile(where('mainPublishes'))) names.file = where('mainPublishes').replace(/:\d+$/, '');
      if (isFile(where('testBranchPublishes'))) names.testFile = where('testBranchPublishes');
      if (isFile(where('previews'))) names.previewFile = where('previews');
      return names;
    }

    /**
     * the person's corrections over the facts `f` (the branches apart, over the manifest's): returns the branches said and
     * the keys whose correction changed a fact (#720: a correction the import did not understand changes nothing)
     * @param {Record<string, any>} f @param {Record<string, string>} corrections
     */
    function corrected(f, corrections) {
      const branches = manifest()?.branches;
      const said = { baseBranch: branches?.work, releaseBranch: branches?.production };
      /** @type {string[]} */
      const changed = [];
      for (const [key, text] of Object.entries(corrections)) {
        const value = correctedValue(key, text);
        if (value === undefined) continue;
        const before = [f[key], f.n];
        if (['baseBranch', 'releaseBranch'].includes(key)) said[/** @type {'baseBranch'} */ (key)] = value;
        else f[key] = value;
        // the person's own count of people, never the history's
        if (key === 'people') f.n = Number(String(text).match(/\d+/)?.[0]) || undefined;
        if (key === 'mainPublishes') { delete f.provider; delete f.publications; }
        if (value !== before[0] || (key === 'people' && f.n !== before[1])) changed.push(key);
      }
      return { changed, said };
    }

    /** The branches the person named (corrected or chosen) replace the ones read, in place.
     * @param {Record<string, any>} f @param {Record<string, string>} said @param {Record<string, any>} answers @param {string[]} skip */
    function chosenBranches(f, said, answers, skip) {
      if (known(answers.work_branch) && !skip.includes('work_branch')) said.baseBranch = answers.work_branch;
      if (known(answers.production_branch) && !skip.includes('production_branch')) said.releaseBranch = answers.production_branch;
      if (known(said.releaseBranch)) f.releaseBranch = said.releaseBranch;
      if (known(said.baseBranch)) f.baseBranch = said.baseBranch;
      // another branch than the one read: whether there is a test branch follows it
      if (known(said.baseBranch) || known(said.releaseBranch)) f.testBranch = f.baseBranch && f.baseBranch !== (f.releaseBranch || R.namesOf({}).main) ? 'yes' : 'no';
      if (known(f.baseBranch)) f.test = f.baseBranch;
    }

    /** @param {string} declaredOption @param {string[]} [skip] answers left out (a branch question's own, to know what was read) */
    function facts(declaredOption, skip = []) {
      const declaredMode = R.modeOfChanges(declaredOption);
      const c = cur();
      const list = factsOf(c.onboarding);
      /** @type {Record<string, any>} */
      const f = { ...shownNames(list) };
      for (const x of list) f[x.key] = x.value;
      f.n = list.find((x) => x.key === 'people')?.count;
      // #720: the reading's proof of what main publishes (the platform's deployments: how many, by whom)
      const published = list.find((x) => x.key === 'mainPublishes')?.evidence;
      if (published?.provider && published.production > 0) Object.assign(f, { provider: published.provider, publications: published.production });
      if (declaredMode === 'fork') f.manifestMode = 'fork';
      const { changed, said } = corrected(f, c.corrections || {});
      chosenBranches(f, said, c.answers, skip);
      const push = c.onboarding?.access?.push;
      if (typeof push === 'boolean') f.canPush = push ? 'yes' : 'no';
      // #865: "Work locally" answers the offer made to a repository the person cannot push to: nothing is pushed
      if (c.onboarding?.fork?.status === 'declined') f.canPush = 'no';
      if (repoUrl()) f.remote = platform() ? 'platform' : 'other';
      // a way of working the repository declares exists, whatever its server
      if (f.remote === 'other' && ['remote', 'fork'].includes(declaredMode)) delete f.remote;
      // the folder is the project's own door (Use a folder): with an address, where it comes from is asked
      if (c.viaFolder && f.remote === 'platform') f.folder = 'with-remote';
      return { changed, f };
    }

    /** @param {string[]} [skip] the person's answers left out of the facts (production_branch, work_branch) */
    function read(skip = []) {
      const set = decided();
      const { changed, f } = facts(cur().declaredMode || set.changes?.option || '', skip);
      const given = { ...Object.fromEntries(Object.entries(set).map(([id, d]) => [id, d.option])), ...cur().answers };
      for (const id of skip) delete given[id];
      // #720: the facts the person's corrections changed: a recommendation they decide says it follows the correction
      const opts = { corrected: changed };
      const recs = R.recommend(f, given, undefined, opts);
      const view = R.view(f, given, undefined, opts);
      for (const [id, d] of Object.entries(set)) {
        if ((recs[id].unavailable || []).includes(d.option)) continue;
        // the manifest's reason, never the correction's
        Object.assign(recs[id], d);
        delete recs[id].corrected;
        view[id].recommended = { id: d.option, reason: d.reason };
      }
      return { changed, facts: f, given, names: R.namesOf(f), recs, team: R.teamOfChanges(valueIn(recs, given, 'changes')), view };
    }
    /** @typedef {ReturnType<typeof read>} Read */

    // #720: the questions whose answer is a branch's name (one card, the branch picked in it): the facts follow the branch
    // picked, so what the reading recommends is read without it (suggested())
    const BRANCHES = ['production_branch', 'work_branch'];
    /** the reading's recommendation of a branch question, without the person's own pick @param {string} id */
    const suggested = (id) => read([id]).recs[id];
    function valueIn(/** @type {any} */ recs, /** @type {any} */ given, /** @type {string} */ id) {
      const r = recs[id];
      const v = given[id];
      // a question with no options (a branch's) takes any value
      const exists = known(v) && !r.hidden && (!r.options || r.options.includes(v)) && !(r.unavailable || []).includes(v);
      return exists ? v : r.option;
    }
    const value = (/** @type {string} */ id, r = read()) => valueIn(r.recs, r.given, id);
    const recommendedOf = (/** @type {string} */ id, /** @type {any} */ r) => (BRANCHES.includes(id) ? suggested(id) : r.recs[id]).option;
    const own = (/** @type {string} */ id, r = read()) => known(cur().answers[id]) && value(id, r) === cur().answers[id] && recommendedOf(id, r) !== cur().answers[id];
    /** @returns {string[]} */
    const asked = (r = read()) => R.questions.map((/** @type {any} */ q) => q.id).filter((/** @type {string} */ id) => r.recs[id].asked);

    // #720: every question's screen in order, tests_where right after ai_merge when the tests can run on CI
    /** @returns {string[]} */
    const order = (r = read()) => asked(r).flatMap((q) => (q === 'ai_merge' && testsWhere(r) !== null ? [q, 'tests_where'] : [q]));

    const text = (/** @type {string} */ key, /** @type {Read} */ r, /** @type {Record<string, any>} */ extra = {}) => {
      const names = { ...r.names, lands: r.recs.work_branch.option, ...extra };
      return R.say(`${K}${key}`, names, r.team);
    };

    /** @param {string} id @param {string} option */
    function answer(id, option) {
      const c = cur();
      const before = read();
      const next = { ...c.answers };
      // a branch question's recommendation is the reading's, without the branch picked (#720)
      if (recommendedOf(id, before) === option) delete next[id];
      else next[id] = option;
      c.answers = next;
      const after = read();
      c.notes = {};
      for (const x of R.whatChanged(after.facts, before.given, after.given)) {
        if (c.seen.has(x.question) && x.question !== id && !known(next[x.question])) c.notes[x.question] = x.note;
      }
    }

    /** @param {string} name @param {string} marked */
    function pickBranch(name, marked) {
      const c = cur();
      c.answers = { ...c.answers, work_branch: name };
      const r = read();
      if (r.recs.test_environment.option === marked) delete c.answers.test_environment;
      else c.answers.test_environment = marked;
    }

    function testsWhere(r = read()) {
      if (R.modeOfChanges(value('changes', r)) === 'local' || r.facts.ci !== 'pr+release' || r.facts.tests === 'none') return null;
      return cur().answers.tests_where === 'ci' ? 'ci' : 'local';
    }

    /** months or days without a commit, in words ("7 months"); '' for a branch in use or not known @param {string} name */
    function idleTime(name) {
      const at = Date.parse((cur().hints?.branchList || []).find((/** @type {any} */ b) => b.name === name)?.lastCommitAt);
      const days = Math.floor((Date.now() - at) / DAY);
      if (!(days >= IDLE_DAYS)) return '';
      const [n, unit] = days >= 365 ? [Math.floor(days / 365), 'year'] : [Math.floor(days / 30), 'month'];
      return new Intl.NumberFormat(typeof uiLocale === 'function' ? uiLocale() : undefined, { style: 'unit', unit, unitDisplay: 'long' }).format(n);
    }
    function warning(r = read()) {
      const branch = r.names.test;
      if (!['branch', 'local'].includes(value('test_environment', r)) || !known(r.facts.baseBranch)) return '';
      const time = idleTime(branch);
      if (time) return t(`${K}branch_idle`, { branch, time });
      // said of a branch the person chose, not of a project that only has one
      return known(cur().answers.work_branch) && branch === r.names.main ? t(`${K}branch_same`, { branch }) : '';
    }

    /** @param {any} p the record @param {any} hints projectInputHints' */
    function fromProject(p, hints) {
      const run = p?.runDefaults || {};
      const inputs = p?.workflowInputs?.feature || {};
      const release = (p?.workflows || []).find((/** @type {any} */ w) => w.name === 'release')?.variant;
      const order = TEST_ORDER.toAnswer[inputs.test_order || hints?.runDefaults?.test_order];
      const answers = R.fromSettings({
        ask_first: Array.isArray(p?.sensitivePaths) ? (p.sensitivePaths.length ? 'marked' : 'none') : undefined,
        auto_merge: typeof p?.autoMerge?.enabled === 'boolean' ? p.autoMerge : undefined,
        baseBranch: run.base_branch,
        mode: run.mode || hints?.runDefaults?.mode,
        push_after_merge: inputs.push_after_merge,
        release,
        releaseBranch: p?.productionBranch,
      });
      return { ...answers, ...(order ? { test_order: order } : {}), ...(run.tests_where === 'ci' ? { tests_where: 'ci' } : {}) };
    }

    /**
     * @param {any} record the settings in force, as a project's record @param {Record<string, any>} kept the answers kept
     * @returns {Record<string, any>} each setting's answer
     */
    function inForce(record, kept) {
      const from = fromProject(record, null);
      /** @type {string[]} */
      const ids = ['source', ...R.questions.filter((/** @type {any} */ q) => q.setting || q.id === 'test_order').map((/** @type {any} */ q) => q.id)];
      /** @type {Record<string, any>} */
      const set = { ...Object.fromEntries(ids.map((id) => [id, from[id]])), source: project()?.repo && !record.repo ? 'folder' : 'repository' };
      const on = (/** @type {string} */ option) => option !== 'see_first';
      /** @type {Record<string, (r: Read) => any>} what the setting does not say of its answer */
      const finer = {
        ai_merge: () => (known(kept.ai_merge) && on(kept.ai_merge) === on(set.ai_merge) ? kept.ai_merge : set.ai_merge),
        changes: (r) => [kept.changes, r.recs.changes.option].find((option) => known(option) && R.modeOfChanges(option) === set.changes) || changesOfMode(set.changes, r.facts.people),
        test_order: () => (kept.test_order === 'without' && set.test_order === 'after' && record.workflowInputs?.feature?.no_tests === 'continue' ? 'without' : set.test_order),
      };
      const c = cur();
      c.answers = Object.fromEntries(Object.entries(kept).filter(([id]) => !ids.includes(id) && id !== 'tests_where'));
      if (from.tests_where) c.answers.tests_where = from.tests_where;
      // in order: each recommendation reads the answers before it
      for (const id of ids) {
        if (!known(set[id])) { delete set[id]; continue; }
        const r = read();
        set[id] = finer[id]?.(r) ?? set[id];
        // #573: the push is never moved by a recommendation
        if (id === 'push' || set[id] === kept[id] || set[id] !== recommendedOf(id, r)) c.answers = { ...c.answers, [id]: set[id] };
      }
      return set;
    }

    /** @param {any} picks the saved picks of the dialog before this import */
    function fromClassic(picks) {
      const w = picks?.workflows || {};
      const [, mode, order] = String(w.feature || '').match(/^(local|remote|fork)-(code|e2e)$/) || [];
      return {
        ...R.fromSettings({ mode, release: w.release }),
        ...(order ? { test_order: order === 'e2e' ? 'before' : 'after' } : {}),
      };
    }

    const sensitivePaths = () => [...new Set((cur().onboarding?.readings?.sensitive?.facts || [])
      .filter((/** @type {any} */ f) => f.key === 'sensitive' && f.value === 'found').map((/** @type {any} */ f) => f.path || f.where))];

    return { answer, asked, branches: BRANCHES, fromClassic, fromProject, inForce, order, own, pickBranch, platformName: () => platformName(), read, sensitivePaths, suggested, testOrder: TEST_ORDER, testsWhere, text, value, warning };
  };
})();
