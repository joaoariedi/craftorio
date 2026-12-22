// #178: the releases module's contract (packages/engine/domains/releases/index.js): the exports added with
// #581 (branchRoles, deployBranches) called with a fixture, their result checked against their declared type
// (helpers/module-contract.js); the older exports stay in the shrinking allowance (helpers/exports-without-contract.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { allowanceOf, checkContract } = require('../helpers/module-contract');

const ENTRY = path.join(__dirname, '..', '..', 'domains', 'releases', 'index.js');

test('#178 the releases entry keeps its contract', async (t) => {
  const repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'releases-contract-178-')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true, maxRetries: 3 }));
  fs.mkdirSync(path.join(repo, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.github', 'workflows', 'deploy.yml'), [
    'on:',
    '  push:',
    '    branches: [main]',
    'jobs:',
    '  deploy:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: npm publish',
    '',
  ].join('\n'));
  // the git boundary: a repository with no history to read
  const noGit = async () => null;
  const fixtures = {
    branchRoles: { args: [repo, noGit, { defaultBranch: 'main', deploysFrom: ['main'] }] },
    deployBranches: { args: [repo] },
    // #613: a folder with no history and no fetch: nothing goes up
    whatGoesUp: { args: [{ repo, work: 'main', production: 'release', fetch: false }] },
    // #687: a CI on push to main only: no tag starts it
    ciOnTag: { args: [repo] },
    // #686: an issue the platform answers with its labels (the reader is the CLI's boundary)
    readIssueLabels: { args: [{ platform: { id: 'github', cli: 'gh', apiHostArgs: () => [] }, repo: { host: 'github.com', path: 'o/r' }, reader: async () => ({ labels: [{ name: 'bug' }] }), numbers: [7] }] },
    // #686: a folder git cannot read (the injected git answers null): no commit
    baseCommitsSince: { args: [repo, 'v1.0.0', 'main', () => null] },
    // #685: a run folder that already has its summary is left as it is
    leaveRunSummary: { args: [repo, null] },
    // #685: a shipped release run's summary, from its steps
    releaseRunSummary: { args: [{ tag: 'v1.2.0', steps: { unit: { output: { kind: 'suite', status: 'passed', passed: 3, failed: 0 } } } }] },
  };
  const r = await checkContract({ entryFile: ENTRY, fixtures, allowance: allowanceOf('releases') });
  assert.deepEqual(r.problems, []);
});
