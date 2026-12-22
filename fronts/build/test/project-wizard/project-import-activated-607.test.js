// #607: what today's import had that stays once the project is active, through the full-screen import: the analyses its cost
// line prices start on Activate and only then (api.analyzeOnboarding; #600 adds the rest of the deep analysis), the
// project's page opens with the Next steps card (#642, fronts/analyser/views/project/project.js) and no Start drawer (#846,
// packages/ui-kit/start-drawer.js, which refuses a second paid analysis while the first runs), and the documents follow
// the repository's manifest (#475, #308). The old dialog's tests of these drove #project-wizard; the page is
// project-import-607-page.js's, on window.api fakes.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('./project-import-607-page');

const SLOW = { timeout: 60000 };
const PID = P.PID;
const NEW = { step: 'understood', picks: { source: 'new', name: 'Web Shop' }, finished: false };
const ANALYZE = { file: 'analyze-project.yaml', name: 'analyze-project', description: 'Analyze a project', category: 'analysis', inputs: { project_dir: { type: 'path', label: 'Project' } } };
const ENTRIES = ['cadence', 'idea', 'po-issue', 'refactors', 'screenshots'];
const PROPOSALS = [{ id: 'rf-1', title: 'Split checkout.js', target: 'src/checkout.js', targetFiles: ['src/checkout.js'], files: ['src/checkout.js'], rank: 1 }];

const view = (page) => String(page.run('state.view'));
const drawerOpen = (page) => page.$('#drawer').classList.contains('open');
const card = (page) => page.$('[data-testid="project-next-steps"]');
const entryIds = (page) => Array.from(card(page)?.querySelectorAll('li[data-testid]') || []).map((el) => el.getAttribute('data-testid').replace('next-step-', '')).sort();

async function activated(opts = {}) {
  const page = await P.toSummary({ ...opts, api: { refactorProposals: async () => P.clone(PROPOSALS), ...opts.api } });
  await P.activate(page);
  return page;
}

async function emit(page, status) {
  for (const fn of page.handlers.onOnboardingChanged || []) fn({ ...page.state(), status });
  await P.settle(10);
}

// ---- the analyses the cost line prices -----------------------------------------------------------------------------

test('#607 Activate starts the analyses of the project once it is active, never before', SLOW, async () => {
  const page = await P.toSummary();
  assert.equal(page.callsTo('analyzeOnboarding').length, 0, 'nothing runs before Activate');
  await P.activate(page);
  assert.deepEqual(P.clone(page.callsTo('analyzeOnboarding')), [[PID]]);
  const names = page.calls.map(([name]) => name);
  assert.equal(names.indexOf('finishOnboarding') < names.indexOf('analyzeOnboarding'), true, 'the project is active first');
});

test('#607 an analysis that cannot start leaves the project active and says why', SLOW, async () => {
  const page = await activated({ api: { analyzeOnboarding: async () => { throw new Error('claude is not installed'); } } });
  assert.equal(page.record.project.active, true);
  assert.equal(P.screen(page), null, 'the import is closed');
  assert.match(P.plain(page.$('#toast')), /claude is not installed/);
});

test('#607 a project that could not be activated starts no analysis', SLOW, async () => {
  const page = await activated({ api: { finishOnboarding: async () => { throw new Error('EBUSY'); } } });
  assert.equal(page.callsTo('analyzeOnboarding').length, 0);
});

test('#607 a new project has nothing to read: no analysis, and no cost said or estimated', SLOW, async () => {
  const page = await P.toSummary({ wizard: NEW });
  assert.equal(P.plain(P.part(page, 'import-summary-cost')), 'The analyses that run after you activate call no paid AI.');
  await P.activate(page);
  assert.equal(page.record.project.active, true);
  assert.deepEqual(['analyzeOnboarding', 'architectureEstimate', 'seedEstimate'].map((name) => page.callsTo(name).length), [0, 0, 0]);
});

test('#74 an estimate nobody has is said as not known, never as $0', SLOW, async () => {
  const page = await P.toSummary({ api: { architectureEstimate: async () => ({ estimate: null }), seedEstimate: async () => { throw new Error('no history'); } } });
  const text = P.plain(P.part(page, 'import-summary-cost'));
  assert.match(text, /not known before they run/);
  assert.doesNotMatch(text, /\$\s?0/);
});

// ---- the project's page ---------------------------------------------------------------------------------------------

test('#642 once active, the Next steps card lists its entries, and Dismiss hides it for good', SLOW, async () => {
  const page = await activated();
  assert.equal(view(page), 'project');
  assert.deepEqual(entryIds(page), ENTRIES, 'the default release workflow alone does not imply release CI');
  await P.click(page, page.$('[data-testid="next-steps-dismiss"]'), 'Dismiss on the Next steps card');
  assert.equal(card(page) === null, true, 'the card is gone');
  page.run(`openProjectView(${JSON.stringify(PID)})`);
  await P.settle(30);
  assert.equal(card(page) === null, true, 'still gone on the page opened again');
});

test('#642 a project that was not imported shows no Next steps card', SLOW, async () => {
  const page = await P.importPage({ project: { active: true, onboarding: null } });
  page.run(`openProjectView(${JSON.stringify(PID)})`);
  await P.settle(30);
  assert.equal(view(page), 'project');
  assert.equal(card(page) === null, true);
});

test('#846 Activate opens the project\'s page with no Start drawer, the analysis running', SLOW, async () => {
  const page = await activated({ api: { analyzeOnboarding: async () => ({}) } });
  await emit(page, 'analyzing');
  assert.equal(view(page), 'project');
  assert.equal(drawerOpen(page), false);
});

// Start on analyze-project for the project, its onboarding in `status`: what the drawer answers and whether a run started
async function startAnalysis(status) {
  const page = await P.importPage({ project: { active: true }, api: { listWorkflows: async () => [P.clone(ANALYZE)], setSettings: async (patch) => ({ setupDone: true, ...patch }), startRun: async () => ({ runId: 'r-2' }) } });
  if (status) await emit(page, status);
  await page.run(`openDrawer({ workflow: 'analyze-project.yaml', project: ${JSON.stringify(PID)} })`);
  await P.settle(20);
  page.$('#btn-start').click();
  await P.settle(20);
  return { refused: /already running|in progress/i.test(P.plain(page.$('#start-error'))), runs: page.callsTo('startRun').length };
}

for (const [status, expected] of [
  ['cloning', { refused: true, runs: 0 }],
  ['analyzing', { refused: true, runs: 0 }],
  ['analyzed', { refused: false, runs: 1 }],
  [null, { refused: false, runs: 1 }],
]) {
  test(`#846 Start on analyze-project ${status ? `with the import ${status}` : 'with no import running'}: ${expected.refused ? 'refused, a second paid analysis never starts' : 'starts it'}`, SLOW, async () => {
    assert.deepEqual(await startAnalysis(status), expected);
  });
}

// ---- where the documents live -------------------------------------------------------------------------------------------

const MANIFEST = { version: 1, workflows: [], default: null, kinds: {}, docs: { repo: 'https://github.com/acme/papers', folder: 'docs' }, errors: [] };

test('#475 an import untouched keeps its documents on this machine', SLOW, async () => {
  assert.deepEqual(P.savedPatch(await activated()).docs, { mode: 'local' });
});

// #720: the end has no line to review, so the documents are no longer chosen in the import (Project settings has them)
test('#475 a manifest that declares the documents is followed: nothing saved over it', SLOW, async () => {
  const page = await P.toSummary({ manifest: MANIFEST });
  await P.activate(page);
  assert.equal('docs' in P.savedPatch(page), false);
});

test('#790 the manifest\'s default workflow is the project\'s, with no step by the person', SLOW, async () => {
  const page = await activated({ manifest: { ...MANIFEST, docs: null, default: 'refactor', workflows: [{ name: 'refactor' }] } });
  assert.equal(P.savedPatch(page).defaultWorkflow, 'refactor');
});
