// @ts-check
// #685: the summary a shipped release run leaves when no review turn wrote one. release.yaml's review step (#290)
// writes release-summary.md only after a fix or a second round of a suite; a release whose suites were green at
// their first round left none, so releases:summary answered 500. Made from the run's own steps instead:
//   releaseRunSummary({ tag, steps })  the Markdown: its verdict, its suites (releases.js testResults) and its notes
//   leaveRunSummary(runDir, summary)   release-summary.md written in the run's folder from its summary.json, when
//                                      it has none (the service calls it when a real release ships)

'use strict';

const fs = require('fs');
const path = require('path');
const { testResults } = require('./releases');

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// the verdict, from the run's own steps: its suites' rounds and its fix turns (a review that failed or timed out
// leaves no summary either, after a fix or a second round)
function verdictOf(name, steps) {
  const rounds = Math.max(0, ...['unit', 'e2e'].map((id) => Number(steps?.[id]?.visits) || 0));
  const fixes = ['fix', 'fix_tests'].reduce((n, id) => n + (Number(steps?.[id]?.visits) || 0), 0);
  if (rounds <= 1 && !fixes) return `${name} shipped: every suite passed at its first round, so no fix nor review was needed.`;
  return `${name} shipped after ${plural(rounds, 'round')} of its suites and ${plural(fixes, 'fix turn')}; its review wrote no summary, so this one is made from the run's steps.`;
}

/**
 * #685: the summary a shipped release run leaves when no review turn wrote one (each suite green at its first
 * round: release.yaml skips the review; or a review that failed), so releases:summary answers: its tag, its suites
 * and its release notes.
 * @param {{ tag?: string, steps?: Record<string, any> }} o
 */
function releaseRunSummary({ tag = '', steps = {} } = {}) {
  const tests = testResults(steps);
  const suite = (name, t) => `- ${name}: ${t ? `${t.status}${t.passed != null ? ` (${t.passed} passed${t.failed ? `, ${t.failed} failed` : ''})` : ''}` : 'not run'}`;
  const notes = steps?.notes?.output;
  return [
    '## Verdict', '',
    verdictOf(tag || 'The release', steps), '',
    '## Tests', '',
    suite('Unit', tests.unit), suite('E2E', tests.e2e), '',
    '## Release notes', '',
    String(notes?.notes || notes?.message || 'No release notes were written.').trim(), '',
  ].join('\n');
}

/**
 * #685: a shipped release run's release-summary.md in its folder `runDir`, made from its summary.json (`summary`)
 * when no review turn wrote one; false when it has one already, or nothing to make it from.
 * @param {string} runDir @param {{ release?: { tag?: string }, steps?: Record<string, any> } | null} summary
 */
function leaveRunSummary(runDir, summary) {
  const file = path.join(runDir, 'release-summary.md');
  if (fs.existsSync(file) || !summary?.steps) return false;
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(file, releaseRunSummary({ tag: summary.release?.tag || '', steps: summary.steps }));
  return true;
}

module.exports = {
  leaveRunSummary,
  releaseRunSummary,
};
