// #938 the screen issues filed from a signed plan link the mockups their requirements cite: the Documents channels with a
// real mock WorkflowRun, an isolated local backlog and the documents committed in a folder without a remote, or with one (a
// local folder git reads in place of the platform's address). The model's answer is the one of the reported run: a bare
// file name (R2), "names no image" (R11) and nothing at all (R31).
require('../../domains/run').useRunComposition();
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');
const { setTimeout: delay } = require('node:timers/promises');
const { readLocalIssues } = require('../../domains/backlog/local-backlog');
const { layout } = require('../../domains/workspace');
const { issueMockups } = require('../../engine/ui-review-checks');
const { methods } = require('../../engine/run/issue-preconditions');
const { WorkflowRun } = require('../../engine/workflow');
const docs = require('../../fronts/plan/channels/docs');
const { citations, readMockups } = require('../../fronts/plan/domains/plan-issue-mockups');
const { gitOut } = require('../../service/common');
const { repoFromTemplate } = require('../helpers/git-fixture');

const PROJECT = 'accounts';
const ITEM = 'accounts-screens';
const FOLDER = `docs/work/${ITEM}`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const SPEC = [
  '## Requirements',
  '**R1. Account data.** The service lists the accounts.',
  '**R2. Account list.** The list follows [Normal-contas-desktop.png].',
  '**R11. Account details.** The details open from the list of `Normal-contas-desktop.png`.',
  '**R31. Exclusive account.** The menu follows [Exclusiva-menu.png](images/Exclusiva-menu.png).',
].join('\n\n');

const issue = (key, requirement, said) => ({
  key, title: `Deliver ${key}`, complexity: 2, impact: 3, labels: ['enhancement'], requirements: [requirement], depends_on: [],
  expected_files: [{ path: `src/${key}.js`, certainty: 'certain' }],
  body: `${requirement}. ${said}\n\n## Expected files\n\n## Tasks\n\n- [ ] Verify ${key}.`,
});
const answer = (differences = {}) => ({
  stages: [{ phase: 'surfaces', name: 'Account screens', issues: [
    issue('data', 'R1', 'People get their accounts.'),
    issue('list', 'R2', 'The list follows the mockup `Normal-contas-desktop.png`.'),
    issue('details', 'R11', 'R11 names no image.'),
    { ...issue('menu', 'R31', 'People choose the exclusive account.'), ...differences },
  ] }],
  questions: [],
});

const commitAll = (folder, message) => {
  assert.notEqual(gitOut(folder, ['add', '-A']), null);
  assert.notEqual(gitOut(folder, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', message]), null);
  return gitOut(folder, ['rev-parse', 'HEAD']);
};

// an origin at `url`, read from a local folder, that has what the folder has now
function publish(t, folder, url) {
  const origin = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-mockups-938-origin-'));
  t.after(() => fs.rmSync(origin, { recursive: true, force: true, maxRetries: 5 }));
  for (const args of [['init', '-q', '--bare', origin], ['remote', 'add', 'origin', url], ['config', `url.${pathToFileURL(origin).href}.insteadOf`, url], ['push', '-q', 'origin', 'HEAD:main'], ['fetch', '-q', 'origin'], ['remote', 'set-head', 'origin', 'main']]) {
    assert.notEqual(gitOut(folder, args), null, args.join(' '));
  }
}

function setup(t, { images, spec = SPEC, answers = [answer()] }) {
  const env = { CRAFTORIO_SIMULATION_ONLY: '1', CRAFTORIO_MOCK_DELAY_SCALE: '0.01' };
  for (const [name, value] of Object.entries(env)) {
    const before = process.env[name];
    process.env[name] = value;
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-mockups-938-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const ws = layout(root);
  const folder = repoFromTemplate(t);
  for (const dir of [ws.projects, ws.runs, ws.skills]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(ws.projects, `${PROJECT}.json`), JSON.stringify({ name: 'Accounts', folder, runDefaults: { base_branch: 'main' } }));
  const itemDir = path.join(folder, ...FOLDER.split('/'));
  fs.mkdirSync(path.join(itemDir, 'images'), { recursive: true });
  for (const name of images) fs.writeFileSync(path.join(itemDir, 'images', name), PNG);
  const documents = { intent: '## Problem\n\nPeople cannot see their accounts.', spec, plan: '## Order of work\n\n1. Add the account screens.' };
  for (const [doc, body] of Object.entries(documents)) {
    fs.writeFileSync(path.join(itemDir, `${doc}.md`), `---\ntitle: Accounts\nstatus: ${doc === 'spec' ? 'signed off' : 'accepted'}\n---\n\n# Accounts\n\n${body}\n`);
  }
  commitAll(folder, 'Sign the documents');
  const active = new Map();
  const starts = [];
  const ctx = {
    ws, active, events: new EventEmitter(), runSlots: () => ({ max: 4 }),
    startWorkflowRun: async ({ file, inputs, mock, projectId, onFinished }) => {
      starts.push(inputs);
      const run = new WorkflowRun({ file, inputs, mock, runsDir: ws.runs, skillsDirs: [ws.skills], projectId, mockSequences: { answers: { plan_to_issues: answers } } });
      active.set(run.runId, run);
      run.on('event', (event) => { if (event.type === 'workflow.finished') { active.delete(run.runId); onFinished(event); } });
      void run.start();
      return { runId: run.runId };
    },
  };
  const channels = docs(ctx);
  const call = (name) => channels.find((entry) => entry.channel === name).fn({ projectId: PROJECT, item: ITEM });
  const file = async () => {
    call('docs:refine-plan-issues');
    for (let remaining = 400; remaining > 0; remaining -= 1) {
      const state = call('docs:plan-issue-progress');
      if (['done', 'fallback', 'conflict', 'error'].includes(state?.state)) return state;
      await delay(15);
    }
    return assert.fail(`Issue creation did not settle: ${JSON.stringify(call('docs:plan-issue-progress'))}`);
  };
  const local = () => readLocalIssues(ws.backlog, PROJECT) || [];
  const bodyOf = (key) => local().find((entry) => entry.title === `Deliver ${key}`).body;
  return { file, folder, itemDir, starts, local, bodyOf };
}

test('#938 each screen issue links the mockups its requirements cite, also the ones the model left out', async (t) => {
  const service = setup(t, { images: ['Normal-contas-desktop.png', 'Exclusiva-menu.png'] });
  const state = await service.file();
  assert.equal(state.state, 'done', state.error);
  const commit = gitOut(service.folder, ['rev-parse', 'HEAD']);
  const linked = (name) => [{ file: name, ref: `${FOLDER}/images/${name}?at=${commit}` }];
  const mockups = Object.fromEntries(service.local().filter((entry) => entry.title.startsWith('Deliver '))
    .map((entry) => [entry.title.replace('Deliver ', ''), issueMockups(entry.body)]));
  assert.deepEqual(mockups, {
    data: [],
    list: linked('Normal-contas-desktop.png'),
    details: linked('Normal-contas-desktop.png'),
    menu: linked('Exclusiva-menu.png'),
  });
});

test('#938 a cited mockup that is missing stops before the model turn and names the requirement and the file', async (t) => {
  const service = setup(t, { images: ['Normal-contas-desktop.png'] });
  const state = await service.file();
  assert.equal(state.state, 'error');
  assert.match(state.error, /R31[\s\S]*Exclusiva-menu\.png/);
  assert.equal(service.starts.length, 0);
  assert.deepEqual(service.local(), []);
});

const BOTH = ['Normal-contas-desktop.png', 'Exclusiva-menu.png'];
const GITHUB = 'https://github.com/acme/team-docs.git';

test('#938 with a remote, the links are pages of the documents repository at the published commit', async (t) => {
  const service = setup(t, { images: BOTH });
  publish(t, service.folder, GITHUB);
  const published = gitOut(service.folder, ['rev-parse', 'HEAD']);
  fs.writeFileSync(path.join(service.folder, 'draft.md'), 'A local draft.');
  commitAll(service.folder, 'Not published yet');
  const state = await service.file();
  assert.equal(state.state, 'done', state.error);
  const body = service.bodyOf('menu');
  assert.deepEqual(issueMockups(body), [{ file: 'Exclusiva-menu.png', ref: `https://github.com/acme/team-docs/blob/${published}/${FOLDER}/images/Exclusiva-menu.png?raw=true` }]);
  assert.ok(body.indexOf('## Mockups') < body.indexOf('## Expected files'), 'in the part a refresh keeps');
  assert.ok(!body.includes(service.folder), 'no path of this computer');
});

test('#938 an image only this computer has stops the filing, and Create issues goes on once it is published', async (t) => {
  const service = setup(t, { images: ['Normal-contas-desktop.png'] });
  publish(t, service.folder, GITHUB);
  fs.writeFileSync(path.join(service.itemDir, 'images', 'Exclusiva-menu.png'), PNG);
  assert.match((await service.file()).error, /R31: Exclusiva-menu\.png, [^;]*only on this computer/);
  commitAll(service.folder, 'Add the menu');
  const local = await service.file();
  assert.equal(local.state, 'error');
  assert.match(local.error, /only on this computer/);
  assert.deepEqual([service.starts.length, service.local()], [0, []]);
  assert.notEqual(gitOut(service.folder, ['push', '-q', 'origin', 'HEAD:main']), null);
  assert.equal((await service.file()).state, 'done');
});

test('#938 a retry reads the spec as it is now and files each issue once', async (t) => {
  const service = setup(t, { images: ['Normal-contas-desktop.png'] });
  assert.equal((await service.file()).state, 'error');
  const spec = path.join(service.itemDir, 'spec.md');
  fs.writeFileSync(spec, fs.readFileSync(spec, 'utf8').replace('[Exclusiva-menu.png](images/Exclusiva-menu.png)', '[Normal-contas-desktop.png]'));
  commitAll(service.folder, 'Cite the image that exists');
  const state = await service.file();
  assert.equal(state.state, 'done', state.error);
  assert.deepEqual(issueMockups(service.bodyOf('menu')).map((m) => m.file), ['Normal-contas-desktop.png']);
  assert.deepEqual(service.local().map((entry) => entry.title).filter((title) => title.startsWith('Deliver ')).sort(), ['Deliver data', 'Deliver details', 'Deliver list', 'Deliver menu']);
});

test('#938 a signed decision that differs from an image is under its link; one no document has is only a suggestion', async (t) => {
  const spec = `${SPEC}\n\n## Decisions\n\n**D4.** The menu opens on the right.`;
  const difference = { image: 'Exclusiva-menu.png', difference: 'The menu is on the right', document: 'spec', decision: 'D4' };
  const answers = [answer({ mockup_differences: [difference, { ...difference, difference: 'The icon is blue', decision: 'D9' }] })];
  const service = setup(t, { images: BOTH, spec, answers });
  const state = await service.file();
  assert.equal(state.state, 'done', state.error);
  const body = service.bodyOf('menu');
  assert.match(body, /^- \[Exclusiva-menu\.png\]\([^)]+\) \(R31\)\n {2}- Differs from the image: The menu is on the right\. Follow the signed decision in spec\.md: "D4"\.$/m);
  assert.doesNotMatch(body, /blue/);
  assert.deepEqual(state.record.result.suggestions, ['Exclusiva-menu.png: The icon is blue']);
});

test('#938 a spec without images files its issues with no section and no check', async (t) => {
  const service = setup(t, { images: [], spec: '## Requirements\n\n**R1. Data.** One.\n\n**R2. List.** Two.\n\n**R11. Details.** Three.\n\n**R31. Menu.** Four.' });
  const state = await service.file();
  assert.equal(state.state, 'done', state.error);
  for (const entry of service.local()) assert.doesNotMatch(entry.body, /## Mockups|\?at=/);
});

test('#938 what the requirements cite: links, names and lists, never examples, outside pages or new files', () => {
  const cited = (text) => citations(`# Spec\n\n![cover.png](cover.png)\n\n## Requirements\n\n**R1. One.** ${text}\n\n## Design\n\n[late.png]`, ['Tela de login.png']).map((c) => c.target);
  assert.deepEqual(cited('Follows [a.png, b.png] and `c.webp`.'), ['a.png', 'b.png', 'c.webp']);
  assert.deepEqual(cited('See [the menu](images/a%20b.png "Menu"), <img src="images/c.png" alt="d.png"> and [x][ref].\n\n[ref]: images/e.png'), ['images/a%20b.png', 'images/e.png', 'images/c.png']);
  assert.deepEqual(cited('Follows images/a.png and Tela de login.png.'), ['images/a.png', 'Tela de login.png']);
  assert.deepEqual(cited('[guide](https://example.com/guide.html), `<name>.png`, *-dark.png, app/logo.png, `export.png` (new)'), []);
  assert.deepEqual(cited('One.\n\n```\n![a.png](a.png)\n```\n\n<!-- [b.png](b.png) -->'), []);
  assert.deepEqual(citations('## Requisitos\n\n- **R2. Dois.** [a.png]\n\n### Telas\n\n[b.png]').map((c) => [c.requirement, c.target]), [['R2', 'a.png'], ['', 'b.png']]);
});

test('#938 each image says what is wrong with it, and an outside image keeps its link unless it has a key', async (t) => {
  const service = setup(t, { images: BOTH });
  const read = (text) => readMockups({ spec: `## Requirements\n\n**R1. One.** ${text}`, itemDir: FOLDER, repo: service.folder });
  fs.writeFileSync(path.join(service.itemDir, 'images', 'empty.png'), '');
  fs.writeFileSync(path.join(service.itemDir, 'images', 'text.png'), 'text');
  fs.writeFileSync(path.join(service.itemDir, 'images', 'new.png'), PNG);
  const { images, problems } = await read('[empty.png, text.png, new.png, gone.png] ![far](https://cdn.example.com/far.png) ![key](https://cdn.example.com/key.png?token=abc) [up](../../../../up.png)');
  assert.deepEqual(problems.map((p) => [p.image, p.reason]).sort(), [['empty.png', 'empty'], ['gone.png', 'missing'], ['key.png', 'credentials'], ['new.png', 'uncommitted'], ['text.png', 'not_image'], ['up.png', 'missing']]);
  assert.deepEqual(images.map((i) => i.url), ['https://cdn.example.com/far.png']);
  fs.appendFileSync(path.join(service.itemDir, 'images', BOTH[0]), 'edited');
  assert.deepEqual((await read(`[${BOTH[0]}]`)).problems.map((p) => p.reason), ['uncommitted'], 'the link would show another image');
});

test('#938 the run of a filed issue opens its mockups with no gate, the same ones the spec cites', async (t) => {
  const difference = { image: 'Normal-contas-desktop.png', difference: 'The mockup shows no total', document: 'spec', decision: 'R2' };
  const answers = [answer()];
  answers[0].stages[0].issues[1].mockup_differences = [difference];
  const service = setup(t, { images: BOTH, answers });
  assert.equal((await service.file()).state, 'done');
  const body = service.bodyOf('list');
  const run = { ...methods, issues: [{ number: 1, body }], inputs: { task: '', repo_path: service.folder }, ctx: {}, wf: { orchestrator: {} }, emitEvent: () => {},
    requestApproval: async (request) => assert.fail(request.message), runDir: fs.mkdtempSync(path.join(os.tmpdir(), 'plan-mockups-938-run-')) };
  t.after(() => fs.rmSync(run.runDir, { recursive: true, force: true }));
  assert.equal(await run.checkIssueContract(), null);
  assert.deepEqual(run.ctx.issue_mockups.map((m) => m.file), ['Normal-contas-desktop.png']);
  assert.ok(fs.readFileSync(run.ctx.issue_mockups[0].path).equals(PNG));
});
