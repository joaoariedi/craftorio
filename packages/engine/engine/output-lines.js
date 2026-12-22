// @ts-check
// What a command's output is read with (#50, split from packages/engine/engine/suite-step.js):
// clean(text) without the terminal's colour codes, fileOf(loc, cwd) the file a location names, testFileOf
// (#684) the project's test file a reporter names from a subfolder. Used by the suite step (suite-step.js,
// affected-tests.js) and the check step's comparison with the base (check-findings.js).

'use strict';

const fs = require('fs');
const path = require('path');

// the text without ANSI colour codes, nor (#688) the other terminal sequences a reporter writes (cursor
// moves, line erases, hidden cursor: `\x1b[2K`, `\x1b[1A`, `\x1b[?25l`)
const clean = (s) => String(s || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');

// 'C:\\x\\test\\a.test.js:12:3' / 'file:///x/a.test.js:12:3' → the file, relative to cwd when inside it
function fileOf(loc, cwd) {
  let f = String(loc || '').trim().replace(/^'|'$/g, '').replace(/\\\\/g, '\\').replace(/^file:\/\/\/?/, '').replace(/:\d+(?::\d+)?$/, '');
  if (cwd && path.isAbsolute(f)) {
    const rel = path.relative(cwd, f);
    if (!rel.startsWith('..')) f = rel;
  }
  return f.split(path.sep).join('/');
}

// #684: the project's file a reporter names, relative to `root`: a command that runs in a subfolder
// (`cd frontend && npm run e2e`, `dir` frontend) names it relative to that folder, and Playwright without
// its spec extension (`e2e/arquivos` → frontend/e2e/arquivos.spec.ts); the name as given when no file matches.
const SPEC_EXTS = ['spec', 'test'].flatMap((kind) => ['ts', 'js', 'tsx', 'jsx', 'mts', 'cts', 'mjs', 'cjs'].map((ext) => `.${kind}.${ext}`));
const isFile = (root, rel) => { try { return fs.statSync(path.join(root, rel)).isFile(); } catch { return false; } };
/** @param {string} file @param {string|null|undefined} root @param {string|null} [dir] */
function testFileOf(file, root, dir = null) {
  if (!file || !root) return file;
  const slash = (f) => f.split(path.sep).join('/').replace(/\\/g, '/');
  const rel = (f) => slash(path.isAbsolute(f) ? path.relative(root, f) : f);
  const sub = dir ? rel(dir).replace(/^\.\/?/, '').replace(/\/+$/, '') : '';
  const own = rel(file);
  const bases = [sub ? path.posix.join(sub, own) : '', own].filter((f) => f && !f.startsWith('../'));
  return bases.flatMap((base) => [base, ...SPEC_EXTS.map((ext) => `${base}${ext}`)]).find((f) => isFile(root, f)) || file;
}

module.exports = {
  clean,
  fileOf,
  testFileOf,
};
