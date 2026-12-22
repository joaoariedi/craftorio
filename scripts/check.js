// The repository's fast, deterministic rule checks in one command (issue #404), run by the developer
// before its final answer and by feature.yaml's rule_check after develop. Each
// rule calls the same code its test asserts with: lint:lists, layers, the file-size ratchet, code
// health, the frozen module cycle (#536, scripts/module-cycle.js), the decisions log, docs --check, the Oracle's capabilities list, the workflows' load checks
// (#469, #474), tests reading no live document under docs/work/ (#695), every engine test file in its
// module's folder (#174, scripts/test-owner-rule.js), every engine source file in a module of the map
// (#528, scripts/layers.js checkModuleCoverage), the generated files and limits
// the suite would otherwise fail on late (scripts/generated-files.js: contract.json, the #590 test's
// contract hash pin, the docs' size limit, each naming its command), every E2E feature file in its
// suite folder with one @screen- tag per scenario (#217, scripts/e2e-suite-rule.js), each suite within
// its budget of scenarios and step definitions (#219, scripts/e2e-budget.js), every screen file under
// fronts/*/views/ in a suite's `sources` (#505, scripts/e2e-screen-files.js), every front source file
// in exactly one module of fronts/modules.json with its globals and channels up to date (#239,
// scripts/front-modules.js), a screen module and its E2E suites agreeing on files (#248, scripts/e2e-screens.js), every new front test file in its module's test folder, the root ones
// frozen in a shrinking list (#506, scripts/front-test-folders.js) and the typecheck (the
// ratchet, with the rule for new files and the silenced lines of #52, and the checker), and no screen drawing its own
// inline <svg> icon outside the kit's icons.js (#503, scripts/inline-icons.js). Since #654 the house rules
// that lived only as tests run here too, with the code their tests import: no page focus() without
// { preventScroll: true } (#208, scripts/focus-scroll.js) and no platform literal outside the platform
// adapters (#351, scripts/platform-literals.js), the bundled human gates' shape (#438,
// scripts/gate-templates.js), the translation catalogs (#329, #330 d, #23, scripts/i18n-catalogs.js), no
// visible text outside t() and every static page text with its data-i18n hook (#329 c, #330 a,
// scripts/i18n-screens.js), the run's area
// modules (#250, scripts/run-modules.js), every engine module's contract test (#178,
// scripts/module-contracts.js), the event coverage of the audited modules and the event catalog's modules
// (#1015, scripts/event-coverage.js) and the typecheck lists sorted (#346, typecheck.js checkLists). `--times`
// prints each rule's time, slowest first (#654: about 56 s here, typecheck and e2e-budget the slowest,
// both whole-project by nature). One line per finding (`<rule>: <what broke and how to fix it>`);
// a finding a command fixes (a generated file) ends with `[fix: <command>]`, which the engine's
// rule_check runs and commits by itself (packages/engine/engine/check-step.js). Then
// `checks: pass` or `checks: N finding(s)` and exit 1. The suite still runs the rule tests.
//
//   npm run check                       every rule on this checkout
//   node scripts/check.js --root <dir>  every rule on another checkout

const fs = require('fs');
const path = require('path');
const { loadWorkflow } = require('@craftorio/engine/engine/run/load');
const { checkComplexity, checkDuplication } = require('./code-health');
const { checkDecisions, checkOracleCapabilities } = require('./doc-rules');
const { checkDocs } = require('./docs');
const { checkE2eBudget } = require('./e2e-budget');
const { checkE2eScreenFiles } = require('./e2e-screen-files');
const { checkScreenModules } = require('./e2e-screens');
const { checkE2eSuites } = require('./e2e-suite-rule');
const { eventCoverageRule } = require('./event-coverage');
const { checkFileSizes } = require('./file-size-ratchet');
const { checkFocusScroll } = require('./focus-scroll');
const { checkFrontModules } = require('./front-modules');
const { checkFrontTestFolders } = require('./front-test-folders');
const { checkGateTemplates } = require('./gate-templates');
const { checkGenerated } = require('./generated-files');
const { checkI18nCatalogs } = require('./i18n-catalogs');
const { checkI18nScreens } = require('./i18n-screens');
const { checkInlineIcons } = require('./inline-icons');
const { checkLayers, checkModuleCoverage } = require('./layers');
const { lintFiles } = require('./lint-lists');
const { checkModuleContracts } = require('./module-contracts');
const { checkModuleCycle } = require('./module-cycle');
const { checkPlatformLiterals } = require('./platform-literals');
const { checkRunModules } = require('./run-modules');
const { checkTestFixtures } = require('./test-fixture-rule');
const { checkTestOwners } = require('./test-owner-rule');
const {
  checkLists,
  checkRatchet,
  checkSilenced,
  typecheck,
} = require('./typecheck');
const { checkLocalPush } = require('./workflow-push-rule');
const { checkRecheckAfterResolve } = require('./workflow-recheck-rule');

const ROOT = path.join(__dirname, '..');
const rel = (root, file) => (path.isAbsolute(file) ? path.relative(root, file) : file).replace(/\\/g, '/');

// #469, #474: every workflows/*.yaml loads, so an action that puts agent output unquoted into a shell
// or a template that reaches `constructor` is a finding here, not only when a run starts. #690: a Local mode lands
// through push_main (scripts/workflow-push-rule.js). #671: a resolved merge conflict runs the suite before the merge
// (scripts/workflow-recheck-rule.js)
function checkWorkflows(root) {
  const dir = path.join(root, 'workflows');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).flatMap((f) => {
    try {
      const wf = loadWorkflow(path.join(dir, f));
      return [...checkLocalPush(wf), ...checkRecheckAfterResolve(wf)].map((m) => `workflows/${f}: ${m}`);
    } catch (e) { return [`workflows/${f}: ${e.message}`]; }
  });
}

// [name, async (root) => [message]] in the order they run
const RULES = [
  ['lint:lists', (root) => lintFiles(root).map((p) => p.message)],
  ['layers', (root) => checkLayers({ root }).map((p) => p.message)],
  ['module-cycle', (root) => checkModuleCycle({ root }).map((p) => p.message)],
  ['file-size', (root) => checkFileSizes({ root }).map((p) => p.message)],
  ['code-health', (root) => [...checkComplexity({ root }), ...checkDuplication({ root })].map((p) => p.message)],
  ['decisions', (root) => checkDecisions(root).map((p) => p.message)],
  ['docs', (root) => checkDocs(root, { pages: false })], // the pages: the `generated` rule (#242)
  ['oracle-capabilities', (root) => checkOracleCapabilities(root).map((p) => p.message)],
  ['workflows', (root) => checkWorkflows(root)],
  ['test-fixtures', (root) => checkTestFixtures(root).map((p) => p.message)],
  ['test-owners', (root) => checkTestOwners(root).map((p) => p.message)],
  ['module-map', (root) => checkModuleCoverage(root).map((p) => p.message)],
  ['generated', (root) => checkGenerated(root)],
  ['e2e-suites', (root) => checkE2eSuites(root).map((p) => p.message)],
  ['e2e-budget', (root) => checkE2eBudget(root).map((p) => p.message)],
  ['e2e-screen-files', (root) => checkE2eScreenFiles(root).map((p) => p.message)],
  ['screen-modules', (root) => checkScreenModules(root).map((p) => p.message)],
  ['front-modules', (root) => checkFrontModules(root).map((p) => p.message)],
  ['front-test-folders', (root) => checkFrontTestFolders(root).map((p) => p.message)],
  ['inline-icons', (root) => checkInlineIcons(root).map((p) => p.message)],
  ['focus-scroll', (root) => checkFocusScroll(root).map((p) => p.message)],
  ['platform-literals', (root) => checkPlatformLiterals(root).map((p) => p.message)],
  ['gate-templates', (root) => checkGateTemplates(root).map((p) => p.message)],
  ['i18n-catalogs', (root) => checkI18nCatalogs(root).map((p) => p.message)],
  ['i18n-screens', (root) => checkI18nScreens(root).map((p) => p.message)],
  ['run-modules', (root) => checkRunModules(root).map((p) => p.message)],
  ['module-contracts', (root) => checkModuleContracts(root).map((p) => p.message)],
  ['event-coverage', (root) => eventCoverageRule(root)],
  ['typecheck', async (root) => [
    ...checkLists().map((p) => p.message),
    ...checkRatchet({ root }).map((p) => p.message),
    ...checkSilenced({ root }).map((p) => p.message),
    ...(await typecheck({ root })).map((e) => `${rel(root, e.file)}:${e.line} ${e.message}`),
  ]],
];

// [`<rule>: <message>`]; a rule that throws is a finding too (named, with its error). `times` (#654), when
// given, gets each rule's { name, ms }: `--times` prints them, slowest first, to measure the command.
async function runChecks(root = ROOT, rules = RULES, times = null) {
  const lines = [];
  for (const [name, check] of rules) {
    const started = Date.now();
    try {
      for (const message of await check(root)) lines.push(`${name}: ${message}`);
    } catch (err) {
      lines.push(`${name}: the check failed to run: ${err && err.message}`);
    }
    if (times) times.push({ name, ms: Date.now() - started });
  }
  return lines;
}

async function main(argv = process.argv.slice(2)) {
  const at = argv.indexOf('--root');
  const root = at >= 0 ? path.resolve(argv[at + 1]) : ROOT;
  const times = argv.includes('--times') ? [] : null;
  const lines = await runChecks(root, RULES, times);
  for (const t of (times || []).sort((a, b) => b.ms - a.ms)) console.error(`time: ${t.name} ${t.ms} ms`);
  for (const line of lines) console.log(line);
  console.log(lines.length ? `checks: ${lines.length} finding(s)` : 'checks: pass');
  return lines.length ? 1 : 0;
}

if (require.main === module) main().then((code) => { process.exitCode = code; });

module.exports = {
  main,
  RULES,
  runChecks,
};
