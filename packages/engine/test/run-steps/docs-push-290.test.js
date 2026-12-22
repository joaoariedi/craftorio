// #290: the push of the documents repository after sdlc-record's merge, when the project's setting
// (Project Settings › Documents, docs.push) is on and the documents live in an external repository.
// Acceptance tests written before the code, on real temp git repositories (a bare one as origin).
//
// The interface these tests assume (loaded inside each test: none of it exists yet):
// - packages/engine/engine/docs-push.js (new):
//   - safeContentFindings(repoDir, files) → [{ file, line, rule }], `files` repository-relative with `/`, `line`
//     1-based, `rule` one of 'home-folder' (a /home/<user>/ or /Users/<user>/ path), 'windows-user'
//     (<drive>:\Users\<user>\), 'token' (a token-shaped string: the shapes of engine/redact-baseline.js). The same
//     check the portal's site build runs before publishing; [] for clean files.
//   - pushDocs(repoDir, { base, files, push }) → Promise<{ kind: 'push_docs', status, pushed, findings, reason,
//     message }>, never throws, never forces (`git push origin <base>`, no --force):
//       push false → status 'waiting', nothing pushed, the message says the commit waits for the owner's push;
//       a finding of the content check → status 'blocked', nothing pushed, `findings` listed and the message names
//         the file (and line). The check covers `files` and every file changed by the commits of <base> origin
//         does not have yet, read from those commits (the base may not be checked out in repoDir), and #796 every
//         line those commits add (docs-publish-history-796.test.js);
//       a push the remote refuses ([remote rejected], e.g. a pre-receive hook) → status 'rejected', `reason` the
//         remote's words, never described as a non-fast-forward;
//       a non-fast-forward (origin ahead) → status 'rejected', pushed false, `reason` says why, the commit kept local;
//       no remote reachable / no credentials → status 'failed', pushed false, `reason` says why;
//       else status 'pushed', pushed true.
// - machine-steps.js `type: push_docs` (runPushDocsStep(step), sdlc-record.yaml's step after the record's
//   `merge: local`): `push` a template (sdlc-record: `{{ inputs.docs_push }}`, 'yes' | 'no'); the repository is
//   the run's worktree.repo (the documents repository), the base worktree.base, the files the record step's output
//   lists (ctx.steps[step.from || 'record'].output.files). Nothing is pushed when inputs.docs_repo is empty (the
//   documents in the product repository: the product is never pushed) or the run merged nothing. Output: pushDocs's;
//   a `log` event (kind 'push_docs') carries its message. Never fails the run.
// - sdlc-record.yaml: input docs_push (enum yes / no, default no), a step of type push_docs that the record's
//   merged transition goes to, whose transitions never fail the run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { makeRepo } = require('../repo-workflow-fixtures-485');

const root = path.join(__dirname, '..', '..', '..', '..');
const load = () => require('../../engine/docs-push');
const FILE = 'intents/2026-12-03-demo/test.md';
// built from parts: this file holds no home path and no token-shaped string itself
const HOME_PATH = ['', 'home', 'alice', 'work', 'notes.txt'].join('/');
const WIN_PATH = ['C:', 'Users', 'alice', 'Desktop', 'shot.png'].join('\\');
const TOKEN = `gh${'p'}_${'a1B2c3D4e5'.repeat(4)}`;

function bare(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-290-origin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', '--bare', '--initial-branch=main', dir]);
  return dir;
}
const remoteHead = (dir) => execFileSync('git', ['--git-dir', dir, 'rev-parse', 'main']).toString().trim();

// a documents repository with origin (a bare repository) holding its first commit, then one local commit (the
// record, merged into the local main) touching FILE with `text`
function docsRepo(t, text = '# Test\n\nThe evidence.\n') {
  const r = makeRepo(t, { [FILE]: '# Test\n' });
  const origin = bare(t);
  r.git('remote', 'add', 'origin', origin);
  r.git('push', '-q', 'origin', 'main');
  r.write({ [FILE]: text });
  const commit = r.commit('docs(2026-12-03-demo): record run r1');
  return { ...r, origin, commit, commitAll: r.commit };
}

// ---- the content check --------------------------------------------------------------------------------

test('#290 safeContentFindings: a home-folder path, a Windows user path and a token-shaped string each found with file and line', (t) => {
  const r = makeRepo(t, { [FILE]: `# Test\n\nLog at ${HOME_PATH}\nShot ${WIN_PATH}\nKey ${TOKEN}\n`, 'intents/clean.md': '# Clean\n\nNothing here.\n' });
  const found = load().safeContentFindings(r.dir, [FILE, 'intents/clean.md']).map((f) => `${f.file}:${f.line}:${f.rule}`).sort();
  assert.deepEqual(found, [`${FILE}:3:home-folder`, `${FILE}:4:windows-user`, `${FILE}:5:token`]);
});

test('#290 safeContentFindings: a clean file finds nothing', (t) => {
  const r = makeRepo(t, { [FILE]: '# Test\n\n| Run | Unit |\n|---|---|\n| r1 | 120 passed |\n\nSee docs/work/x/plan.md and https://github.com/o/r/issues/12.\n' });
  assert.deepEqual(load().safeContentFindings(r.dir, [FILE]), []);
});

test('#290 safeContentFindings: "Bearer" in prose is no token; a Bearer value with a digit is', (t) => {
  const bearer = ['Bear', 'er ', 'k3yV4lu3', 'Zq9Xw2'].join('');
  const r = makeRepo(t, { [FILE]: `# Test\n\nThe API uses Bearer authentication over HTTPS.\nAuthorization: ${bearer}\n` });
  const found = load().safeContentFindings(r.dir, [FILE]).map((f) => `${f.line}:${f.rule}`);
  assert.deepEqual(found, ['4:token']);
});

// ---- pushDocs -----------------------------------------------------------------------------------------

test('#290 pushDocs with push on pushes the documents repository\'s base to origin', async (t) => {
  const r = docsRepo(t);
  const out = await load().pushDocs(r.dir, { base: 'main', files: [FILE], push: true });
  assert.deepEqual([out.status, out.pushed, remoteHead(r.origin)], ['pushed', true, r.commit], out.message);
});

test('#290 pushDocs with push off pushes nothing and says the commit waits for the owner\'s push', async (t) => {
  const r = docsRepo(t);
  const before = remoteHead(r.origin);
  const out = await load().pushDocs(r.dir, { base: 'main', files: [FILE], push: false });
  assert.deepEqual([out.status, out.pushed, remoteHead(r.origin) === before, /waiting/i.test(String(out.message))], ['waiting', false, true, true], out.message);
});

test('#290 pushDocs: a rejected push (origin ahead) is never forced, keeps the commit local and says why', async (t) => {
  const r = docsRepo(t);
  // origin gets another commit first: the local main is no fast-forward of it
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-290-other-'));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  const g = (...a) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@o', ...a], { cwd: other, stdio: ['ignore', 'pipe', 'pipe'] });
  g('clone', '-q', r.origin, '.');
  fs.writeFileSync(path.join(other, 'OTHER.md'), 'someone else\n');
  g('add', '-A');
  g('commit', '-q', '-m', 'other');
  g('push', '-q', 'origin', 'main');
  const theirs = remoteHead(r.origin);
  let threw = false;
  let out = null;
  try { out = await load().pushDocs(r.dir, { base: 'main', files: [FILE], push: true }); } catch { threw = true; }
  assert.deepEqual([threw, out?.status, out?.pushed, remoteHead(r.origin), r.head(), !!String(out?.reason || '').trim()],
    [false, 'rejected', false, theirs, r.commit, true], out?.message);
});

test('#290 pushDocs: an unreachable origin fails nothing, keeps the commit and says why', async (t) => {
  const r = docsRepo(t);
  r.git('remote', 'set-url', 'origin', path.join(os.tmpdir(), 'docs-290-no-such-origin', 'nope.git'));
  let threw = false;
  let out = null;
  try { out = await load().pushDocs(r.dir, { base: 'main', files: [FILE], push: true }); } catch { threw = true; }
  assert.deepEqual([threw, out?.status, out?.pushed, r.head(), !!String(out?.reason || '').trim()], [false, 'failed', false, r.commit, true], out?.message);
});

test('#290 pushDocs: a finding of the content check blocks the push and says where', async (t) => {
  const r = docsRepo(t, `# Test\n\nKey ${TOKEN}\n`);
  const before = remoteHead(r.origin);
  const out = await load().pushDocs(r.dir, { base: 'main', files: [FILE], push: true });
  assert.deepEqual([
    out.status, out.pushed, remoteHead(r.origin) === before,
    (out.findings || []).map((f) => `${f.file}:${f.line}:${f.rule}`), String(out.message).includes(FILE),
  ], ['blocked', false, true, [`${FILE}:3:token`], true], out.message);
});

// Review of #290: the push publishes every commit of the base origin does not have yet, so the check covers the
// files those commits changed (`files` included), read from the commits themselves, not from the working tree.
const OLD_FILE = 'intents/2026-12-01-older/test.md';

test('#290 pushDocs: two commits ahead of origin, the older one with a home path in a file outside `files`: blocked', async (t) => {
  const r = docsRepo(t);
  r.write({ [OLD_FILE]: `# Older\n\nLog at ${HOME_PATH}\n` });
  r.commitAll('docs(2026-12-01-older): record run r0');
  r.write({ [FILE]: '# Test\n\nThe evidence, again.\n' });
  r.commitAll('docs(2026-12-03-demo): record run r2');
  const before = remoteHead(r.origin);
  const out = await load().pushDocs(r.dir, { base: 'main', files: [FILE], push: true });
  assert.deepEqual([out.status, out.pushed, remoteHead(r.origin) === before, String(out.message).includes(OLD_FILE)],
    ['blocked', false, true, true], out.message);
});

test('#290 pushDocs: after a blocked push, a clean record of another item does not publish the blocked commit', async (t) => {
  const r = docsRepo(t, `# Test\n\nKey ${TOKEN}\n`);
  const before = remoteHead(r.origin);
  const first = await load().pushDocs(r.dir, { base: 'main', files: [FILE], push: true });
  r.write({ [OLD_FILE]: '# Older\n\nClean evidence.\n' });
  r.commitAll('docs(2026-12-01-older): record run r3');
  const second = await load().pushDocs(r.dir, { base: 'main', files: [OLD_FILE], push: true });
  assert.deepEqual([first.status, second.status, second.pushed, remoteHead(r.origin) === before, String(second.message).includes(FILE)],
    ['blocked', 'blocked', false, true, true], second.message);
});

test('#290 pushDocs: the base not checked out in the repository folder (merged by ref): the check reads the commit', async (t) => {
  const r = docsRepo(t, `# Test\n\nKey ${TOKEN}\n`);
  // the folder sits on another branch whose FILE is clean: only the commit of main holds the token
  r.git('checkout', '-q', '-b', 'elsewhere', 'HEAD~1');
  const before = remoteHead(r.origin);
  const out = await load().pushDocs(r.dir, { base: 'main', files: [FILE], push: true });
  assert.deepEqual([out.status, out.pushed, remoteHead(r.origin) === before, (out.findings || []).map((f) => `${f.file}:${f.rule}`)],
    ['blocked', false, true, [`${FILE}:token`]], out.message);
});

test('#290 pushDocs: a commit ahead of origin with a non-ASCII file name holding a home path: blocked, the file named', async (t) => {
  const r = docsRepo(t);
  const accented = 'intents/2026-12-01-older/decisão.md';
  r.write({ [accented]: `# Decisão\n\nLog at ${HOME_PATH}\n` });
  r.commitAll('docs(2026-12-01-older): record run r4');
  const before = remoteHead(r.origin);
  const out = await load().pushDocs(r.dir, { base: 'main', files: [FILE], push: true });
  assert.deepEqual([out.status, out.pushed, remoteHead(r.origin) === before, String(out.message).includes(accented)],
    ['blocked', false, true, true], out.message);
});

test('#290 pushDocs: with no origin/<base> known, every file of the base is checked (an old token blocks the push)', async (t) => {
  const r = makeRepo(t, { 'intents/2026-11-01-old/test.md': `# Old\n\nKey ${TOKEN}\n`, [FILE]: '# Test\n' });
  const origin = bare(t);
  r.git('remote', 'add', 'origin', origin);
  const out = await load().pushDocs(r.dir, { base: 'main', files: [FILE], push: true });
  let pushedRef = true;
  try { remoteHead(origin); } catch { pushedRef = false; }
  assert.deepEqual([out.status, out.pushed, pushedRef, String(out.message).includes('intents/2026-11-01-old/test.md')],
    ['blocked', false, false, true], out.message);
});

test('#290 pushDocs: a push the remote refuses ([remote rejected], a pre-receive hook) says the remote\'s reason, not non-fast-forward', async (t) => {
  const r = docsRepo(t);
  const hook = path.join(r.origin, 'hooks', 'pre-receive');
  fs.writeFileSync(hook, '#!/bin/sh\necho "denied by the docs policy" >&2\nexit 1\n');
  fs.chmodSync(hook, 0o755);
  const before = remoteHead(r.origin);
  let threw = false;
  let out = null;
  try { out = await load().pushDocs(r.dir, { base: 'main', files: [FILE], push: true }); } catch { threw = true; }
  const reason = String(out?.reason || '');
  assert.deepEqual([threw, out?.status, out?.pushed, remoteHead(r.origin) === before, r.head(), /non-fast-forward|fetch first|behind/i.test(reason), /denied by the docs policy|remote rejected/i.test(reason)],
    [false, 'rejected', false, true, r.commit, false, true], out?.message);
});

// ---- the engine step ----------------------------------------------------------------------------------

function fakeRun({ repo, inputs, files }) {
  const { methods } = require('../../engine/run/machine-steps');
  const machineActions = require('../../engine/machine-actions');
  const events = [];
  const run = Object.assign(Object.create(methods), {
    runId: 'sdlc-run-1', mock: false, machine: machineActions.real(),
    worktree: { repo, base: 'main' },
    ctx: { inputs, local_merge: { merged: true }, steps: { record: { output: { kind: 'record_docs', status: 'recorded', commit: 'x', files } } } },
    emitEvent: (type, ev) => events.push({ type, ...ev }),
  });
  return { run, events, methods };
}
const STEP = { id: 'push_docs', type: 'push_docs', push: '{{ inputs.docs_push }}' };

test('#290 push_docs step, docs_push yes: the documents repository is pushed, the product repository is not', async (t) => {
  const docs = docsRepo(t);
  const product = docsRepo(t); // a product with its own origin and an unpushed commit
  const productBefore = remoteHead(product.origin);
  const { run, methods } = fakeRun({ repo: docs.dir, files: [FILE], inputs: { docs_push: 'yes', docs_repo: docs.dir, project_path: product.dir } });
  assert.equal(typeof methods.runPushDocsStep, 'function', 'machine-steps has runPushDocsStep');
  const out = await methods.runPushDocsStep.call(run, STEP);
  assert.deepEqual([out.pushed, remoteHead(docs.origin), remoteHead(product.origin)], [true, docs.commit, productBefore]);
});

test('#290 push_docs step, docs_push no: nothing pushed, the run\'s log says the commit waits for the owner\'s push', async (t) => {
  const docs = docsRepo(t);
  const before = remoteHead(docs.origin);
  const { run, events, methods } = fakeRun({ repo: docs.dir, files: [FILE], inputs: { docs_push: 'no', docs_repo: docs.dir, project_path: '/x/app' } });
  assert.equal(typeof methods.runPushDocsStep, 'function', 'machine-steps has runPushDocsStep');
  const out = await methods.runPushDocsStep.call(run, STEP);
  const logs = events.filter((e) => e.type === 'log' && e.kind === 'push_docs').map((e) => e.message);
  assert.deepEqual([out.pushed, remoteHead(docs.origin) === before, logs.some((m) => /waiting/i.test(m))], [false, true, true], logs.join('\n'));
});

test('#290 push_docs step: documents in the product repository (no docs_repo) never push it, even with docs_push yes', async (t) => {
  const product = docsRepo(t);
  const before = remoteHead(product.origin);
  const { run, methods } = fakeRun({ repo: product.dir, files: [FILE], inputs: { docs_push: 'yes', docs_repo: '', project_path: product.dir } });
  assert.equal(typeof methods.runPushDocsStep, 'function', 'machine-steps has runPushDocsStep');
  const out = await methods.runPushDocsStep.call(run, STEP);
  assert.deepEqual([out.pushed, remoteHead(product.origin) === before], [false, true]);
});

test('#290 push_docs step: a rejected or failed push resolves (no throw) with the reason, the commit local', async (t) => {
  const docs = docsRepo(t);
  docs.git('remote', 'set-url', 'origin', path.join(os.tmpdir(), 'docs-290-no-such-origin', 'nope.git'));
  const { run, methods } = fakeRun({ repo: docs.dir, files: [FILE], inputs: { docs_push: 'yes', docs_repo: docs.dir } });
  assert.equal(typeof methods.runPushDocsStep, 'function', 'machine-steps has runPushDocsStep');
  let threw = false;
  let out = null;
  try { out = await methods.runPushDocsStep.call(run, STEP); } catch { threw = true; }
  assert.deepEqual([threw, out?.pushed, docs.head(), !!String(out?.reason || '').trim()], [false, false, docs.commit, true]);
});

test('#290 sdlc-record.yaml: docs_push (yes / no, default no) and a push_docs step after the merge that never fails the run', () => {
  const { loadWorkflow } = require('../../engine/workflow');
  const wf = loadWorkflow(path.join(root, 'workflows', 'sdlc-record.yaml'));
  const push = wf.steps.find((s) => s.type === 'push_docs');
  const record = wf.steps.find((s) => s.id === 'record');
  const merged = (record?.transitions || []).find((tr) => tr.merge === 'local');
  assert.deepEqual([wf.inputs?.docs_push?.default, wf.inputs?.docs_push?.enum, !!push, merged?.goto === push?.id, push?.push],
    ['no', ['yes', 'no'], true, true, '{{ inputs.docs_push }}']);
  assert.deepEqual((push.transitions || []).filter((tr) => tr.status === 'failed'), []);
});
