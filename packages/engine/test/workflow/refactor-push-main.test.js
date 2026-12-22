// #690: refactor.yaml in Local mode merged into the local base and never pushed, even with the project's
// "Push after the merge" on (#573: one choice for every workflow of the project). Like fix, feature and chore, it
// declares push_after_merge and its Local landing goes merge: local → push_main → end; `npm run check` flags a
// code workflow with a Local mode that merges locally without a push_main.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..', '..', '..', '..');
const load = () => require('../../engine/run/load');
const wf = (name) => load().loadWorkflow(path.join(root, 'workflows', `${name}.yaml`));

// every transition of every step (the human gates' included) that merges into the local base
const localMerges = (w) => w.steps.flatMap((s) => (s.transitions || []).filter((t) => t.merge === 'local').map((t) => ({ step: s.id, goto: t.goto })));

test('#690 refactor.yaml declares push_after_merge as fix.yaml does (project-wide, Local only, "no" by default)', () => {
  const fix = wf('fix').inputs.push_after_merge;
  const refactor = wf('refactor').inputs.push_after_merge;
  assert.ok(refactor, 'refactor.yaml has a push_after_merge input');
  for (const key of ['project', 'type', 'enum', 'default', 'show_if', 'label_key', 'options_key']) {
    assert.deepEqual(refactor[key], fix[key], `push_after_merge.${key} as in fix.yaml`);
  }
});

test('#690 refactor.yaml Local landing: every merge: local goes to push_main, an engine push of the project\'s choice', () => {
  const w = wf('refactor');
  const push = w.steps.find((s) => s.id === 'push_main');
  assert.ok(push, 'refactor.yaml has a push_main step');
  assert.equal(load().MACHINE_STEP_TYPES.includes(push.type), true, `push_main type ${JSON.stringify(push.type)} runs without an agent`);
  assert.match(String(push.push), /inputs\.push_after_merge/, 'push_main pushes only when push_after_merge is on');
  const merges = localMerges(w);
  assert.ok(merges.length > 0, 'refactor.yaml still merges locally');
  assert.deepEqual(merges.filter((m) => m.goto !== 'push_main'), [], 'no local merge ends the run without push_main');
});

// refactor's push_main on a plain run state with a fake machine adapter (as test/run/closing-issues-467.test.js):
// what it pushed and which issues it closed
async function pushMain(pushAfterMerge) {
  require('../../domains/run').useRunComposition();
  const { WorkflowRun } = require('../../engine/workflow');
  const asked = { push: 0, close: null };
  const s = {
    mock: false,
    runDir: '/ws/runs/r1',
    issues: [{ number: 60, url: 'https://github.com/o/r/issues/60' }],
    wf: { steps: [] },
    worktree: { repo: '/ws/repos/r', dir: '/ws/worktrees/r1', base: 'main' },
    ctx: { inputs: { push_after_merge: pushAfterMerge, mode: 'local' }, vars: {}, local_merge: { branch: 'refactor/x', base: 'main', commit: 'abc' } },
    machine: {
      simulated: false,
      git: async (args) => (args.join(' ') === 'remote get-url origin' ? 'https://github.com/o/r.git\n' : ''),
      pushBase: async () => { asked.push += 1; return { pushed: true, how: 'push', target: 'https://github.com/o/r.git', commits: [{ sha: 'f'.repeat(40), issues: [60] }], issues: [60] }; },
      closeLeftOpen: async (a) => { asked.close = a.issues; return { closed: a.issues.map((number) => ({ number })), already: [], failed: [] }; },
    },
    emitEvent: () => {},
  };
  const step = wf('refactor').steps.find((x) => x.id === 'push_main');
  const out = await WorkflowRun.prototype.runPushBaseStep.call(s, step);
  return { out, asked };
}

test('#690 refactor push_main: "no" keeps the merge local and closes no issue; "yes" pushes, then closes it', async () => {
  const kept = await pushMain('no');
  assert.equal(kept.asked.push, 0, 'nothing pushed');
  assert.equal(kept.asked.close, null, 'no issue closed while the change is only local');
  assert.equal(kept.out.pushed, false);
  const pushed = await pushMain('yes');
  assert.equal(pushed.asked.push, 1, 'the local base pushed');
  assert.deepEqual(pushed.asked.close, [60], 'the issue a pushed commit closes');
});

// `npm run check`'s workflows rule on a scratch root holding only workflows/<name>.yaml (typecheck skipped: slow and
// unrelated); only the lines naming the file count
async function checkFindings(t, name, yamlText) {
  const { RULES, runChecks } = require('../../../../scripts/check.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refactor-push-690-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  fs.mkdirSync(path.join(dir, 'workflows'));
  fs.writeFileSync(path.join(dir, 'workflows', name), yamlText);
  return (await runChecks(dir, RULES.filter(([rule]) => rule === 'workflows'))).filter((l) => l.includes(name));
}

// A code workflow with a Local mode: a developer step whose Local way merges into the local base, then `landing`
function localWorkflow(landing) {
  return `inputs:
  project_path:
    type: string
    default: ""
  mode:
    type: string
    enum: [local, remote, fork]
    default: local
  push_after_merge:
    type: string
    enum: ["yes", "no"]
    default: "no"
orchestrator:
  worktree:
    repo: "{{ inputs.project_path }}"
    base: main
agents:
  dev:
    provider: mock
steps:
  - id: develop
    agent: dev
    prompt: "Change it."
    output_schema:
      type: object
      required: [summary]
      properties:
        summary: { type: string }
    transitions:
      - when: "true"
        merge: local
        goto: ${landing}
${landing === 'push_main' ? `  - id: push_main
    type: push_base
    push: "{{ inputs.push_after_merge }}"
    transitions:
      - goto: end
` : ''}`;
}

test('#690 npm run check flags a Local code workflow whose local merge never reaches push_main', async (t) => {
  const lines = await checkFindings(t, 'no-push.yaml', localWorkflow('end'));
  assert.ok(lines.some((l) => /push_main/.test(l)), `a finding naming no-push.yaml and push_main: ${JSON.stringify(lines)}`);
});

test('#690 npm run check has no finding for a Local code workflow that lands through push_main', async (t) => {
  assert.deepEqual(await checkFindings(t, 'pushes.yaml', localWorkflow('push_main')), []);
});

test('#690 every bundled workflow with a Local mode lands through push_main (perf.yaml had the same gap)', () => {
  const { checkLocalPush } = require('../../../../scripts/workflow-push-rule');
  const files = fs.readdirSync(path.join(root, 'workflows')).filter((f) => f.endsWith('.yaml'));
  const findings = files.flatMap((f) => checkLocalPush(load().loadWorkflow(path.join(root, 'workflows', f))).map((m) => `${f}: ${m}`));
  assert.deepEqual(findings, []);
});
