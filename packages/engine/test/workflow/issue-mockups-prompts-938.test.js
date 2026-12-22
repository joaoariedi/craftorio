// #938 the prompts that read an issue's mockups: feature's developer and UI reviewer get the files the run's start
// prepared (issue_mockups), the same for both; a signed decision the issue names prevails over an older image there and
// in pr-review; plan-to-issues reports such a difference apart from the body.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { evalExpr, render } = require('../../engine/run/templates');

const raw = (name) => yaml.load(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'workflows', name), 'utf8'));
const step = (name, id) => raw(name).steps.find((s) => s.id === id);
// the part of a prompt about the mockups: from its `{% set mocks … %}` to the end of its first block
const mockupPart = (prompt) => {
  const from = prompt.slice(prompt.indexOf('{% set mocks'));
  return from.slice(0, from.indexOf('{% endif %}') + '{% endif %}'.length);
};
const LINKED = 'Follow [menu.png](https://example.com/menu.png).';
const PREPARED = [{ file: 'menu.png', ref: 'https://example.com/menu.png', path: '/runs/r1/evidence/mockups/menu.png', issues: ['7'] }];
const context = (issue_mockups) => ({ inputs: { task: LINKED, docs_folder: '' }, run_dir: '/runs/r1', ...(issue_mockups ? { issue_mockups } : {}) });
const reviewer = () => step('feature.yaml', 'code_review').prompt;

test('#938 the developer and the UI reviewer get the same prepared files', () => {
  for (const prompt of [step('feature.yaml', 'develop').prompt, reviewer()]) {
    const part = mockupPart(prompt);
    assert.match(render(part, context(PREPARED)), /- `menu\.png`: \/runs\/r1\/evidence\/mockups\/menu\.png/);
    assert.doesNotMatch(render(part, context(PREPARED)), /download/);
    assert.match(render(part, context()), /- `menu\.png`: https:\/\/example\.com\/menu\.png/, 'a run started before has the link');
    assert.equal(render(part, context([])).trim(), '', 'nothing about mockups when none was prepared');
  }
});

test('#938 the developer looks at its screens once more only when the run has mockups', () => {
  const { when } = step('feature.yaml', 'developer_screenshots').transitions[0];
  const asks = (mockups) => !!evalExpr(when, { ...context(mockups), output: { taken: true }, vars: {} });
  assert.deepEqual([asks(PREPARED), asks(), asks([])], [true, true, false]);
});

test('#938 a signed decision prevails over an older image in both UI reviews; without one feature still blocks', () => {
  assert.match(reviewer(), /signed decision prevails over an older mockup/);
  assert.match(reviewer(), /Without that line the difference is blocking/);
  assert.match(step('pr-review.yaml', 'ui_review').prompt, /the decision prevails over the older frame/);
});

test('#938 plan-to-issues answers the differences per issue, with the signed document and the decision', () => {
  const { prompt, output_schema: schema } = step('write-doc.yaml', 'plan_to_issues');
  const issue = schema.properties.stages.items.properties.issues.items;
  assert.equal(issue.required.includes('mockup_differences'), false, 'an issue without images says nothing');
  assert.deepEqual(issue.properties.mockup_differences.items.required, ['image', 'difference', 'document', 'decision']);
  assert.match(prompt, /mockup_differences/);
});
