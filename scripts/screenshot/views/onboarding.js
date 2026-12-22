// Screenshot seed of the full-screen project import (--view onboarding, #644, #606, #607): Home in a new workspace, its
// "Create a project" pressed, the import (fronts/build/views/projects/project-import.js) driven through its own controls
// to the screen of --mode:
//   choose        (the default) the demo account's repositories, filtered by --fill "#import-repo-filter=<text>"
//   new           "Start an empty project" with "garden-log" typed; --fill "#import-name=Lista de Tarefas" its folder
//   access-error  a repository the app cannot reach (#107: refused before anything is made), --cause no-access (the
//                 default) | not-found; the simulation-only hook CRAFTORIO_E2E_REPO_ACCESS gives git's answer
//   cloning       the reading while the clone runs (onboarding:start answers it for a demo project: a clone of a local
//                 repository ends too fast to capture); --fork suggested | failed (#126, #738): a repository the owner
//                 cannot push to, its fork offer, and the offer with the reason of a fork that failed
//   reading       a local git repository read (file://, no network), its facts; --review no-push (#79) the push warning
//                 with "Run gh auth setup-git", --review switch-ssh (#198) the one with Switch to SSH
//   understood    "What I understood" of that repository; --review repo-workflows (#142) or awaiting (#40): a repository with
//                 workflows of its own, to review and accept
//   changes | test_environment | when_release | ask_first | ai_merge | delivery: that question, the ones before it agreed
//                 with, the questions between them too (#720) (delivery: a library, a project that is not online;
//                 ask_first: a migrations folder)
//   summary       the end (#720: no "All right?" review): what was left unanswered, the cost and Activate
// The repositories of the questions are the E2E scenarios' (features/support/import-repositories.js).
// With --ref of an app from before #607 the New project dialog it had is captured as it opens.
// Nothing reaches the network nor a model (CRAFTORIO_SIMULATION_ONLY).

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { execFileSync } = require('child_process');
const { importRepository } = require('../../../features/support/import-repositories');

// #720: every question of the rules is a mode, but source (asked only of a folder with an address of its own) and
// push (asked only with a remote server's address: a file:// import has none)
const QUESTIONS = [
  'tasks', 'changes', 'test_environment', 'delivery', 'production_branch', 'work_branch', 'when_release', 'promote',
  'release_candidate', 'release', 'publisher', 'test_order', 'ask_first', 'ai_merge', 'tests_where',
];
const MODES = ['choose', 'new', 'access-error', 'cloning', 'reading', 'understood', ...QUESTIONS, 'summary'];
// the modes that import a repository of this computer
const LOCAL = ['reading', 'understood', ...QUESTIONS, 'summary'];
// the access check (git ls-remote, up to 30 s in the engine), a local clone and the readings
const IMPORT_WAIT_MS = 45000;
const SCREEN_WAIT_MS = 10000;
// #720: every question of the rules is asked
const MAX_QUESTIONS = 20;
const DEMO = ['-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'core.autocrlf=false'];

// the file:// URL of the seeded repository (seed and open run in the same process)
let localRepo = null;

// #790, #791: the sample repository names its default and its Fix
const SAMPLE_MANIFEST = `version: 1
requires: ">=1.1"
default: feature
kinds:
  fix: { name: fix, mode: remote }
workflows:
  - name: feature
    category: solo
  - name: fix
    category: fix
  - name: release
    category: release
`;

// #40 (--review awaiting): the repository ships its own workflow (a copy of the bundled feature.yaml) and
// declares it its default: not accepted at HEAD, so the import says it awaits acceptance
const AWAITING_MANIFEST = SAMPLE_MANIFEST.replace('default: feature', 'default: team-feature')
  .replace('workflows:\n', 'workflows:\n  - name: team-feature\n    file: workflows/team-feature.yaml\n    category: solo\n');

// #142 (--review repo-workflows): the repository brings two workflows of its own (copies of the bundled
// feature.yaml), no default and nothing accepted at HEAD
const REPO_WORKFLOWS = ['ai-development-local-hero', 'ai-development-remote-hero'];
const REPO_WORKFLOWS_MANIFEST = `version: 1
requires: ">=1.1"
workflows:
${REPO_WORKFLOWS.map((name) => `  - name: ${name}\n    file: workflows/${name}.yaml\n    category: solo\n`).join('')}`;
// the --review seeds whose repository has workflows of its own
const REPO_SEEDS = ['awaiting', 'repo-workflows'];

// a CI that publishes each version tag
const RELEASE_ON_TAG = "name: release\non:\n  push:\n    tags: ['v*']\njobs:\n  publish:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm publish\n";

// git in a seeded repository, with no machine config
function gitIn(folder, config) {
  fs.writeFileSync(config, '');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config, GIT_AUTHOR_DATE: '2026-10-01T10:00:00Z', GIT_COMMITTER_DATE: '2026-10-01T10:00:00Z' };
  return (args) => execFileSync('git', ['-C', folder, ...DEMO, ...args], { stdio: 'pipe', env });
}

// the repository's own workflow files (each a copy of the bundled feature.yaml)
function copyWorkflows(folder, names) {
  fs.mkdirSync(path.join(folder, '.multiagent', 'workflows'), { recursive: true });
  for (const name of names) fs.copyFileSync(path.join(__dirname, '..', '..', '..', 'workflows', 'feature.yaml'), path.join(folder, '.multiagent', 'workflows', `${name}.yaml`));
}

// a git repository with a few source files and some history on one of them (the analyses score it)
function sampleRepository(folder, { awaiting = false, repoWorkflows = false } = {}) {
  fs.mkdirSync(path.join(folder, 'src'), { recursive: true });
  const git = gitIn(folder, path.join(path.dirname(folder), 'empty.gitconfig'));
  const router = (n) => `function route(kind, value) {\n  if (kind === 'a') return value + ${n};\n  switch (kind) { case 'b': return -value; default: return ${n}; }\n}\nmodule.exports = { route };\n`;
  fs.writeFileSync(path.join(folder, 'README.md'), '# billing-api\n');
  fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name: 'billing-api', private: true }, null, 2));
  fs.writeFileSync(path.join(folder, 'src', 'router.js'), router(0));
  fs.writeFileSync(path.join(folder, 'src', 'util.js'), 'const add = (a, b) => a + b;\nmodule.exports = { add };\n');
  fs.mkdirSync(path.join(folder, '.multiagent'), { recursive: true });
  const manifest = repoWorkflows ? REPO_WORKFLOWS_MANIFEST : awaiting ? AWAITING_MANIFEST : SAMPLE_MANIFEST;
  fs.writeFileSync(path.join(folder, '.multiagent', 'project.yaml'), manifest);
  if (awaiting) copyWorkflows(folder, ['team-feature']);
  if (repoWorkflows) copyWorkflows(folder, REPO_WORKFLOWS);
  git(['init', '-q', '-b', 'main']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'First commit']);
  for (let n = 1; n <= 3; n++) {
    fs.writeFileSync(path.join(folder, 'src', 'router.js'), router(n));
    git(['commit', '-q', '-am', `Change the router (${n})`]);
  }
  return pathToFileURL(folder).href;
}

// the repository whose import asks the question of `mode`, under `dir`: a team with a develop branch (ask_first: with a
// migrations folder, a sensitive place), or a repository with only main that is a package (delivery) or cuts its
// versions by tag (when_release)
function repositoryFor(mode, dir) {
  // publisher: asked only of a repository whose automation publishes each tag (the when_release one)
  const onlyMain = ['delivery', 'when_release', 'publisher'].includes(mode);
  const { folder, url } = importRepository(dir, onlyMain ? 'one person with no tests' : 'a team with a develop branch');
  if (!onlyMain && mode !== 'ask_first') return url;
  const git = gitIn(folder, path.join(dir, 'empty.gitconfig'));
  if (mode === 'ask_first') {
    fs.mkdirSync(path.join(folder, 'migrations'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'migrations', '001-orders.sql'), 'CREATE TABLE orders (id INTEGER PRIMARY KEY);\n');
  } else if (mode === 'delivery') {
    fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name: '@demo/date-kit', version: '1.2.0', publishConfig: { access: 'public' } }, null, 2));
  } else {
    fs.mkdirSync(path.join(folder, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(folder, '.github', 'workflows', 'release.yml'), RELEASE_ON_TAG);
  }
  git(['add', '-A']);
  git(['commit', '-q', '-m', mode === 'ask_first' ? 'Add the first migration' : 'Publish each version']);
  if (mode === 'when_release') for (const [tag, at] of [['v1.0.0', 'main~1'], ['v1.1.0', 'main']]) git(['tag', tag, at]);
  return url;
}

// a new workspace (Home's empty state behind the import); the modes that import a reachable repository get one
function seed({ args, ws, project, projects, workspace }) {
  projects.removeProject(ws.projects, project.id);
  fs.rmSync(path.join(ws.backlog, `${project.id}.json`), { force: true });
  workspace.writeSettings(ws, { lastProject: null });
  localRepo = null;
  // #79, #198: the clone's push check fails as git does without credentials; SSH can push with switch-ssh
  if (['no-push', 'switch-ssh'].includes(args.review)) {
    Object.assign(process.env, { CRAFTORIO_E2E_REPO_PUSH: '1', CRAFTORIO_E2E_GIT_PUSH: '0', ...(args.review === 'switch-ssh' ? { CRAFTORIO_E2E_GIT_SSH: '1' } : {}) });
  }
  // #107: git's answer to the access check of the unreachable demo URL (no network reached)
  if (args.mode === 'access-error') process.env.CRAFTORIO_E2E_REPO_ACCESS = args.cause || 'no-access';
  if (!LOCAL.includes(args.mode)) return;
  const dir = path.join(ws.root, 'onboarding-demo');
  fs.rmSync(dir, { recursive: true, force: true });
  localRepo = REPO_SEEDS.includes(args.review)
    ? sampleRepository(path.join(dir, 'billing-api'), { awaiting: args.review === 'awaiting', repoWorkflows: args.review === 'repo-workflows' })
    : repositoryFor(args.mode, dir);
  process.env.CRAFTORIO_E2E_ONBOARDING_COSTS = JSON.stringify({ profile: 0.42, projectMap: 0.74 }); // #74
}

// waits in the page for a selector (up to ms), then fails with what is missing
const waitFor = (js, sel, ms) => js(`
  const sel = ${JSON.stringify(sel)};
  for (let i = 0; i < ${Math.ceil(ms / 100)} && !document.querySelector(sel); i++) await new Promise((r) => setTimeout(r, 100));
  if (!document.querySelector(sel)) throw new Error('nothing matches ' + sel);`);

// types into the import's fields the way a person does (its input listener updates the model)
const typeIn = (js, sel, value) => js(`
  const el = document.querySelector(${JSON.stringify(sel)});
  el.value = ${JSON.stringify(value)};
  el.dispatchEvent(new Event('input', { bubbles: true }));`);

const at = (testid) => `[data-testid="project-import"] [data-testid="${testid}"]`;
const enabled = (testid) => `${at(testid)}:not([disabled])`;

/** Whether the import opened; false when the app (an older --ref) opened the dialog it had before #607. */
async function importOpened(js) {
  await waitFor(js, '[data-testid="project-import"], [data-testid="project-wizard"]', SCREEN_WAIT_MS);
  return js('return !!document.querySelector(\'[data-testid="project-import"]:not([hidden])\');');
}

async function importByAddress({ click, js }, url) {
  await waitFor(js, '#import-url', SCREEN_WAIT_MS);
  await typeIn(js, '#import-url', url);
  await click(at('import-url-continue'));
}

// presses `testid` once it can be pressed, and waits for the screen that was shown to be left
async function pressOn({ click, js }, testid, ms = SCREEN_WAIT_MS) {
  await waitFor(js, enabled(testid), ms);
  const from = await js('return document.querySelector(\'[data-testid="project-import"]\').dataset.screen;');
  await click(at(testid));
  await waitFor(js, `[data-testid="project-import"]:not([data-screen="${from}"])`, SCREEN_WAIT_MS);
}

/** A reachable repository imported by its address, up to the screen `to` (one of LOCAL), agreeing with every question. */
async function importUpTo(page, url, to) {
  const { js } = page;
  await importByAddress(page, url);
  await waitFor(js, enabled('import-next'), IMPORT_WAIT_MS);
  if (to === 'reading') return;
  await pressOn(page, 'import-next');
  if (to === 'understood') return;
  await pressOn(page, 'import-confirm');
  const asked = [];
  for (let i = 0; i <= MAX_QUESTIONS; i++) {
    const screen = await js('return document.querySelector(\'[data-testid="project-import"]\').dataset.screen;');
    if (screen === to) return;
    asked.push(screen);
    if (screen === 'summary') break;
    await pressOn(page, 'question-main', IMPORT_WAIT_MS);
  }
  throw new Error(`the import never asked "${to}" (it showed ${asked.join(', ')})`);
}

// #632: gh signed in as a demo account, glab missing
const DEMO_ACCOUNTS = [
  { provider: 'github', cli: 'gh', installed: true, signedIn: true, account: 'octo-demo' },
  { provider: 'gitlab', cli: 'glab', installed: false, signedIn: false },
];
// #848: the demo account's repositories, newest first (the API's order)
const DEMO_REPOS = [
  ['octo-demo/billing-api', true], ['octo-demo/multiagent-orchestrator', false], ['octo-demo/video-skills', false],
  ['vercel/next.js', false], ['octo-demo/ai-memory', true], ['octo-demo/edugalbs', false], ['octo-demo/FreeMyTvWebOS', false],
].map(([name, isPrivate], i) => ({ name, private: isPrivate, updatedAt: new Date(Date.now() - (i + 1) * 2 * 86400000).toISOString() }));

function stub(channel, answer) {
  const { ipcMain } = require('electron');
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, answer);
}

// #743 (cloning): onboarding:start answers the clone running for a demo project, as a slow clone does.
// #126 (--fork suggested | failed): a repository the owner can't push to
const FORK_REPO = 'example/private-billing';

function stubCloning(fork) {
  const waiting = { status: 'waiting' };
  const state = (forkState) => ({ projectId: 'billing-api', status: 'cloning', cli: null, ...(forkState ? { access: { push: false }, fork: forkState } : {}), jobs: { clone: { status: 'running' }, facts: waiting, profile: waiting, projectMap: waiting } });
  stub('onboarding:start', () => state(fork ? { status: 'suggested', repo: FORK_REPO } : null));
  if (fork === 'failed') stub('onboarding:fork', () => state({ status: 'failed', repo: FORK_REPO, reason: 'gh repo fork failed: HTTP 403: Resource not accessible by integration' }));
}

async function open(page) {
  const { args, click, js } = page;
  const mode = args.mode || 'choose';
  stub('onboarding:accounts', () => DEMO_ACCOUNTS);
  stub('onboarding:repos', () => DEMO_REPOS);
  if (mode === 'cloning') stubCloning(args.fork);
  await click('.nav-item[data-view="dashboard"]');
  await click('[data-testid="home-empty-create-project"]');
  if (!(await importOpened(js))) return;
  if (mode === 'choose') { await waitFor(js, at('import-repo'), SCREEN_WAIT_MS); return; }
  if (mode === 'new') {
    await click(at('import-new-empty'));
    await waitFor(js, '#import-name', SCREEN_WAIT_MS);
    await typeIn(js, '#import-name', 'garden-log');
    return;
  }
  if (LOCAL.includes(mode)) {
    await importUpTo(page, localRepo, mode);
    if (['no-push', 'switch-ssh'].includes(args.review)) await waitFor(js, at('import-push-warning'), IMPORT_WAIT_MS);
    if (REPO_SEEDS.includes(args.review) && mode === 'understood') await waitFor(js, at('import-accept-repo-workflows'), SCREEN_WAIT_MS);
    return;
  }
  await importByAddress(page, 'https://github.com/example/private-billing');
  if (mode === 'access-error') { await waitFor(js, at('import-error'), IMPORT_WAIT_MS); return; }
  await waitFor(js, `${at('import-clone-progress')}[data-status="running"]`, IMPORT_WAIT_MS);
  if (!args.fork) return;
  await waitFor(js, at('import-fork'), SCREEN_WAIT_MS);
  if (args.fork !== 'failed') return;
  await click(at('import-create-fork'));
  await waitFor(js, `${at('import-fork')} p`, SCREEN_WAIT_MS);
}

module.exports = {
  importOpened,
  importUpTo,
  modes: MODES,
  open,
  // #107: the cause of a refused import (with --mode access-error); #126: the fork offer while the clone runs (with --mode
  // cloning); #40, #79, #142, #198: what the imported repository has (the header)
  options: {
    cause: ['no-access', 'not-found'],
    fork: ['failed', 'suggested'],
    review: [
      'awaiting',
      'no-push',
      'repo-workflows',
      'switch-ssh',
    ],
  },
  repositoryFor,
  sampleRepository,
  seed,
  waitFor,
};
