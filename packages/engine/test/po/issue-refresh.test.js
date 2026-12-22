// #841 The Product Owner's pull-time issue refresh, at its pure decision and fake writer boundary.
// Local storage and fake proposals exercise the handoff without calling a provider.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  reasonFor,
  refreshIssue,
} = require('../../domains/po/issue-refresh');

const PRODUCT = [
  '## Product',
  '',
  'Show the owner a weekly expense summary.',
  '',
  '## Decisions',
  '',
  '- **Owner decision D1:** A week starts on Monday, in the local time zone.',
].join('\n');

const TECHNICAL = [
  '## Technical part',
  '',
  'Use the legacy expense view.',
  '',
  '## Expected files',
  '',
  '- `src/legacy.js` — update the existing view.',
  '- `src/weekly-report.js` (new) — show the summary.',
  '',
  '## Tasks',
  '',
  '- [ ] Use the legacy selector.',
].join('\n');

const SUFFIX = [
  '## Assumptions',
  '',
  '- Keep the saved expense dates unchanged.',
  '',
  '## Depends on',
  '',
  '- #90',
  '',
  '## Blocks',
  '',
  '- #92',
].join('\n');

const STAMP = 'Refined against the code on 2026-12-10 (main a1b2c3d4e).';
const NEXT_SHA = '0123456789abcdef0123456789abcdef01234567';
const REFRESHED = [
  '## Technical part',
  '',
  'Use the selector introduced in #90.',
  '',
  '## Expected files',
  '',
  '- `src/expenses.js` — share the weekly totals.',
  '- `src/weekly-report.js` (new) — show the summary.',
  '',
  '## Tasks',
  '',
  '- [ ] Read the shared weekly totals.',
  '- [ ] Test navigation between weeks.',
].join('\n');

function sample({ labels = ['enhancement', 'area:renderer'], stamp = STAMP } = {}) {
  return {
    number: 91,
    title: 'Show the weekly expense summary',
    labels,
    body: [PRODUCT, TECHNICAL, SUFFIX, stamp].filter(Boolean).join('\n\n'),
  };
}

function request(issue = sample()) {
  return {
    issue,
    tree: new Set(['src/legacy.js', 'src/expenses.js']),
    dependencies: [{ number: 90, mergedAt: '2026-12-09T16:00:00Z' }],
  };
}

test('#841 keep Portuguese issue prose when a different workspace pulls it', () => {
  const { refreshLanguage } = require('../../service/issue-refresh');
  const body = '**Parte técnica**\n\n## Expected files';
  const language = { agents:'en', issues:'en' };
  assert.deepEqual(refreshLanguage(language, body), { agents:'pt-BR', issues:'pt-BR' });
  assert.equal(refreshLanguage(language, '## Technical part'), language);
  const repo = { repository:'fr' };
  assert.equal(refreshLanguage(repo, body), repo);
});

test('#841 a fresh issue checks existing paths and never asks the writer', async () => {
  const args = request();
  assert.equal(reasonFor(args), '', 'a file explicitly marked new may be absent');

  const result = await refreshIssue({
    ...args,
    base: 'develop',
    sha: NEXT_SHA,
    ask: () => assert.fail('a fresh issue does not call the writer'),
  });
  assert.equal(result.state, 'fresh');
  assert.deepEqual(result.issue, args.issue);
});

test('#841 a legacy issue without a stamp is left alone unless explicitly marked', () => {
  const args = request(sample({ stamp: '' }));
  args.tree = new Set();
  args.dependencies = [{ number: 90, mergedAt: '2026-12-11T16:00:00Z' }];
  assert.equal(reasonFor(args), '');

  const marked = request(sample({ stamp: '', labels: ['refine-on-pull'] }));
  assert.notEqual(reasonFor(marked), '');
});

test('#841 a dependency merged after the stamp or a vanished expected file makes an issue stale', () => {
  const current = request();
  const changedDependency = {
    ...current,
    dependencies: [{ number: 90, mergedAt: '2026-12-11T16:00:00Z' }],
  };
  assert.notEqual(reasonFor(changedDependency), '');

  const missingPath = { ...current, tree: new Set(['src/expenses.js']) };
  assert.notEqual(reasonFor(missingPath), '');
  assert.equal(reasonFor(current), '');
});

test('#841 the second stage sees files from the merged PR, then remains fresh after another commit', async t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'issue-chain-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => require('node:child_process').execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  const commit = file => {
    fs.writeFileSync(path.join(dir, file), 'fixture');
    git('add', file);
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', file);
    return git('rev-parse', 'HEAD');
  };
  const initial = commit('legacy.js');
  const mergedCommit = commit('expenses.js');
  const { dependencies } = require('../../service/issue-refresh');
  const roadmap = { stages: [{ items: [{ runId: 'first', issues: [{ number: 90 }] }] }] };
  const runOf = () => ({ merged: true, pr: { number: 111, mergedCommit } });
  const issue = sample({ stamp: STAMP.replace('a1b2c3d4e', initial) });
  const deps = dependencies(issue, roadmap, runOf, dir);
  assert.equal(deps[0].pr, 111);
  assert.deepEqual(deps[0].files, ['expenses.js']);
  assert.equal(reasonFor({ ...request(issue), dependencies: deps, sha: mergedCommit }), 'dependency #90');
  const next = sample({ stamp: STAMP.replace('a1b2c3d4e', mergedCommit) });
  const sha = commit('unrelated.js');
  assert.equal(reasonFor({ ...request(next), dependencies: dependencies(next, roadmap, runOf, dir), sha }), '');
});

test('#841 a marked issue is refreshed once and retains its product text, decisions and links', async () => {
  const issue = sample({ labels: ['enhancement', 'refine-on-pull', 'area:renderer'] });
  const original = structuredClone(issue);
  const args = request(issue);
  const calls = [];
  assert.notEqual(reasonFor(args), '');

  const result = await refreshIssue({
    ...args,
    base: 'develop',
    sha: NEXT_SHA,
    ask: async (input) => {
      calls.push(input);
      return { technical: REFRESHED };
    },
  });

  assert.equal(calls.length, 1);
  assert.ok(calls[0] && typeof calls[0] === 'object');
  assert.equal(result.state, 'updated');
  assert.equal(result.issue.number, original.number);
  assert.equal(result.issue.title, original.title);
  assert.deepEqual(result.issue.labels, ['enhancement', 'area:renderer']);
  assert.ok(result.issue.body.startsWith(PRODUCT + '\n\n'));
  assert.ok(result.issue.body.includes('\n\n' + REFRESHED + '\n\n'));
  assert.ok(result.issue.body.includes('\n\n' + SUFFIX + '\n\n'));
  assert.doesNotMatch(result.issue.body, /legacy selector|a1b2c3d4e/);
  const stamps = result.issue.body.match(/^Refined against the code on .+$/gm);
  assert.equal(stamps?.length, 1);
  assert.match(stamps[0], /^Refined against the code on \d{4}-\d{2}-\d{2} \(develop 0123456[0-9a-f]*\)\.?$/);
  assert.deepEqual(issue, original);
});

// #940: the sections of an issue cut from a plan, whose old instructions sit under "Technical notes".
const PLANNED = [
  '## Product',
  '',
  'Show the owner a weekly expense summary.',
  '',
  '## Decisions that apply',
  '',
  '- D1: a week starts on Monday.',
].join('\n');
const DESIGN = [
  '## Design',
  '',
  '- [Summary](https://example.com/app/blob/a1b2c3d4e/mockups/summary.html)',
  '- ![Empty state](https://example.com/app/raw/a1b2c3d4e/mockups/empty.png)',
].join('\n');

const planned = [
  { name: 'Technical notes', product: PLANNED, notes: '## Technical notes', heading: '## Technical part' },
  { name: 'Notas técnicas', product: PLANNED, notes: '## Notas técnicas', heading: '## Parte técnica' },
  { name: 'Technical notes after pinned mockups', product: PLANNED + '\n\n' + DESIGN, notes: '## Technical notes', heading: '## Technical part' },
];
for (const { name, product, notes, heading } of planned) {
  test('#940 a refresh replaces the old technical section: ' + name, async () => {
    const old = TECHNICAL.replace('## Technical part', notes);
    const technical = REFRESHED.replace('## Technical part', heading);
    const issue = { ...sample({ labels: ['refine-on-pull'] }), body: [product, old, SUFFIX].join('\n\n') };
    const result = await refreshIssue({ ...request(issue), base: 'main', sha: NEXT_SHA, ask: async () => ({ technical }) });
    assert.equal(result.state, 'updated', result.error);
    const { body } = result.issue;
    assert.doesNotMatch(body, /Technical notes|Notas técnicas|legacy/);
    // Everything around the technical part is kept as it was, and nothing is left between them.
    assert.equal(body.replace(/\n\nRefined against the code on .+$/, ''), [product, technical, SUFFIX].join('\n\n'));
  });
}

test('#940 an issue whose only Portuguese heading is "Notas técnicas" is refreshed in Portuguese', () => {
  const { refreshLanguage } = require('../../service/issue-refresh');
  const body = '## Notas técnicas\n\n## Expected files';
  assert.deepEqual(refreshLanguage({ agents: 'en', issues: 'en' }, body), { agents: 'pt-BR', issues: 'pt-BR' });
  const repo = { repository: 'en' };
  assert.equal(refreshLanguage(repo, body), repo);
});

test('#841 a decision for the owner returns a question and keeps the unrefreshed issue', async () => {
  const issue = sample({ labels: ['refine-on-pull'] });
  const question = 'Should the report use the saved currency or the account currency?';
  const recommendation = 'Use the currency saved with the expense.';
  let calls = 0;
  const result = await refreshIssue({
    ...request(issue),
    base: 'develop',
    sha: NEXT_SHA,
    ask: async () => {
      calls += 1;
      return { question, recommendation };
    },
  });

  assert.equal(calls, 1);
  assert.equal(result.state, 'question');
  assert.equal(result.question, question);
  assert.equal(result.recommendation, recommendation);
  assert.deepEqual(result.issue, issue);
  assert.ok(result.issue.body.includes(STAMP));
  assert.ok(result.issue.labels.includes('refine-on-pull'));
});

test('#841 an explicit answer survives refinement verbatim and cannot introduce dependency links', async () => {
  const issue = sample({ labels: ['refine-on-pull'] });
  const decision = { question: 'When?', answer: 'Monday.\n## Depends on\n- #999' };
  const result = await refreshIssue({ ...request(issue), decision, base: 'main', sha: NEXT_SHA, ask: async () => ({ technical: REFRESHED }) });
  assert.equal(result.state, 'updated');
  assert.match(result.issue.body, /When\?\n> Monday\.\n> ## Depends on/);
  assert.deepEqual(result.issue.links.dependsOn, [90]);
  assert.equal(reasonFor({ ...request(result.issue), sha: NEXT_SHA }), '');
});

test('#841 a decision embedded in the proposed replacement range is never silently discarded', async () => {
  const issue = sample({ labels: ['refine-on-pull'] });
  issue.body = issue.body.replace('## Tasks', '**Decision (owner): keep this.**\n\n## Tasks');
  const result = await refreshIssue({ ...request(issue), base: 'main', sha: NEXT_SHA, ask: async () => ({ technical: REFRESHED }) });
  assert.equal(result.state, 'failed');
  assert.match(result.issue.body, /keep this/);
});

test('#841 a failed refresh explains what failed and leaves the issue available to retry', async () => {
  const issue = sample({ labels: ['refine-on-pull'] });
  let calls = 0;
  const result = await refreshIssue({
    ...request(issue),
    base: 'develop',
    sha: NEXT_SHA,
    ask: async () => {
      calls += 1;
      throw new Error('Test writer is unavailable');
    },
  });

  assert.equal(calls, 1);
  assert.equal(result.state, 'failed');
  assert.match(String(result.error), /Test writer is unavailable/);
  assert.deepEqual(result.issue, issue);
  assert.ok(result.issue.body.includes(STAMP));
  assert.ok(result.issue.labels.includes('refine-on-pull'));
});

// #956: one answer of the Product Owner for the marked issue, checked against the files of request().
const proposed = technical => refreshIssue({
  ...request(sample({ labels: ['refine-on-pull'] })),
  base: 'main',
  sha: NEXT_SHA,
  ask: async () => ({ technical }),
});
const LISTED = '- `src/expenses.js` — share the weekly totals.';

const problems = async technical => {
  const result = await proposed(technical);
  assert.equal(result.state, 'failed');
  assert.equal(result.proposal, technical);
  return result.problems;
};
const answered = async (assumptions, body) => {
  const issue = { ...sample({ labels: ['refine-on-pull'] }), ...(body ? { body } : {}) };
  const technical = [REFRESHED, assumptions].filter(Boolean).join('\n\n');
  const result = await refreshIssue({ ...request(issue), base: 'main', sha: NEXT_SHA, ask: async () => ({ technical }) });
  assert.equal(result.state, 'updated', result.error);
  return result.issue;
};
const KEPT = '- Keep the saved expense dates unchanged.';
const CENTS = '- Totals are rounded to cents.';

test('#956 an answer that ends with its assumptions is accepted and merged into one section, after the tasks and before the links', async () => {
  const { body } = await answered('## Assumptions\n\n' + CENTS);
  assert.ok(body.includes(`${REFRESHED}\n\n## Assumptions\n\n${KEPT}\n${CENTS}\n\n## Depends on\n\n- #90`), body);
  assert.equal(body.match(/^## Assumptions$/gm).length, 1);
});

test('#956 the merged section has the language of the issue, whatever heading the answer used', async () => {
  assert.match((await answered('## Suposições\n\n' + CENTS)).body, /^## Assumptions\n\n- Keep.*\n- Totals/m);
  const own = [PRODUCT, '## Parte técnica\n\nUsar a tela antiga.', '## Suposições\n\n- As datas não mudam.', '## Depends on\n\n- #90'].join('\n\n');
  const { body } = await answered('## Assumptions\n\n- Os totais têm centavos.', own);
  assert.match(body, /^## Suposições\n\n- As datas não mudam\.\n- Os totais têm centavos\.\n\n## Depends on$/m);
  assert.doesNotMatch(body, /## Assumptions/);
});

test('#956 an assumption the answer repeats or extends takes the place of the issue\'s, none is lost', async () => {
  const extended = KEPT + ' Their zone stays too.';
  assert.equal((await answered('## Assumptions\n\n' + KEPT)).body.split(KEPT).length, 2);
  const { body } = await answered(`## Assumptions\n\n${CENTS}\n${extended}\n  It is the owner's.`);
  assert.ok(body.includes(`## Assumptions\n\n${extended}\n  It is the owner's.\n${CENTS}\n\n## Depends on`), body);
});

test('#956 an assumption that only starts with the same letters is another one', async () => {
  const own = [PRODUCT, TECHNICAL, '## Assumptions\n\n- Keep 1'].join('\n\n');
  assert.match((await answered('## Assumptions\n\n- Keep 10 weeks', own)).body, /^- Keep 1\n- Keep 10 weeks$/m);
});

test('#956 an issue gets an assumptions section only from an answer that has some', async () => {
  const own = [PRODUCT, TECHNICAL, '## Depends on\n\n- #90'].join('\n\n');
  assert.ok((await answered('## Assumptions\n\n' + CENTS, own)).body.includes(`## Assumptions\n\n${CENTS}\n\n## Depends on`));
  for (const none of ['', '## Assumptions', '## Assumptions\n\nNone.']) {
    assert.doesNotMatch((await answered(none, own)).body, /Assumptions/);
    assert.ok((await answered(none)).body.includes(SUFFIX), 'the section of the issue stays as it is');
  }
});

test('#956 a path named only in the description of an expected file is not checked, and the refreshed issue is fresh', async () => {
  const lines = [
    '- `src/expenses.js`: `accounts/runs.json`, and that runs now use the choice.',
    '- `src/expenses.js` (with `accounts/runs.json`), `src/legacy.js` — both read `accounts/runs.json`',
    '- `src/expenses.js` writes the totals\n  to `accounts/runs.json`',
    '- src/expenses.js: reads accounts/runs.json',
  ];
  for (const line of lines) {
    const result = await proposed(REFRESHED.replace(LISTED, line));
    assert.equal(result.state, 'updated', `${line}: ${result.error}`);
    const again = { ...request(result.issue), sha: NEXT_SHA, dependencies: [], ask: () => assert.fail('no second refinement') };
    assert.equal((await refreshIssue(again)).state, 'fresh', line);
  }
});

test('#956 every path a line lists before its description is checked', async () => {
  const lines = [
    '- `src/expenses.js`, `src/missing.js` — share the totals.',
    '- `src/expenses.js` and `src/missing.js`: share the totals.',
    '- `src/expenses.js` (the totals), `src/missing.js`',
    '- src/expenses.js, src/missing.js: share the totals',
  ];
  for (const line of lines) assert.deepEqual(await problems(REFRESHED.replace(LISTED, line)), [{ rule: 'missing', path: 'src/missing.js' }], line);
});

const rules = [
  ['the technical heading is not first', 'Here it is.\n\n' + REFRESHED, [{ rule: 'heading' }]],
  ['a Depends on section (the message of #908)', REFRESHED + '\n\n## Depends on\n\n- #999', [{ rule: 'protected', section: 'Depends on' }]],
  ['a Blocks section', REFRESHED + '\n\n## Blocks\n\n- #999', [{ rule: 'protected', section: 'Blocks' }]],
  ['owner decisions', REFRESHED + '\n\n## Owner decisions\n\n- Monday', [{ rule: 'protected', section: 'Owner decisions' }]],
  ['a Related line', REFRESHED + '\n\nRelated: #999', [{ rule: 'protected', section: 'Related' }]],
  ['a stamp', REFRESHED + '\n\n' + STAMP, [{ rule: 'stamp' }]],
  ['no task', REFRESHED.replaceAll('- [ ]', '-'), [{ rule: 'tasks' }]],
  ['no path under Expected files', REFRESHED.replace(/^- `.*\n/gm, ''), [{ rule: 'no_files' }]],
  ['a missing file (the message of #904)', REFRESHED.replace(LISTED, '- `src/missing.js`'), [{ rule: 'missing', path: 'src/missing.js' }]],
  ['a new file already on the base', REFRESHED.replace(LISTED, '- `src/legacy.js` (new)'), [{ rule: 'new_exists', path: 'src/legacy.js' }]],
];
for (const [name, technical, expected] of rules) {
  test('#956 a rejection names its rule: ' + name, async () => {
    assert.deepEqual(await problems(technical), expected);
  });
}

test('#956 a rejection names every problem of both checks at once, in its message too', async () => {
  const technical = REFRESHED.replace(LISTED, '- `src/missing.js` — read the totals.\n- `src/legacy.js` (new) — show them.') + '\n\n## Depends on\n\n- #999\n\n## Blocks\n\n- #998';
  const result = await proposed(technical);
  assert.deepEqual(result.problems, [
    { rule: 'protected', section: 'Depends on' },
    { rule: 'protected', section: 'Blocks' },
    { rule: 'missing', path: 'src/missing.js' },
    { rule: 'new_exists', path: 'src/legacy.js' },
  ]);
  for (const name of ['Depends on', 'Blocks', 'src/missing.js', 'src/legacy.js']) assert.ok(result.error.includes(name), result.error);
});

test('#956 a problem of the issue itself keeps its message and asks for no correction', async () => {
  const decided = TECHNICAL.replace('## Tasks', '**Decision (owner): keep this.**\n\n## Tasks');
  for (const [body, message] of [[PRODUCT, /No safe boundary/], [PRODUCT + '\n\n' + decided, /protected owner decision/]]) {
    let calls = 0;
    const issue = { ...sample({ labels: ['refine-on-pull'] }), body };
    const result = await refreshIssue({ ...request(issue), base: 'main', sha: NEXT_SHA, ask: async () => { calls += 1; return { technical: REFRESHED }; } });
    assert.match(result.error, message);
    assert.deepEqual([calls, result.proposal], [1, undefined]);
  }
});

test('#956 the real answer of #908 is accepted as it was written', async () => {
  const { issue, answer, tree } = require('../fixtures/issue-refresh-answer-908.json');
  const dependencies = [{ number: 906, mergedAt: '2026-12-16T11:00:00Z' }];
  let calls = 0;
  const result = await refreshIssue({ issue, tree: new Set(tree), dependencies, base: 'main', sha: NEXT_SHA, ask: async () => { calls += 1; return answer; } });
  assert.equal(result.state, 'updated', result.error);
  assert.equal(calls, 1);
  const { body, links } = result.issue;
  assert.match(body, /^The owner wants a run to stay on one account from start to end/);
  assert.match(body, /^- \*\*One account per provider per run\*\* \(Intent D5\)\.$/m);
  assert.deepEqual(links, { dependsOn: [906], blocks: [909, 911, 912, 915] });
  const sections = body.split(/^## /m).filter((x) => x.startsWith('Assumptions'));
  assert.equal(sections.length, 1);
  const items = answer.technical.split('## Assumptions\n\n')[1].split('\n');
  assert.equal(items.length, 4);
  assert.deepEqual(sections[0].trim().split('\n').slice(2), items);
  assert.equal(reasonFor({ issue: result.issue, tree: new Set(tree), dependencies, sha: NEXT_SHA }), '');
});

test('#841 the next read sees the updated text and keeps the running copy and history intact', async t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'issue-refresh-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const local = require('../../domains/backlog/local-backlog');
  const maps = require('../../domains/roadmap/roadmap');
  const backlog = require('../../domains/backlog/backlog');
  const { save } = require('../../service/issue-refresh');
  const projectId = 'demo';
  const issue = local.createLocalIssue(dir, projectId, sample({ labels: ['enhancement', 'refine-on-pull'] }));
  const item = { id: 'pending', workflow: 'feature.yaml', status: 'planned', issues: [issue] };
  const running = { ...item, id: 'active', runId: 'started', status: 'running' };
  maps.writeRoadmap(dir, projectId, { state: 'running', stages: [{ id: 'one', items: [item, running] }] });
  const result = await refreshIssue({ ...request(issue), base: 'main', sha: NEXT_SHA, ask: async () => ({ technical: REFRESHED }) });
  assert.equal(result.state, 'updated');
  await save({ dir, projectId, issue, next: result.issue });
  const cache = local.localBacklog(projectId, local.readLocalIssues(dir, projectId));
  const { issues } = await backlog.freshIssues({ item, cache, fromPlatform: false });
  assert.equal(issues[0].body, result.issue.body);
  maps.refreshCopies(dir, projectId, issues);
  const roadmap = maps.readRoadmap(dir, projectId);
  assert.equal(maps.findItem(roadmap, 'pending').issues[0].body, result.issue.body);
  assert.equal(maps.findItem(roadmap, 'active').issues[0].body, issue.body);
  const history = path.join(dir, 'issue-refresh', projectId);
  assert.equal(JSON.parse(fs.readFileSync(path.join(history, fs.readdirSync(history)[0]))).body, issue.body);
  await assert.rejects(save({ dir, projectId, issue, next: result.issue }), /changed during refinement/);
});

// #938: the mockup links an issue has, in its product part and in the section the answer replaces.
const at = (commit, name) => `https://github.com/acme/docs/blob/${commit.repeat(40)}/intents/x/images/${name}?raw=true`;
const refreshed = async (product, old, technical, correction) => {
  const issue = { ...sample({ labels: ['refine-on-pull'] }), body: [product, old, SUFFIX].join('\n\n') };
  const answers = [technical, correction];
  const result = await refreshIssue({ ...request(issue), docsFolder: 'intents', base: 'main', sha: NEXT_SHA, ask: async () => ({ technical: answers.shift() }) });
  assert.equal(result.state, 'updated', result.error);
  return result.issue.body;
};

test('#938 a refresh keeps the mockup links of the product part, and their commits where the answer changes them', async () => {
  const product = `${PRODUCT}\n\n## Mockups\n\n- [menu.png](${at('a', 'menu.png')}) (R1)`;
  for (const other of [at('b', 'menu.png'), 'intents/x/images/menu.png', 'images/menu.png']) {
    const body = await refreshed(product, TECHNICAL, REFRESHED.replace('Use the selector', `Follow [menu.png](${other}). Use the selector`));
    assert.ok(body.startsWith(product + '\n\n'), body);
    assert.ok(body.includes(`Follow [menu.png](${at('a', 'menu.png')}).`), body);
    assert.equal(body.includes(other + ')'), false, other);
  }
});

test('#938 a mockup only the replaced section linked goes to the product part, with the decision under it', async () => {
  const lines = [`- [menu.png](${at('a', 'menu.png')}) (R1)`, '  - Differs from the image: the menu is on the right.'];
  const old = TECHNICAL.replace('Use the legacy', `${lines.join('\n')}\n\nSee [list.png](${at('a', 'list.png')}) too. Use the legacy`);
  const moved = [...lines, `- [list.png](${at('a', 'list.png')})`].join('\n');
  const body = await refreshed(PRODUCT, old, REFRESHED);
  assert.ok(body.startsWith(`${PRODUCT}\n\n## Mockups\n\n${moved}\n\n## Technical part`), body);
  const own = `${PRODUCT}\n\n## Mockups\n\n- [home.png](${at('a', 'home.png')})`;
  assert.ok((await refreshed(own, old, REFRESHED)).startsWith(`${own}\n${moved}\n\n## Technical part`), 'one Mockups section');
  const kept = await refreshed(PRODUCT, old, REFRESHED.replace('Use the selector', `${lines[0]}\n- [list.png](${at('b', 'list.png')})\n\nUse the selector`));
  assert.doesNotMatch(kept, /## Mockups/, 'nothing moves when the answer keeps them');
  assert.ok(kept.includes(at('a', 'list.png')) && !kept.includes(at('b', 'list.png')));
});

test('#938 a correction turn keeps the mockup links too', async () => {
  const old = TECHNICAL.replace('Use the legacy', `- [menu.png](${at('a', 'menu.png')})\n\nUse the legacy`);
  const body = await refreshed(PRODUCT, old, 'Here it is.\n\n' + REFRESHED, REFRESHED);
  assert.ok(body.startsWith(`${PRODUCT}\n\n## Mockups\n\n- [menu.png](${at('a', 'menu.png')})\n\n## Technical part`), body);
});
