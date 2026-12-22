// What the app knows about a project for a workflow's inputs (#116), so the input forms (the
// renderer's workflow-inputs.js) can prefill them: the languages, detected from the project's
// files (go.mod → go, pom.xml / build.gradle → java, *.csproj / *.sln → csharp, Cargo.toml → rust,
// pyproject.toml / requirements.txt / setup.py → python, composer.json → php, Gemfile → ruby, package.json → js;
// #577 files none of them names → other). Every language found,
// main one first, in that order (so a tooling package.json does not hide the real language), as
// one comma-separated value ("rust,js", #340: the `language` input takes several; #575: with none at the root,
// the subfolders' one level down, as the test commands are found); and its local
// branches with the default one (origin's HEAD, else main / master, else the checked-out branch)
// for `base_branch`. Values are the workflows' enum values (`language: [js, python, go, java, csharp, rust, php, ruby, other]`).
// #579 the one answer to "which branch does this project work on" and "which platform is it on":
// - projectBaseBranch(project) / projectBaseBranchNow(project, git) (synchronous, with a sync git runner): the
//   saved setting (`project.runDefaults.base_branch`, the project page's Base branch), else the repository's
//   default branch (listBranches' rule); null when neither: the caller tells the person (noBaseBranch), never `main`.
// - #607 inputHints' branchList: [{ name, lastCommitAt }], the clone's branches and origin's, each once, the one with the
//   latest commit first (the project import's branch picker, which warns about an idle one); `branches` stays the local ones.
// - projectPlatformOf(project): the platform of the linked repository (shared/platforms projectPlatform), else the
//   one of the folder's `origin` host; null when neither names one.

const fs = require('fs');
const path = require('path');
const { execGit } = require('../workspace/workspace');
const { platformOfRepoUrl, projectPlatform } = require('@craftorio/shared/platforms');
const { projectSubfolders } = require('./npm-workspaces');
const { isDocFile } = require('../../engine/e2e-wide');

const LANGUAGES = [
  ['go', (names) => names.includes('go.mod')],
  ['java', (names) => names.some((n) => ['pom.xml', 'build.gradle', 'build.gradle.kts'].includes(n))],
  ['csharp', (names) => names.some((n) => /\.(csproj|sln)$/i.test(n))],
  ['rust', (names) => names.includes('Cargo.toml')],
  ['python', (names) => names.some((n) => ['pyproject.toml', 'requirements.txt', 'setup.py', 'Pipfile'].includes(n))],
  // #577 before js: a PHP or Ruby project's package.json only builds its front assets ("php,js")
  ['php', (names) => names.includes('composer.json')],
  ['ruby', (names) => names.includes('Gemfile')],
  ['js', (names) => names.some((n) => n === 'package.json' || /\.(?:[cm]?[jt]sx?|vue|svelte)$/i.test(n))],
];

/**
 * The project's languages from the files at its root, main one first ("go,js"). #577 a folder with files
 * no marker or source names is `other`, the general skills; null for a folder with only documents/dotfiles.
 * @param {string} folder
 * @returns {string | null}
 */
function detectLanguage(folder) {
  let names;
  try { names = fs.readdirSync(folder); } catch { return null; }
  const found = LANGUAGES.filter(([, has]) => has(names));
  // #575: nothing at the root: the subfolders one level down (Go in backend/, React in web/ → "go,js")
  const below = found.length ? [] : projectSubfolders(folder).flatMap((sub) => { try { return fs.readdirSync(path.join(folder, sub)); } catch { return []; } });
  const langs = (found.length ? found : LANGUAGES.filter(([, has]) => has(below))).map(([lang]) => lang).join(',');
  return langs || (names.some((n) => !n.startsWith('.') && !isDocFile(n)) ? 'other' : null);
}

/** The import's display facts, beside the workflow's language IDs (TypeScript uses the JS skills). */
function languageDetails(folder, files) {
  const paths = [files].flat().filter(Boolean).flatMap((line) => line.split(/\r?\n/));
  const packages = ['.', ...projectSubfolders(folder)].map((dir) => {
    try { return JSON.parse(fs.readFileSync(path.join(folder, dir, 'package.json'), 'utf8')); } catch { return null; }
  });
  const deps = new Set(packages.flatMap((pkg) => Object.keys({ ...pkg?.dependencies, ...pkg?.devDependencies, ...pkg?.peerDependencies })));
  const typeScript = deps.has('typescript') || paths.some((file) => /(?:^|\/)tsconfig(?:\.[^/]+)?\.json$|\.[cm]?tsx?$/i.test(file));
  const staticSite = paths.some((file) => /\.html?$/i.test(file)) && !packages.some(Boolean);
  const detected = detectLanguage(folder);
  const languages = (detected === 'other' && (typeScript || staticSite) ? '' : detected || '').split(',').filter(Boolean);
  if ((typeScript || staticSite) && !languages.includes('js')) languages.push('js');
  if (typeScript) languages.splice(languages.indexOf('js') + 1, 0, 'ts');
  const framework = deps.has('next') ? 'Next.js (React)' : deps.has('react') ? 'React' : null;
  return { languages: languages.join(','), framework, staticSite };
}

const BRANCHES_ARGS = ['for-each-ref', '--format=%(refname:short)', 'refs/heads'];
const ORIGIN_HEAD_ARGS = ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'];
const CURRENT_ARGS = ['branch', '--show-current'];

// git's answers (null: the command failed) → { branches, defaultBranch }: origin's HEAD, else main / master, else
// the checked-out branch, each only when it is a local branch
function branchesFrom(list, originHead, current) {
  if (list == null) return { branches: [], defaultBranch: null };
  const branches = String(list).split(/\r?\n/).map((b) => b.trim()).filter(Boolean);
  const origin = String(originHead || '').trim().replace(/^origin\//, '');
  const defaultBranch = [origin, 'main', 'master', String(current || '').trim()].find((b) => b && branches.includes(b)) || null;
  return { branches, defaultBranch };
}

/**
 * The local branches of `folder` and its default branch; empty when it is not a git repository. #581 `checkout:
 * false`: the checked-out branch is never the default one (a topic in checkout tells nothing about the branches' roles).
 */
async function listBranches(folder, { checkout = true } = {}) {
  const run = (args) => execGit(args, folder).then((s) => s, () => null);
  const list = await run(BRANCHES_ARGS);
  if (list == null) return branchesFrom(null);
  return branchesFrom(list, await run(ORIGIN_HEAD_ARGS), checkout ? await run(CURRENT_ARGS) : null);
}

const savedBase = (project) => String(project?.runDefaults?.base_branch ?? '').trim() || null;

// #588: the work branch the repository's manifest declares (`branches: { work }`), null: none (lazy: the manifest
// module loads after this one)
const manifestWork = (folder) => {
  if (!folder) return null;
  try { return require('./project-manifest').readManifest(folder).branches?.work || null; } catch { return null; }
};

/** #579 The branch the project works on: its saved Base branch, else the manifest's work branch (#588), else its
 * repository's default branch; null: none. */
async function projectBaseBranch(project) {
  const saved = savedBase(project) || manifestWork(project?.folder);
  if (saved || !project?.folder) return saved;
  return (await listBranches(project.folder)).defaultBranch;
}

/**
 * #579 projectBaseBranch for a synchronous caller: `git(cwd, args)` runs git and returns its output, null when it
 * fails (service/common.js gitOut). `folder` (optional): the repository to read when it is not the project's folder.
 */
function projectBaseBranchNow(project, git, folder = project?.folder) {
  const saved = savedBase(project) || manifestWork(folder);
  if (saved || !folder) return saved;
  const list = git(folder, BRANCHES_ARGS);
  return list == null ? null : branchesFrom(list, git(folder, ORIGIN_HEAD_ARGS), git(folder, CURRENT_ARGS)).defaultBranch;
}

/** #579 What the person reads when no branch is known for the project. */
function noBaseBranch(project) {
  return `Craftorio cannot tell which branch ${project?.name || 'the project'} works on: set its Base branch in the project's Settings (Run defaults).`;
}

/** #579 The project's platform (`{ id, short, ... }`): its linked repository's, else its folder's `origin` host's; null: neither. */
async function projectPlatformOf(project) {
  const linked = projectPlatform(project);
  if (linked || !project?.folder) return linked;
  const origin = await execGit(['remote', 'get-url', 'origin'], project.folder).then((s) => s.trim(), () => '');
  return origin ? platformOfRepoUrl(origin) || projectPlatform({ repo: origin }) : null;
}

const BRANCH_DATES_ARGS = ['for-each-ref', '--format=%(refname)%09%(committerdate:iso-strict)', 'refs/heads', 'refs/remotes/origin'];
/** #607: every branch of the clone, its own and origin's, with the date of its last commit (the header). */
async function branchDates(folder) {
  const list = await execGit(BRANCH_DATES_ARGS, folder).then((s) => s, () => '');
  /** @type {Map<string, string>} */
  const found = new Map();
  for (const line of String(list).split(/\r?\n/)) {
    const [ref, lastCommitAt] = line.split('\t');
    const name = String(ref || '').trim().replace(/^refs\/(heads|remotes\/origin)\//, '');
    if (!name || name === 'HEAD' || !lastCommitAt) continue;
    const at = found.get(name);
    if (!at || Date.parse(lastCommitAt) > Date.parse(at)) found.set(name, lastCommitAt);
  }
  return [...found].map(([name, lastCommitAt]) => ({ name, lastCommitAt }))
    .sort((a, b) => Date.parse(b.lastCommitAt) - Date.parse(a.lastCommitAt));
}

/** { language, branches, defaultBranch, branchList } of a project folder (nulls and [] when unknown, no branchList for a missing folder). */
async function inputHints(folder) {
  if (!folder || !fs.existsSync(path.resolve(folder))) return { language: null, branches: [], defaultBranch: null };
  return { language: detectLanguage(folder), ...(await listBranches(folder)), branchList: await branchDates(folder) };
}

module.exports = {
  detectLanguage,
  inputHints,
  languageDetails,
  listBranches,
  noBaseBranch,
  projectBaseBranch,
  projectBaseBranchNow,
  projectPlatformOf,
  savedBase,
};
