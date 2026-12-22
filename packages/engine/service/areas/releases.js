// Service area: releases (#260, packages/engine/domains/releases/releases.js). A project's release history and its next release
// for the Releases screen (`listReleases`, the owner's notes: `saveReleaseNotes`, a shipped release's
// summary its release run wrote, #290: `readReleaseSummary`), the release run
// (`startRelease`: the bundled release workflow with the history since the last release, started
// from the screen or by a roadmap's cut line, `roadmapRelease`) and what a release run that ended
// leaves (`afterRelease`): a shipped one is recorded in the history with its issues, runs, cost,
// test results and notes, and (#312) chains sdlc-release once per initiative whose issues it holds
// (`chainSdlcRelease`), and its cut line lets the roadmap go on; one that did not ship (Hold, a
// failure) pauses the roadmap at the line. A release run named like the waiting cut line is that
// line's run, whoever started it. Nothing here pushes: Ship is the run's own gate and the engine's
// `ship:` transition. A simulated release run records nothing; its Ship only opens the cut line of
// a simulated roadmap. `markReleasedIssues` marks the Backlog's issues a release shipped; the
// discovery cards linked to them are marked in the card store when the release is recorded
// (`markCards`; the store, packages/engine/domains/discovery/discovery.js, comes with #256: a checkout without it has no card).
// #489 "rc + stable": `listReleases` lists the release candidates since the last stable (one rc per
// merge into main) with the suggested stable version; `holdCandidate` puts one on Hold;
// `promoteRelease` tags a candidate's commit as the stable release (only the tag is pushed; nothing
// in simulation); `releaseTrain` is the night's end (packages/engine/service/channels/nightwatch.js): the last
// candidate is promoted, proposed or held (night.decideReleaseTrain).
// #270: `releasesOverview` is what the Releases screen draws (domains/releases/release-overview.js):
// releases:list with the project's release flow, its roadmap's release waiting and the code between the tags.
// #46: in a project whose repository declares products, all of it is the main product's (the one tagged
// vX.Y.Z, releases.mainProduct): the screen and the cut line start its release. Another product's shipped
// release is recorded apart (`product`, its tag as the version, `otherRelease`).
// #274: the history the screen lists is Craftorio's merged with the project's existing releases (its tags and, when
// the platform answers, its GitHub/GitLab releases; a fork's are the upstream's), domains/releases/release-import.js:
// read on the screen's open (`refreshImport`: the tags each time, the platform at most every PLATFORM_EVERY_MS unless
// refreshed by hand) into the workspace's cache/releases-import/<project>.json, merged by `mergedHistory` in
// releases:list, and so in the last release, "since", the version suggestion and the next release. Never written
// into the Craftorio history. A release run is refused before it starts for a version whose tag exists, and on a
// fork (its releases are the upstream's).
// #286: `releaseAnalysis` is the project's release process read from its folder (domains/releases/release-analysis.js:
// flow, pieces, findings), read-only and offline (never the platform); `applyReleaseSuggestion` is the owner's Apply on
// a finding's suggested change, or a "change flow": ONE issue of type ci in the project's backlog (local without a
// repository, the simulated CLI in simulation, gh/glab otherwise) for the ci workflow (#285) to run. Nothing else.

const fs = require('fs');
const path = require('path');
const { readStore: readBaseHealth } = require('../../engine/base-health-store');
const { packageScript } = require('../../engine/package-script');
const simulation = require('../../engine/simulation');
const { loadWorkflow } = require('../../engine/workflow');
const backlog = require('../../domains/backlog/backlog');
const { ensureLabel } = require('../../domains/backlog/issues');
const localBacklog = require('../../domains/backlog/local-backlog');
const { simulatedExec } = require('../../domains/discovery/discovery-commit');
const ChainModel = require('@craftorio/shared/chain-model');
const IssueTypes = require('@craftorio/shared/issue-types');
const { tagPrefixOf } = require('@craftorio/shared/release-version');
const { tokenFigure } = require('@craftorio/shared/session-cost');
const {
  clientError,
  gitOut,
} = require('../common');
const { CLOSING_LOG_FORMAT, parseClosingLog } = require('../../domains/local/local-push');
const night = require('../../domains/night/night-watch');
const {
  docsLocation,
  noBaseBranch,
  projectBaseBranch,
  projectBaseBranchNow,
  projectBranches,
} = require('../../domains/project');
const { readManifest } = require('../../domains/project/project-manifest');
const {
  detectE2eCommand,
  ownE2eRunner,
} = require('../../domains/project/project-run-defaults');
const projects = require('../../domains/project/projects');
const releases = require('../../domains/releases');
const {
  analyzeReleaseProcess,
  buildOverview,
  flowSuggestion,
  projectAfterFlowSwitch,
  readCodeBetweenTags,
  readCommitsSinceTag,
  RELEASE_FLOWS,
  templateText,
} = releases;
const { readJson } = require('../../domains/run/run-pr');
const { parseRepoUrl, platformOfRepoUrl, projectPlatform } = require('@craftorio/shared/platforms');
const { git } = require('../../engine/worktree');
const roadmaps = require('../../domains/roadmap/roadmap');
const { withReleaseVersionBack } = require('../../domains/roadmap/roadmap-release-remove');
const runs = require('../../domains/run/runs');
const {
  projectRunMode,
  withProjectParams,
} = require('../seed-runs');
const { isRelease } = require('@craftorio/shared/roadmap-model');

const RELEASE_WORKFLOW = 'release.yaml';
// #285: the CI / release-process workflow, whose merged template switches the project's release flow
const CI_WORKFLOW = 'ci.yaml';
// the Releases screen fetches origin at most this often per project (owner, 2026-12-04: it should see a main that moved)
const FETCH_EVERY_MS = 5 * 60 * 1000;
// #267: the release inputs releaseInputs reads from the project's files (a detected value, not the run's own)
const DETECTED_RELEASE_INPUTS = ['e2e_command', 'e2e_lanes', 'e2e_suite', 'exploratory_suite', 'release_ci'];
// #274: how often the screen's open reads the platform's releases again (a Refresh reads them at once), how long
// it waits for them (then the tags alone, as offline), and how many merged PRs are looked for in the tags
const PLATFORM_EVERY_MS = 10 * 60e3;
const PLATFORM_WAIT_MS = 8e3;
const REFRESH_WAIT_MS = 30e3;
const CONTRIBUTIONS = 30;

function withTimeout(promise, ms) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer in ${Math.round(ms / 1000)}s`)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}
// the number of a PR from its record or its URL
const prNumber = (pr) => Number(pr?.number) || Number((/\/(\d+)\/?$/.exec(String(pr?.url || '')) || [])[1]) || null;

// The discovery card store (packages/engine/domains/discovery/discovery.js, #256), or null in a checkout that does not have it
// (it was written in parallel with #260): without the store there is no card to mark.
function cardStore() {
  try { return require('../../domains/discovery/discovery'); } catch (e) {
    if (e.code === 'MODULE_NOT_FOUND' && e.message.split('\n')[0].includes('discovery')) return null;
    throw e;
  }
}

module.exports = (ctx) => {
  const idOf = (projectId) => path.basename(String(projectId));
  const isReleaseRun = (r) => path.basename(String(r?.file || '')) === RELEASE_WORKFLOW;
  const projectRuns = (project) => runs.runsForProject(runs.listRuns(ctx.ws.runs), project).map((r) => (r.pr && ctx.withPrState ? { ...r, pr: ctx.withPrState(r.pr, r.mock) } : r)); // PR read state (run-meta.js withPrState): merged by PR counts
  // the roadmap's first release entry (#555) that has not shipped: { stage (its id), ...the entry }, or null
  function waitingLine(projectId) {
    const entry = roadmaps.readRoadmap(ctx.ws.backlog, projectId).stages.find((s) => isRelease(s) && s.status !== 'shipped');
    if (!entry) return null;
    const { items: _i, kind: _k, ...line } = entry;
    return { stage: entry.id, ...line };
  }

  // #46: the product of a release run when it is not the project's main one (what the release history
  // is about), or null: `id` is the run's product input, empty for the only product there is.
  function otherProduct(project, id) {
    const asked = String(id || '').trim();
    if (!asked) return null;
    const { products } = readManifest(project.folder);
    const main = releases.mainProduct(products);
    return products.find((p) => p.id === asked && p !== main) || null;
  }

  // ---- #274: the project's existing releases ----

  const importFile = (projectId) => path.join(ctx.ws.cache || path.join(path.dirname(ctx.ws.releases), 'cache'), 'releases-import', `${idOf(projectId)}.json`);
  function readImport(projectId) {
    try { return JSON.parse(fs.readFileSync(importFile(projectId), 'utf8')); } catch { return null; }
  }
  function saveImport(projectId, data) {
    const file = importFile(projectId);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
  }
  const productsOf = (project) => {
    try { return project?.folder ? readManifest(project.folder).products || [] : []; } catch { return []; }
  };
  // #314: the prefix of the next release's tag (the new release form's "Tag: v0.3.0"): with products the main one's
  // tag_prefix, else the newest semver tag's among the tags refreshImport read (releases.releaseTagOf's rule); null: unknown
  function tagPrefixFor(project) {
    const main = releases.mainProduct(productsOf(project));
    if (main) return main.tag_prefix;
    const tags = [...(readImport(project.id)?.tags || [])].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    return tagPrefixOf(tags.map((t) => t.tag));
  }
  // a fork's upstream (#738) as the screen names it: { repo: 'owner/name', url }, or null
  function upstreamOf(project) {
    const at = project?.fork && parseRepoUrl(project.fork.upstream || '');
    return at ? { repo: at.path, url: `https://${at.host}/${at.path}` } : null;
  }
  // the runs of the project whose PR merged (#797 mergedCommit), newest first
  const mergedPrRuns = (list) => list.filter((r) => !r.mock && r.pr?.state === 'merged' && r.pr.mergedCommit)
    .sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || ''))).slice(0, CONTRIBUTIONS);

  /**
   * #274: reads the project's existing releases into the cache: its tags every time (local, quick), its platform's
   * releases (a fork: the upstream's) when `force` or older than PLATFORM_EVERY_MS, waiting at most PLATFORM_WAIT_MS
   * (REFRESH_WAIT_MS for a Refresh); a failed read keeps the last one and says why (the tags still list). And the
   * release each merged PR of the project's runs first shipped in. → the cache, or null without a folder.
   */
  async function refreshImport(project, { force = false } = {}) {
    if (!project?.folder) return null;
    const was = readImport(project.id) || {};
    const products = productsOf(project);
    const out = { ...was, tags: await releases.readTags(project.folder, git), tagsAt: new Date().toISOString() };
    const url = project.fork?.upstream || project.repo || '';
    const repo = parseRepoUrl(url);
    const platform = repo && (platformOfRepoUrl(url) || projectPlatform(project));
    // automated checks never read a real platform: only the host's reader (tests, E2E) answers there
    const reader = ctx.host?.readPrJson || (simulation.simulationOnly() ? null : readJson);
    const due = force || !was.platformAt || !(Date.now() - Date.parse(was.platformAt) < PLATFORM_EVERY_MS) || was.platform?.repo !== repo?.path;
    if (platform && reader && due) {
      try {
        out.platform = { repo: repo.path, label: platform.label || platform.id, releases: await withTimeout(releases.readPlatformReleases({ platform, repo, reader }), force ? REFRESH_WAIT_MS : PLATFORM_WAIT_MS) };
        out.platformError = null;
      } catch (e) {
        out.platformError = `${platform.label || platform.id} (${repo.path}): ${String(e.message || e).slice(0, 300)}`;
      }
      out.platformAt = new Date().toISOString();
    }
    // a PR found in no release yet is looked for again next time
    const known = Object.fromEntries(Object.entries(was.containing || {}).filter(([, tag]) => tag));
    const shas = mergedPrRuns(projectRuns(project)).map((r) => r.pr.mergedCommit).filter((sha) => !(sha in known));
    out.containing = { ...known, ...(await releases.containingTags(project.folder, shas, products, git)) };
    saveImport(project.id, out);
    if (platform && reader) await refreshLabels(project, out, { platform, repo, reader, wait: force ? REFRESH_WAIT_MS : PLATFORM_WAIT_MS });
    return out;
  }

  // #686: a backlog that is not synced has no labels: the next release's issues with none there read theirs from the
  // platform once (one not answered is asked again next time; a commit's type is only a stand-in), into the cache
  async function refreshLabels(project, out, { platform, repo, reader, wait }) {
    const asked = out.issueLabels || {};
    const labelled = new Set((backlog.readBacklog(ctx.ws.backlog, project.id)?.issues || []).filter((i) => i.labels?.length).map((i) => Number(i.number)));
    const missing = nextOf(project).issues.map((i) => i.number).filter((n) => !labelled.has(n) && !(n in asked));
    if (!missing.length) return;
    out.issueLabels = { ...asked, ...(await withTimeout(releases.readIssueLabels({ platform, repo, reader, numbers: missing }), wait).catch(() => ({}))) };
    saveImport(project.id, out);
  }

  /**
   * #274: Craftorio's history with the project's existing releases (the cache refreshImport wrote) merged in by tag:
   * { ...history, releases (newest first, each with its source), upstream, importError }. Contributions: the merged
   * PRs of the project's runs on the release that first shipped them.
   */
  function mergedHistory(project, history = releases.readReleases(ctx.ws.releases, project.id), list = null) {
    const cache = readImport(project.id);
    const upstream = upstreamOf(project);
    const merged = releases.mergeHistory({
      releases: history.releases, tags: cache?.tags || [], platform: cache?.platform?.releases || null, products: productsOf(project),
      upstream: upstream?.repo || null, candidates: (history.candidates || []).map((c) => c.tag),
    });
    const byTag = new Map();
    for (const r of mergedPrRuns(list || projectRuns(project))) {
      const tag = cache?.containing?.[r.pr.mergedCommit];
      if (tag) byTag.set(tag, [...(byTag.get(tag) || []), { number: prNumber(r.pr), url: r.pr.url || null, title: r.title || '', runId: r.runId }]);
    }
    const withContributions = byTag.size ? merged.map((r) => (byTag.has(r.tag) ? { ...r, contributions: byTag.get(r.tag) } : r)) : merged;
    return { ...history, releases: withContributions, upstream, importError: cache?.platformError || null, platformLabel: cache?.platform?.label || null };
  }

  // The next release of a project: what merged locally since the last one (#274: the newest release by semver,
  // imported ones too), named by the cut line waiting.
  // #686: and what merged by pull request (no release tag holds it yet, cache.containing), the base's commits since the
  // last tag that close or name an issue, and the labels an unsynced backlog's issues have on the platform (refreshImport)
  function nextOf(project, list = projectRuns(project)) {
    const { ws } = ctx;
    const history = mergedHistory(project, releases.readReleases(ws.releases, project.id), list);
    const cache = readImport(project.id);
    return releases.nextRelease({
      history, runs: list, local: backlog.readLocal(ws.backlog, project.id),
      issues: backlog.readBacklog(ws.backlog, project.id)?.issues || [], version: waitingLine(project.id)?.name || '',
      released: cache?.containing || null, commits: baseCommits(project, history), platformLabels: cache?.issueLabels || null,
    });
  }
  // #686: the base's commits since the last release tag that close or name an issue (read synchronously, like commitsUpTo)
  const baseCommits = (project, history) => (project?.folder && fs.existsSync(path.join(project.folder, '.git'))
    ? releases.baseCommitsSince(project.folder, releases.lastRelease(history)?.tag, projectBaseBranchNow(project, gitOut) || 'HEAD', gitOut) : []);

  // #280: the commits since the last stable tag up to a candidate's commit, read synchronously for the screen, so
  // its suggestion is the one promoteRelease (intentSince) gives; none without a folder, a tag or a commit
  function commitsUpTo(project, history, commit) {
    const tag = releases.lastRelease(history)?.tag;
    if (!project?.folder || !tag || !commit) return [];
    const log = gitOut(project.folder, ['log', CLOSING_LOG_FORMAT, '--no-merges', `refs/tags/${tag}..${commit}`]);
    return log ? releases.intentCommits(parseClosingLog(log, { withMessage: true })) : [];
  }

  // #489: the release candidates since the last stable, newest first
  const candidatesOf = (history, project) => releases.candidatesSinceStable(history).reverse()
    .map((c) => ({ tag: c.tag, commit: c.commit, date: c.date, runId: c.runId || null, issues: c.issues || [], held: !!c.held, stable: releases.stableVersion({ history, upTo: c.date, commits: commitsUpTo(project, history, c.commit) }).version }));

  // #270: the notes and suites of a release run in progress, as its own trail and step outputs say (the Releases
  // screen's "Ready to ship?" panel): per step { state: pending (not reached) | running | waiting | done | failed,
  // and once it ran: result (its output's status), passed, failed (a suite's counts) }
  const RUN_STEPS = ['notes', 'unit', 'e2e'];
  const countOf = (x) => (Number.isFinite(x) ? x : null);
  function runStepsOf(live) {
    return Object.fromEntries(RUN_STEPS.map((id) => {
      const visit = live.trail?.visitOf?.(id);
      if (!visit) return [id, { state: 'pending' }];
      const out = visit.status === 'running' ? null : live.ctx?.steps?.[id]?.output;
      return [id, { state: visit.status, ...(out ? { result: out.status ?? null, passed: countOf(out.passed), failed: countOf(out.failed) } : {}) }];
    }));
  }

  // → { projectId, releases (newest first), next, line: the cut line waiting, run: the release run in progress,
  //   candidates (#489, newest first), stable: { version, bump } suggested for a promotion }
  function listReleases({ projectId } = {}) {
    if (!projectId) return { projectId: null, releases: [], next: null, line: null, run: null };
    const { ws } = ctx;
    const project = projects.readProject(ws.projects, idOf(projectId));
    const list = projectRuns(project);
    // #274: Craftorio's releases and the project's existing ones, newest first (by semver)
    const history = mergedHistory(project, releases.readReleases(ws.releases, project.id), list);
    const live = [...ctx.active.values()].find((r) => r.projectId === project.id && isReleaseRun(r));
    const candidates = candidatesOf(history, project);
    return {
      projectId: project.id,
      // #290: `summary` when its release run wrote release-summary.md (readReleaseSummary reads it)
      releases: history.releases.map((r) => (summaryFile(r) && fs.existsSync(summaryFile(r)) ? { ...r, summary: true } : r)),
      // #274: a fork's upstream (its releases are the upstream's, read only) and why the platform could not be read
      upstream: history.upstream,
      importError: history.importError,
      platformLabel: history.platformLabel,
      next: { ...nextOf(project, list), tagPrefix: tagPrefixFor(project) },
      line: waitingLine(project.id),
      // gate: the step id of the gate it waits at (ship, regression_failed, suite_blocked, ship_failed, …), so the
      // Releases screen's steps follow it; null while it runs
      run: live ? { runId: live.runId, mock: !!live.mock, waiting: live.approvals.size > 0, gate: [...live.approvals.values()][0]?.stepId || null, steps: runStepsOf(live) } : null,
      candidates,
      // the newest candidate's commits, as the train promotes it
      stable: releases.stableVersion({ history, commits: commitsUpTo(project, history, candidates[0]?.commit) }),
    };
  }

  // #613: what the next version of a two-branch project takes to production (origin's work branch against origin's
  // production), the issues titled from the Backlog; null for one branch or no git. `fetch`: both branches fetched
  // first (refreshLocal fetches only the base the local runs merge into); offline, the last reading
  async function goesUpOf(project, base, fetch) {
    if (!project.folder || !base || !fs.existsSync(path.join(project.folder, '.git'))) return null;
    const branches = projectBranches(project, { manifest: readManifest(project.folder), base });
    if (!branches.twoBranches) return null;
    const read = (o) => releases.whatGoesUp({ repo: project.folder, work: base, production: branches.production, ...o }).catch(() => null);
    const up = (fetch && await read({ fetch: true })) || await read({ fetch: false });
    if (!up) return null;
    const titles = new Map((backlog.readBacklog(ctx.ws.backlog, project.id)?.issues || []).map((i) => [Number(i.number), i.title || '']));
    return { commits: up.commits, issues: up.issues.map((n) => ({ number: n, title: titles.get(n) || '' })) };
  }

  // #270: what the Releases screen draws → release-overview.js buildOverview's shape
  // when releasesOverview last fetched origin, per project (in memory: a restart fetches again)
  const lastFetch = new Map();
  async function releasesOverview({ projectId, refresh = false } = {}) {
    // the commits the local base has that origin has not, read again from git (no fetch: quick), so work merged by
    // hand since the last push or release is counted (owner, 2026-12-04: it said "nothing to push" with 11 commits)
    // and, at most every FETCH_EVERY_MS per project, after fetching origin: a main that moved on GitHub shows as behind
    let fetch = false;
    if (projectId && ctx.refreshLocal) {
      const id = idOf(projectId);
      fetch = Date.now() - (lastFetch.get(id) || 0) >= FETCH_EVERY_MS;
      if (fetch) lastFetch.set(id, Date.now());
      await ctx.refreshLocal(id, { fetch }).catch(() => null);
    }
    // #274: the project's existing releases (tags, platform) read again; a Refresh reads the platform at once; its runs' unread PRs first (PLATFORM_WAIT_MS at most; failed: as before)
    if (projectId) {
      const one = (() => { try { return projects.readProject(ctx.ws.projects, idOf(projectId)); } catch { return null; } })();
      if (one && ctx.refreshPr) await withTimeout(Promise.all(projectRuns(one).filter((r) => r.pr?.url && r.pr.state == null).map((r) => ctx.refreshPr(r.pr).catch(() => null))), PLATFORM_WAIT_MS).catch(() => null);
      await refreshImport(one, { force: !!refresh }).catch((e) => console.error('releases import:', projectId, e.message));
    }
    const list = listReleases({ projectId });
    if (!list.projectId) return buildOverview({ list: { ...list, projectId: null } });
    const project = projects.readProject(ctx.ws.projects, idOf(projectId));
    const shipped = list.releases.filter((r) => !r.product);
    // the code between the newest shipped tags (release-overview.js readCodeBetweenTags; tags as refs/tags/<tag>)
    const code = project.folder ? await readCodeBetweenTags(project.folder, shipped, git) : {};
    // the commits on the base since the newest shipped tag: none (and no issue) means nothing to release
    const last = shipped.find((r) => r.tag && (!r.status || r.status === 'shipped') && !r.prerelease);
    // #500: the base Run checks starts from (startRelease's default), shown on the screen before it starts
    const releaseBase = await defaultReleaseBase(project);
    const ahead = last ? await readCommitsSinceTag(project.folder, last.tag, releaseBase, git) : null;
    // #280: the commits' prefixes and the pending changesets since that tag, for the version suggestion
    const intent = last ? await releases.intentSince(project.folder, last.tag, releaseBase) : null;
    const goesUp = await goesUpOf(project, releaseBase, fetch);
    // #687 `mode`: the mode the release run takes (its runs'), said on the screen before Run checks
    const overview = buildOverview({ list, project, roadmap: roadmaps.readRoadmap(ctx.ws.backlog, project.id), code, now: Date.now(), ahead, intent, base: releaseBase, goesUp, mode: projectRunMode(ctx, project) });
    // #274: a fork's upstream (no release run here) and a platform that could not be read (the tags still list)
    return { ...overview, upstream: list.upstream || null, importError: list.importError || null, platformLabel: list.platformLabel || null };
  }

  // #489: Hold on a release candidate (the night's train never promotes it), or off. A tag that is
  // not a candidate is refused as the client's error (400).
  function holdCandidate({ projectId, tag, held = true }) {
    const id = projects.readProject(ctx.ws.projects, idOf(projectId)).id;
    if (!(releases.readReleases(ctx.ws.releases, id).candidates || []).some((c) => c.tag === tag)) {
      throw clientError(`There is no release candidate ${tag || '(no tag)'}: refresh the Releases screen.`);
    }
    releases.holdCandidate(ctx.ws.releases, id, tag, held !== false);
    return listReleases({ projectId });
  }

  // #489: a push of the base (packages/engine/service/areas/local-push.js) is a release candidate: its tip, the
  // version of the project's package.json, the run merged there last and the issues its commits
  // close. A project without a package.json version records none. Returns the candidate or null.
  function recordPushCandidate(projectId, { commits = [], issues = [] } = {}) {
    const { ws } = ctx;
    const project = projects.readProject(ws.projects, idOf(projectId));
    let version = '';
    try { version = String(JSON.parse(fs.readFileSync(path.join(project.folder, 'package.json'), 'utf8')).version || ''); } catch { return null; }
    if (!version || !commits[0]?.sha) return null;
    const shas = new Set(commits.map((c) => c.sha));
    const run = projectRuns(project).find((r) => r.localMerge?.commit && shas.has(r.localMerge.commit));
    const known = backlog.readBacklog(ws.backlog, project.id)?.issues || [];
    const found = issues.map((n) => known.find((i) => i.number === n) || { number: n })
      .map((i) => ({ number: i.number, ...(i.title ? { title: i.title } : {}), labels: i.labels || [] }));
    return releases.recordCandidate(ws.releases, project.id, { commit: commits[0].sha, version, runId: run?.runId || null, issues: found });
  }

  // #489: the stable release from a release candidate's commit (or its tag), without a rebuild: the
  // tag is pushed on that commit (deploy.yml promotes its GitHub release); nothing is tagged in
  // simulation. A commit without a candidate or a version already released is refused with the
  // reason, before anything is tagged: the client's error (400); a tag that fails stays a 500.
  async function promoteRelease({ projectId, commit = '', tag = '', version = '' }) {
    const { ws } = ctx;
    const project = projects.readProject(ws.projects, idOf(projectId));
    const sha = commit || (releases.readReleases(ws.releases, project.id).candidates || []).find((c) => c.tag === tag)?.commit || '';
    let tagging = false;
    const tagOn = simulation.simulationOnly() ? async () => {} : (o) => releases.tagRelease({ repo: project.folder, ...o });
    const tagCommit = (o) => { tagging = true; return tagOn(o); };
    // #274: the version follows the newest release of any source, and a tag that exists is refused before tagging
    const taken = async (name) => !!(project.folder && await releases.takenTag(project.folder, name, [], git));
    const history = mergedHistory(project);
    // #280: the commits since the last stable tag up to the candidate count for its version
    const lastTag = releases.lastRelease(history)?.tag;
    const { commits } = version || !sha ? { commits: [] } : await releases.intentSince(project.folder, lastTag, sha);
    let out;
    try {
      out = await releases.promoteRelease({ dir: ws.releases, projectId: project.id, commit: sha, version, tagCommit, history, taken, commits });
    } catch (e) {
      throw tagging ? e : clientError(e.message);
    }
    markCards(project.id, out.tag);
    ctx.notify?.({ kind: 'run', event: 'succeeded', title: `Release ${out.tag} promoted`, body: `The release candidate ${out.rc} is the stable release ${out.tag}: its tag is on origin.`, target: { view: 'releases', projectId: project.id } }, { projectId: project.id });
    return listReleases({ projectId });
  }

  // #489: the base check on a commit: 'green' | 'red' | null (not checked there), from the last
  // check of this session, else the last green one recorded
  function baseCheckOn(projectId, commit) {
    const now = ctx.baseCheckState?.(projectId);
    if (now?.commit && now.commit === commit && ['green', 'red'].includes(now.status)) return now.status;
    return ctx.ws.root && readBaseHealth(ctx.ws.root, projectId).lastGreen?.commit === commit ? 'green' : null;
  }

  // #489: the release train at the night's end for a project: the last candidate is promoted (the
  // promote-release permission), proposed to the owner or held (on Hold, a base check not green).
  // → { action, reason, rc, tag? }
  async function releaseTrain(projectId, { allowed = [] } = {}) {
    // #274: with the releases imported (a candidate below a release made outside Craftorio is superseded)
    const project = (() => { try { return projects.readProject(ctx.ws.projects, idOf(projectId)); } catch { return null; } })();
    const history = project ? mergedHistory(project) : releases.readReleases(ctx.ws.releases, projectId);
    const last = releases.candidatesSinceStable(history).at(-1) || null;
    const decision = night.decideReleaseTrain({
      mergesSinceStable: releases.mergesSinceStable(history), baseCheck: last ? baseCheckOn(projectId, last.commit) : null, allowed, held: !!last?.held,
    });
    if (decision.action === 'none') return { ...decision, rc: null };
    if (decision.action === 'promote') {
      try {
        const out = await promoteRelease({ projectId, commit: last.commit });
        return { ...decision, rc: last.tag, tag: out.releases?.[0]?.tag };
      } catch (e) {
        return { action: 'hold', reason: `The promotion of ${last.tag} failed: ${e.message}`, rc: last.tag };
      }
    }
    const title = decision.action === 'propose' ? `Release ${last.tag} ready to promote` : `Release ${last.tag} held`;
    ctx.notify?.({ kind: 'oracle', event: decision.action === 'propose' ? 'escalated' : 'blocked', title, body: decision.reason, target: { view: 'releases', projectId } }, { projectId });
    return { ...decision, rc: last.tag };
  }

  // #290: a release's summary, written by its release run (the last of its runs) in its folder
  function summaryFile(release) {
    const runId = [].concat(release?.runs || []).slice(-1)[0];
    return typeof runId === 'string' && /^[\w-]+$/.test(runId) ? path.join(ctx.ws.runs, runId, 'release-summary.md') : null;
  }

  // → { version, runId, text }: the release summary of a shipped release (Releases screen)
  function readReleaseSummary({ projectId, version } = {}) {
    if (!projectId) throw new Error('No project.');
    const release = releases.readReleases(ctx.ws.releases, idOf(projectId)).releases.find((r) => r.version === version);
    if (!release) throw new Error(`No release ${version} in this project.`);
    const file = summaryFile(release);
    let text = null;
    try { text = file && fs.readFileSync(file, 'utf8'); } catch { /* no summary */ }
    // #685: a release run whose suites were green at once has no review turn: its summary is made from the run
    const run = !text && file ? readSummary(path.basename(path.dirname(file))) : null;
    if (run?.steps) text = releases.releaseRunSummary({ tag: release.tag || version, steps: run.steps });
    if (!text) throw new Error(`The release run of ${version} left no release summary.`);
    return { version, runId: path.basename(path.dirname(file)), text };
  }

  // #685: a shipped run with no review turn (every suite green at once) gets its summary made from the run, listed
  function leaveSummary(runId, summary) {
    try { releases.leaveRunSummary(path.join(ctx.ws.runs, path.basename(String(runId))), summary); } catch (e) { console.error(`release ${runId}: no release summary written:`, e.message); }
  }

  // A release run's stations on the Roadmap (#291): the rounds of each group of the release workflow
  // and the one it is at (`station`), from its step trail.
  const STATION_OF = { unit: 'unit', e2e: 'e2e', exploratory: 'e2e', suite_blocked: 'e2e', fix: 'fix', regression_failed: 'fix', ship: 'ship', ship_failed: 'ship' };
  function releaseStations(run) {
    const stations = { unit: 0, e2e: 0, fix: 0, ship: 0 };
    for (const e of run.progress || []) if (STATION_OF[e.step]) stations[STATION_OF[e.step]] += 1;
    return { stations, station: STATION_OF[(run.progress || []).at(-1)?.step] || null };
  }

  // The name of a release run that did not ship: another product's (#46) is named by its tag; started
  // without a version, an explicit label ("Release (no version)"), never the filter's 'next'.
  function pendingName(run, other) {
    const version = String(run.inputs?.version || '').trim();
    if (other) return releases.productTag(other, version) || `${other.id} ${version || '(no version)'}`;
    return version || '(no version)';
  }

  // The releases the Roadmap draws (#291): the shipped ones of the history, each with its release run
  // when the history holds one, and the release runs that did not ship since the last release (the
  // newest per version: checking, waiting at Ship, on hold, failed; a simulated one that shipped),
  // holding the next release's runs. `list`: the project's runs with their live state (the Backlog's).
  // → { releases: [{ version, status, runId, mock, runs, date, tag, commit, issues, cost, tests,
  //   startedAt, durationMs, runCost, stations, station }] }, or { error, releases: [] } when the
  //   history cannot be read. `roadmap` (the roadmap's view, with its estimates): its planned release
  //   entries come last, { version, status: 'planned', runs: [], estimate } (#555)
  function roadmapReleases(project, list, roadmap) {
    const { ws } = ctx;
    if (!project) return { releases: [] };
    const error = releases.historyError(ws.releases, project.id);
    if (error) return { error, releases: [] };
    const releaseRuns = list.filter(isReleaseRun);
    // #143: runTokens / costTokens, the same costs in tokens (input + output, SessionCost.tokenFigure; null when unknown)
    const withRun = (x, run) => (run ? { ...x, runId: run.runId, mock: !!run.mock, startedAt: run.startedAt, durationMs: run.durationMs, runCost: run.costUsd, runTokens: run.tokens ? tokenFigure(run.tokens).total : null, ...releaseStations(run) } : x);
    const tokensOfRuns = (ids) => {
      const found = list.filter((r) => (ids || []).includes(r.runId) && r.tokens);
      return found.length ? found.reduce((a, r) => a + tokenFigure(r.tokens).total, 0) : null;
    };
    const history = releases.readReleases(ws.releases, project.id).releases;
    const shipped = history.map((h) => withRun({ ...h, status: 'shipped', costTokens: tokensOfRuns(h.runs) }, releaseRuns.find((r) => (h.runs || []).includes(r.runId))));
    // #46: each product's last release (the main one's under null)
    const last = new Map();
    for (const h of history) if (String(h.date || '') > (last.get(h.product || null) || '')) last.set(h.product || null, String(h.date));
    const versions = new Set(history.map((h) => h.version));
    const STATUS = { success: 'shipped', cancelled: 'held' };
    let next = null;
    const pending = [];
    for (const run of [...releaseRuns].sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))) {
      const other = otherProduct(project, run.inputs?.product);
      if (String(run.startedAt || '') <= (last.get(other?.id || null) || '')) continue;
      const version = pendingName(run, other);
      if (versions.has(version)) continue;
      versions.add(version);
      next ??= nextOf(project, list.filter((r) => !isReleaseRun(r)));
      // waiting: at its Ship gate, in this app or in another one (its trail's last step waits)
      const waiting = run.waiting || run.progress?.at(-1)?.status === 'waiting';
      const status = run.status === 'running' ? (waiting ? 'waiting' : 'checking') : STATUS[run.status] || 'failed';
      pending.push(withRun({ version, status, ...(other ? { product: other.id, runs: [], issues: [], cost: 0 } : { runs: next.runs.map((r) => r.runId), issues: next.issues, cost: next.cost }) }, run));
    }
    // #555: the release entries of the roadmap not started yet, each with its run's estimate (its planned card)
    const planned = (roadmap?.stages || []).filter((s) => isRelease(s) && !s.runId && s.status !== 'shipped' && s.name && !versions.has(s.name))
      .map((s) => ({ version: s.name, status: 'planned', runs: [], estimate: s.estimate || null }));
    return { releases: [...shipped, ...pending, ...planned] };
  }

  function saveReleaseNotes({ projectId, notes }) {
    // a project that exists (readProject throws otherwise): notes are never kept for an unknown id
    releases.saveNextNotes(ctx.ws.releases, projects.readProject(ctx.ws.projects, idOf(projectId)).id, notes);
    return listReleases({ projectId });
  }

  // #218: --all-lanes is Craftorio's own runner's; #580: only that runner gets every lane (ownE2eRunner, shared with
  // the run defaults): any other E2E command runs as is
  function e2eLanesInput(wf, folder) {
    if (!wf.inputs?.e2e_lanes) return {};
    return { e2e_lanes: ownE2eRunner(folder) ? 'all' : 'default' };
  }

  // #500: the branch a release starts from: the project's default branch, as the project page and new runs read
  // it (#579 project-inputs.js projectBaseBranch, the owner's base_branch first), never the base the latest local
  // run merged into (a refactor merging into refactor/modules would have the release check and ship that branch);
  // null: unknown
  async function defaultReleaseBase(project) {
    return projectBaseBranch(project).catch(() => null);
  }

  // The release workflow's inputs for a project: its folder, the base the release starts from (startRelease's),
  // the release's name and the history since the last release (for the developer a red suite calls).
  function releaseInputs(wf, project, version, base = null) {
    const { ws } = ctx;
    const list = projectRuns(project);
    const local = backlog.readLocal(ws.backlog, project.id);
    const name = String(version || '').trim();
    const { products } = readManifest(project.folder);
    // #580 the project's E2E command, its script or its framework's (detectE2eCommand); a project with neither has no
    // E2E suite to run (a missing command would read as a red suite and call the developer for nothing)
    // (#735: a workflow copy's default `npm run test:e2e` reads as empty)
    const e2eDefault = String(wf.inputs?.e2e_command?.default || '').trim().replace(/^npm run test:e2e$/, '');
    const e2eCommand = e2eDefault ? '' : detectE2eCommand(project.folder) || '';
    const noE2e = !!wf.inputs?.e2e_suite && !e2eDefault && !e2eCommand;
    // #222: the exploratory suite (after the whole E2E suite) is off by default (release.yaml): turned on only
    // for a project with the script, said as skip otherwise
    const hasExploratory = !!wf.inputs?.exploratory_suite;
    const noExploratory = hasExploratory && !wf.inputs?.exploratory_command?.default && !npmScript(project.folder, 'test:e2e:exploratory');
    const next = nextOf(project, list);
    const inputs = {
      task: `Check the release${name ? ` ${name}` : ''} of ${project.name}: the whole unit suite${noE2e ? ' (the project has no E2E script nor E2E framework: no E2E suite)' : ' and the whole E2E suite'}, then Ship or Hold.`,
      version: name,
      history: releases.historyText(next, { runsDir: ws.runs, commits: local?.commits || [] }),
      // #224: the merged issues' real titles, for the release notes
      issue_titles: (next?.issues || []).filter((i) => i?.number && i.title).map((i) => `#${i.number} ${i.title}`).join('\n'),
      // #685: the notes the owner edited on this screen are the changelog section the run writes (generated ones: drafted)
      ...(next && !next.generated && next.notes ? { release_notes: next.notes } : {}),
      ...(noE2e ? { e2e_suite: 'skip' } : {}),
      ...(e2eCommand && wf.inputs?.e2e_command ? { e2e_command: e2eCommand } : {}),
      ...e2eLanesInput(wf, project.folder),
      ...(hasExploratory ? { exploratory_suite: noExploratory ? 'skip' : 'run' } : {}),
      // #46: the screen and the cut line release the main product
      ...(products.length > 1 ? { product: releases.mainProduct(products).id } : {}),
    };
    Object.assign(inputs, projectReleaseInputs(wf, project, base, inputs));
    return Object.fromEntries(Object.entries(inputs).filter(([k]) => wf.inputs?.[k]));
  }

  // releaseInputs' inputs read from the project: the base, the production branch and its landing (#588), the folder
  function projectReleaseInputs(wf, project, base, taken) {
    /** @type {Record<string, string>} */
    const inputs = {};
    for (const [k, def] of Object.entries(wf.inputs || {})) {
      if (k in taken) continue;
      if (/^base(_branch)?$/.test(k)) { if (base) inputs[k] = base; } else if (k === 'production_branch') {
        // #588: a version of a two-branch project goes up to its production branch; one branch: as today. `base`:
        // the work branch already resolved (an empty Base branch is the repository's default branch)
        const branches = projectBranches(project, { manifest: readManifest(project.folder), base });
        if (branches.twoBranches) inputs[k] = branches.production;
      } else if (k === 'production_landing') {
        // #588: a team working by pull request (Remote or Fork mode) takes a version up by a pull request; else a
        // merge (a protected production refusing it opens the pull request too, release-production.js); #687 the mode
        // its runs take (projectRunMode: its Feature / Fix parameters, the repository's kinds, then the run defaults)
        const { mode } = projectRunMode(ctx, project);
        if (mode === 'remote' || mode === 'fork') inputs[k] = 'pull_request';
      } else if (k === 'mode') {
        // #613: Remote and Fork make the version from origin's work branch (release.yaml orchestrator.worktree.remote)
        inputs[k] = projectRunMode(ctx, project).mode;
      } else if (k === 'release_ci') {
        // #687: a CI file a version tag starts (.github/workflows on push tags, .gitlab-ci.yml on $CI_COMMIT_TAG): the run
        // waits for it after Ship; the project's or the repository's own choice still wins (DETECTED_RELEASE_INPUTS)
        if (project.folder && releases.ciOnTag(project.folder)) inputs[k] = 'wait';
      } else if ((def?.type || 'string') === 'string' && /path|dir/i.test(k)) inputs[k] = project.folder;
    }
    return inputs;
  }

  // Starts the project's release run (one at a time). `simulated`: a simulation (nothing is run or
  // pushed). A run named like the roadmap's waiting cut line is that line's release run, whoever
  // started it (the roadmap, or the owner on the Releases screen): shipping it opens the line, and a
  // roadmap paused at the line (a held or failed release) waits for it again. A simulation only takes
  // the line of a simulated roadmap. `base` (#500): the branch to release from, the project's default branch
  // when empty.
  async function startRelease({ projectId, version = '', simulated = false, base = '' }) {
    const { ws } = ctx;
    const project = projects.readProject(ws.projects, idOf(projectId));
    const going = [...ctx.active.values()].find((r) => r.projectId === project.id && isReleaseRun(r));
    if (going) throw new Error(`A release run of ${project.name} is in progress (${going.runId}): answer its Ship gate, or stop it first.`);
    // #274: a fork's product is the upstream's to release: its releases are only read here
    const upstream = upstreamOf(project);
    if (upstream) throw clientError(`${project.name} is a fork of ${upstream.repo}: its releases are the upstream's (listed read only on the Releases screen), so no release run starts here.`);
    const wf = loadWorkflow(ctx.projectWorkflowFile(project.id, RELEASE_WORKFLOW));
    const line = waitingLine(project.id);
    const name = String(version || '').trim() || line?.name || '';
    // #274: a version already tagged is released (by Craftorio or not): the run stops before the suites, saying why
    const taken = name && project.folder ? await releases.takenTag(project.folder, name, productsOf(project), git) : null;
    if (taken) throw clientError(`The tag ${taken} already exists in ${project.name}: the release ${name} is out already (the Releases screen lists it). Choose a newer version.`);
    // #267: what the release sets itself (task, version, history, product, base, paths) wins over the project's
    // release parameters; the suites it reads from the project's files are a detected value, replaced by this
    // project's or the repository's value only
    const notices = [];
    const from = String(base || '').trim() || await defaultReleaseBase(project);
    // #579: never the workflow's `main` by habit: with no branch set nor detected, the person is told
    if (!from && wf.inputs?.base_branch && project.folder && fs.existsSync(path.join(project.folder, '.git'))) throw clientError(noBaseBranch(project));
    const own = releaseInputs(wf, project, name, from);
    // #588: production as origin has it now, so the run's first gate sees a production changed by hand
    // (best effort: offline, the Ship's own fetch says it)
    // #613: and the work branch as origin has it, so the run's remote_ahead and Ship gates see the team's merges
    if (own.production_branch && !simulated && project.folder) {
      const refs = [own.production_branch, own.base_branch].filter(Boolean).map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`);
      await git(['fetch', '--quiet', '--no-tags', 'origin', ...refs], project.folder, { timeout: 60e3, auth: true }).catch(() => null);
    }
    const computed = Object.keys(own).filter((k) => DETECTED_RELEASE_INPUTS.includes(k));
    const run = Object.fromEntries(Object.entries(own).filter(([k]) => !computed.includes(k)));
    const inputs = withProjectParams(ctx, { file: RELEASE_WORKFLOW, inputs: own, projectId: project.id, run, computed, notices });
    const started = await ctx.startWorkflowRun({ file: RELEASE_WORKFLOW, inputs, mock: !!simulated, projectId: project.id, notices });
    if (line && line.name === name && !!simulated === !!roadmaps.readRoadmap(ws.backlog, project.id).simulated) {
      roadmaps.takeRelease(ws.backlog, project.id, line.stage, started.runId);
    }
    return started;
  }

  // #253: every release run that starts (startRelease, a resume, the Run screen) takes back the mark of
  // the version the Roadmap draws it by (pendingName, '(no version)' too): a block the owner removed by
  // its version shows again for its new run. Called by startWorkflowRun (areas/runs.js); never throws.
  // `recover` (#607): a recovered run is that same run, not a new one.
  function releaseRunStarted(run, recover = null) {
    if (recover || !isReleaseRun(run) || !run.projectId) return;
    try {
      const project = projects.readProject(ctx.ws.projects, idOf(run.projectId));
      const name = pendingName(run, otherProduct(project, run.inputs?.product));
      if (!(roadmaps.readRoadmap(ctx.ws.backlog, project.id).removedReleases || []).includes(name)) return;
      roadmaps.updateRoadmap(ctx.ws.backlog, project.id, (r) => withReleaseVersionBack(r, name));
    } catch (e) { console.error('roadmap removed releases:', run.projectId, e.message); }
  }

  // The project's package.json script of that name (its command, truthy), else '' (#580: e2eLanesInput reads the command).
  function npmScript(folder, script) {
    const command = packageScript(`npm run ${script}`, folder);
    return typeof command === 'string' ? command : '';
  }

  const readSummary = (runId) => {
    try { return JSON.parse(fs.readFileSync(path.join(ctx.ws.runs, path.basename(String(runId)), 'summary.json'), 'utf8')); } catch { return null; }
  };

  // A release entry's run ended without shipping (#555: `line` is the entry): the entry is held (Hold)
  // or failed and a running roadmap pauses there, once (the owner is told).
  function holdLine(projectId, line, outcome, runId) {
    const was = roadmaps.readRoadmap(ctx.ws.backlog, projectId).state;
    const message = `Release ${line.name} was not shipped (${outcome === 'held' ? 'on hold' : `its run ${runId} failed`}): the stages after its cut line wait. Resume the run from its Ship gate, or press Resume here to check the release again.`;
    roadmaps.holdRelease(ctx.ws.backlog, projectId, line.id, outcome, message);
    if (was === 'running') ctx.notify({ kind: 'run', event: 'failed', title: 'Roadmap paused', body: message.slice(0, 180), target: { view: 'roadmap', projectId } }, { projectId });
  }

  // The discovery cards linked to an issue of the recorded release (found by its tag) become Released
  // (a card already released is left alone). A card that cannot be written is logged: it never
  // keeps the release from being settled.
  function markCards(projectId, tag) {
    try {
      const store = cardStore();
      const release = store && releases.readReleases(ctx.ws.releases, projectId).releases.find((r) => r.tag === tag);
      if (release) releases.releaseCards(store, ctx.ws.discovery, projectId, { version: release.version, issues: (release.issues || []).map((i) => i.number) });
    } catch (e) {
      console.error(`release ${tag}: discovery cards not marked Released:`, e.message);
    }
  }

  // #46: the history entry of another product's shipped release: its own issues (the version step's, with
  // the backlog's titles) and its release run, never what the main product's next release holds.
  function otherRelease(projectId, runId, summary, product) {
    const { release } = summary;
    const titles = new Map((backlog.readBacklog(ctx.ws.backlog, projectId)?.issues || []).map((i) => [i.number, i.title]));
    const issues = (summary.steps?.version?.output?.issues || []).map((n) => ({ number: n, title: titles.get(n) || '' }));
    return {
      product: product.id, version: release.tag, tag: release.tag, date: summary.finished_at || new Date().toISOString(), commit: release.commit, base: release.base,
      issues, runs: [runId], cost: Math.round((Number(summary.cost_usd) || 0) * 100) / 100,
      tests: releases.testResults(summary.steps),
      notes: releases.releaseNotes({ version: release.tag, issues, runs: [{ runId, cost: summary.cost_usd }] }),
    };
  }

  // What a release run that ended leaves (idempotent: the run's event and the roadmap's dispatcher
  // both call it). A real shipped run is recorded once in the project's history (by its tag), the
  // discovery cards linked to its issues are marked Released (`markCards`) and the cut line it was
  // started for becomes shipped; a run that did not ship holds its line (`holdLine`).
  // → 'shipped' | 'held' | 'failed' | null (no recorded end)
  function settleRelease(projectId, runId, summary = readSummary(runId)) {
    if (!summary) return null;
    const { ws } = ctx;
    // a real release that went out (it has its commit) is shipped whatever the run did next (a build
    // that failed after the push and the tag); a simulated one only when its run succeeded
    // #613: a version still waiting for its pull request (the run stopped during the wait) is not shipped
    const shipped = summary.release && !summary.release.waiting && (summary.release.commit || summary.status === 'success') ? summary.release : null;
    const outcome = shipped ? 'shipped' : summary.status === 'cancelled' ? 'held' : 'failed';
    const line = roadmaps.readRoadmap(ws.backlog, projectId).stages.find((s) => isRelease(s) && s.runId === runId);
    if (shipped && !summary.mock) {
      leaveSummary(runId, summary);
      recordShipped(projectId, runId, summary, line);
    }
    if (shipped && line && line.status !== 'shipped') {
      roadmaps.setRelease(ws.backlog, projectId, line.id, { status: 'shipped', shippedAt: summary.finished_at || new Date().toISOString() });
    } else if (!shipped && line?.status === 'running') {
      holdLine(projectId, line, outcome, runId);
    }
    return outcome;
  }

  // A real shipped release in the project's history, once (by its tag), and its discovery cards.
  function recordShipped(projectId, runId, summary, line) {
    const { ws } = ctx;
    const shipped = summary.release;
    if (!releases.readReleases(ws.releases, projectId).releases.some((r) => r.tag === shipped.tag)) {
      const project = projects.readProject(ws.projects, projectId);
      const other = otherProduct(project, summary.steps?.version?.output?.product || summary.inputs?.product);
      if (other) releases.recordRelease(ws.releases, projectId, otherRelease(projectId, runId, summary, other));
      else recordMain(project, runId, summary, line);
    }
    markCards(projectId, shipped.tag);
  }

  // The main release: what merged locally since the last one, its release run and the owner's notes.
  function recordMain(project, runId, summary, line) {
    const { ws } = ctx;
    const projectId = project.id;
    const shipped = summary.release;
    // the release run itself (it merged a fix) is added below, once, with its own cost
    const next = nextOf(project, projectRuns(project).filter((r) => r.runId !== runId));
    const titles = new Map((backlog.readBacklog(ws.backlog, projectId)?.issues || []).map((i) => [i.number, i.title]));
    const issues = new Map(next.issues.map((i) => [i.number, i]));
    for (const n of shipped.issues || []) if (!issues.has(n)) issues.set(n, { number: n, title: titles.get(n) || '' });
    const version = line?.name || String(summary.inputs?.version || '').trim() || shipped.tag;
    releases.recordRelease(ws.releases, projectId, {
      version, tag: shipped.tag, date: summary.finished_at || new Date().toISOString(), commit: shipped.commit, base: shipped.base,
      issues: [...issues.values()].sort((a, b) => a.number - b.number),
      runs: [...next.runs.map((r) => r.runId), runId],
      cost: Math.round((next.cost + (Number(summary.cost_usd) || 0)) * 100) / 100,
      tests: releases.testResults(summary.steps),
      // the owner's notes; generated ones are written again with the release's own name
      notes: next.generated ? releases.releaseNotes({ version, issues: [...issues.values()], runs: next.runs }) : next.notes,
    });
  }

  // A release run ended: its outcome is settled (the roadmap goes on, or pauses at the line) and the
  // project's commits not pushed are counted again (a Ship pushed them, maybe before it failed).
  async function afterRelease(run, ev) {
    if (!isReleaseRun(run) || !run.projectId || !ctx.ws) return;
    const outcome = settleRelease(run.projectId, run.runId, ev.summary);
    if (run.mock) return;
    const release = outcome === 'shipped' ? ev.summary.release : null;
    if (release) ctx.notify({ kind: 'run', event: 'succeeded', title: `Release ${release.tag} shipped`, body: `The local ${release.base} and the tag ${release.tag} are on origin.`, target: { view: 'releases', projectId: run.projectId } }, { projectId: run.projectId });
    if (release) await chainSdlcRelease(run, ev.summary, release);
    await ctx.refreshLocal(run.projectId, { fetch: false, base: release?.base || run.inputs?.base_branch || null });
  }

  // #312 a shipped release starts sdlc-release once per initiative of the documents' location whose `issues:` hold
  // one of its issues (releases.releaseItems, ChainModel.releaseThens), with its version; each shows on the Run screen
  // as started by this run's chain. The issues are the recorded release's (found by its tag, like markCards: the
  // pushed commits' list is empty when the base was already on origin), the run's own as a fallback. A Hold or a run
  // that failed (red release CI, a build failing after the tag) starts nothing; one that cannot start is told to the owner.
  async function chainSdlcRelease(run, summary, release) {
    const version = String(summary?.steps?.version?.output?.version || release.tag || '').trim();
    let thens = [];
    let project = null;
    try {
      project = projects.readProject(ctx.ws.projects, idOf(run.projectId));
      const recorded = releases.readReleases(ctx.ws.releases, run.projectId).releases.find((r) => r.tag === release.tag);
      const issues = [...new Set([...(recorded?.issues || []).map((i) => i?.number ?? i), ...(release.issues || [])])];
      const loc = docsLocation(ctx.ws.projects, project);
      const items = loc.missing ? [] : releases.releaseItems(loc.repo || project.folder, { issues, version, folder: loc.folder });
      thens = ChainModel.releaseThens({ status: summary?.status, version, items });
    } catch (e) {
      console.warn(`Release ${release.tag}: no sdlc-release chained: ${e.message}`);
      return;
    }
    for (const then of thens) {
      try {
        // #579: the release's base, else the branch the project works on; neither: not started, and told
        const base = release.base || run.inputs?.base_branch || await projectBaseBranch(project);
        if (!base) throw new Error(noBaseBranch(project));
        await ctx.startWorkflowRun({
          file: then.workflow, mock: false, projectId: run.projectId,
          inputs: { project_path: project.folder, base_branch: base, ...then.inputs },
          from: { run_id: run.runId, workflow: run.workflow || 'release' },
          notices: [{ level: 'info', message: `Started by the chain of run ${run.runId} (release ${release.tag}): records the release of ${then.inputs.item}.` }],
        });
      } catch (e) {
        console.warn(`Release ${release.tag}: sdlc-release for ${then.inputs.item} not started: ${e.message}`);
        // told like a paused chain (chain.js pause): the item stays Building until the owner starts it
        const message = `Release ${release.tag}: sdlc-release for ${then.inputs.item} was not started (${e.message}). Start it from the Workflows screen with item ${then.inputs.item} and version ${version}.`;
        ctx.notify({ kind: 'run', event: 'failed', title: `sdlc-release not started: ${then.inputs.item}`, body: message.slice(0, 180), target: { runId: run.runId, workflow: run.workflow || 'release' } }, { projectId: run.projectId });
      }
    }
  }

  // #285: a ci run that applied a release-flow template ended with its pull request merged: the project's release
  // flow becomes the template's (its release entry's variant, which flowOf and the Releases screen read).
  async function afterFlowSwitch(run, ev) {
    const flow = String(run?.inputs?.template || '');
    if (path.basename(String(run?.file || '')) !== CI_WORKFLOW || !flow || run.mock || !run.projectId || !ctx.ws) return;
    if (ev?.summary?.status !== 'success' || !RELEASE_FLOWS.includes(flow)) return;
    // the release gate's merge action, or a merge by hand on the platform that the merge step's PR monitor saw
    if (!roadmaps.mergedPullRequest(path.join(ctx.ws.runs, idOf(run.runId)), { monitored: true })) return;
    const id = idOf(run.projectId);
    const project = projects.readProject(ctx.ws.projects, id);
    projects.updateProject(ctx.ws.projects, id, { workflows: projectAfterFlowSwitch(project, flow).workflows });
    ctx.notify({ kind: 'run', event: 'succeeded', title: 'Release flow changed', body: `The project's release flow is now ${flow}.`, target: { view: 'releases', projectId: run.projectId } }, { projectId: run.projectId });
  }

  // #286: the project's release process, from its folder only (no platform read, no fetch, nothing written)
  async function releaseAnalysis({ projectId }) {
    const id = idOf(projectId);
    const project = projects.readProject(ctx.ws.projects, id);
    const analysis = await analyzeReleaseProcess(project.folder);
    // a finding already Applied carries its open issue (`filed`), so the card offers no second Apply after a restart
    const findings = analysis.findings.map((f) => {
      const issue = openSuggestionIssue(id, f.suggestion.title);
      return issue ? { ...f, filed: { number: issue.number, url: issue.url || null, local: !!issue.local } } : f;
    });
    return { ...analysis, findings };
  }

  // #286: the open issue of the backlog (synced and local, backlog.readBacklog) titled `title`, or null: an Apply
  // already filed it, so Apply answers it instead of filing a duplicate. #580: found by its title, the type:ci one
  // first: a repository without `type:` labels gets it unlabelled
  function openSuggestionIssue(id, title) {
    const label = IssueTypes.typeLabel('ci');
    const open = (backlog.readBacklog(ctx.ws.backlog, id)?.issues || [])
      .filter((i) => i.title === title && String(i.state || 'open').toLowerCase() !== 'closed');
    return open.find((i) => localBacklog.labelsOf(i.labels).some((l) => l.name === label)) || open[0] || null;
  }

  // #286: the owner's Apply on a finding (`finding`, its id) or a "change flow" (`flow`, a RELEASE_FLOWS flow): one
  // issue labelled type:ci in the project's backlog, for the ci workflow (#285) to run → { issue }. An unknown finding
  // or flow is the client's error, before anything is filed.
  async function applyReleaseSuggestion({ projectId, finding = null, flow = null }) {
    const id = idOf(projectId);
    const project = projects.readProject(ctx.ws.projects, id);
    const platformId = projectPlatform(project)?.id || backlog.DEFAULT_PLATFORM;
    let title;
    let body;
    if (flow) {
      if (!RELEASE_FLOWS.includes(String(flow))) throw clientError(`Unknown release flow "${flow}" (one of ${RELEASE_FLOWS.join(', ')}).`);
      const s = flowSuggestion(String(flow));
      title = s.title;
      body = `${s.body}\n\n${templateText(String(flow), platformId)}`;
    } else {
      const found = (await analyzeReleaseProcess(project.folder)).findings.find((f) => f.id === finding);
      if (!found) throw clientError(`Unknown release process finding "${finding}": analyse the project again.`);
      ({ title, body } = found.suggestion);
      body = `${body}\n\nFound by Craftorio's release process analysis (${found.id}): ${found.title}.`;
    }
    const label = IssueTypes.typeLabel('ci');
    // Apply twice (a second click, the card reopened): the issue already filed, no duplicate
    const already = openSuggestionIssue(id, title);
    if (already) return { issue: already };
    const synced = backlog.readBacklog(ctx.ws.backlog, id);
    const repo = synced?.repo || project.repo || null;
    // #35: no repository, a local issue (simulated or not: nothing leaves the machine)
    if (!repo) {
      const taken = (synced?.issues || []).map((i) => i.number);
      return { issue: localBacklog.createLocalIssue(ctx.ws.backlog, id, { title, body, labels: [label], taken }) };
    }
    const platform = synced?.platform || platformId;
    const exec = simulation.simulationOnly() ? simulatedExec({ backlogDir: ctx.ws.backlog, projectId: id, platform, repo }) : backlog.execCli;
    // #580: type:ci only on a repository that already uses `type:` labels (one that reads none: as before)
    const names = await backlog.repoLabels({ platform, repo, exec });
    const typed = !names || IssueTypes.usesTypeLabels(names);
    const known = typed ? await ensureLabel({ platform, repo, label: IssueTypes.labelOf('ci'), exec, known: names || undefined, optional: true }) : names;
    const labels = typed && (!known || known.includes(label)) ? [label] : [];
    const file = path.join(ctx.ws.cache || path.join(path.dirname(ctx.ws.releases), 'cache'), 'release-suggestions', `${id}-${Date.now()}.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    const command = backlog.issueCreateCommand({ platform, repo, title, labels, file, text: body });
    const { url, number } = localBacklog.filedIssue(await exec(command.cli, command.args), command);
    if (!number) throw new Error(`The ci issue "${title}" may have been filed, but its number could not be read: sync the backlog before applying again.`);
    const filed =(backlog.readBacklog(ctx.ws.backlog, id)?.issues || []).find((i) => i.number === number);
    return { issue: filed || { number, title, body, labels, url } };
  }

  // A roadmap reached a cut line (#260, roadmaps.advance `release`): its release run starts once
  // (the stages after the line wait for it). A run that ended without shipping pauses the roadmap
  // at the line (its end usually did already: `afterRelease`; here for a run that ended while the
  // app was closed, or died without a summary); a line already held or failed means the owner
  // pressed Resume: the release is checked again. → true when the roadmap changed (dispatch again).
  async function roadmapRelease(projectId, roadmap, { id, name }) {
    const { ws } = ctx;
    // #555: `id` is the release entry's
    const line = roadmaps.findStage(roadmap, id);
    if (!isRelease(line)) return false;
    if (line.runId && (ctx.active.has(line.runId) || ctx.runAlive(line.runId))) return false;
    if (line.runId && line.status === 'running') {
      const outcome = settleRelease(projectId, line.runId);
      if (outcome === 'shipped') return true;
      if (!outcome) holdLine(projectId, line, 'failed', line.runId);
      return false;
    }
    const mock = !!roadmap.simulated;
    if (ctx.slotProblem({ mock, projectId })) return false;
    try {
      // (startRelease records the run on the line)
      await startRelease({ projectId, version: name, simulated: mock });
    } catch (e) {
      const message = `Could not start the release run of ${name}: ${e.message}`;
      roadmaps.updateRoadmap(ws.backlog, projectId, (r) => ({ ...r, state: 'paused', pausedBy: null, error: message }));
      ctx.notify({ kind: 'run', event: 'failed', title: 'Roadmap paused', body: message.slice(0, 180), target: { view: 'roadmap', projectId } }, { projectId });
    }
    return false;
  }

  /** The Backlog's issues with the ones a release shipped marked Released (`released`: the first version that shipped them). */
  function markReleasedIssues(projectId, issues) {
    // newest first, so the oldest release that shipped an issue is the one it keeps
    const shipped = [...releases.readReleases(ctx.ws.releases, idOf(projectId)).releases].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    return shipped.reduce((list, r) => releases.markReleased({ issues: list }, { version: r.version, issues: (r.issues || []).map((i) => i.number) }).issues, issues);
  }

  return {
    afterFlowSwitch,
    afterRelease,
    applyReleaseSuggestion,
    holdCandidate,
    isReleaseRun,
    listReleases,
    markReleasedIssues,
    promoteRelease,
    readReleaseSummary,
    recordPushCandidate,
    releaseAnalysis,
    releaseRunStarted,
    releasesOverview,
    releaseTrain,
    roadmapRelease,
    roadmapReleases,
    saveReleaseNotes,
    startRelease,
  };
};
