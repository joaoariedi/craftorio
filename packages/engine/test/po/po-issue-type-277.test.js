// #277: an issue's intent (`type:<t>`, packages/shared/issue-types.js) chosen when the Product Owner registers
// (triages) an issue with the owner, and written as a label when the owner files it. Acceptance tests written
// before the code. Seams: po-draft-command.js draftCommand (gh/glab faked at the `exec` boundary, as
// apps/desktop/test/po/product-owner.test.js fakes it for fileDraft), productOwner.normalizeIssueAnswer, and
// productOwner.ask in mode 'issue' with the model stubbed at providers.runTurn (as
// product-owner-chosen-inputs-785.test.js does). Contract the developer provides (chosen here):
// - the issue answer's draft (ISSUE_SCHEMA) may carry `type` (one of the 11 ids) and `type_reason` (one line),
//   beside its impact/complexity/kind/area labels; the turn's prompt names the 11 types;
// - normalizeIssueAnswer keeps them on the draft as `type` and `typeReason`; an unknown type is dropped (no
//   `type`, no `typeReason`); a draft whose labels already hold a `type:<t>` label keeps that type (the label
//   wins over the proposal);
// - draftCommand('create') with `issue.draft.type`: label `type:<t>` is created on GitHub when the repository
//   lacks it (issues.js ensureLabel), never re-created when present, and the new issue carries it; on GitLab
//   (glab creates a missing label itself) the issue carries it; a preview calls nothing.
process.env.CRAFTORIO_MOCK_DELAY_SCALE ??= '0.05';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const TYPES = ['feat', 'fix', 'perf', 'refactor', 'style', 'test', 'docs', 'build', 'ci', 'chore', 'revert'];
const GITHUB = 'https://github.com/example/repo';
const GITLAB = 'https://gitlab.com/example/repo';

function tmp(t, prefix = 'po-277-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

// gh / glab at the system boundary: `labels` the repository's label names; every call recorded as one string
function fakeCli(labels, { refuseLabelCreate = false } = {}) {
  const calls = [];
  const exec = async (cli, args) => {
    calls.push(`${cli} ${args.join(' ')}`);
    if (refuseLabelCreate && args[0] === 'label' && args[1] === 'create') throw new Error('HTTP 403: Resource not accessible by integration');
    if (args[0] === 'label' && args[1] === 'list') return JSON.stringify(labels.map((name) => ({ name })));
    if (args[0] === 'issue' && args[1] === 'create') return `${GITHUB}/issues/42\n`;
    return '';
  };
  return { exec, calls };
}

const draft = (extra = {}) => ({ title: 'Cache the city layout', body: '## Tasks\n- [ ] Opens in under a second', labels: ['impact:3'], related: [], ...extra });

async function createCommand(t, { platform = 'github', repo = GITHUB, labels = [], preview = false, issueDraft = draft({ type: 'perf' }), refuseLabelCreate = false } = {}) {
  const { draftCommand } = require('../../domains/po/po-draft-command');
  const cli = fakeCli(labels, { refuseLabelCreate });
  const dir = tmp(t);
  const out = await draftCommand({
    action: 'create', issue: { draft: issueDraft }, preview, platform, repo, backlogDir: dir, projectId: 'demo', dir, stamp: '20261205-1200', issuesLanguage: null, exec: cli.exec,
  });
  return { out, calls: cli.calls };
}

// the labels a create command passes (gh: one --label per label; glab: one comma-joined --label)
const labelsOf = (command) => command.args.flatMap((a, i) => (command.args[i - 1] === '--label' ? String(a).split(',') : []));

// ---- filing: the type becomes a label -------------------------------------------------------------

test('#277 GitHub, the repository lacks type:perf: filing a perf draft creates the label once, then the issue carries it', async (t) => {
  // #580: a repository that already uses `type:` labels (here type:fix)
  const { out, calls } = await createCommand(t, { labels: ['impact:3', 'bug', 'type:fix'] });
  assert.deepEqual(calls.filter((c) => /^gh label create type:perf\b/.test(c)).length, 1);
  assert.equal(labelsOf(out.command).includes('type:perf'), true);
});

test('#277 GitHub, the repository has type:perf already: the label is not created again, the issue still carries it', async (t) => {
  const { out, calls } = await createCommand(t, { labels: ['impact:3', 'type:perf'] });
  assert.deepEqual(calls.filter((c) => /^gh label create/.test(c)), []);
  assert.deepEqual([labelsOf(out.command).includes('type:perf'), out.skippedLabels.includes('type:perf')], [true, false]);
});

test('#580 GitHub, the repository uses no type: label: the draft is filed without type:perf and no label is created', async (t) => {
  const { out, calls } = await createCommand(t, { labels: ['impact:3', 'bug'] });
  assert.deepEqual(calls.filter((c) => /^gh label create/.test(c)), []);
  assert.deepEqual([labelsOf(out.command), out.skippedLabels], [['impact:3'], []]);
});

test('#277 GitHub refuses to create type:perf (no right to add labels): the issue is still filed, the type label skipped', async (t) => {
  const { out } = await createCommand(t, { labels: ['impact:3', 'type:fix'], refuseLabelCreate: true });
  assert.deepEqual([out.command.cli, labelsOf(out.command), out.skippedLabels], ['gh', ['impact:3'], ['type:perf']]);
});

test('#277 GitLab: the new issue carries type:perf (glab creates a missing label itself)', async (t) => {
  const { out } = await createCommand(t, { platform: 'gitlab', repo: GITLAB });
  assert.deepEqual([out.command.cli, labelsOf(out.command).includes('type:perf')], ['glab', true]);
});

test('#277 a preview of a typed draft calls neither gh nor glab (no label created)', async (t) => {
  const { calls } = await createCommand(t, { preview: true });
  assert.deepEqual(calls, []);
});

// ---- triage: the Product Owner proposes the type --------------------------------------------------

const rawAnswer = (draftExtra = {}) => ({
  reply: 'Here is the draft.', questions: [], draft: draft(draftExtra), duplicates: [], existing_issue: 0, addition: '', assumptions: [],
});

test('#277 normalizeIssueAnswer keeps the proposed type and its one-line reason on the draft', () => {
  const productOwner = require('../../domains/po/product-owner');
  const out = productOwner.normalizeIssueAnswer(rawAnswer({ type: 'perf', type_reason: 'Makes the city open faster, measured.' }), { issues: [] });
  assert.deepEqual([out.draft.type, out.draft.typeReason], ['perf', 'Makes the city open faster, measured.']);
});

test('#277 normalizeIssueAnswer drops an unknown type and its reason', () => {
  const productOwner = require('../../domains/po/product-owner');
  const out = productOwner.normalizeIssueAnswer(rawAnswer({ type: 'feature', type_reason: 'New behaviour.' }), { issues: [] });
  assert.deepEqual([out.draft.type ?? null, out.draft.typeReason ?? null, out.draft.title], [null, null, 'Cache the city layout']);
});

test('#277 a draft that already carries a type:* label keeps that type, not a different proposal', () => {
  const productOwner = require('../../domains/po/product-owner');
  const out = productOwner.normalizeIssueAnswer(rawAnswer({ labels: ['impact:2', 'type:docs'], type: 'feat', type_reason: 'New page.' }), { issues: [] });
  assert.equal(out.draft.type, 'docs');
});

// the model's turn stubbed at the system boundary (providers.runTurn)
function stubModel(t, answer) {
  const providers = require('../../engine/providers');
  const original = providers.runTurn;
  t.after(() => { providers.runTurn = original; });
  const turns = [];
  providers.runTurn = async ({ prompt, hint }) => {
    turns.push({ prompt, schema: hint?.schema });
    return { text: `\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``, costUsd: 0, usage: {} };
  };
  return turns;
}
const askOptions = (t, extra = {}) => ({
  backlogDir: tmp(t), runsDir: tmp(t), folder: tmp(t), projectId: 'demo', data: { projectId: 'demo', issues: [] }, activeRuns: [], runs: [], workflows: [],
  skillsDirs: [path.join(ROOT, 'skills')], resolveCommand: () => 'claude', agent: { model: 'claude-opus-5-5', effort: 'high' }, mock: false, ...extra,
});

test('#277 registering an issue: the turn\'s prompt names the 11 types and its schema lets the draft carry type and type_reason', async (t) => {
  const productOwner = require('../../domains/po/product-owner');
  const turns = stubModel(t, rawAnswer({ type: 'perf', type_reason: 'Makes the city open faster, measured.' }));
  await productOwner.ask(askOptions(t, { question: 'The city takes five seconds to open', mode: 'issue' }));
  const { prompt, schema } = turns[0];
  assert.deepEqual(TYPES.filter((ty) => !new RegExp(`\\b${ty}\\b`).test(prompt)), []);
  assert.equal(/type:/.test(prompt), true);
  const props = schema?.properties?.draft?.properties || {};
  assert.deepEqual(['type' in props, 'type_reason' in props], [true, true]);
});

test('#277 registering an issue: the recorded draft carries the model\'s type and reason', async (t) => {
  const productOwner = require('../../domains/po/product-owner');
  stubModel(t, rawAnswer({ type: 'perf', type_reason: 'Makes the city open faster, measured.' }));
  const { message } = await productOwner.ask(askOptions(t, { question: 'The city takes five seconds to open', mode: 'issue' }));
  assert.deepEqual([message.mode, message.issue?.draft?.type, message.issue?.draft?.typeReason], ['issue', 'perf', 'Makes the city open faster, measured.']);
});
