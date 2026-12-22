// @ts-check
// The repository's own instructions for an isolated agent whose CLI loads none (#45): Claude Code drops
// CLAUDE.md together with the checkout's settings (`--setting-sources ''`, #468), so the engine composes
// them and the adapter passes the file (packages/engine/engine/run/sessions.js sessionInstructions,
// docs/agents/capabilities.md). `instructionsRoot`: the repository folder an agent works in;
// `composeInstructions`: CLAUDE.md with repository-local imports, or AGENTS.md, from the root and
// the folders of the run's Expected files (#726).
// Every file is checked by its real path: nothing outside the repository is read. `instructionsExcludes`:
// the workspace's own instruction files, which no Claude agent of a run loads (#43).

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  canonicalPath,
  isUnder,
} = require('./worktree');

const ROOT_FILES = ['CLAUDE.md', 'AGENTS.md'];
// Claude Code's own limit on imports that import
const MAX_HOPS = 5;
const NESTED_BYTES = 32 * 1024;

/**
 * The first of `roots` that holds `dir`; null in the run folder (or with no root): an agent there works on
 * no repository, and the folders above it (the workspace's own AGENTS.md, #43) are never searched.
 * @param {string} dir
 * @param {{ runDir: string, roots: unknown[] }} where
 * @returns {string | null}
 */
function instructionsRoot(dir, { runDir, roots }) {
  if (isUnder(runDir, dir)) return null;
  for (const root of roots) if (typeof root === 'string' && root && isUnder(root, dir)) return canonicalPath(root);
  return null;
}

const MAX_IMPORT = 1024;

// The text without its code: fenced blocks, and what is between two runs of backticks in one line. No
// backtracking expression over the text: the repository controls it, and must not slow the app down.
function withoutCode(text) {
  let fence = null;
  const out = [];
  for (const line of text.split('\n')) {
    const mark = /^ {0,3}(```|~~~)/.exec(line)?.[1];
    if (fence) { if (mark === fence) fence = null; continue; }
    if (mark) { fence = mark; continue; }
    const parts = line.split(/`+/);
    // an odd run opens no code: its text stays
    out.push(parts.filter((_, i) => i % 2 === 0 || i === parts.length - 1).join('`'));
  }
  return out.join('\n');
}

// The `@path` imports of an instructions file, outside code and HTML comments
function importsOf(text) {
  const prose = withoutCode(text).replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  return [...prose.matchAll(/(?:^|\s)@((?:[^\s\\]|\\.)+)/g)].map((m) => m[1].replace(/\\ /g, ' ')).filter((p) => p.length <= MAX_IMPORT);
}

/** @param {string} top @param {string[]} expectedPaths */
function instructionFolders(top, expectedPaths) {
  const folders = new Map();
  for (const entry of expectedPaths) {
    const parent = entry.endsWith('/') ? entry : path.dirname(entry);
    const relative = path.relative(top, path.resolve(top, parent));
    if (!relative || path.isAbsolute(relative) || relative.split(path.sep)[0] === '..') continue;
    const segments = relative.split(path.sep);
    segments.forEach((_, index) => folders.set(segments.slice(0, index + 1).join(path.sep), index + 1));
  }
  return [...folders.keys()].sort((a, b) => folders.get(a) - folders.get(b));
}

/**
 * @param {string} root the repository's folder
 * @param {string[]} [expectedPaths] repository-relative paths from the run's Expected files
 * @returns {{ files: string[], text: string, refused: string[], overCap?: string[] }} files: what was read, by its path in the
 *   repository; refused: the imports (and root files) that leave it, as `<file>: @<import>`
 */
function composeInstructions(root, expectedPaths = []) {
  const top = canonicalPath(root);
  const files = [];
  const parts = [];
  const refused = [];
  const overCap = [];
  const seen = new Set();
  let remaining = Infinity; // the budget applies only after the root and its imports

  // the file's real path when it is a file of the repository; 'outside' when it leaves it; else null
  const inRepository = (file) => {
    const real = canonicalPath(file);
    if (!isUnder(top, real) || path.relative(top, real).toLowerCase().split(path.sep).includes('.git')) return 'outside';
    try { return fs.statSync(real).isFile() ? real : null; } catch { return null; }
  };

  const load = (real, hops) => {
    if (seen.has(real)) return true;
    const rel = path.relative(top, real).replace(/\\/g, '/');
    let text;
    try {
      const size = remaining === Infinity ? 0 : fs.statSync(real).size;
      if (size > remaining) {
        overCap.push(rel);
        seen.add(real);
        return true;
      }
      text = fs.readFileSync(real, 'utf8').replace(/^﻿/, '');
      if (text.includes('\0')) return false; // not a text file
      const bytes = Math.max(size, Buffer.byteLength(text));
      if (bytes > remaining) {
        overCap.push(rel);
        seen.add(real);
        return true;
      }
      remaining -= bytes;
    } catch { return false; }
    seen.add(real);
    files.push(rel);
    parts.push(`Contents of ${rel}:\n\n${text.trim()}`);
    for (const target of hops < MAX_HOPS ? importsOf(text) : []) {
      // "@docs/rules.md." at the end of a sentence
      const names = [...new Set([target, target.replace(/[.,;:!?)]+$/, '')])].filter(Boolean);
      for (const name of names) {
        const file = /^~(?:[\\/]|$)/.test(name) ? path.join(os.homedir(), name.slice(1)) : path.resolve(path.dirname(real), name);
        const found = inRepository(file);
        if (!found) continue;
        if (found === 'outside') refused.push(`${rel}: @${name}`);
        else load(found, hops + 1);
        break;
      }
    }
    return true;
  };

  const loadFolder = (folder) => {
    for (const name of ROOT_FILES) {
      const relative = path.join(folder, name);
      const found = inRepository(path.join(top, relative));
      if (found === 'outside') refused.push(relative.split(path.sep).join('/'));
      else if (found && load(found, 0)) break;
    }
  };
  loadFolder('');
  remaining = NESTED_BYTES;
  for (const folder of instructionFolders(top, expectedPaths)) loadFolder(folder);
  const text = files.length ? `The instructions of the repository you work in (its ${files.join(', ')}):\n\n${parts.join('\n\n---\n\n')}\n` : '';
  return { files, text, refused, ...(overCap.length ? { overCap } : {}) };
}

/**
 * #43: the instruction files of the workspace's root, as Claude Code's `claudeMdExcludes`: a worktree is under
 * the workspace, and a CLI that loads the folders above its own would take the Oracle's role (and a CLAUDE.md
 * of the user there would leave out the repository's AGENTS.md). Absolute paths, real and as given. The setting
 * is a list of globs: a character with a meaning there is `?` (any one character).
 * @param {string} root the workspace's folder
 * @returns {string[]}
 */
function instructionsExcludes(root) {
  const dirs = new Set([canonicalPath(root), path.resolve(root)]);
  return [...dirs].flatMap((dir) => ROOT_FILES.map((name) => path.join(dir, name).split(path.sep).join('/').replace(/[\\[\](){}*?"]/g, '?')));
}

module.exports = {
  composeInstructions,
  instructionsExcludes,
  instructionsRoot,
};
