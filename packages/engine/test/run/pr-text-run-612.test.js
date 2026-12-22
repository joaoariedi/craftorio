// #612 the run's side of the PR/MR text (engine/run/history-guard.js ensureRunPrCloses / prTextSummary) and the
// builder's cases the acceptance tests (pr-body-612.test.js) leave out:
// - the body is written once per PR/MR: a second answer of the PR step with its parts does not rewrite it
//   (runDir/pr/pr-body.md is the mark), it only checks the closing lines;
// - a body that could not be set is kept (runDir/pr/failures.json, `pr_text_failures` of the summary) until a
//   later save of that PR/MR works;
// - an issue the run keeps open is linked with `Refs #n`, never closed;
// - with the project's footer off, the last line still says an AI agent wrote it;
// - a template with no heading for the care points gets them under the language's own heading.
// The machine (the platform CLI) is faked; the run state is a plain object, as test/run/closing-issues-467.test.js.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun } = require('../../engine/workflow');
const { buildPrBody } = require('../../engine/run/pr-footer');

const PR = 'https://github.com/o/r/pull/5';
const PARTS = { summary: 'Shipping is free with the FRETEGRATIS coupon.', changes: ['Apply the coupon in total()'], tests: '11 of 11 focused tests pass', care: [] };

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-text-run-612-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// a run state whose machine records each ensurePrCloses call; `fail(n)` makes the n-th call (1-based) throw
function runState(t, { vars = {}, pr_footer = { enabled: true }, fail = () => false } = {}) {
  const runDir = tmp(t);
  const asked = [];
  const events = [];
  const s = {
    mock: false,
    runId: '20261211-000000-abcdef12',
    runDir,
    issues: [{ number: 467, url: 'https://github.com/o/r/issues/467' }],
    inputs: {},
    wf: { steps: [] },
    worktree: { repo: path.join(runDir, 'no-repo'), dir: path.join(runDir, 'no-worktree'), base: 'main' },
    ctx: { vars, pr_footer },
    languageSetting: () => 'en',
    runCostUsd: () => 0,
    machine: {
      simulated: false,
      git: async () => 'https://github.com/o/r.git\n',
      ensurePrCloses: async (a) => {
        asked.push(a);
        if (fail(asked.length)) throw new Error('gh api failed: HTTP 502');
        return a.body ? { written: true } : { added: [] };
      },
    },
    emitEvent: (type, data) => events.push({ type, ...data }),
  };
  return { s, asked, events, runDir };
}
const step = { id: 'ci', wip_guard: true };
const answer = { pr_url: PR, ci_status: 'pending', pr_text: PARTS };
const ensure = (s, output = answer) => WorkflowRun.prototype.ensureRunPrCloses.call(s, step, output);
const lastLine = (text) => text.split('\n').filter((l) => l.trim()).pop() || '';

test('#612 the PR body is written once: a second answer with its parts only checks the closing lines', async (t) => {
  const { s, asked, runDir } = runState(t);
  await ensure(s);
  assert.equal(typeof asked[0].body, 'string');
  assert.match(asked[0].body, /Closes #467/);
  const saved = fs.readFileSync(path.join(runDir, 'pr', 'pr-body.md'), 'utf8');
  assert.equal(saved, asked[0].body);

  await ensure(s, { ...answer, pr_text: { ...PARTS, summary: 'Another summary after a CI fix.' } });
  assert.equal(asked.length, 2);
  assert.equal('body' in asked[1], false, 'no body the second time');
  assert.deepEqual(asked[1].issues, [467]);
  assert.equal(fs.readFileSync(path.join(runDir, 'pr', 'pr-body.md'), 'utf8'), saved, 'the first body is kept');
});

test('#612 a body that could not be set is said at the end of the run, until a later save of that PR works', async (t) => {
  const { s, runDir, events } = runState(t, { fail: (n) => n === 1 });
  await ensure(s);
  const failures = path.join(runDir, 'pr', 'failures.json');
  assert.equal(fs.existsSync(failures), true);
  const summary = WorkflowRun.prototype.prTextSummary.call(s);
  assert.equal(summary.pr_text_failures.length, 1);
  assert.match(summary.pr_text_failures[0], /HTTP 502/);
  assert.equal(events.some((e) => e.level === 'warn' && /not done before the end of the run/.test(e.message || '')), true);

  await ensure(s);
  assert.equal(fs.existsSync(failures), false, 'the failure is off the list');
  assert.deepEqual(WorkflowRun.prototype.prTextSummary.call(s), {});
});

test('#612 a run that keeps its issue open links it with Refs and closes nothing', async (t) => {
  const { s, asked } = runState(t, { vars: { issue_stays_open: 'yes' } });
  await ensure(s);
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].issues, []);
  assert.match(asked[0].body, /^Refs #467\b/m);
  assert.doesNotMatch(asked[0].body, /Closes #/i);
});

test('#612 buildPrBody: an issue kept open is referenced, never closed', () => {
  const text = buildPrBody({ parts: PARTS, issues: [], refs: [3], language: 'en', runId: 'r1' });
  assert.match(text, /^Refs #3\b/m);
  assert.doesNotMatch(text, /Closes #/i);
});

test('#612 with the footer off, the last line still says an AI agent wrote it, without the run', async (t) => {
  const { s, asked } = runState(t, { pr_footer: { enabled: false } });
  await ensure(s);
  const last = lastLine(asked[0].body);
  assert.match(last, /\bAI\b/, last);
  assert.equal(asked[0].body.includes(s.runId), false, asked[0].body);
  assert.doesNotMatch(asked[0].body, /Craftorio/, asked[0].body);
});

test('#612 buildPrBody: with no run id, the Portuguese last line still says an AI agent wrote it', () => {
  const last = lastLine(buildPrBody({ parts: PARTS, issues: [3], language: 'pt-BR', runId: '' }));
  assert.match(last, /\bIA\b/, last);
});

test('#612 a template with no heading for the care points gets them under the language\'s own heading', () => {
  const template = '## Descrição\n\n## Testes\n';
  const text = buildPrBody({ parts: { ...PARTS, care: ['O cupom diferencia maiúsculas'] }, issues: [3], language: 'pt-BR', template, runId: 'r1' });
  const own = buildPrBody({ parts: { ...PARTS, care: ['O cupom diferencia maiúsculas'] }, issues: [3], language: 'pt-BR', template: null, runId: 'r1' });
  // the language's own care heading: the last heading before the care point in the body without a template
  const careHeading = own.slice(0, own.indexOf('O cupom')).split('\n').filter((l) => /^#{1,6}\s/.test(l)).pop() || '';
  assert.notEqual(careHeading, '', own);
  const at = text.indexOf(careHeading);
  assert.equal(at > text.indexOf('## Testes'), true, `the care heading after the template's own: ${text}`);
  assert.equal(text.indexOf('O cupom diferencia maiúsculas') > at, true, text);
});

for (const [ci, state, applicable] of [
  ['pr+release', 'pending', true],
  ['pr+release', 'untested', false],
  ['release', 'pending', false],
  ['none', 'pending', false],
]) {
  for (const template of [false, true]) {
    test('#846 CI text reflects ' + ci + '/' + state + (template ? ' in the project template' : ' in the default'), async (t) => {
      const { s, asked } = runState(t);
      s.ctx.inputs = { ci };
      if (template) {
        fs.mkdirSync(s.worktree.dir);
        fs.writeFileSync(path.join(s.worktree.dir, 'pull_request_template.md'), '## Description\n\n## Project tests\n');
      }
      await ensure(s, { ...answer, ci_status: state, pr_text: { ...PARTS, tests: 'CI pending. 33 local tests passed.' } });
      const [{ body }] = asked;
      assert.match(body, /33 local tests passed/);
      assert.doesNotMatch(body, /CI pending/);
      if (template) assert.match(body, /^## Project tests$/m);
      if (applicable) {
        assert.match(body, /See this request’s checks/);
        assert.doesNotMatch(body, /does not run CI/);
      } else {
        assert.match(body, /The repository does not run CI on pull or merge requests\./);
        assert.doesNotMatch(body, /See this request’s checks|## CI checks/);
      }
    });
  }
}
