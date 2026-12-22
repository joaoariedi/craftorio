// The Oracle's checker (#184): verify a claim by running it. Runs one test file or test command on a
// scratch checkout of a project's branch (a detached git worktree under <workspace>/oracle/checks/,
// removed afterwards: the project's own checkout is never touched) with CRAFTORIO_SIMULATION_ONLY=1,
// and returns the result with its evidence (exit code, duration, the failing tests, the output's
// tail). No model call. The command is parsed here, never given to a shell as written: one program
// of CHECK_PROGRAMS and plain arguments (no pipes, redirections, chains or inline code). A quick check
// (the Oracle's `delegate` to `checker`) stops at QUICK_MS; a longer one is a `check.run` action card
// the owner confirms (packages/engine/domains/oracle/oracle-actions.js), with LONG_MS.
// The project's node_modules (when it has one) is linked into the checkout and unlinked before the
// checkout is removed, so the check runs without an install.
// The checker runs with the suite's allowlisted environment (packages/engine/engine/child-env.js, no
// platform tokens), and every argument that names a path must resolve, symbolic links included, inside
// the checkout (or the project's node_modules linked into it): anything else is refused before it runs.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { childEnv } = require('../../engine/child-env');
const { engineGitEnv, withSafeGit } = require('../../engine/engine-git');
const { killTree, OWN_GROUP, resolveCommand } = require('../../engine/providers');
const { ranNoTest } = require('../../engine/suite-counts');
const { failuresIn } = require('../../engine/suite-failures');
const { isUnder } = require('../../engine/worktree');
const { runShim } = require('../machine/shell');
const { insidePath } = require('./oracle-read');

const QUICK_MS = 2 * 60e3;
const LONG_MS = 20 * 60e3;
const TAIL_CHARS = 4000;
const MAX_OUTPUT = 1e6; // what is kept of a long output to find the failing tests in
const MAX_FAILURES = 20;
// the test runners a check may start; #577 the build and test tools of the workflows' `toolchains` anchor
// (workflows/*.yaml), the ./gradlew and ./mvnw wrappers included
const CHECK_PROGRAMS = [
  './gradlew',
  './mvnw',
  'bundle',
  'cargo',
  'composer',
  'dotnet',
  'go',
  'gradle',
  'jest',
  'make',
  'mocha',
  'mvn',
  'node',
  'npm',
  'pnpm',
  'poetry',
  'pytest',
  'python',
  'python3',
  'uv',
  'vitest',
  'yarn',
];
// #577 the wrappers run from the checkout: ./gradlew and ./mvnw, gradlew.bat and mvnw.cmd on Windows
const WRAPPERS = {
  './gradlew': 'gradlew.bat',
  './mvnw': 'mvnw.cmd',
};
// plain arguments only: what a shell would read as code is refused
const SAFE_ARG = /^[A-Za-z0-9_@%+=:,./\\-]+$/;
const INLINE_CODE = new Set(['-c', '-e', '-p', '--eval', '--print']);
// the subcommands of the runners that could otherwise fetch and run a package (npm exec, go run
// pkg@latest, python -m pip): only the repository's own tests and scripts
const SUBCOMMANDS = {
  bundle: ['exec'],
  cargo: ['build', 'check', 'test'],
  composer: ['run', 'run-script', 'test'],
  dotnet: ['build', 'test'],
  go: ['test', 'vet'],
  npm: ['run', 'run-script', 't', 'test'],
  pnpm: ['run', 'test'],
  poetry: ['run'],
  python: ['-m'],
  python3: ['-m'],
  uv: ['run'],
  yarn: ['run', 'test'],
};
const PYTHON_MODULES = ['pytest', 'unittest'];
// #577 `bundle exec`, `poetry run` and `uv run` start one test runner of the project's own environment (a python
// there runs `-m pytest / unittest` only), never a tool they would install
const WRAPPED_RUNNERS = {
  bundle: ['rake', 'rspec'],
  poetry: ['pytest', 'python', 'python3'],
  uv: ['pytest', 'python', 'python3'],
};
// options that load or start code from outside the repository's tests, in any runner, spaced or with
// `=` (node loaders and preloads, npm's node options, go's exec wrappers and vet tools)
const CODE_OPTIONS = new Set([
  '--eval',
  '--exec',
  '--experimental-loader',
  '--import',
  '--inspect',
  '--inspect-brk',
  '--loader',
  '--node-options',
  '--print',
  '--require',
  '--toolexec',
  '--vettool',
  '-exec',
  '-r',
  '-toolexec',
  '-vettool',
]);
// #577 rake's options that run Ruby code given on the command line (case-sensitive: -E is not -e)
const RAKE_CODE_OPTIONS = new Set([
  '--execute',
  '--execute-continue',
  '--execute-print',
  '-E',
  '-e',
  '-p',
]);
// node's short options that take code or a preload: refused alone or combined (-pe, -re)
const NODE_CODE_FLAGS = /^-[A-Za-z]*[cepr][A-Za-z]*$/;
// mvn and gradle run their test goals only (a groupId:artifactId:version:goal would download and run a plugin)
// #577 the wrappers take the same goals; make its test and check targets (test, test-unit, check)
const GRADLE_GOALS = /^(:[\w.-]+)*:?(build|check|clean|test)$/;
const MVN_GOALS = /^(clean|compile|test|test-compile|verify)$/;
const BUILD_GOALS = {
  './gradlew': GRADLE_GOALS,
  './mvnw': MVN_GOALS,
  gradle: GRADLE_GOALS,
  make: /^(check|test)([-_.:][\w.:-]+)?$/,
  mvn: MVN_GOALS,
};
const BUILD_VALUE_OPTIONS = ['--activate-profiles', '--exclude-task', '--file', '--project-dir', '--projects', '--resume-from', '--tests', '--threads', '-P', '-T', '-f', '-p', '-pl', '-rf', '-x'];

/** The command's argv, or throws why it is refused. */
function parseCheckCommand(command) {
  const argv = String(command || '').trim().split(/\s+/).filter(Boolean);
  if (!argv.length) throw new Error('Say which test file or command to run (e.g. "node --test test/x.test.js").');
  const bad = argv.find((a) => !SAFE_ARG.test(a));
  if (bad) throw new Error(`The check runs plain arguments only (no quotes, pipes, redirections or chains): "${bad}" is refused.`);
  if (!CHECK_PROGRAMS.includes(argv[0].toLowerCase())) throw new Error(`A check starts a test runner (${CHECK_PROGRAMS.join(', ')}), not ${argv[0]}.`);
  const program = argv[0].toLowerCase();
  const args = argv.slice(1);
  if (args.some((a) => /data:|:\/\//i.test(a))) throw new Error('A check runs the repository\'s own files, not a URL or a data: module.');
  // #577 the runner a wrapper starts (bundle exec rake) is checked like the program itself
  const runner = WRAPPED_RUNNERS[program] ? String(argv[2] || '').toLowerCase() : program;
  const inline = (a) => INLINE_CODE.has(a) || a.split('=').some((part) => CODE_OPTIONS.has(part.toLowerCase()))
    || (program === 'node' && NODE_CODE_FLAGS.test(a))
    || (runner === 'rake' && RAKE_CODE_OPTIONS.has(a.split('=')[0]));
  if (args.some(inline)) throw new Error('A check runs the project\'s tests, not inline code, loaders or exec wrappers.');
  const sub = SUBCOMMANDS[program];
  if (sub && !sub.includes(argv[1])) throw new Error(`A check runs ${program} ${sub.join(' / ')} only.`);
  if (sub && argv[1] === '-m' && !PYTHON_MODULES.includes(argv[2])) throw new Error(`A check runs ${program} -m ${PYTHON_MODULES.join(' / ')} only.`);
  const wrapped = WRAPPED_RUNNERS[program];
  if (wrapped) {
    if (!wrapped.includes(argv[2])) throw new Error(`A check runs ${program} ${argv[1]} ${wrapped.join(' / ')} only.`);
    if (/^python3?$/.test(argv[2]) && (argv[3] !== '-m' || !PYTHON_MODULES.includes(argv[4]))) throw new Error(`A check runs ${program} ${argv[1]} ${argv[2]} -m ${PYTHON_MODULES.join(' / ')} only.`);
  }
  const goals = BUILD_GOALS[program];
  if (goals) {
    const positional = args.filter((a, i) => !a.startsWith('-') && !BUILD_VALUE_OPTIONS.includes(args[i - 1]));
    if (!positional.length || positional.some((a) => !goals.test(a))) throw new Error(`A check runs ${program}'s test goals only (e.g. ${program} test).`);
  }
  return argv;
}

/**
 * Throws when an argument of `argv` (or the value of an `--option=value`, or one item of a comma
 * list) names a path that resolves, symbolic links included, outside `dir` and `roots` (other
 * folders the check may read, e.g. the project's node_modules linked into the checkout).
 */
function checkPathArgs(argv, dir, roots = []) {
  const allowed = [dir, ...roots];
  for (const arg of argv.slice(1)) {
    for (const part of arg.split(/[=,]/)) {
      if (!part) continue;
      if (!allowed.some((root) => isUnder(root, path.resolve(dir, part)))) {
        throw new Error(`A check reads the checkout's own files only: "${part}" names a path outside it.`);
      }
    }
  }
}

const git = (cwd, args) => new Promise((resolve, reject) => {
  execFile('git', withSafeGit(['-C', cwd, ...args]), { timeout: 60e3, windowsHide: true, env: { ...engineGitEnv(), GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve(String(stdout).trim())));
});

// runs argv in cwd → { code, output, timedOut, durationMs }
function runCommand(argv, cwd, timeoutMs) {
  return new Promise((resolve) => {
    // the suite's allowlisted environment (no NODE_TEST_CONTEXT: a check started from a node:test
    // process reports like a top-level run)
    const env = { ...childEnv(process.env), CRAFTORIO_SIMULATION_ONLY: '1', CI: process.env.CI || '1' };
    // #577 a wrapper is the checkout's own script, never one found relative to the app's folder
    const wrapper = WRAPPERS[argv[0]] && path.join(cwd, process.platform === 'win32' ? WRAPPERS[argv[0]] : argv[0]);
    const resolved = resolveCommand(wrapper || argv[0]) || { file: wrapper || argv[0], shell: false };
    const started = Date.now();
    let output = '';
    let timedOut = false;
    let child;
    try {
      child = runShim(resolved.file, argv.slice(1), { cwd, env, windowsHide: true, ...OWN_GROUP });
    } catch (e) {
      resolve({ code: null, output: e.message, timedOut: false, durationMs: 0 });
      return;
    }
    const take = (d) => { output += d; if (output.length > MAX_OUTPUT) output = output.slice(-MAX_OUTPUT / 2); };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    child.on('error', (e) => { output += `\n${e.message}`; });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, output, timedOut, durationMs: Date.now() - started }); });
  });
}

// the names of the failing tests in a runner's output (node:test TAP/spec, Jest/Vitest, pytest, go)
function failingTests(output) {
  const names = [];
  for (const line of String(output).split(/\r?\n/)) {
    const m = line.match(/^\s*not ok \d+ - (.+?)\s*(#.*)?$/) || line.match(/^\s*✖ (.+?)(?: \(\d[\d.]*m?s\))?$/)
      || line.match(/^\s*(?:FAILED|FAIL:?|--- FAIL:) (.+?)\s*$/) || line.match(/^\s*● (.+?)\s*$/);
    if (m && !names.includes(m[1].trim())) names.push(m[1].trim());
    if (names.length >= MAX_FAILURES) break;
  }
  return names;
}

function scopedCheck(dir, { folder, files, commandFor }) {
  const cwd = insidePath(dir, folder);
  if (!fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) return { argv: [], cwd, missingFiles: files };
  const present = files.filter((file) => fs.statSync(insidePath(cwd, file), { throwIfNoEntry: false })?.isFile());
  const missingFiles = files.filter((file) => !present.includes(file));
  if (!present.length) return { argv: [], cwd, missingFiles };
  const narrowed = commandFor(present, cwd);
  if (!narrowed) throw new Error('The recorded suite command could not be restricted to the failing files.');
  return { argv: parseCheckCommand(narrowed), cwd, missingFiles };
}

/**
 * Runs a command on a scratch checkout. For a scoped suite, construct the command after
 * finding which files are present in the checkout being tested.
 * @param {{ folder: string, branch: string, command?: string, checksDir: string, timeoutMs?: number,
 *   scope?: { folder: string, files: string[], commandFor: (files: string[], cwd: string) => string|null } }} options
 */
async function runCheck({ folder, branch, command, checksDir, timeoutMs = QUICK_MS, scope }) {
  const rawArgv = scope ? [] : parseCheckCommand(command);
  const ref = String(branch || '').trim();
  if (!ref || ref.startsWith('-') || !SAFE_ARG.test(ref)) throw new Error('Say which branch to check out (e.g. "feature/x").');
  if (!folder || !fs.existsSync(folder)) throw new Error('The project\'s folder is missing.');
  const commit = await git(folder, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).catch(() => '');
  if (!commit) throw new Error(`The branch ${ref} does not exist in the project's repository.`);
  fs.mkdirSync(checksDir, { recursive: true });
  const dir = path.join(checksDir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`);
  await git(folder, ['worktree', 'add', '--detach', dir, commit]);
  const modules = path.join(dir, 'node_modules');
  let linked = false;
  let res;
  let check;
  try {
    const own = path.join(folder, 'node_modules');
    if (fs.existsSync(own) && !fs.existsSync(modules)) {
      try { fs.symlinkSync(own, modules, 'junction'); linked = true; } catch { /* the check runs without it */ }
    }
    check = scope ? scopedCheck(dir, scope) : { argv: rawArgv, cwd: dir, missingFiles: [] };
    const { argv, cwd } = check;
    if (argv.length) {
      checkPathArgs(argv, cwd, linked ? [own] : []);
      res = await runCommand(argv, cwd, timeoutMs);
    } else {
      res = { output: '', code: null, timedOut: false, durationMs: 0 };
    }
    return describeCheck({ ...check, ref, commit, timeoutMs, res, suiteFolder: scope?.folder });
  } finally {
    // the link first: removing the checkout must never reach the project's own node_modules
    if (linked) { try { fs.unlinkSync(modules); } catch { /* removed with the checkout */ } }
    await git(folder, ['worktree', 'remove', '--force', dir]).catch(() => fs.rmSync(dir, { recursive: true, force: true }));
    await git(folder, ['worktree', 'prune']).catch(() => {});
  }
}

function describeCheck({ argv, cwd, missingFiles, ref, commit, timeoutMs, res, suiteFolder }) {
  const failures = failingTests(res.output);
  const parsedFailures = failuresIn(res.output, cwd, argv.join(' '));
  const noTests = !argv.length || (!res.timedOut && ranNoTest(res.output, res.code));
  const ok = !res.timedOut && !noTests && res.code === 0;
  const verdict = res.timedOut
    ? `stopped after ${Math.round(timeoutMs / 1000)} s (longer than a quick check: propose a check.run card)`
    : noTests ? 'no tests ran' : ok ? 'pass' : `fail (exit code ${res.code})`;
  const tail = res.output.length > TAIL_CHARS ? `…${res.output.slice(-TAIL_CHARS)}` : res.output;
  const executed = argv.join(' ');
  const location = suiteFolder && suiteFolder !== '.' ? ` in ${suiteFolder}` : '';
  const text = [
    `Check of ${ref} (${commit.slice(0, 12)}): ${executed ? `\`${executed}\`${location} with CRAFTORIO_SIMULATION_ONLY=1` : 'no command ran'}, on a scratch checkout (removed).`,
    `Result: ${verdict}, ${(res.durationMs / 1000).toFixed(1)} s.`,
    missingFiles.length ? `Test files missing on the base${location}: ${missingFiles.join(', ')}` : '',
    failures.length ? `Failing tests:\n${failures.map((f) => `- ${f}`).join('\n')}` : '',
    `Output (end):\n${tail.trim() || '(none)'}`,
  ].filter(Boolean).join('\n\n');
  return { ok, text, command: executed ? executed + location : null, missingFiles, exitCode: res.code, durationMs: res.durationMs, timedOut: res.timedOut, failures, parsedFailures, noTests, commit };
}

module.exports = {
  CHECK_PROGRAMS,
  checkPathArgs,
  failingTests,
  LONG_MS,
  parseCheckCommand,
  QUICK_MS,
  runCheck,
};
