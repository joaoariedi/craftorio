// @ts-check
// `type: format_check` (#282): the Style workflow's proof that the run's diff is formatting only, with no agent
// and no model call. The files changed since the base (affected-tests.js changedFiles: committed, uncommitted
// and untracked), each read at the merge-base and on disk, go through engine/format-only.js formatOnly. A
// proof that passes commits what the formatter left uncommitted (`style: format with the project formatter
// (#n)`, nobody else commits in a style run); one that fails names the files: the change is a refactor, and
// the workflow stops the run as failed (workflows/style.yaml).

'use strict';

const fs = require('fs');
const path = require('path');
const { git } = require('../worktree');
const { changedFiles } = require('../import-graph');
const { buildCommitMessage } = require('../conventional-commits');
const { formatOnly } = require('../format-only');
const testPaths = require('../test-paths');
const { render } = require('./templates');

// a file's text, or null when it does not exist there
const readOrNull = (file) => {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
};

const methods = {
  // Output: { kind: 'format_check', status: pass | fail | skipped, files, reason, message, round, commit? }
  // (files: every file the formatter touched on a pass, the ones that are more than formatting on a fail);
  // skipped without a checkout or a base, in a simulated run (no formatter ran) or when git cannot be read.
  async runFormatCheckStep(step, st) {
    const dir = this.ctx.worktree_dir;
    const base = this.worktree?.base || render(this.wf.orchestrator?.worktree?.base || '', this.ctx).trim();
    const skipped = (why) => ({ status: 'skipped', files: [], reason: '', message: `Format check skipped: ${why}.` });
    let result;
    if (!dir || !fs.existsSync(dir)) result = skipped('the run has no checkout');
    else if (this.machine?.simulated) result = skipped('a simulated run');
    else if (!base) result = skipped('the run has no base branch');
    else {
      try {
        result = await this.formatProof(dir, base);
      } catch (e) {
        result = skipped(`the run's diff could not be read (${String(e.message).split('\n')[0]})`);
      }
    }
    const output = { kind: 'format_check', round: st.visits, ...result };
    this.emitEvent('log', { level: output.status === 'fail' ? 'warn' : 'info', kind: 'format_check', step_id: step.id, status: output.status, files: output.files, message: `${step.id}: ${output.message.split('\n')[0]}` });
    return output;
  },

  // The proof on the checkout at `dir` against `base`, then the formatter's commit when it passes
  async formatProof(dir, base) {
    const root = await git(['rev-parse', '--show-toplevel'], dir);
    const from = await git(['merge-base', base, 'HEAD'], root).catch(() => base);
    const files = await changedFiles(root, base);
    if (!files.length) return { status: 'pass', files: [], reason: '', message: 'The formatter changed nothing.' };
    const changes = [];
    for (const file of files) {
      const before = await git(['show', `${from}:${file}`], root).catch(() => null);
      changes.push({ file, before, after: readOrNull(path.join(root, file)) });
    }
    const proof = formatOnly(changes);
    if (proof.status === 'fail') return { ...proof, message: `${proof.reason}. Run it through the refactor or chore workflow instead.` };
    const commit = await this.commitFormatting(root);
    // a passing proof lists every file the formatter touched (formatOnly lists only the ones that failed)
    return { ...proof, files, message: `${files.length} file(s) changed, formatting only${commit ? ` (committed ${commit.slice(0, 8)})` : ''}.`, ...(commit ? { commit } : {}) };
  },

  // What the formatter left uncommitted, as a Conventional Commit (#279); null when nothing is left
  async commitFormatting(root) {
    const files = (await testPaths.localChanges(root)).sort();
    if (!files.length) return null;
    await git(['add', '-A', '--', ...files], root);
    await git(['commit', '-m', buildCommitMessage({ type: 'style', subject: 'format with the project formatter', issues: this.issueNumbers() })], root);
    return git(['rev-parse', 'HEAD'], root);
  },
};

module.exports = { methods };
