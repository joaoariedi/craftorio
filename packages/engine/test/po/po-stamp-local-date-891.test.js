// #891: the date of "Refined against the code on <date> (<base> <sha>)" is the owner's local date, UTC when no time
// zone is configured. Acceptance tests, written before the code.
// Contract: refreshIssue takes `timeZone` (an IANA zone) with its other options; ask() already takes it and gives it
// to the draft's stamp; a refresh started by the service (createRefresh) uses the workspace's zone.
// Seams: those three, with the clock mocked and the model stubbed at providers.runTurn (calls no model).
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const productOwner = require('../../domains/po/product-owner');
const { refreshIssue, STAMP } = require('../../domains/po/issue-refresh');
const local = require('../../domains/backlog/local-backlog');
const maps = require('../../domains/roadmap/roadmap');
const { layout, writeSettings } = require('../../domains/workspace/workspace');
const providers = require('../../engine/providers');
const { createRefresh } = require('../../service/issue-refresh');

const SKILLS = path.join(__dirname, '..', '..', '..', '..', 'skills');
const SAO_PAULO = 'America/Sao_Paulo';
const LATE_EVENING = Date.parse('2026-12-15T02:00:00Z'); // 23:00 on 2026-12-14 in Sao Paulo
const SHA = '0123456789abcdef0123456789abcdef01234567';
const TECHNICAL = '## Technical part\n\nUse the new view.\n\n## Expected files\n\n- `src/view.js` (new)\n\n## Tasks\n\n- [ ] Show the week.';
const STALE = { title: 'Show the weekly summary', labels: ['refine-on-pull'], body: '## Product\n\nA weekly summary.\n\n## Technical part\n\nUse the old view.' };

const stampDate = (body) => STAMP.exec(body || '')?.[1];

// 23:00 in Sao Paulo, on a computer in that zone: a missing zone must give UTC, not the computer's
function lateEvening(t) {
  const before = process.env.TZ;
  process.env.TZ = SAO_PAULO;
  t.after(() => { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; });
  t.mock.timers.enable({ apis: ['Date'], now: LATE_EVENING });
}
function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'po-stamp-891-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}
function repository(t) {
  const folder = tmp(t);
  const git = (...args) => execFileSync('git', args, { cwd: folder, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'Start');
  return { folder, sha: git('rev-parse', 'HEAD') };
}

// the body of the issue the Product Owner drafts in a real turn (the model stubbed)
async function draftBody(t, timeZone) {
  const { folder, sha } = repository(t);
  const original = providers.runTurn;
  t.after(() => { providers.runTurn = original; });
  const answer = { reply: 'Drafted.', questions: [], draft: { title: 'Show the week', body: 'A weekly summary.', labels: [], related: [] }, duplicates: [], existing_issue: 0, addition: '', assumptions: [] };
  providers.runTurn = async () => ({ text: `\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``, costUsd: 0, usage: {} });
  const { message } = await productOwner.ask({
    backlogDir: tmp(t), runsDir: tmp(t), folder, projectId: 'demo', question: 'Show a weekly summary', mode: 'issue',
    data: { projectId: 'demo', issues: [] }, activeRuns: [], runs: [], workflows: [], timeZone,
    skillsDirs: [SKILLS], resolveCommand: () => 'claude', agent: { model: 'claude-opus-5-5', effort: 'high' }, mock: false,
  });
  assert.ok(message.issue?.draft, `the draft was written: ${message.text}`);
  return { body: message.issue.draft.body, sha };
}
const refreshed = async (timeZone) => {
  const result = await refreshIssue({ issue: { number: 91, ...STALE }, tree: new Set(), base: 'main', sha: SHA, timeZone, ask: async () => ({ technical: TECHNICAL }) });
  assert.equal(result.state, 'updated', result.error);
  return result.issue.body;
};

test('#891 a draft written at 23:00 in Sao Paulo is stamped with the local date, the format unchanged', async (t) => {
  lateEvening(t);
  const { body, sha } = await draftBody(t, SAO_PAULO);
  assert.equal(body.split('\n').at(-1), `Refined against the code on 2026-12-14 (main ${sha})`);
});

test('#891 a draft written with no time zone configured is stamped with the UTC date', async (t) => {
  lateEvening(t);
  assert.equal(stampDate((await draftBody(t, null)).body), '2026-12-15');
});

test('#891 the issues proposed from a spec are stamped with the local date', async (t) => {
  lateEvening(t);
  const { folder, sha } = repository(t);
  const item = path.join(folder, 'docs', 'work', '2026-12-14-weekly-summary');
  fs.mkdirSync(item, { recursive: true });
  fs.writeFileSync(path.join(item, 'spec.md'), '# Spec: Weekly summary\n\n## Phases\n\n### Phase 1: Show it\n\nShow the week.\n');
  const original = providers.runTurn;
  t.after(() => { providers.runTurn = original; });
  const answer = { summary: 'ok', groups: [], conflicts: [], enrich: [], spec: { issues: [{ title: 'Show the week', body: 'A weekly summary.' }, { title: 'Send the week', body: 'By mail.' }] } };
  providers.runTurn = async () => ({ text: `\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``, costUsd: 0, usage: {} });
  const { message } = await productOwner.ask({
    backlogDir: tmp(t), runsDir: tmp(t), folder, projectId: 'demo', question: 'Issues of docs/work/2026-12-14-weekly-summary/spec.md', mode: 'plan',
    data: { projectId: 'demo', issues: [] }, activeRuns: [], runs: [], workflows: [], timeZone: SAO_PAULO,
    skillsDirs: [SKILLS], resolveCommand: () => 'claude', agent: { model: 'claude-opus-5-5', effort: 'high' }, mock: false,
  });
  const stamp = `Refined against the code on 2026-12-14 (main ${sha})`;
  assert.deepEqual((message.answer?.spec?.issues || []).map((i) => i.body.split('\n').at(-1)), [stamp, stamp], message.text);
});

test('#891 an issue refreshed at 23:00 in Sao Paulo is stamped with the local date, the format unchanged', async (t) => {
  lateEvening(t);
  assert.equal((await refreshed(SAO_PAULO)).split('\n').at(-1), `Refined against the code on 2026-12-14 (main ${SHA})`);
});

test('#891 an issue refreshed with no time zone configured is stamped with the UTC date', async (t) => {
  lateEvening(t);
  assert.equal(stampDate(await refreshed(null)), '2026-12-15');
});

test('#891 a refresh the service starts before a run uses the workspace\'s time zone', async (t) => {
  lateEvening(t);
  const { folder, sha } = repository(t);
  const ws = layout(tmp(t));
  writeSettings(ws, { timeZone: SAO_PAULO });
  const issue = local.createLocalIssue(ws.backlog, 'demo', STALE);
  const item = { id: 'pending', workflow: 'feature.yaml', status: 'planned', issues: [issue] };
  const roadmap = { state: 'running', stages: [{ id: 'one', items: [item] }] };
  maps.writeRoadmap(ws.backlog, 'demo', roadmap);
  const events = new EventEmitter();
  const hold = createRefresh({ ws, productOwnerAgentOptions: () => ({ backlogDir: ws.backlog, projectId: 'demo', folder }) }, {
    baseCommit: async () => sha, runOf: () => null, redispatch: () => events.emit('done'), simulateLocal: async () => ({ technical: TECHNICAL }),
  });
  const done = once(events, 'done', { signal: AbortSignal.timeout(30000) });
  assert.equal(await hold({ project: { folder, runDefaults: { base_branch: 'main' } }, projectId: 'demo', item, open: [issue], roadmap, mock: true }), true);
  await done;
  const state = maps.findItem(maps.readRoadmap(ws.backlog, 'demo'), 'pending').issueRefresh;
  const saved = local.readLocalIssues(ws.backlog, 'demo').find((i) => i.number === issue.number);
  assert.equal(stampDate(saved.body), '2026-12-14', `refresh: ${state?.error}`);
});
