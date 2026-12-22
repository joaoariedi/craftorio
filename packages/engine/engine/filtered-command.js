// @ts-check
// The suite's command restricted to some test files (moved out of suite-step.js, #218, which re-exports
// it): `filteredCommand(command, files, cwd)` → the command, or null when it cannot take files.
// - npm/pnpm/yarn test: the files after `--`, the project's runner gets them;
// - a package script without arguments of its own (#324: `npm run test:e2e -- <feature files>` reaches
//   `playwright test` after `bddgen`; pnpm and yarn pass them on without `--`); #218: an npm script
//   whose only arguments are flags after `--` (release.yaml's `npm run test:e2e -- --all-lanes`) gets
//   the files after them;
// - pytest, node --test without files of its own;
// - #684: `cd <dir> && <one of these>`, the files relative to <dir> (cdPrefix: the folder and the rest).
// `cwd` (the checkout): a package script that compiles first (`tsc -p . && node --test dist/test`)
// cannot take them, node ran the .ts source itself (ERR_MODULE_NOT_FOUND, exploratory run
// 20261126-093311-93fd1414): null, the whole suite runs instead.
// TEST_FILE: a test file in a command line (also suite-step.js's runningTestFiles).

'use strict';

const path = require('path');
const { compilesFirst, packageScript } = require('./package-script');
const { cdPrefix } = require('./suite-command-parts');

const TEST_FILE = /[^\s"']*(?:\.(?:test|spec)\.[cm]?[jt]sx?|(?:^|[\\/])test_[^\s"'\\/]+\.py|_test\.(?:py|go))(?=["'\s]|$)/g;
// `npm run <script>`, maybe with flags of its own after `--`
const NPM_RUN = /^npm run(?:-script)? [\w:.-]+( -- --[\w-]+(?: --[\w-]+)*)?$/;

/** @param {string} command @param {string[]} files @param {string|null} [cwd] */
function filteredCommand(command, files, cwd = null) {
  const c = String(command || '').trim();
  if (!c || !files.length) return null;
  // #684: the command after `cd <dir> &&`, with the files relative to <dir>
  const cd = cdPrefix(c);
  if (cd) {
    const inDir = (f) => { const s = String(f).replace(/\\/g, '/'); return s.startsWith(`${cd.dir}/`) ? s.slice(cd.dir.length + 1) : f; };
    const inner = filteredCommand(cd.rest, files.map(inDir), cwd ? path.resolve(cwd, cd.dir) : null);
    return inner && `${c.slice(0, c.length - cd.rest.length)}${inner}`;
  }
  const script = packageScript(c, cwd);
  if (script && compilesFirst(script)) return null;
  const list = files.map((f) => (/[\s"&|<>^()]/.test(f) ? `"${f}"` : f)).join(' ');
  if (/^(npm|pnpm|yarn)( run)? (test|t)$/.test(c)) return `${c} -- ${list}`;
  const npmRun = NPM_RUN.exec(c);
  if (npmRun) return npmRun[1] ? `${c} ${list}` : `${c} -- ${list}`;
  if (/^(pnpm|yarn)( run)? [\w:.-]+$/.test(c)) return `${c} ${list}`;
  if (/^((uv|poetry) run )?(python3? -m )?pytest\b/.test(c)) return `${c} ${list}`;
  if (/^node\b.*\s--test\b/.test(c) && !new RegExp(TEST_FILE.source).test(c)) return `${c} ${list}`;
  return null;
}

// The reason a command filteredCommand cannot narrow gives (suite-step.js: the base check, a narrowed
// round; #495 suite-test-files.js)
/** @param {string} command */
const singleFilesMessage = (command) => `\`${command}\` cannot run single test files`;

module.exports = {
  cdPrefix,
  filteredCommand,
  singleFilesMessage,
  TEST_FILE,
};
