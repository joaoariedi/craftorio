// A test helper (not a test): the project's settings opened on "How it works" (#608), on the whole page over a small real
// DOM. The page and its fake engine are the import's (../project-wizard/project-import-607-page.js: its facts, its
// readings, updateProject merging each patch into page.record.project key by key); here the project is an imported one
// (onboarding finished, its settings as the import saves them) and the workflows have the parameters the rows touch.
// The clicks search inside the settings' section only. Used by project-settings-how-608.test.js; it calls no test() at
// load, and every helper says what is missing instead of failing on null.
const assert = require('node:assert/strict');
const { ALONE, DEVELOP, PID, TEAM, clone, importPage, settle } = require('../project-wizard/project-import-607-page');

const MODE = { label: 'Mode', group: 'How it runs', type: 'string', enum: ['local', 'remote', 'fork'], default: 'local', project: true };
const workflow = (name, inputs) => ({ file: `${name}.yaml`, name, category: 'build', origin: 'bundled', steps: [], agents: {}, inputs: { task: {}, ...inputs } });
// the defaults are workflows/feature.yaml's own (the push off, the tests first)
const WORKFLOWS = [
  workflow('feature', {
    mode: MODE,
    push_after_merge: { label: 'Push after the merge', group: 'How it runs', type: 'string', enum: ['yes', 'no'], default: 'no', show_if: "mode == 'local'", project: true },
    test_order: { label: 'Test order', group: 'Tests', type: 'string', enum: ['e2e_first', 'code_first'], default: 'e2e_first', project: true },
    novel_knob: { label: 'Novel knob', group: 'Novel group', type: 'string', enum: ['alpha', 'beta'], default: 'alpha', project: true },
  }),
  workflow('fix', { mode: MODE, hotfix_lane: { label: 'Hotfix lane', group: 'Fix group', type: 'string', enum: ['normal', 'fast'], default: 'normal', project: true } }),
  workflow('refactor', { mode: MODE }),
  workflow('my-refactor', { mode: MODE }),
  workflow('chore', { mode: MODE }),
  workflow('write-doc', {}),
  workflow('release', {}),
];

/** The record's settings as the import saves them for `facts`, agreeing with each recommendation (no push saved). */
function importedSettings(facts) {
  return {
    autoMerge: { enabled: false },
    productionBranch: 'main',
    runDefaults: { base_branch: facts.baseBranch, mode: facts.people === 'many' ? 'remote' : 'local' },
    workflows: [{ name: 'feature' }, { name: 'fix' }, { name: 'release', variant: 'milestone' }],
  };
}

/**
 * The settings opened on `section` (null: none asked). `facts`: what the readings say; `answers`: the person's own ones
 * the import kept; `picks`: more of its picks; `forkChoice`: 'declined' once "Work locally" was chosen; `feature` / `fix`: the saved parameters of each kind (the tests after the code unless said);
 * `project`: more of the record, over it; `manifest`: the repository's file; `access`, `lang`, `api`: as importPage.
 */
async function settingsPage({ facts = DEVELOP, answers = {}, picks = {}, forkChoice, feature = {}, fix = null, project = {}, manifest = null, access, lang, api = {}, section = 'how' } = {}) {
  const onboarding = {
    step: 'summary', finished: true, ...(forkChoice ? { forkChoice } : {}),
    picks: { answers, corrections: { language: 'Elixir' }, name: 'Web Shop', seen: ['tasks', 'changes'], ...picks },
  };
  const page = await importPage({
    access, facts, lang, manifest, wizard: onboarding,
    project: {
      active: true, isGit: true, onboarding, ...importedSettings(facts), ...(manifest ? { manifest } : {}),
      workflowInputs: { feature: { test_order: 'code_first', ...feature }, ...(fix ? { fix } : {}) },
      ...project,
    },
    api: { listWorkflows: async () => clone(WORKFLOWS), ...api },
  });
  await openSettings(page, section);
  return page;
}

async function openSettings(page, section = 'how') {
  page.run(`openProjectView(${JSON.stringify(PID)}, { tab: 'settings' })`);
  await settle(40);
  if (section) await go(page, section);
}

/** The same project opened again in a new window, from the record the fake engine has now. */
async function reopen(page, facts) {
  const project = clone(page.record.project);
  const next = await importPage({ facts, project, wizard: project.onboarding, api: { listWorkflows: async () => clone(WORKFLOWS) } });
  await openSettings(next);
  return next;
}

// ---- reading the screen ---------------------------------------------------------------------------------------------

const q = (page, testid) => page.$(`[data-testid="${testid}"]`);
const textOf = (el) => String(el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const shown = (el) => !!el && !el.closest('[hidden], .hidden');
const attr = (el, name) => (el ? el.getAttribute(name) : null);

/** The How it works section, asserted to exist. */
function how(page) {
  const el = q(page, 'project-settings-section-how');
  assert.equal(!!el, true, 'the settings have the How it works section (project-settings-section-how)');
  return el;
}
const parts = (page, testid) => [...how(page).querySelectorAll(`[data-testid="${testid}"]`)];
const part = (page, testid) => parts(page, testid)[0] || null;
const partShown = (page, testid) => parts(page, testid).some(shown);
const rows = (page) => parts(page, 'project-how-row').filter(shown);
const rowIds = (page) => rows(page).map((el) => attr(el, 'data-question'));
function row(page, id) {
  const el = rows(page).find((x) => attr(x, 'data-question') === id);
  assert.equal(!!el, true, `the section has a row for "${id}" (rows: ${rowIds(page).join(', ') || 'none'})`);
  return el;
}
const inRow = (page, id, what) => textOf(row(page, id).querySelector(`[data-testid="project-how-${what}"]`));
const valueOf = (page, id) => inRow(page, id, 'value');
const reasonOf = (page, id) => inRow(page, id, 'reason');

function card(page) {
  const el = parts(page, 'project-how-card').find(shown);
  assert.equal(!!el, true, 'the question\'s card is open inside the section (project-how-card)');
  return el;
}
const inCard = (page, testid) => [...card(page).querySelectorAll(`[data-testid="${testid}"]`)];
const option = (page, id) => inCard(page, 'question-option').find((el) => attr(el, 'data-option-id') === id) || null;
const checked = (page) => inCard(page, 'question-option').filter((el) => attr(el, 'aria-checked') === 'true').map((el) => attr(el, 'data-option-id'));

/** What the choices just made moved: the ids, in alphabetical order; [] with no list. */
const movedIds = (page) => parts(page, 'project-how-changed-item').filter(shown).map((el) => attr(el, 'data-question')).sort();
const movedText = (page, id) => textOf(parts(page, 'project-how-changed-item').find((el) => shown(el) && attr(el, 'data-question') === id));

const unsaved = (page) => shown(q(page, 'project-settings-savebar'));
const updates = (page) => page.callsTo('updateProject');
const pressed = (page, input, value) => attr(q(page, `param-tile-${input}-${value}`), 'aria-pressed');

// ---- what the person does ---------------------------------------------------------------------------------------------

async function press(el, what) {
  assert.equal(!!el, true, `the page shows ${what}`);
  el.focus();
  el.click();
  await settle(20);
}
const click = (page, testid) => press(q(page, testid), `[data-testid="${testid}"]`);
const go = (page, section) => click(page, `project-settings-nav-${section}`);
async function params(page, kind = 'feature') {
  await go(page, 'params');
  await click(page, `params-kind-${kind}`);
}

const open = async (page, id) => {
  await press(row(page, id), `the row "${id}"`);
  card(page);
};
const back = (page) => press(part(page, 'project-how-back'), 'the way back to the list (project-how-back)');
/** The list again, whether confirming an answer went back to it by itself or not. */
async function toList(page) {
  if (partShown(page, 'project-how-card')) await back(page);
}

/** Answers the row `id` with `optionId`: its card, the option, the main button; then the list. */
async function choose(page, id, optionId) {
  await open(page, id);
  await press(option(page, optionId), `the option "${optionId}" of "${id}" (options: ${inCard(page, 'question-option').map((el) => attr(el, 'data-option-id')).join(', ')})`);
  await press(inCard(page, 'question-main')[0], 'the card\'s main button (question-main)');
  await toList(page);
}

/** Opens the branch list of the card on screen and types in its filter. → the filter */
async function filterBranches(page, typed) {
  await press(inCard(page, 'question-pick')[0], 'the branch in the card (question-pick)');
  const filter = inCard(page, 'question-pick-filter')[0];
  assert.equal(!!filter, true, 'the branch list has a filter (question-pick-filter)');
  page.dom.type(filter, typed);
  await settle(5);
  return filter;
}

/** Picks the branch `name` in the row `id`, and confirms it when the card waits for it. */
async function chooseBranch(page, id, name) {
  await open(page, id);
  await filterBranches(page, name);
  await press(inCard(page, 'question-pick-item').find((el) => !el.hidden && attr(el, 'data-value') === name), `the branch "${name}" in the list`);
  if (partShown(page, 'project-how-card') && inCard(page, 'question-main')[0]) await press(inCard(page, 'question-main')[0], 'the card\'s main button');
  await toList(page);
}

/** A change event that bubbles, as a text field sends when the person leaves it. */
async function leave(page, el) {
  el.dispatchEvent(new page.dom.classes.Event('change', { bubbles: true }));
  await settle(10);
}

async function typeIn(page, selector, value) {
  const el = page.$(selector);
  assert.equal(!!el, true, `the form has ${selector}`);
  el.focus();
  page.dom.type(el, value);
  await leave(page, el);
}

const save = (page) => click(page, 'project-settings-save');

module.exports = {
  ALONE,
  DEVELOP,
  TEAM,
  attr,
  back,
  card,
  checked,
  choose,
  chooseBranch,
  click,
  clone,
  filterBranches,
  go,
  how,
  inCard,
  leave,
  movedIds,
  movedText,
  open,
  option,
  params,
  part,
  partShown,
  press,
  pressed,
  q,
  reasonOf,
  reopen,
  row,
  rowIds,
  rows,
  save,
  settingsPage,
  settle,
  shown,
  textOf,
  typeIn,
  unsaved,
  updates,
  valueOf,
};
