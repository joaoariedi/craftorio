// #577: a project in another language is not treated as JavaScript, and every workflow may use its tools.
// - `language` offers php, ruby and other next to js, python, go, java, csharp and rust; nothing falls back to
//   js in silence (deps.yaml included): the default is `other`, the general skills.
// - One list of build and test tools reaches every agent of the language toolchains, in every workflow
//   (php, composer, make, bundle, uv, poetry and the ./mvnw / ./gradlew wrappers included), while what an agent
//   is refused today stays refused.
// - The E2E skills never install a framework the project does not have: no E2E suite, no scenario written.
// Static checks only (load the workflow definitions and the skills; a run is only constructed, never started).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const skills = require('../../domains/agents/skills');
const { loadWorkflow, WorkflowRun } = require('../../engine/workflow');
const { simInputs } = require('../helpers/sim-inputs');

const root = path.join(__dirname, '..', '..', '..', '..');
const SKILLS = path.join(root, 'skills');
const WORKFLOW_DIR = path.join(root, 'workflows');
const WORKFLOW_FILES = fs.readdirSync(WORKFLOW_DIR).filter((f) => f.endsWith('.yaml')).sort();
const load = (file) => loadWorkflow(path.join(WORKFLOW_DIR, file));
// a `*toolchains` anchor inside a tools list arrives as a nested list
const toolsOf = (agent) => (agent.capabilities?.tools || []).flat(Infinity).map(String);
// an agent of the language toolchains (the same marker as rust-language-340.test.js)
const isToolchainAgent = (agent) => toolsOf(agent).includes('bash:go');

const LANGUAGE_WORKFLOWS = ['deps.yaml', 'feature.yaml', 'perf.yaml', 'refactor.yaml', 'test-backfill.yaml', 'test.yaml'];

// ---- the `language` input ---------------------------------------------------------------------

test('every workflow with a language input offers php, ruby and other next to the six languages it had', () => {
  for (const file of LANGUAGE_WORKFLOWS) {
    const def = load(file).inputs?.language;
    assert.ok(def, `${file} has a language input`);
    for (const lang of ['js', 'python', 'go', 'java', 'csharp', 'rust', 'php', 'ruby', 'other']) {
      assert.ok(def.enum.includes(lang), `${file}: ${lang} in the language enum`);
    }
    assert.equal(def.options?.php, 'PHP', `${file}: the label of php`);
    assert.equal(def.options?.ruby, 'Ruby', `${file}: the label of ruby`);
    assert.equal(typeof def.options?.other, 'string', `${file}: other has a label`);
    assert.ok(def.options.other.trim().length > 0, `${file}: other has a non-empty label`);
  }
});

test('no workflow falls back to js in silence: a language input defaults to other (deps.yaml included)', () => {
  for (const file of WORKFLOW_FILES) {
    const def = load(file).inputs?.language;
    if (!def) continue;
    assert.notEqual(def.default, 'js', `${file}: the language default is not js`);
    assert.equal(def.default, 'other', `${file}: the language default is other`);
  }
  assert.equal(load('deps.yaml').inputs.language.default, 'other');
});

function newRun(t, file, inputs) {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-577-'));
  t.after(() => fs.rmSync(runsDir, { recursive: true, force: true }));
  return new WorkflowRun({ file: path.join(WORKFLOW_DIR, file), inputs: simInputs({ task: 'PHP project', repo_path: root, project_path: root, ...inputs }), mock: true, runsDir });
}

test('a run accepts php, ruby, other and a list mixing them with js; an unknown language is still refused', (t) => {
  for (const file of ['feature.yaml', 'deps.yaml']) {
    for (const language of ['php', 'ruby', 'other', 'php,js', 'ruby, js']) {
      assert.doesNotThrow(() => newRun(t, file, { language }), `${file}: language "${language}"`);
    }
  }
  assert.throws(() => newRun(t, 'feature.yaml', { language: 'cobol' }), /language/);
});

// ---- one list of tools ------------------------------------------------------------------------

// the build and test tools every agent of the language toolchains may run, in every workflow
const BUILD_AND_TEST_TOOLS = [
  './gradlew',
  './mvnw',
  'bundle',
  'cargo',
  'composer',
  'dotnet',
  'go',
  'gradle',
  'make',
  'mvn',
  'node',
  'npm',
  'npx',
  'php',
  'pip',
  'pnpm',
  'poetry',
  'pytest',
  'python',
  'python3',
  'uv',
  'yarn',
].map((t) => `bash:${t}`);

test('every agent of the language toolchains, in every workflow, may run the same build and test tools (wrappers included)', () => {
  let agents = 0;
  for (const file of WORKFLOW_FILES) {
    for (const [id, agent] of Object.entries(load(file).agents || {})) {
      if (!isToolchainAgent(agent)) continue;
      agents++;
      const tools = toolsOf(agent);
      const missing = BUILD_AND_TEST_TOOLS.filter((t) => !tools.includes(t));
      assert.deepEqual(missing, [], `${file}: agent ${id} lacks ${missing.join(', ')}`);
    }
  }
  assert.ok(agents >= 10, `the toolchain agents were found (${agents})`);
});

test('fix.yaml and chore.yaml get the same list as feature.yaml (uv, poetry, ./mvnw, ./gradlew)', () => {
  const listOf = (file) => {
    const agent = Object.values(load(file).agents || {}).find(isToolchainAgent);
    assert.ok(agent, `${file} has an agent of the language toolchains`);
    return toolsOf(agent).filter((t) => BUILD_AND_TEST_TOOLS.includes(t)).sort();
  };
  const feature = listOf('feature.yaml');
  for (const file of ['fix.yaml', 'chore.yaml', 'deps.yaml']) assert.deepEqual(listOf(file), feature, file);
});

// every `bash:` tool a bundled workflow allowed on main at 3fb42ff6b, and the build and test tools #577 may add
const ALLOWED_BEFORE = [
  './gradlew', './mvnw', 'actionlint', 'behave', 'cargo', 'dotnet', 'gh', 'git', 'glab', 'go', 'govulncheck', 'gradle',
  'gradlew.bat', 'mvn', 'mvnw.cmd', 'node', 'npm', 'npx', 'osv-scanner', 'pip', 'pip-audit', 'pnpm', 'poetry', 'py',
  'pytest', 'python', 'python3', 'robot', 'uv', 'yarn',
];
const NEW_BUILD_TOOLS = ['bundle', 'composer', 'make', 'php', 'phpunit', 'rake', 'rspec', 'ruby'];

test('what an agent is refused today stays refused: only build and test tools are added, and only to the toolchain agents', () => {
  for (const file of WORKFLOW_FILES) {
    for (const [id, agent] of Object.entries(load(file).agents || {})) {
      const bash = toolsOf(agent).filter((t) => t.startsWith('bash:')).map((t) => t.slice(5));
      const unexpected = bash.filter((t) => !ALLOWED_BEFORE.includes(t) && !NEW_BUILD_TOOLS.includes(t));
      assert.deepEqual(unexpected, [], `${file}: agent ${id} gains ${unexpected.join(', ')}`);
      if (!isToolchainAgent(agent)) {
        const gained = bash.filter((t) => NEW_BUILD_TOOLS.includes(t));
        assert.deepEqual(gained, [], `${file}: agent ${id} is no toolchain agent and gains ${gained.join(', ')}`);
      }
    }
  }
});

// ---- the E2E skills install nothing -------------------------------------------------------------

const E2E_SKILLS = fs.readdirSync(SKILLS).filter((d) => d.startsWith('e2e-test-writer-')).sort();

test('no E2E skill installs a framework the project does not have: with no E2E suite it says so and writes none', () => {
  assert.ok(E2E_SKILLS.length >= 6, 'the E2E skills were found');
  for (const id of E2E_SKILLS) {
    const text = skills.resolveSkill([SKILLS], id).body;
    assert.doesNotMatch(text, /No E2E framework yet\*\*: default to/, `${id}: no default framework to install`);
    assert.doesNotMatch(text, /npm install -D|cargo add --dev|pip install pytest-bdd|dotnet add package|go get /, `${id}: no install command for a framework`);
    assert.match(text, /no E2E (suite|framework)/i, `${id}: names the case of a project with no E2E suite`);
    assert.match(text, /\bwrites? (none|no (scenarios?|feature files?|E2E))/i, `${id}: writes no scenario then`);
  }
});
