// Platform literals (issue #351, a rule of the check command since #654): the GitHub / GitLab
// differences live in the platform adapters (packages/shared/platforms/). Every source file
// (scripts/source-tree.js sourceFiles) is walked for the platform ids in platform position ('github',
// 'gitlab', 'gh', 'gl' as a quoted literal) outside the adapters and outside comment lines: a branch on
// the platform calls the adapter instead. EXCEPTIONS are the uses that are not a platform branch, with
// the most occurrences each file may keep; the list may only shrink (lower a ceiling or drop an entry,
// never raise or add one). `npm run check` runs it (rule platform-literals, scripts/check.js); the same
// code is asserted by packages/shared/test/platform-literals-351.test.js.
//
//   node scripts/platform-literals.js   report, exit 1 on a finding

const fs = require('fs');
const path = require('path');
const { sourceFiles } = require('./source-tree');

const ROOT = path.join(__dirname, '..');
const ADAPTERS = 'packages/shared/platforms';
const LITERAL = /(['"`])(github|gitlab|gh|gl)\1/g;
// file → the most platform literals it may keep (not a platform branch), sorted
const EXCEPTIONS = {
  'packages/engine/domains/account/auth.js': 1, // the GitHub sign-in (OAuth) provider, not a git platform
  'packages/engine/domains/usage/actions-usage.js': 2, // the GitHub Actions billing API: a GitHub-only feature run with the gh CLI
  'packages/engine/domains/workspace/workspace.js': 1, // the gh credential helper for github.com clones
  'packages/engine/service/areas/settings.js': 1, // the CLIs the settings check
  'packages/shared/setup-model.js': 1, // the CLIs the setup describes
  'packages/ui-kit/setup.js': 1, // the CLIs the setup checks
};

const isComment = (line) => /^\s*(\/\/|\/\*|\*)/.test(line);

// file (relative to root, with /) → [{ line, text }] of the lines with a platform literal, outside comments
function platformLiterals(root = ROOT) {
  const found = {};
  for (const file of sourceFiles(root)) {
    if (file.startsWith(`${ADAPTERS}/`)) continue;
    fs.readFileSync(path.join(root, ...file.split('/')), 'utf8').split('\n').forEach((line, n) => {
      if (isComment(line)) return;
      for (const hit of line.match(LITERAL) || []) (found[file] ||= []).push({ line: n + 1, hit, text: `${file}:${n + 1}: ${hit} in ${line.trim().slice(0, 160)}` });
    });
  }
  return found;
}

// [{ file, line, message }] for the files over their ceiling (0 when not listed)
function checkPlatformLiterals(root = ROOT) {
  const problems = [];
  for (const [file, hits] of Object.entries(platformLiterals(root))) {
    if (hits.length <= (EXCEPTIONS[file] || 0)) continue;
    for (const h of hits) problems.push({ file, line: h.line, message: `${file}:${h.line}: ${h.hit} outside the platform adapters: call the platform adapter (${ADAPTERS}/) instead of branching on the platform` });
  }
  return problems;
}

if (require.main === module) {
  const problems = checkPlatformLiterals();
  for (const p of problems) console.log(p.message);
  if (problems.length) process.exitCode = 1;
}

module.exports = {
  ADAPTERS,
  checkPlatformLiterals,
  EXCEPTIONS,
  isComment,
  LITERAL,
  platformLiterals,
};
