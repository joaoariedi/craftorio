// Every screen translated (issues #329 c, #330 a; a rule of the check command since #654): no page file
// (scripts/source-tree.js pageFiles: the UI kit, the fronts, the apps' page folders) and no packages/shared/
// module with screen text (SHARED_SCREEN) shows visible text outside t(), and every apps/desktop/renderer/*.html
// static text carries its data-i18n hook (scripts/untranslated-text.js). One finding per line, with its file
// and line, saying what to do. `npm run check` runs it (rule i18n-screens, scripts/check.js); the same code
// is asserted by apps/desktop/test/i18n-every-screen-330.test.js and i18n-catalog-check-329.test.js.
//
//   node scripts/i18n-screens.js   report, exit 1 on a finding

const fs = require('fs');
const path = require('path');
const { pageFiles } = require('./source-tree');
const { sourceFiles, untranslated, untranslatedHtml } = require('./untranslated-text');

const ROOT = path.join(__dirname, '..');
// the packages/shared/ modules the page loads that build screen text (a folder: every .js in it)
const SHARED_SCREEN = [
  'platforms/',
  'po-calibration.js',
  'roadmap-model.js',
  'roadmap-summary.js',
];
const RENDERER = 'apps/desktop/renderer';

const posix = (root, file) => path.relative(root, file).split(path.sep).join('/');

// root → the absolute packages/shared/ files of SHARED_SCREEN that exist
function sharedScreenFiles(root = ROOT) {
  const shared = path.join(root, 'packages', 'shared');
  return SHARED_SCREEN.flatMap((p) => {
    const abs = path.join(shared, p);
    if (!fs.existsSync(abs)) return [];
    return p.endsWith('/') ? sourceFiles(abs) : [abs];
  });
}

// [{ message }] for root's screens
function checkI18nScreens(root = ROOT) {
  const js = [...pageFiles(root).map((f) => path.join(root, ...f.file.split('/'))), ...sharedScreenFiles(root)];
  const found = js.flatMap((f) => untranslated(fs.readFileSync(f, 'utf8'), posix(root, f))
    .map((at) => `${at}: visible text outside t(): move it to packages/shared/i18n/en.json (and pt-BR.json), or end the line with // i18n-ignore`));
  const renderer = path.join(root, ...RENDERER.split('/'));
  const htmls = fs.existsSync(renderer) ? fs.readdirSync(renderer).filter((f) => f.endsWith('.html')).sort() : [];
  for (const f of htmls) {
    for (const at of untranslatedHtml(fs.readFileSync(path.join(renderer, f), 'utf8'), `${RENDERER}/${f}`)) {
      found.push(`${at}: static text without its data-i18n hook: add data-i18n (or data-i18n-title, -aria-label, -placeholder) with a catalog key`);
    }
  }
  return found.map((message) => ({ message }));
}

if (require.main === module) {
  const problems = checkI18nScreens();
  for (const p of problems) console.log(p.message);
  if (problems.length) process.exitCode = 1;
}

module.exports = {
  checkI18nScreens,
  SHARED_SCREEN,
  sharedScreenFiles,
};
