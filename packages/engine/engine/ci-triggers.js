// @ts-check
// #184: what a repository's CI runs on, read from its triggers, never from words in its files (a comment or a
// `${{ github.event.pull_request… }}` expression names pull requests without running on them).
// - runsOnPullRequests(folder, { branch }): whether a pull/merge request of the run's branch gets a check:
//   a GitHub workflow (.github/workflows/*.yml|yaml) whose `on:` has pull_request, pull_request_target, or a push
//   whose branch filter matches the branch (no filter: every branch; `!` patterns and branches-ignore exclude;
//   tags only: no branch); a .gitlab-ci.yml whose workflow or job rules test merge_request_event, a job
//   whose `only:` lists merge_requests, or a job the branch's push pipeline runs (the MR's head pipeline: no
//   rules / only, `only: branches`, a rule or ref naming the branch, an `if:` it cannot read; `include:` counts).
//   Without a branch (the Ways of working profile), a push counts when its filter names a branch other than
//   the base (`base`: the branch the project works on, #579: its callers pass project-inputs.js projectBaseBranch,
//   whatever its name; unknown: main / master). A CI file that is not valid YAML
//   counts as running on pull requests (the engine keeps waiting for checks rather than skip one).
// - ciKindOf(folder, { branch, base, onlyPrEvents }): none (no CI file), release (CI files, none on pull/merge
//   requests) or pr+release; the profile's `ci` (service/areas/workflow-interview.js ciOf) and a project's run default
//   (domains/project/project-run-defaults.js). #865: onlyPrEvents (the import's reading, domains/project/
//   import-readings.js) counts a GitHub workflow only with a pull_request / pull_request_target event: one that runs
//   only on push runs after the merge, never said to check each pull request.
// - ciFiles(folder) / githubEvents(doc) / BASE_BRANCHES: the CI files read once with their text, a GitHub workflow's
//   `on:` normalised, main / master; shared with the release analysis (domains/releases/release-analysis.js, #286).
//   WORK_BRANCHES (#581): develop, staging and the other names a work or test branch is known by.
// - ciTriggerMethods.ciRunsOnPrs / noCheckYet: the engine's `ci` step asks them before its grace (run/transitions.js pollStep).

'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { globMatcher } = require('@craftorio/shared/globs');
const { parseDuration } = require('./run/load');

const PR_EVENTS = ['pull_request', 'pull_request_target'];
// a push filter naming only these runs on the base, not on a run's branch (no branch given)
const BASE_BRANCHES = ['main', 'master'];
// #581: the names a work or test branch is known by beside the production one (domains/releases/branch-roles.js
// asks with a short history; the Ways of working's base-branch question defaults to one)
const WORK_BRANCHES = [
  'dev',
  'develop',
  'development',
  'homolog',
  'homologacao',
  'integration',
  'preprod',
  'qa',
  'stage',
  'staging',
  'uat',
];
const INVALID = Symbol('invalid');

const readText = (/** @type {string} */ file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const list = (/** @type {any} */ v) => (v == null ? [] : Array.isArray(v) ? v : [v]).map(String);

/** @param {string} text @returns {any} the YAML document, null when empty, INVALID when unparseable */
function load(text) {
  try { return yaml.load(text) ?? null; } catch { return INVALID; }
}

// a GitHub branch filter pattern, anchored at the start (globMatcher matches a slash-less pattern at any depth)
const branchMatch = (/** @type {string} */ pattern, /** @type {string} */ branch) => globMatcher(`/${pattern}`).test(branch);

// GitHub's rule: the patterns in order, `!` excludes what the earlier ones included
function branchesInclude(/** @type {string[]} */ patterns, /** @type {string} */ branch) {
  let hit = false;
  for (const p of patterns) {
    if (p.startsWith('!')) { if (hit && branchMatch(p.slice(1), branch)) hit = false; } else if (!hit && branchMatch(p, branch)) hit = true;
  }
  return hit;
}

// whether a workflow's push trigger runs on the branch (no branch: on some branch other than the base)
function pushRuns(/** @type {any} */ push, /** @type {string} */ branch, /** @type {string[]} */ bases) {
  if (!push || typeof push !== 'object') return true; // `on: push` / `push:` with nothing: every branch
  const branches = list(push.branches);
  const ignore = list(push['branches-ignore']);
  if (!branches.length && !ignore.length) return !push.tags && !push['tags-ignore'];
  if (branch) return branches.length ? branchesInclude(branches, branch) : !ignore.some((p) => branchMatch(p, branch));
  return ignore.length > 0 || branches.some((p) => !p.startsWith('!') && !bases.includes(p));
}

/** A GitHub workflow document's `on:` as an object of events ({ push: {...}, schedule: [...] }); {} when none. */
function githubEvents(/** @type {any} */ doc) {
  if (!doc || typeof doc !== 'object') return {};
  // YAML 1.1 readers take `on` for true
  const on = doc.on ?? doc['true'];
  return typeof on === 'string' ? { [on]: null } : Array.isArray(on) ? Object.fromEntries(on.map((e) => [String(e), null])) : on && typeof on === 'object' ? on : {};
}

// a GitHub workflow document → whether it runs on the branch's pull request
function githubRunsOnPr(/** @type {any} */ doc, /** @type {string} */ branch, /** @type {string[]} */ bases) {
  if (!doc || typeof doc !== 'object') return false;
  const events = githubEvents(doc);
  if (PR_EVENTS.some((e) => e in events)) return true;
  return 'push' in events && pushRuns(events.push, branch, bases);
}

const mrRule = (/** @type {any} */ rules) => Array.isArray(rules) && rules.some((r) => /merge_request_event/.test(String(r?.if || '')));
const onlyRefs = (/** @type {any} */ only) => list(Array.isArray(only) || typeof only === 'string' ? only : only?.refs);
const mrOnly = (/** @type {any} */ only) => onlyRefs(only).includes('merge_requests');

const disabled = (/** @type {any} */ job) => /^\s*(?:\$\{\{\s*)?false(?:\s*\}\})?\s*$/i.test(String(job?.if ?? ''));
const gitlabDisabled = (/** @type {any} */ job) => disabled(job) || (Array.isArray(job?.rules) && job.rules.length > 0
  && job.rules.every((r) => disabled(r) || r?.when === 'never'));

// top-level keys of a .gitlab-ci.yml that are not jobs
const GITLAB_GLOBAL_KEYS = [
  'after_script',
  'before_script',
  'cache',
  'default',
  'image',
  'include',
  'services',
  'stages',
  'variables',
  'workflow',
];
// `only:` refs that never run a branch's push pipeline
const GITLAB_NON_BRANCH_REFS = [
  'api',
  'chat',
  'external',
  'merge_requests',
  'pipelines',
  'schedules',
  'tags',
  'triggers',
  'web',
];

// whether a branch name taken from a rule or an `only:` ref names the branch (no branch: a branch other than the base)
function gitlabRefNames(/** @type {string} */ ref, /** @type {string} */ branch, /** @type {string[]} */ bases) {
  const re = /^\/(.*)\/([a-z]*)$/.exec(ref);
  if (!branch) return re ? true : !bases.includes(ref);
  // GitLab's flags that change a match (i, m, s); the others do not apply to a single test
  if (re) { try { return new RegExp(re[1], re[2].replace(/[^ims]/g, '')).test(branch); } catch { return true; } }
  return ref === branch;
}

// a rule's `if:` → whether it may hold on a push pipeline of the branch (an expression it cannot read: yes)
function gitlabIfRuns(/** @type {string} */ cond, /** @type {string} */ branch, /** @type {string[]} */ bases) {
  const c = cond.trim();
  if (!c) return true;
  if (/merge_request_event/.test(c)) return false; // the MR pipeline, counted by mrRule
  if (/^\$CI_COMMIT_TAG$/.test(c)) return false;
  if (/\$CI_PIPELINE_SOURCE\s*==\s*["'](schedule|web|api|trigger|pipeline|chat|external_pull_request_event)["']/.test(c) && !/\|\||&&/.test(c)) return false;
  if (/\|\||&&/.test(c)) return true; // a compound condition it cannot read
  if (/^\$CI_COMMIT_(BRANCH|REF_NAME)\s*==\s*\$CI_DEFAULT_BRANCH$/.test(c)) return branch ? bases.includes(branch) : false;
  const eq = /^\$CI_COMMIT_(?:BRANCH|REF_NAME)\s*(==|=~)\s*(["'](.*)["']|\/.*\/[a-z]*)$/.exec(c);
  if (eq) return gitlabRefNames(eq[1] === '==' ? eq[3] : eq[2], branch, bases);
  return true;
}

// a job's (or workflow's) rules → whether one of them may run it on a push pipeline of the branch
function gitlabRulesRun(/** @type {any[]} */ rules, /** @type {string} */ branch, /** @type {string[]} */ bases) {
  return rules.some((r) => r && typeof r === 'object' && r.when !== 'never' && gitlabIfRuns(String(r.if || ''), branch, bases));
}

// a job → whether it runs on a push pipeline of the branch (GitLab's branch pipeline is the MR's head pipeline)
function gitlabJobRuns(/** @type {any} */ job, /** @type {string} */ branch, /** @type {string[]} */ bases) {
  if (Array.isArray(job.rules)) return gitlabRulesRun(job.rules, branch, bases);
  const except = onlyRefs(job.except);
  if (except.includes('branches') || (branch && except.some((r) => gitlabRefNames(r, branch, bases)))) return false;
  // no `only:`, or `only:` as a map with no refs (changes, variables): every branch
  if (job.only == null || (typeof job.only === 'object' && !Array.isArray(job.only) && job.only.refs == null)) return true;
  return onlyRefs(job.only).some((r) => r === 'branches' || (!GITLAB_NON_BRANCH_REFS.includes(r) && gitlabRefNames(r, branch, bases)));
}

// a .gitlab-ci.yml document → whether a merge request of the branch gets a pipeline: an MR rule, or a job its push
// pipeline runs (no rules / only: every branch); an `include:` it cannot read counts as running
function gitlabRunsOnMr(/** @type {any} */ doc, /** @type {string} */ branch = '', /** @type {string[]} */ bases = BASE_BRANCHES) {
  if (!doc || typeof doc !== 'object') return false;
  if (mrRule(doc.workflow?.rules)) return true;
  const jobs = Object.entries(doc).filter(([k, job]) => !GITLAB_GLOBAL_KEYS.includes(k) && !k.startsWith('.') && job && typeof job === 'object' && !Array.isArray(job)).map(([, job]) => job);
  if (jobs.some((job) => mrRule(job.rules) || mrOnly(job.only))) return true;
  if (doc.include) return true;
  if (Array.isArray(doc.workflow?.rules) && !gitlabRulesRun(doc.workflow.rules, branch, bases)) return false;
  return jobs.some((job) => gitlabJobRuns(job, branch, bases));
}

// the CI files of the folder: [{ runsOnPr, doc, text, file }], each with the reader of its own format (no platform
// literal, #351); `file` the path relative to the folder (also read by domains/releases/release-analysis.js, #286)
const GITLAB_CI_FILE = '.gitlab-ci.yml';

/** Blank disabled jobs in the YAML source so release evidence retains its original line numbers. */
function withoutJobs(/** @type {string} */ text, /** @type {Set<string>} */ names, /** @type {boolean} */ github) {
  let inJobs = !github;
  let jobIndent = github ? null : 0;
  let omit = false;
  return text.split(/\r?\n/).map((line) => {
    const key = /^( *)([\w.-]+|"[^"]+"|'[^']+')\s*:/.exec(line);
    if (!key) return omit ? '' : line;
    const indent = key[1].length;
    const name = key[2].replace(/^["']|["']$/g, '');
    if (github && indent === 0) { inJobs = name === 'jobs'; jobIndent = null; omit = false; return line; }
    if (!inJobs) return line;
    jobIndent ??= indent;
    if (indent === jobIndent) omit = names.has(name);
    return omit ? '' : line;
  }).join('\n');
}

/** The parsed configuration and source of the jobs that can run, or null for a disabled workflow. */
function activeCi(/** @type {any} */ doc, /** @type {string} */ text, /** @type {boolean} */ github) {
  if (!doc || doc === INVALID) return { doc, text };
  if (github ? disabled(doc) : gitlabDisabled(doc.workflow)) return null;
  const jobs = Object.entries(github ? doc.jobs || {} : doc).filter(([name, job]) => job && typeof job === 'object'
    && (github || (!name.startsWith('.') && !GITLAB_GLOBAL_KEYS.includes(name))));
  const off = new Set(jobs.filter(([, job]) => github ? disabled(job) : gitlabDisabled(job)).map(([name]) => name));
  if (!off.size) return { doc, text };
  if (off.size === jobs.length && (github || !doc.include)) return null;
  return { doc: github ? { ...doc, jobs: Object.fromEntries(jobs.filter(([name]) => !off.has(name))) }
    : Object.fromEntries(Object.entries(doc).filter(([name]) => !off.has(name))), text: withoutJobs(text, off, github) };
}

function ciFiles(/** @type {string} */ folder) {
  const out = [];
  const mrFile = readText(path.join(folder, GITLAB_CI_FILE));
  const mr = mrFile && activeCi(load(mrFile), mrFile, false);
  if (mr) out.push({ runsOnPr: gitlabRunsOnMr, ...mr, file: GITLAB_CI_FILE });
  const dir = path.join(folder, '.github', 'workflows');
  let names = [];
  try { names = fs.readdirSync(dir).filter((f) => /\.ya?ml$/i.test(f)).sort(); } catch { /* no GitHub workflows */ }
  for (const f of names) {
    const text = readText(path.join(dir, f));
    const active = activeCi(load(text), text, true);
    if (active) out.push({ runsOnPr: githubRunsOnPr, ...active, file: `.github/workflows/${f}` });
  }
  return out;
}

// the base branches: the repository's default branch when known, else main / master
const basesOf = (/** @type {string | null | undefined} */ base) => (base ? [base] : BASE_BRANCHES);

const onPr = (/** @type {{ runsOnPr: (doc: any, branch: string, bases: string[]) => boolean, doc: any }[]} */ files, /** @type {string} */ branch, /** @type {string[]} */ bases) =>
  files.some(({ runsOnPr, doc }) => doc === INVALID || runsOnPr(doc, branch, bases));

/** @param {string} folder @param {{ branch?: string, base?: string | null }} [opts] */
function runsOnPullRequests(folder, { branch = '', base = null } = {}) {
  return onPr(ciFiles(folder), branch, basesOf(base));
}

// #865: a GitHub workflow with a pull request event (its push trigger left out)
const githubPrEvent = (/** @type {any} */ doc) => !!doc && typeof doc === 'object' && PR_EVENTS.some((e) => e in githubEvents(doc));

/** @param {string} folder @param {{ branch?: string, base?: string | null, onlyPrEvents?: boolean }} [opts] @returns {'none' | 'release' | 'pr+release'} */
function ciKindOf(folder, { branch = '', base = null, onlyPrEvents = false } = {}) {
  const files = folder ? ciFiles(folder) : [];
  if (!files.length) return 'none';
  const read = onlyPrEvents ? files.map((f) => (f.runsOnPr === githubRunsOnPr ? { ...f, runsOnPr: githubPrEvent } : f)) : files;
  return onPr(read, branch, basesOf(base)) ? 'pr+release' : 'release';
}

// The run's method (mixed into run/transitions.js methods, `this` the run): whether its worktree has a CI trigger
// for its PR/MR on its branch, read once per visit (st.ciOnPrs) through the machine adapter (a simulated run: yes,
// its probes are scripted); no worktree or a read that fails: yes (the grace stays).
const ciTriggerMethods = {
  /** @this {any} @param {any} st @returns {boolean} */
  ciRunsOnPrs(st) {
    if (st.ciOnPrs === undefined) st.ciOnPrs = this.ciRunsOnBranchPr(this.ctx?.run_branch || this.worktree?.branch || '');
    return st.ciOnPrs;
  },
  // the same for a PR/MR of any branch (#621: the version's, from the work branch)
  /** @this {any} @param {string} branch @returns {boolean} */
  ciRunsOnBranchPr(branch) {
    const dir = this.ctx?.worktree_dir || this.worktree?.workDir;
    const read = this.machine?.ciRunsOnPrs || runsOnPullRequests;
    try { return dir ? read(dir, { branch: branch || '' }) !== false : true; } catch { return true; }
  },
  // pollStep's `none` state (no check on the head commit yet): with no PR trigger, wait.no_trigger_output at once
  // (no check can come); else polled until `grace` has passed since the agent's last turn (#447: or the end of a
  // delegation, the developer's push: transitions.js finishStep), then the agent. #621: a run recovered in this wait
  // does not know its last turn's time: the grace starts at its first read without a check.
  /** @this {any} @param {any} w @param {any} st @param {string} grace @param {(key: string) => any} finishWith */
  noCheckYet(w, st, grace, finishWith) {
    if (w.no_trigger_output && !this.ciRunsOnPrs(st)) return { action: 'agent', output: finishWith('no_trigger_output') };
    st.lastAgentAt ??= Date.now();
    return { action: Date.now() - st.lastAgentAt < parseDuration(grace, 600000) ? 'poll' : 'agent', output: null };
  },
};

module.exports = {
  activeCi,
  BASE_BRANCHES,
  ciFiles,
  ciKindOf,
  ciTriggerMethods,
  githubEvents,
  GITLAB_CI_FILE,
  INVALID,
  runsOnPullRequests,
  WORK_BRANCHES,
};
