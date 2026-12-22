// Screenshot seed of the Run screen (--view run): a live simulated run started from the Start panel
// (--workflow, --pipeline, --then, --input), its gates approved as they come but the one of --stop-at,
// where it captures, with demo screenshots (not with --no-demo-shots) and a scratch workspace (#201).
// `live`: no finished run is recorded, the default --wait is longer, --stop-at and --input apply.
// --workflow backlog-refresh.yaml: the project is a clone of a local folder with no remote (#63), so
// --stop-at no_platform_repo shows the gate that stops the run before the review.
// --mode ci-wait (#184): a simulated Remote Feature run whose PR has no check registered yet
// (mockSequences.probes: every pr_checks poll of the step ci answers none), captured once its Merge
// station says "waiting for the PR's checks (none yet)"; started with api.startRun, as the E2E steps do,
// since the Start panel has no probe scenario.
// --mode accounts (#926): a renderer-only run on Accounts v2 (two providers, a switch and a wait in progress) for the
// Overview's accounts block and, with --click '[data-tab="activity"]', the switch and wait rows; no engine run starts.
// --workflow release.yaml (#224): the project is a repository with one product tagged v1.0.0 and three
// merged issues since, so --stop-at ship shows the Ship gate with the drafted release notes.

const fs = require('fs');
const path = require('path');
const { demoEvidence, gitRepo, writeDemoPackage } = require('../helpers');

// #63: the project's folder as a clone whose `origin` is a local folder that is on no platform
function demoLocalOrigin(ws, folder) {
  const source = path.join(ws.root, 'my-projects', 'demo-app');
  gitRepo(source)(['init', '-q', '-b', 'main']);
  const git = gitRepo(folder);
  git(['init', '-q', '-b', 'main']);
  git(['remote', 'add', 'origin', source]);
}

// #166: --stop-at dependency_gate shows the "New dependency" gate with demo facts (the simulation-only hook
// CRAFTORIO_E2E_DEPENDENCY_CHANGES, engine/simulation.js): a clean new direct package, a typosquat with an
// install script and few downloads, and a clean version bump (listed with no warning)
const clean = { publishedDaysAgo: 2000, weeklyDownloads: 2000000, maintainerChangedDaysAgo: null, signatures: 'valid', advisories: [], installScript: null };
const DEMO_DEPENDENCY_CHANGES = [
  { name: 'zod', version: '3.23.8', from: null, direct: true, reason: 'validate the /health endpoint\'s query parameters', registry: clean, alternatives: [] },
  { name: 'lodahs', version: '1.0.2', from: null, direct: true, reason: 'deep-merge the config objects',
    registry: { ...clean, publishedDaysAgo: 6, weeklyDownloads: 41, maintainerChangedDaysAgo: 3, installScript: 'node setup.js' }, alternatives: ['lodash', 'structuredClone'] },
  { name: 'express', version: '4.21.2', from: '4.19.2', direct: true, reason: 'bump express to 4.21.2', registry: clean, alternatives: [] },
];

// #224: --workflow release.yaml --stop-at ship shows the Ship gate with the release notes the notes step
// drafted: the project declares one product (`app`, with an English changelog and its pt-BR translation),
// tagged v1.0.0, then three merged issues since, one with a changeset and two without (the gate lists them)
const RELEASE_MANIFEST = [
  'version: 1', 'products:',
  '  - id: app', '    folder: .', '    tag_prefix: "v"', '    version_command: node bump.js',
  '    changelog: [CHANGELOG.md, CHANGELOG.pt-BR.md]', '',
].join('\n');
const RELEASE_COMMITS = [
  ['Health endpoint for the load balancer (#41)', { 'server.js': '// health\n', '.changeset/health-41.md': '---\n"demo-app": minor\n---\n\nA /health endpoint the load balancer can poll.\n' }],
  ['Dark mode keeps the chosen accent colour (#42)', { 'theme.js': '// accent\n' }],
  ['Fix the date filter of the orders list (#43)', { 'orders.js': '// filter\n' }],
];

function demoReleaseRepo(ws, folder) {
  const origin = path.join(ws.root, 'my-projects', 'demo-app.git');
  gitRepo(path.dirname(origin))(['init', '-q', '--bare', '-b', 'main', origin]);
  const git = gitRepo(folder);
  git(['init', '-q', '-b', 'main']);
  git(['remote', 'add', 'origin', origin]);
  const write = (files) => Object.entries(files).forEach(([name, text]) => {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), text);
  });
  write({
    '.craftorio/project.yaml': RELEASE_MANIFEST,
    'bump.js': '// a simulation never runs it\n',
    'check.js': '\n',
    '.changeset/README.md': 'Pending changes, one file each.\n',
    'CHANGELOG.md': '---\ntranslation: CHANGELOG.pt-BR.md\n---\n\n# Changelog\n\n## [1.0.0] - 2026-11-01\n\nFirst release.\n\n### Added\n- Orders list (#1).\n',
    'CHANGELOG.pt-BR.md': '---\nsource: CHANGELOG.md (English)\n---\n\n# Changelog\n\n## [1.0.0] - 2026-11-01\n\nPrimeira release.\n\n### Adicionado\n- Lista de pedidos (#1).\n',
  });
  fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name: 'demo-app', private: true, version: '1.0.0', scripts: { start: 'node server.js' } }, null, 2));
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'Release 1.0.0'], '2026-11-01T10:00:00Z');
  git(['tag', 'v1.0.0']);
  RELEASE_COMMITS.forEach(([title, files], i) => {
    write(files);
    git(['add', '-A']);
    git(['commit', '-q', '-m', `${title}\n\nCloses #${41 + i}`], `2026-11-${10 + i}T10:00:00Z`);
  });
  git(['push', '-q', 'origin', 'main', 'v1.0.0']);
}

function seed({ args, project, ws }) {
  writeDemoPackage(project.folder);
  if (args.workflow === 'backlog-refresh.yaml') demoLocalOrigin(ws, project.folder);
  if (args.workflow === 'release.yaml' && project.folder) demoReleaseRepo(ws, project.folder);
  if (args.stopAt === 'dependency_gate') process.env.CRAFTORIO_E2E_DEPENDENCY_CHANGES = JSON.stringify(DEMO_DEPENDENCY_CHANGES);
}

// #184: the run polls its PR's checks with none registered; the capture waits for the station's words
const CI_WAIT_TEXT = "waiting for the PR's checks";

async function openCiWait(page) {
  const { args, js, pause, project } = page;
  await js(`
    await api.setSettings({ simulationMode: true });
    const out = await api.startRun({
      file: 'feature.yaml', mock: true, projectId: ${JSON.stringify(project.id)},
      inputs: { task: 'Add a /health endpoint', repo_path: ${JSON.stringify(project.folder)}, mode: 'remote' },
      mockSequences: { probes: { ci: ['none'] } },
    });
    if (!out?.runId) throw new Error('the run did not start: ' + JSON.stringify(out));
    // The start reply can arrive before the renderer receives the first run event.
    const end = Date.now() + 10000;
    while (!state.runs.has(out.runId) && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 100));
    if (!state.runs.has(out.runId)) throw new Error('the simulated run never appeared in the renderer');
    window.showRun(out.runId, { running: true });`);
  const approve = setInterval(() => js(`
    document.querySelector('#run-gates:not(.hidden) .run-gate button[data-gate-confirm]:not(:disabled), #run-gates:not(.hidden) .run-gate .run-gate-actions button[data-choice]:not(:disabled), #run-gates:not(.hidden) .run-gate .run-gate-actions button[data-answer="true"]:not(:disabled)')?.click();`).catch(() => {}), 1000);
  try {
    let shown = false;
    for (const end = Date.now() + Math.max(args.wait, 60000); !shown && Date.now() < end;) {
      await pause(1000);
      // A hidden capture window can defer the animation frame that paints the latest CI event.
      shown = await js(`window.renderRunScreen(); return [...document.querySelectorAll('[data-testid="run-station"]')].some((s) => s.textContent.includes(${JSON.stringify(CI_WAIT_TEXT)}))`);
    }
    if (!shown) throw new Error('the run never waited for its PR\'s checks');
    await pause(1000);
  } finally {
    clearInterval(approve);
  }
}

// #926: --mode accounts shows a run on Accounts v2 in the renderer only (no engine run, nothing spent): the developer
// on Claude moved from "Work" to "Home (personal, the long name)" after a usage limit, then waits for an account of its
// provider with a next attempt; the reviewer fell back to Codex. Its events go through reduceEvent as replayed ones
// (live false), so the engine's list of active runs never marks the run interrupted.
function accountEvents(runId, projectId) {
  const start = Date.now() - 40 * 60e3;
  const at = (m) => new Date(start + m * 60e3).toISOString();
  const session = (id, agent, provider, account, accountId, choice) => ({
    id, agent, provider, model: provider === 'claude' ? 'claude-opus-5-5' : 'gpt-6-luna', step_id: `${agent}_turn`, turns: 1,
    tokens: { input: 1200, output: 3400, cache_read: 0, cache_write: 0 }, cost_usd: 0, status: 'running', mode: 'ephemeral',
    account, account_id: accountId, choice_reason: choice,
  });
  const work = session('s1', 'developer', 'claude', 'Work', 'acc-work', 'below-threshold');
  const home = session('s2', 'developer', 'claude', 'Home (personal subscription, shared with the family laptop)', 'acc-home', 'next-in-turn');
  const codex = session('s3', 'reviewer', 'codex', 'Team Codex', 'acc-codex', 'within-limits');
  const events = [
    { ts: at(0), type: 'workflow.started', workflow: 'feature', file: 'feature.yaml', project_id: projectId, mock: true, accounts_v2: true,
      inputs: { task: 'Add a /health endpoint' }, steps: [{ id: 'reviewer_turn', type: 'agent', agent: 'reviewer' }, { id: 'developer_turn', type: 'agent', agent: 'developer' }] },
    { ts: at(1), type: 'step.started', step_id: 'reviewer_turn', step_type: 'agent', agent: 'reviewer', visit: 1 },
    { ts: at(1), type: 'session.opened', session_id: 's3', session: codex },
    { ts: at(6), type: 'step.finished', step_id: 'reviewer_turn', duration_ms: 5 * 60e3, output: { summary: 'Reviewed.' } },
    { ts: at(7), type: 'step.started', step_id: 'developer_turn', step_type: 'agent', agent: 'developer', visit: 1 },
    { ts: at(7), type: 'session.opened', session_id: 's1', session: work },
    { ts: at(20), type: 'agent.account_switch', agent: 'developer', step_id: 'developer_turn', provider: 'claude', from: 'Work', to: home.account,
      from_id: 'acc-work', to_id: 'acc-home', choice_reason: 'next-in-turn', reason: 'usage limit reached' },
    { ts: at(20), type: 'session.opened', session_id: 's2', session: home },
    { ts: at(35), type: 'run.waiting_credits', agent: 'developer', step_id: 'developer_turn', provider: 'claude', reason: 'usage-limit',
      next_attempt: new Date(Date.now() + 50 * 60e3).toISOString() },
  ];
  return events.map((e, i) => ({ seq: i + 1, run_id: runId, ...e }));
}

async function openAccounts(page) {
  const { js, pause, project } = page;
  const runId = `${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-120000-accounts`;
  await js(`
    for (const ev of ${JSON.stringify(accountEvents(runId, project.id))}) reduceEvent(ev, false);
    window.showRun(${JSON.stringify(runId)}, { running: true });
    window.renderRunScreen();`);
  await pause(1500);
}

async function open(page) {
  if (page.args.mode === 'ci-wait') return openCiWait(page);
  if (page.args.mode === 'accounts') return openAccounts(page);
  const { args, js, pause, project, runDirs } = page;
  // a live simulated run started from the Start panel; gates are approved as they come
  await js(`
    // a pipeline is the Start panel's option "pipe:<file>" (start-drawer.js); never an Electron
    // argument: one with a colon makes Electron exit before this script runs
    await api.setSettings({ simulationMode: true, lastWorkflow: ${JSON.stringify(args.pipeline ? `pipe:${args.pipeline}` : args.workflow)} });
    openDrawer(); // #412: Start left the top bar
    await new Promise((r) => setTimeout(r, 500));
    document.querySelector('#project-select').value = ${JSON.stringify(project.id)};
    // the workflow's main field: in-task, or another one (backlog-refresh's focus)
    document.querySelector('#inputs-form [data-testid="start-main-input"]').value = 'Add a /health endpoint';
    for (const [k, val] of Object.entries(${JSON.stringify(args.inputs)})) {
      const el = document.getElementById('in-' + k);
      if (!el) throw new Error('the workflow has no input ' + k);
      el.value = val;
    }
    document.querySelector('#mock-toggle').checked = true;
    if (${JSON.stringify(args.then || '')}) drawerChain().set({ action: 'workflow', workflow: ${JSON.stringify(args.then || '')} });
    if (!document.body.classList.contains('sim-mode')) throw new Error('simulation mode is off: refusing to start a real run');
    document.querySelector('#btn-start').click();`);
  // --stop-at: that step's gate stays open and the capture happens once it shows
  const approve = setInterval(() => js(`
    for (const card of document.querySelectorAll('#run-gates:not(.hidden) .run-gate')) {
      if (${JSON.stringify(args.stopAt || '')} && card.querySelector('.run-gate-head')?.textContent.includes(${JSON.stringify(`step: ${args.stopAt}`)})) continue;
      card.querySelector('button[data-gate-confirm]:not(:disabled), .run-gate-actions button[data-choice]:not(:disabled), .run-gate-actions button[data-answer="true"]:not(:disabled)')?.click();
      break;
    }`).catch(() => {}), 1000);
  try {
    if (args.stopAt) {
      let shown = false;
      for (const end = Date.now() + Math.max(args.wait, 45000); !shown && Date.now() < end;) {
        await pause(1000);
        shown = await js(`return [...document.querySelectorAll('#run-gates .run-gate-head')].some((h) => h.textContent.includes(${JSON.stringify(`step: ${args.stopAt}`)}))`);
      }
      if (!shown) throw new Error(`the run never waited at ${args.stopAt}`);
      // demo screenshots in the live run, for its gate's Artifacts panel and the viewer
      const live = runDirs()[0];
      if (live && args.demoShots) {
        await demoEvidence(page, live);
        await js(`ArtifactsPanel.refreshRun(${JSON.stringify(path.basename(live))}); window.mountGateScenarios?.(document)`);
      }
      // a live run with a worktree has a scratch workspace (#201; a simulated run has none): a few
      // demo files, for the Run screen's "Scratch workspace" line
      if (live) {
        for (const [rel, text] of [['workspace/skills/code-review/SKILL.md', '# Code review\n'], ['workspace/workflows/software-development.yaml', 'name: demo\n'], ['user-data/Local State', '{}']]) {
          fs.mkdirSync(path.dirname(path.join(live, 'scratch', rel)), { recursive: true });
          fs.writeFileSync(path.join(live, 'scratch', rel), text.repeat(400));
        }
        await js('scratchOfRun.clear(); renderRunSummary()');
      }
      await pause(2500); // the gate's Artifacts panel and changed files load
    } else await pause(args.wait);
  } finally {
    clearInterval(approve);
  }
}

module.exports = {
  live: true,
  modes: [
    'accounts',
    'ci-wait',
  ],
  open,
  seed,
};
