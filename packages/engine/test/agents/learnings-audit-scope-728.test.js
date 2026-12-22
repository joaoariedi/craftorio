// Audit sections protect command options even when the command is in a separate paragraph.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { applyLearning, listLearnings, recordProposals } = require('../../domains/agents/learnings-inbox');

test('#728 flags a proposal that drops transitive dependencies from the .NET audit', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'learnings-audit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = 'skills/build-audit-csharp/SKILL.md';
  const original = fs.readFileSync(path.join(__dirname, '../../../..', file), 'utf8');
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, original);
  const lines = original.split(/\r?\n/);
  const index = lines.findIndex((line) => line.startsWith('`dotnet list package') && line.includes('--include-transitive'));
  const diff = [
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -${index + 1},1 +${index + 1},1 @@`,
    `-${lines[index]}`,
    `+${lines[index].replace(' --include-transitive', '')}`,
    '',
  ].join('\n');
  const trigger = { kind: 'manual', workflow: 'feature.yaml', step: 'audit', runId: 'source', focus: 'Review audit output' };
  await recordProposals(root, { trigger, proposals: [{ file, diff, evidence: { runId: 'source', lines: ['audit output'] } }] });
  const [item] = listLearnings(root);
  assert.equal(item.weakensChecks, true);
  assert.throws(() => applyLearning(root, item.id), /mandatory checks/i);
  assert.equal(fs.readFileSync(target, 'utf8'), original);
});
