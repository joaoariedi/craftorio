// @ts-check
// The project's own linter and type checker (#50), for the check step (check-step.js) of a project with no
// `check` script and no check_command. Found, never guessed: a tool counts only when the project's files
// configure it AND it is installed (the project's node_modules/.bin, or the PATH the command runs with); the
// toolchain's own checkers need no configuration (#82: cargo clippy, else cargo check; go vet).
// Nothing is downloaded (no npx, the offline and no-restore options of each tool) and nothing is rewritten: a
// command that would is in `rewrites`, with why, and never runs. One rule per language, documented in
// docs/features/developer-check.md.
// foundChecks(dir, { env, platform }) → { checks: [{ command, env?, tool, unready?, fallback? }], looked_for: [string], rewrites: [{ name, why }] }
// - tool: a short name for the log file; env: what the command's environment gets on top;
// - unready: what the command prints when it could not run at all (not a finding of it);
// - fallback (#82): another check, with `when`: what the command prints when the fallback runs instead;
// - looked_for (#82): per language found with nothing to run, the checker it looked for (said when skipped).

'use strict';

const fs = require('fs');
const path = require('path');
const { installHint } = require('@craftorio/shared/project-toolchains.cjs');
const { programInFolder, programOnPath } = require('./command-missing');
const { packageScript } = require('./server-commands');
const { packageScript: scriptBody } = require('./package-script');
const {
  cdPrefix,
  GRADLE_BUILD_FILES,
  packageManagerOf,
  PYTHON_PROJECT_FILES,
  shellSegments,
  splitTestCommands,
} = require('./test-commands');

const read = (dir, rel) => { try { return fs.readFileSync(path.join(dir, rel), 'utf8'); } catch { return ''; } };
const listDir = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
// the section `name` of an INI or TOML text, its header included, up to the next header; '' without it
const sectionOf = (text, name) => text.split(/^(?=[ \t]*\[)/m).find((s) => s.trimStart().startsWith(`[${name}]`)) || '';
const firstOf = (dir, names) => names.find((n) => fs.existsSync(path.join(dir, n))) || null;

// ---- commands that rewrite files -----------------------------------------------------------------

const REWRITES = [
  /(?:^|\s)(--(?:apply|apply-unsafe|fix|fix-only|in-place|write))(?![\w-]|=false)/,
  /\b(?:gofmt|prettier)\b[^&|;]*\s(-w)(?![\w-])/,
  /\b((?:dotnet|ruff) format|cargo fmt)\b(?![^&|;]*--(?:check|diff|verify-no-changes))/,
];
const SCRIPT_RUN = /\b(bun|npm|pnpm|yarn)(?=\s+([^&|;\n]+))/g; // a lookahead: the words may hold another run
const SCRIPT_LIST = /\b(?:npm-run-all2?|run-[ps])\s+([^&|;]+)/g;

// the scripts of package.json a script's text runs (`npm run --silent x`, `run-s lint:*`)
function scriptsRun(text, scripts) {
  const names = [...text.matchAll(SCRIPT_RUN)].map((m) => packageScript(m[1], m[2].replace(/["'`()]/g, '').trim().split(/\s+/)));
  const listed = [...text.matchAll(SCRIPT_LIST)].flatMap((m) => m[1].trim().split(/\s+/));
  const globs = listed.map((g) => new RegExp(`^${g.replace(/["']/g, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*')}$`));
  return Object.keys(scripts).filter((s) => names.includes(s) || globs.some((g) => g.test(s)));
}

// What makes a script rewrite files (`--fix`), its pre and post scripts and the scripts it runs included, or null
function rewritesFiles(name, scripts, seen = new Set()) {
  for (const s of [`pre${name}`, name, `post${name}`]) {
    if (seen.has(s) || typeof scripts[s] !== 'string') continue;
    seen.add(s);
    const own = REWRITES.map((re) => re.exec(scripts[s])?.[1]).find(Boolean);
    if (own) return own;
    for (const nested of scriptsRun(scripts[s], scripts)) {
      const why = rewritesFiles(nested, scripts, seen);
      if (why) return why;
    }
  }
  return null;
}

// ---- one rule per language -------------------------------------------------------------------------

const ESLINT_CONFIG = /^(?:eslint\.config\.[cm]?[jt]s|\.eslintrc(?:\.(?:c?js|json|ya?ml))?)$/;

// the project's script `name`, else its local tool when configured
function scriptOr(name, scripts, manager, local) {
  if (!String(scripts[name] || '').trim()) return local();
  const command = `${manager} run ${name}`;
  const why = rewritesFiles(name, scripts);
  return why ? { rewrites: { name: command, why } } : { command, tool: name };
}

function javascript({ dir, platform }) {
  let pkg = null;
  try { pkg = JSON.parse(read(dir, 'package.json')); } catch { /* no package.json */ }
  if (!pkg) return [];
  const scripts = pkg.scripts || {};
  const manager = packageManagerOf(dir, pkg) || 'npm';
  const bin = (name) => {
    const rel = path.join('node_modules', '.bin', platform === 'win32' ? `${name}.cmd` : name);
    return fs.existsSync(path.join(dir, rel)) ? rel : null;
  };
  const eslint = bin('eslint');
  const tsc = bin('tsc');
  return [
    scriptOr('lint', scripts, manager, () => (eslint && (pkg.eslintConfig || listDir(dir).some((f) => ESLINT_CONFIG.test(f))) ? { command: `${eslint} .`, tool: 'eslint' } : null)),
    scriptOr('typecheck', scripts, manager, () => (tsc && firstOf(dir, ['tsconfig.json']) ? { command: `${tsc} --noEmit --pretty false`, tool: 'tsc' } : null)),
  ];
}

function python({ dir, installed }) {
  const pyproject = read(dir, 'pyproject.toml');
  const ruff = firstOf(dir, ['ruff.toml', '.ruff.toml']) || /^\s*\[tool\.ruff[.\]]/m.test(pyproject);
  const mypyIni = read(dir, 'mypy.ini') || read(dir, '.mypy.ini');
  const mypyConfig = mypyIni ? sectionOf(mypyIni, 'mypy') : sectionOf(pyproject, 'tool.mypy') || sectionOf(read(dir, 'setup.cfg'), 'mypy');
  // mypy checks the files its own section names (never another tool's `packages`), else the whole folder
  const target = /^\s*(?:files|modules|packages)\s*=/m.test(mypyConfig) ? '' : ' .';
  const checks = [
    ruff && installed('ruff') && { command: 'ruff check --no-fix --output-format concise .', tool: 'ruff' },
    (mypyIni || mypyConfig) && installed('mypy') && { command: `mypy --no-pretty --no-install-types --no-error-summary${target}`, tool: 'mypy' },
  ];
  // #82: a Python project (the suite's own detection) with neither says what was looked for
  const project = firstOf(dir, PYTHON_PROJECT_FILES);
  return checks.some(Boolean) || !project ? checks : [{ missing: '`ruff` or `mypy`, configured and installed (Python)' }];
}

function go({ dir, installed }) {
  if (!firstOf(dir, ['go.mod', 'go.work'])) return [];
  const config = firstOf(dir, ['.golangci.yml', '.golangci.yaml', '.golangci.toml', '.golangci.json']);
  if (config && installed('golangci-lint')) {
    const fix = /^\s*"?fix"?\s*[:=]\s*true\b/m.exec(read(dir, config));
    if (fix) return [{ rewrites: { name: 'golangci-lint run', why: `fix: true in ${config}` } }];
    return [{ command: 'golangci-lint run', env: { GOPROXY: 'off' }, tool: 'golangci-lint' }];
  }
  // #82: the toolchain's own checker needs no configuration; a module never downloaded is not a finding.
  // Only on a module root (the suite's own `go.mod`): at a go.work root, `go vet ./...` matches no module
  if (installed('go') && firstOf(dir, ['go.mod'])) return [{ command: 'go vet ./...', env: { GOPROXY: 'off' }, tool: 'go-vet', unready: /GOPROXY=off|module lookup disabled|missing go\.sum entry/ }];
  if (!installed('go')) return [{ missing: config ? '`golangci-lint` or `go vet` (Go)' : '`go vet` (Go)' }];
  return [{ missing: '`golangci-lint`, configured and installed (Go workspace: `go vet` needs a `go.mod` at the root)' }];
}

// #82: cargo is enough: clippy when its component is installed, else `cargo check`. Cargo's exit code decides,
// as ESLint's does: warnings (clippy's default `warn` lints, the compiler's) exit 0 and send nothing back;
// errors and `deny` lints do.
function rust({ dir, installed }) {
  if (!read(dir, 'Cargo.toml')) return [];
  if (!installed('cargo')) return [{ missing: '`cargo` (Rust: `cargo clippy`, else `cargo check`)' }];
  // --frozen: offline, and Cargo.lock stays as it is
  const offline = firstOf(dir, ['Cargo.lock']) ? '--frozen' : '--offline';
  // dependencies never downloaded, or a Cargo.lock that would have to change
  const unready = /--offline was specified|--frozen was (?:passed|specified)|failed to download|lock file .*needs to be updated/;
  const check = { command: `cargo check ${offline} --message-format short`, tool: 'cargo-check', unready };
  // rustup's `cargo-clippy` proxy is on the PATH even without the component: then `cargo check` runs instead
  if (installed('cargo-clippy')) return [{ command: `cargo clippy ${offline} --message-format short`, tool: 'clippy', unready, fallback: { ...check, when: /is not installed for the toolchain/ } }];
  return [check];
}

function java({ dir, installed }) {
  const pom = read(dir, 'pom.xml').replace(/<!--[\s\S]*?-->/g, '');
  // #82: Gradle's `check` runs the tests too: the suite's job, never run here
  if (!pom) return firstOf(dir, GRADLE_BUILD_FILES) ?[{ missing: 'a Gradle linter (`gradle check` runs the tests too: left to the suite)' }] : [];
  if (!/<artifactId>\s*maven-checkstyle-plugin\s*</.test(pom)) return [{ missing: '`maven-checkstyle-plugin` in pom.xml (Java)' }];
  if (!installed('mvn')) return [{ missing: '`mvn` (Java: Checkstyle)' }];
  // offline: a plugin that was never downloaded is not a finding
  return [{ command: 'mvn -o -B checkstyle:check', tool: 'checkstyle', unready: /in offline mode|PluginResolutionException|NoPluginFoundForPrefix/ }];
}

const DOTNET_ANALYZERS = /<(?:AnalysisLevel|AnalysisMode|EnableNETAnalyzers|EnforceCodeStyleInBuild|TreatWarningsAsErrors)\b|<PackageReference[^>]*Analyzers"/;
function csharp({ dir, installed }) {
  const files = listDir(dir);
  if (!files.some((f) => /\.(?:csproj|slnx?)$/i.test(f))) return [];
  if (!installed('dotnet')) return [{ missing: '`dotnet` (C#: `dotnet build` with the .NET analyzers)' }];
  const projects = files.filter((f) => /\.csproj$/i.test(f) || f === 'Directory.Build.props');
  const configured = projects.some((f) => DOTNET_ANALYZERS.test(read(dir, f))) || /^\s*(?:csharp_style|dotnet_diagnostic|dotnet_style)/m.test(read(dir, '.editorconfig'));
  if (!configured) return [{ missing: 'the .NET analyzers configured in a `*.csproj`, `Directory.Build.props` or `.editorconfig` (C#)' }];
  // a checkout nobody restored, or several solutions in one folder
  return [{ command: 'dotnet build --no-restore --no-incremental -nologo', tool: 'dotnet', unready: /\b(?:MSB1011|NETSDK1004)\b/ }];
}

const LANGUAGES = [javascript, python, go, rust, java, csharp];

function foundChecks(dir, { env = process.env, platform = process.platform } = {}) {
  if (!dir) return { checks: [], rewrites: [], looked_for: [] };
  const installed = (name) => programOnPath(name, { env, platform });
  const found = LANGUAGES.flatMap((rule) => rule({ dir, installed, platform })).filter(Boolean);
  return {
    checks: found.filter((f) => f.command),
    looked_for: found.filter((f) => f.missing).map((f) => f.missing),
    rewrites: found.filter((f) => f.rewrites).map((f) => f.rewrites),
  };
}

const BUILTIN = /^(?:call|cd|echo|exit|export|printf|rem|set|test|true|false)$/i;
const EXECUTABLE = /^(?:\w+=(?:"[^"]*"|'[^']*'|[^\s]+)\s+)*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([\w./\\:-]+))(?=[\s<>]|$)/;

/**
 * The missing executables of detected commands: [{ tool, install, folder (where the command runs), manager? (a
 * package script's tool: the package manager running it) }]. Inspect the command and its package script without
 * running either.
 */
function missingCommandTools(dir, command, { env = process.env, platform = process.platform, installed = (tool) => programOnPath(tool, { env, platform }) } = {}) {
  if (!dir || !command) return [];
  const missing = [];
  const seen = new Set();
  const inspect = (/** @type {string} */ cwd, /** @type {string} */ line, /** @type {string | null} */ manager = null) => {
    const key = `${cwd}\n${manager}\n${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    const cd = cdPrefix(line);
    if (cd) return inspect(path.resolve(cwd, cd.dir), cd.rest, manager);
    for (const part of shellSegments(line, platform)) {
      if (part.startsWith('(') && part.endsWith(')')) { inspect(cwd, part.slice(1, -1).trim(), manager); continue; }
      const match = EXECUTABLE.exec(part);
      const tool = match && (match[1] || match[2] || match[3]);
      if (!tool || BUILTIN.test(tool)) continue;
      const local = programInFolder(tool, cwd, { env, platform, script: !!manager });
      if (!local && !installed(tool)) {
        const name = path.posix.basename(tool.replace(/\\/g, '/')).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
        const install = installHint(name) || (manager ? `${manager} install` : null);
        // #773: the folder the command runs in, and the package manager of a package script's tool
        missing.push({ tool, install, folder: cwd, ...(manager ? { manager } : {}) });
        continue;
      }
      const script = tool === 'bun' && /^bun\s+test\b/.test(part) ? null : scriptBody(part, cwd);
      if (typeof script === 'string' && !(tool === 'yarn' && fs.existsSync(path.join(cwd, '.pnp.cjs')))) inspect(cwd, script, tool);
    }
  };
  for (const entry of splitTestCommands(command) || [{ folder: '.', command }]) inspect(path.resolve(dir, entry.folder), entry.command);
  return missing;
}

module.exports = {
  foundChecks,
  missingCommandTools,
};
