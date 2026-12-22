// Inline icons guard (issue #503): the screens draw their icons with the UI kit's set
// (packages/ui-kit/icons.js, Icons.icon(name), copied from Lucide by scripts/lucide-icons.js), never with
// their own SVGs. An `<svg` tag written in a screen file (fronts/*/views/**/*.js), a top-level UI kit file
// (packages/ui-kit/*.js), a kit view (packages/ui-kit/views/**/*.js) or a shared renderer file
// (packages/shared/*.js) is a finding (test folders are skipped), one per tag with its file and line; icons.js itself and the
// illustrations (ILLUSTRATIONS: charts, rings, robots, brand logos: drawings, not icons) may draw one. Text that
// only names SVG (a MIME type, a .svg file) is none. `npm run check` runs it (rule inline-icons, scripts/check.js).
// Checked by test/inline-icons-503.test.js; packages/ui-kit/AGENTS.md, skills/ui-conventions/SKILL.md.
//
//   node scripts/inline-icons.js   report, exit 1 on a finding

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const KIT_ICONS = 'packages/ui-kit/icons.js';
const SVG_TAG = /<svg[\s>]/g;

// files that draw an illustration (path from the repository root, with /), sorted
const ILLUSTRATIONS = [
  'fronts/analyser/views/analytics/analytics-agents.js',
  'fronts/analyser/views/analytics/analytics-occupancy.js',
  'fronts/analyser/views/analytics/analytics-run.js',
  'fronts/analyser/views/analytics/analytics.js',
  'fronts/analyser/views/project/project-health.js',
  'fronts/build/views/backlog/backlog-roadmap-meters.js',
  'fronts/build/views/projects/project-import-diagrams.js',
  'packages/shared/mockup-model.js',
  'packages/ui-kit/robots.js',
  'packages/ui-kit/setup.js',
];

// the .js files under a folder (recursively unless `flat`; a test folder is no screen code), paths from root with /
function jsFiles(root, rel, flat = false) {
  const dir = path.join(root, ...rel.split('/'));
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const child = `${rel}/${e.name}`;
    if (e.isDirectory()) return flat || e.name === 'test' ? [] : jsFiles(root, child);
    return e.isFile() && e.name.endsWith('.js') ? [child] : [];
  });
}

// the screen files: the fronts' views, the kit's top-level files and views, the shared renderer files
function screenFiles(root) {
  const fronts = path.join(root, 'fronts');
  const views = fs.existsSync(fronts)
    ? fs.readdirSync(fronts, { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((e) => jsFiles(root, `fronts/${e.name}/views`))
    : [];
  return [
    ...views,
    ...jsFiles(root, 'packages/shared', true),
    ...jsFiles(root, 'packages/ui-kit', true),
    ...jsFiles(root, 'packages/ui-kit/views'),
  ].sort();
}

// [{ file, line, message }], by file and line
function checkInlineIcons(root = ROOT) {
  const exempt = new Set([KIT_ICONS, ...ILLUSTRATIONS]);
  const problems = [];
  for (const file of screenFiles(root).filter((f) => !exempt.has(f))) {
    const lines = fs.readFileSync(path.join(root, ...file.split('/')), 'utf8').split('\n');
    lines.forEach((text, i) => {
      for (const m of text.matchAll(SVG_TAG)) {
        problems.push({ file, line: i + 1, message: `${file}:${i + 1} draws an inline <svg> (column ${m.index + 1}): use Icons.icon(name) from ${KIT_ICONS} (add a Lucide icon with scripts/lucide-icons.js), or list an illustration in scripts/inline-icons.js ILLUSTRATIONS.` });
      }
    });
  }
  return problems;
}

if (require.main === module) {
  const problems = checkInlineIcons();
  for (const p of problems) console.log(p.message);
  if (problems.length) process.exitCode = 1;
}

module.exports = {
  checkInlineIcons,
  ILLUSTRATIONS,
  screenFiles,
};
