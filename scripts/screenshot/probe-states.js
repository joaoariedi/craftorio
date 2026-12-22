// The probe's states for --view project (#627, views/project.js): the Probe tab (--tab probe) and, with --tab summary,
// the offer over the project's page. Every answer is pinned (probe:report, runs:active, run:start, triggers:status):
// nothing runs, nothing reaches a model nor the network. --mode, on --tab probe:
//   (none)           the last report: the tests failing, a break nobody noticed, a command adjusted (Undo), a long one
//   never, loading, error, stopped, simulated   the screen's other states
//   could-not-run    a suite that could not run, a tool missing, a break that could not be checked
//   running          a live probe over the last report
//   question         the live probe waiting at its guard: the live runs' panel open with the question in its row
//   launched, launched-folded   Run again pressed, the launch at its end: the indicator with its count, then the words
// On --tab summary: offer (a project with no remote) and offer-pr (with one, its test pull request as a choice).

const REPORT_MODES = ['could-not-run', 'launched', 'launched-folded', 'question', 'running', 'simulated', 'stopped'];
const OFFER_MODES = ['offer', 'offer-pr'];
const REMOTE = 'https://github.com/acme/web-shop.git';
const RUN_ID = '20261217-100000-probe0001';
const LONG = 'docker compose run --rm api make test ARGS="--maxfail=1 --durations=10 -m \'not slow\'" REPORT=reports/junit.xml';
const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();

const step = (id, status, seconds, more = {}) => ({ id, status, worked: status === 'pass', tries: 1, duration_ms: seconds * 1000, what_to_do: '', ...more });
const notAsked = step('pull_request', 'not_asked', 0, { asked: false, tries: 0 });
const BREAK = { file: 'api/payments/total.py', description: '`a + b` became `a - b`' };

function reportOf(mode) {
  const base = {
    run_id: '20261217-080000-probe0000', started_at: ago(140), finished_at: ago(129), duration_ms: 660000, cost_usd: 0.42, complete: true,
    steps: [
      step('copy', 'pass', 4), step('install', 'pass', 70), step('build', 'pass', 48), step('checks', 'pass', 52),
      step('suite', 'fail', 185, { tries: 2, waited_ms: 95000, what_to_do: 'Tests: 2 tests already fail: cart totals rounds down; cart keeps its items after signing in. Fix them in the project.' }),
      step('break', 'pass', 132), step('deliver', 'pass', 160), notAsked,
    ],
    broken_before: ['cart totals rounds down', 'cart keeps its items after signing in'],
    break: { ...BREAK, noticed: false }, unnoticed: [BREAK],
    comparison: { first: false, newly_failing: ['suite'], fixed: ['build'] },
  };
  if (mode === 'simulated') return { ...base, simulated: true, cost_usd: 0, broken_before: [], unnoticed: [], break: undefined, comparison: { first: true, newly_failing: [], fixed: [] }, steps: [step('copy', 'pass', 2), step('install', 'not_asked', 0, { tries: 0 }), step('suite', 'pass', 1), notAsked] };
  if (mode === 'stopped') return { ...base, complete: false, broken_before: [], unnoticed: [], break: undefined, steps: [step('copy', 'pass', 4), ...['install', 'build', 'checks', 'suite', 'deliver'].map((id) => step(id, 'skipped', 0, { tries: 0, what_to_do: '' })), notAsked] };
  if (mode === 'could-not-run') {
    return {
      ...base, broken_before: [], unnoticed: [], break: { ...BREAK, noticed: null }, comparison: { first: true, newly_failing: [], fixed: [] },
      steps: [
        step('copy', 'pass', 4), step('install', 'pass', 70, { tries: 2 }),
        step('build', 'missing_tool', 3, { tool: 'cargo', what_to_do: 'Build needs `cargo`, which is not installed on this computer: install it (https://rustup.rs), then probe again. This is not a fault of the project.' }),
        step('checks', 'none', 1, { what_to_do: 'Checks found no linter or type checker: add one to the project (ESLint, Ruff, mypy, a `check` or `lint` script...) so every change is checked.' }),
        step('suite', 'could_not_run', 21, { tries: 3, what_to_do: 'Tests could not run a single test (`pytest`), so nothing is known about them yet: install the project\'s dependencies and make it build, then probe again.' }),
        step('deliver', 'pass', 160), notAsked,
      ],
    };
  }
  return base;
}

function answerOf(mode) {
  const report = mode === 'never' || mode?.startsWith('offer') ? null : reportOf(mode);
  const at = report?.finished_at;
  const facts = !report || report.simulated || !report.complete || mode === 'could-not-run'
    ? [{ key: 'test_command', value: 'pytest', status: 'unchecked', undo: false }, { key: 'check_command', value: '', status: 'unchecked', undo: false }]
    : [{ key: 'test_command', value: LONG, status: 'checked', at, said: 'pytest', seen: LONG, undo: true }, { key: 'check_command', value: 'npm run lint', status: 'checked', at, undo: false }, { key: 'install_command', value: '', status: 'seen', seen: 'npm ci', undo: false }];
  return {
    report, facts,
    limits: report ? { known: true, duration_ms: report.duration_ms, cost_usd: report.cost_usd } : { known: false },
    decisions: [{ key: 'how_changes_land', value: 'remote', status: 'unchecked' }, { key: 'when_release', value: 'milestone', status: 'cannot_see' }, { key: 'ai_merge', value: 'see_first', status: 'cannot_see' }],
  };
}

const QUESTION = 'The tests point to a database that does not look like a test one: postgres://orders.internal:5432/orders, from the variable DATABASE_URL in .env.test. Running them in the copy could write to it.';
const GATE = {
  approval_id: 'probe-guard', step_id: 'guard', message: QUESTION,
  choices: [{ id: 'approve', label: 'Run the tests anyway' }, { id: 'reject', label: 'Stop here' }],
  shape: { what: QUESTION, recommend: { option: 'reject', reason: 'nothing ran against it yet.' }, options: [{ id: 'approve', label: 'Run the tests anyway', consequence: 'the tests use that database.' }, { id: 'reject', label: 'Stop here', consequence: 'nothing runs.' }] },
};

// the answers of `mode`: the probe is live from the start (running, question) or once Run again was pressed (launched)
function stub({ mode, project, stubChannel }) {
  let live = ['question', 'running'].includes(mode);
  stubChannel('probe:report', () => {
    if (mode === 'loading') return new Promise(() => {});
    if (mode === 'error') throw new Error('EACCES: permission denied, open \'probe/web-shop\'');
    return answerOf(mode);
  });
  stubChannel('triggers:status', () => ({ configuring: false, enabled: true, intervalMs: 300000, lastError: null, lastEvent: null, problems: [], refused: [], rules: [{ on: 'config_changed', workflow: 'probe' }], runs: [] }));
  stubChannel('run:start', () => { live = true; return { runId: RUN_ID }; });
  stubChannel('runs:active', () => (live ? [{
    runId: RUN_ID, workflow: 'probe', file: 'probe.yaml', mock: true, projectId: project.id, issues: null, startedAt: ago(1), status: 'running',
    waiting: mode === 'question' ? 1 : 0, gates: mode === 'question' ? [GATE] : [], holdsSlot: true, inputs: {}, agent_names: {}, display: {},
  }] : []));
}

/** Opens the state of `args` on the project's page; false when they ask for none of these. */
async function showProbe({ args, click, js, project, stubChannel }) {
  const { mode, tab } = args;
  const offer = OFFER_MODES.includes(mode);
  if (tab !== 'probe' && !offer) return false;
  stub({ mode, project, stubChannel });
  // the pull request's choice follows the remote, whatever the demo project has
  const repo = JSON.stringify(mode === 'offer' ? null : REMOTE);
  const id = JSON.stringify(project.id);
  await js(`state.projects.forEach((p) => { if (p.id === ${id}) p.repo = ${repo}; }); if (state.pv?.project) state.pv.project.repo = ${repo}; await loadActiveRuns();`);
  await js(`openProjectView(${id}, { tab: ${JSON.stringify(offer ? 'summary' : 'probe')} })`);
  const waitFor = (selector) => js(`
    for (let i = 0; i < 100 && !document.querySelector(${JSON.stringify(selector)}); i++) await new Promise((r) => setTimeout(r, 100));
    if (!document.querySelector(${JSON.stringify(selector)})) throw new Error(${JSON.stringify(`not on screen: ${selector}`)});`);
  // an app from before #627 has neither: captured as it opened
  if (!(await js('return !!document.getElementById(\'project-panel-probe\');'))) return true;
  if (offer) {
    await js(`window.Actions.call('offerProbe', ${id})`);
    await waitFor('[data-testid="probe-offer-run"]');
    return true;
  }
  await waitFor(mode === 'loading' ? '[data-testid="project-probe"]' : '[data-testid="project-probe"]:not([data-state="loading"])');
  if (mode === 'question') {
    await click('#nav-run-queue');
    await waitFor('[data-testid="run-queue-question"]');
  }
  if (mode?.startsWith('launched')) {
    if (mode === 'launched-folded') await click('[data-testid="area-menu-toggle"]');
    await click('[data-testid="probe-run"]');
    await waitFor('[data-testid="run-launch-said"]:not(:empty)');
  }
  return true;
}

module.exports = { MODES: [...OFFER_MODES, ...REPORT_MODES], showProbe };
