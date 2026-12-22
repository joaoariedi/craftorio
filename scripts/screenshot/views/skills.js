// Screenshot view of Skills (--view skills), including proposed edits in the scratch workspace.
const fs = require('node:fs');
const path = require('node:path');
const { recordProposals } = require('@craftorio/engine/domains/agents/learnings-inbox');

function seed({ args, ws }) {
  if (args.mode === 'empty') return;
  const file = 'skills/test-evidence/SKILL.md';
  const before = 'Save the test output.';
  const after = 'Save the first failing assertion and the test command before retrying.';
  const target = path.join(ws.root, file);
  const runId = 'demo-feature-run-20261212';
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `---\nname: test-evidence\ndescription: Records failures for the next reviewer.\n---\n\n${args.mode === 'stale' ? after : before}\n`);
  recordProposals(ws.root, {
    trigger: { kind: 'repeat', workflow: 'feature.yaml', step: 'suite', runId, focus: 'The suite step failed npm test 3 times.' },
    proposals: [{
      file,
      diff: `--- a/${file}\n+++ b/${file}\n@@ -6 +6 @@\n-${before}\n+${after}\n`,
      evidence: { runId, lines: ['suite: npm test exited 1', 'suite: the same assertion failed on the third attempt'] },
    }],
  });
}

module.exports = {
  modes: ['empty', 'stale'],
  seed,
};
