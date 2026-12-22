// A red suite at a human gate. The event schema is taken from the recorded run stream.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const RUN_ID = '20261212-100000-00000714';
const APPROVAL_ID = 'suite-2';
const ISSUES = [{ number: 714, title: 'Check the router', body: '- [ ] Preserve HTTP status\n- [ ] Check downstream timeout' }];
const OLD_FAILURE = ['only an obsolete test fails', 'test/obsolete.test.js', 'Error: obsolete output'];
const HEADER_FAILURE = ['returns a cache header', 'test/headers.test.js', 'Error: cache header is missing'];
const TIMEOUT_FAILURE = ['limits a delayed request', 'test/timeouts.test.js', 'Error: request deadline exceeded'];
const HEADER_DETAIL = 'actual header value was undefined';
const TIMEOUT_DETAIL = 'timeout used fallback configuration';

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function failureBlock([name, file, error], detail) {
  return `test at ${file}:10:1\n✖ ${name} (1ms)\n  ${error}\n    ${detail}\n`;
}

function gateRun(t, { moved = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-gate-714-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const repo = path.join(root, 'project');
  const worktree = path.join(root, 'run-checkout');
  const runDir = path.join(root, RUN_ID);
  fs.mkdirSync(repo);
  fs.mkdirSync(path.join(runDir, 'logs'), { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.invalid');
  git(repo, 'config', 'user.name', 'Test');
  fs.writeFileSync(path.join(repo, 'router.txt'), 'base checkout contents\n');
  git(repo, 'add', 'router.txt');
  git(repo, 'commit', '-qm', 'Start router');
  const startingBase = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'worktree', 'add', '-qb', 'feature/router', worktree);
  fs.writeFileSync(path.join(worktree, 'router.txt'), 'run checkout contents\n');
  git(worktree, 'add', 'router.txt');
  git(worktree, 'commit', '-qm', 'Preserve HTTP status');

  if (moved) {
    fs.writeFileSync(path.join(repo, 'base-only.txt'), 'base moved while the run was active\n');
    git(repo, 'add', 'base-only.txt');
    git(repo, 'commit', '-qm', 'Change base independently');
  }
  const currentBase = git(repo, 'rev-parse', 'HEAD');

  const events = fs.readFileSync(path.join(__dirname, 'oracle-gate-714.events.jsonl'), 'utf8').trim().split('\n')
    .map((line) => line
      .replaceAll('RUN_CHECKOUT', () => JSON.stringify(worktree).slice(1, -1))
      .replace('PROJECT_CHECKOUT', () => JSON.stringify(repo).slice(1, -1))
      .replace('STARTING_BASE', startingBase))
    .map((line) => JSON.parse(line));
  function writeEvents(rows) {
    fs.writeFileSync(path.join(runDir, 'events.jsonl'), rows.map((event) => JSON.stringify(event)).join('\n') + '\n');
  }
  writeEvents(events);
  fs.writeFileSync(path.join(runDir, 'logs', 'suite-1.log'), '✖ failing tests:\n\n' + failureBlock(OLD_FAILURE, 'from a previous round'));
  fs.writeFileSync(path.join(runDir, 'logs', 'suite-2.log'), '✖ failing tests:\n\n'
    + failureBlock(HEADER_FAILURE, HEADER_DETAIL) + '\n' + failureBlock(TIMEOUT_FAILURE, TIMEOUT_DETAIL));
  return { root, repo, worktree, runDir, events, writeEvents, startingBase, currentBase };
}

module.exports = { gateRun, git, RUN_ID, APPROVAL_ID, ISSUES, OLD_FAILURE, HEADER_FAILURE, TIMEOUT_FAILURE, HEADER_DETAIL, TIMEOUT_DETAIL };
