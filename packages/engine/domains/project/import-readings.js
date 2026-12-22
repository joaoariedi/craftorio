// @ts-check
// #599: the import's readings (craftorio-docs intents/2026-12-10-project-import/): what code (git, files and platform deployments,
// never a model) reads of a project from the clone on, while the person answers the import's questions. The onboarding
// (service/areas/project-onboarding.js) runs each in the background and tells each fact once it is ready.
// - READINGS: the readings' ids, in the order they run: history, branches, ci, tests, docs, sensitive;
// - read(id, { folder }) → Promise<{ facts: [{ key, value, where }] }>: `key` a fact of
//   @craftorio/shared/import-rules-data.js FACT_VALUES when the reading gives one (history: history, people, landing;
//   branches: testBranch, releaseBranches, baseBranch, releaseBranch; ci: ci, mainPublishes, tagPublishes, versions,
//   rc, the release analysis' rules, domains/releases/release-analysis.js; tests: tests, online (#607, below); sensitive), another name for what the
//   rules do not read (the docs: readme, contributing, aiInstructions; secretsFile); `where` where it was seen: a file
//   or folder relative to the project ("package.json", "src/payments"), a file's line ("AGENTS.md:3") or the git source
//   ("git log", "git branch"). Never rejects: a folder without git or without the file gives no fact, or a fact saying
//   none. The docs (README, CONTRIBUTING, AGENTS.md, CLAUDE.md, the AI tools' instructions) are read as information,
//   never obeyed (#582, what-the-project-says.js): their first line, then test_command (for the question about tests;
//   with no test the files show, the tests reading says unit, seen there), one ask_first per place not to touch, one
//   ai_rule ({ value, where, against: the `changes` answers it goes against }) per rule against a choice, one
//   order_found per text that tries to give orders (orders_left_out: how many past the module's cap); what the docs say
//   (ai_tool, ai_must, ai_must_not, needs, change_process, base_branch); #775 one manifest_problem ({ value: the
//   problem's text, where: the manifest's file, field?, given?, allowed? }) per problem of .craftorio/project.yaml
//   (project-manifest.js problems), told here and never later; one contradiction ({ value, where, about, said,
//   kept: the files' answer, which wins }) or suggestion ({ value, where, about }: the files do not show it, to be
//   asked) per thing said that the files do not confirm; docs_read (the files read, with the limit and the truncated
//   ones) and docs_not_read (the Markdown files left, with their count); each list cut at MAX_LIST. A place not to
//   touch is also a sensitive place found (the sensitive reading). A file that usually holds secrets (.env) is only
//   seen to exist, its content is never read. The
//   files are read asynchronously (the engine's process goes on); the branch roles and the release analysis are read
//   once for the readings of one import (SHARED_MS);
// - waitsFor(questionId, readings) → { ready, readings }: the readings (by id: { status: waiting | running | done |
//   failed }) a question of QUESTIONS still waits for: the facts its rules and texts read (import-rules.js readsOf),
//   and those of the earlier answers it reads (`@x`, fromAnswer); a failed reading waits for nothing (its facts stay
//   unknown, the rules go on);
// - missingTools(project, readings, { installed }) → the tools the test and check commands need and the machine lacks
//   (#719), each with where to run what makes it there (#773: the dependency install of the copy's folder, the
//   language runtime and the project's setup command);
// - branchRolesOf(folder) → the branch roles (domains/releases/branch-roles.js) of a clone, with its defaultBranch;
//   shared with the Ways of working analysis (service/areas/workflow-interview.js).

const fs = require('fs');
const path = require('path');
const { QUESTIONS } = require('@craftorio/shared/import-rules-data');
const { readsOf } = require('@craftorio/shared/import-rules');
const { checksOff } = require('@craftorio/shared/run-inputs');
const { ciFiles, ciKindOf } = require('../../engine/ci-triggers');
const { installHint, lockfileOf } = require('@craftorio/shared/project-toolchains.cjs');
const { missingCommandTools } = require('../../engine/check-tools');
const { programOnPath } = require('../../engine/command-missing');
const { dependencyInstallCommand } = require('../../engine/deps-install');
const { projectSetupOf } = require('../machine/install-commands');
const { isDocFile } = require('../../engine/e2e-wide');
const { npmTestCommand } = require('../../engine/test-commands');
const {
  analyzeReleaseProcess,
  branchRoles,
  deployBranches,
} = require('../releases');
const {
  botMerger,
  git,
  historyAnswersOf,
  singleMerger,
  teamLandingOf,
  upstreamAddress,
} = require('./git-history');
const { languageDetails, listBranches } = require('./project-inputs');
const { folderFiles, importCommandsOf, testsKindOf } = require('./project-run-defaults');
const { readManifest } = require('./project-manifest');
const { packageManagerOf } = require('../../engine/test-commands');
const whatTheProjectSays = require('./what-the-project-says');

const {
  head,
  HEAD_BYTES,
  isReadme,
  MAX_DEPTH,
  MAX_FOLDERS,
  SECRETS_FILE,
  SKIP,
} = whatTheProjectSays;

const READINGS = ['history', 'branches', 'ci', 'tests', 'docs', 'sensitive'];

// The reading each rules fact comes from. The wizard supplies other facts, such as folder and push access.
const FACT_READING = {
  baseBranch: 'branches',
  ci: 'ci',
  history: 'history',
  landing: 'history',
  mainPublishes: 'ci',
  mergeHistory: 'history',
  mergePolicy: 'docs',
  online: 'tests',
  people: 'history',
  platformCadence: 'ci',
  platformPublishes: 'ci',
  previews: 'ci',
  rc: 'ci',
  releaseBranch: 'branches',
  releaseBranches: 'branches',
  sensitive: 'sensitive',
  tagPublishes: 'ci',
  testBranch: 'branches',
  tests: 'tests',
  versions: 'ci',
};

// release-analysis.js pieces.versions → the rules' versions (FACT_VALUES); candidates are cut by a person (rc: yes)
const VERSIONS = {
  candidates: 'manual',
  'each-change': 'per-merge',
  milestone: 'milestone',
  none: 'none',
  'now-and-then': 'manual',
  schedule: 'train',
};

const GIT_LOG = 'git log';
const GIT_BRANCH = 'git branch';
const GIT_TAG = 'git tag';

const isRepo = (/** @type {string} */ folder) => fs.existsSync(path.join(folder, '.git'));
const fact = (/** @type {string} */ key, /** @type {any} */ value, /** @type {string} */ where) => ({ key, value, where });

/** Source-free folders have nothing for the paid code analyses to inspect. */
function nearEmpty(/** @type {string} */ folder, files = folderFiles(folder)) {
  return files.every((file) => isDocFile(path.posix.basename(file)) || isReadme(path.posix.basename(file)));
}

/**
 * #773: the lockfile of the folder a command runs in, else of the nearest parent up to the project's root (`root`):
 * a pnpm or yarn monorepo's `cd web && pnpm test` installs at its root → { lockfile, manager, folder }, else null.
 * @param {string} from @param {string} root
 */
function lockfileAbove(from, root) {
  const top = path.resolve(root || from);
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    const lock = lockfileOf((/** @type {string} */ file) => fs.existsSync(path.join(dir, file)));
    if (lock) return { ...lock, folder: dir };
    const rel = path.relative(top, dir);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  }
}

/**
 * #773: what makes a missing tool (check-tools.js missingCommandTools' { tool, install, folder, manager? }) there, in
 * the folder of the project's copy its command runs in (`folder`): a Node package script's tool (or one of
 * node_modules/) comes with the dependency install (`dependencies: true`, `install` its exact command) of the folder
 * holding the lockfile (lockfileAbove: that folder, else a parent up to the project's root), else of `folder`; a
 * language runtime (go), or an executable of the dependencies' folder (vendor/bin/phpunit), names each runtime missing
 * (`runtime`: PHP, `tool` its command, `install` where to get it) with the project's own setup command (`setup`:
 * composer install), else, every runtime there, the setup itself; any other tool keeps its install hint.
 */
function whatMakes(/** @type {any} */ missing, /** @type {any} */ project, /** @type {(tool: string) => boolean} */ installed) {
  const folder = missing.folder || project.folder;
  const has = (/** @type {string} */ file) => fs.existsSync(path.join(folder, file));
  const tool = String(missing.tool).replace(/\\/g, '/');
  if (missing.manager || tool.startsWith('node_modules/')) {
    const lock = lockfileAbove(folder, project.folder);
    const manager = lock?.manager || missing.manager || 'npm';
    const install = dependencyInstallCommand(manager, { lockfile: lock?.lockfile, ignoreScripts: project.ignoreInstallScripts !== false });
    return [{ tool: missing.tool, install, folder: lock?.folder || folder, dependencies: true }];
  }
  const setup = projectSetupOf(has);
  const name = path.posix.basename(tool).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
  const ofSetup = setup && (setup.runtimes.some((r) => r.tools.includes(name)) || (setup.deps && tool.startsWith(`${setup.deps}/`)));
  if (!setup || !ofSetup) return [{ ...missing, folder }];
  const absent = setup.runtimes.filter((r) => !r.tools.some((t) => installed(t)));
  if (!absent.length) return [{ tool: missing.tool, install: setup.command, folder, dependencies: true }];
  return absent.map((r) => ({ tool: r.tools[0], runtime: r.name, install: installHint(r.tools[0]), setup: setup.command, folder }));
}

/** Inspect the commands the import offers or the owner chose, without running them (#773: whatMakes each missing tool). */
function missingTools(/** @type {any} */ project, /** @type {any} */ readings, /** @type {{ installed?: (tool: string) => boolean }} */ options = {}) {
  const { folder, runDefaults } = project;
  const commands = importCommandsOf(folder);
  const docs = readings?.docs?.facts || [];
  const installed = options.installed || ((/** @type {string} */ tool) => programOnPath(tool));
  const byTool = new Map();
  for (const key of ['test_command', 'check_command']) {
    const command = runDefaults?.[key] ?? (commands[key] || docs.find((/** @type {any} */ f) => f.key === key)?.value);
    if (key === 'check_command' && checksOff(command)) continue;
    for (const missing of missingCommandTools(folder, command, options)) {
      for (const made of whatMakes(missing, project, installed)) if (!byTool.has(made.tool)) byTool.set(made.tool, made);
    }
  }
  return [...byTool.values()];
}

// what the readings of one import share (the branch roles, the release analysis), read once per folder: kept
// SHARED_MS after it was asked, so a later import reads the clone again
const SHARED_MS = 60e3;
/** @type {Map<string, Promise<any>>} */
const shared = new Map();
function once(/** @type {string} */ what, /** @type {string} */ folder, /** @type {() => Promise<any>} */ fn) {
  const key = `${what}\n${path.resolve(folder)}`;
  if (!shared.has(key)) {
    shared.set(key, fn().catch(() => null));
    setTimeout(() => shared.delete(key), SHARED_MS).unref?.();
  }
  return /** @type {Promise<any>} */ (shared.get(key));
}

/** The branch roles (branch-roles.js) of the clone, what its CI deploys from as a sign, with its default branch. */
async function branchRolesOf(/** @type {string} */ folder) {
  const { defaultBranch } = await listBranches(folder, { checkout: false });
  return { defaultBranch, ...(await branchRoles(folder, git, { defaultBranch, deploysFrom: deployBranches(folder) })) };
}
const rolesOf = (/** @type {string} */ folder) => once('roles', folder, () => branchRolesOf(folder));
const releaseBranchesOf = (/** @type {string} */ folder) => once('release-branches', folder, async () => {
  const refs = await git(folder, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']);
  return String(refs || '').split('\n').some((ref) => /^refs\/(?:heads|remotes\/[^/]+)\/release\/.+/.test(ref));
});

// history: whether there is one, one person or many (robots apart, identities of one person merged), how changes land
async function readHistory(/** @type {string} */ folder, /** @type {ReadOptions} */ { fromFiles, importUpstream } = {}) {
  if (!isRepo(folder)) return [fact('history', 'empty', '.')];
  const roles = await rolesOf(folder);
  const history = await historyAnswersOf(folder, roles?.base, { fromFiles });
  const original = history.upstream || importUpstream;
  const where = history.upstream ? 'git remote upstream' : 'platform repository metadata';
  const fork = original ? [fact('landing', 'fork', where), fact('upstream', upstreamAddress(original), where)] : [];
  const commits = Number(history.commits);
  if (!commits || (commits === 1 && nearEmpty(folder))) return [fact('history', 'empty', GIT_LOG), ...fork];
  const { team, landing, usesAi, pullRequests } = teamLandingOf(history);
  // #723: one person merging their own branches, with no pull request seen, lands changes directly
  const direct = landing.mode === 'local' || (team.count === 1 && !pullRequests);
  return [
    fact('history', 'yes', GIT_LOG),
    ...(team.count ? [{ ...fact('people', team.count > 1 ? 'many' : 'one', GIT_LOG), count: team.count }] : []),
    ...fork,
    ...(!fork.length && landing.mode ? [fact('landing', direct ? 'direct' : 'reviewed', GIT_LOG)] : []),
    ...(team.count > 1 && singleMerger(history.mergeCommitters) ? [fact('mergeHistory', 'maintainer', GIT_LOG)]
      // #772: a bot lands the merges: positive evidence that automation may merge
      : botMerger(history.mergers) ? [fact('mergeHistory', 'bot', GIT_LOG)] : []),
    ...(usesAi ? [fact('uses_ai', 'yes', GIT_LOG)] : []),
  ];
}

// branches: the work branch and the production branch by what each does (branch-roles.js), named; release/ branches
async function readBranches(/** @type {string} */ folder) {
  if (!isRepo(folder)) return [];
  const roles = (await rolesOf(folder)) || {};
  const releases = await releaseBranchesOf(folder);
  const testBranch = !!roles.base && !!roles.release && roles.base !== roles.release;
  return [
    fact('testBranch', testBranch ? 'yes' : 'no', GIT_BRANCH),
    ...(roles.base ? [fact('baseBranch', roles.base, GIT_BRANCH)] : []),
    ...(roles.release ? [fact('releaseBranch', roles.release, GIT_BRANCH)] : []),
    fact('releaseBranches', releases ? 'yes' : 'no', GIT_BRANCH),
  ];
}

// ci: what the CI checks (engine/ci-triggers.js), with the files it read; what reaches the clients and how versions
// are cut (release-analysis.js): a push to the production branch that publishes, a tag that builds, the versions'
// pace and the release candidates (-rc.N tags)
async function readCi(/** @type {string} */ folder, /** @type {ReadOptions} */ { deployments } = {}) {
  const files = ciFiles(folder);
  const where = files.map((f) => f.file).join(', ') || '.';
  const repo = isRepo(folder);
  const roles = repo ? await rolesOf(folder) : null;
  const base = roles?.base || null;
  // #865: a workflow that runs only on push runs after the merge, not on the pull requests
  const out = [fact('ci', files.length ? ciKindOf(folder, { base, onlyPrEvents: true }) : 'none', where)];
  const preview = files.find(({ file, text, runsOnPr, doc }) => runsOnPr(doc, '', base ? [base] : ['main', 'master'])
    && /preview|review[_ /-]app/i.test(`${file}\n${text}`));
  if (preview) out.push(fact('previews', 'yes', preview.file));
  if (!repo) return out;
  const branch = roles?.release || roles?.defaultBranch;
  const [release, releases, platform] = await Promise.all([
    once('release', folder, () => analyzeReleaseProcess(folder, { requireCandidatePractice: true })),
    releaseBranchesOf(folder),
    branch && deployments ? deployments(branch).catch(() => null) : null,
  ]);
  if (!release) return out;
  const published = publishingFacts({ release, platform, base, branch, where }).filter((f) => !(preview && f.key === 'previews'));
  return [...out, ...published, ...versionFacts(release, releases, where)];
}

/** @param {{ release: any, platform: any, base: string|null, branch: string, where: string }} opts */
function publishingFacts({ release, platform, base, branch, where }) {
  const published = release.publishes?.[0];
  const live = platform?.production > 0;
  const proof = platform?.source === 'checks' ? 'platform checks' : 'platform deployments';
  const previewProof = platform?.previewSource ? `platform ${platform.previewSource}` : proof;
  const deploysWork = live && (!base || base === branch);
  return [
    live ? { ...fact('mainPublishes', 'customers', proof), evidence: { ...platform, branch } }
      : fact('mainPublishes', published ? 'customers' : 'nothing', published ? `${published.file}${published.line ? `:${published.line}` : ''}` : where),
    ...(deploysWork ? [fact('platformPublishes', 'yes', proof)] : []),
    ...(deploysWork && platform.cadence === 'per-merge' ? [fact('platformCadence', 'per-merge', proof)] : []),
    ...(platform?.previews ? [fact('previews', 'yes', previewProof)] : []),
  ];
}

/** @param {any} release @param {boolean} releases @param {string} where */
function versionFacts(release, releases, where) {
  const versions = /** @type {Record<string, string>} */ (VERSIONS)[release.pieces?.versions] || 'none';
  return [
    fact('tagPublishes', release.pieces?.ciOnTag ? 'yes' : 'no', where),
    fact('versions', releases && versions === 'none' ? 'manual' : versions, versions === 'train' && release.pieces.schedule ? where : releases && versions === 'none' ? GIT_BRANCH : GIT_TAG),
    fact('rc', releases || release.pieces?.releaseCandidates ? 'yes' : 'no', releases ? GIT_BRANCH : GIT_TAG),
  ];
}

// tests: unit, unit+e2e or none (project-run-defaults.js testsKindOf); #607 online: no, for a package made to be
// published (package.json not private, with publishConfig): the import then asks how people receive a new version. Nothing
// else says it: a project that may be online gives no such fact
async function readTests(/** @type {string} */ folder) {
  const listed = isRepo(folder) ? await git(folder, ['ls-files', '-z']) : null;
  const paths = listed ? listed.split('\0').filter(Boolean) : folderFiles(folder);
  const { tests, testFile, passingWithoutTests } = testsKindOf(folder, paths);
  const pkg = await packageOf(folder);
  const { languages, framework, staticSite } = languageDetails(folder, paths);
  return [
    // where the tests were seen: package.json's real test script (#722: never npm init's placeholder), else the test file
    fact('tests', tests, npmTestCommand(pkg) && testFile ? 'package.json' : testFile || '.'),
    ...(passingWithoutTests.length ? [fact('tests_pass_empty', passingWithoutTests, 'package.json')] : []),
    ...(languages && languages !== 'other' ? [{ ...fact('languages', languages, '.'), framework, staticSite }] : []),
    ...(tests === 'none' && nearEmpty(folder, paths.filter((f) => !f.startsWith('.'))) ? [fact('near_empty', 'yes', '.')] : []),
    ...Object.entries(importCommandsOf(folder)).filter(([key, value]) => key !== 'test_command' && value).map(([key, value]) => fact(key, value, 'package.json')),
    ...(pkg?.publishConfig && pkg.private !== true ? [fact('online', false, 'package.json')] : []),
  ];
}

/** The project's package.json, or null. @returns {Promise<any>} */
async function packageOf(/** @type {string} */ folder) {
  try { return JSON.parse(await fs.promises.readFile(path.join(folder, 'package.json'), 'utf8')); } catch { return null; }
}

// docs: the README, the contributing guide and the AI tools' instructions, each with its first line (information only,
// never obeyed, #582)
const DOCS = [
  ['contributing', 'CONTRIBUTING.md'],
  ['aiInstructions', 'AGENTS.md'],
  ['aiInstructions', 'CLAUDE.md'],
  ['aiInstructions', 'GEMINI.md'],
  ['aiInstructions', '.cursorrules'],
  ['aiInstructions', '.windsurfrules'],
  ['aiInstructions', '.github/copilot-instructions.md'],
  ['aiInstructions', '.cursor/rules'],
];
const FIRST_LINE = 120;
// a list of the docs reading saved on the project's record: its first ones (the rest counted, never all of a big file)
const MAX_LIST = 20;

// the first non-empty line of a file, from its first HEAD_BYTES only
async function firstLineOf(/** @type {string} */ file) {
  const got = await head(file, HEAD_BYTES);
  return got?.text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
}

// #582: what the files say against the docs, told: a contradiction keeps the files' answer (`kept`), a suggestion
// (the files do not show it) is to be asked; `about` the fact's key (test_command, install_command, needs…)
function checkFacts(/** @type {any[]} */ checks) {
  const told = checks.filter((c) => c.status !== 'confirmed').slice(0, MAX_LIST);
  return told.map((c) => (c.status === 'contradiction'
    ? { ...fact('contradiction', `${c.said} → ${c.kept ?? '?'}`, at(c)), about: c.key, said: c.said, kept: c.kept }
    : { ...fact('suggestion', c.said, at(c)), about: c.key }));
}

// #582: which files were read (README, CONTRIBUTING, the AI instructions, the useful Markdown) and which Markdown were
// not, recorded on the reading
function readFacts(/** @type {any} */ says) {
  const notRead = says.markdown.filter((/** @type {any} */ m) => !m.read).map((/** @type {any} */ m) => m.file);
  return [
    { ...fact('docs_read', says.read.map((/** @type {any} */ r) => r.file), '.'), limit: says.limit.bytes, truncated: says.read.filter((/** @type {any} */ r) => r.truncated).map((/** @type {any} */ r) => r.file) },
    { ...fact('docs_not_read', notRead.slice(0, MAX_LIST), '.'), count: notRead.length },
  ];
}

// #582: what the project says about itself (what-the-project-says.js), read once for the readings of one import (the
// docs and the tests read it)
const saysOf = (/** @type {string} */ folder) => once('says', folder, () => whatTheProjectSays.read(folder));
const at = (/** @type {{ file: string, line?: number | null }} */ x) => (x.line ? `${x.file}:${x.line}` : x.file);

// #775: each problem of the repository's manifest (.craftorio/project.yaml) told in the reading, never later: the
// import names it in the person's language from its field, the value given and what Craftorio takes there
function manifestFacts(/** @type {string} */ folder) {
  let manifest;
  try { manifest = readManifest(folder); } catch { return []; }
  return (manifest.problems || []).slice(0, MAX_LIST).map((/** @type {any} */ p) => ({
    ...fact('manifest_problem', p.text, /^([^:]+):/.exec(p.text)?.[1] || '.craftorio/project.yaml'),
    ...(p.field ? { field: p.field, given: p.value ?? null, allowed: p.allowed || [] } : {}),
  }));
}

async function readDocs(/** @type {string} */ folder, /** @type {ReadOptions} */ { ask } = {}) {
  const out = [];
  const readmes = (await fs.promises.readdir(folder, { withFileTypes: true })).filter((e) => e.isFile() && isReadme(e.name)).sort((a, b) => a.name.localeCompare(b.name));
  for (const [key, rel] of [...readmes.map((e) => ['readme', e.name]), ...DOCS]) {
    const file = path.join(folder, ...rel.split('/'));
    let stat;
    try { stat = await fs.promises.stat(file); } catch { continue; }
    if (stat.isDirectory()) { out.push(fact(key, 'found', rel)); continue; }
    const first = await firstLineOf(file).catch(() => ''); // unreadable
    out.push(fact(key, first.slice(0, FIRST_LINE) || 'found', rel));
  }
  out.push(...manifestFacts(folder));
  // #582: the test command and what not to touch for the questions, the rules against a choice, the orders found
  const says = await saysOf(folder);
  if (!says) return out;
  const { feeds, orders, rules } = says;
  const lint = says.facts.find((/** @type {any} */ f) => f.key === 'check_command' && /^(?:AGENTS|CLAUDE)\.md$/i.test(f.file));
  const check = lint && lint.value.replace(/^(npm|pnpm|yarn|bun)(?: run)? /, (/** @type {string} */ prefix) => {
    const manager = packageManagerOf(folder);
    return manager ? `${manager} run ` : prefix;
  });
  const mergePolicy = says.facts.find((/** @type {any} */ f) => f.key === 'merge_policy');
  // what the project is for: the AI turn's sentence when it gave one (project-says-turn.js), else the code's
  let asked = null;
  try { asked = ask ? await ask({ folder, says }) : null; } catch { /* a broken turn leaves the code's facts */ }
  const byCode = says.facts.find((/** @type {any} */ f) => f.key === 'purpose');
  const purpose = asked?.facts?.find((/** @type {any} */ f) => f.key === 'purpose') || (byCode ? fact('purpose', byCode.value, at(byCode)) : null);
  // what the docs say of how the project works, with the AI already here and its rules (each list cut at MAX_LIST)
  const said = ['ai_tool', 'ai_must', 'ai_must_not', 'needs', 'change_process', 'base_branch'].flatMap((key) => says.facts
    .filter((/** @type {any} */ f) => f.key === key).slice(0, MAX_LIST).map((/** @type {any} */ f) => fact(key, f.value, at(f))));
  const facts = [
    ...out,
    ...(purpose ? [purpose] : []),
    ...(feeds.test_command ? [fact('test_command', feeds.test_command.value, at(feeds.test_command))] : []),
    ...(check ? [fact('check_command', check, at(lint))] : []),
    ...feeds.ask_first.map((/** @type {any} */ f) => fact('ask_first', f.value, at(f))),
    ...said,
    ...(mergePolicy ? [{ ...fact('mergePolicy', 'maintainer', at(mergePolicy)), excerpt: mergePolicy.value }] : []),
    ...checkFacts(says.checks),
    ...rules.map((/** @type {any} */ r) => ({ ...fact('ai_rule', r.rule, at(r)), against: r.against })),
    ...orders.map((/** @type {any} */ o) => fact('order_found', o.text, at(o))),
    ...(says.ordersLeftOut ? [fact('orders_left_out', says.ordersLeftOut, '.')] : []),
    ...readFacts(says),
  ];
  return asked?.turn ? { facts, turn: asked.turn } : facts;
}

/** @typedef {{ fromFiles?: boolean, ask?: (input: { folder: string, says: any }) => Promise<{ facts: any[], turn: any }>, deployments?: (branch: string) => Promise<any>, importUpstream?: string }} ReadOptions */

// sensitive: the folders whose names say payments, login, migrations or infrastructure; a .env file is only seen
// (#582: and each place the README or the AI instructions say not to touch, with its file:line, feeds the question
// about where the AI asks first as a sensitive place found)
const SENSITIVE = /^(auth|authentication|autentica[cç][aã]o|billing|cobran[cç]as?|config|infra|infrastructure|infraestrutura|login|migra[cç][aã]o|migra[cç][oõ]es|migrations?|pagamentos?|payments?|terraform)$/i;
const SENSITIVE_FILE = /(?:^config(?:\.[\w-]+)*\.(?:php|[cm]?[jt]s|json|toml|ya?ml|ini)$|\.sql$)/i;
async function readSensitive(/** @type {string} */ folder) {
  const out = [];
  const queue = [{ rel: '', depth: 0 }];
  let seen = 0;
  while (queue.length && seen < MAX_FOLDERS) {
    const { rel, depth } = /** @type {{ rel: string, depth: number }} */ (queue.shift());
    seen += 1;
    let entries;
    try { entries = await fs.promises.readdir(path.join(folder, ...rel.split('/').filter(Boolean)), { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isFile() && SECRETS_FILE.test(e.name)) out.push(fact('secretsFile', 'found', child));
      if (e.isFile() && SENSITIVE_FILE.test(e.name)) out.push(fact('sensitive', 'found', child));
      if (!e.isDirectory() || e.name.startsWith('.') || SKIP.has(e.name)) continue;
      if (SENSITIVE.test(e.name)) out.push(fact('sensitive', 'found', child));
      if (depth + 1 < MAX_DEPTH) queue.push({ rel: child, depth: depth + 1 });
    }
  }
  const notToTouch = (await saysOf(folder))?.feeds?.ask_first || [];
  for (const f of notToTouch) out.push({ ...fact('sensitive', 'found', at(f)), path: f.value });
  if (!out.some((f) => f.key === 'sensitive')) out.push(fact('sensitive', 'none', '.'));
  return out;
}

const READERS = {
  branches: readBranches,
  ci: readCi,
  docs: readDocs,
  history: readHistory,
  sensitive: readSensitive,
  tests: readTests,
};

/**
 * The reading `id` of the project's folder → { facts: [{ key, value, where }] }; never rejects (a reading that cannot
 * read answers no fact). #582 `ask`: the docs reading's AI turn (project-says-turn.js askPurpose bound to the
 * service's Oracle): its `turn` ({ status, costUsd, … }) comes back beside the facts.
 * @param {string} id
 * @param {{ folder: string } & ReadOptions} opts
 * @returns {Promise<{ facts: { key: string, value: any, where: string }[], turn?: any }>}
 */
async function read(id, { folder, ...options }) {
  const reader = /** @type {Record<string, (folder: string, opts: ReadOptions) => Promise<any>>} */ (READERS)[id];
  if (!reader) throw new Error(`No reading named ${id}: one of ${READINGS.join(', ')}.`);
  if (!folder || !fs.existsSync(folder)) return { facts: [] };
  try {
    const got = await reader(folder, options);
    return Array.isArray(got) ? { facts: got } : got;
  } catch { return { facts: [] }; }
}

/**
 * What the question `questionId` still waits for → { ready, readings } (the readings in READINGS' order).
 * @param {string} questionId
 * @param {Record<string, { status?: string } | undefined>} readings
 */
function waitsFor(questionId, readings) {
  const needed = new Set();
  const visited = new Set();
  const visit = (/** @type {string} */ id) => {
    if (visited.has(id)) return;
    visited.add(id);
    const q = QUESTIONS.find((/** @type {any} */ x) => x.id === id);
    if (!q) return;
    const { facts, answers } = readsOf(q, { texts: true });
    for (const f of facts) { const r = /** @type {Record<string, string>} */ (FACT_READING)[f]; if (r) needed.add(r); }
    for (const a of answers) visit(a);
  };
  visit(questionId);
  const pending = READINGS.filter((r) => needed.has(r) && ['waiting', 'running'].includes(String(readings?.[r]?.status)));
  return { ready: pending.length === 0, readings: pending };
}

module.exports = {
  branchRolesOf,
  missingTools,
  nearEmpty,
  read,
  READINGS,
  waitsFor,
};
