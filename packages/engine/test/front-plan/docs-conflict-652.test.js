// #652 the same section changed on both sides: a conflict, one section at a time, never overwritten, never forced.
// Acceptance tests written before the code, on real git (docs-remote-fixture-652.js: one bare remote, Ana's and
// Bruno's copies, each with its own identity and workspace). Bruno publishes R1 of the spec first; Ana changes the same
// line before she has it.
//
// The contract these tests assume (packages/engine/fronts/plan/channels/docs.js, domains/docs.js, engine/docs-push.js):
// - the act whose push is refused and whose change cannot go on top of what arrived (the same section) answers
//   publish: { status: 'conflict', reason }; nothing is pushed, nothing forced; the person's copy keeps her version
//   (the file still says what she wrote) and the remote keeps the other one.
// - docs:conflicts { projectId } (method listDocConflicts, new) → [{ item, doc, section, mine: { text },
//   theirs: { text, author, at } }]: one entry per conflicting section (`section` its heading's text, e.g.
//   'Requirements'; `text` the section's markdown from its heading to the next one; `author` the name of who published
//   the other version; `at` when it was published, an ISO date). The conflicts are kept (in the copy or the
//   workspace) until answered: leaving and opening the app again lists them again, both versions intact.
// - docs:resolve-conflict { projectId, item, doc, section, choice: 'mine' | 'theirs' | 'join', text? } (method
//   resolveDocConflict, new) → { commit, publish }: 'mine' publishes her version on top of the other one (one commit,
//   her identity, never forced: the other commit stays in the remote's history); 'theirs' drops her change and the
//   copy is the remote's (nothing pushed); 'join' publishes `text`, the section as the writer proposed it and the
//   person approved it (the proposal itself is an agent turn of the screen, not tested here). The conflict leaves
//   docs:conflicts.
// - one section at a time: an answer leaves the other sections' conflicts listed (answered ones are not asked again);
//   a translation's section (spec.pt-BR.md) is a conflict of the same item and document, named by its own heading.
// - the product's own repository: after an answer and a docs:sync, no conflict comes back and the copy's documents
//   folder is the remote's; a local product commit stays local.
const test = require('node:test');
const assert = require('node:assert/strict');
const { team, request } = require('./docs-remote-fixture-652');

const ANA = '**R1. List.** Ana: the screen lists the last runs.';
const BRUNO = '**R1. List.** Bruno: the screen lists every run.';
const JOINED = '## Requirements\n\n**R1. List.** Joined: the screen lists every run, the last ones first.\n\n**R2. Format.** The file is JSON.\n';

// Bruno publishes R1; Ana's own R1 is refused: the conflict (`own`: the documents folder of the product's own
// repository; `first(tm)`: what Ana does before, e.g. a product commit)
async function conflicted(t, { own = false, first = () => {} } = {}) {
  const tm = team(t, { own });
  const { ana, bruno } = tm.people;
  first(tm);
  const byBruno = await bruno.call('docs:apply-request', request(tm, tm.LINES.r1, BRUNO, 'msg-b'));
  assert.equal(byBruno.publish?.status, 'pushed');
  const brunoSha = tm.originHead();
  const out = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, ANA, 'msg-a'));
  return { tm, ana, bruno, brunoSha, out };
}
const resolve = (tm, ana, choice, extra = {}) => ana.call('docs:resolve-conflict', { projectId: 'app', item: tm.ITEM, doc: 'spec', section: 'Requirements', choice, ...extra });

test('#652 the same section on both sides: a conflict, nothing overwritten, nothing forced', async (t) => {
  const { tm, ana, brunoSha, out } = await conflicted(t);
  assert.equal(out.publish?.status, 'conflict', JSON.stringify(out.publish));
  assert.deepEqual([tm.originHead(), tm.originShow(tm.specFile).includes(BRUNO), ana.read(tm.specFile).includes(ANA)], [brunoSha, true, true]);
});

test('#652 the conflict lists both versions of the one section, with who published the other and when', async (t) => {
  const { tm, ana } = await conflicted(t);
  const list = await ana.call('docs:conflicts', { projectId: 'app' });
  assert.deepEqual(list.map((c) => `${c.item}|${c.doc}|${c.section}|${c.theirs?.author}`), [`${tm.ITEM}|spec|Requirements|Bruno`]);
  const [c] = list;
  assert.deepEqual([c.mine.text.includes(ANA), c.theirs.text.includes(BRUNO), c.mine.text.includes('## Problem'), Number.isFinite(Date.parse(c.theirs.at))], [true, true, false, true]);
});

test('#652 leaving keeps both versions until answered', async (t) => {
  const { tm, ana } = await conflicted(t);
  ana.reopen(); // the app opened again
  const list = await ana.call('docs:conflicts', { projectId: 'app' });
  assert.deepEqual(list.map((c) => [c.mine.text.includes(ANA), c.theirs.text.includes(BRUNO)]), [[true, true]]);
  assert.equal(ana.read(tm.specFile).includes(ANA), true);
});

test('#652 keep mine: hers is published on top of his, his commit kept in the history', async (t) => {
  const { tm, ana, brunoSha } = await conflicted(t);
  const out = await resolve(tm, ana, 'mine');
  assert.equal(out.publish?.status, 'pushed', JSON.stringify(out.publish));
  const spec = tm.originShow(tm.specFile);
  assert.deepEqual([spec.includes(ANA), spec.includes(BRUNO), tm.originAncestor(brunoSha, 'main'), tm.originLog('%an')[0]], [true, false, true, 'Ana']);
  assert.deepEqual(await ana.call('docs:conflicts', { projectId: 'app' }), []);
});

test('#652 keep theirs: her change is dropped, her copy is the remote\'s, nothing pushed', async (t) => {
  const { tm, ana, brunoSha } = await conflicted(t);
  await resolve(tm, ana, 'theirs');
  assert.deepEqual([tm.originHead(), ana.read(tm.specFile).includes(BRUNO), ana.read(tm.specFile).includes(ANA)], [brunoSha, true, false]);
  assert.deepEqual(await ana.call('docs:conflicts', { projectId: 'app' }), []);
});

test('#652 join both: the section the person approved is published, the rest of the document untouched', async (t) => {
  const { tm, ana, brunoSha } = await conflicted(t);
  const out = await resolve(tm, ana, 'join', { text: JOINED });
  assert.equal(out.publish?.status, 'pushed', JSON.stringify(out.publish));
  const spec = tm.originShow(tm.specFile);
  assert.deepEqual(
    [spec.includes('Joined: the screen lists every run, the last ones first.'), spec.includes(ANA), spec.includes(BRUNO), spec.includes('People cannot take their runs elsewhere.'), tm.originAncestor(brunoSha, 'main')],
    [true, false, false, true, true],
  );
  assert.deepEqual(await ana.call('docs:conflicts', { projectId: 'app' }), []);
});

// ---- Join both: the writer's proposal (fronts/plan/domains/docs-join.js proposeJoin, with an injected runTurn) ----
// No model: a fake writer turn answers the joined section in a ```markdown block, with its cost and tokens.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { proposeJoin } = require('../../fronts/plan/domains/docs-join');

function fakeWriter(calls) {
  return async (o) => {
    calls.push(o.prompt);
    return { text: `Here is the joined section.\n\n\`\`\`markdown\n${JOINED}\`\`\`\n`, costUsd: 0.42, usage: { input: 1200, output: 300 }, providerSessionId: 'sess-join-1' };
  };
}
const usageFileOf = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-join-652-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'docs', 'join-usage.jsonl');
};

test('#652 join both: the writer\'s text is proposed, nothing published until the person approves it', async (t) => {
  const { tm, ana, brunoSha } = await conflicted(t);
  const [c] = await ana.call('docs:conflicts', { projectId: 'app' });
  const calls = [];
  const proposed = await proposeJoin({ conflict: c, cwd: ana.dir, language: 'en', runTurn: fakeWriter(calls), usageFile: usageFileOf(t), projectId: 'app' });
  assert.deepEqual(
    [proposed.text, proposed.error ?? null, calls.length, calls[0].includes(ANA), calls[0].includes(BRUNO)],
    [JOINED, null, 1, true, true],
  );
  // proposed only: the remote and the conflict untouched
  assert.deepEqual([tm.originHead(), (await ana.call('docs:conflicts', { projectId: 'app' })).length], [brunoSha, 1]);
  const approved = await resolve(tm, ana, 'join', { text: proposed.text });
  assert.equal(approved.publish?.status, 'pushed', JSON.stringify(approved.publish));
  assert.equal(tm.originShow(tm.specFile).includes('Joined: the screen lists every run, the last ones first.'), true);
});

test('#652 join both: the writer\'s turn cost is returned and recorded as a writer turn', async (t) => {
  const { ana } = await conflicted(t);
  const [c] = await ana.call('docs:conflicts', { projectId: 'app' });
  const usageFile = usageFileOf(t);
  const proposed = await proposeJoin({ conflict: c, cwd: ana.dir, language: 'en', runTurn: fakeWriter([]), usageFile, projectId: 'app' });
  const lines = fs.readFileSync(usageFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(proposed.costUsd, 0.42);
  assert.deepEqual(
    lines.map((l) => [l.agent, l.projectId, l.costUsd, l.tokens?.input, l.tokens?.output, l.section]),
    [['writer', 'app', 0.42, 1200, 300, 'Requirements']],
  );
});

// ---- two sections of one document, one at a time ----

const ANA_PROBLEM = 'Ana: people cannot keep their runs.';
const BRUNO_PROBLEM = 'Bruno: people cannot share a run.';
const sectionsOf = async (p) => (await p.call('docs:conflicts', { projectId: 'app' })).map((c) => `${c.item}|${c.doc}|${c.section}`).sort();

test('#652 two sections in conflict are answered one at a time: the other one waits, the last answer publishes', async (t) => {
  const tm = team(t);
  const { ana, bruno } = tm.people;
  for (const [line, said, id] of [[tm.LINES.problem, BRUNO_PROBLEM, 'msg-b1'], [tm.LINES.r1, BRUNO, 'msg-b2']]) {
    assert.equal((await bruno.call('docs:apply-request', request(tm, line, said, id))).publish?.status, 'pushed');
  }
  const brunoSha = tm.originHead();
  // one request of Ana's over both sections (lines 12-16: the Problem's text to R1)
  const both = { ...request(tm, tm.LINES.problem, '', 'msg-a'), source: { lines: { start: tm.LINES.problem, end: tm.LINES.r1 }, text: `${ANA_PROBLEM}\n\n## Requirements\n\n${ANA}` } };
  assert.equal((await ana.call('docs:apply-request', both)).publish?.status, 'conflict');
  assert.deepEqual(await sectionsOf(ana), [`${tm.ITEM}|spec|Problem`, `${tm.ITEM}|spec|Requirements`]);

  const first = await ana.call('docs:resolve-conflict', { projectId: 'app', item: tm.ITEM, doc: 'spec', section: 'Problem', choice: 'mine' });
  assert.deepEqual([first.publish?.status, tm.originHead(), await sectionsOf(ana)], ['conflict', brunoSha, [`${tm.ITEM}|spec|Requirements`]]);

  const last = await resolve(tm, ana, 'theirs');
  assert.equal(last.publish?.status, 'pushed', JSON.stringify(last.publish));
  const spec = tm.originShow(tm.specFile);
  assert.deepEqual([spec.includes(ANA_PROBLEM), spec.includes(BRUNO_PROBLEM), spec.includes(BRUNO), spec.includes(ANA), tm.originAncestor(brunoSha, 'main')], [true, false, true, false, true]);
  assert.deepEqual(await sectionsOf(ana), []);
});

// ---- the remote changes the section again between the conflict shown and the answer ----
// An answer is to the other version the person saw: when the remote has a newer one of that section, the answer is not
// published over it, the conflict is asked again with the newer text.

const BRUNO_V2 = '**R1. List.** Bruno again: the screen lists every run, the newest first.';
const conflictsOf = async (p) => (await p.call('docs:conflicts', { projectId: 'app' }))
  .map((c) => `${c.section}|theirs v2: ${c.theirs?.text.includes(BRUNO_V2)}|mine: ${c.mine?.text.includes(ANA)}`);

test('#652 the remote changes the section again before the answer: keep mine is not published over the new text, the conflict is asked again', async (t) => {
  const { tm, ana, bruno, brunoSha, out } = await conflicted(t);
  assert.equal(out.publish?.status, 'conflict', JSON.stringify(out.publish));
  assert.equal((await bruno.call('docs:apply-request', request(tm, tm.LINES.r1, BRUNO_V2, 'msg-b2'))).publish?.status, 'pushed');
  const v2Sha = tm.originHead();
  const answered = await resolve(tm, ana, 'mine');
  const spec = tm.originShow(tm.specFile);
  assert.deepEqual(
    [tm.originHead(), spec.includes(BRUNO_V2), spec.includes(ANA), tm.originLog('%an')[0], tm.originAncestor(brunoSha, 'main')],
    [v2Sha, true, false, 'Bruno', true],
    `nothing of Ana's published over v2 (answer: ${JSON.stringify(answered.publish)})`,
  );
  assert.equal(answered.publish?.status, 'conflict', JSON.stringify(answered.publish));
  assert.deepEqual(await conflictsOf(ana), ['Requirements|theirs v2: true|mine: true']);
});

test('#652 two sections, the second changed again on the remote before its answer: not published over the new text, asked again, the first answer kept', async (t) => {
  const tm = team(t);
  const { ana, bruno } = tm.people;
  for (const [line, said, id] of [[tm.LINES.problem, BRUNO_PROBLEM, 'msg-b1'], [tm.LINES.r1, BRUNO, 'msg-b2']]) {
    assert.equal((await bruno.call('docs:apply-request', request(tm, line, said, id))).publish?.status, 'pushed');
  }
  const both = { ...request(tm, tm.LINES.problem, '', 'msg-a'), source: { lines: { start: tm.LINES.problem, end: tm.LINES.r1 }, text: `${ANA_PROBLEM}\n\n## Requirements\n\n${ANA}` } };
  assert.equal((await ana.call('docs:apply-request', both)).publish?.status, 'conflict');
  const first = await ana.call('docs:resolve-conflict', { projectId: 'app', item: tm.ITEM, doc: 'spec', section: 'Problem', choice: 'mine' });
  assert.deepEqual([first.publish?.status, await sectionsOf(ana)], ['conflict', [`${tm.ITEM}|spec|Requirements`]]);

  // the remote's Requirements changes again before Ana answers it
  assert.equal((await bruno.call('docs:apply-request', request(tm, tm.LINES.r1, BRUNO_V2, 'msg-b3'))).publish?.status, 'pushed');
  const v2Sha = tm.originHead();
  const second = await resolve(tm, ana, 'mine');
  const spec = tm.originShow(tm.specFile);
  assert.deepEqual(
    [tm.originHead(), spec.includes(BRUNO_V2), spec.includes(ANA), tm.originLog('%an')[0]],
    [v2Sha, true, false, 'Bruno'],
    `nothing of Ana's published over v2 (answer: ${JSON.stringify(second.publish)})`,
  );
  assert.equal(second.publish?.status, 'conflict', JSON.stringify(second.publish));
  // only Requirements asked again (Problem's answer kept), with the newer text
  assert.deepEqual(await conflictsOf(ana), ['Requirements|theirs v2: true|mine: true']);

  // the first answer is not lost: answering the second publishes Ana's Problem with the remote's newer Requirements
  const last = await resolve(tm, ana, 'theirs');
  assert.equal(last.publish?.status, 'pushed', JSON.stringify(last.publish));
  const now = tm.originShow(tm.specFile);
  assert.deepEqual(
    [now.includes(ANA_PROBLEM), now.includes(BRUNO_PROBLEM), now.includes(BRUNO_V2), now.includes(ANA), tm.originAncestor(v2Sha, 'main')],
    [true, false, true, false, true],
  );
  assert.deepEqual(await sectionsOf(ana), []);
});

// ---- a document with its translation ----

const ANA_PT = '**R1. Lista.** Ana: a tela lista as últimas execuções.';
const BRUNO_PT = '**R1. Lista.** Bruno: a tela lista todas as execuções.';

test('#652 the same section changed on both sides in both languages: each conflict answered, neither language lost', async (t) => {
  const tm = team(t, { translated: true });
  const { ana, bruno } = tm.people;
  assert.equal((await bruno.call('docs:apply-request', request(tm, tm.LINES.r1, BRUNO, 'msg-b', BRUNO_PT))).publish?.status, 'pushed');
  const brunoSha = tm.originHead();
  const out = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, ANA, 'msg-a', ANA_PT));
  assert.equal(out.publish?.status, 'conflict', JSON.stringify(out.publish));
  assert.deepEqual([tm.originHead(), ana.read(tm.specFile).includes(ANA), ana.read(tm.ptFile).includes(ANA_PT)], [brunoSha, true, true]);
  // every conflict names the document it belongs to (the translation's too), so the screen can show and answer it
  assert.deepEqual(await sectionsOf(ana), [`${tm.ITEM}|spec|Requirements`, `${tm.ITEM}|spec|Requisitos`]);

  let last = null;
  for (let i = 0; i < 4; i += 1) {
    const [c] = await ana.call('docs:conflicts', { projectId: 'app' });
    if (!c) break;
    last = await ana.call('docs:resolve-conflict', { projectId: 'app', item: c.item, doc: c.doc, section: c.section, choice: 'mine' });
  }
  assert.equal(last?.publish?.status, 'pushed', JSON.stringify(last?.publish));
  const [en, pt] = [tm.originShow(tm.specFile), tm.originShow(tm.ptFile)];
  assert.deepEqual([en.includes(ANA), en.includes(BRUNO), pt.includes(ANA_PT), pt.includes(BRUNO_PT), pt.includes('## Problema')], [true, false, true, false, true]);
  assert.deepEqual(await sectionsOf(ana), []);
});

// ---- the documents folder of the product's own repository ----

// Ana keeps a product commit of her own (never published), then her R1 conflicts with Bruno's
const productFirst = (tm) => {
  tm.people.ana.write('src/app.js', 'module.exports = 2;\n');
  tm.people.ana.git('commit', '-q', '-am', 'feat: product code not to publish');
};
// after the answer and a sync: no conflict again, the copy's documents folder the remote's, product code never on it
async function settledOwn(tm, ana) {
  const synced = await ana.call('docs:sync', { projectId: 'app' });
  assert.deepEqual([synced.conflicts ?? [], synced.error ?? null], [[], null]);
  assert.deepEqual(await ana.call('docs:conflicts', { projectId: 'app' }), []);
  assert.deepEqual(
    [ana.git('rev-parse', `HEAD:${tm.FOLDER}`), ana.read(tm.specFile).trim()],
    [tm.atOrigin(['rev-parse', `main:${tm.FOLDER}`]), tm.originShow(tm.specFile)],
  );
  assert.deepEqual([tm.originShow('src/app.js'), tm.originLog('%s').includes('feat: product code not to publish'), ana.read('src/app.js')], ['module.exports = 1;', false, 'module.exports = 2;\n']);
}

test('#652 own repository, keep theirs: after a sync no new conflict, the copy\'s documents are the remote\'s, product code never pushed', async (t) => {
  const { tm, ana, brunoSha, out } = await conflicted(t, { own: true, first: productFirst });
  assert.equal(out.publish?.status, 'conflict', JSON.stringify(out.publish));
  await resolve(tm, ana, 'theirs');
  await settledOwn(tm, ana);
  assert.deepEqual([tm.originHead(), ana.read(tm.specFile).includes(BRUNO)], [brunoSha, true]);
});

test('#652 own repository, join both: after a sync no new conflict, the copy\'s documents are the remote\'s, product code never pushed', async (t) => {
  const { tm, ana, brunoSha, out } = await conflicted(t, { own: true, first: productFirst });
  assert.equal(out.publish?.status, 'conflict', JSON.stringify(out.publish));
  const joined = await resolve(tm, ana, 'join', { text: JOINED });
  assert.equal(joined.publish?.status, 'pushed', JSON.stringify(joined.publish));
  await settledOwn(tm, ana);
  assert.deepEqual([tm.originAncestor(brunoSha, 'main'), ana.read(tm.specFile).includes('Joined: the screen lists every run')], [true, true]);
});
