// #608: details of Project settings › How it works the acceptance tests (project-settings-how-608.test.js) do not reach:
// the run default of the mode, the production branch that is the base's while none is set, an answer put back, and a
// setting whose option the rules say does not exist. Same page helper.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./project-settings-how-608-page');

const { TEAM, settingsPage, valueOf } = H;

test('#608 how you work changed here is the run default too, for the kinds of work with no mode of their own', async () => {
  const page = await settingsPage();
  await H.choose(page, 'changes', 'remote');
  await H.save(page);
  assert.equal(page.record.project.runDefaults.mode, 'remote');
});

test('#608 the run default of the mode is left alone when how you work was not changed here', async () => {
  const page = await settingsPage();
  await H.params(page);
  await H.click(page, 'param-tile-mode-remote');
  await H.save(page);
  assert.equal(page.record.project.runDefaults.mode, 'local');
});

test('#608 an answer put back as it was is no unsaved change', async () => {
  const page = await settingsPage();
  for (const [id, option, back] of [['push', 'yes', 'no'], ['when_release', 'date', 'decide'], ['ai_merge', 'always', 'see_first'], ['changes', 'remote', 'local']]) {
    await H.choose(page, id, option);
    assert.equal(H.unsaved(page), true, `${id}: ${option}`);
    await H.choose(page, id, back);
    assert.equal(H.unsaved(page), false, `${id} back to ${back}`);
  }
});

test('#608 with no production branch set, production is the base branch, and moves with it', async () => {
  const page = await settingsPage({ project: { productionBranch: null } });
  assert.equal(valueOf(page, 'production_branch'), 'develop');
  await H.chooseBranch(page, 'work_branch', 'stage');
  assert.equal(valueOf(page, 'production_branch'), 'stage');
  assert.deepEqual(H.movedIds(page), ['production_branch']);
});

test('#608 a branch said to be the test branch leaves production where it was, and says it', async () => {
  const page = await settingsPage({ project: { productionBranch: null } });
  await H.open(page, 'test_environment');
  await H.press(H.option(page, 'branch'), 'the option branch');
  await H.filterBranches(page, 'stage');
  await H.press(H.inCard(page, 'question-pick-item').find((el) => el.getAttribute('data-value') === 'stage'), 'the branch stage');
  if (H.partShown(page, 'project-how-card')) await H.press(H.inCard(page, 'question-main')[0], 'the main button');
  assert.deepEqual([valueOf(page, 'work_branch'), valueOf(page, 'production_branch')], ['stage', 'develop']);
  await H.save(page);
  assert.equal(page.record.project.productionBranch, 'develop');
});

test('#608 a saved setting whose option does not exist for the project is still the value shown', async () => {
  const page = await settingsPage({ facts: TEAM, feature: { mode: 'local' }, fix: { mode: 'local' }, project: { autoMerge: { enabled: true } }, access: { push: false } });
  await H.params(page);
  await H.click(page, 'param-tile-mode-fork');
  await H.go(page, 'how');
  assert.match(valueOf(page, 'ai_merge'), /^Yes/);
});

test('#608 the answers of a mode changed in Parameters and saved do not stay on the old one', async () => {
  const page = await settingsPage({ answers: { changes: 'solo-pr' }, feature: { mode: 'remote' }, fix: { mode: 'remote' } });
  assert.match(valueOf(page, 'changes'), /^Alone, by pull request/);
  await H.params(page);
  await H.click(page, 'param-tile-mode-local');
  await H.go(page, 'how');
  assert.match(valueOf(page, 'changes'), /^Alone(?!, by)/);
});

test('#608 the base put back to the recommended branch takes production along, and the old one is not kept with the answers', async () => {
  const facts = { ...H.DEVELOP, testBranch: 'no', baseBranch: 'main' };
  const page = await settingsPage({ facts, answers: { production_branch: 'develop' }, project: { productionBranch: null, runDefaults: { base_branch: 'develop', mode: 'local' } } });
  await H.chooseBranch(page, 'work_branch', 'main');
  assert.equal(valueOf(page, 'production_branch'), 'main');
  await H.save(page);
  const { productionBranch, onboarding } = page.record.project;
  assert.deepEqual([productionBranch || null, onboarding.picks.answers.production_branch], [null, undefined]);
});

// a tile of the Release row of Workflows
async function releaseInWorkflows(page, style) {
  await H.go(page, 'workflows');
  await H.press(page.$(`[data-testid="settings-workflow-row-release"] [data-value="${style}"]`), `the release style ${style}`);
  await H.go(page, 'how');
}

test('#608 a release style picked in Workflows says when a version goes out, over the answer kept, and is saved so', async () => {
  const page = await settingsPage({ answers: { tasks: 'local', when_release: 'date' } });
  assert.match(valueOf(page, 'when_release'), /On a fixed date/);
  await releaseInWorkflows(page, 'per-merge');
  assert.doesNotMatch(valueOf(page, 'when_release'), /On a fixed date/);
  await H.save(page);
  const { answers } = page.record.project.onboarding.picks;
  assert.deepEqual([answers.when_release, answers.tasks, H.updates(page).length], ['each', 'local', 1]);
});

test('#608 a release style picked in Workflows and put back leaves the answer kept', async () => {
  const page = await settingsPage({ answers: { when_release: 'date' } });
  await releaseInWorkflows(page, 'per-merge');
  await releaseInWorkflows(page, 'milestone');
  assert.deepEqual([/On a fixed date/.test(valueOf(page, 'when_release')), H.unsaved(page)], [true, false]);
});

test('#608 a release style changed in Workflows makes no import record for a project without one', async () => {
  const page = await settingsPage({ project: { onboarding: null } });
  await releaseInWorkflows(page, 'per-merge');
  await H.save(page);
  assert.deepEqual([H.updates(page).length, page.record.project.onboarding || null], [1, null]);
});

test('#608 readings that could not be read keep the rows of the sensitive paths and of the tests on CI saved', async () => {
  const saved = { runDefaults: { base_branch: 'develop', mode: 'remote', tests_where: 'ci' }, sensitivePaths: ['src/pay/'] };
  const page = await settingsPage({ feature: { mode: 'remote' }, project: saved, api: { onboardingStatus: async () => { throw new Error('engine gone'); } } });
  const ids = H.rowIds(page);
  assert.deepEqual([H.partShown(page, 'project-how-unread'), ids.includes('ask_first'), ids.includes('tests_where')], [true, true, true]);
  await H.open(page, 'ask_first');
  assert.deepEqual(H.checked(page), ['marked']);
});

test('#608 with the readings not read, the card of the sensitive paths names the ones saved', async () => {
  const page = await settingsPage({ project: { sensitivePaths: ['src/pay/'] }, api: { onboardingStatus: async () => { throw new Error('engine gone'); } } });
  await H.open(page, 'ask_first');
  const line = H.textOf(H.option(page, 'marked').querySelector('.question-option-line'));
  assert.equal(line.includes('src/pay/'), true, `the line of "marked": "${line}"`);
});

test('#608 with the readings read, the card of the sensitive paths names every one saved, not the ones found', async () => {
  const facts = { ...H.DEVELOP, sensitive: ['db/schema.sql'] };
  const page = await settingsPage({ facts, project: { sensitivePaths: ['src/pay/', 'src/auth/'] } });
  await H.open(page, 'ask_first');
  const line = H.textOf(H.option(page, 'marked').querySelector('.question-option-line'));
  assert.deepEqual(['src/pay/', 'src/auth/', 'db/schema.sql'].map((where) => line.includes(where)), [true, true, false], line);
});

test('#608 a release style picked in its card leaves when a version goes out as the person said', async () => {
  const page = await settingsPage({ answers: { when_release: 'date' } });
  await H.choose(page, 'release', 'train');
  assert.match(valueOf(page, 'when_release'), /On a fixed date/);
  await H.save(page);
  const { onboarding, workflows } = page.record.project;
  assert.deepEqual([onboarding.picks.answers.when_release, workflows.find((w) => w.name === 'release').variant], ['date', 'train']);
});

test('#608 Enter on the marked option of a card keeps it: the list again, the focus on its row, no unsaved change', async () => {
  const page = await settingsPage();
  await H.open(page, 'test_order');
  const marked = H.option(page, H.checked(page)[0]);
  marked.focus();
  page.dom.keydown(marked, 'Enter');
  await H.settle(20);
  const focused = page.document.activeElement?.closest?.('[data-testid="project-how-row"]');
  assert.deepEqual([H.partShown(page, 'project-how-card'), H.attr(focused, 'data-question'), H.unsaved(page)], [false, 'test_order', false]);
});

test('#608 leaving the section with a question open answers nothing and lists the choices again', async () => {
  const page = await settingsPage();
  await H.open(page, 'test_order');
  await H.press(H.option(page, 'before'), 'the option before');
  await H.go(page, 'general');
  await H.go(page, 'how');
  assert.deepEqual([H.partShown(page, 'project-how-card'), valueOf(page, 'test_order'), H.unsaved(page)], [false, 'After the code', false]);
});
