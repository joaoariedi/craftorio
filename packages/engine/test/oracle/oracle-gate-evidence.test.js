// #1103: the gate's progress evidence pack, collected without a model and classified
// fresh / stale / missing / contradictory, so advice never reads unreadable evidence as "nothing happened".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { gateRun, git, APPROVAL_ID } = require('../fixtures/oracle-gate-714');

// the module this issue creates: loaded inside each test so the file runs before it exists
const load = () => require('../../domains/oracle/oracle-gate-evidence');

function commit(worktree, n, subject = `Progress commit ${n}`) {
  fs.writeFileSync(path.join(worktree, `progress-${n}.txt`), `step ${n}\n`);
  git(worktree, 'add', `progress-${n}.txt`);
  git(worktree, 'commit', '-qm', subject);
  return git(worktree, 'rev-parse', 'HEAD');
}

const item = (pack, kind) => pack.items.find((i) => i.kind === kind);

test('#1103 classifies evidence against the HEAD SHA: fresh, stale or missing', () => {
  const { classifyEvidence } = load();
  const head = 'a'.repeat(40);
  const older = 'b'.repeat(40);
  assert.equal(classifyEvidence({ sha: head, headSha: head, readable: true }), 'fresh');
  assert.equal(classifyEvidence({ sha: older, headSha: head, readable: true }), 'stale');
  assert.equal(classifyEvidence({ sha: head, headSha: head, readable: false }), 'missing');
  assert.equal(classifyEvidence({ sha: null, headSha: head, readable: true }), 'missing', 'a result tied to no SHA cannot be fresh');
  assert.equal(classifyEvidence({ sha: head, headSha: null, readable: true }), 'missing', 'no HEAD to compare with');
});

test('#1103 the pack counts the commits since the previous review and names HEAD', async (t) => {
  const { collectGateEvidence } = load();
  const { runDir, worktree } = gateRun(t);
  const since = git(worktree, 'rev-parse', 'HEAD');
  commit(worktree, 1, 'Add the router cache');
  commit(worktree, 2, 'Keep the HTTP status');
  const head = commit(worktree, 3, 'Bound the downstream timeout');

  const pack = await collectGateEvidence({ runDir, approvalId: APPROVAL_ID, sinceSha: since, ci: [] });
  assert.equal(item(pack, 'head')?.sha, head);
  assert.equal(item(pack, 'head')?.state, 'fresh');
  const commits = item(pack, 'commits');
  assert.equal(commits?.count, 3);
  assert.equal(commits?.state, 'fresh');
  for (const subject of ['Add the router cache', 'Keep the HTTP status', 'Bound the downstream timeout']) {
    assert.ok(pack.text.includes(subject), `the pack lists the subject: ${subject}`);
  }
  assert.ok(pack.text.includes(head.slice(0, 7)), 'the pack names the HEAD SHA');
  for (const i of pack.items) assert.equal(typeof i.id, 'string', 'each evidence item has an id the advice can cite');
  assert.equal(new Set(pack.items.map((i) => i.id)).size, pack.items.length, 'evidence ids are unique');
});

test('#1103 a real loop with no new commits is reported as zero commits, present and fresh', async (t) => {
  const { collectGateEvidence } = load();
  const { runDir, worktree } = gateRun(t);
  const head = git(worktree, 'rev-parse', 'HEAD');

  const pack = await collectGateEvidence({ runDir, approvalId: APPROVAL_ID, sinceSha: head, ci: [] });
  const commits = item(pack, 'commits');
  assert.equal(commits?.count, 0);
  assert.notEqual(commits?.state, 'missing', 'a readable repository with no new commits is evidence, not missing');
});

test('#1103 without a readable git repository the commits are missing, never zero progress', async (t) => {
  const { collectGateEvidence } = load();
  const { runDir, worktree } = gateRun(t);
  const since = git(worktree, 'rev-parse', 'HEAD');
  fs.rmSync(path.join(worktree, '.git'), { force: true, recursive: true });

  const pack = await collectGateEvidence({ runDir, approvalId: APPROVAL_ID, sinceSha: since, ci: [] });
  assert.equal(item(pack, 'head')?.state, 'missing');
  assert.equal(item(pack, 'commits')?.state, 'missing');
  assert.notEqual(item(pack, 'commits')?.count, 0, 'an unreadable repository must not count as zero commits');
  assert.doesNotMatch(pack.text, /\bno (?:new )?commits\b|\b0 (?:new )?commits\b/i);
  assert.match(pack.text, /missing|unavailable|could not be read|not readable/i);
  assert.equal(pack.state, 'missing');
});

test('#1103 test results from an older SHA are stale, results at HEAD are fresh', async (t) => {
  const { collectGateEvidence } = load();
  const { runDir, worktree, events, writeEvents } = gateRun(t);
  const older = git(worktree, 'rev-parse', 'HEAD');
  const head = commit(worktree, 1);

  const suiteAt = (sha) => ({ ...events[5], output: { ...events[5].output, commit_sha: sha } });
  writeEvents([...events.slice(0, 5), suiteAt(older), events[6]]);
  let pack = await collectGateEvidence({ runDir, approvalId: APPROVAL_ID, sinceSha: older, ci: [] });
  assert.equal(item(pack, 'tests')?.state, 'stale');
  assert.equal(item(pack, 'tests')?.sha, older);
  assert.match(pack.text, /stale|older|outdated|before the latest commit/i);

  writeEvents([...events.slice(0, 5), suiteAt(head), events[6]]);
  pack = await collectGateEvidence({ runDir, approvalId: APPROVAL_ID, sinceSha: older, ci: [] });
  assert.equal(item(pack, 'tests')?.state, 'fresh');
});

test('#1103 unreadable CI is missing; CI at HEAD is fresh and tied to its SHA', async (t) => {
  const { collectGateEvidence } = load();
  const { runDir, worktree } = gateRun(t);
  const head = git(worktree, 'rev-parse', 'HEAD');

  let pack = await collectGateEvidence({ runDir, approvalId: APPROVAL_ID, sinceSha: head, ci: null });
  assert.equal(item(pack, 'ci')?.state, 'missing');

  pack = await collectGateEvidence({ runDir, approvalId: APPROVAL_ID, sinceSha: head,
    ci: [{ sha: head, status: 'completed', conclusion: 'failure', at: '2026-12-12T10:00:05Z' }] });
  assert.equal(item(pack, 'ci')?.state, 'fresh');
  assert.equal(item(pack, 'ci')?.sha, head);
});

test('#1103 fresh test results and fresh CI that disagree make the pack contradictory', async (t) => {
  const { collectGateEvidence } = load();
  const { runDir, worktree, events, writeEvents } = gateRun(t);
  const head = git(worktree, 'rev-parse', 'HEAD');
  const passing = { ...events[5], output: { status: 'passed', log: 'logs/suite-2.log', commit_sha: head } };
  writeEvents([...events.slice(0, 5), passing, events[6]]);

  const pack = await collectGateEvidence({ runDir, approvalId: APPROVAL_ID, sinceSha: head,
    ci: [{ sha: head, status: 'completed', conclusion: 'failure', at: '2026-12-12T10:00:05Z' }] });
  assert.equal(pack.state, 'contradictory');
});

test('#1103 a retry counter keeps its meaning: commit_returns=0 with three commits says three commits', async (t) => {
  const { collectGateEvidence } = load();
  const { runDir, worktree, events, writeEvents } = gateRun(t);
  const since = git(worktree, 'rev-parse', 'HEAD');
  for (const n of [1, 2, 3]) commit(worktree, n);
  const reset = { seq: 6.5, type: 'step.transition', ts: '2026-12-12T10:00:05Z', step_id: 'commit_check', to: 'review', set: { commit_returns: '0' } };
  writeEvents([...events.slice(0, 6), reset, events[6]]);

  const pack = await collectGateEvidence({ runDir, approvalId: APPROVAL_ID, sinceSha: since, ci: [] });
  assert.equal(item(pack, 'commits')?.count, 3);
  assert.match(pack.text, /\b3 (?:new )?commits?\b/i);
  assert.doesNotMatch(pack.text, /\bno (?:new )?commits\b|\b0 (?:new )?commits\b/i);
  if (pack.text.includes('commit_returns')) {
    assert.match(pack.text, /commit_returns[^\n]*\breset/i, 'a counter shown in the pack says when it resets');
  }
});

test('#1103 the pack stays within 4 KB with many long commit subjects', async (t) => {
  const { collectGateEvidence } = load();
  const { runDir, worktree } = gateRun(t);
  const since = git(worktree, 'rev-parse', 'HEAD');
  for (let n = 1; n <= 60; n++) commit(worktree, n, `Rework ${'検証'.repeat(60)} ${n}`);

  const pack = await collectGateEvidence({ runDir, approvalId: APPROVAL_ID, sinceSha: since, ci: [] });
  assert.equal(item(pack, 'commits')?.count, 60, 'the count stays exact when the subjects are clipped');
  assert.ok(Buffer.byteLength(pack.text, 'utf8') <= 4096, 'the evidence pack fits its byte budget');
});
