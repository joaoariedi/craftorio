// Workspace fixture for the Skills screen. Supplies the data a completed retrospective would
// produce, without starting an agent or writing any of its proposed changes.

const fs = require('node:fs');
const path = require('node:path');

const runId = 'e2e-review-run';
const evidenceLine = 'npm test exited with status 1';
const original = 'Report the failing test.';
const proposed = 'Report the failing test and quote its exact error.';
const changed = 'Report the first failing assertion and its file.';

async function seedLearnings(workspace) {
  const { recordProposals } = require('../../../../packages/engine/domains/agents/learnings-inbox');
  const names = ['review-evidence', 'review-logs', 'review-checks'];
  const proposals = names.map((name) => {
    const file = `skills/${name}/SKILL.md`;
    const header = `---\nname: ${name}\ndescription: Collect evidence from a failed test.\n---\n\n`;
    const target = path.join(workspace, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${header}${original}\n`);
    const diff = [
      `diff --git a/${file} b/${file}`,
      `--- a/${file}`,
      `+++ b/${file}`,
      '@@ -3,4 +3,4 @@',
      ' description: Collect evidence from a failed test.',
      ' ---',
      ' ',
      `-${original}`,
      `+${proposed}`,
      '',
    ].join('\n');
    return { file, diff, evidence: { runId, lines: [evidenceLine] } };
  });

  await recordProposals(workspace, {
    trigger: { kind: 'repeat', workflow: 'feature', step: 'suite', runId, focus: 'The suite step failed npm test 3 times.' },
    proposals,
  });

  const stale = path.join(workspace, 'skills', 'review-checks', 'SKILL.md');
  fs.writeFileSync(stale, fs.readFileSync(stale, 'utf8').replace(original, changed));
}

module.exports = {
  changed,
  evidenceLine,
  original,
  proposed,
  runId,
  seedLearnings,
};
