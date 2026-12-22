// #1078: a captured UI change gets one UI review, whatever checks, corrections or gates come between
// developer_screenshots and code_review. The real workflows/feature.yaml is walked from develop: each step's
// transitions in order, each rendered `set` carried forward, as the engine does. The state that makes a UI review
// due is never written here: only the steps' and the owner's answers are. code_review reaches the real
// WorkflowRun.runFanOut with the agents' turns stubbed, so the test counts the UI reviewer's calls and reads which
// captures its prompt names. No run, no model. #1100: a script pages load whose change is non-visual (read in a git
// worktree written by `project`) records no UI review and says why; listed screens, captures, a failed capture,
// an uncertain change and validated mode keep it.
require('../../domains/run').useRunComposition(); // the template filters of the run's domains
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { WorkflowRun, loadWorkflow, evalExpr, render } = require('../../engine/workflow');
const { runStateFromEvents } = require('../../engine/run/resume');

const wf = loadWorkflow(path.join(__dirname, '..', '..', '..', '..', 'workflows', 'feature.yaml'));
const stepOf = (id) => wf.steps.find((s) => s.id === id);
const DEFAULTS = Object.fromEntries(Object.entries(wf.inputs).filter(([, v]) => v && typeof v === 'object' && 'default' in v).map(([k, v]) => [k, v.default]));
const RULES = { check_command: 'npm run check' };
const DOCS = { task: 'Change the card\n\n## Expected files\n\n- `docs/card.md`: the new card\n' };
const BOTH = { ...RULES, ...DOCS };
const VALIDATED = { mode: 'validated', validation: 'validated' };
const MOCKUPS = [{ file: 'card.html', ref: 'card.html' }];

const SCREEN = { name: 'card', caption: 'The card', args: ['--view', 'card'] };
const developed = (extra) => ({ committed: true, branch: 'feat', summary: 's', left_out: [], issues: [], files_changed: ['engine/run.js'], screenshots: [], ...extra });
const UI = developed({ files_changed: ['web/card.html'], screenshots: [SCREEN] });
const BACKEND = developed();
const NOTHING = developed({ committed: false, no_change: true, files_changed: [] });
const SEEN = developed({ committed: false, files_changed: [] }); // looked at its screenshots, changed nothing
const APPROVED = { verdict: 'approved', findings: [] };
const CHANGES = { verdict: 'changes_requested', findings: [{ severity: 'major', file: 'web/card.html', line: 1, message: 'm' }] };
const FAIL = { status: 'fail' };

const MACHINE = ['rule_check', 'docs_check', 'secret_scan', 'commit_check', 'dependency_check'];
const GATES = ['check_environment', 'check_failed', 'secret_found', 'secret_scan_error', 'dependency_found', 'dependency_gate', 'developer_check'];
const COVERED = ['develop', 'developer_screenshots', 'acceptance_tests', ...MACHINE, ...GATES, 'code_review'];
// these must be answered on every visit; a check with no answer left passes
const ANSWERED = ['develop', 'code_review', ...GATES];

// one code_review visit through the real fan-out: the agents it called and the capture rounds the UI reviewer was given
async function reviewVisit(step, ctx, reviewer, uiAnswer) {
  const agents = [];
  let rounds = null;
  const run = Object.assign(Object.create(WorkflowRun.prototype), {
    ctx, abort: new AbortController(), emitEvent() {},
    runAgentStep: async (_step, _st, name) => {
      agents.push(name);
      if (name !== 'ui_reviewer') return reviewer;
      const prompt = render(step.prompt, { ...ctx, agent: name });
      rounds = [...prompt.matchAll(/`([^`]+)\/evidence\/developer\/round-(\d+)`/g)].map((m) => (m[1] === ctx.run_dir ? Number(m[2]) : m[1]));
      if (uiAnswer instanceof Error) throw uiAnswer;
      return uiAnswer || { ui_findings: [] };
    },
  });
  const output = await run.runFanOut(step, ctx.steps[step.id]);
  return { output, review: { agents, skipped: output.skipped || [] }, rounds };
}

// a visit of the capture step: one original and one modified PNG per screen develop listed
function captured({ screenshots }, round) {
  const shots = screenshots.map((s) => ({ path: `evidence/developer/round-${round}/${s.name}.modified.png`, caption: s.caption, side: 'modified' }));
  return { kind: 'screenshots', round, dir: shots.length ? `evidence/developer/round-${round}` : null, taken: shots.length, screenshots: shots, message: `Round ${round}: ${shots.length}.` };
}

/**
 * Walks the workflow from develop until it leaves the steps up to the review.
 * @param {any} t
 * @param {{ inputs?: any, mockups?: any[], restart?: boolean, project?: (dir: string) => void, answers: Record<string, any[]> }} run
 *   `answers`: what each visit of a step answers, in order (a gate: the owner's choice; code_review: the reviewer's;
 *   ui_reviewer: its own); `restart`: the run's vars are read back from its log before every step, as after a crash or
 *   a pause; `project`: writes the run's worktree (its files and git history) before the walk
 * @returns {Promise<{ route: string[], reviews: { agents: string[], skipped: string[] }[], rounds: any[], end: string, vars: any }>}
 *   rounds: per UI review, the capture rounds its prompt names; end: the step the walk left to; vars: the run's vars
 */
async function walk(t, { inputs = {}, mockups = [], restart = false, project, answers }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-review-routes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (project) project(dir);
  const left = Object.fromEntries(Object.entries(answers).map(([id, list]) => [id, [...list]]));
  const route = [];
  const reviews = [];
  const rounds = [];
  const events = [];
  const ctx = {
    inputs: { ...DEFAULTS, task: 'Change the card', base_branch: 'main', check_command: 'off', screenshots: 'changed', ui_folders: ['web/'], e2e_tests: 'off', ...inputs },
    vars: {}, worktree_dir: dir, run_dir: dir, issue_mockups: mockups, previous_step: null,
    steps: Object.fromEntries(wf.steps.map((s) => [s.id, { visits: 0 }])),
  };
  const visit = async (step) => {
    const given = left[step.id]?.shift();
    if (step.id === 'code_review') {
      const seen = await reviewVisit(step, ctx, given, left.ui_reviewer?.shift());
      reviews.push(seen.review);
      if (seen.rounds) rounds.push(seen.rounds);
      return seen.output;
    }
    if (step.id === 'developer_screenshots') return given || captured(ctx.steps.develop.output, ctx.steps[step.id].visits);
    if (GATES.includes(step.id)) return { choice: given };
    return given || (step.id === 'acceptance_tests' ? { tests_added: [], criteria_changed: false } : { status: 'pass' });
  };
  let id = 'develop';
  while (COVERED.includes(id)) {
    assert.ok(route.length < 60, `the walk does not end: ${route.join(' > ')}`);
    assert.ok(!ANSWERED.includes(id) || left[id]?.length, `no answer left for ${id}: ${route.join(' > ')}`);
    if (restart) ctx.vars = runStateFromEvents(JSON.parse(JSON.stringify(events))).vars;
    const step = stepOf(id);
    ctx.steps[id].visits++;
    route.push(id);
    const output = ctx.steps[id].output = await visit(step);
    const scope = { ...ctx, output, ...(output.choice ? { choice: output.choice } : {}) };
    const tr = step.transitions.find((x) => evalExpr(x.when, scope));
    assert.ok(tr, `no transition of ${id} matches`);
    const set = Object.fromEntries(Object.entries(tr.set || {}).map(([k, v]) => [k, typeof v === 'string' ? render(v, scope).trim() : v]));
    Object.assign(ctx.vars, set);
    events.push({ type: 'step.transition', from: id, to: tr.goto, set });
    ctx.previous_step = id;
    id = tr.goto;
  }
  const unused = Object.entries(left).filter(([, list]) => list.length).map(([k]) => k);
  assert.deepEqual(unused, [], `answers never asked for: ${route.join(' > ')}`);
  return { route, reviews, rounds, end: id, vars: ctx.vars };
}
const visits = (route, id) => route.filter((x) => x === id).length;
const BOTH_REVIEW = { agents: ['reviewer', 'ui_reviewer'], skipped: ['second_reviewer'] };
const CODE_ONLY = { agents: ['reviewer'], skipped: ['second_reviewer', 'ui_reviewer'] };

// ---- the checks ----------------------------------------------------------------------------------

for (const [name, inputs, checks] of [
  ['neither check', {}, []],
  ['rule_check only', RULES, ['rule_check']],
  ['docs_check only', DOCS, ['docs_check']],
  ['both checks', BOTH, ['rule_check', 'docs_check']],
]) {
  test(`#1078 a captured UI change is UI-reviewed once: ${name}`, async (t) => {
    const { route, reviews } = await walk(t, { inputs, answers: { develop: [UI], code_review: [APPROVED] } });
    assert.deepEqual(route, ['develop', 'developer_screenshots', ...checks, 'secret_scan', 'commit_check', 'dependency_check', 'code_review']);
    assert.deepEqual(reviews, [BOTH_REVIEW]);
  });
}

test('#1078 the route of #922 (capture, self-check, capture, both checks, review, UI fix) has one UI review per code review', async (t) => {
  const { route, reviews, rounds } = await walk(t, { inputs: BOTH, mockups: MOCKUPS, answers: { develop: [UI, UI, UI], code_review: [CHANGES, APPROVED] } });
  assert.equal(visits(route, 'developer_screenshots'), 3);
  assert.deepEqual(reviews, [BOTH_REVIEW, BOTH_REVIEW]);
  assert.deepEqual(rounds, [[2], [3]], 'each review looks at the newest captures');
});

for (const [name, seen, round] of [
  ['lists the same screens again', { ...SEEN, screenshots: [SCREEN] }, 2],
  ['lists no screen', SEEN, 1],
]) {
  test(`#1078 the self-check that changes nothing and ${name} keeps the UI review`, async (t) => {
    const { reviews, rounds } = await walk(t, { mockups: MOCKUPS, answers: { develop: [UI, seen], code_review: [APPROVED] } });
    assert.deepEqual(reviews, [BOTH_REVIEW]);
    assert.deepEqual(rounds, [[round]]);
  });
}

// ---- the corrections a check asks for ------------------------------------------------------------

for (const [check, output] of [
  ['rule_check', { status: 'fail', failure_kind: 'code' }],
  ['docs_check', { status: 'missing' }],
  ['secret_scan', FAIL],
  ['commit_check', FAIL],
  ['dependency_check', FAIL],
]) {
  test(`#1078 a correction with no UI file that ${check} asks for keeps the pending UI review`, async (t) => {
    const { route, reviews, rounds } = await walk(t, { inputs: BOTH, answers: { develop: [UI, BACKEND], [check]: [output], code_review: [APPROVED] } });
    assert.equal(visits(route, 'develop'), 2, `${check} sends the work back once`);
    assert.equal(visits(route, 'developer_screenshots'), 1, 'the correction is not captured');
    assert.deepEqual(reviews, [BOTH_REVIEW]);
    assert.deepEqual(rounds, [[1]]);
  });

  // with no other check in between, only what develop answered last could lose it
  if (check !== 'rule_check' && check !== 'docs_check') {
    test(`#1078 the same correction after ${check}, in a project with no rule or docs check`, async (t) => {
      const { reviews } = await walk(t, { answers: { develop: [UI, BACKEND], [check]: [output], code_review: [APPROVED] } });
      assert.deepEqual(reviews, [BOTH_REVIEW]);
    });
  }
}

test('#1078 a correction that changes the UI is captured again: one UI review, on the new captures', async (t) => {
  const { rounds, reviews } = await walk(t, { inputs: BOTH, answers: { develop: [UI, UI], rule_check: [FAIL], code_review: [APPROVED] } });
  assert.deepEqual(reviews, [BOTH_REVIEW]);
  assert.deepEqual(rounds, [[2]]);
});

test('#1078 a later capture that failed does not hide the captures still to be reviewed', async (t) => {
  const failed = captured({ screenshots: [] }, 2);
  const { rounds } = await walk(t, { inputs: RULES, answers: { develop: [UI, UI], rule_check: [FAIL], developer_screenshots: [captured(UI, 1), failed], code_review: [APPROVED] } });
  assert.deepEqual(rounds, [[1]]);
});

test('#1078 the UI reviewer is told the files its captures show, and that a later turn had no capture', async () => {
  const step = stepOf('developer_screenshots');
  const later = { ...BACKEND, summary: 'Reworded the commit' };
  const steps = { develop: { visits: 1, output: { ...UI, summary: 'New card' } }, developer_screenshots: { visits: 1, output: captured(UI, 1) } };
  const scope = { inputs: { ...DEFAULTS, task: 't', ui_folders: ['web/'] }, vars: {}, steps, run_dir: '/runs/old' };
  const set = step.transitions.at(-1).set;
  const vars = Object.fromEntries(Object.entries(set).map(([k, v]) => [k, render(v, { ...scope, output: steps.developer_screenshots.output }).trim()]));
  // the run goes on in another folder (a paused run resumed), after a correction
  const prompt = render(stepOf('code_review').prompt, { ...scope, vars, run_dir: '/runs/new', agent: 'ui_reviewer', steps: { ...steps, develop: { visits: 2, output: later } } });
  assert.match(prompt, /Developer summary: New card/);
  assert.match(prompt, /Files changed: web\/card\.html/);
  assert.match(prompt, /`\/runs\/old\/evidence\/developer\/round-1`/);
  assert.match(prompt, /latest turn came after that change and added no captures \(Reworded the commit; files: engine\/run\.js\)/);
});

// ---- the owner's decisions -----------------------------------------------------------------------

const ENVIRONMENT = { status: 'fail', failure_kind: 'environment' };
for (const [name, inputs, answers] of [
  ['check_failed continued', RULES, { develop: [UI, BACKEND, BACKEND], rule_check: [FAIL, FAIL, FAIL], check_failed: ['continue'] }],
  ['check_failed continued, with expected docs', BOTH, { develop: [UI, BACKEND, BACKEND], rule_check: [FAIL, FAIL, FAIL], check_failed: ['continue'] }],
  ['check_environment tried again', RULES, { develop: [UI], rule_check: [ENVIRONMENT], check_environment: ['retry'] }],
  ['secret_found rescanned', BOTH, { develop: [UI, BACKEND, BACKEND], secret_scan: [FAIL, FAIL, FAIL], secret_found: ['rescan'] }],
  ['secret_found fixed', BOTH, { develop: [UI, BACKEND, BACKEND, BACKEND], secret_scan: [FAIL, FAIL, FAIL], secret_found: ['developer'] }],
  ['secret_scan_error retried', BOTH, { develop: [UI], secret_scan: [{ status: 'error' }], secret_scan_error: ['retry'] }],
  ['dependency_found sent back', BOTH, { develop: [UI, BACKEND, BACKEND], dependency_check: [FAIL, FAIL], dependency_found: ['developer'] }],
  ['dependency_gate approved', BOTH, { develop: [UI], dependency_check: [{ status: 'gate' }], dependency_gate: ['approve'] }],
  ['dependency_gate refused', BOTH, { develop: [UI, BACKEND], dependency_check: [{ status: 'gate' }], dependency_gate: ['refuse'] }],
]) {
  test(`#1078 an owner's decision keeps the pending UI review: ${name}`, async (t) => {
    const { reviews, rounds } = await walk(t, { inputs, answers: { ...answers, code_review: [APPROVED] } });
    assert.deepEqual(reviews, [BOTH_REVIEW]);
    assert.deepEqual(rounds, [[1]]);
  });
}

// ---- validated mode ------------------------------------------------------------------------------

test('#1078 validated mode: the UI review runs after the owner approves, with both checks', async (t) => {
  const { route, reviews } = await walk(t, { inputs: { ...BOTH, ...VALIDATED }, answers: { develop: [UI], developer_check: ['approve'], code_review: [APPROVED] } });
  assert.deepEqual(route.slice(-2), ['developer_check', 'code_review']);
  assert.deepEqual(reviews, [BOTH_REVIEW]);
});

test('#1078 validated mode: a backend-only change request before the first review leaves the UI change to review, with its own captures', async (t) => {
  const { route, reviews, rounds } = await walk(t, { inputs: { ...BOTH, ...VALIDATED }, answers: { develop: [UI, BACKEND], developer_check: ['changes', 'approve'], code_review: [APPROVED] } });
  assert.equal(visits(route, 'developer_screenshots'), 2, 'the capture step is visited for the backend change too');
  assert.deepEqual(reviews, [BOTH_REVIEW]);
  assert.deepEqual(rounds, [[1]]);
});

test('#1078 validated mode: a UI fix round after the approval, with both checks, is UI-reviewed without the gate', async (t) => {
  const { route, reviews, rounds } = await walk(t, { inputs: { ...BOTH, ...VALIDATED }, answers: { develop: [UI, UI], developer_check: ['approve'], code_review: [CHANGES, APPROVED] } });
  assert.equal(visits(route, 'developer_check'), 1);
  assert.deepEqual(reviews, [BOTH_REVIEW, BOTH_REVIEW]);
  assert.deepEqual(rounds, [[1], [2]]);
});

test('#1078 validated mode: a correction after the approval keeps the new UI round to review', async (t) => {
  const { reviews } = await walk(t, { inputs: { ...BOTH, ...VALIDATED }, answers: { develop: [UI, UI, BACKEND], developer_check: ['approve'], docs_check: [{ status: 'pass' }, { status: 'missing' }], code_review: [CHANGES, APPROVED] } });
  assert.deepEqual(reviews, [BOTH_REVIEW, BOTH_REVIEW]);
});

// ---- no review without a pending UI change -------------------------------------------------------

test('#1078 a backend-only change has no UI review', async (t) => {
  const { route, reviews } = await walk(t, { inputs: BOTH, answers: { develop: [BACKEND], code_review: [APPROVED] } });
  assert.equal(route.includes('developer_screenshots'), false);
  assert.deepEqual(reviews, [CODE_ONLY]);
});

// #1100: a script both pages load is a runtime dependency of the UI, not a visual change. The worktree is a git
// repository on `feat` over `main`: two pages load shared/event-record.js, and the branch changes it.
const RECORD = [
  'export function record(events, error) {',
  '  events.push({ type: "error", message: String(error) });',
  '}',
  'export function show(el, count) {',
  '  el.textContent = `${count} errors`;',
  '}',
  '',
].join('\n');
function sharedScriptProject(changed) {
  return (dir) => {
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: dir, windowsHide: true, stdio: 'pipe' });
    const page = (title) => `<!doctype html>\n<html><body><h1>${title}</h1><p id="errors"></p>\n<script type="module" src="../shared/event-record.js"></script>\n</body></html>\n`;
    fs.mkdirSync(path.join(dir, 'web'));
    fs.mkdirSync(path.join(dir, 'shared'));
    fs.writeFileSync(path.join(dir, 'web', 'index.html'), page('Home'));
    fs.writeFileSync(path.join(dir, 'web', 'admin.html'), page('Admin'));
    fs.writeFileSync(path.join(dir, 'shared', 'event-record.js'), RECORD);
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'feat');
    fs.writeFileSync(path.join(dir, 'shared', 'event-record.js'), changed);
    git('commit', '-q', '-am', 'change');
  };
}
const SHARED = developed({ files_changed: ['shared/event-record.js'], screenshots: [], no_screens_reason: 'Only how errors are recorded changed.' });
const INTERNAL = RECORD.replace('events.push({ type: "error", message: String(error) });', 'events.push({ type: "error", message: String(error), stack: error && error.stack, at: Date.now() });');
const SHOWN = RECORD.replace('`${count} errors`', '`${count} errors recorded`');
const UNREADABLE = RECORD.replace('events.push({ type: "error", message: String(error) });', 'events.push({ type: "error", message: String(error) });\n  import("./more.js").then((m) => m.more(events));');

test('#1100 a page-loaded script whose change is internal logic only (the #1010 case) has no UI review', async (t) => {
  const { route, reviews, vars } = await walk(t, { project: sharedScriptProject(INTERNAL), answers: { develop: [SHARED], code_review: [APPROVED] } });
  assert.deepEqual(reviews, [CODE_ONLY], `route: ${route.join(' > ')}`);
  assert.ok(route.includes('developer_screenshots'), 'the capture step is unchanged: the file is still a UI file');
  assert.match(vars.ui_review_skipped, /^No UI review: the change shows nothing new on a screen\.\nshared\/event-record\.js: non-visual, only logic changes \(`record`\)/);
});

test('#1100 the same page-loaded script with a change to the text a page shows keeps the UI review', async (t) => {
  const { reviews, vars } = await walk(t, { project: sharedScriptProject(SHOWN), answers: { develop: [SHARED], code_review: [APPROVED] } });
  assert.deepEqual(reviews, [BOTH_REVIEW]);
  assert.equal(vars.ui_review_skipped, '');
});

for (const [name, inputs, checks] of [['rule_check', RULES, ['rule_check']], ['docs_check', DOCS, ['docs_check']], ['both checks', BOTH, ['rule_check', 'docs_check']]]) {
  test(`#1100 checks between the capture and the review (${name}): a non-visual change still has none, a visual one keeps it`, async (t) => {
    const quiet = await walk(t, { inputs, project: sharedScriptProject(INTERNAL), answers: { develop: [SHARED], code_review: [APPROVED] } });
    assert.deepEqual(quiet.route.filter((s) => checks.includes(s)), checks);
    assert.deepEqual(quiet.reviews, [CODE_ONLY]);
    const shown = await walk(t, { inputs, project: sharedScriptProject(SHOWN), answers: { develop: [SHARED], code_review: [APPROVED] } });
    assert.deepEqual(shown.reviews, [BOTH_REVIEW]);
  });
}

// the protected cases: each keeps the review of a change whose files are non-visual
for (const [name, run] of [
  ['develop listed screens', { answers: { develop: [{ ...SHARED, screenshots: [SCREEN] }], code_review: [APPROVED] } }],
  ['captures were taken (pages derived from the change)', { answers: { develop: [SHARED], developer_screenshots: [{ ...captured({ screenshots: [SCREEN] }, 1) }], code_review: [APPROVED] } }],
  ['the capture failed', { answers: { develop: [SHARED], developer_screenshots: [{ kind: 'screenshots', round: 1, dir: null, taken: 0, screenshots: [], errors: [{ name: 'index', error: 'timed out' }], message: 'No screenshots: every capture failed' }], code_review: [APPROVED] } }],
]) {
  test(`#1100 protected: ${name} keeps the UI review of a non-visual change`, async (t) => {
    const { reviews, vars } = await walk(t, { project: sharedScriptProject(INTERNAL), ...run });
    assert.deepEqual(reviews, [BOTH_REVIEW]);
    assert.equal(vars.ui_review_skipped, '');
  });
}

test('#1100 protected: an uncertain change (a dynamic import) keeps the UI review', async (t) => {
  const { reviews } = await walk(t, { project: sharedScriptProject(UNREADABLE), answers: { develop: [SHARED], code_review: [APPROVED] } });
  assert.deepEqual(reviews, [BOTH_REVIEW]);
});

test('#1100 protected: a change whose base cannot be read keeps the UI review', async (t) => {
  const { reviews } = await walk(t, { inputs: { base_branch: 'no-such-branch' }, project: sharedScriptProject(INTERNAL), answers: { develop: [SHARED], code_review: [APPROVED] } });
  assert.deepEqual(reviews, [BOTH_REVIEW]);
});

test('#1100 validated mode: a visual change to a page-loaded script is UI-reviewed, a non-visual one is not', async (t) => {
  const shown = await walk(t, { inputs: { ...BOTH, ...VALIDATED }, project: sharedScriptProject(SHOWN), answers: { develop: [SHARED], developer_check: ['approve'], code_review: [APPROVED] } });
  assert.deepEqual(shown.reviews, [BOTH_REVIEW]);
  const quiet = await walk(t, { inputs: { ...BOTH, ...VALIDATED }, project: sharedScriptProject(INTERNAL), answers: { develop: [SHARED], developer_check: ['approve'], code_review: [APPROVED] } });
  assert.deepEqual(quiet.reviews, [CODE_ONLY]);
});

test('#1078 validated mode: a backend-only change visits the capture step and has no UI review', async (t) => {
  const { route, reviews } = await walk(t, { inputs: { ...BOTH, ...VALIDATED }, answers: { develop: [BACKEND], developer_check: ['approve'], code_review: [APPROVED] } });
  assert.equal(visits(route, 'developer_screenshots'), 1);
  assert.deepEqual(reviews, [CODE_ONLY]);
});

for (const [name, first] of [
  ['code findings', { code_review: [CHANGES, APPROVED] }],
  ['a blocking UI finding', { code_review: [APPROVED, APPROVED], ui_reviewer: [{ ui_findings: [{ element: 'e', problem: 'p', blocking: true }] }] }],
  ['a UI reviewer that failed', { code_review: [CHANGES, APPROVED], ui_reviewer: [new Error('crashed')] }],
]) {
  test(`#1078 a backend-only fix round after the UI review does not repeat it: ${name}`, async (t) => {
    const { reviews, end } = await walk(t, { inputs: RULES, answers: { develop: [UI, BACKEND], ...first } });
    assert.deepEqual(reviews, [BOTH_REVIEW, CODE_ONLY]);
    assert.notEqual(end, 'develop');
  });
}

test('#1078 validated mode with every round validated: the review taken, a backend-only round has none', async (t) => {
  const { route, reviews } = await walk(t, { inputs: { ...BOTH, ...VALIDATED, validate_every_round: true }, answers: { develop: [UI, BACKEND], developer_check: ['approve', 'approve'], code_review: [CHANGES, APPROVED] } });
  assert.equal(visits(route, 'developer_screenshots'), 2);
  assert.deepEqual(reviews, [BOTH_REVIEW, CODE_ONLY]);
});

test('#1078 a round that answers no_change keeps a UI change captured after the last review', async (t) => {
  const { reviews, rounds } = await walk(t, { answers: { develop: [UI, UI, NOTHING], secret_scan: [{ status: 'pass' }, FAIL], code_review: [CHANGES, APPROVED] } });
  assert.deepEqual(reviews, [BOTH_REVIEW, BOTH_REVIEW]);
  assert.deepEqual(rounds, [[1], [2]]);
});

for (const [name, inputs] of [['screenshots: off', { screenshots: 'off' }], ['the light path', { route: 'light' }]]) {
  test(`#1078 ${name}: a UI change is not captured and has no UI review`, async (t) => {
    const { route, reviews } = await walk(t, { inputs: { ...BOTH, ...inputs }, answers: { develop: [UI], code_review: [APPROVED] } });
    assert.equal(route.includes('developer_screenshots'), false);
    assert.deepEqual(reviews, [CODE_ONLY]);
  });
}

// the exits a walk does not take (the delegation to the test writer, the loop used up, each approved route): a
// transition's `set` is applied before its limits and its delegation (run/transitions.js)
test('#1078 every way out of code_review takes the pending review, every way out of the capture records it', () => {
  const pending = (id) => stepOf(id).transitions.map((tr) => tr.set?.ui_review_pending);
  assert.deepEqual(pending('code_review').filter((v) => v !== ''), []);
  assert.deepEqual(pending('developer_screenshots').filter((v) => !v), []);
  const others = wf.steps.filter((s) => !['code_review', 'developer_screenshots'].includes(s.id));
  assert.deepEqual(others.filter((s) => (s.transitions || []).some((tr) => tr.set && 'ui_review_pending' in tr.set)).map((s) => s.id), []);
});

// ---- a run that stopped and went on --------------------------------------------------------------

test('#1078 a run restarted before every step, from its log, has the same UI reviews', async (t) => {
  const { reviews, rounds } = await walk(t, { restart: true, inputs: BOTH, answers: { develop: [UI, BACKEND, BACKEND], rule_check: [FAIL], code_review: [CHANGES, APPROVED] } });
  assert.deepEqual(reviews, [BOTH_REVIEW, CODE_ONLY]);
  assert.deepEqual(rounds, [[1]]);
});
