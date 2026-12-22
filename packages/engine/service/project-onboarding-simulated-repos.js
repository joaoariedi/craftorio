// @ts-check
// The repositories of a simulated import (split out of service/areas/project-onboarding.js, its size cap), all null or
// false outside CRAFTORIO_SIMULATION_ONLY=1:
// - #107 e2eAccessGit(repo): git's simulated answer to the access check (CRAFTORIO_E2E_REPO_ACCESS);
// - #848 e2eGithubRepos(): the simulated GitHub account's repositories (CRAFTORIO_E2E_GITHUB_REPOS);
// - #606 e2eCloneGit(repo, git): `git`, never cloning one of them; e2eNoPush(): CRAFTORIO_E2E_REPO_PUSH=0.

const Platforms = require('@craftorio/shared/platforms');
const simulation = require('../engine/simulation');

// #738 #606: a simulated run where the owner cannot push to any imported repository, a local file:// one included
const e2eNoPush = () => simulation.simulationOnly() && process.env.CRAFTORIO_E2E_REPO_PUSH === '0';

// #848: the E2E hook of a simulated run (features/steps/onboarding.steps.js): CRAFTORIO_E2E_GITHUB_REPOS=<JSON
// array of { name, private, updatedAt }, newest first> stands for gh on the repository step: GitHub signed in as
// e2e-owner and that list, without calling gh. null without the hook (or with no JSON array)
function e2eGithubRepos() {
  if (!simulation.simulationOnly() || !process.env.CRAFTORIO_E2E_GITHUB_REPOS) return null;
  try {
    const repos = JSON.parse(process.env.CRAFTORIO_E2E_GITHUB_REPOS);
    return Array.isArray(repos) ? repos : null;
  } catch { return null; }
}

// #606: whether `repo` is one of those simulated repositories: it exists on no server
function e2eListed(repo) {
  const path = /^https?:\/\//i.test(String(repo)) ? Platforms.parseRepoUrl(repo)?.path?.toLowerCase() : null;
  return !!path && (e2eGithubRepos() || []).some((r) => String(r?.name || '').toLowerCase() === path);
}

// #107: the E2E hook of a simulated run (features/steps/onboarding.steps.js): CRAFTORIO_E2E_REPO_ACCESS=not-found |
// no-access stands for git ls-remote on an http(s) URL, in git's own words (checkAccess names the cause from them);
// #606: one of the simulated account's repositories is reachable
const E2E_ACCESS = {
  'no-access': "remote: Invalid username or password.\nfatal: Authentication failed (The requested URL returned error: 403)",
  'not-found': 'remote: Repository not found.\nfatal: repository not found',
};
function e2eAccessGit(repo) {
  const answer = simulation.simulationOnly() && /^https?:\/\//i.test(repo) ? E2E_ACCESS[process.env.CRAFTORIO_E2E_REPO_ACCESS || ''] : null;
  if (answer) return async () => { throw new Error(`git ls-remote failed: ${answer}`); };
  return e2eListed(repo) ? async () => '' : null;
}

// #606: the git that imports a simulated account's repository: its clone (and the SSH probe before it) fails at once,
// without the network; every other command is `git`'s, as it is for any other repository
function e2eCloneGit(repo, git) {
  if (!e2eListed(repo)) return git;
  return (args, ...rest) => (args.includes('clone') || args.includes('ls-remote')
    ? Promise.reject(new Error(`Simulation only: ${repo} is not cloned.`))
    : git(args, ...rest));
}

module.exports = {
  e2eAccessGit,
  e2eCloneGit,
  e2eGithubRepos,
  e2eNoPush,
};
