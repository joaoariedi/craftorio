// #607: scripts/e2e-inventory.js counts a step definition as used when any example row of a Scenario Outline uses it, not
// only the first one: a whole phrase may come from a cell (the import's all-right.feature).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { inventory } = require('../scripts/e2e-inventory');

test('a definition only a later example row uses is not reported as unused', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inventory-outline-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'features', 'steps'), { recursive: true });
  fs.writeFileSync(path.join(root, 'features', 'a.feature'), [
    'Feature: A', '  Scenario Outline: Import <what>', '    Given <what> is ready', '    Examples:',
    '      | what     |', '      | a folder |', '      | a clone  |', '',
  ].join('\n'));
  fs.writeFileSync(path.join(root, 'features', 'steps', 'a.steps.js'), [
    "const { Given } = require('./fixtures');",
    "Given('a folder is ready', () => {});", "Given('a clone is ready', () => {});", "Given('nobody asks', () => {});", '',
  ].join('\n'));
  const inv = inventory({ root });
  assert.deepEqual(inv.unusedDefinitions.map((d) => d.pattern), ['nobody asks']);
  assert.equal(inv.scenarios[0].definitions[0].pattern, 'a folder is ready', 'the scenario itself resolves with its first row');
});
