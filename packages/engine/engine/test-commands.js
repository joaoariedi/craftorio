// @ts-check
// #575: every test command of a project, found from its files (the suite step, the run defaults; re-exported by
// suite-step.js). A project is often more than one language: a Python API with a React front end in one folder,
// Go in backend/ and React in web/.
// - folderCommands(dir) → [command]: every kind the folder's own files give, in this order: package.json's test
//   script → `npm test`, go.mod → `go test ./...`, Cargo.toml → `cargo test` (#735), pom.xml → Maven, build.gradle
//   → Gradle, *.sln/*.csproj → `dotnet test`, a Python project file → `python -m pytest` (`python3` where the PATH
//   has no `python`, read at the call), composer.json → `composer test` (its `test` script) or PHPUnit (a
//   phpunit.xml or phpunit/phpunit), a Gemfile → `bundle exec rspec` (.rspec or spec/) or `bundle exec rake test`
//   (a Rakefile and test/), a Makefile's `test` target → `make test` (only when nothing else is found: a Makefile
//   usually wraps the others). A guessed pytest next to another command is kept only with a Python test file: a
//   .py file the shared test patterns name (TESTS_PATHS, test-paths.js hasTestFiles' rule), found by a walk of the
//   folder (git ls-files is not read here: the detection runs on folders with no repository too).
// - detectTestCommand(dir): the first one of the folder, or null (what one command per project meant before).
// - detectTestCommands(dir) → [{ folder, command }]: the root's commands (folder '.'); with none at the root, each
//   subfolder's one level down (npm-workspaces.js projectSubfolders: dot folders, node_modules and vendor aside),
//   never deeper. [] for a missing folder.
// - joinTestCommands(entries) → the one-line command a person reads and a run's test_command input holds:
//   `npm test && python -m pytest`, `(cd backend && go test ./...) && (cd web && npm test)` (a folder name with a
//   space or a shell character in double quotes); '' for none. runSuite (suite-commands.js) recognizes it and
//   runs each entry in its own folder.
// - splitTestCommands(line) → the entries of a line joinTestCommands wrote, or null for any other line (a single
//   command, a line with no `(cd <folder> && …)` part).

const fs = require('fs');
const path = require('path');
const { globListMatcher, TESTS_PATHS } = require('@craftorio/shared/globs');
const { lockfileOf } = require('@craftorio/shared/project-toolchains.cjs');
const { programOnPath } = require('./command-missing');
const { isDependencyFolder, projectSubfolders } = require('./project-folders');
const {
  cdPrefix,
  joinTestCommands,
  shellSegments,
  splitTestCommands,
} = require('./suite-command-parts');

const exists = (dir, f) => { try { return fs.existsSync(path.join(dir, f)); } catch { return false; } };
const someFile = (dir, re) => { try { return fs.readdirSync(dir).some((f) => re.test(f)); } catch { return false; } };
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

// The files that make a folder a Gradle or a Python project (#82: the rule check's "Looked for" uses them too)
const GRADLE_BUILD_FILES = ['build.gradle', 'build.gradle.kts'];
const PYTHON_PROJECT_FILES = ['pyproject.toml', 'pytest.ini', 'setup.cfg', 'tox.ini', 'setup.py', 'requirements.txt'];
const MAKEFILES = ['GNUmakefile', 'makefile', 'Makefile'];
const TEST_FILE = globListMatcher(TESTS_PATHS);
const PYTEST = /^python3? -m pytest$/;
const MAX_DEPTH = 4;
// a folder name that goes into a shell line unquoted

// #575: `python` when the PATH has it, else `python3` when it has that one, else `python` (as before)
function pythonProgram(env = process.env) {
  if (programOnPath('python', { env })) return 'python';
  return programOnPath('python3', { env }) ? 'python3' : 'python';
}

// a Python test file (a .py file the shared test patterns name) up to MAX_DEPTH folders down, dependencies and
// dot folders aside
function hasPythonTests(dir, rel = '', depth = 0) {
  let entries;
  try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return false; }
  return entries.some((e) => {
    if (e.name.startsWith('.') || e.name === 'node_modules' || isDependencyFolder(e.name)) return false;
    const child = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) return depth < MAX_DEPTH && hasPythonTests(dir, child, depth + 1);
    return e.name.endsWith('.py') && TEST_FILE.test(child);
  });
}

/** The manager named by the lockfile, then by package.json, or null. */
function packageManagerOf(dir, pkg = readJson(path.join(dir, 'package.json'))) {
  return lockfileOf((file) => exists(dir, file))?.manager || /^(npm|pnpm|yarn|bun)@/.exec(pkg?.packageManager)?.[1] || null;
}

/** Return the npm test command for a parsed package.json with a real test script. */
function npmTestCommand(pkg) {
  const test = pkg?.scripts?.test;
  // npm init's placeholder is not a suite
  return typeof test === 'string' && test.trim() && !/no test specified/.test(test) ? 'npm test' : null;
}

// #719: the test script run by the folder's package manager (its lockfile's, else the parent folder's, else npm)
function npmCommand(dir, inheritedManager) {
  const pkg = readJson(path.join(dir, 'package.json'));
  if (!npmTestCommand(pkg)) return null;
  const manager = packageManagerOf(dir, pkg) || inheritedManager || 'npm';
  return manager === 'bun' ? 'bun run test' : `${manager} test`;
}

function mavenCommand(dir) {
  if (!exists(dir, 'pom.xml')) return null;
  if (process.platform === 'win32' && exists(dir, 'mvnw.cmd')) return 'mvnw.cmd -B test';
  return exists(dir, 'mvnw') ? './mvnw -B test' : 'mvn -B test';
}

function gradleCommand(dir) {
  if (!GRADLE_BUILD_FILES.some((f) => exists(dir, f))) return null;
  if (process.platform === 'win32' && exists(dir, 'gradlew.bat')) return 'gradlew.bat test';
  return exists(dir, 'gradlew') ? './gradlew test' : 'gradle test';
}

// #575: composer's own `test` script, else PHPUnit installed by composer
function phpCommand(dir) {
  if (!exists(dir, 'composer.json')) return null;
  const composer = readJson(path.join(dir, 'composer.json')) || {};
  if (composer.scripts?.test) return 'composer test';
  const phpunit = exists(dir, 'phpunit.xml') || exists(dir, 'phpunit.xml.dist') || !!composer['require-dev']?.['phpunit/phpunit'] || !!composer.require?.['phpunit/phpunit'];
  if (!phpunit) return null;
  return process.platform === 'win32' ? 'vendor\\bin\\phpunit' : 'vendor/bin/phpunit';
}

// #575: RSpec (.rspec or spec/), else minitest through the Rakefile's test task
function rubyCommand(dir) {
  if (!exists(dir, 'Gemfile')) return null;
  if (exists(dir, '.rspec') || exists(dir, 'spec')) return 'bundle exec rspec';
  return exists(dir, 'Rakefile') && exists(dir, 'test') ? 'bundle exec rake test' : null;
}

// #575: a Makefile with a `test` target
function makeCommand(dir) {
  return MAKEFILES.some((f) => /^test\s*:(?!=)/m.test(readText(path.join(dir, f)))) ? 'make test' : null;
}

/** Every kind of test command the folder's own files give (see the header), in order; [] for none.
 * @param {string} dir @param {string | null} [inheritedManager]
 */
function folderCommands(dir, inheritedManager = null) {
  if (!dir || !fs.existsSync(dir)) return [];
  const python = PYTHON_PROJECT_FILES.some((f) => exists(dir, f)) ? `${pythonProgram()} -m pytest` : null;
  const found = [
    npmCommand(dir, inheritedManager),
    exists(dir, 'go.mod') ? 'go test ./...' : null,
    exists(dir, 'Cargo.toml') ? 'cargo test' : null, // #735: a Rust crate
    mavenCommand(dir),
    gradleCommand(dir),
    someFile(dir, /\.(sln|csproj)$/i) ? 'dotnet test' : null,
    python,
    phpCommand(dir),
    rubyCommand(dir),
  ].filter(Boolean);
  // a pyproject.toml or a requirements.txt next to another project is not a pytest suite without a test file
  const kept = found.length > 1 && python && !hasPythonTests(dir) ? found.filter((c) => c !== python) : found;
  if (kept.length) return kept;
  const make = makeCommand(dir);
  return make ? [make] : [];
}

/** The project's whole-suite command from the files of its folder (the first kind found), or null. */
function detectTestCommand(dir) {
  return folderCommands(dir)[0] || null;
}

/** #575 Every test command of the project: the root's, else each subfolder's one level down → [{ folder, command }]. */
function detectTestCommands(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  const root = folderCommands(dir);
  if (root.length) return root.map((command) => ({ folder: '.', command }));
  const manager = packageManagerOf(dir);
  return projectSubfolders(dir).flatMap((folder) => folderCommands(path.join(dir, folder), manager).map((command) => ({ folder, command })));
}

/** #581: whether a command is only a pytest guessed from a Python project file */
const isGuessedPytest = (command) => PYTEST.test(String(command || '').trim());

module.exports = {
  cdPrefix,
  detectTestCommand,
  detectTestCommands,
  exists,
  folderCommands,
  GRADLE_BUILD_FILES,
  isGuessedPytest,
  joinTestCommands,
  MAKEFILES,
  npmTestCommand,
  packageManagerOf,
  PYTHON_PROJECT_FILES,
  pythonProgram,
  shellSegments,
  someFile,
  splitTestCommands,
};
