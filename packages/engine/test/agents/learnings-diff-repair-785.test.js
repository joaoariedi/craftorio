// #785: a retrospective's diff with wrong hunk sizes (`@@ -52,13 +52,22 @@` over 13 old and 20 new lines)
// is not stale: the inbox recomputes the hunk headers from the hunk's lines (dry run when it is filed) and
// says "stale" only when the file changed; a diff that never applied to its file is "invalid".
// Public contract: recordProposals(workspaceRoot, { trigger, proposals }) and the skills channels.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeService } = require('../service/helpers');

const target = 'skills/context-economy/SKILL.md';
const original = ['# Context economy', '', 'Read only what you need.', '', '## Tools', '', 'Use Grep.', 'Use Read.', ''].join('\n');
const trigger = { kind: 'repeat', workflow: 'feature.yaml', step: 'acceptance_tests', runId: 'run-785', focus: 'cat in Bash' };
const evidence = { runId: trigger.runId, lines: ['acceptance_tests: 12 refused Bash calls'] };
const diffOf = (header, ...lines) => [`--- a/${target}`, `+++ b/${target}`, header, ...lines, ''].join('\n');

function setup(t) {
  const { service, api } = makeService(t);
  const workspace = service.workspace().root;
  const file = path.join(workspace, target);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, original);
  const { recordProposals } = require('../../domains/agents/learnings-inbox');
  const record = (diff) => recordProposals(workspace, { trigger, proposals: [{ file: target, diff, evidence }] });
  return { api, file, record, read: () => fs.readFileSync(file, 'utf8') };
}

for (const { name, diff } of [
  { name: 'wrong hunk sizes', diff: diffOf('@@ -5,6 +5,14 @@', ' ## Tools', ' ', '-Use Grep.', '+Search with Grep, not grep in Bash.', '+Read files with Read, not cat.') },
  { name: 'a wrong start line', diff: diffOf('@@ -2,3 +2,4 @@', ' ## Tools', ' ', '-Use Grep.', '+Search with Grep, not grep in Bash.', '+Read files with Read, not cat.') },
]) {
  test(`#785 a diff with ${name} is not stale and applies to the unchanged file`, async (t) => {
    const { api, read, record } = setup(t);
    record(diff);
    const [item] = await api['skills:learnings']();
    assert.equal(item.stale, undefined, 'the file did not change');
    assert.equal(item.invalid, undefined);
    assert.match(item.diff, /^@@ -5,3 \+5,4 @@$/m, 'filed with its headers recomputed');
    await api['skills:applyLearning']({ id: item.id });
    assert.equal(read(), original.replace('Use Grep.\n', 'Search with Grep, not grep in Bash.\nRead files with Read, not cat.\n'));
  });
}

test('#785 a diff that never applied to its file is invalid, not stale', async (t) => {
  const { api, read, record } = setup(t);
  record(diffOf('@@ -7,1 +7,1 @@', '-Use Find.', '+Use Glob.'));
  const [item] = await api['skills:learnings']();
  assert.equal(item.invalid, true);
  assert.equal(item.stale, undefined);
  await assert.rejects(async () => api['skills:applyLearning']({ id: item.id }), /Invalid learning: the diff/);
  assert.equal(read(), original);
});

test('#785 a diff whose file changed after it was filed is stale', async (t) => {
  const { api, file, record } = setup(t);
  record(diffOf('@@ -7,1 +7,1 @@', '-Use Grep.', '+Use Grep, not grep.'));
  fs.writeFileSync(file, original.replace('Use Grep.', 'Use Grep for searches.'));
  const [item] = await api['skills:learnings']();
  assert.equal(item.stale, true);
  assert.equal(item.invalid, undefined);
});
