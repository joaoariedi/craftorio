// #714: a gate brief from the persisted run, suite logs, issue body and local Git refs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { gateRun, APPROVAL_ID, ISSUES, OLD_FAILURE, HEADER_FAILURE, TIMEOUT_FAILURE, HEADER_DETAIL } = require('../fixtures/oracle-gate-714');

async function briefOf(runDir) {
  const { buildGateBrief } = require('../../domains/oracle/oracle-gate-brief');
  return await buildGateBrief({ runDir, approvalId: APPROVAL_ID, issues: ISSUES });
}

function contains(brief, phrases) {
  for (const phrase of phrases) assert.ok(brief.includes(phrase), `Missing from the gate brief: ${phrase}`);
}

test('#714 the brief includes the open gate, issue task evidence and earlier human answers', async (t) => {
  const { runDir } = gateRun(t);
  const brief = await briefOf(runDir);
  contains(brief, [
    'The router suite is still red', 'Repeat the verification', 'Stop the run',
    'The header result needs a second look', 'The suite runs again',
    'Preserve HTTP status', 'router.txt:1', 'Check downstream timeout', 'Needs a downstream fixture',
    'Confirm the scoped router changes', 'Keep the original HTTP status',
  ]);
  assert.match(brief, /(?:\[x\]|\b(?:done|complete|implemented)\b)[^\n]*Preserve HTTP status|Preserve HTTP status[^\n]*\b(?:done|complete|implemented)\b/i);
  assert.match(brief, /(?:\[ \]|\b(?:pending|open|missing|incomplete|not done|not implemented)\b)[^\n]*Check downstream timeout|Check downstream timeout[^\n]*\b(?:pending|open|missing|incomplete|not done|not implemented)\b/i);
  assert.match(brief, /approved|accepted|scope-1[^\n]*true/i);
});

test('#714 the brief names the triggering step and summarizes only the latest suite failures', async (t) => {
  const { runDir } = gateRun(t);
  const brief = await briefOf(runDir);
  contains(brief, ['suite', 'Latest verification stopped on headers', ...HEADER_FAILURE, ...TIMEOUT_FAILURE]);
  assert.ok(!brief.includes(OLD_FAILURE[0]), 'a failure from a superseded suite must not enter the brief');
  assert.ok(!brief.includes(HEADER_DETAIL), 'full failure output belongs in the drill-down');
});

test('#714 the brief reports the branch diff stat and whether the base moved', async (t) => {
  for (const moved of [true, false]) {
    const { runDir } = gateRun(t, { moved });
    const brief = await briefOf(runDir);
    contains(brief, ['router.txt', '1 insertion', '1 deletion']);
    assert.ok(!brief.includes('base-only.txt'), 'the diff stat should describe changes made by the run branch');
    assert.match(brief, moved
      ? /base[^\n]*(?:moved|advanced|changed|true)/i
      : /base[^\n]*(?:unchanged|did not move|has not moved|false)/i);
  }
});

test('#714 the brief stays under 8 KB with long multibyte step output and an older gate beyond 200 events', async (t) => {
  const { runDir, events, writeEvents } = gateRun(t);
  const background = Array.from({ length: 220 }, () => ({
    type: 'log', level: 'info', message: 'Unrelated background activity',
  }));
  const latestSuite = { ...events[5], output: { ...events[5].output, details: '検証'.repeat(10000) } };
  writeEvents([...events.slice(0, 5), ...background, latestSuite, events[6]]);

  const brief = await briefOf(runDir);
  assert.ok(Buffer.byteLength(brief, 'utf8') < 8192, 'the brief must fit the byte budget');
  contains(brief, ['The router suite is still red', 'Keep the original HTTP status', HEADER_FAILURE[0]]);
});

// #1103: the progress evidence pack (Git HEAD, commits since the previous review, SHA-tied results)
// enters the gate evidence and the brief, built from the saved run without a model.
const fs = require('node:fs');
const path = require('node:path');
const { git } = require('../fixtures/oracle-gate-714');

function commitIn(worktree, n) {
  fs.writeFileSync(path.join(worktree, `progress-${n}.txt`), `step ${n}\n`);
  git(worktree, 'add', `progress-${n}.txt`);
  git(worktree, 'commit', '-qm', `Progress commit ${n}`);
  return git(worktree, 'rev-parse', 'HEAD');
}

// the previous review recorded the branch's commit (its output's commit_sha)
const reviewAt = (sha) => ({ seq: 5.5, type: 'step.finished', ts: '2026-12-12T10:00:04Z', step_id: 'review', visit: 1, output: { status: 'pass', commit_sha: sha } });

async function evidenceOf(runDir) {
  const { gateEvidence } = require('../../domains/oracle/oracle-gate-brief');
  return await gateEvidence({ runDir, approvalId: APPROVAL_ID, issues: ISSUES });
}

test('#1103 actual progress with commit_returns=0: the brief says three commits since the previous review', async (t) => {
  const { runDir, worktree, events, writeEvents } = gateRun(t);
  const reviewed = git(worktree, 'rev-parse', 'HEAD');
  for (const n of [1, 2, 3]) commitIn(worktree, n);
  const head = git(worktree, 'rev-parse', 'HEAD');
  const reset = { seq: 5.7, type: 'step.transition', ts: '2026-12-12T10:00:04Z', step_id: 'commit_check', to: 'suite', set: { commit_returns: '0' } };
  writeEvents([...events.slice(0, 5), reviewAt(reviewed), reset, events[5], events[6]]);

  const out = await evidenceOf(runDir);
  const commits = out.evidence?.items?.find((i) => i.kind === 'commits');
  assert.equal(commits?.count, 3);
  assert.ok(out.brief.includes(head.slice(0, 7)), 'the brief names the HEAD SHA');
  assert.match(out.brief, /\b3 (?:new )?commits?\b/i);
  assert.doesNotMatch(out.brief, /\bno (?:new )?commits\b|\b0 (?:new )?commits\b/i);
  const brief = await briefOf(runDir);
  assert.match(brief, /\b3 (?:new )?commits?\b/i, 'buildGateBrief carries the same evidence');
});

test('#1103 a real loop with no new commits since the previous review says zero commits', async (t) => {
  const { runDir, worktree, events, writeEvents } = gateRun(t);
  const head = git(worktree, 'rev-parse', 'HEAD');
  writeEvents([...events.slice(0, 5), reviewAt(head), events[5], events[6]]);

  const out = await evidenceOf(runDir);
  const commits = out.evidence?.items?.find((i) => i.kind === 'commits');
  assert.equal(commits?.count, 0);
  assert.notEqual(commits?.state, 'missing');
});

test('#1103 missing git is shown as missing evidence, never as zero progress', async (t) => {
  const { runDir, worktree, events, writeEvents } = gateRun(t);
  const reviewed = git(worktree, 'rev-parse', 'HEAD');
  writeEvents([...events.slice(0, 5), reviewAt(reviewed), events[5], events[6]]);
  fs.rmSync(path.join(worktree, '.git'), { force: true, recursive: true });

  const out = await evidenceOf(runDir);
  assert.equal(out.evidence?.items?.find((i) => i.kind === 'commits')?.state, 'missing');
  assert.equal(out.evidence?.state, 'missing');
  assert.doesNotMatch(out.brief, /\bno (?:new )?commits\b|\b0 (?:new )?commits\b/i);
  assert.match(out.brief, /missing|unavailable|could not be read|not readable/i);
});

test('#1103 test results that predate the latest commit are shown as stale', async (t) => {
  const { runDir, worktree, events, writeEvents } = gateRun(t);
  const older = git(worktree, 'rev-parse', 'HEAD');
  commitIn(worktree, 1);
  const suite = { ...events[5], output: { ...events[5].output, commit_sha: older } };
  writeEvents([...events.slice(0, 5), reviewAt(older), suite, events[6]]);

  const out = await evidenceOf(runDir);
  assert.equal(out.evidence?.items?.find((i) => i.kind === 'tests')?.state, 'stale');
  assert.match(out.brief, /stale|older|outdated|before the latest commit/i);
});
