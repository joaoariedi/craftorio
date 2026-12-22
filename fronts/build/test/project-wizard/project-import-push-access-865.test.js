// #865: the import of a repository the person cannot push to, worked on locally, never recommends pushing after the
// merge and saves push_after_merge=no: the fork offer's "Work locally" (fork declined) or "Only me" picked over the
// recommended fork. On the whole page (project-import-607-page.js: the engine faked at window.api). The DEVELOP facts
// (one person, a develop branch, tests) recommend pushing when the person can push (project-import-questions-607.test.js
// "one person with a develop branch": push yes, unchanged).
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('./project-import-607-page');

const SLOW = { timeout: 60000 };
const NO_PUSH = { push: false };

/** From the screen on to the push question, agreeing with each. */
async function toPush(page) {
  for (let i = 0; i < 25 && !['push', 'summary'].includes(P.screen(page)); i++) await P.answer(page);
  P.onScreen(page, 'push', 'the push question is asked of a project worked on locally');
}

const options = (page) => P.parts(page, 'question-option').map((el) => el.getAttribute('data-option-id'));
const reason = (page) => P.parts(page, 'question-balloon').filter((el) => el.getAttribute('data-kind') === 'reason').map(P.plain).join(' ');

/** On the push question: only "It stays on my computer", marked, said with no push to the platform. */
function onlyLocal(page) {
  assert.deepEqual(options(page), ['no']);
  assert.equal(P.marked(page), 'no');
  assert.match(reason(page), /cannot push/);
  const line = P.plain(P.card(page, 'no'));
  assert.match(line, /merged here, on this computer/);
  assert.doesNotMatch(line, /I push to/);
}

async function saved(page) {
  await P.agree(page);
  await P.activate(page);
  const patch = P.savedPatch(page);
  return { mode: patch.runDefaults?.mode, push: patch.workflowInputs?.feature?.push_after_merge ?? null };
}

test('#865 "Work locally" on a repository I cannot push to: no push recommended, push_after_merge no', SLOW, async () => {
  const page = await P.toQuestions({ facts: P.DEVELOP, access: NO_PUSH, fork: { status: 'declined' } });
  assert.equal(P.marked(page), 'local', 'working locally answers how the changes land');
  await toPush(page);
  onlyLocal(page);
  assert.deepEqual(await saved(page), { mode: 'local', push: 'no' });
});

test('#865 "Only me" picked over the fork on a repository I cannot push to: push_after_merge no', SLOW, async () => {
  const page = await P.toQuestions({ facts: P.DEVELOP, access: NO_PUSH });
  assert.equal(P.marked(page), 'fork');
  await P.answer(page, 'local');
  await toPush(page);
  onlyLocal(page);
  assert.deepEqual(await saved(page), { mode: 'local', push: 'no' });
});

test('#865 "Work locally" with the push permission not known yet: still no push', SLOW, async () => {
  const page = await P.toQuestions({ facts: P.DEVELOP, access: {}, fork: { status: 'declined' } });
  await toPush(page);
  onlyLocal(page);
  assert.deepEqual(await saved(page), { mode: 'local', push: 'no' });
});
