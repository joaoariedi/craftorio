// Screenshot seed of a project's screen (--view project, opened with openProjectView): the local merge
// (its run list's "issue from cache" badge, #168), the demo roadmap's runs (#289: tonight's runs and
// the artifact runs expanded), child runs, a long run history and a simulated run.
// #354, #730: --tab overview | city | health | conflicts opens that tab of the page (the legacy
// architecture opens City for the city modes and the analysis states, Health otherwise; the legacy
// refactor opens Health). The Conflict
// map tab (conflicts) reads a demo git repository with three nights of merged runs (views/analytics.js)
// and the saved conflict map (views/backlog.js); a row opened: --click "[data-testid=project-conflict-row]".
// Its states, --mode: not-git (the folder is a plain folder), no-runs (a git repository no run
// merged into), loading (analytics:performance never answers).
// #356: the Architecture tab (architecture) reads a demo repository in two languages (JavaScript and
// Python, months of commits, a pair that changes together) with two saved Oracle reports (the latest
// with a new and a kept finding, the previous one's gone finding) and six real runs since. Its
// states, --mode: not-git, never (no report), empty (a repository with no commit), analyzing
// (architecture:analyze never answers) and error (it fails), the last two after a click on Analyze.
// #373: --mode city switches the tab to its City view, on a bigger demo repository (four folders, 31
// more files) with a city plan: four zones of different kinds, five districts, a landmark and a port.
// #374: --mode city-agents is that city with two simulated runs in progress on it (architecture:agents
// answers demoCityAgents): agents on a roof and at a door, a crane, the trails, a new building and a
// collision risk.
// #375: --mode city-issue is that city with an open issue's impact preview ("Show on the map": the
// files its body cites, the Product Owner's group, a new file expected in a district, the header with
// the counts and the Danger Zone share); --mode city-stage shows a roadmap stage's footprint ("Show the
// stage on the map": each item its colour, a building two items would change in red).
// #376: --mode city-release is that city at release 1.1.1 in grey with release 1.1.2 in colour ("Show
// on the map" of a release: a new file, changes on the ramp, a removed guide, a renamed script, the
// header with the two-tag picker and the issue filter).
// #782: --mode city-unmeasured is a mostly Rust city (18 of 22 files, with no complexity tool the app can
// run): it opens in Churn with the legend of what is not measured and why, and the plan is current
// ("Analyze again" is secondary). With lizard on the machine the files are measured and it stays in Quadrant.
// #382: --mode city-large is the City view at a real scale: the project is this repository itself
// (the checkout the screenshot runs from, about 1,400 drawn files) with the proof of concept's city
// plan (poc/project-map/plans/multiagent-orchestrator.city-plan.json), the one the POC's overview
// drew, so the two can be compared side by side. Its facts come from the checkout's git history.
// #387: --mode large is the Architecture tab with a latest report of production-like volume (the
// 60 findings and seven areas of the shared largeProjectFixture, helpers.js).
// #386: --mode facts-large is the Facts view at a real scale: the project is this repository itself
// (about 1,400 files, its languages and Danger Zone from the checkout's git history) with those 60
// findings moved onto its largest source files, so their scores use its Danger Zone.
// #360: --mode seeds is the Architecture tab scrolled to its Seeds section: churn-complexity's result
// (stale: commits since its run), two seeds never run and dependency-map with a tool (runs free); open
// the result with --click "[data-testid=seed-open-churn-complexity]". --mode seeds-running and
// seeds-error click Run on quality-gate-report (seeds:run never answers, or fails).
// #732: --mode no-folder and city-no-folder: the project loses its folder once the tab drew, then
// Analyze is clicked (the tab's button, or the City view's under "No city plan yet"): the translated
// "no folder on this machine" message, with no estimate next to the retry.
// #730: the Health tab (health) holds the facts, the report and its findings: one finding already filed
// as issue #10 (its link instead of Create issue) and an older refactor proposal listed under its
// finding; the Refactor tab and its Product Owner ranking are gone (no "prioritizing" mode).
// #202: --tab health --mode lizard-prompt: the "install lizard?" prompt (TSX, Python, Rust files unmeasured, no
// lizard on the engine's machine); --mode lizard-hint: the same without a one-click command, the install prose.
// #137: --mode filed-closed: that filed finding after its run, issue #10 closed by its merged PR.
// #197: --mode fork | fork-synced: the demo project as a fork of a local original (views/projects.js demoFork).
// #154: the Security tab (security): the demo repository with a lock file, a Dockerfile and CI workflows, its
// tools run once on the recorded outputs (packages/engine/domains/security/security-demo.js): a finding of each
// severity, the tools in one line. A finding open: --click "[data-testid=security-finding-more]"; every tool:
// --click "[data-testid=security-tools-toggle]". Its states, --mode: security-first (no tool has run: the
// tools that apply as cards), security-missing (the same, OSV-Scanner not installed: Install), security-filed
// (findings with an issue, on the roadmap and off it, one fixed by its merged PR, one with an accepted risk),
// security-empty (a run that found nothing), security-running (Run all in progress), security-behind (#169:
// main behind its remote, every tool "3 commits on the remote since then"), security-not-updated (#169: a Run
// all that could not update main, uncommitted changes, with the commit the tools read), security-fixed (#208: the
// security-filed demo whose lodash package a later scan no longer reports: its package badge "Fixed"), security-large
// (#255: a 230-finding code package folded to 20, "+ 2 folders", the split hint; open it: --click
// "[data-testid=security-package-more]"). The Summary's Security card: --tab overview --mode security.
// #608: --tab settings --mode how: the settings on How it works, a team's project whose import was finished (its
// readings answered by a stub; one answer of its own, a branch that looks idle). A question open: --click
// "[data-question=changes]". --mode how-changed: two answers given there, what they moved and the save bar;
// --mode how-loading (the readings never come) and how-unread (they fail). A project with no readings: --tab settings.
// #627: --tab probe is the Probe screen and --tab summary --mode offer | offer-pr the probe's offer; their modes:
// ../probe-states.js.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { largeProjectFixture } = require('../helpers');
const probe = require('../probe-states');
const { demoPerformanceRuns } = require('./analytics');
const { demoConflictMap } = require('./backlog');
const { demoFork } = require('./projects');
const { demoLocalMerge } = require('./releases');
const { demoRoadmap } = require('./roadmap');
const { demoChildRuns, demoRunHistory } = require('./workflows');

const jsBody = (n) => `function discount(total) {\n  return total > 100 ? total * 0.9 : total;\n}\n${Array.from({ length: n }, (_, i) => `const rate${i} = ${i};`).join('\n')}\nmodule.exports = { discount };\n`;
const pyBody = (n) => `def discount(total):\n    return total * 0.9 if total > 100 else total\n${Array.from({ length: n }, (_, i) => `RATE_${i} = ${i}`).join('\n')}\n`;
const ARCH_COMMITS = [
  ['2026-05-04', 'Add billing, the API and the export', { 'src/billing.js': jsBody(20), 'src/api.js': jsBody(8), 'tools/export.py': pyBody(10), 'README.md': '# demo-app\n' }],
  ['2026-06-02', 'Change the discount rule', { 'src/billing.js': jsBody(40), 'tools/export.py': pyBody(14) }],
  ['2026-07-07', 'Grow billing', { 'src/billing.js': jsBody(60), 'src/api.js': jsBody(12) }],
  ['2026-08-11', 'Discount for partners', { 'src/billing.js': jsBody(90), 'tools/export.py': pyBody(20) }],
  ['2026-09-15', 'Export in CSV', { 'tools/export.py': pyBody(30), 'src/billing.js': jsBody(120) }],
];

const finding = (kind, title, files, severity, evidence, refactor) => ({ kind, title, files, severity, evidence, refactor });
// #730: the City tab's demo-city modes; the legacy --tab architecture / refactor open City or Health
const CITY_MODES = ['city', 'city-agents', 'city-issue', 'city-release', 'city-stage', 'city-unmeasured'];
const CITY_TAB_MODES = [...CITY_MODES, 'analyzing', 'city-large', 'city-no-folder', 'error', 'map-refresh', 'no-folder'];
function tabOf(args) {
  if (args.tab === 'architecture') return CITY_TAB_MODES.includes(args.mode) ? 'city' : 'health';
  if (args.tab === 'refactor') return 'health';
  return args.tab;
}
const DUPLICATED = finding('duplicated-rule', 'Discount rule duplicated in the API and the export', [{ path: 'src/billing.js', lines: '1-3' }, { path: 'tools/export.py', lines: '1-2' }], 'medium', 'Both files apply 10% off above 100; they changed together in 4 of 4 commits.', 'Keep the rule in one module the export calls.');

// The two saved reports (the steps' shape, packages/engine/domains/oracle/oracle-architecture.js saveReport) and six real runs since
function demoArchitectureReports(ws, projectId, head) {
  const dir = path.join(ws.root, 'architecture', projectId);
  fs.mkdirSync(dir, { recursive: true });
  const save = (date, costUsd, report) => {
    const id = date.replace(/[:.]/g, '-');
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, date, project_id: projectId, head, costUsd, tokens: { input: 9100, output: 2900 }, simulated: false, report }, null, 2));
  };
  save('2026-09-20T09:00:00.000Z', 0.38, {
    summary: 'Billing grows in one file; the export script keeps its own copy of the rules.',
    areas: [{ area: 'src', verdict: 'billing.js holds every rule.' }],
    findings: [DUPLICATED, finding('test-gap', 'No test pins the export', [{ path: 'tools/export.py', lines: '1-30' }], 'low', 'No test file names the export.', 'Add characterization tests for the CSV export.')],
  });
  save('2026-10-01T09:00:00.000Z', 0.42, {
    summary: 'Billing rules are split between the API and the export script.',
    areas: [{ area: 'src', verdict: 'The API holds the billing rules.' }, { area: 'tools', verdict: 'The export repeats one of them.' }],
    findings: [DUPLICATED, finding('oversized-unit', 'billing.js grows with every pricing change', [{ path: 'src/billing.js', lines: '1-124' }], 'high', '124 lines, changed in 4 of the last 4 months: the top hotspot.', 'Split partner pricing out of billing.js into its own module.')],
  });
  for (let i = 1; i <= 6; i++) {
    const runId = `20261002-0${i}0000-arch000${i}`;
    const runDir = path.join(ws.runs, runId);
    const startedAt = `2026-10-0${i + 1}T10:00:00.000Z`;
    const finishedAt = `2026-10-0${i + 1}T10:30:00.000Z`;
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(path.join(runDir, 'events.jsonl'), [
      { type: 'workflow.started', ts: startedAt, run_id: runId, seq: 1, workflow: 'software-development', project_id: projectId },
      { type: 'workflow.finished', ts: finishedAt, run_id: runId, seq: 2, status: 'success' },
    ].map((e) => JSON.stringify(e)).join('\n'));
    fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify({ workflow: 'software-development', status: 'success', mock: false, project_id: projectId, started_at: startedAt, finished_at: finishedAt, sessions: [] }));
  }
}

// A repository in two languages, its history on main → its head commit
function demoArchitectureRepo(folder, commits = ARCH_COMMITS) {
  const git = (a, date) => execFileSync('git', ['-C', folder, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'core.autocrlf=false', ...a], { stdio: 'pipe', env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) } });
  git(['init', '-q', '-b', 'main']);
  for (const [day, message, files] of commits) {
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
      fs.writeFileSync(path.join(folder, rel), text);
    }
    git(['add', '-A']);
    git(['commit', '-q', '-m', message], `${day}T10:00:00Z`);
  }
  return commits.length ? String(git(['rev-parse', 'HEAD'])).trim() : null;
}

// #372: a saved city plan that only covers src/: tools/export.py matches no district (50% of the
// drawn files, and a new top-level folder), so the tab advises "Refresh the map"
function demoCityPlan(ws, projectId) {
  const dir = path.join(ws.root, 'architecture', projectId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'city-plan.json'), JSON.stringify({
    version: 1, project: 'demo-app', summary: 'The billing API and its export tools (simulated data).',
    zones: [{ id: 'core', name: 'Billing core', kind: 'industrial', purpose: 'The billing rules.' }],
    districts: [{ id: 'billing', name: 'Billing rules', zone: 'core', purpose: 'Prices and discounts.', include: ['/src/**'] }],
  }, null, 2));
}

// #373: a bigger city: four folders of files of growing size, then a city plan with a landmark and a port
const cityFile = (n) => `${Array.from({ length: n }, (_, i) => `function step${i}(x) {\n  return x > ${i} ? x - ${i} : x + ${i};\n}`).join('\n')}\nmodule.exports = {};\n`;
const CITY_FOLDERS = { 'packages/engine/engine': 9, 'apps/desktop/renderer/views': 12, 'docs/guides': 6, 'scripts/build': 4 };
const CITY_COMMITS = [
  ...ARCH_COMMITS,
  ['2026-09-22', 'Grow the engine and the views', Object.fromEntries(Object.entries(CITY_FOLDERS).flatMap(([dir, n]) => Array.from({ length: n }, (_, i) => [
    `${dir}/${dir.startsWith('docs') ? `guide-${i}.md` : `part-${i}.js`}`, dir.startsWith('docs') ? `# Guide ${i}\n${'Text.\n'.repeat(4 + i * 3)}` : cityFile(2 + ((i * 7) % 11)),
  ])))],
  ['2026-09-29', 'Tune the engine', { 'packages/engine/engine/part-0.js': cityFile(16), 'packages/engine/engine/part-3.js': cityFile(12), 'apps/desktop/renderer/views/part-1.js': cityFile(14) }],
];
const CITY_PLAN = {
  version: 1, project: 'demo-app', summary: 'Billing, its engine and views, with the export and the docs.',
  zones: [
    { id: 'core', name: 'Core', kind: 'industrial', purpose: 'Billing and the engine.' },
    { id: 'ui', name: 'Interface', kind: 'commercial', purpose: 'What people see.' },
    { id: 'tooling', name: 'Tooling', kind: 'workshop', purpose: 'Build and export scripts.' },
    { id: 'books', name: 'Library', kind: 'library', purpose: 'Docs.' },
  ],
  districts: [
    { id: 'billing', name: 'Billing', zone: 'core', include: ['src/billing.js', 'src/api.js'] },
    { id: 'engine', name: 'Engine', zone: 'core', include: ['packages/engine/engine/**'] },
    { id: 'views', name: 'Views', zone: 'ui', include: ['apps/desktop/renderer/**'] },
    { id: 'scripts', name: 'Scripts', zone: 'tooling', include: ['scripts/**', 'tools/**'] },
    { id: 'guides', name: 'Guides', zone: 'books', include: ['docs/**', 'README.md'] },
  ],
  landmarks: [{ path: 'src/billing.js', label: 'Billing rules' }],
  ports: [{ id: 'payments', name: 'Payments API', via: ['src/api.js', 'src/billing.js'] }],
};

// #782: the two-language repository grown in Rust: most of its files have no measured complexity
const rustFile = (n) => `pub fn discount(total: f64) -> f64 {\n    if total > 100.0 { total * 0.9 } else { total }\n}\n${Array.from({ length: n }, (_, i) => `pub const RATE_${i}: u32 = ${i};`).join('\n')}\n`;
const RUST_FOLDERS = { 'crates/store/src': 7, 'crates/cli/src': 5, 'crates/providers/src': 6 };
const UNMEASURED_COMMITS = [
  ...ARCH_COMMITS,
  ['2026-09-22', 'Move the engine to Rust', Object.fromEntries(Object.entries(RUST_FOLDERS).flatMap(([dir, n]) => Array.from({ length: n }, (_, i) => [`${dir}/part_${i}.rs`, rustFile(4 + ((i * 7) % 11))])))],
  ['2026-09-29', 'Tune the store', { 'crates/store/src/part_0.rs': rustFile(30), 'crates/cli/src/part_1.rs': rustFile(24) }],
  ['2026-10-06', 'Tune the store again', { 'crates/store/src/part_0.rs': rustFile(40) }],
];
const UNMEASURED_PLAN = {
  version: 1, project: 'demo-app', summary: 'The Rust engine, its command line and the billing it replaced.',
  zones: [
    { id: 'core', name: 'Core', kind: 'industrial', purpose: 'The store and the providers.' },
    { id: 'tooling', name: 'Tooling', kind: 'workshop', purpose: 'The command line and the export.' },
    { id: 'legacy', name: 'Billing', kind: 'commercial', purpose: 'What is still JavaScript.' },
  ],
  districts: [
    { id: 'store', name: 'Store', zone: 'core', include: ['crates/store/**'] },
    { id: 'providers', name: 'Providers', zone: 'core', include: ['crates/providers/**'] },
    { id: 'cli', name: 'Command line', zone: 'tooling', include: ['crates/cli/**', 'tools/**'] },
    { id: 'billing', name: 'Billing', zone: 'legacy', include: ['src/**', 'README.md'] },
  ],
};

// #374: two runs in progress on the city (architecture:agents' answer, simulated data): a developer
// changing an engine file (its building has uncommitted changes: a crane), a reviewer reading the
// billing rules, a second run's developer writing a file the city does not have yet, and both runs
// changing src/billing.js (a collision risk)
const agentAt = (session_id, agent, step, p, kind, provider, model) => ({ session_id, agent, step, provider, model, tool: kind === 'change' ? 'Edit' : 'Read', kind, path: p, ts: '2026-10-13T10:05:00.000Z' });
const demoCityAgents = (projectId) => ({
  projectId,
  runs: [
    {
      id: '20261013-100000-c1ty0001', workflow: 'software-development', colour: '#e4572e',
      agents: [
        agentAt('s-dev-1', 'developer', 'implement', 'packages/engine/engine/part-3.js', 'change', 'claude', 'claude-opus-5-5'),
        agentAt('s-rev-1', 'reviewer', 'code_review', 'src/billing.js', 'read', 'codex', 'gpt-5.5'),
      ],
      trail: ['src/billing.js', 'packages/engine/engine/part-0.js', 'packages/engine/engine/part-3.js'],
      dirty: ['packages/engine/engine/part-3.js'],
    },
    {
      id: '20261013-101500-c1ty0002', workflow: 'software-development', colour: '#4c9be8',
      agents: [agentAt('s-dev-2', 'developer', 'implement', 'apps/desktop/renderer/views/part-new.js', 'change', 'claude', 'claude-sonnet-5-5')],
      trail: ['src/billing.js', 'apps/desktop/renderer/views/part-1.js', 'apps/desktop/renderer/views/part-new.js'],
      dirty: [],
    },
  ],
  collisions: [{ path: 'src/billing.js', runs: ['20261013-100000-c1ty0001', '20261013-101500-c1ty0002'] }],
});

// #375: an open issue's impact preview (its body cites two city files, `file:line-line` (#427) and a
// plain path, and its `## Expected files` section (#429) names one of them and a file the city does not
// have yet, expected in Views; the Product Owner's saved group adds an engine file), and a roadmap
// stage of two items that would both change src/billing.js (simulated data)
const DEMO_IMPACT_ISSUE = {
  number: 412, title: 'Apply the loyalty discount to the invoice totals', runs: [],
  body: 'The discount rule lives in `src/billing.js:42-58`; the totals come from packages/engine/engine/part-3.js.\n\n## Expected files\n\n- `src/billing.js`: the discount rule\n- `apps/desktop/renderer/views/part-new.js` (new): the loyalty badge\n',
};
const DEMO_IMPACT_PO = [{ role: 'po', answer: { summary: 'One group.', groups: [{ issues: [412], workflow: 'software-development.yaml', reason: 'Billing rules.', files: ['src/billing.js', 'packages/engine/engine/part-0.js'] }], conflicts: [], enrich: [] } }];
const DEMO_IMPACT_STAGE = {
  name: 'Billing fixes',
  items: [
    { id: 'it-412', number: 412, title: 'Apply the loyalty discount', body: 'Change `src/billing.js` and `packages/engine/engine/part-0.js`.' },
    { id: 'it-413', number: 413, title: 'Round the export totals', body: 'Round in `src/billing.js`, document it in `docs/guides/guide-1.md`.' },
    { id: 'it-414', number: 414, title: 'Faster invoice list', body: 'Paginate `apps/desktop/renderer/views/part-1.js`.' },
  ],
};

// #376: release 1.1.2 after 1.1.1 (the city's head) on simulated data: a new view (#21), the engine
// and billing changed by a few and many lines (#22), a guide removed and a script renamed (#23)
const RELEASE_COMMITS = [
  ['2026-10-06', 'Add the invoice view (#21)', { 'apps/desktop/renderer/views/invoice.js': cityFile(9) }],
  ['2026-10-07', 'Faster engine, partner prices (#22)', { 'packages/engine/engine/part-2.js': cityFile(14), 'packages/engine/engine/part-5.js': cityFile(6), 'src/billing.js': jsBody(220) }],
];
function demoReleaseCity(folder) {
  const git = (a, date) => execFileSync('git', ['-C', folder, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'core.autocrlf=false', '-c', 'tag.gpgSign=false', ...a], { stdio: 'pipe', env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) } });
  git(['tag', '1.1.1']);
  for (const [day, message, files] of RELEASE_COMMITS) {
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
      fs.writeFileSync(path.join(folder, rel), text);
    }
    git(['add', '-A']);
    git(['commit', '-q', '-m', message], `${day}T10:00:00Z`);
  }
  git(['rm', '-q', 'docs/guides/guide-5.md']);
  git(['mv', 'scripts/build/part-1.js', 'scripts/build/bundle.js']);
  git(['commit', '-q', '-m', 'Drop the old guide, name the bundle script (#23)'], '2026-10-08T10:00:00Z');
  git(['tag', '1.1.2']);
}

const LARGE_PLAN = path.join('poc', 'project-map', 'plans', 'craftorio.city-plan.json');

// #387: --mode large, the Architecture tab at a real scale: the latest report holds the 60 findings of
// the shared large-project fixture (scripts/screenshot/helpers.js), over its seven areas
function demoLargeReport(ws, projectId, head, targets = null) {
  const { files, findings } = largeProjectFixture();
  const areas = [...new Set(files.map((f) => f.path.split('/').slice(0, 2).join('/')))]
    .map((area) => ({ area, verdict: `${files.filter((f) => f.path.startsWith(`${area}/`)).length} files; ${findings.filter((x) => x.files[0].path.startsWith(`${area}/`)).length} findings.` }));
  // #386: the findings on the project's own files (its Danger Zone scores them)
  const placed = targets ? findings.map((f, i) => ({ ...f, files: [{ ...f.files[0], path: targets[i % targets.length] }] })) : findings;
  const id = '2026-10-10T09-00-00-000Z';
  fs.mkdirSync(path.join(ws.root, 'architecture', projectId), { recursive: true });
  fs.writeFileSync(path.join(ws.root, 'architecture', projectId, `${id}.json`), JSON.stringify({
    id, date: '2026-10-10T09:00:00.000Z', project_id: projectId, head, costUsd: 1.84, tokens: { input: 64000, output: 9800 }, simulated: false,
    report: { summary: `${files.length} files in ${areas.length} areas; the engine and the views carry most of the findings.`, areas, findings: placed },
  }, null, 2));
}

// #386: the checkout's largest JavaScript files under src/, the likeliest Danger Zone
function largestSourceFiles(dir, count) {
  const listed = execFileSync('git', ['-C', dir, 'ls-files', 'src'], { encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.js'));
  const size = (f) => { try { return fs.statSync(path.join(dir, f)).size; } catch { return 0; } };
  return listed.map((f) => [f, size(f)]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, count).map(([f]) => f);
}

// #360: a churn-complexity result run on the first demo commit (so the seed is stale by the commits
// since), the first two seeds never run, and dependency-map available as the project's tool
const DEMO_SEED_FILES = [['src/billing.js', 9, 14], ['src/api.js', 6, 5], ['tools/export.py', 3, 4], ['README.md', 2, 1]];
function demoSeedResult() {
  const max = { churn: 10, complexity: 15 };
  const dots = DEMO_SEED_FILES.map(([file, churn, complexity]) => {
    const x = 40 + (churn / max.churn) * 320;
    const y = 220 - (complexity / max.complexity) * 190;
    return `<circle cx="${x}" cy="${y}" r="7" fill="${churn > 5 && complexity > 5 ? '#e5484d' : '#4c8bf5'}"/><text x="${x + 10}" y="${y + 4}">${file}</text>`;
  }).join('');
  const rows = DEMO_SEED_FILES.map(([f, c, x]) => `<tr><td>${f}</td><td>${c}</td><td>${x}</td></tr>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{font:13px system-ui,sans-serif;margin:16px;color:#1d2433}svg text{font-size:11px}table{border-collapse:collapse;margin-top:12px}td,th{padding:4px 10px;border-bottom:1px solid #dde}</style></head><body><h2>Churn against complexity</h2><p>4 files measured at the latest commit; 1 in the Danger Zone (src/billing.js).</p><svg width="480" height="250"><line x1="40" y1="220" x2="460" y2="220" stroke="#889"/><line x1="40" y1="20" x2="40" y2="220" stroke="#889"/><text x="400" y="240">commits</text><text x="4" y="16">complexity</text>${dots}</svg><table><tr><th>File</th><th>Commits</th><th>Complexity</th></tr>${rows}</table></body></html>`;
  const model = { files: DEMO_SEED_FILES.map(([file, churn, complexity]) => ({ churn, complexity, file })), measured: 'indentation depth (no complexity tool installed)' };
  return { html, model };
}

function demoSeeds(ws, project, firstCommit) {
  const date = '2026-10-12T09-30-00-000Z';
  const dir = path.join(ws.root, 'architecture', project.id, 'seeds', 'churn-complexity', date);
  const { html, model } = demoSeedResult();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'result.html'), html);
  fs.writeFileSync(path.join(dir, 'model.json'), JSON.stringify(model, null, 2));
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ source: 'oracle', costUsd: 0.38, tokens: { input: 21000, output: 4200 }, simulated: false, head: firstCommit, date, at: '2026-10-12T09:30:00.000Z', seed: 'churn-complexity', project_id: project.id, report: null }, null, 2));
}

function seedArchitecture(args, ws, project, { appDir, projects }) {
  if (args.mode === 'not-git') return;
  if (args.mode === 'facts-large') { // #386: this repository, with the 60 findings on its own files
    projects.updateProject(ws.projects, project.id, { folder: appDir });
    const commit = execFileSync('git', ['-C', appDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    demoLargeReport(ws, project.id, { commit, date: '2026-10-10T09:00:00Z' }, largestSourceFiles(appDir, 40));
    return;
  }
  if (args.mode === 'city-large') { // #382: this repository, with the POC's plan
    projects.updateProject(ws.projects, project.id, { folder: appDir });
    const plan = JSON.parse(fs.readFileSync(path.join(appDir, LARGE_PLAN), 'utf8'));
    require('@craftorio/engine/domains/oracle/oracle-architecture').writePlan(path.join(ws.root, 'architecture'), project.id, plan, '2026-10-01T09:00:00.000Z');
    return;
  }
  // #730: the City tab with no --mode draws the demo city
  const city = CITY_MODES.includes(args.mode) || (args.tab === 'city' && !args.mode);
  const unmeasured = args.mode === 'city-unmeasured';
  const commits = args.mode === 'empty' ? [] : unmeasured ? UNMEASURED_COMMITS : city ? CITY_COMMITS : ARCH_COMMITS;
  const head = demoArchitectureRepo(project.folder, commits);
  if (args.mode === 'city-release') demoReleaseCity(project.folder);
  if (head && args.mode !== 'never') demoArchitectureReports(ws, project.id, { commit: head, date: '2026-09-15T10:00:00Z' });
  if (head && args.mode === 'large') demoLargeReport(ws, project.id, { commit: head, date: '2026-09-15T10:00:00Z' });
  if (args.mode === 'map-refresh') demoCityPlan(ws, project.id);
  if (city) require('@craftorio/engine/domains/oracle/oracle-architecture').writePlan(path.join(ws.root, 'architecture'), project.id, unmeasured ? UNMEASURED_PLAN : CITY_PLAN, '2026-10-01T09:00:00.000Z');
  if (head && args.mode?.startsWith('seeds')) {
    const first = execFileSync('git', ['-C', project.folder, 'rev-list', '--max-parents=0', 'HEAD'], { encoding: 'utf8' }).trim().split('\n')[0];
    demoSeeds(ws, project, first);
    projects.updateProject(ws.projects, project.id, { seedTools: { 'dependency-map': 'node tools/dependency-map.js --json' } });
  }
}

// #730: the Health tab's latest report with its "billing.js grows" finding filed as the roadmap's #10
// (its link and stage instead of the buttons) and the duplicated rule's proposal from before #730
function demoHealth(ws, projectId) {
  const arch = require('@craftorio/engine/domains/oracle/oracle-architecture');
  const grows = finding('oversized-unit', 'billing.js grows', [{ path: 'src/billing.js', lines: '1-124' }]);
  arch.recordFiled(path.join(ws.root, 'architecture'), projectId, arch.findingKey(grows), { issue: 10, issueUrl: 'https://github.com/demo/demo-app/issues/10', reportId: '2026-10-01T09-00-00-000Z', at: '2026-10-02T09:00:00.000Z' });
  demoRefactor(ws, projectId);
}

// #137: --mode filed-closed is that Health tab after the filed finding's run: issue #10 closed by its
// merged PR in the synced backlog, so the card says "closed · PR merged" instead of "new" and a stage
function demoFiledClosed(ws, projectId) {
  demoHealth(ws, projectId);
  const file = path.join(ws.backlog, `${projectId}.json`);
  let data = { projectId, platform: 'github', repo: 'demo/demo-app', syncedAt: '2026-10-03T09:00:00.000Z', issues: [], epics: [] };
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* no synced backlog yet: the one above */ }
  const closed = { number: 10, title: 'billing.js grows', state: 'CLOSED', url: 'https://github.com/demo/demo-app/issues/10', updatedAt: '2026-10-03T08:00:00.000Z', closedBy: { pullRequest: { number: 11, state: 'MERGED', url: 'https://github.com/demo/demo-app/pull/11' } } };
  data.issues = [closed, ...(data.issues || []).filter((i) => Number(i.number) !== 10)];
  fs.mkdirSync(ws.backlog, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

// #357: the proposals made before #730 on the Architecture demo (keyed as the findings they came from,
// so the Health tab lists them under those findings) and the cadence on with 6 of its runs counted
function demoRefactor(ws, projectId) {
  const { findingKey } = require('@craftorio/engine/domains/oracle/oracle-architecture');
  const runs = require('@craftorio/engine/domains/run/runs');
  const cadence = require('@craftorio/engine/domains/refactor/refactor-cadence');
  const dir = path.join(ws.root, 'refactor', projectId);
  const at = (days) => new Date(Date.now() - days * 864e5).toISOString();
  const arch = (id, f, extra) => ({ id, source: 'architecture', key: findingKey(f), reportId: 'demo-report-2', kind: f.kind, title: f.title, files: f.files, evidence: f.evidence, severity: f.severity, refactor: f.refactor, createdAt: at(20), status: 'proposed', ...extra });
  const owner = (id, target, improvement, extra) => ({ id, source: 'owner', key: `demo:${id}`, title: improvement, target, improvement, evidence: 'Hotspot rank 2, in the Danger Zone since July.', files: [target], createdAt: at(12), status: 'proposed', ...extra });
  const proposals = [
    arch('architecture-demo-1', DUPLICATED, { rank: 1, complexity: 2, rankReason: 'Highest Danger Zone score, and no unfinished roadmap item touches its files.' }),
    arch('architecture-demo-2', finding('god-module', 'Billing module holds 120 rate constants and the discount rule', [{ path: 'src/billing.js' }], 'high', 'The file grew in each of its 5 commits; 120 constants sit next to the rule.', 'Move the rates to a data file the rule reads.'), { rank: 2, complexity: 3, rankReason: 'Same hotspot as #1: after it, to avoid a conflict in src/billing.js.' }),
    owner('owner-demo-3', 'src/api.js', 'Split the request parsing out of the API handlers', { rank: 3, complexity: 1, rankReason: 'Small and isolated: a cheap win on a busy file.', issue: 11, before: { quadrant: 'danger-zone', score: 64, file: 'src/api.js', at: at(9) }, outcome: { leftDangerZone: true, scoreDrop: 33, improved: true, after: { quadrant: 'healthy', score: 31 }, at: at(8) } }),
    owner('owner-demo-4', 'tools/export.py', 'Give the export one entry point per format with a very long title that is cut at the edge of the row', { rank: 4, complexity: 4, rankReason: 'Low churn: little value until the export changes again.', issue: 21, before: { quadrant: 'danger-zone', score: 58, file: 'tools/export.py', at: at(30) }, outcome: { leftDangerZone: false, scoreDrop: 0, improved: false, after: { quadrant: 'danger-zone', score: 58 }, at: at(28) } }),
    arch('architecture-demo-5', finding('naming', 'Export constants shout', [{ path: 'tools/export.py' }], 'low', 'RATE_0 to RATE_29 in upper case.', 'Rename them in snake case.'), { status: 'dismissed', dismissReason: 'Generated code, never edited by hand', dismissedAt: at(3) }),
  ];
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'proposals.json'), JSON.stringify({ proposals }, null, 2));
  // the cadence counts from the 7th latest real run: 6 counted, "next in 4 runs"
  const project = { id: projectId };
  const list = runs.listRuns(ws.runs);
  const ends = list.filter((r) => r.projectId === projectId && !r.mock && r.finishedAt).map((r) => r.finishedAt).sort().reverse();
  const since = ends[6] || null;
  const every = Math.min(cadence.CADENCE_MAX, Math.max(cadence.CADENCE_MIN, cadence.countedRuns(list, project, since) + 4));
  fs.writeFileSync(path.join(dir, 'cadence.json'), JSON.stringify({ on: true, every, since }, null, 2));
}

// #154: the Security tab's demo: the files that suggest each tool, then the store as a run on the recorded
// outputs leaves it (the engine's own merge), with the mode's issues, fix and accepted risk
const SECURITY_MODES = [
  'security',
  'security-behind',
  'security-download',
  'security-download-failed',
  'security-empty',
  'security-filed',
  'security-first',
  'security-fixed',
  'security-large',
  'security-missing',
  'security-not-updated',
  'security-running',
];
// #255 --mode security-large: a Semgrep scan with 230 findings of one rule over five folders (one package: its first
// 20 findings, "Show 210 more", the subject "+ 2 folders", the split hint) and an Electronegativity finding with no
// file (labelled by its rule and title)
function largeSecurityRaws(parsers) {
  const folders = ['lib/db/', 'lib/mail/', 'src/api/', 'src/jobs/', 'src/web/'];
  const results = Array.from({ length: 230 }, (_, i) => {
    const j = Math.floor(i / folders.length);
    return { check_id: 'javascript.express.security.audit.xss.direct-response-write', path: `${folders[i % folders.length]}mod-${String(Math.floor(j / 4)).padStart(2, '0')}.js`, start: { line: 5 + (j % 4) * 3 }, extra: { severity: 'WARNING', message: 'A response written from user input' } };
  });
  const noFile = [{ id: 'NODE_INTEGRATION_JS_CHECK', description: 'Disable nodeIntegration for untrusted origins', file: '', location: { line: 7 }, severity: { name: 'HIGH' } }];
  return { semgrep: parsers.parseSemgrep({ results }), electronegativity: parsers.parseElectronegativity(noFile) };
}

function seedSecurity(args, ws, project) {
  const findings = require('@craftorio/engine/domains/security/security-findings');
  const parsers = require('@craftorio/engine/domains/security/security-parsers');
  const { demoOutputs } = require('@craftorio/engine/domains/security/security-demo');
  const roadmaps = require('@craftorio/engine/domains/roadmap/roadmap');
  if (!fs.existsSync(path.join(project.folder, '.git'))) demoArchitectureRepo(project.folder);
  fs.writeFileSync(path.join(project.folder, 'package.json'), JSON.stringify({ name: 'demo-app', private: true, dependencies: { axios: '0.21.1', express: '4.17.1', lodash: '4.17.20', mkdirp: '0.5.5' } }, null, 2));
  fs.writeFileSync(path.join(project.folder, 'package-lock.json'), JSON.stringify(demoOutputs().npmLock, null, 2));
  fs.writeFileSync(path.join(project.folder, 'Dockerfile'), 'FROM node:22-slim\nCOPY . /app\nCMD ["node", "/app/src/api.js"]\n');
  fs.mkdirSync(path.join(project.folder, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(project.folder, '.github', 'workflows', 'ci.yml'), 'name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n');
  securityDemo = { ws, project };
  if (['security-first', 'security-missing', 'security-download', 'security-download-failed'].includes(args.mode)) return;
  const demo = demoOutputs();
  const empty = args.mode === 'security-empty';
  const raws = {
    'npm-audit': empty ? [] : parsers.parseNpmAudit(demo.npmAudit, demo.npmLock),
    'osv-scanner': empty ? [] : parsers.parseOsv(demo.osv),
    gitleaks: empty ? [] : parsers.parseGitleaks(demo.gitleaks),
    'platform-alerts': empty ? [] : [...parsers.parseDependabot(demo.alerts.dependabot), ...parsers.parseCodeScanning(demo.alerts.codeScanning), ...parsers.parseSecretScanning(demo.alerts.secretScanning)],
  };
  if (args.mode === 'security-large') Object.assign(raws, largeSecurityRaws(parsers));
  const head = execFileSync('git', ['-C', project.folder, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const root = path.join(ws.root, 'security');
  const hour = 36e5;
  const run = (state, stamp, ago, pick = () => true) => {
    const now = new Date(Date.now() - ago);
    for (const [toolId, list] of Object.entries(raws)) findings.applyRun(state, { toolId, raws: list.filter(pick), runStamp: stamp, now, meta: { head, durationMs: toolId === 'gitleaks' ? 31000 : 3000, simulated: true, skipped: [] } });
    return state;
  };
  if (args.mode !== 'security-filed' && args.mode !== 'security-fixed') {
    // two findings known from an earlier run, the others new in the last one
    const known = (r) => r.kind === 'secret' || r.package === 'cookie';
    findings.writeState(root, project.id, run(empty ? findings.emptyState() : run(findings.emptyState(), 'run-1', 26 * hour, known), 'run-2', 2 * hour));
    return;
  }
  const state = run(findings.emptyState(), 'run-1', 50 * hour);
  const by = (test) => Object.values(state.findings).filter(test);
  const ids = (test) => by(test).map((f) => f.id);
  const url = (n) => `https://github.com/example/demo-app/issues/${n}`;
  const planned = (roadmaps.readRoadmap(ws.backlog, project.id)?.stages || []).flatMap((s) => s.items || []).find((x) => x.status === 'planned');
  const inRoadmap = Number(planned?.number || planned?.issues?.[0]?.number) || 212;
  // #158: where each went and why: the platform's issue (private repository), a local issue (public repository,
  // no url), a private security advisory draft (no issue)
  findings.setFiled(state, ids((f) => f.package === 'minimist'), { issue: inRoadmap, issueUrl: url(inRoadmap), where: 'platform', visibility: 'private', now: new Date(Date.now() - 40 * hour) });
  findings.setFiled(state, ids((f) => f.package === 'lodash'), { issue: 213, where: 'local', visibility: 'public', now: new Date(Date.now() - 40 * hour) });
  findings.setFiled(state, ids((f) => f.package === 'axios'), { issue: 214, issueUrl: url(214), now: new Date(Date.now() - 40 * hour) });
  findings.setFiled(state, ids((f) => f.kind === 'secret'), { issue: null, where: 'advisory', advisoryUrl: 'https://github.com/example/demo-app/security/advisories/GHSA-demo-0001', now: new Date(Date.now() - 30 * hour) });
  findings.noteDone(state, (filed) => filed.issue === 214, new Date(Date.now() - 20 * hour));
  findings.acceptRisk(state, ids((f) => f.package === 'cookie')[0], { reason: 'The cookie names are fixed in the code; none comes from the user.', until: new Date(Date.now() + 89 * 24 * hour), now: new Date(Date.now() - 24 * hour) });
  // the last run no longer finds axios (its PR merged): the others are known; #208 security-fixed: nor lodash
  // (another change fixed it on the base, its issue still open): its package shows "Fixed"
  const gone = args.mode === 'security-fixed' ? ['axios', 'lodash'] : ['axios'];
  findings.writeState(root, project.id, run(state, 'run-2', 2 * hour, (r) => !gone.includes(r.package)));
}

// #161: --mode po-queue (--tab health or security): three issues prioritized and waiting for the Product Owner
// (two dependency findings and a quality one), the queue file channels/refactor.js reads: each tab's box with
// its count and "Plan with the Product Owner (3)"
function demoPoQueue(mode, ws, projectId) {
  if (mode !== 'po-queue') return;
  const dir = path.join(ws.root, 'refactor', projectId);
  const at = (minutes) => new Date(Date.now() - minutes * 6e4).toISOString();
  const entry = (number, source, title, files, minutes, extra) => ({ number, source, title, files, prioritizedAt: at(minutes), reason: 'Prioritized from the tab', ...extra });
  const queue = [
    entry(231, 'security', 'Upgrade lodash to 4.17.21 (prototype pollution)', ['package.json', 'package-lock.json'], 3, { kind: 'dependency' }),
    entry(232, 'security', 'Upgrade minimist to 1.2.6 (prototype pollution)', ['package.json', 'package-lock.json'], 2, { kind: 'dependency' }),
    entry(233, 'quality', 'Discount rule duplicated in the API and the export', ['src/billing.js', 'tools/export.py'], 1),
  ];
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'prioritized.json'), `${JSON.stringify(queue, null, 2)}\n`);
}

// the Health tab's demo per mode: the proposals (no mode, po-queue) or a filed issue closed by a merged PR
function demoHealthOf(mode, ws, projectId) {
  if (!mode || mode === 'po-queue') demoHealth(ws, projectId);
  if (mode === 'filed-closed') demoFiledClosed(ws, projectId);
}

// #290: the documents' project (created without a repository: createProject would clone it), public
async function demoDocsRepo(ws, projects, project) {
  const docs = await projects.createProject(ws.projects, { name: 'craftorio-docs', description: 'Documents of the demo project (simulated data)' });
  projects.updateProject(ws.projects, docs.id, { repo: 'https://github.com/example/craftorio-docs', repoVisibility: { value: 'public', repo: 'example/craftorio-docs' } });
  projects.updateProject(ws.projects, project.id, { docs: { mode: 'repo', project: docs.id, folder: 'intents', push: true } });
}

// #608: what the import read of the demo project, and the project as it saved it
const HOW_MODES = ['how', 'how-changed', 'how-loading', 'how-unread'];
const daysAgo = (n) => new Date(Date.now() - n * 24 * 3600e3).toISOString();
const HOW_READINGS = {
  history: [['history', 'yes'], ['people', 'many', { count: 4 }], ['landing', 'reviewed']],
  branches: [['testBranch', 'yes'], ['testBranchPublishes', 'environment'], ['baseBranch', 'stage'], ['releaseBranch', 'main']],
  ci: [['ci', 'pr+release'], ['mainPublishes', 'customers'], ['versions', 'manual'], ['tagPublishes', 'yes']],
  tests: [['tests', 'unit']],
  sensitive: [['sensitive', 'found', { path: 'src/billing.js' }]],
};
const HOW_BRANCHES = [['main', 1], ['stage', 95], ['release-2026-11-customer-portal-and-partner-billing', 12]].map(([name, days]) => ({ name, lastCommitAt: daysAgo(days) }));
function seedHow(ws, projects, project) {
  projects.updateProject(ws.projects, project.id, {
    autoMerge: { enabled: false },
    onboarding: { step: 'summary', finished: true, picks: { answers: { when_release: 'date' }, seen: ['changes'] } },
    productionBranch: 'main',
    runDefaults: { base_branch: 'stage', mode: 'remote' },
    sensitivePaths: ['src/billing.js'],
    workflowInputs: { feature: { test_order: 'code_first' } },
  }, { workflowsOf: () => ({ feature: { inputs: { test_order: { project: true, type: 'string', enum: ['e2e_first', 'code_first'] } } } }) }); // without it the parameters are dropped
}
function stubHow(mode) {
  const where = { branches: 'git', ci: '.github/workflows/release.yml', history: 'git log', sensitive: 'src/billing.js', tests: 'package.json' };
  const readings = Object.fromEntries(Object.entries(HOW_READINGS).map(([id, facts]) => [id, { status: 'done', facts: facts.map(([key, value, more]) => ({ key, value, where: where[id], ...more })) }]));
  stubChannel('onboarding:status', (_e, arg) => {
    if (mode === 'how-loading') return new Promise(() => {});
    if (mode === 'how-unread') throw new Error('The readings could not be opened');
    return { projectId: arg?.projectId, status: 'ready', access: { push: true }, readings, wizard: null };
  });
  stubChannel('projects:inputHints', () => ({ branches: HOW_BRANCHES.map((b) => b.name), branchList: HOW_BRANCHES, defaultBranch: 'main', runDefaults: { base_branch: 'stage', test_command: 'npm test' } }));
}
async function answerHow(click) {
  for (const [question, option] of [['test_environment', 'none'], ['changes', 'solo-pr']]) {
    await click(`[data-testid="project-how-row"][data-question="${question}"]`);
    await click(`[data-testid="project-how-card"] [data-option-id="${option}"]`);
    await click('[data-testid="project-how-card"] [data-testid="question-main"]');
  }
}

// The Settings tab's modes with a seed of their own. #290: docs-repo, the documents live in a second, public project
// (craftorio-docs, folder intents) with "Commit and push automatically" on: the Documents section shows the switch
// and its warning; #608: how…
function seedSettings(mode, ws, projects, project) {
  const own = mode === 'docs-repo' ? demoDocsRepo : HOW_MODES.includes(mode) ? seedHow : null;
  if (own) own(ws, projects, project);
  return Boolean(own);
}

function seed({ appDir, args, projects, ws, project }) {
  demoLocalMerge(ws, project.id);
  demoRoadmap(ws, project.id, args.live, args.budget, args.roadmap);
  demoChildRuns(ws, project.id);
  demoRunHistory(ws, project.id);
  if (args.tab === 'security' || SECURITY_MODES.includes(args.mode)) seedSecurity(args, ws, project);
  demoPoQueue(args.mode, ws, project.id);
  if (args.tab === 'security') return;
  // #197: --mode fork | fork-synced: the project is a fork behind the original (its head's "Behind the original"
  // line with Sync with the original) or with nothing to bring in (the button disabled with its reason)
  if (!args.tab && (args.mode === 'fork' || args.mode === 'fork-synced')) {
    demoFork(ws, projects, project, { behind: args.mode === 'fork' ? 3 : 0 });
    return;
  }
  if (args.tab === 'settings' && seedSettings(args.mode, ws, projects, project)) return;
  // #729: --mode workflows gives the Overview's Workflows block the wizard's picks as cards
  if (!args.tab && args.mode === 'workflows') {
    projects.updateProject(ws.projects, project.id, {
      workflows: [
        { name: 'feature', origin: 'bundled', category: 'build', variant: 'remote-code' },
        { name: 'fix', origin: 'bundled', category: 'build', variant: 'local-e2e' },
        { name: 'release', origin: 'bundled', category: 'build', variant: 'milestone', ci: 'pr+release' },
      ],
      defaultWorkflow: 'feature',
    });
    return;
  }
  // #22: --mode next-steps (opened with the wizard's Next steps card): a backend project (no screenshots
  // spike) whose Inbox already has the idea noted on the Review ("Capture the first idea" shown done);
  // --mode next-steps-empty: a frontend project with an empty Inbox (the card as before);
  // #25: --mode next-steps-no-repo: a project created with no remote (Add a repository leads)
  // #75: --mode next-steps-detected: no kind picked, its files (PHP) say backend (no screenshots spike)
  if (!args.tab && args.mode === 'next-steps-detected') {
    projects.updateProject(ws.projects, project.id, { kind: null });
    fs.writeFileSync(path.join(project.folder, 'composer.json'), JSON.stringify({ name: 'acme/cpf', require: { php: '>=8.2' } }, null, 2));
    fs.mkdirSync(path.join(project.folder, 'src'), { recursive: true });
    fs.writeFileSync(path.join(project.folder, 'src', 'Cpf.php'), '<?php\n\nfinal class Cpf\n{\n}\n');
    return;
  }
  if (!args.tab && args.mode?.startsWith('next-steps')) {
    projects.updateProject(ws.projects, project.id, { kind: args.mode === 'next-steps' ? 'backend' : 'frontend', ...(args.mode === 'next-steps-no-repo' ? { repo: '' } : {}) });
    if (args.mode === 'next-steps') {
      require('@craftorio/engine/domains/discovery/discovery').createCard(ws.discovery, project.id, { title: 'Support cross-realm objects', text: 'Noted on the Review.', column: 'inbox' });
    }
    return;
  }
  const tab = tabOf(args);
  if (tab === 'city') return seedArchitecture({ ...args, tab }, ws, project, { appDir, projects });
  if (tab === 'health') {
    seedArchitecture({ ...args, tab }, ws, project, { appDir, projects });
    demoHealthOf(args.mode, ws, project.id);
    return;
  }
  if (args.tab !== 'conflicts' || args.mode === 'not-git') return;
  if (args.mode === 'no-runs') {
    const git = (a) => execFileSync('git', ['-C', project.folder, ...a], { stdio: 'pipe' });
    git(['init', '-q', '-b', 'main']);
    fs.writeFileSync(path.join(project.folder, 'README.md'), '# demo-app\n');
    git(['add', '-A']);
    git(['-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', 'commit', '-q', '-m', 'Initial commit']);
    return;
  }
  demoPerformanceRuns(ws, project.folder, project.id);
  fs.mkdirSync(ws.backlog, { recursive: true });
  demoConflictMap(ws, project.id);
}

// #22: the next-steps modes open the page as the wizard's Finish does (the Next steps card shown)
const open = ({ args, js, project }) => js(`openProjectView(${JSON.stringify(project.id)}${args?.mode?.startsWith('next-steps') && !args.tab ? ', { nextSteps: true }' : ''})`);

// #360: a seed's run that never ends, or fails with the Oracle's error
function stubSeedRun(mode) {
  const seedRun = { 'seeds-running': () => new Promise(() => {}), 'seeds-error': () => { throw new Error('The Oracle\'s answer has no JSON block: nothing was saved.'); } }[mode];
  if (!seedRun) return false;
  const { ipcMain } = require('electron');
  ipcMain.removeHandler('seeds:run');
  ipcMain.handle('seeds:run', seedRun);
  return true;
}

// #360: the Seeds section in view; a stubbed run starts with the estimate's confirm accepted
async function showSeeds({ click, js, seedRun }) {
  if (seedRun) {
    await js('window.confirm = () => true');
    await click('[data-testid="seed-run-quality-gate-report"]');
  }
  await js('document.querySelector(\'[data-testid="seeds-section"]\')?.scrollIntoView()');
}

function stubChannel(channel, handler) {
  const { ipcMain } = require('electron');
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, handler);
}

// The Architecture tab's modes: the stubs before the tab opens, then the clicks once it is open
function stubArchitecture(mode) {
  // #356, #381: "Analyze this project" starts a run that never ends (its state stays on screen) or
  // fails to start with the Oracle's error
  const analysis = { analyzing: () => ({ runId: '20261013-215046-bc771765' }), error: () => { throw new Error('The Oracle refused the analysis: the daily budget is reached (US$ 5.00 of US$ 5.00).'); } }[mode];
  if (analysis) stubChannel('run:start', analysis);
  if (mode === 'city-agents') stubChannel('architecture:agents', (_e, arg) => demoCityAgents(arg && arg.projectId));
  // #375: the Product Owner's saved answers hold the issue's group (read, never asked)
  if (mode === 'city-issue') stubChannel('po:history', () => DEMO_IMPACT_PO);
  if (mode?.startsWith('lizard-')) stubLizardFacts(mode);
  return { analysis: Boolean(analysis), seedRun: stubSeedRun(mode) };
}

// #202: the Quality tab's "install lizard?" prompt, whatever this machine has installed: the demo's real facts
// with code files lizard would measure (TSX, Python, Rust) and no lizard on the engine's machine. --mode
// lizard-prompt: Install runs the engine's command; lizard-hint: no one-click command (macOS without Homebrew
// and Python), the install prose instead of the button
function stubLizardFacts(mode) {
  const facts = require('@craftorio/engine/domains/project/architecture-facts');
  const readFacts = facts.readFacts;
  const files = ['app/layout.tsx', 'app/page.tsx', 'src/lib.rs', 'tools/export.py'];
  const unmeasured = {
    count: files.length,
    extensions: ['.py', '.rs', '.tsx'],
    files,
    inline_scripts: ['public/index.html'],
    install: mode === 'lizard-hint' ? null : 'python3 -m pip install --user lizard',
    install_hint_key: mode === 'lizard-hint' ? 'setup.install_text_mac.lizard' : null,
    languages: ['Python', 'Rust', 'TSX'],
    lizard_installed: false,
  };
  facts.readFacts = async (...a) => {
    const answer = await readFacts(...a);
    if (!answer?.model?.complexity) return answer;
    return { ...answer, model: { ...answer.model, complexity: { ...answer.model.complexity, unmeasured_code: unmeasured } } };
  };
}

async function showArchitecture({ mode, click, js, project, analysis, seedRun }) {
  if (analysis) await click('[data-testid="architecture-analyze"]');
  if (mode?.startsWith('seeds')) await showSeeds({ click, js, seedRun });
  // #375: "Show on the map" of an issue, "Show the stage on the map" of a roadmap stage
  const pid = JSON.stringify(project.id);
  if (mode === 'city-issue') await js(`ProjectCityImpact.showIssue(${pid}, ${JSON.stringify(DEMO_IMPACT_ISSUE)})`);
  if (mode === 'city-stage') await js(`ProjectCityImpact.showStage(${pid}, ${JSON.stringify(DEMO_IMPACT_STAGE)})`);
  // #376: "Show on the map" of release 1.1.2
  if (mode === 'city-release') await js(`ProjectCityRelease.showRelease(${pid}, { from: '1.1.1', to: '1.1.2' })`);
  if (mode === 'no-folder' || mode === 'city-no-folder') await showNoFolder({ mode, click, js });
}

// #732: a project really without a folder on this machine (the page's project and the cached list
// lose it after the tab drew): Analyze shows the translated message, with no estimate on the retry
async function showNoFolder({ mode, click, js }) {
  await js('state.pv.project.folder = null; (state.projects || []).forEach((p) => { p.folder = null; })');
  await click(mode === 'city-no-folder' ? '[data-testid="project-city-analyze"]' : '[data-testid="architecture-analyze"]');
}

// #30: --mode next-steps-deps: the imported clone has a lockfile and no node_modules (the Next steps card offers
// npm ci); --mode next-steps-deps-failed: the install was tried and failed (its last line on the entry)
const DEMO_DEPS = { status: 'missing', lockfile: 'package-lock.json', command: 'npm ci --ignore-scripts' };
async function showMissingDeps({ args, click, js }) {
  stubChannel('onboarding:status', (_e, arg) => ({ projectId: arg?.projectId, status: 'ready', deps: DEMO_DEPS }));
  stubChannel('onboarding:install-deps', (_e, arg) => ({ projectId: arg?.projectId, status: 'ready', deps: { ...DEMO_DEPS, status: 'failed', reason: 'npm error code EUSAGE: package.json and package-lock.json are not in sync' } }));
  await js('state.pv.nextStepDeps = undefined; renderProjectView()');
  if (args.mode === 'next-steps-deps-failed') await click('[data-testid="next-step-install-deps"] button');
}

// #154: the Security tab's tools as the capture shows them, whatever this machine has installed: the engine's own
// rows (security-tools.js) from the demo store, every CLI found but OSV-Scanner in --mode security-missing;
// --mode security-running: a Run all that never ends, one tool done, one running, the others queued.
// #196: --mode security-download: OSV-Scanner missing on a Linux engine, Craftorio's verified download (Install,
// security:installTool never ends: --click "[data-testid=security-install-osv-scanner]" shows its progress);
// --mode security-download-failed: the same after a failed download, the prose with the link and the error
let securityDemo = null; // { ws, project } of the seed
// #196: OSV-Scanner's install facts on a Linux engine (install-commands.js), with a failed download's error
function downloadInstall(mode) {
  const ic = require('@craftorio/engine/domains/machine/install-commands');
  const error = mode === 'security-download-failed' ? 'download failed: getaddrinfo ENOTFOUND api.github.com' : null;
  return { download: ic.installDownload('osv-scanner', 'linux'), text: ic.installHint('osv-scanner', 'linux'), textKey: ic.installHintKey('osv-scanner', 'linux'), error };
}
function stubSecurity(mode) {
  const tools = require('@craftorio/engine/domains/security/security-tools');
  const findings = require('@craftorio/engine/domains/security/security-findings');
  const JOBS = { 'osv-scanner': 'running', gitleaks: 'queued', 'platform-alerts': 'queued' };
  let started = false;
  stubChannel('security:tools', () => {
    const { ws, project } = securityDemo;
    const state = findings.readState(path.join(ws.root, 'security'), project.id);
    const rows = tools.toolsFor(tools.detect(project)).map((tool) => {
      if (tool.soon || !tool.applies) return tools.rowOf(tool);
      const saved = state.tools[tool.id] || null;
      if (started && JOBS[tool.id]) return tools.rowOf(tool, { saved, job: JOBS[tool.id] });
      if (mode === 'security-missing' && tool.id === 'osv-scanner') return tools.rowOf(tool, { saved, installed: false, install: { command: 'brew install osv-scanner' } });
      if (mode?.startsWith('security-download') && tool.id === 'osv-scanner') return tools.rowOf(tool, { saved, installed: false, install: downloadInstall(mode) });
      // #169: the clone's main behind its remote (a run's PR merged on the platform): no local commit, 3 on the remote
      if (mode === 'security-behind' && saved) return tools.rowOf(tool, { saved, commitsSince: 0, remoteCommitsSince: 3, stale: true });
      return tools.rowOf(tool, { saved });
    });
    return { tools: rows, running: started, lastRun: Object.values(state.tools).map((x) => x.lastRun).filter(Boolean).sort().pop() || null };
  });
  if (mode === 'security-running') stubChannel('security:run', () => { started = true; return new Promise(() => {}); });
  if (mode === 'security-download') stubChannel('security:installTool', () => new Promise(() => {}));
  // #169: a Run all on a clone with uncommitted changes: main left as it is, the tools read its own commit
  if (mode === 'security-not-updated') {
    stubChannel('security:run', () => {
      const commit = execFileSync('git', ['-C', securityDemo.project.folder, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
      return { ran: [], update: { ok: false, updated: false, branch: 'main', commit, reason: 'dirty', text: 'main has uncommitted changes' } };
    });
  }
}

async function afterOpen({ args, click, js, project }) {
  if (await probe.showProbe({ args, click, js, project, stubChannel })) return;
  if (!args.tab && args.mode?.startsWith('next-steps-deps')) return showMissingDeps({ args, click, js });
  if (securityDemo) stubSecurity(args.mode);
  if (!args.tab) return;
  if (args.tab === 'security') {
    await js(`openProjectView(${JSON.stringify(project.id)}, { tab: 'security' })`);
    if (args.mode === 'security-running' || args.mode === 'security-not-updated') await click('[data-testid="security-run-all"]');
    return;
  }
  const how = args.tab === 'settings' && HOW_MODES.includes(args.mode);
  if (how) stubHow(args.mode);
  const tab = tabOf(args);
  // the tab's first read never ends: its loading state stays on screen
  if (tab === 'conflicts' && args.mode === 'loading') stubChannel('analytics:performance', () => new Promise(() => {}));
  const architecture = (tab === 'city' || tab === 'health') && stubArchitecture(args.mode);
  // the project screen's tabs: an old tab name opens its new home (city / conflicts → Code, health → Quality,
  // overview → Summary), and the seeds modes the Reports tab; a new name (--tab summary | runs | code | quality |
  // reports | settings) opens that tab
  const target = args.mode?.startsWith('seeds') ? 'reports' : tab;
  await js(`openProjectView(${JSON.stringify(project.id)}, { tab: ${JSON.stringify(target)} })`);
  if (architecture) await showArchitecture({ mode: args.mode, click, js, project, ...architecture });
  if (how && args.mode === 'how-changed') await answerHow(click);
}

module.exports = {
  afterOpen,
  modes: ['analyzing', 'security', 'security-empty', 'security-filed', 'security-first', 'security-fixed', 'security-large', 'security-missing', 'security-running', 'city', 'city-agents', 'city-issue', 'city-large', 'city-no-folder', 'city-release', 'city-stage', 'city-unmeasured', 'docs-repo', 'empty', 'error', 'facts-large', 'fork', 'fork-synced', 'how', 'how-changed', 'how-loading', 'how-unread', 'large', 'lizard-hint', 'lizard-prompt', 'loading', 'map-refresh', 'never', 'next-steps', 'next-steps-deps', 'next-steps-deps-failed', 'next-steps-detected', 'next-steps-empty', 'next-steps-no-repo', 'no-folder', 'no-runs', 'not-git', 'po-queue', 'seeds', 'seeds-error', 'seeds-running', 'workflows', ...probe.MODES],
  open,
  run: true,
  seed,
  tabs: ['overview', 'city', 'health', 'conflicts', 'architecture', 'refactor', 'security', 'probe', 'summary', 'settings'],
};
