// #307: the Product Owner's backlog report lists every open issue; only bodies are ever left out, and the
// Product Owner can open those on demand. Acceptance tests, written before the code.
// Contract:
// - backlogReport: an issue whose body is left out still has one line with its number, title, labels, epic and
//   roadmap stage, inside an untrusted-data block (#90);
// - the bodies that fit go to the issues in the roadmap first, then high impact, then the most recently updated;
// - the whole report stays within 60000 characters (the attached issues' text is outside the cap, #169): the head
//   sections are trimmed before an issue disappears;
// - a real plan turn can read a left-out body: a tool rule for it (gh/glab issue view, a backlog-get style tool),
//   or a file it has read access to; its prompt names that way.
// Seams: backlogReport, and ask() with the model stubbed at providers.runTurn (calls no model).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const productOwner = require('../../domains/po/product-owner');
const providers = require('../../engine/providers');

const CAP = 60000;
const SKILLS = path.join(__dirname, '..', '..', '..', '..', 'skills');
const WORKFLOWS = [{ file: 'feature.yaml', name: 'feature', inputs: { task: {} } }];
const DAY = 864e5;

const bodyMark = (n) => `body-of-issue-${n}-starts`;
const endMark = (n) => `body-of-issue-${n}-ends`;
const longBody = (n, length = 3000) => `${bodyMark(n)}\n${'Some detail of the work. '.repeat(length / 25)}\n${endMark(n)}`;
// issue n, the higher the number the older
const issue = (n, extra = {}) => ({
  number: n, state: 'open', title: `Title of issue ${n}.`, body: longBody(n), tasks: { done: 0, total: 0 },
  labels: ['type:feat', 'complexity:2', 'impact:2', 'area:backlog'].map((name) => ({ name })),
  updatedAt: new Date(Date.UTC(2026, 10, 30) - n * DAY).toISOString(), ...extra,
});
const backlogOf = (count, change = {}) => Array.from({ length: count }, (_, k) => issue(k + 1, change[k + 1]));
const reportOf = (issues, more = {}) => {
  const { data, ...args } = more;
  return productOwner.backlogReport({ data: { projectId: 'demo', issues, ...data }, workflows: WORKFLOWS, ...args });
};
const unlisted = (report, issues) => issues.filter((i) => !report.includes(i.title)).map((i) => i.number);
const withBody = (report, issues) => issues.filter((i) => report.includes(bodyMark(i.number))).map((i) => i.number);

test('#307 all 92 open issues with long bodies are listed, within the cap', () => {
  const issues = backlogOf(92);
  const report = reportOf(issues);
  assert.deepEqual(unlisted(report, issues), []);
  assert.ok(report.length <= CAP, `the report has ${report.length} characters`);
});

test('#307 300 open issues are all listed, within the cap', () => {
  const issues = backlogOf(300);
  const report = reportOf(issues);
  assert.deepEqual(unlisted(report, issues), []);
  assert.ok(report.length <= CAP, `the report has ${report.length} characters`);
});

test('#307 an issue whose body is left out keeps its number, title, labels, epic and roadmap stage on one line', () => {
  const labels = ['type:fix', 'complexity:4', 'impact:1', 'area:engine'].map((name) => ({ name }));
  // in the roadmap like all the others, and the oldest: the last one to get a body
  const change = Object.fromEntries(Array.from({ length: 92 }, (_, k) => [k + 1, { roadmap: { stage: 3, status: 'planned' } }]));
  change[92] = { ...change[92], labels, epic: 'reports-epic' };
  const report = reportOf(backlogOf(92, change));
  assert.equal(report.includes(bodyMark(92)), false, 'its body is left out');
  const line = report.split('\n').find((l) => l.includes('Title of issue 92.')) || '';
  const missing = ['#92', 'type:fix', 'complexity:4', 'impact:1', 'area:engine', 'reports-epic'].filter((x) => !line.includes(x));
  assert.deepEqual(missing, [], `the line: ${line}`);
  assert.match(line, /stage 3\b/);
});

test('#307 the title of an issue whose body is left out sits inside an untrusted-data block', () => {
  const report = reportOf(backlogOf(92, { 92: { outside: true, author: 'eve', authorAssociation: 'NONE' } }));
  assert.equal(report.includes(bodyMark(92)), false, 'its body is left out');
  const at = report.indexOf('Title of issue 92.');
  assert.ok(at >= 0, 'the issue is listed');
  const before = report.slice(0, at);
  assert.ok(before.lastIndexOf('<untrusted-issue') > before.lastIndexOf('</untrusted-issue'), 'a block is open at the title');
});

test('#307 bodies go to the roadmap first, then high impact, then the most recently updated', () => {
  const issues = backlogOf(92, {
    90: { roadmap: { stage: 1, status: 'planned' } },
    91: { labels: [{ name: 'impact:5' }] },
    92: { updatedAt: '2026-12-10T00:00:00Z' },
  });
  const report = reportOf(issues);
  const shown = withBody(report, issues).sort((a, b) => report.indexOf(bodyMark(a)) - report.indexOf(bodyMark(b)));
  assert.ok(shown.length > 3 && shown.length < 92, `${shown.length} bodies fit`);
  // the rest by date: issue 1 is the newest of them
  assert.deepEqual(shown, [90, 91, 92, ...Array.from({ length: shown.length - 3 }, (_, k) => k + 1)]);
});

test('#307 the attached issues come in full and every other issue is still listed', () => {
  const issues = backlogOf(92, { 80: { body: longBody(80, 10000) }, 81: { body: longBody(81, 10000) } });
  const report = reportOf(issues, { selection: [80, 81] });
  assert.deepEqual([80, 81].filter((n) => !report.includes(endMark(n))), []);
  assert.deepEqual(unlisted(report, issues), []);
});

test('#307 long head sections are trimmed before an issue disappears', () => {
  const issues = backlogOf(92);
  const history = Array.from({ length: 700 }, (_, k) => ({
    runId: `20261101-${String(k).padStart(6, '0')}-abcdef12`, workflow: 'software-development', status: 'success', issues: [1000 + k],
    complexity: 3, agentMinutes: 42, costUsd: 3.5, tokens: 900000, conflicts: { count: 0, files: [] },
  }));
  const epics = Array.from({ length: 100 }, (_, k) => ({ id: `epic-${k}`, title: `Epic ${k} ${'about the product '.repeat(6)}`, state: 'open', members: [k + 1], progress: { open: 1, closed: 0 } }));
  const stages = Array.from({ length: 200 }, (_, k) => ({ id: `s${k}`, name: `Stage ${k} ${'of the plan '.repeat(8)}`, items: [{ id: `i${k}`, issues: [{ number: 2000 + k }], status: 'done' }] }));
  const report = reportOf(issues, { history, data: { epics, roadmap: { stages } } });
  assert.deepEqual(unlisted(report, issues), []);
  assert.ok(report.length <= CAP, `the report has ${report.length} characters`);
});

// ---- on demand --------------------------------------------------------------------------------------

const READ_TOOL = /issue[ _-]?(view|get|read)|backlog[ _-]?get/i;

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'po-every-issue-307-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}
const filesIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }) : [])
  .filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));

test('#307 a plan turn can open the body of an issue its report left out, and its prompt says how', async (t) => {
  const folder = tmp(t);
  const original = providers.runTurn;
  t.after(() => { providers.runTurn = original; });
  let turn = null;
  providers.runTurn = async ({ prompt, extraArgs }) => {
    // the folders the turn may read, looked at while it runs
    const readable = [folder, ...extraArgs.filter((a, k) => extraArgs[k - 1] === '--add-dir')];
    const holding = readable.filter((dir) => filesIn(dir).some((f) => fs.readFileSync(f, 'utf8').includes(endMark(92))));
    turn = { prompt, args: extraArgs.join(' '), holding };
    return { text: `\`\`\`json\n${JSON.stringify({ summary: 'ok', groups: [], conflicts: [], enrich: [] })}\n\`\`\``, costUsd: 0, usage: {} };
  };
  const { message } = await productOwner.ask({
    backlogDir: tmp(t), runsDir: tmp(t), folder, projectId: 'demo', question: 'Which issues come first?', mode: 'plan',
    data: { projectId: 'demo', platform: 'github', repo: 'https://github.com/o/r', issues: backlogOf(92) }, activeRuns: [], runs: [], workflows: WORKFLOWS,
    skillsDirs: [SKILLS], resolveCommand: () => 'claude', agent: { model: 'claude-opus-5-5', effort: 'high' }, mock: false,
  });
  assert.ok(turn, `the question reached the CLI: ${message.text}`);
  assert.equal(turn.prompt.includes(bodyMark(92)), false, 'the body is not in the prompt');
  const byTool = READ_TOOL.test(turn.args) && READ_TOOL.test(turn.prompt);
  const byFile = turn.holding.some((dir) => turn.prompt.includes(dir));
  assert.ok(byTool || byFile, `no tool rule and no readable file gives the body: ${turn.args}`);
});
