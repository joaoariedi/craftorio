// @ts-check
// #286: a project's release process, read from its files at import and on demand (the Releases screen's "Release
// process" card, the project wizard's analysis step): its tags (#274 readTags), .github/workflows, .gitlab-ci.yml,
// .changeset, package.json (version, a semantic-release `release` key), semantic-release / release-please configs and
// its CHANGELOG. Read-only and offline: only the files and the local git tags are read, never the platform, and
// nothing in the folder is written. Each finding carries a suggested change the owner may Apply, which files an issue
// of type ci (packages/engine/service/areas/releases.js applyReleaseSuggestion); nothing is applied here.
//   analyzeReleaseProcess(folder, { tags, requireCandidatePractice }) → { flow, pieces, findings }; `tags` the tag names
//                                       (read from the folder when omitted, [] outside git). An explicit release schedule
//                                       takes priority, then candidates, per-merge releases, tags on a
//                                       schedule, tag-triggered CI and manual releases.
//                                       pieces: { ci: github|gitlab|null, ciOnTag, versioning, changelog, signing,
//                                       tagger: tool (semantic-release, release-please) | ci (a job publishing on push
//                                       to main or on a schedule) | person }.
//                                       findings: [{ id, title, suggestion: { title, body } }], ids the FINDINGS keys:
//                                       no-changelog | no-tag-build (no tag job, no CI publish, no release tool) |
//                                       prerelease-latest | versions-out-of-sync.
//                                       #581 pieces.schedule (a release job on a schedule) and pieces.releaseCandidates
//                                       (-rc.N tags), both true for a train with candidates. The import questions set
//                                       requireCandidatePractice to look for repeated candidates and a final release.
//                                       publishes: [{ file, line,
//                                       text, branch }] each CI line that goes to the clients on push to the production
//                                       branch (publishing a package or a release, docker push, rsync / scp, a deploy
//                                       command or step, a production environment; a docker build alone is not), the
//                                       file relative with '/', the line 1-based. The production branch: main / master,
//                                       or the one only receiving merges in the history (branch-roles.js),
//                                       read only when a CI file publishes on push to another branch.
//                                       #605 pieces.versions, how versions are cut, apart from what reaches the
//                                       clients (publishes): candidates (-rc.N tags) | each-change (a release tool, a
//                                       CI line cutting a version on push to production: a package or a release
//                                       published, a tag) | schedule (a scheduled release job, or stable tags on one
//                                       weekday a week or two apart) | milestone (CI on tag pushes) | now-and-then
//                                       (stable tags) | none. The flow follows it (rc-stable, per-merge, train,
//                                       milestone, manual); with no version, a production branch that deploys is
//                                       per-merge, unless work enters another branch first and goes up to it
//                                       (develop → main: manual, somebody decides when). `tags` may also be
//                                       [{ tag, date }] (dates read the schedule).
//   The CI files are read by engine/ci-triggers.js (ciFiles, githubEvents, BASE_BRANCHES).
//   flowSuggestion(flow)               → { title, body } of the "change flow" issue (a RELEASE_FLOWS flow)

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const github = require('@craftorio/shared/platforms/github');
const gitlab = require('@craftorio/shared/platforms/gitlab');
const {
  activeCi,
  BASE_BRANCHES,
  ciFiles,
  githubEvents,
  GITLAB_CI_FILE,
  INVALID,
} = require('../../engine/ci-triggers');
const { escapeRegExp } = require('../../engine/source-text');
const {
  defaultBase,
  git,
} = require('../../engine/worktree');
const { branchRoles } = require('./branch-roles');
const { readTags } = require('./release-import');
const {
  newestStableSemver,
  releaseSemver,
} = require('./semver');

const RC_TAG = /-rc(?:[.-]?\d+)?$/i;
// #605: a stable version's tag (v1.2.0, 1.2.0, pkg@1.2.0): a name ending in a version with no prerelease
const STABLE_TAG = /^(?:v?\d+(?:\.\d+)?)$|(^|[^\w.])v?\d+\.\d+\.\d+$/;
// #605: the lines that cut a version (publishing a package or a release, a tag), the first of PUBLISH_LINES
const VERSION_LINE = /\b(npm|pnpm|yarn)\s+(publish|version)\b|\bgh\s+release\s+create\b|\bgit\s+tag\b|changesets\/action|\b(semantic-release|action-gh-release|release-please-action)\b|\bchangeset\s+version\b/;
// #605: tags on a schedule: at least this many stable tags, all on one weekday, each a week or two after the last
const PACED_TAGS = 3;
const DAY = 24 * 3600 * 1000;
// #581: what "goes to the clients", one line each: publishing a package or a release, pushing an image, copying to a
// server, a deploy command or step, a production environment (building an image alone is not)
const PUBLISH_LINES = [
  VERSION_LINE,
  /\b(docker|podman|buildah)\s+push\b|\bpush:\s*true\b/,
  /\b(rsync|scp|sftp)\s|\baws\s+s3\s+(sync|cp)\b|appleboy\/scp-action/,
  /\b(kubectl\s+(apply|rollout|set\s+image)|helm\s+(upgrade|install))\b/,
  /\b(cdk|firebase|fly|flyctl|netlify|serverless|sls|vercel)\s+deploy\b|\bdeploy\.sh\b/,
  /^\s*-\s*name:\s*['"]?deploy\b/i,
  /^\s*environment:\s*['"]?(prod|production)\b/i,
];
// #581: the lines of a CI file that go to the clients → [{ line (1-based), text }]
const publishLines = (text) => String(text || '').split(/\r?\n/)
  .map((t, i) => ({ line: i + 1, text: t.trim() }))
  .filter(({ text: t }) => !t.startsWith('#') && PUBLISH_LINES.some((re) => re.test(t)));
// #605: a CI file with a line that cuts a version (not a deploy alone)
const cutsVersion = (text) => publishLines(text).some(({ text: t }) => VERSION_LINE.test(t));
const SIGNING = /\bsha256sum\b|SHA256SUMS|\bchecksums?\b|\bcosign\b|\bgpg\s+--detach-sign\b|\bminisign\b/i;
const SEMANTIC_RELEASE_FILES = ['.releaserc', '.releaserc.json', '.releaserc.yaml', '.releaserc.yml', '.releaserc.js', '.releaserc.cjs', 'release.config.js', 'release.config.cjs', 'release.config.mjs'];
const CHANGELOG_FILES = ['CHANGELOG.md', 'CHANGES.md', 'HISTORY.md'];

const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const exists = (file) => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const readJson = (file) => { try { return JSON.parse(readText(file) || ''); } catch { return null; } };
const listOf = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String);

// #581: a workflow YAML cannot parse read again without its stray top-level lines (not a key, a list item, a comment
// or a document marker, e.g. a line appended by a script): what the team meant it to do; INVALID when still unreadable
const YAML_TOP_LINE = /^(\s|$|#|-|---|\.\.\.|[\w"'.-][^:]*:(\s|$))/;
function tolerant(text) {
  try {
    const doc = yaml.load(String(text).split(/\r?\n/).filter((l) => YAML_TOP_LINE.test(l)).join('\n'));
    return doc && typeof doc === 'object' ? doc : INVALID;
  } catch { return INVALID; }
}

// #581: [{ file, line, text, branch }] of a CI file's lines that go to the clients on push to `branch`
const publishesOf = (file, text, branch) => publishLines(text).map((p) => ({ file, ...p, branch }));

/**
 * The GitHub workflows' release facts (engine/ci-triggers.js reads the files): tags, schedule, publish on the
 * production branch (`production`: main / master, or the one the history says), and the lines that publish.
 */
function readGithub(files, production) {
  const workflows = files.filter((f) => f.file !== GITLAB_CI_FILE);
  if (!workflows.length) return null;
  /** @type {{ onTag: boolean, schedule: boolean, mainPublish: boolean, mainCuts: boolean, releaseText: string, publishes: object[] }} */
  const out = { onTag: false, schedule: false, mainPublish: false, mainCuts: false, releaseText: '', publishes: [] };
  for (const { doc: read, text, file } of workflows) {
    const active = read === INVALID ? activeCi(tolerant(text), text, true) : { doc: read, text };
    if (!active || active.doc === INVALID) continue;
    const { doc, text: source } = active;
    const on = githubEvents(doc);
    const push = on.push && typeof on.push === 'object' ? on.push : {};
    const onTag = 'tags' in push || 'release' in on;
    const found = publishLines(source).length > 0;
    const schedule = 'schedule' in on && cutsVersion(source);
    const branch = listOf(push.branches).find((b) => production.includes(b));
    const mainPublish = !!branch && found;
    if (onTag || schedule || mainPublish) out.releaseText += `${source}\n`;
    if (mainPublish) out.publishes.push(...publishesOf(file, source, branch));
    out.onTag ||= onTag;
    out.schedule ||= schedule;
    out.mainPublish ||= mainPublish;
    out.mainCuts ||= mainPublish && cutsVersion(source);
  }
  return out;
}

/** .gitlab-ci.yml's release facts, from its text (rules and `only:` vary too much for a structural read). */
function readGitlab(files, production) {
  const text = files.find((f) => f.file === GITLAB_CI_FILE)?.text;
  if (text == null) return null;
  const found = publishLines(text).length > 0;
  const onBranch = new RegExp(`\\$CI_DEFAULT_BRANCH\\b|\\$CI_COMMIT_BRANCH\\s*==\\s*["']?(${production.map(escapeRegExp).join('|')})\\b`).exec(text);
  const mainPublish = !!onBranch && found;
  return {
    onTag: /\$CI_COMMIT_TAG\b|^\s*-\s*tags\s*$|only:\s*\[?\s*tags/m.test(text),
    schedule: /\$CI_PIPELINE_SOURCE\s*==\s*["']schedule["']|^\s*-\s*schedules\s*$|only:\s*\[?\s*schedules\b/m.test(text) && cutsVersion(text),
    mainPublish,
    mainCuts: mainPublish && cutsVersion(text),
    releaseText: text,
    publishes: mainPublish ? publishesOf(GITLAB_CI_FILE, text, onBranch[1] || null) : [],
  };
}

// #581: the branches a version goes to: main / master, and the production branch the history says (branch-roles.js),
// read only when a CI file publishes on push to another branch. #605: { branches, roles }, roles the branch-roles.js
// answer when it was read (null when not)
async function productionBranches(folder, files) {
  const docOf = ({ doc, text }) => (doc === INVALID ? tolerant(text) : doc);
  const named = files.filter((f) => f.file !== GITLAB_CI_FILE && docOf(f) !== INVALID).flatMap((f) => listOf(githubEvents(docOf(f)).push?.branches));
  const gitlabOther = files.some((f) => f.file === GITLAB_CI_FILE && /\$CI_COMMIT_BRANCH\s*==/.test(f.text));
  if (!gitlabOther && named.every((b) => BASE_BRANCHES.includes(b))) return { branches: BASE_BRANCHES, roles: null };
  const roles = await rolesOf(folder, files);
  const { release } = roles;
  return { branches: release && !BASE_BRANCHES.includes(release) ? [...BASE_BRANCHES, release] : BASE_BRANCHES, roles };
}

// #581: where work starts and where a version goes (branch-roles.js), what the CI deploys from as a sign
async function rolesOf(folder, files) {
  const run = (dir, argv) => git(argv, dir).then((out) => String(out).trim(), () => null);
  return branchRoles(folder, run, { defaultBranch: await defaultBase(folder).catch(() => null), deploysFrom: deploysOf(files) });
}

// #581: the branches whose push runs a CI line that goes to the clients (GitHub `on: push: branches`, GitLab
// `$CI_COMMIT_BRANCH == "x"`): what the CI deploys from, a sign of the production branch for branch-roles.js
function deploysOf(files) {
  const out = new Set();
  for (const { file, doc, text } of files) {
    if (!publishLines(text).length) continue;
    if (file === GITLAB_CI_FILE) {
      for (const m of String(text).matchAll(/\$CI_COMMIT_BRANCH\s*==\s*["']?([\w./-]+)/g)) out.add(m[1]);
      continue;
    }
    const read = doc === INVALID ? tolerant(text) : doc;
    if (read !== INVALID) for (const b of listOf(githubEvents(read).push?.branches)) if (!/[*?[]/.test(b)) out.add(b);
  }
  return [...out];
}

/** #581: the branches the project's CI deploys from (see deploysOf). */
const deployBranches = (folder) => deploysOf(ciFiles(folder));

/** Whether one of the CI reads (readGithub, readGitlab; null: no such CI) runs on a version tag. */
const onTagOf = (reads) => reads.some((c) => !!c?.onTag);

/** #687: whether a CI file of the project runs on a version tag (GitHub Actions on push tags or a release, GitLab on
 * $CI_COMMIT_TAG / only tags): a release run then waits for it after Ship (release.yaml release_ci wait). Offline. */
function ciOnTag(folder) {
  if (!folder) return false;
  try {
    const files = ciFiles(folder);
    return onTagOf([readGithub(files, BASE_BRANCHES), readGitlab(files, BASE_BRANCHES)]);
  } catch { return false; }
}

/** The versioning tool configured: semantic-release, release-please, changesets or manual. */
function versioningOf(folder, pkg) {
  if ((pkg && pkg.release) || SEMANTIC_RELEASE_FILES.some((f) => exists(path.join(folder, f)))) return 'semantic-release';
  if (exists(path.join(folder, 'release-please-config.json'))) return 'release-please';
  if (exists(path.join(folder, '.changeset', 'config.json'))) return 'changesets';
  return 'manual';
}

const FINDINGS = {
  'no-changelog': {
    title: 'No changelog: releases ship without a written list of changes',
    suggestion: {
      title: 'Add a changelog to the release process',
      body: 'The repository has no CHANGELOG.md and no tool writing one (changesets, semantic-release, release-please). '
        + 'Add changesets (a `.changeset/config.json` and a step that runs `changeset version`) or another changelog '
        + 'source, so each release lists what changed.',
    },
  },
  'no-tag-build': {
    title: 'No tag-triggered build: tagging a release builds and publishes nothing',
    suggestion: {
      title: 'Build and publish releases from a tag-triggered CI job',
      body: 'No CI job runs when a release tag is pushed, and no release tool (semantic-release, release-please) tags '
        + 'and publishes. Add a pipeline triggered by version tags (GitHub Actions `on: push: tags: [\'v*\']`, GitLab '
        + '`rules: - if: $CI_COMMIT_TAG`) that builds, tests and publishes the release.',
    },
  },
  'prerelease-latest': {
    title: 'Release candidates are published as latest',
    suggestion: {
      title: 'Publish release candidates under a prerelease dist-tag',
      body: 'The repository tags release candidates (-rc.N) but its release job runs `npm publish` without `--tag`, so '
        + 'a candidate becomes the `latest` version users install. Publish prereleases with `npm publish --tag next` '
        + '(and mark the platform release as a prerelease).',
    },
  },
  'versions-out-of-sync': {
    title: 'package.json version and the newest release tag differ',
    suggestion: {
      title: 'Keep the package version in sync with the release tags',
      body: 'The version in package.json is not the newest stable release tag. Bump the version as part of the release '
        + '(changesets `changeset version`, `npm version`) so the tag and the package always name the same release.',
    },
  },
};

/** A finding of `id`, its texts with `detail` appended to the suggestion's body. */
function finding(id, detail = '') {
  const f = FINDINGS[id];
  return { id, title: f.title, suggestion: { title: f.suggestion.title, body: detail ? `${f.suggestion.body}\n\n${detail}` : f.suggestion.body } };
}

/**
 * The project's release process, read from its files.
 * @param {string} folder
 * @param {{ tags?: Array<string | { tag: string, date?: string | null }>, requireCandidatePractice?: boolean }} [opts]
 */
async function analyzeReleaseProcess(folder, { tags, requireCandidatePractice = false } = {}) {
  const read = Array.isArray(tags) ? tags.map((t) => (typeof t === 'string' ? { tag: t, date: null } : t)) : await readTags(folder, git);
  const names = read.map((t) => String(t.tag));
  const pkg = readJson(path.join(folder, 'package.json'));
  const files = ciFiles(folder);
  const { branches: production, roles } = await productionBranches(folder, files);
  const gh = readGithub(files, production);
  const gl = readGitlab(files, production);
  const ci = [gh, gl].flatMap((c) => (c ? [c] : []));
  const versioning = versioningOf(folder, pkg);
  const releaseText = `${gh?.releaseText || ''}${gl?.releaseText || ''}`;
  const ciOnTag = onTagOf(ci);
  // a CI job that publishes on push to main or on a schedule builds the release without a tag trigger
  const ciPublishes = ci.some((c) => c.mainPublish || c.schedule);
  const candidates = read.filter((t) => RC_TAG.test(t.tag));
  const hasRc = requireCandidatePractice ? candidatePractice(read, candidates) : candidates.length > 0;
  const changelogFile = CHANGELOG_FILES.find((f) => exists(path.join(folder, f))) || null;
  const pieces = {
    ci: gh ? github.id : gl ? gitlab.id : null,
    ciOnTag,
    versioning,
    changelog: versioning !== 'manual' ? versioning : changelogFile,
    signing: SIGNING.test(releaseText),
    tagger: toolTags(versioning) ? 'tool' : ciPublishes ? 'ci' : 'person',
    // #581: both can be true (a weekly train that tags -rc.N candidates first)
    schedule: ci.some((c) => c.schedule),
    releaseCandidates: hasRc,
    // #605: how versions are cut, apart from what reaches the clients (`publishes`)
    versions: versionsOf({ hasRc, tool: toolTags(versioning), mainCuts: ci.some((c) => c.mainCuts), scheduled: ci.some((c) => c.schedule), ciOnTag, tags: read }),
  };
  const deploys = ci.some((c) => c.mainPublish);
  // #605: work entering another branch first goes up to production when somebody decides, read only when it matters
  const promoted = deploys && pieces.versions === 'none' ? goesUp(roles || await rolesOf(folder, files).catch(() => null)) : false;
  const flow = detectedFlow({ versions: pieces.versions, deploys, promoted });
  const findings = findingsOf({ pieces, hasCi: ci.length > 0, ciPublishes, hasRc: candidates.length > 0, releaseText, version: releaseSemver(pkg?.version), newest: newestStableSemver(names) });
  return { flow, pieces, findings, publishes: ci.flatMap((c) => c.publishes) };
}

/** Repeated candidates with evidence that at least one was followed by its stable release. */
function candidatePractice(tags, candidates) {
  if (candidates.length < 2) return false;
  const stable = new Map(tags.filter((t) => STABLE_TAG.test(t.tag)).map((t) => [t.tag, t.date]));
  return candidates.some(({ tag, date }) => {
    const final = tag.replace(RC_TAG, '');
    const released = stable.get(final);
    return stable.has(final) && (!released || !date || Date.parse(date) <= Date.parse(released));
  });
}

/** A release tool that tags and publishes by itself (no tag-triggered job needed). */
const toolTags = (versioning) => versioning === 'semantic-release' || versioning === 'release-please';

/**
 * #605 / #718: how versions are cut. A scheduled job wins, then candidates, each change (a release tool or a
 * version cut on push to production), stable tags on a fixed weekday, CI on tags, and other stable tags.
 * @param {{ hasRc: boolean, tool: boolean, mainCuts: boolean, scheduled: boolean, ciOnTag: boolean, tags: Array<{ tag: string, date?: string | null }> }} facts
 */
function versionsOf({ hasRc, tool, mainCuts, scheduled, ciOnTag, tags }) {
  if (scheduled) return 'schedule';
  if (hasRc) return 'candidates';
  if (tool || mainCuts) return 'each-change';
  const stable = tags.filter((t) => STABLE_TAG.test(String(t.tag)) && !RC_TAG.test(String(t.tag)));
  if (pacedTags(stable)) return 'schedule';
  if (ciOnTag) return 'milestone';
  return stable.length ? 'now-and-then' : 'none';
}

/** #605: PACED_TAGS stable tags or more, all on one weekday (UTC), each 6 to 15 days after the one before. */
function pacedTags(stable) {
  const at = stable.map((t) => Date.parse(String(t.date || ''))).filter(Number.isFinite).sort((a, b) => a - b);
  if (at.length < PACED_TAGS || at.length < stable.length) return false;
  const day = new Date(at[0]).getUTCDay();
  return at.every((t, i) => new Date(t).getUTCDay() === day && (i === 0 || (t - at[i - 1] >= 6 * DAY && t - at[i - 1] <= 15 * DAY)));
}

/** #605: work enters one branch and goes up to another (develop → main): somebody decides when. */
const goesUp = (roles) => !!roles?.base && !!roles?.release && roles.base !== roles.release;

/**
 * The flow: the versions' own pace (candidates rc-stable, each-change per-merge, schedule train, milestone,
 * now-and-then manual); with no version, a production branch that deploys each change is per-merge unless the work
 * goes up to it from another branch (manual), else manual.
 * @param {{ versions: string, deploys: boolean, promoted: boolean }} facts
 */
function detectedFlow({ versions, deploys, promoted }) {
  if (versions === 'candidates') return 'rc-stable';
  if (versions === 'each-change') return 'per-merge';
  if (versions === 'schedule') return 'train';
  if (versions === 'milestone') return 'milestone';
  return versions === 'none' && deploys && !promoted ? 'per-merge' : 'manual';
}

/**
 * The gaps and risks, each with its suggested change.
 * @param {{ pieces: any, hasCi: boolean, ciPublishes: boolean, hasRc: boolean, releaseText: string, version: string | null, newest: string | null }} facts
 */
function findingsOf({ pieces, hasCi, ciPublishes, hasRc, releaseText, version, newest }) {
  const findings = [];
  if (!pieces.changelog) findings.push(finding('no-changelog'));
  if (!pieces.ciOnTag && !ciPublishes && !toolTags(pieces.versioning)) findings.push(finding('no-tag-build', hasCi ? '' : 'The repository has no CI configuration at all.'));
  if (hasRc && /\bnpm\s+publish\b(?![^\n]*--tag)/.test(releaseText)) findings.push(finding('prerelease-latest'));
  if (version && newest && version !== newest) findings.push(finding('versions-out-of-sync', `package.json says ${version}; the newest stable tag is ${newest}.`));
  return findings;
}

/** The "change flow" issue's title and body (the template itself is appended by the caller). */
function flowSuggestion(flow) {
  return {
    title: `Change the release flow to ${flow}`,
    body: `Switch the project's release process to the ${flow} release flow: apply the ${flow} release-flow template to `
      + 'the pipeline and the release process, keeping the existing jobs that still apply.',
  };
}

module.exports = {
  analyzeReleaseProcess,
  ciOnTag,
  deployBranches,
  flowSuggestion,
};
