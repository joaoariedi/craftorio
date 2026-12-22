// #865: the import's CI reading says what the CI checks from its triggers: a GitHub workflow that runs only on push
// runs after the merge (ci: release, "runs after the merge, not on the pull requests"), one with a pull_request event
// checks each pull request (ci: pr+release, today's text). The engine's own CI wait (ciKindOf with no option, the run
// defaults) still counts a push on every branch as a check of the pull request's commits.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { read } = require('../../domains/project/import-readings');
const { ciKindOf } = require('../../engine/ci-triggers');

/** a folder (no git) whose only CI file is a GitHub workflow with this `on:` @param {any} t @param {string} on */
function project(t, on) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-ci-865-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), `name: ci\n${on}\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n`);
  return dir;
}

const ciOf = async (/** @type {string} */ folder) => (await read('ci', { folder })).facts.find((f) => f.key === 'ci')?.value;

test('#865 a CI that runs only on push, on every branch, is read as running after the merge', async (t) => {
  const folder = project(t, 'on: push');
  assert.equal(await ciOf(folder), 'release');
  // the engine's CI wait is unchanged: a push on the run's branch checks the pull request's commits
  assert.equal(ciKindOf(folder, { base: 'main' }), 'pr+release');
});

test('#865 a CI that runs only on pushes to main is read as running after the merge', async (t) => {
  assert.equal(await ciOf(project(t, 'on:\n  push:\n    branches: [main, develop]')), 'release');
});

test('#865 a CI with a pull_request trigger still checks each pull request', async (t) => {
  assert.equal(await ciOf(project(t, 'on: [push, pull_request]')), 'pr+release');
  assert.equal(await ciOf(project(t, 'on:\n  pull_request_target:\n    branches: [main]')), 'pr+release');
});
