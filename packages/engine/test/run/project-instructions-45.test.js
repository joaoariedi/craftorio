// #45, internals of packages/engine/engine/project-instructions.js (what counts as an import, what is
// refused, where an agent has a repository) and the Claude adapter's flag; and one run whose worktree
// starts from the pushed base, with the workflow's own appended system prompt and a simulation.
// The behaviour of a run is in claude-project-instructions.test.js. No model call.
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const capabilities = require('../../engine/capabilities');
const { composeInstructions, instructionsRoot } = require('../../engine/project-instructions');
const { WorkflowRun } = require('../../engine/workflow');
const { simInputs } = require('../helpers/sim-inputs');
const { commit, fixture, scratch } = require('../worktree-helpers');

const FAKE = path.join(__dirname, '..', 'fixtures', 'fake-claude-instructions.js').replace(/\\/g, '/');

function repository(t, files) {
  const root = path.join(scratch(t, 'canonical'), 'repo');
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}

test('#45 an import in code or in an HTML comment is text; one in a sentence is followed', (t) => {
  const root = repository(t, {
    'CLAUDE.md': 'Read @docs/a.md, then\n```\n@docs/fenced.md\n```\nuse `@docs/inline.md` <!-- @docs/comment.md -->\n~~~sh\n@docs/fenced.md\n~~~\nsee (me@docs/mail.md) and @docs/b.md.\n',
    ...Object.fromEntries(['a', 'b', 'comment', 'fenced', 'inline', 'mail'].map((n) => [`docs/${n}.md`, `TEXT-${n}\n`])),
  });
  assert.deepEqual(composeInstructions(root).files, ['CLAUDE.md', 'docs/a.md', 'docs/b.md']);
});

test('#45 a hostile file (long runs of backticks, unclosed fences and comments) is scanned in linear time', { timeout: 20000 }, (t) => {
  const root = repository(t, { 'CLAUDE.md': `${'`'.repeat(300000)}\n${'<!--'.repeat(50000)}-->\n@a.md\n@${'.'.repeat(300000)}x\n${'~~~'.repeat(100000)}`, 'a.md': 'A\n' });
  assert.deepEqual(composeInstructions(root).files, ['CLAUDE.md']); // the opening run of backticks is an unclosed fence
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), `x ${'`'.repeat(300000)}\n@a.md\n@${'.'.repeat(300000)}x\n`);
  assert.deepEqual(composeInstructions(root).files, ['CLAUDE.md', 'a.md']);
});

test('#45 an absolute import inside the repository is followed; .git, a folder, a binary and a missing file are not', (t) => {
  const root = repository(t, { 'docs/in.md': 'IN\n', '.git/config': 'SECRET\n', 'data.bin': 'a\0b' });
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), `@${path.join(root, 'docs', 'in.md')}\n@.git/config\n@docs\n@data.bin\n@someone\n`);
  const r = composeInstructions(root);
  assert.deepEqual(r.files, ['CLAUDE.md', 'docs/in.md']);
  assert.deepEqual(r.refused, ['CLAUDE.md: @.git/config']);
  assert.equal(r.text.includes('SECRET'), false);
});

test('#45 the refused imports say which file asked for them', (t) => {
  const root = repository(t, { 'CLAUDE.md': '@docs/in.md\n@~/home.md\n', 'docs/in.md': '@../../above.md\n' });
  assert.deepEqual(composeInstructions(root).refused, ['docs/in.md: @../../above.md', 'CLAUDE.md: @~/home.md']);
});

test('#45 imports stop after five hops', (t) => {
  const root = repository(t, { 'CLAUDE.md': '@h1.md\n', ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`h${n}.md`, `@h${n + 1}.md\n`])) });
  assert.deepEqual(composeInstructions(root).files, ['CLAUDE.md', 'h1.md', 'h2.md', 'h3.md', 'h4.md', 'h5.md']);
});

test('#45 no instruction file: nothing composed', (t) => {
  assert.deepEqual(composeInstructions(repository(t, { 'a.txt': 'a' })), { files: [], text: '', refused: [] });
});

test('#45 the root is the repository folder that holds the agent\'s, and none in the run folder', (t) => {
  const root = repository(t, { 'pkg/a.txt': 'a', 'runs/r1/x': 'x' });
  const runDir = path.join(root, 'runs', 'r1');
  const where = { runDir, roots: [undefined, '', root] };
  assert.equal(instructionsRoot(path.join(root, 'pkg'), where), root);
  assert.equal(instructionsRoot(runDir, where), null);
  assert.equal(instructionsRoot(path.dirname(root), where), null);
});

test('#45 providerArgs: the flag only for an isolated Claude agent with a file, beside the empty setting sources', () => {
  const args = (type, o) => capabilities.providerArgs(type, o).args;
  const claude = args('claude-code', { instructionsFile: '/r/i.md' });
  assert.equal(claude[claude.indexOf('--append-system-prompt-file') + 1], '/r/i.md');
  assert.equal(claude[claude.indexOf('--setting-sources') + 1], '');
  for (const [type, o] of [['claude-code', {}], ['claude-code', { isolated: false, instructionsFile: '/r/i.md' }], ['codex-cli', { instructionsFile: '/r/i.md' }], ['grok-cli', { instructionsFile: '/r/i.md' }]]) {
    assert.equal(args(type, o).includes('--append-system-prompt-file'), false, `${type} ${JSON.stringify(o)}`);
  }
});

// One run in a worktree of the local base (or, worktree: false, in the project's folder), whose CLAUDE.md
// imports docs/rules.md; `onEvent(ev, f)` sees the run's events as they happen.
async function run(t, { agent = '', mock = false, session = 'ephemeral', steps = 1, worktree = true, inputs = () => ({}), workingDir = '{{ worktree_dir }}', resume = undefined, onEvent = () => {} } = {}) {
  const f = fixture(t, 'canonical');
  fs.mkdirSync(path.join(f.repo, 'docs'));
  commit(f.repo, 'docs/rules.md', 'MARK-RULES\n');
  commit(f.repo, 'CLAUDE.md', 'MARK-CLAUDE\n@docs/rules.md\n');
  fs.mkdirSync(path.join(f.repo, 'pkg'));
  commit(f.repo, 'pkg/CLAUDE.md', 'MARK-PKG\n');
  for (const k of ['CRAFTORIO_SIMULATION_ONLY', 'CRAFTORIO_WORKSPACE', 'CRAFTORIO_USER_DATA']) {
    const v = process.env[k];
    delete process.env[k];
    t.after(() => { if (v !== undefined) process.env[k] = v; });
  }
  const record = path.join(f.tmp, 'calls.jsonl').replace(/\\/g, '/');
  const file = path.join(f.tmp, 'wf.yaml');
  fs.writeFileSync(file, [
    'providers:',
    `  claude: { type: claude-code, command: node, args: ["${FAKE}", "--record", "${record}", "-p"], resume_args: ["--resume", "{{ session_id }}"] }`,
    'inputs:',
    '  repo_path: { type: string, default: "" }',
    '  project_path: { type: string, default: "" }',
    ...(worktree ? ['orchestrator:', '  worktree: { repo: "{{ inputs.repo_path }}", base: main, remote: false }'] : []),
    'agents:',
    `  dev: { provider: claude, model: fake, session: ${session}, working_dir: "${workingDir}", capabilities: { tools: [read] }${agent} }`,
    'steps:',
    ...Array.from({ length: steps }, (_, i) => `  - { id: work${i + 1}, agent: dev, prompt: "Do it." }`),
  ].join('\n'));
  const r = new WorkflowRun({ file, inputs: { repo_path: f.repo, ...inputs(f) }, mock, resume, runsDir: path.join(f.tmp, 'runs'), worktreesDir: mock ? undefined : f.worktrees, skillsDirs: [] });
  const events = [];
  r.on('event', (ev) => { events.push(ev); onEvent(ev, f); });
  await r.start();
  const finished = events.find((e) => e.type === 'workflow.finished');
  assert.equal(finished.status, 'success', finished.error);
  const calls = fs.existsSync(record) ? fs.readFileSync(record, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { calls, events, said: events.filter((e) => e.type === 'log' && e.kind === 'instructions'), closed: events.find((e) => e.type === 'session.closed' && e.session.agent === 'dev') };
}

test('#45 the composed file is in the run folder, and the log and the session record list its files', { timeout: 60000 }, async (t) => {
  const r = await run(t);
  assert.match(r.calls[0].system, /MARK-CLAUDE[\s\S]*MARK-RULES/);
  assert.deepEqual(r.said.map((e) => [e.level, e.files, e.refused]), [['info', ['CLAUDE.md', 'docs/rules.md'], []]]);
  assert.deepEqual(r.closed.session.instructions, ['CLAUDE.md', 'docs/rules.md']);
});

test('#45 the workflow\'s own appended system prompt stays the CLI\'s only one, and the log warns', { timeout: 60000 }, async (t) => {
  const r = await run(t, { agent: ', cli_args: ["--append-system-prompt", "OWN"]' });
  assert.equal(r.calls[0].system, 'OWN');
  assert.deepEqual(r.said.map((e) => [e.level, e.files]), [['warn', []]]);
  assert.deepEqual(r.closed.session.instructions, []);
});

test('#45 a simulated run composes nothing', { timeout: 60000 }, async (t) => {
  const r = await run(t, { mock: true });
  assert.deepEqual(r.said, []);
  assert.equal('instructions' in r.closed.session, false);
});

test('#45 a session keeps the instructions it started with, on every turn, when the files change in between', { timeout: 60000 }, async (t) => {
  let changed = 0;
  const r = await run(t, {
    session: 'persistent', steps: 2,
    onEvent: (ev, f) => {
      if (ev.type !== 'step.finished' || ev.step_id !== 'work1') return;
      fs.writeFileSync(path.join(f.worktrees, fs.readdirSync(f.worktrees)[0], 'CLAUDE.md'), 'MARK-CHANGED\n');
      changed++;
    },
  });
  assert.equal(changed, 1);
  assert.equal(r.calls.length, 2);
  assert.equal(!!r.calls[1].resumed, true, 'the second step resumes the session');
  assert.equal(r.calls[1].system, r.calls[0].system);
  assert.match(r.calls[1].system, /MARK-CLAUDE[\s\S]*MARK-RULES/);
  assert.equal(r.said.length, 1, 'said once per session');
});

test('#45 a resumed run that continues the agent\'s conversation passes the instructions again, and says so', { timeout: 60000 }, async (t) => {
  const r = await run(t, { session: 'persistent', resume: { runId: 'previous', fromStep: 'work1', steps: {}, sessions: { dev: '00000000-0000-4000-8000-000000000001' } } });
  assert.equal(r.calls[0].resumed, '00000000-0000-4000-8000-000000000001');
  assert.equal(r.calls[0].system.split('MARK-CLAUDE').length - 1, 1);
  assert.equal(r.calls[0].stdin.includes('MARK-CLAUDE'), false);
  assert.deepEqual(r.said.map((e) => e.files), [['CLAUDE.md', 'docs/rules.md']]);
});

test('#45 a run with no worktree: the instructions of the project folder the agent works in', { timeout: 60000 }, async (t) => {
  const r = await run(t, { worktree: false, workingDir: '{{ inputs.project_path }}', inputs: (f) => ({ repo_path: '', project_path: f.repo }) });
  assert.deepEqual(r.said.map((e) => e.files), [['CLAUDE.md', 'docs/rules.md']]);
  assert.match(r.calls[0].system, /MARK-CLAUDE[\s\S]*MARK-RULES/);
});

test('#45 a project in a subfolder of its repository: the worktree\'s root instructions, not the folder\'s', { timeout: 60000 }, async (t) => {
  const r = await run(t, { inputs: (f) => ({ repo_path: path.join(f.repo, 'pkg') }) });
  assert.equal(path.basename(r.calls[0].cwd), 'pkg', 'the agent works in the subfolder');
  assert.deepEqual(r.said.map((e) => e.files), [['CLAUDE.md', 'docs/rules.md']]);
  assert.equal(r.calls[0].system.includes('MARK-PKG'), false);
});

test('#45 a folder that no project root of the run holds: nothing, and the log says so', { timeout: 60000 }, async (t) => {
  const r = await run(t, { worktree: false, workingDir: '{{ inputs.project_path }}/..', inputs: (f) => ({ repo_path: '', project_path: f.repo }) });
  assert.equal(r.calls[0].system, '');
  assert.deepEqual(r.said.map((e) => [e.files, e.message.includes('none')]), [[[], true]]);
});

test('#45 a CLAUDE.md that links out of the repository counts as missing: AGENTS.md is used and the link reported', { skip: process.platform === 'win32' && 'symlinks need a privilege on Windows' }, (t) => {
  const root = repository(t, { 'AGENTS.md': 'AGENTS\n' });
  fs.writeFileSync(path.join(path.dirname(root), 'secret.md'), 'SECRET\n');
  fs.symlinkSync('../secret.md', path.join(root, 'CLAUDE.md'));
  const r = composeInstructions(root);
  assert.deepEqual([r.files, r.refused, r.text.includes('SECRET')], [['AGENTS.md'], ['CLAUDE.md'], false]);
});

// Exercise the session's instructions file and log without launching a provider or starting a run.
function instructionsSession(root, task, { simulated = false, inRunFolder = false, recover } = {}) {
  const file = path.join(path.dirname(root), 'session-workflow.yaml');
  fs.writeFileSync(file, [
    'inputs:',
    '  repo_path: { type: string }',
    '  task: { type: string }',
    'agents:',
    '  dev: { provider: mock }',
    'steps:',
    '  - { id: work, agent: dev, prompt: "Do it." }',
  ].join('\n'));
  const run = new WorkflowRun({
    file, runsDir: path.join(path.dirname(root), 'runs'), inputs: simInputs({ repo_path: root, task }),
    mock: simulated, machine: { simulated }, memoryGuard: null, recover,
  });
  const logs = [];
  run.on('event', (event) => { if (event.type === 'log' && event.kind === 'instructions') logs.push(event); });
  const agent = { working_dir: inRunFolder ? '' : '{{ inputs.repo_path }}' };
  const read = (session, options = {}) => {
    const file = run.sessionInstructions(session, agent, {
      providerType: 'claude-code', isolated: true, ownArgs: [], ...options,
    });
    return { file, text: file ? fs.readFileSync(file, 'utf8') : '' };
  };
  return { read, logs, run, runDir: run.runDir };
}

const session = (id = 'dev-1') => ({ id, agent: 'dev' });
const expectedFiles = (...files) => ['## Expected files', '', ...files.map((file) => `- ${file}`)].join('\n');

test('#726 crash recovery during the first turn reuses the instructions already sent', (t) => {
  const root = repository(t, { 'AGENTS.md': 'ROOT\n', 'pkg/AGENTS.md': 'ORIGINAL-GUIDANCE\n' });
  const task = expectedFiles('`pkg/new.js` (new)');
  const { read, run } = instructionsSession(root, task);
  const events = [];
  run.on('event', (event) => events.push(event));
  run.emitEvent('workflow.started');
  run.emitEvent('step.started', { step_id: 'work', visit: 1 });
  const first = run.openSession({ agent: 'dev', provider: 'claude-code', mode: 'persistent', stepId: 'work' });
  const original = read(first);
  run.emitEvent('session.message_sent', { session_id: first.id, step_id: 'work', turn: 1 });
  fs.writeFileSync(path.join(root, 'pkg/AGENTS.md'), 'CHANGED-GUIDANCE\n');

  const recovered = instructionsSession(root, task, { recover: { runId: run.runId, events } });
  const restored = recovered.run.sessions.get(first.id);
  assert.ok(restored);
  const result = recovered.read(restored);
  assert.match(original.text, /ORIGINAL-GUIDANCE/);
  assert.deepEqual(result, original);
  assert.equal(recovered.logs.length, 0);
});

test('#726 an import into a nested .git directory is refused and logged', (t) => {
  const root = repository(t, {
    'AGENTS.md': 'ROOT\n',
    'pkg/CLAUDE.md': 'PACKAGE-GUIDANCE\n@vendor/.git/private.md\n',
    'pkg/vendor/.git/private.md': 'NESTED-GIT-CONTENT\n',
  });
  const { read, logs } = instructionsSession(root, expectedFiles('`pkg/new.js`'));
  const { text } = read(session());
  assert.match(text, /PACKAGE-GUIDANCE/);
  assert.doesNotMatch(text, /NESTED-GIT-CONTENT/);
  assert.deepEqual(logs[0].refused, ['pkg/CLAUDE.md: @vendor/.git/private.md']);
});

test('#726 an isolated Claude session reads each expected folder once, root and ancestors first', (t) => {
  const root = repository(t, {
    'AGENTS.md': 'ROOT-RULES\n',
    'packages/AGENTS.md': 'PACKAGE-RULES\n',
    'packages/api/CLAUDE.md': 'API-RULES\n@policy.md\n',
    'packages/api/AGENTS.md': 'IGNORED-API-AGENTS\n',
    'packages/api/policy.md': 'IMPORTED-API-POLICY\n',
    'cli/AGENTS.md': 'CLI-RULES\n',
    'packages/unrelated/AGENTS.md': 'UNRELATED-RULES\n',
  });
  const task = [
    '## 1. #726 First', expectedFiles('`packages/api/new.js` (new)', '`packages/api/other.js`'),
    '## 2. #727 Second', expectedFiles('`cli/new.js` (new)'),
  ].join('\n\n');
  const { read, logs, runDir } = instructionsSession(root, task);
  const { file, text } = read(session());
  assert.equal(file, path.join(runDir, 'instructions', 'dev-1.md'));
  assert.match(text, /ROOT-RULES[\s\S]*PACKAGE-RULES[\s\S]*API-RULES[\s\S]*IMPORTED-API-POLICY/);
  assert.match(text, /ROOT-RULES[\s\S]*CLI-RULES[\s\S]*API-RULES/);
  assert.doesNotMatch(text, /IGNORED-API-AGENTS|UNRELATED-RULES/);
  assert.deepEqual(logs[0].files.slice().sort(), [
    'AGENTS.md', 'cli/AGENTS.md', 'packages/AGENTS.md', 'packages/api/CLAUDE.md', 'packages/api/policy.md',
  ]);
});

test('#726 nested CLAUDE imports stop after five hops', (t) => {
  const root = repository(t, {
    'AGENTS.md': 'ROOT\n',
    'pkg/CLAUDE.md': '@h1.md\n',
    ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`pkg/h${n}.md`, `HOP-${n}\n@h${n + 1}.md\n`])),
  });
  const { read } = instructionsSession(root, expectedFiles('`pkg/new.js`'));
  const { text } = read(session());
  assert.match(text, /HOP-5/);
  assert.doesNotMatch(text, /HOP-6/);
});

test('#726 instructions stay byte-identical during a session and are refreshed for another session', (t) => {
  const root = repository(t, { 'AGENTS.md': 'ROOT\n', 'pkg/AGENTS.md': 'OLD-NESTED\n' });
  const { read, logs } = instructionsSession(root, expectedFiles('`pkg/new.js` (new)'));
  const first = session();
  const original = read(first);
  fs.writeFileSync(path.join(root, 'pkg/AGENTS.md'), 'UPDATED-NESTED\n');
  assert.match(original.text, /OLD-NESTED/);
  assert.deepEqual(read(first), original);
  const rotated = read(session('dev-2'));
  assert.notEqual(rotated.file, original.file);
  assert.match(rotated.text, /UPDATED-NESTED/);
  assert.equal(logs.length, 2);
});

test('#726 nested symlinks outside the repository or into .git are refused and logged', {
  skip: process.platform === 'win32' && 'symlinks need a privilege on Windows',
}, (t) => {
  const root = repository(t, {
    'AGENTS.md': 'ROOT\n', 'pkg/AGENTS.md': 'SAFE-FALLBACK\n',
    'cli/CLAUDE.md': '@linked.md\n', '.git/private.md': 'PRIVATE-GIT-CONTENT\n',
  });
  fs.writeFileSync(path.join(path.dirname(root), 'outside.md'), 'PRIVATE-OUTSIDE-CONTENT\n');
  fs.symlinkSync('../../outside.md', path.join(root, 'pkg/CLAUDE.md'));
  fs.symlinkSync('../.git/private.md', path.join(root, 'cli/linked.md'));
  const { read, logs } = instructionsSession(root, expectedFiles('`pkg/new.js`', '`cli/new.js`'));
  const { text } = read(session());
  assert.doesNotMatch(text, /PRIVATE-(GIT|OUTSIDE)-CONTENT/);
  assert.match(text, /SAFE-FALLBACK/);
  assert.ok(logs[0].refused.some((entry) => entry.includes('pkg/CLAUDE.md')));
  assert.ok(logs[0].refused.some((entry) => entry.includes('cli/CLAUDE.md') && entry.includes('@linked.md')));
});

test('#726 the nested budget omits an oversized file whole and names it in the log', (t) => {
  const root = repository(t, {
    'AGENTS.md': 'ROOT\n', 'pkg/AGENTS.md': 'SMALL-GUIDANCE\n',
    'pkg/api/AGENTS.md': `BIG-BEGIN\n${'a'.repeat(1024 * 1024)}\nBIG-END\n`,
  });
  const { read, logs } = instructionsSession(root, expectedFiles('`pkg/api/new.js`'));
  const { text } = read(session());
  assert.match(text, /SMALL-GUIDANCE/);
  assert.equal(/BIG-BEGIN|BIG-END/.test(text), false);
  assert.match(logs[0].message, /left out: over the cap/i);
  assert.match(logs[0].message, /pkg\/api\/AGENTS\.md/);
});

test('#726 without Expected files Claude gets the same instructions and file list as before', (t) => {
  const root = repository(t, { 'AGENTS.md': 'ROOT\n', 'pkg/AGENTS.md': 'NESTED\n' });
  const { read, logs } = instructionsSession(root, 'Change `pkg/old.js`.');
  assert.equal(read(session()).text, composeInstructions(root).text);
  assert.deepEqual(logs[0].files, ['AGENTS.md']);
});

test('#726 Expected files leave other providers, simulations, the run folder and custom system prompts alone', (t) => {
  const root = repository(t, { 'AGENTS.md': 'ROOT\n', 'pkg/AGENTS.md': 'NESTED\n' });
  const task = expectedFiles('`pkg/new.js`');
  const { read } = instructionsSession(root, task);
  for (const options of [
    { providerType: 'codex-cli' }, { providerType: 'grok-cli' }, { isolated: false },
    { ownArgs: ['--append-system-prompt', 'Workflow instructions'] },
  ]) assert.equal(read(session(), options).file, null);
  assert.equal(instructionsSession(root, task, { simulated: true }).read(session()).file, null);
  assert.equal(instructionsSession(root, task, { inRunFolder: true }).read(session()).file, null);
});
