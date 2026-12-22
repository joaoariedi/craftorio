// #721 (map N34): the deep analysis's notice with nothing found says so plainly, never "0 things deserve attention:
// open the project to see them"; with something found it still counts it and invites to open the project.
const test = require('node:test');
const assert = require('node:assert/strict');

const { deepAnalysisNotice } = require('../../domains/workspace/notifications');

const PROJECT = { id: 'loja-web', name: 'loja-web' };
const ready = (attention) => ({ status: 'ready', attention });

test('#721 nothing found: a plain "nothing needs you", no zero and no invitation', () => {
  const n = deepAnalysisNotice({ project: PROJECT, analyses: { security: ready(0), quality: ready(0), map: ready(0) } });
  assert.equal(n.event, 'analysis-ready');
  assert.equal(n.body, 'Nothing needs you.');
});

test('#721 a failed part with nothing found in the rest: the retry, no zero count', () => {
  const n = deepAnalysisNotice({ project: PROJECT, analyses: { security: ready(0), quality: { status: 'failed', error: 'x' }, map: ready(0) } });
  assert.equal(n.event, 'analysis-failed');
  assert.doesNotMatch(n.body, /\b0\b/);
  assert.match(n.body, /try again/);
});

test('#721 something found: still counted, with the invitation', () => {
  const n = deepAnalysisNotice({ project: PROJECT, analyses: { security: ready(2), quality: ready(0), map: ready(0) } });
  assert.match(n.body, /^2 things deserve attention: open the project/);
});
