'use strict';

// #685: a release of a project that declares no `products` is a single product: its root CHANGELOG.md
// (when it exists) gets the version's section, its `## [Unreleased]` section renamed to it with the merged
// issues added once; a project with no CHANGELOG.md gets none; a product release is written as before.
// The release_notes step (packages/engine/domains/releases/release-steps.js) runs in a scratch git
// repository, with the real version and notes writers.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const releases = require('../../domains/releases/releases');
const { methods } = require('../../domains/releases/release-steps');

const emptyConfig = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gitcfg-')), 'config');
fs.writeFileSync(emptyConfig, '');
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
});
const git = (cwd, ...args) => execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

const HEADER = '# Changelog\n\nThe docs portal reads the `## [x.y.z] - date` headings.\n\n';
const OLD = '## [0.2.0] - 2026-11-01\n\n### Features\n\n- First screens (#40)\n';
const UNRELEASED = '## [Unreleased]\n\n### Fixes\n\n- Keep the session after a reload (#57)\n\n';

function write(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
}
function commit(dir, message, files = {}) { write(dir, files); git(dir, 'add', '-A'); git(dir, 'commit', '-q', ...message.split('\n\n').flatMap((p) => ['-m', p])); }

// v0.2.0 tagged, then a PR that wrote its own Unreleased line (#57) and one that did not (#58)
function repo(t, { changelog = true, manifest = '' } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'notes-685-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  git(dir, 'init', '-q');
  commit(dir, 'base', {
    'package.json': '{"name":"demo","version":"0.2.0"}\n',
    ...(changelog ? { 'CHANGELOG.md': HEADER + OLD } : {}),
    ...(manifest ? { '.craftorio/project.yaml': manifest } : {}),
  });
  git(dir, 'tag', 'v0.2.0');
  commit(dir, 'fix(session): keep the session after a reload (#57)\n\nCloses #57', changelog ? { 'CHANGELOG.md': HEADER + UNRELEASED + OLD, 'a.js': '1\n' } : { 'a.js': '1\n' });
  commit(dir, 'feat(theme): dark mode (#58)\n\nCloses #58', { 'b.js': '1\n' });
  git(dir, 'checkout', '-q', '--detach');
  return dir;
}

function fakeRun(dir, steps) {
  const logs = [];
  return {
    ...methods,
    logs,
    ctx: { steps },
    worktree: dir,
    machine: {
      simulated: false,
      writeReleaseNotes: (o) => releases.writeReleaseNotes({ ...o, mock: false }),
    },
    emitEvent: (_kind, e) => logs.push(e),
  };
}

const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8');
const count = (text, needle) => String(text).split(needle).length - 1;

test('#685 no products + a CHANGELOG with Unreleased: the Unreleased section becomes the version\'s, the merged issues added once', async (t) => {
  const dir = repo(t);
  const branch = 'release-v0.3.0';
  const version = await releases.writeReleaseVersion({ dir, version: 'v0.3.0', branch });
  assert.equal(version.written, true, version.reason);
  const run = fakeRun(dir, { version: { output: { kind: 'release_version', status: 'written', version: 'v0.3.0', ...version } } });

  const out = await run.runReleaseNotesStep({ id: 'notes', dir, branch, titles: '#57 Keep the session after a reload\n#58 Dark mode\n' });

  assert.equal(out.status, 'written', out.message);
  assert.deepEqual(out.files, ['CHANGELOG.md']);
  assert.match(out.notes, /## \[0\.3\.0\] - \d{4}-\d{2}-\d{2}/, 'the Ship gate shows the section');
  const text = read(dir, 'CHANGELOG.md');
  assert.match(text, /^## \[0\.3\.0\] - \d{4}-\d{2}-\d{2}$/m);
  assert.doesNotMatch(text, /\[Unreleased\]/, 'the Unreleased section is renamed, not left behind');
  assert.equal(count(text, '#57'), 1, 'an Unreleased item is kept once, never duplicated');
  assert.equal(count(text, '#58'), 1, 'a merged issue with no line gets one');
  assert.ok(text.indexOf('## [0.3.0]') < text.indexOf('## [0.2.0]'), 'the newest section first');
  assert.ok(text.startsWith(HEADER), 'the header is kept');
  assert.equal(git(dir, 'status', '--porcelain'), '', 'committed on the run\'s branch');
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), branch);
});

test('#685 no products and no CHANGELOG.md: none is created, and the step says so', async (t) => {
  const dir = repo(t, { changelog: false });
  const branch = 'release-v0.3.0';
  const version = await releases.writeReleaseVersion({ dir, version: 'v0.3.0', branch });
  const run = fakeRun(dir, { version: { output: { kind: 'release_version', status: 'written', version: 'v0.3.0', ...version } } });

  const out = await run.runReleaseNotesStep({ id: 'notes', dir, branch });

  assert.equal(fs.existsSync(path.join(dir, 'CHANGELOG.md')), false, 'no changelog is created');
  assert.equal(out.written, false);
  assert.match(out.message, /no CHANGELOG\.md/i, 'the Ship gate says the project has no changelog');
});

test('#685 a product release still writes its product\'s changelog', async (t) => {
  const dir = repo(t, { manifest: 'products:\n  - id: app\n    folder: .\n    tag_prefix: v\n    version_command: node v.js\n' });
  const branch = 'release-v0.3.0';
  const output = { kind: 'release_version', status: 'written', product: 'app', from: '0.2.0', to: '0.3.0', version: 'v0.3.0', previous_version: 'v0.2.0', merged: [{ number: 58, title: 'dark mode' }], changesets: [] };
  const run = fakeRun(dir, { version: { output } });

  const out = await run.runReleaseNotesStep({ id: 'notes', dir, branch });

  assert.equal(out.status, 'written', out.message);
  assert.match(read(dir, 'CHANGELOG.md'), /^## \[0\.3\.0\] - /m);
});

test('#685 the notes the owner saved on the Releases screen are the section written, the Unreleased items kept', async (t) => {
  const dir = repo(t);
  const branch = 'release-v0.3.0';
  const version = await releases.writeReleaseVersion({ dir, version: 'v0.3.0', branch });
  const run = fakeRun(dir, { version: { output: { kind: 'release_version', status: 'written', version: 'v0.3.0', ...version } } });
  const saved = '# v0.3.0\n\n## Features\n- #58 Dark mode, as the owner words it\n\n6 runs, $1.20.';

  const out = await run.runReleaseNotesStep({ id: 'notes', dir, branch, owner_notes: saved });

  assert.equal(out.status, 'written', out.message);
  const text = read(dir, 'CHANGELOG.md');
  assert.match(text, /^### Features\n- #58 Dark mode, as the owner words it$/m);
  assert.equal(count(text, '#58'), 1, 'the draft\'s line of #58 is not added beside the owner\'s');
  assert.equal(count(text, '#57'), 1, 'the Unreleased item stays');
  assert.doesNotMatch(text, /6 runs|^# v0\.3\.0/m, 'the screen\'s title and cost line are not changelog lines');
});

// releases:summary of a shipped release whose suites were green at once (no review turn wrote release-summary.md)
function service(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'summary-685-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const ws = Object.fromEntries(['releases', 'backlog', 'runs', 'projects', 'discovery'].map((d) => [d, path.join(root, d)]));
  for (const d of Object.values(ws)) fs.mkdirSync(d, { recursive: true });
  fs.mkdirSync(path.join(root, 'repo'));
  fs.writeFileSync(path.join(ws.projects, 'p1.json'), JSON.stringify({ name: 'demo', folder: path.join(root, 'repo') }));
  fs.writeFileSync(path.join(ws.releases, 'p1.json'), JSON.stringify({ releases: [], next: { notes: '' } }));
  const ctx = { ws, active: new Map(), refreshLocal: async () => {}, notify: () => {}, startWorkflowRun: async () => ({ runId: 'x' }) };
  return { ws, svc: require('../../service/areas/releases')(ctx) };
}
const shippedSteps = {
  version: { output: { kind: 'release_version', version: 'v0.3.0' } },
  notes: { output: { kind: 'release_notes', status: 'written', notes: 'Release notes, written to CHANGELOG.md:\n\n## [0.3.0] - 2026-12-11\n\n- Dark mode (#58).' } },
  unit: { output: { kind: 'suite', status: 'passed', passed: 41, failed: 0 } },
};

test('#685 a shipped release run with no review leaves a summary: releases:summary answers it', async (t) => {
  const { ws, svc } = service(t);
  await svc.afterRelease(
    { file: 'release.yaml', workflow: 'release', projectId: 'p1', runId: 'run-ship', mock: false, inputs: { version: 'v0.3.0' } },
    { summary: { status: 'success', mock: false, finished_at: '2026-12-11T10:00:00.000Z', inputs: { version: 'v0.3.0' }, steps: shippedSteps, release: { tag: 'v0.3.0', base: 'main', commit: 'abc1234' } } },
  );
  assert.ok(fs.existsSync(path.join(ws.runs, 'run-ship', 'release-summary.md')));
  const { text, runId } = svc.readReleaseSummary({ projectId: 'p1', version: 'v0.3.0' });
  assert.equal(runId, 'run-ship');
  assert.match(text, /v0\.3\.0 shipped/);
  assert.match(text, /Unit: passed \(41 passed\)/);
  assert.match(text, /## \[0\.3\.0\] - 2026-12-11/);
});

test('#685 a release shipped before, with no summary file: releases:summary makes it from its run', (t) => {
  const { ws, svc } = service(t);
  fs.writeFileSync(path.join(ws.releases, 'p1.json'), JSON.stringify({ releases: [{ version: 'v0.3.0', tag: 'v0.3.0', date: '2026-12-11T10:00:00.000Z', issues: [], runs: ['run-old'], status: 'shipped' }], next: { notes: '' } }));
  fs.mkdirSync(path.join(ws.runs, 'run-old'));
  fs.writeFileSync(path.join(ws.runs, 'run-old', 'summary.json'), JSON.stringify({ status: 'success', steps: shippedSteps }));
  assert.match(svc.readReleaseSummary({ projectId: 'p1', version: 'v0.3.0' }).text, /Dark mode \(#58\)/);
});

test('#685 the made summary says the run\'s own rounds and fixes: a fix whose review failed is not "no fix needed"', () => {
  const { releaseRunSummary } = require('../../domains/releases/release-summary');
  const once = releaseRunSummary({ tag: 'v0.3.0', steps: { ...shippedSteps, unit: { ...shippedSteps.unit, visits: 1 } } });
  assert.match(once, /every suite passed at its first round/);
  const fixed = releaseRunSummary({ tag: 'v0.3.0', steps: { ...shippedSteps, unit: { ...shippedSteps.unit, visits: 2 }, fix: { visits: 1, output: null }, review: { visits: 1, output: null } } });
  assert.doesNotMatch(fixed, /first round|no fix/);
  assert.match(fixed, /v0\.3\.0 shipped after 2 rounds of its suites and 1 fix turn;/);
});
