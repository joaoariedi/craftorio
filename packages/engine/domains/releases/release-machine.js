// @ts-check
// The releases module's operations of the run's machine adapter (#353, moved out of engine/machine-actions.js, #177):
// a transition's `ship: { tag }` (shipRelease), a Local run's push_main (pushBase, #861) and the run's issues left
// open after it (closeLeftOpen, #467), and the release steps' writes (the product's version command, #46; the
// release version, #325; the release notes, #224). They join the adapter through the run's step registry
// (engine/run/step-registry.js): machine-actions.js adds `real({ runCommand })` to its real adapter and
// `simulated()` to its simulated one.

'use strict';

const {
  closeLeftOpen,
  pushBase,
  shipRelease,
  testResults,
  writeProductVersion,
  writeReleaseNotes,
  writeReleaseVersion,
} = require('./releases');
const {
  bringFix,
  ciRunOf,
  closeDeliveredIssues,
  fetchBranches,
  shipRemoteRelease,
  shipVersion,
} = require('./release-production');
const { originUrl } = require('../local/local-push');

// the real adapter's operations; runCommand: the adapter's command runner (a transition's action, #470)
/** @param {{ runCommand: (cmd: string, opts?: any) => Promise<any> }} helpers */
function real({ runCommand }) {
  return {
    // #588: a two-branch project ships the work branch's commit up to its production branch (shipVersion)
    /** @param {any} opts */
    // #613: `remote` (Remote and Fork modes) ships the run's commit on top of origin's work branch; `tests` and
    // `language` write the version's pull request
    // one branch in Remote and Fork modes: shipRemoteRelease (the local base is not needed); #687 by the version's pull
    // request to the base when the team works by pull request (`landing` pull_request)
    ship: ({ repo, base, tag, expect, production, landing, remote = false, tests = null, steps = null, language = 'en', resumed = false }) => {
      const results = tests || (steps ? testResults(steps) : null);
      if (production && production !== base) return shipVersion({ repo, base, production, tag, expect, landing, remote, tests: results, language, resumed });
      return remote ? shipRemoteRelease({ repo, base, tag, expect, landing, tests: results, language, resumed }) : shipRelease({ repo, base, tag, expect });
    },
    // #613: origin's work branch read again before the Ship gate (what the team pushed while the suites ran); a
    // repository without origin (Local, one branch) has nothing to read
    /** @param {any} o */
    fetchBase: async ({ repo, base }) => ((await originUrl(repo)) ? fetchBranches(repo, [base]) : null),
    // #613: the CI run a release's tag started, from the platform (never an agent's link)
    /** @param {any} o */
    ciRun: ({ repo, ref }) => ciRunOf({ repo, ref }),
    // #861: a Local run's push_main pushes the local base (a local-folder origin: fast-forwarded there)
    /** @param {any} opts */
    pushBase: ({ repo, base }) => pushBase({ repo, base }),
    // #588: a Local hotfix merged into the local production branch brought to the local work branch (pushed with it)
    /** @param {any} opts */
    bringFix: ({ repo, from, to, push }) => bringFix({ repo, from, to, push }),
    // #467: after that push, the run's issues still open closed with a comment naming the commit (the platform's own
    // close given 10 s first)
    /** @param {any} o */
    closeLeftOpen: (o) => closeLeftOpen({ ...o, settleMs: 10e3 }),
    // #613: a feature merged into a work branch that is not the default one: its issues closed with a comment
    /** @param {any} o */
    closeDeliveredIssues: (o) => closeDeliveredIssues(o),
    // #46: the product's own version command runs as a transition's action does
    /** @param {any} opts */
    writeProductVersion: ({ passthrough = [], ...opts }) => writeProductVersion({ ...opts, mock: false, run: (/** @type {string} */ cmd, /** @type {any} */ o) => runCommand(cmd, { ...o, passthrough }) }),
    /** @param {any} opts */
    writeReleaseVersion: (opts) => writeReleaseVersion({ ...opts, mock: false }),
    /** @param {any} opts */
    writeReleaseNotes: (opts) => writeReleaseNotes({ ...opts, mock: false }),
  };
}

// the simulated adapter's operations: nothing ships, pushes or closes; the writes say what a real run would set
function simulated() {
  return {
    // #613: a version going up by pull request waits for the team's approval (a fictitious link, nothing opened);
    // only in Remote and Fork modes (`remote`), the ones whose workflow path waits (a Local version ships as before)
    /** @param {any} [opts] */
    // #687: one branch too (the version's pull request to the base)
    ship: (opts = {}) => Promise.resolve(opts.remote && opts.landing === 'pull_request' && !opts.resumed
      ? { skipped: true, waiting: 'pull_request', url: 'https://example.invalid/pull/1', landed: false, tagged: false, output: '[mock] release pull request not opened' }
      : { skipped: true, output: '[mock] release not pushed, not tagged' }),
    fetchBase: () => Promise.resolve(null),
    ciRun: () => Promise.resolve(null),
    pushBase: () => Promise.resolve({ skipped: true, pushed: false, commits: [], output: '[mock] local base not pushed' }),
    bringFix: () => Promise.resolve({ brought: false, commit: null, skipped: true }),
    closeLeftOpen: () => Promise.resolve({ closed: [], already: [], failed: [], skipped: '[mock] no issue closed' }),
    closeDeliveredIssues: () => Promise.resolve({ closed: [], kept: [], failed: [], skipped: '' }),
    // runs and writes nothing: say what a real run would set
    /** @param {any} opts */
    writeProductVersion: ({ passthrough: _, ...opts }) => writeProductVersion({ ...opts, mock: true }),
    /** @param {any} opts */
    writeReleaseVersion: (opts) => writeReleaseVersion({ ...opts, mock: true }),
    /** @param {any} opts */
    writeReleaseNotes: (opts) => writeReleaseNotes({ ...opts, mock: true }),
  };
}

module.exports = {
  real,
  simulated,
};
