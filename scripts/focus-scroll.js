// Focus without scrolling (issue #208, a rule of the check command since #654): every programmatic
// focus() in a page file (scripts/source-tree.js pageFiles: the UI kit, the fronts, the apps' page
// folders) passes { preventScroll: true }, so a focused field inside a clipped container never shifts
// the window sideways (overflow: hidden still scrolls programmatically). xterm's `term.focus()` (a
// Terminal object that takes no options) is left out; `//` comments are ignored. One finding per line,
// with its file and line. `npm run check` runs it (rule focus-scroll, scripts/check.js); the same code is
// asserted by packages/ui-kit/test/frame/narrow-window-208.test.js.
//
//   node scripts/focus-scroll.js   report, exit 1 on a finding

const fs = require('fs');
const path = require('path');
const { pageFiles } = require('./source-tree');

const ROOT = path.join(__dirname, '..');
const BARE_FOCUS = /(\w*)\??\.focus\(\s*\)/g;

// absolute files → `file:line` (relative to root, with /) of every `.focus()` called with no argument
function bareFocusCalls(files, root = ROOT) {
  const out = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '');
      const bare = code.match(BARE_FOCUS) || [];
      if (bare.some((call) => !/^term\??\.focus/.test(call))) out.push(`${path.relative(root, f).replace(/\\/g, '/')}:${i + 1}`);
    });
  }
  return out;
}

// [{ file, line, message }] for every page file of root
function checkFocusScroll(root = ROOT) {
  const files = pageFiles(root).map((f) => path.join(root, ...f.file.split('/')));
  return bareFocusCalls(files, root).map((at) => {
    const [file, line] = [at.slice(0, at.lastIndexOf(':')), Number(at.slice(at.lastIndexOf(':') + 1))];
    return { file, line, message: `${at}: focus() without options scrolls the page in a narrow window: use focus({ preventScroll: true })` };
  });
}

if (require.main === module) {
  const problems = checkFocusScroll();
  for (const p of problems) console.log(p.message);
  if (problems.length) process.exitCode = 1;
}

module.exports = {
  bareFocusCalls,
  checkFocusScroll,
};
