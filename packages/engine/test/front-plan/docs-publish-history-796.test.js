// #796 The documents push checks every commit it sends, not only the files at the tip. A token or a personal path
// added in one act and removed in a later one is not in the tip's files, yet a push of the range would publish the
// commit that added it: the remote's history keeps it. On real git: a bare remote (docs-remote-fixture-652.js for
// the Documents acts, makeRepo for push_docs).
//
// The contract these tests assume (packages/engine/engine/docs-push.js, docs-publish.js):
// - commitFindings(repoDir, base, files, ref?) also checks the lines ADDED by every commit of origin/<base>..<ref>
//   (each commit against its first parent; the whole history of <ref> when no origin/<base> is known); such a
//   finding carries `commit`, the first commit that added the line. A line already on the remote is not re-flagged.
// - publish() (every Documents act, docs:sync): a clean tip whose range held a finding is sent as ONE commit built
//   from the tip's tree on top of origin/<base> (the old tip kept under refs/craftorio/docs-backup/<timestamp>, never
//   pushed); never a force push; the acts are no longer marked Not published.
// - pushDocs (sdlc-record / sdlc-test push_docs): blocked, nothing pushed, the reason names the commit (short sha),
//   the file, the line and the rule, and the way out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { team, request } = require('./docs-remote-fixture-652');
const { makeRepo } = require('../repo-workflow-fixtures-485');

const load = () => require('../../engine/docs-push');
// built from parts: this file holds no home path and no token-shaped string itself
const HOME_PATH = ['', 'home', 'alice', 'work', 'notes.txt'].join('/');
const TOKEN = `gh${'p'}_${'a1B2c3D4e5'.repeat(4)}`;
const FILE = 'intents/2026-12-13-demo/intent.md';

// ---- a Documents act: the secret added in one act, removed in the next ----

test('#796 a token and a home path added in one act and removed in the next: the sync publishes no line with either, and the act is no longer Not published', async (t) => {
  const tm = team(t);
  const { ana } = tm.people;
  const LEAK = `**R1. List.** Ana: the last runs, key ${TOKEN}, log at ${HOME_PATH}.`;
  const CLEAN = '**R1. List.** Ana: the last runs.';
  const before = tm.originHead();
  const first = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, LEAK, 'msg-1'));
  assert.equal(first.publish?.status, 'not_published', JSON.stringify(first.publish));
  assert.match(String(first.publish?.reason), /\(token\) added in [0-9a-f]{7}/);
  const second = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, CLEAN, 'msg-2'));
  const synced = await ana.call('docs:sync', { projectId: 'app' });
  const history = tm.atOrigin(['log', '-p', 'main', '--', tm.specFile]);
  const read = await ana.call('docs:read', { projectId: 'app', item: tm.ITEM, doc: 'spec', runId: null });
  const listed = (await ana.call('docs:list', { projectId: 'app' })).find((it) => it.item === tm.ITEM).docs.find((d) => d.doc === 'spec');
  assert.deepEqual(
    [history.includes(TOKEN), history.includes(HOME_PATH), tm.originShow(tm.specFile).includes(CLEAN), read.unpublished ?? null, listed.unpublished ?? null],
    [false, false, true, null, null],
    `second act: ${JSON.stringify(second.publish)}, sync: ${JSON.stringify(synced)}`,
  );
  // one commit of both acts, on top of what the remote had (never forced), the person's author; the old chain kept
  // under a local backup ref, which the remote never gets; the copy on the remote's commit
  const backups = ana.git('for-each-ref', '--format=%(refname)', 'refs/craftorio/docs-backup/').split('\n').filter(Boolean);
  assert.deepEqual(
    [tm.atOrigin(['rev-list', '--count', `${before}..main`]), tm.originAncestor(before, 'main'), tm.originLog('%an|%s')[0], backups.length,
      tm.atOrigin(['for-each-ref', 'refs/craftorio']), ana.git('rev-parse', 'HEAD')],
    ['1', true, 'Ana|docs: 2 changes (squashed)', 1, '', tm.originHead()],
  );
});

test('#796 a token that is still in the document after a later act: not published, the reason says to remove it', async (t) => {
  const tm = team(t);
  const { ana } = tm.people;
  const before = tm.originHead();
  await ana.call('docs:apply-request', request(tm, tm.LINES.r1, `**R1. List.** Ana: key ${TOKEN}.`, 'msg-1'));
  const second = await ana.call('docs:apply-request', request(tm, tm.LINES.r2, '**R2. Filter.** Ana: by status.', 'msg-2'));
  const read = await ana.call('docs:read', { projectId: 'app', item: tm.ITEM, doc: 'spec', runId: null });
  assert.deepEqual(
    [second.publish?.status, /\(token\) added in [0-9a-f]{7}/.test(String(second.publish?.reason)), /Remove it/.test(String(second.publish?.reason)), tm.originHead(), !!read.unpublished?.reason],
    ['not_published', true, true, before, true],
    JSON.stringify(second.publish),
  );
});

test('#796 a clean range of two acts: two commits on the remote, each with its author and message', async (t) => {
  const tm = team(t);
  const { ana } = tm.people;
  ana.git('remote', 'set-url', 'origin', path.join(path.dirname(tm.origin), 'nowhere.git'));
  await ana.call('docs:apply-request', request(tm, tm.LINES.r1, '**R1. List.** Ana: the last runs.', 'msg-1'));
  await ana.call('docs:apply-request', request(tm, tm.LINES.r2, '**R2. Filter.** Ana: by status.', 'msg-2'));
  ana.git('remote', 'set-url', 'origin', tm.origin);
  const before = tm.originHead();
  const synced = await ana.call('docs:sync', { projectId: 'app' });
  assert.deepEqual(
    [tm.atOrigin(['rev-list', '--count', `${before}..main`]), tm.originLog('%an|%s').slice(0, 2).every((l) => l.startsWith('Ana|docs(')), synced.error ?? null],
    ['2', true, null],
    JSON.stringify(synced),
  );
});

// ---- push_docs: the finding only in an older commit of the range ----

function bare(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-796-origin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', '--bare', '--initial-branch=main', dir]);
  return dir;
}
const remoteHead = (dir) => execFileSync('git', ['--git-dir', dir, 'rev-parse', 'main'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

// a documents repository whose origin (a bare repository) has its first commit
function pushed(t, files) {
  const r = makeRepo(t, files);
  const origin = bare(t);
  r.git('remote', 'add', 'origin', origin);
  r.git('push', '-q', 'origin', 'main');
  return { ...r, origin };
}

test('#796 pushDocs: a token added in an older commit and removed at the tip is blocked, nothing pushed, the reason names that commit', async (t) => {
  const r = pushed(t, { [FILE]: '# Demo\n' });
  const { origin } = r;
  const before = remoteHead(origin);
  r.write({ [FILE]: `# Demo\n\nKey ${TOKEN}\n` });
  const leaked = r.commit('docs(demo): record run r1');
  r.write({ [FILE]: '# Demo\n\nKey removed.\n' });
  r.commit('docs(demo): drop the key');
  const out = await load().pushDocs(r.dir, { base: 'main', files: [FILE], push: true });
  assert.deepEqual(
    [out.status, out.pushed, remoteHead(origin), String(out.message).includes(leaked.slice(0, 7)), String(out.message).includes(`${FILE}:3 (token)`)],
    ['blocked', false, before, true, true],
    out.message,
  );
  assert.match(String(out.message), /squash the commits that held it, then push by hand/);
});

test('#796 commitFindings: a token already on the remote and still at the tip is the tip\'s finding, not one the new commits added', async (t) => {
  const r = pushed(t, { [FILE]: `# Demo\n\nKey ${TOKEN}\n` });
  r.write({ [FILE]: `# Demo, renamed\n\nKey ${TOKEN}\n` });
  r.commit('docs(demo): rename');
  const found = await load().commitFindings(r.dir, 'main', [FILE]);
  assert.deepEqual(found, [{ file: FILE, line: 3, rule: 'token' }]);
});

test('#796 commitFindings: a merge commit is checked against its first parent, the merged branch\'s commits on their own', async (t) => {
  const r = pushed(t, { [FILE]: '# Demo\n' });
  r.git('switch', '-q', '-c', 'side');
  r.write({ [FILE]: `# Demo\n\nLog at ${HOME_PATH}\n` });
  const leaked = r.commit('docs(demo): log');
  r.write({ [FILE]: '# Demo\n\nLog kept elsewhere.\n' });
  r.commit('docs(demo): no log');
  r.git('switch', '-q', 'main');
  r.git('merge', '-q', '--no-ff', '-m', 'merge side', 'side');
  const found = (await load().commitFindings(r.dir, 'main', [])).map((f) => `${f.file}:${f.line}:${f.rule}:${f.commit}:${f.history}`);
  assert.deepEqual(found, [`${FILE}:3:home-folder:${leaked}:true`]);
});

test('#796 pushDocs with no origin/<base> known: an old commit\'s token blocks the first push', async (t) => {
  const r = makeRepo(t, { [FILE]: '# Demo\n' });
  const origin = bare(t);
  r.git('remote', 'add', 'origin', origin);
  r.write({ [FILE]: `# Demo\n\nKey ${TOKEN}\n` });
  r.commit('docs(demo): record run r1');
  r.write({ [FILE]: '# Demo\n\nKey removed.\n' });
  r.commit('docs(demo): drop the key');
  const out = await load().pushDocs(r.dir, { base: 'main', files: [FILE], push: true });
  let pushed = true;
  try { remoteHead(origin); } catch { pushed = false; }
  assert.deepEqual([out.status, out.pushed, pushed], ['blocked', false, false], out.message);
});
