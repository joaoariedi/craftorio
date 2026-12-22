// Claims on a shared issues pool (packages/engine/domains/backlog/claims.js): several tools pick from one repository's
// issues and each marks the ones it works with `claimed:<who>` and an assignee. The settings, the live roadmap's
// picker (packages/engine/domains/roadmap/live-roadmap.js candidates) and the claim made before a roadmap start
// (packages/engine/service/areas/roadmap.js), against a fake exec: no CLI runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const claims = require('../../domains/backlog/claims');
const live = require('../../domains/roadmap/live-roadmap');

const label = (name) => ({ name });
const issue = (number, labels = [], over = {}) => ({
  number, state: 'open', isEpic: false, labels: labels.map(label), pullRequests: [], runs: [], ...over,
});

// ---- settings ----------------------------------------------------------------------------------

test('claimSettings: off by default, with the default label', () => {
  assert.deepEqual(claims.claimSettings({}), { enabled: false, label: 'claimed:craftorio' });
  assert.deepEqual(claims.claimSettings(undefined), { enabled: false, label: 'claimed:craftorio' });
});

test('claimSettings: on only for enabled === true; a label must be claimed:<who>', () => {
  assert.equal(claims.claimSettings({ backlogClaims: { enabled: 'yes' } }).enabled, false);
  assert.deepEqual(claims.claimSettings({ backlogClaims: { enabled: true, label: 'claimed:bot' } }),
    { enabled: true, label: 'claimed:bot' });
  assert.equal(claims.claimSettings({ backlogClaims: { enabled: true, label: 'mine' } }).label, 'claimed:craftorio');
  assert.equal(claims.claimSettings({ backlogClaims: { enabled: true, label: 'claimed:' } }).label, 'claimed:craftorio');
});

// ---- claimedElsewhere ----------------------------------------------------------------------------

test('claimedElsewhere: another claimed:* label holds it; ours, none or an unrelated label do not', () => {
  assert.equal(claims.claimedElsewhere(issue(1, ['claimed:hefesto'])), true);
  assert.equal(claims.claimedElsewhere(issue(2, ['Claimed:Hefesto'])), true, 'case-insensitive');
  assert.equal(claims.claimedElsewhere(issue(3, ['claimed:craftorio'])), false);
  assert.equal(claims.claimedElsewhere(issue(4, ['complexity:2', 'bug'])), false);
  assert.equal(claims.claimedElsewhere(issue(5)), false);
  assert.equal(claims.claimedElsewhere(issue(6, ['claimed:craftorio']), 'claimed:bot'), true, 'ours is the setting');
  assert.equal(claims.claimedElsewhere({ number: 7, labels: ['claimed:hefesto'] }), true, 'plain string labels');
});

// ---- the live roadmap's picker --------------------------------------------------------------------

test('candidates: with claims on, an issue another tool claimed is never picked; ours and unclaimed ones are', () => {
  const data = { issues: [
    issue(1, ['complexity:1', 'claimed:hefesto']),
    issue(2, ['complexity:1', 'claimed:craftorio']),
    issue(3, ['complexity:2']),
  ] };
  const opts = { ...live.liveSettings({}), claims: claims.claimSettings({ backlogClaims: { enabled: true } }) };
  assert.deepEqual(live.candidates(data, opts).map((i) => i.number), [2, 3]);
});

test('candidates: with claims off (the default), claim labels change nothing', () => {
  const data = { issues: [issue(1, ['complexity:1', 'claimed:hefesto']), issue(2, ['complexity:1'])] };
  assert.deepEqual(live.candidates(data, live.liveSettings({})).map((i) => i.number), [1, 2]);
  assert.deepEqual(live.candidates(data, { ...live.liveSettings({}), claims: claims.claimSettings({}) }).map((i) => i.number), [1, 2]);
});

// ---- the split before a start --------------------------------------------------------------------

test('claimableIssues: keeps unclaimed and ours, leaves out another claim with a warning naming it', () => {
  const on = { enabled: true, label: 'claimed:craftorio' };
  const { keep, taken, warnings } = claims.claimableIssues(
    [issue(1), issue(2, ['claimed:hefesto']), issue(3, ['claimed:craftorio'])], on);
  assert.deepEqual(keep.map((i) => i.number), [1, 3]);
  assert.deepEqual(taken.map((i) => i.number), [2]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /#2 left out: another claim holds it \(claimed:hefesto\)/);
});

test('claimableIssues: with claims off, every issue is kept and nothing is warned', () => {
  const r = claims.claimableIssues([issue(1, ['claimed:hefesto'])], { enabled: false });
  assert.deepEqual(r.keep.map((i) => i.number), [1]);
  assert.deepEqual(r.warnings, []);
});

// ---- the claim itself -----------------------------------------------------------------------------

function fakeExec(answers = {}) {
  const calls = [];
  const exec = async (cli, args) => {
    calls.push([cli, ...args]);
    const key = args.join(' ');
    for (const [match, answer] of Object.entries(answers)) {
      if (key.includes(match)) {
        if (answer instanceof Error) throw answer;
        return answer;
      }
    }
    return '';
  };
  return { exec, calls };
}

test('claimIssues on GitHub: reads the login once, then per issue the label and the assignee, in order', async () => {
  const { exec, calls } = fakeExec({ 'api user': '{"login":"trial-bot"}\n' });
  const r = await claims.claimIssues({
    issues: [issue(12), issue(15)], platform: 'github', repo: 'https://github.com/acme/app', exec,
  });
  assert.deepEqual(r, { login: 'trial-bot', claimed: [12, 15] });
  assert.deepEqual(calls[0], ['gh', 'api', 'user']);
  const rest = calls.slice(1).map((c) => c.join(' '));
  assert.equal(rest.length, 4);
  assert.match(rest[0], /--method POST .*repos\/acme\/app\/issues\/12\/labels -f labels\[\]=claimed:craftorio$/);
  assert.match(rest[1], /--method POST .*repos\/acme\/app\/issues\/12\/assignees -f assignees\[\]=trial-bot$/);
  assert.match(rest[2], /issues\/15\/labels/);
  assert.match(rest[3], /issues\/15\/assignees/);
});

test('claimIssues: a failed label or assignee call stops the start, naming the issue', async () => {
  const { exec } = fakeExec({ 'api user': '{"login":"trial-bot"}', 'issues/15/assignees': new Error('gh api failed: HTTP 403') });
  await assert.rejects(
    claims.claimIssues({ issues: [issue(12), issue(15)], platform: 'github', repo: 'https://github.com/acme/app', exec }),
    /Claim of issue #15 failed, the run was not started: gh api failed: HTTP 403/);
});

test('claimIssues: an unreadable GitHub login refuses before any issue is touched', async () => {
  const { exec, calls } = fakeExec({ 'api user': 'not a login\n' });
  await assert.rejects(
    claims.claimIssues({ issues: [issue(1)], platform: 'github', repo: 'https://github.com/acme/app', exec }),
    /signed-in GitHub account could not be read/);
  assert.equal(calls.length, 1);
});

test('claimIssues on GitLab: the label only, no assignee', async () => {
  const { exec, calls } = fakeExec();
  const r = await claims.claimIssues({ issues: [issue(4)], platform: 'gitlab', repo: 'https://gitlab.com/acme/app', exec });
  assert.equal(r.login, null);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 4), ['glab', 'issue', 'update', '4']);
  assert.ok(calls[0].includes('--label') && calls[0].includes('claimed:craftorio'));
});

// ---- the claim a roadmap start makes -----------------------------------------------------------

test('claimForStart: nothing with claims off, for a simulated run, off-platform or without a repository', async () => {
  const on = { enabled: true, label: 'claimed:craftorio' };
  const base = { issues: [issue(1)], platform: 'github', repo: 'https://github.com/acme/app' };
  for (const over of [{ claims: { enabled: false } }, { claims: on, mock: true }, { claims: on, fromPlatform: false },
    { claims: on, repo: null }]) {
    const { exec, calls } = fakeExec({ 'api user': '{"login":"trial-bot"}' });
    assert.equal(await claims.claimForStart({ fromPlatform: true, mock: false, ...base, ...over, exec }), null);
    assert.equal(calls.length, 0, JSON.stringify(over));
  }
});

test('claimForStart: claims the platform issues only, never a local one', async () => {
  const { exec, calls } = fakeExec({ 'api user': '{"login":"trial-bot"}' });
  const r = await claims.claimForStart({
    issues: [issue(7), issue(3, [], { local: true })], claims: { enabled: true, label: 'claimed:craftorio' },
    mock: false, fromPlatform: true, platform: 'github', repo: 'https://github.com/acme/app', exec,
  });
  assert.deepEqual(r.claimed, [7]);
  assert.ok(calls.every((c) => !c.join(' ').includes('issues/3/')));
});

test('claimForStart: a start whose issues are all local claims nothing', async () => {
  const { exec, calls } = fakeExec();
  const r = await claims.claimForStart({
    issues: [issue(3, [], { local: true })], claims: { enabled: true, label: 'claimed:craftorio' },
    mock: false, fromPlatform: true, platform: 'github', repo: 'https://github.com/acme/app', exec,
  });
  assert.equal(r, null);
  assert.equal(calls.length, 0);
});

test('claimIssues: an unknown platform refuses before any call', async () => {
  const { exec, calls } = fakeExec();
  await assert.rejects(claims.claimIssues({ issues: [issue(1)], platform: 'nowhere', repo: 'x', exec }), /no issue platform "nowhere"/);
  assert.equal(calls.length, 0);
});

// ---- startIssues: the roadmap start's split and claim (service/areas/roadmap.js) ----------------

const startArgs = { mock: false, fromPlatform: true, platform: 'github', repo: 'https://github.com/acme/app' };

test('startIssues: closed and claimed-elsewhere issues are left out (a warning each), the rest claimed', async () => {
  const { exec, calls } = fakeExec({ 'api user': '{"login":"trial-bot"}' });
  const warnings = [];
  const read = [issue(1), issue(2, [], { state: 'closed' }), issue(3, ['claimed:hefesto']), issue(4, ['claimed:craftorio'])];
  const open = await claims.startIssues({ read, settings: { backlogClaims: { enabled: true } }, warnings, ...startArgs, exec });
  assert.deepEqual(open.map((i) => i.number), [1, 4]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Issue #3 left out: another claim holds it \(claimed:hefesto\)/);
  const touched = calls.map((c) => c.join(' ')).filter((c) => /issues\/\d+\//.test(c));
  assert.ok(touched.some((c) => c.includes('issues/1/labels')) && touched.some((c) => c.includes('issues/4/labels')));
  assert.ok(touched.every((c) => !/issues\/[23]\//.test(c)));
});

test('startIssues: claims off keeps every open issue and runs no command', async () => {
  const { exec, calls } = fakeExec();
  const warnings = [];
  const open = await claims.startIssues({ read: [issue(1, ['claimed:hefesto']), issue(2, [], { state: 'closed' })], settings: {}, warnings, ...startArgs, exec });
  assert.deepEqual(open.map((i) => i.number), [1]);
  assert.deepEqual(warnings, []);
  assert.equal(calls.length, 0);
});

test('startIssues: every open issue claimed elsewhere returns none and claims nothing', async () => {
  const { exec, calls } = fakeExec();
  const open = await claims.startIssues({ read: [issue(5, ['claimed:hefesto'])], settings: { backlogClaims: { enabled: true } }, warnings: [], ...startArgs, exec });
  assert.deepEqual(open, []);
  assert.equal(calls.length, 0);
});

// ---- skipEmptyStart: why an item with nothing to start is skipped ---------------------------------

test('skipEmptyStart: all closed reads as closed; an open one claimed elsewhere reads as claimed', (t) => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const roadmaps = require('../../domains/roadmap/roadmap');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claims-skip-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const item = (id, number) => ({ id, workflow: 'w.yaml', inputs: {}, mock: false, number, status: 'planned', runId: null, runs: [], error: null });
  roadmaps.writeRoadmap(dir, 'proj', { state: 'running', simulated: false, error: null, stages: [{ id: 's1', items: [item('i1', 1), item('i2', 2)] }] });
  claims.skipEmptyStart(dir, 'proj', { id: 'i1' }, [issue(1, [], { state: 'closed' })]);
  claims.skipEmptyStart(dir, 'proj', { id: 'i2' }, [issue(2, ['claimed:hefesto'])]);
  const [i1, i2] = roadmaps.readRoadmap(dir, 'proj').stages[0].items;
  assert.equal(i1.status, 'skipped');
  assert.equal(i1.error, 'Every issue is closed.');
  assert.equal(i2.status, 'skipped');
  assert.equal(i2.error, 'Every issue is claimed by another tool.');
});
