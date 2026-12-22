'use strict';

// #686: the next release of a team that works by pull request. A successful run whose PR merged counts like a Local
// merge (unless a release tag already holds its merge), the base's commits since the last tag that close or name an
// issue add it with no run, and an unsynced backlog's issues take their type from the platform's labels (else from
// the commit's type), so the notes' sections and the suggested version follow them.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const releases = require('../../domains/releases/releases');
const { issueFacts } = require('../../domains/releases/release-overview');
const { suggestVersion } = require('@craftorio/shared/release-version');

const history = { releases: [{ version: 'v0.2.0', tag: 'v0.2.0', date: '2026-12-10T10:00:00.000Z', status: 'shipped' }], next: { notes: '' } };
const run = (o) => ({ status: 'success', startedAt: '2026-12-11T20:00:00.000Z', finishedAt: '2026-12-11T21:00:00.000Z', ...o });
const runs = [
  run({ runId: 'local-56', localMerge: { commit: 'l56' }, issues: [{ number: 56, title: 'Local work' }] }),
  run({ runId: 'pr-57', localMerge: null, pr: { number: 64, state: 'merged', mergedCommit: 'm57' }, issues: [{ number: 57, title: 'Merged by its PR' }] }),
  // its PR merged before the last release: v0.2.0 holds it
  run({ runId: 'pr-40', localMerge: null, pr: { number: 41, state: 'merged', mergedCommit: 'm40' }, issues: [{ number: 40, title: 'Shipped already' }] }),
  // a PR still open is not in the release
  run({ runId: 'pr-59', localMerge: null, pr: { number: 65, state: 'open' }, issues: [{ number: 59, title: 'Waiting for review' }] }),
];
const released = { m57: null, m40: 'v0.2.0' };

test('#686 a history with Local and PR runs lists both; a PR already in a tag or still open is left out', () => {
  const next = releases.nextRelease({ history, runs, released });
  assert.deepEqual(next.issues.map((i) => i.number), [56, 57]);
  assert.deepEqual(next.runs.map((r) => r.runId), ['local-56', 'pr-57']);
});

test('#686 a merged PR not read in the tags yet counts by its date, like a Local run', () => {
  const next = releases.nextRelease({ history, runs: [runs[1], run({ runId: 'pr-old', finishedAt: '2026-12-01T00:00:00.000Z', localMerge: null, pr: { number: 9, state: 'merged', mergedCommit: 'm9' }, issues: [{ number: 8, title: 'old' }] })] });
  assert.deepEqual(next.issues.map((i) => i.number), [57]);
});

test('#686 the base\'s commits since the last tag add the issues they close or name, never a run\'s PR number', () => {
  const commits = [
    { sha: 'c1', subject: 'fix(api): keep the session (#64)', message: 'fix(api): keep the session (#64)\n\nCloses #57', issues: [57, 64] },
    { sha: 'c2', subject: 'feat(theme): dark mode (#71)', message: 'feat(theme): dark mode (#71)', issues: [71] },
  ];
  const next = releases.nextRelease({ history, runs, released, commits });
  assert.deepEqual(next.issues.map((i) => i.number), [56, 57, 71], '#64 is the PR of run pr-57, not an issue');
  assert.equal(next.issues.find((i) => i.number === 71).title, 'dark mode', 'the commit\'s subject stands in for its title');
});

test('#686 an unsynced project still groups by label: the platform\'s labels, else the commit\'s type', () => {
  const commits = [{ sha: 'c2', subject: 'feat(theme): dark mode (#71)', message: 'feat(theme): dark mode (#71)', issues: [71] }];
  const next = releases.nextRelease({ history, runs, released, commits, issues: [], platformLabels: { 56: ['enhancement'], 57: [{ name: 'bug' }].map((l) => l.name) } });
  const byNumber = Object.fromEntries(next.issues.map((i) => [i.number, i]));
  assert.deepEqual(byNumber[56].labels, ['enhancement']);
  assert.deepEqual(byNumber[57].labels, ['bug']);
  assert.deepEqual(byNumber[71].labels, ['type:feat']);
  assert.deepEqual(next.issues.map((i) => issueFacts(i).kind), ['enhancement', 'bug', 'enhancement']);
  // the notes' sections and the suggested version follow them
  assert.match(next.notes, /## Features\n- #56 Local work\n- #71 dark mode\n\n## Fixes\n- #57 Merged by its PR/);
  const s = suggestVersion({ last: 'v0.2.0', issues: next.issues });
  assert.equal(s.version, 'v0.3.0');
  assert.deepEqual([s.counts.enhancement, s.counts.bug], [2, 1]);
});

test('#686 a synced backlog\'s labels win over the platform\'s', () => {
  const next = releases.nextRelease({ history, runs, released, issues: [{ number: 57, title: 'From the backlog', labels: ['enhancement'] }], platformLabels: { 57: ['bug'] } });
  assert.deepEqual(next.issues.find((i) => i.number === 57).labels, ['enhancement']);
});

// ---------- the service: the commits of the project's base read from git, the platform's labels from its cache ----------

const emptyConfig = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gitcfg-')), 'config');
fs.writeFileSync(emptyConfig, '');
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
});
const git = (cwd, ...args) => execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

function project(t, { repo = '' } = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'next-686-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const ws = Object.fromEntries(['releases', 'backlog', 'runs', 'projects', 'discovery', 'cache'].map((d) => [d, path.join(root, d)]));
  for (const d of Object.values(ws)) fs.mkdirSync(d, { recursive: true });
  const folder = path.join(root, 'repo');
  fs.mkdirSync(folder);
  git(folder, 'init', '-q');
  fs.writeFileSync(path.join(folder, 'a.txt'), '1\n');
  git(folder, 'add', '-A');
  git(folder, 'commit', '-q', '-m', 'base');
  git(folder, 'tag', 'v0.2.0');
  fs.writeFileSync(path.join(folder, 'a.txt'), '2\n');
  git(folder, 'commit', '-q', '-am', 'fix(api): keep the session (#66)', '-m', 'Closes #61');
  fs.writeFileSync(path.join(ws.projects, 'p1.json'), JSON.stringify({ name: 'demo', folder, baseBranch: 'main', ...(repo ? { repo } : {}) }));
  fs.writeFileSync(path.join(ws.releases, 'p1.json'), JSON.stringify(history));
  const asked = [];
  // the platform's boundary (gh api): issue #61 is a bug there, #66 answers nothing
  const readPrJson = async (cli, args) => {
    asked.push(args.at(-1));
    if (/issues\/61$/.test(args.at(-1))) return { labels: [{ name: 'bug' }] };
    if (/releases/.test(args.at(-1))) return [];
    throw new Error('not found');
  };
  const ctx = { ws, active: new Map(), refreshLocal: async () => {}, notify: () => {}, startWorkflowRun: async () => ({ runId: 'x' }), host: { readPrJson } };
  return { svc: require('../../service/areas/releases')(ctx), asked };
}

test('#686 the Releases screen\'s next release holds the issues closed or named on the base since the last tag', (t) => {
  const { svc } = project(t);
  const next = svc.listReleases({ projectId: 'p1' }).next;
  assert.deepEqual(next.issues.map((i) => i.number), [61, 66], 'the closed issue and the one its subject names');
  assert.deepEqual(next.issues.find((i) => i.number === 61).labels, ['type:fix']);
});

test('#686 an unsynced backlog: the next release\'s issues read their labels from the platform once', async (t) => {
  const { svc, asked } = project(t, { repo: 'https://github.com/o/demo' });
  const overview = await svc.releasesOverview({ projectId: 'p1' });
  assert.ok(overview);
  const next = svc.listReleases({ projectId: 'p1' }).next;
  assert.deepEqual(next.issues.find((i) => i.number === 61).labels, ['bug'], 'the platform\'s label over the commit\'s type');
  assert.deepEqual(next.issues.find((i) => i.number === 66).labels, ['type:fix'], 'not answered: the commit\'s type');
  const reads = asked.filter((a) => /issues/.test(a)).length;
  await svc.releasesOverview({ projectId: 'p1' });
  assert.equal(asked.filter((a) => /issues\/61$/.test(a)).length, 1, '#61 is read once');
  assert.ok(asked.filter((a) => /issues/.test(a)).length > reads, '#66, not answered, is asked again');
});
