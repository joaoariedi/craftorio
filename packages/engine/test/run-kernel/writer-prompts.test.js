// Check the effective instructions in each supported language and in mixed runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { SKILLS, skillsPrompt, flat } = require('../reuse-pass-text');

for (const family of ['unit', 'e2e']) {
  test(`every ${family} test writer gets the relevant failure scenarios`, () => {
    const names = fs.readdirSync(SKILLS).filter(name => name.startsWith(`${family}-test-writer-`));
    assert.ok(names.length > 0);
    for (const name of names) {
      const text = flat(skillsPrompt([name], 'test_writer'));
      const checks = family === 'unit'
        ? ['smallest change', 'insufficient input', 'retry or resume', 'same boundary',
          'protected acceptance tests intact', 'already covered and unverified']
        : ['failure between steps', 'existing scenario first', 'within the suite budget', 'internal edge cases'];
      for (const expected of checks) assert.ok(text.includes(expected), `${name} lacks ${expected}`);
    }
  });
}

test('mixed languages deliver each shared testing policy once', () => {
  const text = skillsPrompt(['unit-test-writer-js', 'unit-test-writer-rust',
    'e2e-test-writer-js', 'e2e-test-writer-rust'], 'test_writer');
  assert.equal(text.split('Challenge the decision before writing tests').length, 2);
  assert.equal(text.split('failure between').length, 2);
});
