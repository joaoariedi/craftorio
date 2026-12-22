// @ts-check
// Lockfile precedence and official install hints shared by import, dependency caching, and run diagnostics.
'use strict';

const LOCKFILES = [
  { lockfile: 'npm-shrinkwrap.json', manager: 'npm' },
  { lockfile: 'package-lock.json', manager: 'npm' },
  { lockfile: 'pnpm-lock.yaml', manager: 'pnpm' },
  { lockfile: 'yarn.lock', manager: 'yarn' },
  { lockfile: 'bun.lock', manager: 'bun' },
  { lockfile: 'bun.lockb', manager: 'bun' },
];

/**
 * The folder's lockfile (`has(file)`: the file exists) → { lockfile, manager } or undefined: the first by LOCKFILES'
 * order. #869: with several lockfiles and `opts`, the most recent one (`time(lockfile)`, larger is newer; equal times
 * keep the order) whose manager is `installed`, else the first by order; `skipped` lists the newer ones passed over
 * because their manager is not installed (the screen says which lockfile was used and why).
 * @param {(file: string) => boolean} has
 * @param {{ time?: (lockfile: string) => number, installed?: (manager: string) => boolean }} [opts]
 * @returns {{ lockfile: string, manager: string, skipped?: { lockfile: string, manager: string }[] } | undefined}
 */
function lockfileOf(has, { time, installed } = {}) {
  const found = LOCKFILES.filter(({ lockfile }) => has(lockfile));
  if (found.length < 2 || (!time && !installed)) return found[0];
  const newest = time ? [...found].sort((a, b) => (time(b.lockfile) || 0) - (time(a.lockfile) || 0)) : found;
  const ok = installed || (() => true);
  const pick = newest.find((l) => ok(l.manager));
  if (!pick) return found[0];
  const skipped = newest.slice(0, newest.indexOf(pick)).filter((l) => l.manager !== pick.manager);
  return skipped.length ? { ...pick, skipped } : { ...pick };
}

/** @type {[string[], string][]} */
const INSTALL_HINTS = [
  [['go', 'gofmt'], 'https://go.dev/dl/'],
  [['cargo', 'rustc', 'rustup'], 'https://rustup.rs/'],
  [['java', 'javac'], 'https://adoptium.net/'],
  [['mvn'], 'https://maven.apache.org/install.html'],
  [['gradle'], 'https://gradle.org/install/'],
  [['php'], 'https://www.php.net/downloads'],
  [['composer'], 'https://getcomposer.org/download/'],
  [['python', 'python3', 'py', 'pip', 'pip3', 'pytest'], 'https://www.python.org/downloads/'],
  [['node', 'npm', 'npx'], 'https://nodejs.org/download/'],
  [['pnpm'], 'https://pnpm.io/installation'],
  [['yarn'], 'https://yarnpkg.com/getting-started/install'],
  [['bun'], 'https://bun.sh/docs/installation'],
  [['dotnet'], 'https://dotnet.microsoft.com/download'],
  [['ruby', 'bundle', 'bundler', 'rake', 'rspec'], 'https://www.ruby-lang.org/en/downloads/'],
];

/** @param {string} tool */
const installHint = (tool) => INSTALL_HINTS.find(([names]) => names.includes(tool))?.[1] || null;

module.exports = {
  installHint,
  LOCKFILES,
  lockfileOf,
};
