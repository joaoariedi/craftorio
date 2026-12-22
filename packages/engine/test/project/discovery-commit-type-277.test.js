// #277: a discovery card's type (the Inbox picker's `type:<t>` tag) on the issues its commit files
// (packages/engine/domains/discovery/discovery-commit.js issueLabels / commitCard), and the shared helpers it and
// the Inbox use (packages/shared/issue-types.js cardIssueType, withTypeTag, labelOf).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { layout } = require('../../domains/workspace/workspace');
const discovery = require('../../domains/discovery/discovery');
const commits = require('../../domains/discovery/discovery-commit');
const IssueTypes = require('@craftorio/shared/issue-types');

const P = 'p1';
const REPO = 'https://github.com/o/r';

function readyCard(t, tags, title = 'Export runs as CSV') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'discovery-commit-type-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = layout(root).discovery;
  const card = discovery.createCard(dir, P, { title, text: '# Export', tags });
  discovery.updateCard(dir, P, card.id, { clarity: { score: 90, gaps: [] } });
  discovery.moveCard(dir, P, card.id, 'ready', { by: 'tester' });
  return { dir, id: card.id };
}

function ghStub(existing) {
  const calls = [];
  const exec = async (cli, args) => {
    calls.push(args);
    if (args[0] === 'label' && args[1] === 'list') return JSON.stringify(existing.map((name) => ({ name })));
    if (args[0] === 'label') return '';
    return `${REPO}/issues/${100 + calls.length}\n`;
  };
  return { exec, calls };
}

const SPLIT = { issues: [{ title: 'One', tasks: ['A'], complexity: 1 }] };
const labelsOf = (args) => args.filter((a, i) => args[i - 1] === '--label');

test('#277 a card tagged type:perf files its issue with type:perf, the label created first when the repository lacks it', async (t) => {
  const { dir, id } = readyCard(t, ['type:perf']);
  // #580: a repository that already uses `type:` labels (here type:chore)
  const gh = ghStub(['enhancement', 'complexity:1', 'type:chore']);
  await commits.commitCard({ dir, projectId: P, cardId: id, split: SPLIT, platform: 'github', repo: REPO, exec: gh.exec, by: 'tester' });
  const create = gh.calls.find((a) => a[0] === 'label' && a[1] === 'create');
  assert.ok(create, 'the label is created');
  assert.equal(create[2], 'type:perf');
  const issue = gh.calls.find((a) => a[0] === 'issue' && a[1] === 'create');
  assert.deepEqual(labelsOf(issue), ['enhancement', 'complexity:1', 'type:perf']);
});

test('#580 a card tagged type:perf, in a repository that uses no type: label, files its issue without one and creates none', async (t) => {
  const { dir, id } = readyCard(t, ['type:perf']);
  const gh = ghStub(['enhancement', 'complexity:1']);
  const out = await commits.commitCard({ dir, projectId: P, cardId: id, split: SPLIT, platform: 'github', repo: REPO, exec: gh.exec, by: 'tester' });
  assert.equal(gh.calls.some((a) => a[0] === 'label' && a[1] === 'create'), false);
  assert.deepEqual(labelsOf(gh.calls.find((a) => a[0] === 'issue')), ['enhancement', 'complexity:1']);
  assert.deepEqual(out.skippedLabels || [], []);
});

test('#277 a card with no type tag files the type the Inbox picker pre-selects (cardIssueType), the one the owner accepted', async (t) => {
  const { dir, id } = readyCard(t, ['ux'], 'The export crashes on a long run');
  const gh = ghStub(['enhancement', 'complexity:1', 'type:chore']);
  await commits.commitCard({ dir, projectId: P, cardId: id, split: SPLIT, platform: 'github', repo: REPO, exec: gh.exec, by: 'tester' });
  assert.equal(IssueTypes.cardIssueType(discovery.readCard(dir, P, id)), 'fix');
  assert.equal(gh.calls.find((a) => a[0] === 'label' && a[1] === 'create')?.[2], 'type:fix');
  assert.deepEqual(labelsOf(gh.calls.find((a) => a[0] === 'issue')), ['enhancement', 'complexity:1', 'type:fix']);
});

test('#277 a feat card filed with enhancement gets no redundant type:feat (enhancement already reads as feat)', async (t) => {
  const { dir, id } = readyCard(t, ['ux']);
  const gh = ghStub(['enhancement', 'complexity:1']);
  await commits.commitCard({ dir, projectId: P, cardId: id, split: SPLIT, platform: 'github', repo: REPO, exec: gh.exec, by: 'tester' });
  assert.equal(gh.calls.some((a) => a[0] === 'label' && a[1] === 'create'), false);
  assert.deepEqual(labelsOf(gh.calls.find((a) => a[0] === 'issue')), ['enhancement', 'complexity:1']);
});

test('#277 a type label the repository refuses to create is skipped: the issue is still filed', async (t) => {
  const { dir, id } = readyCard(t, ['type:perf']);
  const calls = [];
  const exec = async (cli, args) => {
    calls.push(args);
    if (args[0] === 'label' && args[1] === 'list') return JSON.stringify([{ name: 'enhancement' }, { name: 'complexity:1' }, { name: 'type:chore' }]);
    if (args[0] === 'label') throw new Error('HTTP 403: Must have admin rights to Repository.');
    return `${REPO}/issues/101\n`;
  };
  const out = await commits.commitCard({ dir, projectId: P, cardId: id, split: SPLIT, platform: 'github', repo: REPO, exec, by: 'tester' });
  assert.equal(out.issues.length, 1);
  assert.deepEqual(labelsOf(calls.find((a) => a[0] === 'issue')), ['enhancement', 'complexity:1']);
  assert.deepEqual(out.skippedLabels, ['type:perf']);
});

test('#277 an existing type label is not created again', async (t) => {
  const { dir, id } = readyCard(t, ['type:docs']);
  const gh = ghStub(['enhancement', 'complexity:1', 'type:docs']);
  await commits.commitCard({ dir, projectId: P, cardId: id, split: SPLIT, platform: 'github', repo: REPO, exec: gh.exec, by: 'tester' });
  assert.equal(gh.calls.some((a) => a[0] === 'label' && a[1] === 'create'), false);
  assert.ok(labelsOf(gh.calls.find((a) => a[0] === 'issue')).includes('type:docs'));
});

test('#277 cardIssueType: the type tag, else fix for a bug / hotfix card, else the title suggestion', () => {
  assert.equal(IssueTypes.cardIssueType({ tags: ['ux', 'type:refactor'], type: 'bug' }), 'refactor');
  assert.equal(IssueTypes.cardIssueType({ tags: ['type:nonsense'], type: 'hotfix', title: 'x' }), 'fix');
  assert.equal(IssueTypes.cardIssueType({ type: 'idea', title: 'docs: explain the gates' }), 'docs');
  assert.equal(IssueTypes.cardIssueType({ type: 'idea', title: 'A CSV export' }), 'feat');
  assert.equal(IssueTypes.cardIssueType(null), 'feat');
});

test('#277 withTypeTag replaces any type tag and keeps the others; labelOf names an unknown type null', () => {
  assert.deepEqual(IssueTypes.withTypeTag(['ux', 'type:feat', 'Type: fix'], 'perf'), ['ux', 'type:perf']);
  assert.deepEqual(IssueTypes.withTypeTag(null, 'ci'), ['type:ci']);
  assert.deepEqual(IssueTypes.withTypeTag(['ux', 'type:feat'], 'nope'), ['ux']);
  assert.equal(IssueTypes.labelOf('nope'), null);
  assert.equal(IssueTypes.labelOf('perf').name, 'type:perf');
  assert.match(IssueTypes.labelOf('perf').description, /\S+: \S+/);
});
