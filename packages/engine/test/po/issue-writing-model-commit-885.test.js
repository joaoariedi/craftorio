// #885: the issues a discovery card becomes (proposeCommit) are written on the configured issue model too,
// and clearing a saved one goes back to the next in the order. No model call: providers.runTurn is stubbed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const providers = require('../../engine/providers');
const productOwner = require('../../domains/po/product-owner');
const agents = require('../../domains/agents/agents');

const OPUS = { model: 'claude-opus-5-5', effort: 'medium' };

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'issue-model-commit-885-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('#885 the issues of a discovery card are written on the configured issue model', async (t) => {
  const dir = tmp(t);
  const real = providers.runTurn;
  t.after(() => { providers.runTurn = real; });
  const turns = [];
  providers.runTurn = async ({ model, effort }) => { turns.push({ model, effort }); return { text: 'no json', usage: {}, costUsd: 0 }; };
  await productOwner.proposeCommit({
    backlogDir: dir, projectId: 'demo', folder: dir, workflows: [], resolveCommand: () => ({ file: 'claude', args: [] }),
    skillsDirs: [path.join(__dirname, '..', '..', '..', '..', 'skills')],
    card: { id: 'c1', title: 'Weekly totals', type: 'prd', document: '## Acceptance criteria\n\n- [ ] Totals per week' },
    agent: { model: 'claude-sonnet-5-5', effort: 'low', issueModel: OPUS },
  });
  assert.deepEqual(turns, [OPUS]);
});

test('#885 null clears the Product Owner\'s saved issue model', (t) => {
  const dir = tmp(t);
  agents.saveAgent(dir, 'product-owner', { issueModel: OPUS });
  assert.equal('issueModel' in agents.saveAgent(dir, 'product-owner', { issueModel: null }), false);
});
