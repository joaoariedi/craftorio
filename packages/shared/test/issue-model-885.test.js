// #885: packages/shared/issue-model.js, the details the acceptance tests do not reach: a malformed stored
// choice, a partial one, and the estimates' anchor.
const test = require('node:test');
const assert = require('node:assert/strict');
const IssueModel = require('@craftorio/shared/issue-model');
const registry = require('@craftorio/shared/providers');

const OPUS = { model: 'claude-opus-5-5', effort: 'medium' };

test('#885 a malformed stored choice is skipped, never thrown', () => {
  for (const bad of [null, 'claude-opus-5-5', {}, { model: 'not a model!' }, { model: OPUS.model, effort: 'ultra' }]) {
    assert.deepEqual(IssueModel.chosen({ issueModel: bad }, { issueModel: OPUS }), OPUS);
    assert.deepEqual(IssueModel.chosen({ issueModel: bad }, null), IssueModel.DEFAULT);
  }
});

test('#885 a choice without an effort is saved at the default one', () => {
  assert.deepEqual(IssueModel.checked({ model: ' claude-opus-5-5 ' }), { model: OPUS.model, effort: 'high' });
});

test('#885 every offered Claude model has an estimate, Fable retains the measured US$ 3', () => {
  assert.equal(IssueModel.estimateUsd('claude-fable-5-2'), 3);
  for (const m of registry.byId('claude').models) assert.ok(IssueModel.estimateUsd(m) > 0, m);
});
