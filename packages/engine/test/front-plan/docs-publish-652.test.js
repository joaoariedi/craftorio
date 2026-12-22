// #652 Documents live on the remote: every act is published at once, and the team sees it. Acceptance tests written
// before the code, on real git: one bare remote and two copies of it, Ana's and Bruno's, each with its own git
// identity and its own workspace (docs-remote-fixture-652.js). Any git remote: a local bare repository here (task 9).
//
// The contract these tests assume (packages/engine/fronts/plan/channels/docs.js, domains/docs.js, engine/docs-push.js):
// - An act of the Documents channels — docs:apply-request (a note applied), docs:accept (an approval), and the others
//   that commit for the person (docs:create, docs:apply-draft, docs:undo) — made WITHOUT a runId, in a project whose
//   location has push true, is ONE commit (the person's own git identity: the copy's user.name / user.email) and ONE
//   push to the documents branch (the location's default branch, `main` here). The commit's message names the act and
//   the document (today's messages: `docs(<item>): sign off the spec`, `docs(<item>): <request>`). The channel's
//   result keeps its fields and gains
//     publish: { status: 'pushed' | 'not_published' | 'conflict' | 'off', reason?: string,
//                arrived?: [{ author, item, doc, title }] }
//   'pushed': on the remote. A refused push (the remote moved) is solved by itself when it can: the act goes on top of
//   what arrived and is pushed again, never forced, no question, when the other change touched another document or
//   another section of the same document; `arrived` then says what came in (author: the commit's author name;
//   title: the item's title as docs:list gives it). 'not_published': the remote did not answer (no network), or
//   the content check found what must not be published (#796: in the tip or in any commit sent,
//   docs-publish-history-796.test.js): the commit is kept locally, `reason` says why. 'conflict': see docs-conflict-652.test.js. 'off': push is off.
// - docs:sync { projectId } (method syncDocs, new) → { arrived: [{ author, item, doc, title }], published: [{ item, doc }],
//   error?: string }, never throws: fetches the documents branch and moves the copy forward (fast-forward, or the
//   local acts rebased on top), then publishes the acts kept as not published. The screen calls it when Documents
//   opens, when a document opens and every few minutes. One fetch at a time per repository: a call made while one runs
//   gets that one's answer (so two calls at once say the same `arrived`). No agent.
// - Not published, on the document and on the list: docs:list's item.docs[] entry of that document and docs:read's
//   result carry `unpublished: { reason }` while its act waits; nothing once it is published.
// - The documents folder of the product's own repository (docs { mode: 'project', push: true }): only the documents
//   folder's commits are published, never product code (a local product commit stays off the remote).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { team, request } = require('./docs-remote-fixture-652');

const ANA_R1 = '**R1. List.** Ana: the screen lists the last runs.';
const BRUNO_PROBLEM = 'Bruno: people cannot share a run.';

test('#652 an approval is one commit and one push, with the person\'s identity and a message naming the act and the document', async (t) => {
  const tm = team(t);
  const { ana } = tm.people;
  const before = tm.originHead();
  const out = await ana.call('docs:accept', { projectId: 'app', item: tm.ITEM, doc: 'spec', runId: null });
  assert.equal(out.publish?.status, 'pushed', JSON.stringify(out.publish));
  assert.deepEqual(
    [tm.originHead(), tm.atOrigin(['rev-list', '--count', `${before}..main`]), tm.originLog('%an|%ae')[0]],
    [ana.git('rev-parse', 'HEAD'), '1', 'Ana|ana@example.com'],
  );
  assert.match(tm.originLog('%s')[0], new RegExp(`${tm.ITEM}.*sign off the spec`));
});

test('#652 a note applied is published at once', async (t) => {
  const tm = team(t);
  const { ana } = tm.people;
  const out = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, ANA_R1, 'msg-1'));
  assert.equal(out.publish?.status, 'pushed', JSON.stringify(out.publish));
  assert.deepEqual([tm.originShow(tm.specFile).includes(ANA_R1), tm.originLog('%an')[0]], [true, 'Ana']);
});

test('#652 two copies: Ana publishes, Bruno opens Documents and sees it, told who published what', async (t) => {
  const tm = team(t);
  const { ana, bruno } = tm.people;
  await ana.call('docs:accept', { projectId: 'app', item: tm.ITEM, doc: 'spec', runId: null });
  const synced = await bruno.call('docs:sync', { projectId: 'app' });
  const arrived = (synced.arrived || []).map((a) => `${a.author}|${a.item}|${a.doc}|${a.title}`);
  assert.deepEqual(arrived, [`Ana|${tm.ITEM}|spec|Export runs`]);
  const listed = (await bruno.call('docs:list', { projectId: 'app' })).find((it) => it.item === tm.ITEM);
  assert.equal(listed.docs.find((d) => d.doc === 'spec')?.status, 'signed off');
});

test('#652 one fetch at a time: two syncs at once get the same answer', async (t) => {
  const tm = team(t);
  const { ana, bruno } = tm.people;
  await ana.call('docs:apply-request', request(tm, tm.LINES.r1, ANA_R1, 'msg-1'));
  const [a, b] = await Promise.all([bruno.call('docs:sync', { projectId: 'app' }), bruno.call('docs:sync', { projectId: 'app' })]);
  const authors = (s) => (s.arrived || []).map((x) => `${x.author}|${x.doc}`);
  assert.deepEqual([authors(a), authors(b), bruno.git('rev-parse', 'HEAD')], [['Ana|spec'], ['Ana|spec'], tm.originHead()]);
});

test('#652 both publishing other documents at the same time: both published, nothing forced, no question', async (t) => {
  const tm = team(t);
  const { ana, bruno } = tm.people;
  const [byAna, byBruno] = await Promise.all([
    ana.call('docs:accept', { projectId: 'app', item: tm.ITEM, doc: 'spec', runId: null }),
    bruno.call('docs:accept', { projectId: 'app', item: tm.OTHER, doc: 'intent', runId: null }),
  ]);
  assert.deepEqual([byAna.publish?.status, byBruno.publish?.status], ['pushed', 'pushed']);
  assert.deepEqual(
    [/status: signed off/.test(tm.originShow(tm.specFile)), /status: accepted/.test(tm.originShow(tm.intentFile))],
    [true, true],
  );
  assert.deepEqual(tm.originLog('%an').slice(0, 2).sort(), ['Ana', 'Bruno']);
  // the one refused first went on top of the other's and says what arrived
  const told = [...(byAna.publish.arrived || []), ...(byBruno.publish.arrived || [])].map((a) => a.author).sort();
  assert.equal(told.length >= 1 && told.every((n) => n === 'Ana' || n === 'Bruno'), true, `arrived: ${told}`);
});

test('#652 other sections of one document: the act goes on top of what arrived and is published, saying what arrived', async (t) => {
  const tm = team(t);
  const { ana, bruno } = tm.people;
  const first = await bruno.call('docs:apply-request', request(tm, tm.LINES.problem, BRUNO_PROBLEM, 'msg-b'));
  assert.equal(first.publish?.status, 'pushed');
  const brunoSha = tm.originHead();
  const out = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, ANA_R1, 'msg-a'));
  assert.equal(out.publish?.status, 'pushed', JSON.stringify(out.publish));
  const spec = tm.originShow(tm.specFile);
  assert.deepEqual([spec.includes(BRUNO_PROBLEM), spec.includes(ANA_R1), tm.originAncestor(brunoSha, 'main')], [true, true, true]);
  assert.deepEqual((out.publish.arrived || []).map((a) => `${a.author}|${a.item}|${a.doc}|${a.title}`), [`Bruno|${tm.ITEM}|spec|Export runs`]);
  assert.equal(ana.read(tm.specFile).trim(), spec,'the copy is the remote\'s');
});

test('#652 no network: the act is kept as not published with the reason, on the document and on the list', async (t) => {
  const tm = team(t);
  const { ana } = tm.people;
  const before = tm.originHead();
  ana.git('remote', 'set-url', 'origin', path.join(tm.origin, '..', 'gone.git'));
  const out = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, ANA_R1, 'msg-1'));
  assert.equal(out.publish?.status, 'not_published', JSON.stringify(out.publish));
  assert.equal(typeof out.publish.reason === 'string' && out.publish.reason.length > 0, true);
  assert.deepEqual([tm.originHead(), ana.read(tm.specFile).includes(ANA_R1)], [before, true]);
  const listed = (await ana.call('docs:list', { projectId: 'app' })).find((it) => it.item === tm.ITEM).docs.find((d) => d.doc === 'spec');
  const read = await ana.call('docs:read', { projectId: 'app', item: tm.ITEM, doc: 'spec', runId: null });
  assert.equal(!!listed.unpublished?.reason, true, 'the list says it is not published, and why');
  assert.equal(!!read.unpublished?.reason, true, 'the document says it is not published, and why');
});

test('#652 the remote answers again: the kept act is published and the marks go away', async (t) => {
  const tm = team(t);
  const { ana } = tm.people;
  ana.git('remote', 'set-url', 'origin', path.join(tm.origin, '..', 'gone.git'));
  await ana.call('docs:apply-request', request(tm, tm.LINES.r1, ANA_R1, 'msg-1'));
  ana.git('remote', 'set-url', 'origin', tm.origin);
  const synced = await ana.call('docs:sync', { projectId: 'app' });
  assert.deepEqual((synced.published || []).map((p) => `${p.item}|${p.doc}`), [`${tm.ITEM}|spec`]);
  assert.deepEqual([tm.originShow(tm.specFile).includes(ANA_R1), tm.originLog('%an')[0]], [true, 'Ana']);
  const listed = (await ana.call('docs:list', { projectId: 'app' })).find((it) => it.item === tm.ITEM).docs.find((d) => d.doc === 'spec');
  const read = await ana.call('docs:read', { projectId: 'app', item: tm.ITEM, doc: 'spec', runId: null });
  assert.deepEqual([listed.unpublished ?? null, read.unpublished ?? null], [null, null]);
});

test('#652 no network when syncing: an error said, nothing thrown', async (t) => {
  const tm = team(t);
  const { bruno } = tm.people;
  bruno.git('remote', 'set-url', 'origin', path.join(tm.origin, '..', 'gone.git'));
  const synced = await bruno.call('docs:sync', { projectId: 'app' });
  assert.deepEqual([Array.isArray(synced.arrived) && synced.arrived.length, typeof synced.error === 'string' && synced.error.length > 0], [0, true]);
});

// ---- an act committed while a sync is in flight ----
// Ana has an act kept as not published and Bruno published another section; Ana's sync starts and, once its push has
// reached the remote (the remote's main, a loose ref, is no longer Bruno's commit) and before the sync ends (the copy
// moved onto what was pushed), she accepts the intent (docs:accept commits at once, its publish queued behind the sync).
async function pushedPast(tm, sha, ms = 20e3) {
  const ref = path.join(tm.origin, 'refs', 'heads', 'main');
  const end = Date.now() + ms;
  while (Date.now() < end) {
    let got = sha;
    try { got = fs.readFileSync(ref, 'utf8').trim() || sha; } catch { /* being written */ }
    if (got !== sha) return true;
    await new Promise((r) => setImmediate(r));
  }
  return false;
}

async function actDuringSync(t, own) {
  const tm = team(t, { own });
  const { ana, bruno } = tm.people;
  ana.git('remote', 'set-url', 'origin', path.join(tm.origin, '..', 'gone.git'));
  assert.equal((await ana.call('docs:apply-request', request(tm, tm.LINES.r1, ANA_R1, 'msg-a'))).publish?.status, 'not_published');
  ana.git('remote', 'set-url', 'origin', tm.origin);
  assert.equal((await bruno.call('docs:apply-request', request(tm, tm.LINES.problem, BRUNO_PROBLEM, 'msg-b'))).publish?.status, 'pushed');
  const brunoSha = tm.originHead();

  let syncDone = false;
  const syncing = ana.call('docs:sync', { projectId: 'app' }).finally(() => { syncDone = true; });
  assert.equal(await pushedPast(tm, brunoSha), true, 'the sync pushed');
  const inFlight = !syncDone;
  const accepting = ana.call('docs:accept', { projectId: 'app', item: tm.OTHER, doc: 'intent', runId: null });
  const written = ana.read(tm.intentFile); // the accept's commit is made before its call returns a promise
  const [synced, accepted] = await Promise.all([syncing, accepting]);

  assert.deepEqual([inFlight, /status: accepted/.test(written)], [true, true], 'the accept was made while the sync ran');
  assert.deepEqual([synced.error ?? null, accepted.publish?.status], [null, 'pushed'], JSON.stringify({ synced, publish: accepted.publish }));
  const spec = tm.originShow(tm.specFile);
  assert.deepEqual(
    [spec.includes(ANA_R1), spec.includes(BRUNO_PROBLEM), tm.originShow(tm.intentFile), tm.originAncestor(brunoSha, 'main')],
    [true, true, written.trim(), true],
    'both of Ana\'s acts on the remote, on top of Bruno\'s',
  );
  assert.equal(tm.originLog('%an|%s').filter((l) => l.startsWith('Ana|') && l.includes(tm.OTHER)).length, 1, tm.originLog('%an|%s').join('\n'));
  assert.equal(ana.read(tm.intentFile), written, 'the accepted intent intact in the copy');
}

test('#652 an act committed while a sync is in flight: both published, the act\'s file intact in the copy', async (t) => {
  await actDuringSync(t, false);
});

test('#652 own repository, an act committed while a sync is in flight: both published, the act\'s file intact in the copy', async (t) => {
  await actDuringSync(t, true);
});

// ---- a copy that cannot move forward ----

test('#652 a copy that cannot move forward (a change not committed in the file that arrived): the sync says why, throws nothing, the change kept', async (t) => {
  const tm = team(t);
  const { ana, bruno } = tm.people;
  assert.equal((await bruno.call('docs:apply-request', request(tm, tm.LINES.r1, '**R1. List.** Bruno: every run.', 'msg-b'))).publish?.status, 'pushed');
  const mine = ana.read(tm.specFile).replace('People cannot take their runs elsewhere.', 'Ana, not saved yet: people cannot keep their runs.');
  ana.write(tm.specFile, mine);
  const synced = await ana.call('docs:sync', { projectId: 'app' });
  assert.equal(typeof synced.error === 'string' && synced.error.length > 0, true, `a reason: ${JSON.stringify(synced)}`);
  assert.deepEqual([ana.read(tm.specFile), ana.git('status', '--porcelain')], [mine, `M ${tm.specFile}`]); // (the fixture's git output is trimmed)
});

test('#652 the product\'s own repository: the documents folder\'s commit is published, never product code', async (t) => {
  const tm = team(t, { own: true });
  const { ana } = tm.people;
  ana.write('src/app.js', 'module.exports = 2;\n');
  ana.git('commit', '-q', '-am', 'feat: product code not to publish');
  const productSha = ana.git('rev-parse', 'HEAD');
  const out = await ana.call('docs:accept', { projectId: 'app', item: tm.ITEM, doc: 'spec', runId: null });
  assert.equal(out.publish?.status, 'pushed', JSON.stringify(out.publish));
  assert.deepEqual(
    [/status: signed off/.test(tm.originShow(tm.specFile)), tm.originShow('src/app.js'), tm.originHas(productSha), tm.originLog('%an')[0]],
    [true, 'module.exports = 1;', false, 'Ana'],
  );
});

// ---- an act made on another branch, then the copy back on the documents branch ----
// Nothing a person did stays only on their computer without being said: back on the documents branch, the next sync
// either publishes the act or keeps the document marked Not published with a reason; never the mark gone while the act
// is not on the remote.

test('#652 an act made on another branch, then back on the documents branch and synced: published, or still marked Not published', async (t) => {
  const tm = team(t);
  const { ana } = tm.people;
  const ON_BRANCH = '**R1. List.** Ana, on a branch: the last runs.';
  ana.git('switch', '-q', '-c', 'feature');
  const out = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, ON_BRANCH, 'msg-1'));
  assert.equal(out.publish?.status, 'not_published', JSON.stringify(out.publish));
  ana.git('switch', '-q', 'main');
  const synced = await ana.call('docs:sync', { projectId: 'app' });
  const onRemote = tm.originShow(tm.specFile).includes(ON_BRANCH);
  const read = await ana.call('docs:read', { projectId: 'app', item: tm.ITEM, doc: 'spec', runId: null });
  const listed = (await ana.call('docs:list', { projectId: 'app' })).find((it) => it.item === tm.ITEM).docs.find((d) => d.doc === 'spec');
  const marked = [typeof read.unpublished?.reason === 'string' && read.unpublished.reason.length > 0, typeof listed.unpublished?.reason === 'string' && listed.unpublished.reason.length > 0];
  assert.equal(
    onRemote || marked.every(Boolean), true,
    `the act is not on the remote and the document is no longer marked Not published (read: ${JSON.stringify(read.unpublished ?? null)}, list: ${JSON.stringify(listed.unpublished ?? null)}, sync: ${JSON.stringify(synced)})`,
  );
});

// the spec's Not published marks, on the document and on the list (null when none)
async function marksOf(tm, p) {
  const read = await p.call('docs:read', { projectId: 'app', item: tm.ITEM, doc: 'spec', runId: null });
  const listed = (await p.call('docs:list', { projectId: 'app' })).find((it) => it.item === tm.ITEM).docs.find((d) => d.doc === 'spec');
  return { read: read.unpublished ?? null, list: listed.unpublished ?? null };
}

test('#652 an act made on another branch whose content reached the documents branch in another commit (a squash): no longer marked Not published', async (t) => {
  const tm = team(t);
  const { ana, bruno } = tm.people;
  const ON_BRANCH = '**R1. List.** Ana, on a branch: the last runs.';
  ana.git('switch', '-q', '-c', 'feature');
  const out = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, ON_BRANCH, 'msg-1'));
  assert.equal(out.publish?.status, 'not_published', JSON.stringify(out.publish));
  const actSha = ana.git('rev-parse', 'HEAD');
  // the branch squashed into main elsewhere: the same file content, a new commit, pushed
  bruno.write(tm.specFile, ana.read(tm.specFile));
  bruno.git('commit', '-q', '-am', `docs(${tm.ITEM}): squash of feature`);
  bruno.git('push', '-q', 'origin', 'main');
  ana.git('switch', '-q', 'main');
  const synced = await ana.call('docs:sync', { projectId: 'app' });
  const marks = await marksOf(tm, ana);
  assert.deepEqual(
    [tm.originShow(tm.specFile).includes(ON_BRANCH), tm.originHas(actSha), marks.read, marks.list],
    [true, false, null, null],
    `sync: ${JSON.stringify(synced)}`,
  );
});

test('#652 own repository, an act made on another branch merged locally into the documents branch, then synced: published, or still marked Not published; never product code', async (t) => {
  const tm = team(t, { own: true });
  const { ana } = tm.people;
  const ON_BRANCH = '**R1. List.** Ana, on a branch: the last runs.';
  ana.git('switch', '-q', '-c', 'feature');
  ana.write('src/app.js', 'module.exports = 2;\n');
  ana.git('commit', '-q', '-am', 'feat: product code not to publish');
  const productSha = ana.git('rev-parse', 'HEAD');
  const out = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, ON_BRANCH, 'msg-1'));
  assert.equal(out.publish?.status, 'not_published', JSON.stringify(out.publish));
  ana.git('switch', '-q', 'main');
  ana.git('merge', '-q', '--no-ff', '-m', 'merge feature', 'feature');
  const synced = await ana.call('docs:sync', { projectId: 'app' });
  const onRemote = tm.originShow(tm.specFile).includes(ON_BRANCH);
  const marks = await marksOf(tm, ana);
  const marked = [marks.read, marks.list].every((m) => typeof m?.reason === 'string' && m.reason.length > 0);
  assert.equal(
    onRemote || marked, true,
    `the act is not on the remote and the document is no longer marked Not published (${JSON.stringify(marks)}, sync: ${JSON.stringify(synced)})`,
  );
  assert.deepEqual([tm.originShow('src/app.js'), tm.originHas(productSha)], ['module.exports = 1;', false], 'product code never published');
});

// ---- a run's document (channels/docs.js publishRun, on the run's `workflow.finished`) ----
// No real run: the run's branch is made in Ana's copy and merged into her local main (what the run's merge: local step
// does), then the run ends through the app's `run:event` (ctx.events) with the run in ctx.active. publishRun is only git;
// CRAFTORIO_SIMULATION_ONLY=1 (a simulated run publishes nothing) is lifted for the test and restored after.
function realRuns(t) {
  const was = process.env.CRAFTORIO_SIMULATION_ONLY;
  delete process.env.CRAFTORIO_SIMULATION_ONLY;
  t.after(() => { if (was === undefined) delete process.env.CRAFTORIO_SIMULATION_ONLY; else process.env.CRAFTORIO_SIMULATION_ONLY = was; });
}
// the run's branch with R1 changed, merged into the local main; then the run ends
async function runEnds(tm, p, said) {
  const runId = '20261212-101010-run00652';
  await p.call('docs:conflicts', { projectId: 'app' }); // the Documents channels open (they listen to the run events)
  const branch = `write-doc/${tm.ITEM}-spec-${runId}`;
  p.git('switch', '-q', '-c', branch);
  p.write(tm.specFile, p.read(tm.specFile).replace('**R1. List.** The screen lists the runs.', said));
  p.git('commit', '-q', '-am', `docs(${tm.ITEM}): the writer's R1`);
  p.git('switch', '-q', 'main');
  p.git('merge', '-q', '--no-ff', '-m', `merge ${branch}`, branch);
  p.active.set(runId, { runId, projectId: 'app', status: 'completed', wf: { metadata: { name: 'write-doc' } }, inputs: { item: tm.ITEM, document: 'spec', docs_repo: p.dir, docs_folder: tm.FOLDER } });
  p.events.emit('run:event', { type: 'workflow.finished', run_id: runId });
}
// publishRun answers nobody: the test waits (bounded) for what it leaves
async function until(check, ms = 20e3) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await check();
    if (got || Date.now() > end) return got;
    await new Promise((r) => setTimeout(r, 100));
  }
}

test('#652 a run\'s document is published when the run ends', async (t) => {
  realRuns(t);
  const tm = team(t);
  const { ana } = tm.people;
  const before = tm.originHead();
  await runEnds(tm, ana, ANA_R1);
  const published = await until(() => tm.originHead() !== before);
  assert.deepEqual([published, tm.originShow(tm.specFile).includes(ANA_R1), tm.originAncestor(before, 'main')], [true, true, true]);
});

test('#652 a run\'s change to the section a person published: a conflict, listed for the conflict screen', async (t) => {
  realRuns(t);
  const tm = team(t);
  const { ana, bruno } = tm.people;
  assert.equal((await bruno.call('docs:apply-request', request(tm, tm.LINES.r1, '**R1. List.** Bruno: every run.', 'msg-b'))).publish?.status, 'pushed');
  const brunoSha = tm.originHead();
  await runEnds(tm, ana, ANA_R1);
  const list = await until(async () => { const l = await ana.call('docs:conflicts', { projectId: 'app' }); return l.length ? l : null; });
  assert.deepEqual((list || []).map((c) => `${c.item}|${c.doc}|${c.section}|${c.theirs?.author}`), [`${tm.ITEM}|spec|Requirements|Bruno`]);
  assert.deepEqual([tm.originHead(), list[0].mine.text.includes(ANA_R1)], [brunoSha, true]);
});
