// @ts-check
// The commit and the branch checked out in a folder, read from git's own files (#657): the engine asks them on every
// step, gate and list, often where nothing may run in between, and starting a git for each held its thread. `headOf(dir)`
// gives { commit, branch }: commit null on a branch without a commit, branch null on a detached HEAD; null when `dir`
// is in no repository. What the files do not say plainly (the reftable format, a symbolic ref to another one) is asked
// to git (engine-git.js gitSync).

'use strict';

const fs = require('fs');
const path = require('path');
const { gitSync } = require('./engine-git');

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** @param {string} file @returns {string | null} */
const textOf = (file) => { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return null; } };

/** The git folder of the checkout `dir` is in: its `.git`, or the folder a worktree's `.git` file names. @param {string} dir */
function gitDirOf(dir) {
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    const dotGit = path.join(at, '.git');
    let st = null;
    try { st = fs.statSync(dotGit); } catch { /* the parent's */ }
    if (st?.isDirectory()) return dotGit;
    const named = st && /^gitdir: (.+)$/m.exec(textOf(dotGit) || '');
    if (named) return path.resolve(at, named[1].trim());
    if (at === path.dirname(at)) return null;
  }
}

/** A branch's commit: its own file, else the packed refs. undefined: the files do not say. @param {string} common @param {string} ref */
function refCommit(common, ref) {
  const own = textOf(path.join(common, ...ref.split('/')));
  if (own) return SHA.test(own) ? own : undefined;
  const packed = textOf(path.join(common, 'packed-refs')) || '';
  return packed.split('\n').find((l) => l.trimEnd().endsWith(` ${ref}`))?.split(' ')[0] || undefined;
}

/** @param {string} dir @param {string[]} args */
const ask = (dir, args) => { try { return gitSync(dir, args, { timeout: 10000 }).trim() || null; } catch { return null; } };

/** @param {string} dir @returns {{ commit: string | null, branch: string | null } | null} */
function headOf(dir) {
  const gitDir = dir ? gitDirOf(dir) : null;
  const head = gitDir && textOf(path.join(gitDir, 'HEAD'));
  if (gitDir && head && SHA.test(head)) return { commit: head, branch: null };
  const ref = /^ref: (refs\/heads\/\S+)$/.exec(head || '')?.[1];
  const commit = gitDir && ref && refCommit(path.resolve(gitDir, textOf(path.join(gitDir, 'commondir')) || '.'), ref);
  if (ref && commit) return { commit, branch: ref.slice('refs/heads/'.length) };
  if (!dir || !fs.existsSync(dir) || !ask(dir, ['rev-parse', '--git-dir'])) return null;
  return { commit: ask(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']), branch: ask(dir, ['symbolic-ref', '--short', '-q', 'HEAD']) };
}

module.exports = { headOf };
