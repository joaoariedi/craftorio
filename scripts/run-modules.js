// The run's area modules (issue #250, a rule of the check command since #654): every
// packages/engine/engine/run/*.js has a header comment (its row of the code map, scripts/docs.js codeMap),
// the code map names a module for each area (transitions, gates, sessions, costs, outputs, resume), and
// every run module is reached from the run loop (packages/engine/engine/workflow.js, another run/ module or
// the run's composition packages/engine/domains/run/run-steps.js). A module's size is the file-size rule's.
// One finding per line, saying what to do. `npm run check` runs it (rule run-modules, scripts/check.js);
// the same code is asserted by packages/engine/test/run-kernel/engine-run-split-250.test.js.
//
//   node scripts/run-modules.js   report, exit 1 on a finding

const fs = require('fs');
const path = require('path');
const { codeMap } = require('./docs');

const ROOT = path.join(__dirname, '..');
const RUN = 'packages/engine/engine/run';
const runDir = (root) => path.join(root, ...RUN.split('/'));

// Each area of #250, as a module name or the words its header uses for it.
const AREAS = {
  transitions: /transition/i,
  gates: /\bgates?\b|human_approval/i,
  sessions: /session/i,
  'costs, limits and budgets': /\bcosts?\b|budget/i,
  'outputs and validation': /\boutputs?\b.*valid|valid.*\boutputs?\b/i,
  resume: /resum/i,
};

const runModules = (root = ROOT) => (fs.existsSync(runDir(root)) ? fs.readdirSync(runDir(root)).filter((f) => f.endsWith('.js')).sort() : []);

// the code map's rows for run/*.js: [{ file, header }]
const runRows = (root = ROOT) => codeMap(root).split('\n')
  .map((l) => /^\| `packages\/engine\/engine\/run\/([^`/]+\.js)` \| (.*) \|$/.exec(l))
  .filter(Boolean)
  .map((m) => ({ file: m[1], header: m[2] }));

const withoutHeader = (rows) => rows.filter((r) => r.header === '(no header comment)' || !r.header.trim()).map((r) => r.file);

const areasWithoutModule = (rows) => Object.entries(AREAS)
  .filter(([, re]) => !rows.some((r) => re.test(r.file.replace(/[-_.]/g, ' ')) || re.test(r.header)))
  .map(([area]) => area);

// { required: run modules workflow.js requires, unreached: run modules nothing requires }
function reachedModules(root = ROOT) {
  const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
  const required = new Set([...read('packages', 'engine', 'engine', 'workflow.js').matchAll(/require\(\s*['"]\.\/run\/([^'"]+?)(?:\.js)?['"]\s*\)/g)].map((m) => `${m[1]}.js`));
  const reached = new Set(required);
  for (const f of runModules(root)) {
    for (const m of read(RUN, f).matchAll(/require\(\s*['"]\.\/([^'"/]+?)(?:\.js)?['"]\s*\)/g)) reached.add(`${m[1]}.js`);
  }
  // #179: the run's own machine steps reach the run through its composition
  for (const m of read('packages', 'engine', 'domains', 'run', 'run-steps.js').matchAll(/require\(\s*['"]\.\.\/\.\.\/engine\/run\/([^'"/]+?)(?:\.js)?['"]\s*\)/g)) reached.add(`${m[1]}.js`);
  return { required, unreached: runModules(root).filter((f) => !reached.has(f)) };
}

// [{ message }] for root's run modules
function checkRunModules(root = ROOT) {
  if (!fs.existsSync(runDir(root))) return [];
  const rows = runRows(root);
  return [
    ...withoutHeader(rows).map((f) => `${RUN}/${f}: no header comment: start the file with a comment saying what it does (the code map's row)`),
    ...areasWithoutModule(rows).map((a) => `${RUN}/: no module owns the area "${a}": name it in a run module's header comment`),
    ...reachedModules(root).unreached.map((f) => `${RUN}/${f}: nothing requires it: require it from the run loop or remove it`),
  ].map((message) => ({ message }));
}

if (require.main === module) {
  const problems = checkRunModules();
  for (const p of problems) console.log(p.message);
  if (problems.length) process.exitCode = 1;
}

module.exports = {
  AREAS,
  areasWithoutModule,
  checkRunModules,
  reachedModules,
  runModules,
  runRows,
  withoutHeader,
};
