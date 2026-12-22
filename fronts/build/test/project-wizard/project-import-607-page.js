// A test helper (not a test): the full-screen project import's questions (#607) on the whole page, over a small real DOM
// (packages/ui-kit/test/agent-chat-page-harness.js), the engine faked at window.api. The fake keeps what the engine
// keeps: the project's record (updateProject merges its patch, key by key, as projects.js does), its saved step and
// picks (saveOnboardingWizard, on the record too, `finished` kept as the engine does) and whether it is finished (finishOnboarding, the project then active). Settings without
// Developer mode nor any switch: the new import is everybody's. Used by project-import-questions-607.test.js and
// project-import-doors-607.test.js. It calls no test() at load; assertions compare strings, booleans and plain data.
const assert = require('node:assert/strict');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
const W = require('../project-wizard-helpers');

const { PID, clone } = W;
const REPO = 'https://github.com/acme/web-shop.git';
const UNDERSTOOD = { step: 'understood', picks: {}, finished: false };
const DAY = 86400000;
const daysAgo = (n) => new Date(Date.now() - n * DAY).toISOString();

// what a project of one person says with nothing else known (the readings' facts, import-rules-data.js FACT_VALUES)
const ALONE = {
  history: 'yes', people: 'one', landing: 'direct', testBranch: 'no', releaseBranches: 'no', baseBranch: 'main', releaseBranch: 'main',
  tests: 'none', ci: 'none', mainPublishes: 'nothing', versions: 'none', rc: 'no', tagPublishes: 'no', sensitive: 'none',
};
const TEAM = { ...ALONE, people: 'many', landing: 'reviewed', tests: 'unit', ci: 'pr+release', versions: 'manual', tagPublishes: 'yes' };
// a team whose `stage` branch updates a test environment
const STAGE = { ...TEAM, testBranch: 'yes', testBranchPublishes: 'environment', baseBranch: 'stage', mainPublishes: 'customers', sensitive: 'found' };
// one person, `develop` for testing on the computer, `main` goes to the customers
const DEVELOP = { ...ALONE, testBranch: 'yes', baseBranch: 'develop', tests: 'unit', ci: 'release', mainPublishes: 'customers', versions: 'manual' };

const READING_OF = {
  baseBranch: 'branches', releaseBranch: 'branches', releaseBranches: 'branches', testBranch: 'branches', testBranchPublishes: 'branches',
  history: 'history', landing: 'history', people: 'history', sensitive: 'sensitive', tests: 'tests',
  build_command: 'tests', near_empty: 'tests', tests_pass_empty: 'tests',
};
function readingsOf(facts) {
  const out = Object.fromEntries(['history', 'branches', 'ci', 'tests', 'docs', 'sensitive'].map((id) => [id, { status: 'done', facts: [] }]));
  for (const [key, value] of Object.entries(facts)) {
    const found = key === 'sensitive' && Array.isArray(value) ? value.map((where) => ({ key, value: 'found', where })) : [{ key, value, where: 'package.json' }];
    out[READING_OF[key] || 'ci'].facts.push(...found);
  }
  return out;
}

const MODE = { type: 'string', enum: ['local', 'remote', 'fork'], default: 'local', project: true };
const wf = (name, inputs = { task: {}, mode: MODE }) => ({ file: `${name}.yaml`, name, category: 'build', origin: 'bundled', inputs });
const WORKFLOWS = [wf('feature'), wf('fix'), wf('refactor'), wf('chore'), wf('write-doc', { task: {} }), wf('release', {})];
const HINTS = {
  language: 'js', branches: ['main'], defaultBranch: 'main', detectedKind: 'frontend', runDefaults: { test_command: 'npm test', check_command: 'npm run lint' },
  branchList: [{ name: 'develop', lastCommitAt: daysAgo(2) }, { name: 'homolog', lastCommitAt: daysAgo(215) }, { name: 'main', lastCommitAt: daysAgo(1) }, { name: 'stage', lastCommitAt: daysAgo(1) }],
};

/**
 * The page booted. `facts`: what the readings say; `access`: the repository's push permission; `fork`: the fork offer's
 * state (#865: { status: 'declined' } once "Work locally" was chosen); `wizard`: the saved step
 * and picks; `project`: more of the project's record (null: no project yet); `manifest`, `hints`, `lang`, `settings`;
 * `api`: more window.api methods, over these. page.record: the fake engine's { project, wizard }.
 */
async function importPage({ facts = ALONE, access = { push: true }, fork = null, wizard = UNDERSTOOD, project = {}, manifest = null, repoWorkflows = [], hints = {}, lang = 'en', settings = {}, api = {} } = {}) {
  const record = {
    wizard: clone(wizard),
    project: project && { id: PID, name: 'Web Shop', repo: REPO, folder: '/ws/repos/web-shop', status: 'ready', exists: true, active: false, onboarding: { ...clone(wizard), finished: false }, ...clone(project) },
  };
  const state = () => ({ ...clone(W.ANALYZED), access: clone(access), ...(fork ? { fork: clone(fork) } : {}), readings: readingsOf(facts), wizard: clone(record.wizard) });
  const page = await loadPage({
    api: {
      getSettings: async () => ({ setupDone: true, language: { interface: lang }, ...settings }),
      listProjects: async () => (record.project ? [clone(record.project)] : []),
      listWorkflows: async (opts) => clone(opts?.repositoryOnly ? repoWorkflows : WORKFLOWS),
      onboardingAccounts: async () => [],
      onboardingRepos: async () => [],
      onboardingStatus: async () => state(),
      // as the engine's saveWizard: `finished` kept from the project's record, the step and picks saved on it
      saveOnboardingWizard: async ({ step, picks }) => {
        record.wizard = { step, picks: clone(picks), finished: record.project?.onboarding?.finished === true };
        if (record.project) record.project = { ...record.project, onboarding: clone(record.wizard) };
        return state();
      },
      projectInputHints: async () => ({ ...clone(HINTS), ...clone(hints) }),
      projectManifest: async () => clone(manifest),
      seedEstimate: async () => ({ costUsd: 0.4, free: false, basis: 2 }),
      architectureEstimate: async () => ({ estimate: { usd: 1.2, basis: 2 } }),
      askOracleQuestion: async () => ({ kind: 'typed', text: 'The Oracle answers this.', offer: null, costUsd: 0, durationMs: 1 }),
      updateProject: async (_id, patch) => { record.project = { ...record.project, ...clone(patch) }; return clone(record.project); },
      finishOnboarding: async () => {
        record.wizard = { ...record.wizard, finished: true };
        record.project = { ...record.project, active: true, onboarding: clone(record.wizard) };
        return state();
      },
      ...api,
    },
  });
  return Object.assign(page, { record, state });
}

// ---- reading the screen --------------------------------------------------------------------------------------------

const plain = (el) => String(el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const root = (page) => page.$('#project-import');
const shown = (page, id) => { const el = page.$(`#${id}`); return !!el && !el.hidden; };
const screen = (page) => (shown(page, 'project-import') ? root(page).getAttribute('data-screen') : null);
const within = (el, testid) => Array.from(el?.querySelectorAll(`[data-testid="${testid}"]`) || []);
const parts = (page, testid) => within(root(page), testid);
const part = (page, testid) => parts(page, testid)[0] || null;
const option = (page, id) => parts(page, 'question-option').find((el) => el.getAttribute('data-option-id') === id) || null;
// an option's card: the radio, or the question-card that holds it
const card = (page, id) => { const el = option(page, id); return el?.closest('[data-testid="question-card"]') || el; };
const marked = (page) => parts(page, 'question-option').filter((el) => el.getAttribute('aria-checked') === 'true').map((el) => el.getAttribute('data-option-id')).join(',');
const line = (page, key) => parts(page, 'import-summary-line').find((el) => el.getAttribute('data-key') === key) || null;
const lineKeys = (page) => parts(page, 'import-summary-line').map((el) => el.getAttribute('data-key'));
const onScreen = (page, name, why = '') => assert.equal(screen(page), name, `the import is on its screen "${name}"${why ? ` (${why})` : ''}`);

// ---- what the person does --------------------------------------------------------------------------------------------

/** Clicks a control as a person does: it takes the focus first. `what` names it when it is not there. */
async function click(page, el, what) {
  assert.equal(!!el, true, `the import shows ${what} (screen ${screen(page)})`);
  el.focus();
  el.click();
  await settle(15);
}
const press = (page, testid) => click(page, part(page, testid), `data-testid="${testid}"`);

/** The project's import opened where it was saved (window.ProjectImport.open). */
async function open(page) {
  page.run(`window.ProjectImport.open({ projectId: ${JSON.stringify(PID)} })`);
  await settle(20);
}

/** The import opened on "What I understood", then That's right: the first question. */
async function toQuestions(opts) {
  const page = await importPage(opts);
  await open(page);
  onScreen(page, 'understood');
  await press(page, 'import-confirm');
  // #720: every question is asked; the ones before "changes" (tasks) are agreed with
  for (let i = 0; i < 3 && screen(page) !== 'changes' && part(page, 'question-main'); i++) await press(page, 'question-main');
  onScreen(page, 'changes', 'the first question about how changes land, after "What I understood"');
  return page;
}

/** Marks `id` on the question on screen. */
const mark = (page, id) => click(page, option(page, id), `the option "${id}"`);

/** Answers the question on screen: `id` marked first when given, else the one already marked; the main button. */
async function answer(page, id = null) {
  if (id) await mark(page, id);
  await press(page, 'question-main');
}

/** The question screens from here to "All right?", agreeing with each: their names, in order. */
async function agree(page) {
  const seen = [];
  while (screen(page) !== 'summary') {
    assert.equal(seen.length < 25, true, `the end comes after the questions (seen: ${seen.join(', ')})`);
    seen.push(screen(page));
    await answer(page);
  }
  return seen;
}

/** From the start to "All right?", agreeing with every recommendation. */
async function toSummary(opts) {
  const page = await toQuestions(opts);
  await agree(page);
  return page;
}

/** Change on the line `key` of "All right?". */
async function change(page, key) {
  assert.equal(!!line(page, key), true, `"All right?" has the line "${key}" (screen ${screen(page)}: ${lineKeys(page).join(', ')})`);
  await click(page, within(line(page, key), 'import-summary-change')[0], `Change on the line "${key}"`);
}

/** Picks `name` in the branch list of the marked card, found through the filter. → the names the filter left */
async function pickBranch(page, name, typed = name) {
  await click(page, within(card(page, marked(page)), 'question-pick')[0], 'the branch in the marked card');
  const filter = part(page, 'question-pick-filter');
  assert.equal(!!filter, true, 'the branch list has a filter');
  page.dom.type(filter, typed);
  await settle(5);
  const items = parts(page, 'question-pick-item').filter((el) => !el.hidden);
  const names = items.map((el) => el.getAttribute('data-value'));
  await click(page, items.find((el) => el.getAttribute('data-value') === name), `the branch "${name}" in the list (${names.join(', ')})`);
  return names;
}

/** The project's record as Activate saved it: every updateProject patch, the later ones over the earlier. */
const savedPatch = (page) => Object.assign({}, ...page.callsTo('updateProject').map(([, patch]) => clone(patch)));

/** Activate. The probe is offered on the project's page after it (#627): left for later, unless `offer` is 'open'. */
async function activate(page, { offer = 'later' } = {}) {
  onScreen(page, 'summary');
  await press(page, 'import-activate');
  await settle(20);
  const dialog = page.$('[data-testid="probe-offer"]');
  if (offer === 'open' || !dialog || dialog.closest('.hidden') || dialog.closest('[hidden]')) return;
  page.$('[data-testid="probe-offer-later"]').click();
  await settle(5);
}

module.exports = {
  ALONE,
  DEVELOP,
  PID,
  STAGE,
  TEAM,
  activate,
  agree,
  answer,
  card,
  change,
  click,
  clone,
  importPage,
  line,
  lineKeys,
  mark,
  marked,
  onScreen,
  open,
  option,
  part,
  parts,
  pickBranch,
  plain,
  press,
  root,
  savedPatch,
  screen,
  settle,
  shown,
  toQuestions,
  toSummary,
  within,
};
