// #580: the guard: a bundled workflow or skill never names one of this repository's own paths or scripts, because other
// people run them on their projects. What this repository needs is in its own AGENTS.md (the last test). Written
// before the change.
//
// What counts as ours, read from the repository itself, so a new script or package is covered without editing a list:
// - docs/agents/, fronts/, packages/<a package>/ and apps/<an app>/;
// - scripts/<a file or folder of scripts/>;
// - `npm run <script>` for a script of package.json, except the names any project may have and the ones the engine
//   looks for in every project (CONVENTIONS).
// Read: every string of a loaded workflow (its fragments included, YAML comments not), every Markdown file of
// skills/, and the Product Owner's prompts (code comments left out). docs/work stays legitimate: the default
// documents folder of any project (#305).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadWorkflow } = require('../packages/engine/engine/run/load');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const list = (rel) => fs.readdirSync(path.join(root, rel), { withFileTypes: true });
const folders = (rel) => list(rel).filter((e) => e.isDirectory()).map((e) => e.name);

const CONVENTIONS = [
  'build',
  'check',
  'package',
  'screenshot', // the engine's screenshots step runs a project's `screenshot` script (engine/screenshot-step.js)
  'start',
  'test',
  'test:coverage',
  'test:e2e',
  'test:e2e:exploratory', // the release workflow runs it in a project that has it (#222)
  'typecheck',
];
const escaped = (names) => names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const ownScripts = Object.keys(JSON.parse(read('package.json')).scripts).filter((s) => !CONVENTIONS.includes(s));
const OWN = [
  /\bdocs\/agents\/[\w./-]*/g,
  /(?<![\w/.-])fronts\/[\w./<>-]*/g,
  new RegExp(`(?<![\\w/.-])packages/(?:${escaped(folders('packages'))})/[\\w./-]*`, 'g'),
  new RegExp(`(?<![\\w/.-])apps/(?:${escaped(folders('apps'))})/[\\w./-]*`, 'g'),
  new RegExp(`(?<![\\w/-])(?:\\./)?scripts/(?:${escaped(list('scripts').map((e) => e.name))})(?![\\w-])`, 'g'),
  new RegExp(`\\bnpm run (?:${escaped(ownScripts)})(?![\\w:-])`, 'g'),
];
const ownNames = (text) => [...new Set(OWN.flatMap((re) => text.match(re) || []).map((n) => n.replace(/\.+$/, '')))].sort();

function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) strings(v, out);
  return out;
}
const markdown = (rel) => list(rel).flatMap((e) => (e.isDirectory() ? markdown(`${rel}/${e.name}`) : e.name.endsWith('.md') ? [`${rel}/${e.name}`] : []));
const offenders = (files, textOf) => files.map((f) => [f, ownNames(textOf(f))]).filter(([, names]) => names.length).map(([f, names]) => `${f}: ${names.join(', ')}`);

test('#580 the guard finds this repository\'s own paths and scripts, and nothing in a text any project could have', () => {
  const ours = 'Grep docs/agents/code-map.md, run `npm run evals` and `node scripts/e2e.js`, then edit fronts/plan/views/x.js and packages/engine/engine/workflow.js.';
  assert.deepEqual(ownNames(ours), ['docs/agents/code-map.md', 'fronts/plan/views/x.js', 'npm run evals', 'packages/engine/engine/workflow.js', 'scripts/e2e.js']);
  assert.deepEqual(ownNames('Run `npm test`, `npm run build` or `npm run test:e2e`; read docs/architecture.md, packages/api/src/index.ts and scripts/deploy-site.sh.'), []);
});

test('#580 no bundled workflow names one of this repository\'s own paths or scripts', () => {
  const files = list('workflows').filter((e) => e.isFile() && e.name.endsWith('.yaml')).map((e) => `workflows/${e.name}`);
  assert.equal(files.length > 10, true, 'the bundled workflows are found');
  assert.deepEqual(offenders(files, (f) => strings(loadWorkflow(path.join(root, f))).join('\n')), []);
});

test('#580 no bundled skill names one of this repository\'s own paths or scripts', () => {
  const files = markdown('skills');
  assert.equal(files.length > 10, true, 'the bundled skills are found');
  assert.deepEqual(offenders(files, read), []);
});

test('#580 the Product Owner\'s prompts name no docs/agents/ file of this repository', () => {
  const code = read('packages/engine/domains/po/product-owner.js').split('\n').filter((l) => !/^\s*(\/\/|\/?\*)/.test(l)).join('\n');
  assert.deepEqual(code.match(/\bdocs\/agents\/[\w.-]+/g) || [], []);
});

// AGENTS.md stays under 5 KB (claude-md.test.js), so a rule may be in a topic doc it links; the generated maps
// (gitignored) do not count
const GENERATED = ['docs/agents/channels.md', 'docs/agents/code-map.md', 'docs/agents/test-map.md'];
function agentInstructions() {
  const index = read('AGENTS.md');
  const linked = [...index.matchAll(/\]\((docs\/agents\/[\w./-]+\.md)\)/g)].map((m) => m[1]).filter((f) => !GENERATED.includes(f));
  return [index, ...[...new Set(linked)].map(read)].join('\n');
}

test('#580 this repository\'s AGENTS.md, or a topic doc it links, carries the rules that left the bundled workflows and skills', () => {
  const agents = agentInstructions();
  const RULES = {
    'the code map': /docs\/agents\/code-map\.md/,
    'the code → tests map': /docs\/agents\/test-map\.md/,
    'the decisions log': /docs\/agents\/decisions\.md/,
    'the evals': /npm run evals/,
    'the screenshots': /npm run screenshot/,
    'a changeset per change': /\.changeset/,
    'a data-testid on a new control': /data-testid/,
    'the pt-BR copies': /pt-BR/,
    'English for code, commits and pull requests': /English/,
  };
  assert.deepEqual(Object.entries(RULES).filter(([, re]) => !re.test(agents)).map(([rule]) => rule), []);
});

test('#580 this repository\'s settings still declare its language, its commit style and its E2E command', () => {
  const { projectDocument } = require('../packages/engine/engine/project-document');
  const doc = projectDocument(root);
  assert.deepEqual([doc.language, doc.commit_convention, doc.kinds.feature.e2e_command], ['en', 'free', 'npm run test:e2e']);
});
