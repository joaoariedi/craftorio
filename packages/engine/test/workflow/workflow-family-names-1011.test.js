const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadWorkflow } = require('../../engine/workflow');

test('#1011 the six code families and their variants share the agreed group names in workflow order', () => {
  const expected = {
    feature: ['Tests', 'Develop', 'Review', 'Validate', 'Merge'],
    fix: ['Develop', 'Review', 'Validate', 'Merge'],
    chore: ['Develop', 'Review', 'Validate', 'Merge'],
    test: ['Tests', 'Merge'],
    'test-backfill': ['Tests', 'Merge'],
    perf: ['Tests', 'Develop', 'Validate', 'Review', 'Merge'],
    refactor: ['Tests', 'Develop', 'Validate', 'Review', 'Merge'],
  };
  for (const [family, names] of Object.entries(expected)) {
    const file = path.resolve(__dirname, '../../../../workflows', family + '.yaml');
    assert.deepEqual(loadWorkflow(file).groups.map(group => group.name), names, family);
  }
});
