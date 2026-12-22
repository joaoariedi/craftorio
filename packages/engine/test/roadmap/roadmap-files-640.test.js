// #640 the Roadmap checks a planned item's expected files against the main branch after a merge: still there, moved
// (from git's history), split in two, gone. The map follows the code; the issue's own text is never rewritten.
// Acceptance test, written before the code.
// Seam: packages/engine/domains/roadmap/roadmap-files.js over a real throwaway git repository (worktree-helpers.js).
// The interface this test assumes: await checkItemFiles(item, { repo, base, ask }) -> { files, changes: [{ kind:
// 'moved'|'split'|'gone', from, to }], review }; compared with the committed tree of `base`; `ask({ path, candidates })`
// is the only model call, for a split (or rewritten) path, and may be left out.
// The module is required inside each test: before the code exists each test fails on its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { git, scratch } = require('../worktree-helpers');

const check = (...args) => require('../../domains/roadmap/roadmap-files').checkItemFiles(...args);

// 40 lines no other file shares: git is sure of a rename
const text = (name) => `${Array.from({ length: 40 }, (_, n) => `${name} line ${n}: ${name.length * 31 + n * 7}`).join('\n')}\n`;

function write(repo, file, content = text(file)) {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), content);
}
const commitAll = (repo, msg) => { git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', msg); };
function move(repo, from, to) {
  fs.mkdirSync(path.dirname(path.join(repo, to)), { recursive: true });
  git(repo, 'mv', from, to);
}

function repoWith(t, ...files) {
  const repo = scratch(t, 'canonical');
  git(repo, 'init', '-q');
  for (const f of ['README.md', ...files]) write(repo, f);
  commitAll(repo, 'first');
  return repo;
}

const expected = (...lines) => `## Expected files\n${lines.map((l) => `- ${l}`).join('\n')}\n`;
const item = (...paths) => ({ id: 'a', number: 412, title: 'Issue 412', status: 'planned', body: expected(...paths.map((p) => `\`${p}\`: change it`)) });

test('#640 a path still on the main branch, a file or a folder, is kept with nothing to report', async (t) => {
  const repo = repoWith(t, 'src/a.js', 'src/home/one.js');
  assert.deepEqual(await check(item('src/a.js', 'src/home/'), { repo, base: 'main' }), { files: ['src/a.js', 'src/home/'], changes: [], review: [] });
});

test('#640 a file renamed in a merged branch: the map has its new path, the item and its text stay as they were', async (t) => {
  const repo = repoWith(t, 'src/old.js', 'src/other.js');
  git(repo, 'checkout', '-q', '-b', 'feat/rename');
  move(repo, 'src/old.js', 'lib/new.js');
  write(repo, 'lib/new.js', `${text('src/old.js')}one more line\n`);
  commitAll(repo, 'rename');
  git(repo, 'checkout', '-q', 'main');
  write(repo, 'src/other.js', 'main moved too\n');
  commitAll(repo, 'other work');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'merge', 'feat/rename');
  const planned = item('src/old.js', 'src/other.js');
  const got = await check(planned, { repo, base: 'main' });
  assert.deepEqual(got, { files: ['lib/new.js', 'src/other.js'], changes: [{ kind: 'moved', from: 'src/old.js', to: ['lib/new.js'] }], review: [] });
  assert.deepEqual(planned, item('src/old.js', 'src/other.js'));
});

test('#640 a file renamed twice is followed to its last path', async (t) => {
  const repo = repoWith(t, 'src/one.js');
  move(repo, 'src/one.js', 'src/two.js');
  commitAll(repo, 'first rename');
  move(repo, 'src/two.js', 'lib/three.js');
  commitAll(repo, 'second rename');
  const got = await check(item('src/one.js'), { repo, base: 'main' });
  assert.deepEqual(got, { files: ['lib/three.js'], changes: [{ kind: 'moved', from: 'src/one.js', to: ['lib/three.js'] }], review: [] });
});

test('#640 a whole folder moved: the folder entry follows it, with its trailing slash', async (t) => {
  const repo = repoWith(t, 'src/home/one.js', 'src/home/sub/two.js');
  move(repo, 'src/home', 'fronts/home');
  commitAll(repo, 'move the folder');
  const got = await check(item('src/home/'), { repo, base: 'main' });
  assert.deepEqual(got, { files: ['fronts/home/'], changes: [{ kind: 'moved', from: 'src/home/', to: ['fronts/home/'] }], review: [] });
});

function splitHome(t) {
  const repo = repoWith(t, 'src/home/chat.js', 'src/home/agents.js', 'src/home/board.js', 'src/home/cards.js');
  for (const f of ['chat.js', 'agents.js']) move(repo, `src/home/${f}`, `src/ai/${f}`);
  for (const f of ['board.js', 'cards.js']) move(repo, `src/home/${f}`, `src/build/${f}`);
  commitAll(repo, 'split home');
  return repo;
}

test('#640 a folder split in two, with nobody to ask, is reported with both folders and stays to review', async (t) => {
  const repo = splitHome(t);
  const got = await check(item('src/home/'), { repo, base: 'main' });
  const changes = got.changes.map((c) => ({ ...c, to: [...c.to].sort() }));
  assert.deepEqual([changes, got.review], [[{ kind: 'split', from: 'src/home/', to: ['src/ai/', 'src/build/'] }], ['src/home/']]);
});

test('#640 a split folder: one question with the path and both candidates, and its answer is the map', async (t) => {
  const repo = splitHome(t);
  const asked = [];
  const ask = async (q) => { asked.push([q.path, [...q.candidates].sort()]); return ['src/ai/']; };
  const got = await check(item('src/home/', 'README.md'), { repo, base: 'main', ask });
  assert.deepEqual([asked, got.files, got.review], [[['src/home/', ['src/ai/', 'src/build/']]], ['src/ai/', 'README.md'], []]);
});

test('#640 a split folder whose question has no answer stays to review', async (t) => {
  const repo = splitHome(t);
  const reviews = [];
  for (const answer of [null, []]) reviews.push((await check(item('src/home/'), { repo, base: 'main', ask: async () => answer })).review);
  assert.deepEqual(reviews, [['src/home/'], ['src/home/']]);
});

test('#640 a deleted file, and a path that never existed, are gone and to review', async (t) => {
  const repo = repoWith(t, 'src/a.js', 'src/deleted.js');
  git(repo, 'rm', '-q', 'src/deleted.js');
  commitAll(repo, 'delete it');
  const got = await check(item('src/a.js', 'src/deleted.js', 'src/never.js'), { repo, base: 'main' });
  assert.deepEqual([got.changes, got.review], [
    [{ kind: 'gone', from: 'src/deleted.js', to: [] }, { kind: 'gone', from: 'src/never.js', to: [] }],
    ['src/deleted.js', 'src/never.js'],
  ]);
});

test('#640 git alone answers for a file unchanged, renamed or deleted: no question', async (t) => {
  const repo = repoWith(t, 'src/a.js', 'src/old.js', 'src/deleted.js');
  move(repo, 'src/old.js', 'src/new.js');
  commitAll(repo, 'rename');
  git(repo, 'rm', '-q', 'src/deleted.js');
  commitAll(repo, 'delete');
  const asked = [];
  const got = await check(item('src/a.js', 'src/old.js', 'src/deleted.js'), { repo, base: 'main', ask: async (q) => { asked.push(q.path); return null; } });
  assert.deepEqual([asked, got.changes.map((c) => c.kind)], [[], ['moved', 'gone']]);
});

test('#640 a path marked (new), inside or after the backticks, is not expected to exist: kept, nothing to review', async (t) => {
  const repo = repoWith(t, 'src/a.js');
  const planned = { ...item(), body: expected('`src/inside.js (new)`: create it', '`src/after.js` (new): create it') };
  assert.deepEqual(await check(planned, { repo, base: 'main' }), { files: ['src/inside.js', 'src/after.js'], changes: [], review: [] });
});

test('#640 the main branch\'s commits decide, not the branch checked out nor its uncommitted files', async (t) => {
  const repo = repoWith(t, 'src/old.js', 'src/kept.js');
  git(repo, 'branch', 'work');
  move(repo, 'src/old.js', 'src/new.js');
  commitAll(repo, 'rename on main');
  git(repo, 'checkout', '-q', 'work'); // still has src/old.js
  fs.rmSync(path.join(repo, 'src/kept.js'));
  const got = await check(item('src/old.js', 'src/kept.js'), { repo, base: 'main' });
  assert.deepEqual(got, { files: ['src/new.js', 'src/kept.js'], changes: [{ kind: 'moved', from: 'src/old.js', to: ['src/new.js'] }], review: [] });
});

// a glob that backtracks in a RegExp (`*a*a*…b` against a long name of a's) is matched in a child process with a
// deadline: a check that stalls fails this test instead of hanging the whole file
test('#640 a glob with many stars in Expected files does not stall the check', async (t) => {
  const name = `src/${'a'.repeat(60)}.js`;
  const repo = repoWith(t, name, 'src/abc.js');
  const stars = `src/*${'a*'.repeat(30)}b.js`;
  const planned = { ...item(), body: expected(`\`${stars}\`: change it`, '`src/a*.js`: change it') };
  const script = [
    `const { checkItemFiles } = require(${JSON.stringify(require.resolve('../../domains/roadmap/roadmap-files'))});`,
    `checkItemFiles(${JSON.stringify(planned)}, { repo: ${JSON.stringify(repo)}, base: 'main' })`,
    '  .then((got) => process.stdout.write(JSON.stringify(got)), (e) => { console.error(e); process.exit(2); });',
  ].join('\n');
  const { spawnSync } = require('child_process');
  const started = Date.now();
  const child = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 20000 });
  assert.deepEqual([child.signal, child.status, child.stderr], [null, 0, ''], `the check ended in ${Date.now() - started} ms`);
  const got = JSON.parse(child.stdout);
  assert.deepEqual([got.files, got.review], [['src/a*.js'], [stars]]);
});

// ---- #967: a path the line's description names is context, never a file of the item
test('#967 a path named only in a description, on its line or on an indented one, is in none of files, changes and review', async (t) => {
  const repo = repoWith(t, 'docs/agents/storage/files.md', 'src/a.js', 'src/b.js', 'src/c.js');
  const lines = [
    '`docs/agents/storage/files.md`: when an entry of `accounts/runs.json` goes',
    '`src/a.js`, `src/b.js`: read `accounts/runs.json`',
    '`src/c.js`: writes the totals\n  to `accounts/totals.json`',
  ];
  const got = await check({ ...item(), body: expected(...lines) }, { repo, base: 'main' });
  assert.deepEqual(got, { files: ['docs/agents/storage/files.md', 'src/a.js', 'src/b.js', 'src/c.js'], changes: [], review: [] });
});

// the real `## Expected files` of #912 and #913 (fixtures/expected-files-<n>.md, as on GitHub on 2026-12-16). Their paths
// are written here by hand, never read with the parser under test: on the base at 7288aca2c, or marked `(new)`
const REAL_LISTS = {
  912: {
    onBase: [
      'packages/engine/engine/run/accounts.js',
      'packages/engine/engine/run/sessions.js',
      'packages/engine/engine/run/resume.js',
      'packages/engine/engine/run/step-registry.js',
      'packages/engine/domains/accounts/run-choice.js',
      'packages/engine/domains/accounts/choice.js',
      'packages/engine/domains/accounts/guarded-turn.js',
      'packages/shared/types.js',
      'packages/engine/test/accounts/run-choice.test.js',
      'packages/engine/test/accounts/run-call-limits.test.js',
      'docs/agents/engine/gates-and-run-end.md',
      'docs/agents/engine/resume.md',
      'docs/agents/engine/providers.md',
      'docs/agents/storage/files.md',
    ],
    created: ['packages/engine/test/accounts/run-wait-fallback.test.js', '.changeset/accounts-switch-wait-912.md'],
    count: 16,
  },
  913: {
    onBase: [
      'packages/engine/engine/turn-account.js',
      'packages/engine/engine/run-settings.js',
      'packages/engine/domains/oracle/oracle.js',
      'packages/engine/domains/po/product-owner.js',
      'packages/engine/domains/refactor/refactor-priority.js',
      'scripts/typecheck.js',
      'docs/agents/engine/providers.md',
      'docs/agents/storage/files.md',
    ],
    created: [
      'packages/engine/domains/accounts/agent-turn.js',
      'packages/engine/test/accounts/planning-agents.test.js',
      '.changeset/accounts-planning-agents-913.md',
    ],
    count: 11,
  },
};
const realItem = (number) => ({ ...item(), number, body: fs.readFileSync(path.join(__dirname, '../fixtures', `expected-files-${number}.md`), 'utf8') });

for (const [number, { onBase, created, count }] of Object.entries(REAL_LISTS)) {
  test(`#967 the real Expected files of #${number}: its ${count} files and nothing to review, accounts/runs.json being only context`, async (t) => {
    const repo = repoWith(t, ...onBase);
    const { files, changes, review } = await check(realItem(number), { repo, base: 'main' });
    assert.deepEqual([files.length, [...files].sort(), changes, review], [count, [...onBase, ...created].sort(), [], []]);
  });

  test(`#967 the real Expected files of #${number}: a file it lists, not marked (new), missing on the base is still to review`, async (t) => {
    const lost = 'docs/agents/storage/files.md';
    const repo = repoWith(t, ...onBase.filter((f) => f !== lost));
    const { files, changes, review } = await check(realItem(number), { repo, base: 'main' });
    assert.deepEqual([files.includes(lost), files.length, changes, review], [false, count - 1, [{ kind: 'gone', from: lost, to: [] }], [lost]]);
  });
}

test('#967 a split folder named only in a description is asked to nobody', async (t) => {
  const repo = splitHome(t);
  const asked = [];
  const planned = { ...item(), body: expected('`src/ai/chat.js`: it came from `src/home/`') };
  const got = await check(planned, { repo, base: 'main', ask: async (q) => { asked.push(q.path); return null; } });
  assert.deepEqual([asked, got], [[], { files: ['src/ai/chat.js'], changes: [], review: [] }]);
});

test('#640 an issue whose list was corrected has nothing to review any more', async (t) => {
  const repo = repoWith(t, 'src/a.js');
  const before = await check(item('src/never.js'), { repo, base: 'main' });
  const after = await check({ ...item('src/a.js'), fileMap: before }, { repo, base: 'main' });
  assert.deepEqual([before.review, after], [['src/never.js'], { files: ['src/a.js'], changes: [], review: [] }]);
});
