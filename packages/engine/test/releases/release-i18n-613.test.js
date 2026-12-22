// #613 the new texts of a release made from the remote work branch are in every catalog of packages/shared/i18n
// (English the source, then each translation), plural ones with their `one` / `other` forms. Acceptance test,
// written first.
//
// Contract (the i18n keys the developer adds; English texts below are the source wording):
// - engine.release_remote_ahead_summary (plural): "The team has {count} changes you do not have here." (Local mode)
// - engine.release_remote_ahead_bring: the "Bring them" choice of that question
// - engine.release_remote_moved_summary (plural): origin's work branch got {count} changes while the suites ran
// - engine.release_ship_test_again: the Ship gate's "Test again" choice
// - engine.release_not_in_version (plural): "{count} changes are not in this version." / "{count} change is not ..."
// - engine.release_pr_waiting: "Waiting for the team to approve the version" (+ the link)
// - engine.release_pr_closed_summary: the question when the release pull request was closed or refused
// - engine.release_pr_body_changes / engine.release_pr_body_issues / engine.release_pr_body_tests: the release pull
//   request's description sections
// - engine.release_issue_delivered_comment: the comment on an issue delivered into the work branch, with {branch} and {commit}
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', '..', 'shared', 'i18n');
const catalogs = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => [f, JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))]);
const en = catalogs.find(([f]) => f === 'en.json')[1];

const PLURAL = ['engine.release_remote_ahead_summary', 'engine.release_remote_moved_summary', 'engine.release_not_in_version'];
const PLAIN = ['engine.release_remote_ahead_bring', 'engine.release_ship_test_again', 'engine.release_pr_waiting', 'engine.release_pr_closed_summary',
  'engine.release_pr_body_changes', 'engine.release_pr_body_issues', 'engine.release_pr_body_tests', 'engine.release_issue_delivered_comment'];

test('#613 the new release texts are in every catalog, the plural ones with one and other', () => {
  const missing = [];
  for (const [file, cat] of catalogs) {
    for (const key of PLAIN) if (typeof cat[key] !== 'string' || !cat[key].trim()) missing.push(`${file} ${key}`);
    for (const key of PLURAL) if (!cat[key] || typeof cat[key].one !== 'string' || typeof cat[key].other !== 'string') missing.push(`${file} ${key} (one/other)`);
  }
  assert.deepEqual(missing, []);
  assert.match(en['engine.release_remote_ahead_summary'].other, /The team has \{count\} changes you do not have here/);
  assert.match(en['engine.release_not_in_version'].one, /\{count\} change is not in this version/);
  assert.match(en['engine.release_not_in_version'].other, /\{count\} changes are not in this version/);
  assert.match(en['engine.release_pr_waiting'], /waiting for the team to approve the version/i);
  assert.match(en['engine.release_issue_delivered_comment'], /\{branch\}/);
  assert.match(en['engine.release_issue_delivered_comment'], /\{commit\}/);
});
