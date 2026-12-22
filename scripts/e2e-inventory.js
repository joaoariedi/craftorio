#!/usr/bin/env node
// The E2E inventory (#216, step 1 of 8 of the regrouping in 24 screen suites): every scenario of the
// Playwright features (features/, fronts/<id>/features/, the folders of source-tree.featureDirs) with its
// feature file, suite (the e2e-suites.json suite whose `folder` holds the file, #217), tags, issues (@issue-N), number of steps and the step
// definition each step resolves to (@cucumber/gherkin + @cucumber/cucumber-expressions); the totals
// (scenarios, feature files, step definitions, definitions used by one scenario, by none); the shared
// paths per suite (scenarios sharing their launch step and first three action steps: the merge
// candidates); and, given a Playwright results.json, each scenario's duration and the launch steps'
// share (`the app is open…`) per suite and in total. It parses files only: it starts no app. The step
// files are required with their `fixtures` module stubbed, so steps defined in loops are found too.
// A suite's source glob that matches no source file (features/ and test/ excluded) is warned about.
//   node scripts/e2e-inventory.js [--root <dir>] [--results <file>] [--out <file>]
// --out defaults to <root>/.test-output/e2e/inventory.json; exits 1 when a feature file has no suite
// or a step file does not load.

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { AstBuilder, GherkinClassicTokenMatcher, Parser } = require('@cucumber/gherkin');
const { IdGenerator } = require('@cucumber/messages');
const { ExpressionFactory, ParameterTypeRegistry } = require('@cucumber/cucumber-expressions');
const { expandedSteps } = require('@craftorio/engine/engine/visual-baselines');
const { globToRegExp } = require('@craftorio/shared/globs');
const { featureDirs, listFiles, posix } = require('./source-tree');

const LAUNCH_RE = /^the app is open\b/;
const SHARED_ACTIONS = 3;
const DEFAULT_RESULTS = '.test-output/e2e/results.json';
const DEFAULT_OUT = '.test-output/e2e/inventory.json';
// top-level folders that hold no source a suite covers
const NOT_SOURCE_ROOTS = new Set(['build', 'dist', 'node_modules']);

// the same files as playwright.config.js: <dir>/**/*.feature and <dir>/steps/**/*.js
const featureFiles = (root) => featureDirs(root).flatMap((d) => listFiles(root, d, /\.feature$/)).map(posix).sort();
const stepFiles = (root) => featureDirs(root).flatMap((d) => listFiles(root, `${d}/steps`, /\.js$/))
  .filter((f) => !/\/fixtures\.js$/.test(f)).map(posix).sort();

// the repository's source files (features/ and test/ folders skipped, as source-tree.listFiles does)
function repoSources(root) {
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !NOT_SOURCE_ROOTS.has(e.name))
    .flatMap((e) => listFiles(root, e.name, /./)).map(posix);
}

// [{ suite, glob }] for each source glob of e2e-suites.json that matches no source file
function unmatchedSources(root, suites) {
  const files = repoSources(root);
  return suites.flatMap((s) => (s.sources || [])
    .filter((glob) => { const re = globToRegExp(glob); return !files.some((f) => re.test(f)); })
    .map((glob) => ({ suite: `${s.front}/${s.suite}`, glob })));
}

// a stand-in for playwright-bdd's fixtures module: Given/When/Then/Step record, anything else is a no-op
function stubFixtures(record) {
  const noop = new Proxy(function () {}, { get: (_t, key) => (key === Symbol.toPrimitive ? () => '' : noop), apply: () => noop });
  const define = (pattern) => record(pattern instanceof RegExp ? pattern : String(pattern));
  return new Proxy({}, { get: (_t, key) => (['Given', 'When', 'Then', 'Step'].includes(key) ? define : noop) });
}

// { defs: [{ file, pattern, expression }], loadErrors: [{ file, message }] }: pattern is the string (or a
// RegExp's source) as written; a step file that does not load is an error, never guessed from its text
function loadDefinitions(root, files) {
  const defs = [];
  const loadErrors = [];
  const factory = new ExpressionFactory(new ParameterTypeRegistry());
  const add = (file, raw) => {
    try {
      defs.push({ file, pattern: raw instanceof RegExp ? raw.source : raw, expression: factory.createExpression(raw) });
    } catch (e) {
      process.stderr.write(`e2e-inventory: ${file}: cannot read the step "${raw}": ${e.message}\n`);
    }
  };
  const original = Module._load;
  for (const file of files) {
    const abs = path.join(root, file);
    const found = [];
    const fixtures = stubFixtures((pattern) => found.push(pattern));
    Module._load = function (request, ...rest) {
      if (/(^|\/)fixtures(\.js)?$/.test(request)) return fixtures;
      return original.call(this, request, ...rest);
    };
    try {
      require(abs);
      for (const p of found) add(file, p);
    } catch (e) {
      loadErrors.push({ file, message: e.message.split('\n')[0] });
    } finally {
      Module._load = original;
      delete require.cache[require.resolve(abs)];
    }
  }
  return { defs, loadErrors };
}

function parseFeature(text) {
  const parser = new Parser(new AstBuilder(IdGenerator.uuid()), new GherkinClassicTokenMatcher());
  const doc = parser.parse(text);
  const feature = doc.feature;
  if (!feature) return [];
  const featureTags = feature.tags.map((t) => t.name);
  const out = [];
  const visit = (children, background, ruleTags) => {
    let bg = background;
    for (const child of children) {
      if (child.background) bg = [...background, ...child.background.steps];
      if (child.rule) visit(child.rule.children, bg, [...ruleTags, ...child.rule.tags.map((t) => t.name)]);
      if (!child.scenario) continue;
      const s = child.scenario;
      const tags = [...new Set([...featureTags, ...ruleTags, ...s.tags.map((t) => t.name)])];
      // a Scenario Outline's step resolves with its first example row (`<size>` → `small`); `otherRows`: the
      // steps of the other rows, whose definitions are used too (a whole phrase may come from a cell, #607)
      const rows = (s.examples || []).filter((e) => e.tableHeader)
        .flatMap((e) => e.tableBody.map((r) => Object.fromEntries(e.tableHeader.cells.map((c, i) => [c.value, r.cells[i]?.value ?? '']))));
      const all = [...bg, ...s.steps];
      const texts = all.map((st) => st.text);
      const examples = expandedSteps({ steps: texts, examples: rows.slice(0, 1) });
      const steps = all.map((st, i) => ({ keyword: st.keyword.trim(), text: st.text, example: examples[i] }));
      out.push({ name: s.name, tags, steps, ...(rows.length > 1 ? { otherRows: rows.slice(1).flatMap((row) => expandedSteps({ steps: texts, examples: [row] })) } : {}) });
    }
  };
  visit(feature.children, [], []);
  return out;
}

function resolve(text, defs, example = text) {
  const def = defs.find((d) => d.expression.match(example));
  return def ? { text, file: def.file, pattern: def.pattern } : { text, file: null, pattern: null };
}

function readSuites(root) {
  const file = path.join(root, 'e2e-suites.json');
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf8')).suites || [];
}

// the launch step (the first `the app is open…`, else the first step) and the three steps after it
function sharedKey(steps) {
  const at = Math.max(0, steps.findIndex((s) => LAUNCH_RE.test(s.text)));
  const path_ = steps.slice(at, at + 1 + SHARED_ACTIONS);
  return path_.length === 1 + SHARED_ACTIONS ? path_ : null;
}

function sharedPaths(scenarios) {
  const bySuite = {};
  for (const s of scenarios) {
    const key = sharedKey(s.stepList);
    if (!key) continue;
    const groups = (bySuite[s.suite] ||= new Map());
    // grouped by the step texts only: playwright-bdd ignores the keyword (`When` and `And` are the same step)
    const id = key.map((st) => st.text).join('\n');
    if (!groups.has(id)) groups.set(id, { steps: key.map((st) => `${st.keyword} ${st.text}`), count: 0, scenarios: [] });
    const g = groups.get(id);
    g.count++;
    g.scenarios.push(s.name);
  }
  const out = {};
  for (const [suite, groups] of Object.entries(bySuite)) {
    const kept = [...groups.values()].filter((g) => g.count >= 2).sort((a, b) => b.count - a.count);
    if (kept.length) out[suite] = kept;
  }
  return out;
}

// Playwright's JSON reporter: { feature, title, durationMs, launchMs } per spec (playwright-bdd names
// the generated spec `<feature>.spec.js`, relative to .features-gen)
function specTimes(results) {
  const out = [];
  const visit = (suite) => {
    for (const spec of suite.specs || []) {
      let durationMs = 0;
      let launchMs = 0;
      for (const t of spec.tests || []) for (const r of t.results || []) {
        durationMs += r.duration || 0;
        for (const st of r.steps || []) if (LAUNCH_RE.test(String(st.title || '').replace(/^(Given|When|Then|And|But)\s+/, ''))) launchMs += st.duration || 0;
      }
      // `parent`: a Scenario Outline's examples sit in a suite titled after the outline
      out.push({ feature: posix(String(spec.file || suite.file || '')).replace(/^(\.\/)?\.features-gen\//, '').replace(/\.spec\.js$/, ''), title: spec.title, parent: suite.title, durationMs, launchMs });
    }
    for (const child of suite.suites || []) visit(child);
  };
  for (const s of results.suites || []) visit(s);
  return out;
}

function addTimes(scenarios, results) {
  const specs = specTimes(results);
  const sum = () => ({ durationMs: 0, launchMs: 0, launchShare: 0 });
  const total = sum();
  const suites = {};
  for (const s of scenarios) {
    const mine = specs.filter((sp) => sp.feature === s.feature &&(sp.title === s.name || sp.parent === s.name));
    if (!mine.length) continue;
    s.durationMs = mine.reduce((n, sp) => n + sp.durationMs, 0);
    const launchMs = mine.reduce((n, sp) => n + sp.launchMs, 0);
    for (const t of [total, (suites[s.suite] ||= sum())]) {
      t.durationMs += s.durationMs;
      t.launchMs += launchMs;
    }
  }
  for (const t of [total, ...Object.values(suites)]) t.launchShare = t.durationMs ? t.launchMs / t.durationMs : 0;
  return { total, suites };
}

// the suites whose folder holds the feature file (#217); a suite without a `folder` still lists its files
const suitesOfFile = (suites, feature) => suites.filter((s) => (s.folder ? feature.startsWith(`${s.folder}/`) : (s.features || []).includes(feature)));

function inventory({ root, resultsFile } = {}) {
  const suites = readSuites(root);
  const { defs, loadErrors } = loadDefinitions(root, stepFiles(root));
  const files = featureFiles(root);
  const suiteOf = new Map();
  for (const f of files) {
    const own = suitesOfFile(suites, f);
    if (own.length === 1) suiteOf.set(f, `${own[0].front}/${own[0].suite}`);
  }
  const scenarios = [];
  for (const feature of files) {
    for (const sc of parseFeature(fs.readFileSync(path.join(root, feature), 'utf8'))) {
      scenarios.push({
        feature,
        name: sc.name,
        suite: suiteOf.get(feature) || null,
        tags: sc.tags,
        issues: [...new Set(sc.tags.map((t) => /^@issue-(\d+)$/.exec(t)).filter(Boolean).map((m) => Number(m[1])))],
        steps: sc.steps.length,
        definitions: sc.steps.map((st) => resolve(st.text, defs, st.example)),
        durationMs: null,
        otherRows: (sc.otherRows || []).map((text) => resolve(text, defs)),
        stepList: sc.steps,
      });
    }
  }
  // distinct scenarios per definition
  const users = new Map(defs.map((d) => [d, new Set()]));
  scenarios.forEach((s, i) => [...s.definitions, ...s.otherRows].forEach((r) => {
    const d = defs.find((x) => x.file === r.file && x.pattern === r.pattern);
    if (d) users.get(d).add(i);
  }));
  const unusedDefinitions = defs.filter((d) => users.get(d).size === 0).map(({ file, pattern }) => ({ file, pattern }));
  const shared = sharedPaths(scenarios);
  const results = resultsFile || path.join(root, DEFAULT_RESULTS);
  const times = fs.existsSync(results) ? addTimes(scenarios, JSON.parse(fs.readFileSync(results, 'utf8'))) : null;
  for (const s of scenarios) { delete s.otherRows; delete s.stepList; }
  return {
    scenarios,
    totals: {
      scenarios: scenarios.length,
      featureFiles: files.length,
      stepDefinitions: defs.length,
      usedByOne: defs.filter((d) => users.get(d).size === 1).length,
      unused: unusedDefinitions.length,
    },
    unusedDefinitions,
    unassigned: files.filter((f) => !suiteOf.has(f)),
    unmatchedSources: unmatchedSources(root, suites),
    loadErrors,
    times,
    sharedPaths: shared,
  };
}

const pct = (share) => `${(100 * share).toFixed(1)}%`;
const min = (ms) => `${(ms / 60000).toFixed(1)} min`;

function main(argv) {
  const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
  const root = path.resolve(opt('--root') || path.join(__dirname, '..'));
  const resultsFile = opt('--results') ? path.resolve(opt('--results')) : null;
  const out = path.resolve(opt('--out') || path.join(root, DEFAULT_OUT));
  const inv = inventory({ root, resultsFile });
  const t = inv.totals;
  console.log(`${t.scenarios} scenarios in ${t.featureFiles} feature files; ${t.stepDefinitions} step definitions (${t.usedByOne} used by one scenario, ${t.unused} by none)`);
  const unresolved = inv.scenarios.flatMap((s) => s.definitions.filter((d) => !d.file).map((d) => `${s.feature}: ${d.text}`));
  if (unresolved.length) console.log(`${unresolved.length} steps resolve to no definition:\n${unresolved.map((u) => `  ${u}`).join('\n')}`);
  const perSuite = {};
  for (const s of inv.scenarios) {
    const p = (perSuite[s.suite || '(no suite)'] ||= { scenarios: 0, files: new Set() });
    p.scenarios++;
    p.files.add(s.feature);
  }
  for (const id of Object.keys(perSuite).sort()) {
    const p = perSuite[id];
    const groups = inv.sharedPaths[id] || [];
    const time = inv.times?.suites[id];
    console.log(`  ${id}: ${p.scenarios} scenarios in ${p.files.size} files, ${groups.length} shared paths (${groups.reduce((n, g) => n + g.count, 0)} scenarios)${time ? `, ${min(time.durationMs)}, launch ${pct(time.launchShare)}` : ''}`);
  }
  if (inv.times) console.log(`times: ${min(inv.times.total.durationMs)} in total, launch steps ${pct(inv.times.total.launchShare)}`);
  else console.log(`times missing (no ${resultsFile ? posix(path.relative(root, resultsFile)) : DEFAULT_RESULTS}: run npm run test:e2e first)`);
  const shared = Object.values(inv.sharedPaths).flat();
  console.log(`shared paths: ${shared.length} groups, ${shared.reduce((n, g) => n + g.count, 0)} scenarios sharing their launch step and first ${SHARED_ACTIONS} action steps`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(inv, null, 2)}\n`);
  console.log(`inventory written to ${posix(path.relative(process.cwd(), out)) || out}`);
  if (inv.unmatchedSources.length) {
    console.warn(`${inv.unmatchedSources.length} source globs of e2e-suites.json match no source file:`);
    for (const u of inv.unmatchedSources) console.warn(`  ${u.suite}: ${u.glob}`);
  }
  let code = 0;
  if (inv.loadErrors.length) {
    console.error(`${inv.loadErrors.length} step files did not load (their definitions are missing from the inventory):`);
    for (const e of inv.loadErrors) console.error(`  ${e.file}: ${e.message}`);
    code = 1;
  }
  if (inv.unassigned.length) {
    console.error(`${inv.unassigned.length} feature files are in no suite folder of e2e-suites.json (or in two):`);
    for (const f of inv.unassigned) console.error(`  ${f}`);
    code = 1;
  }
  return code;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = {
  featureFiles,
  inventory,
  parseFeature,
  readSuites,
  stepFiles,
  suitesOfFile,
};
