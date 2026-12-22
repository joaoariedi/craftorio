// #608: "How it works", the first section of a project's settings: one row per choice the import asked, each opening the
// import's own question card inside the section, what a choice moves shown before Save, one draft shared with the other
// sections and one api.updateProject. Acceptance tests written before the code.
//
// Seam: the rendered page (project-settings-how-608-page.js), the project's Settings tab opened with openProjectView.
// Data: api.onboardingStatus(id) (the readings; it rejects for a project with no onboarding), api.projectManifest(id),
// api.projectInputHints(id) and the project's record (its settings, `onboarding.picks.answers`).
//
// The data-testid contract (the developer renders exactly these):
// - project-settings-nav-how, project-settings-section-how (project-settings-summary-how: the entry's summary);
// - project-how-row: a <button data-question="<question id>"> holding project-how-label, project-how-value and
//   project-how-reason;
// - project-how-card: the open question (packages/ui-kit/question.js: question-title, question-option with
//   data-option-id and aria-checked, question-recommended, question-main, question-ask-input, question-pick…);
// - project-how-back: back to the list, changing nothing;
// - project-how-changed: what the choices made moved; project-how-changed-item (data-question): before, after and cause;
// - project-how-loading: the readings are being read; project-how-unread: they could not be read.
// The texts compared are packages/shared/i18n/en.json's, written here.
const test = require('node:test');
const assert = require('node:assert/strict');
const { deferred } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
const H = require('./project-settings-how-608-page');

const { ALONE, DEVELOP, TEAM, settingsPage, valueOf } = H;

// the row's value is the option's title, or a short value that starts with No / Yes
const PUSH_NO = /^No\b|It stays on my computer/;
const PUSH_YES = /^Yes\b|It goes to GitHub by itself/;
const says = (value, text) => (text instanceof RegExp ? text.test(value) : value.includes(text));
const fileSays = (inputs) => ({ kinds: { feature: { name: 'feature', inputs } } });
const NOTHING_READ = {
  'no onboarding': { project: { onboarding: null }, api: { onboardingStatus: async () => { throw new Error('This project has no onboarding'); } } },
  'no readings': { api: { onboardingStatus: async () => ({ wizard: null }) } },
};
const modeOf = (record, kind) => record.workflowInputs?.[kind]?.mode ?? record.runDefaults?.mode;

// ---- a, b, c: the section and its rows -------------------------------------------------------------------------------

test('#608 How it works is the first section, open when the settings open with no section asked, with a summary', async () => {
  const page = await settingsPage({ section: null });
  const nav = [...page.document.querySelectorAll('[data-testid^="project-settings-nav-"]')].map((el) => H.attr(el, 'data-testid'));
  const open = [...page.document.querySelectorAll('[data-testid^="project-settings-section-"]')].filter(H.shown).map((el) => H.attr(el, 'data-testid'));
  assert.deepEqual([nav[0], open, H.textOf(H.q(page, 'project-settings-summary-how')) !== ''], ['project-settings-nav-how', ['project-settings-section-how'], true]);
});

test('#608 one row per question that exists for the project, in the import\'s order: the push for one person, none for a team', async () => {
  const ids = async (facts) => H.rowIds(await settingsPage({ facts })).filter((id) => id !== 'tests_where');
  const common = ['tasks', 'changes', 'test_environment', 'production_branch', 'work_branch', 'when_release', 'release_candidate', 'release'];
  assert.deepEqual([await ids(DEVELOP), await ids(TEAM)], [
    [...common, 'test_order', 'push', 'ai_merge'],
    [...common, 'publisher', 'test_order', 'ai_merge'],
  ]);
});

test('#608 where the tests run has a row only for a project that works by pull request and tests there', async () => {
  const has = async (facts) => H.rowIds(await settingsPage({ facts })).includes('tests_where');
  assert.deepEqual([await has(TEAM), await has(DEVELOP)], [true, false]);
});

test('#608 a row is a button with its label, its value and its reason in the import\'s words', async () => {
  const page = await settingsPage();
  const incomplete = H.rows(page).filter((el) => el.tagName.toUpperCase() !== 'BUTTON'
    || ['label', 'value', 'reason'].some((what) => !H.textOf(el.querySelector(`[data-testid="project-how-${what}"]`)))).map((el) => H.attr(el, 'data-question'));
  assert.equal(valueOf(page, 'test_order').includes('After the code'), true, valueOf(page, 'test_order'));
  assert.equal(valueOf(page, 'work_branch').includes('develop'), true, valueOf(page, 'work_branch'));
  assert.deepEqual(incomplete, []);
});

test('#608 the reason tells the recommended value, the person\'s own choice and the repository\'s file apart', async () => {
  const recommended = H.reasonOf(await settingsPage(), 'test_order');
  const own = H.reasonOf(await settingsPage({ answers: { test_order: 'before' }, feature: { test_order: 'e2e_first' } }), 'test_order');
  const file = H.reasonOf(await settingsPage({ feature: { test_order: undefined }, manifest: fileSays({ test_order: 'e2e_first' }) }), 'test_order');
  assert.equal(recommended.includes('It is the fastest, and the tests come with each change.'), true, recommended);
  assert.match(own, /you chose|your (own )?choice/i);
  assert.match(file, /repository/i);
  assert.equal(new Set([recommended, own, file]).size, 3);
});

// ---- d, e: the card --------------------------------------------------------------------------------------------------

test('#608 a click on a row opens the import\'s question in the section: its title, its options in order, the value in force marked, Recommended', async () => {
  const page = await settingsPage({ answers: { changes: 'solo-pr' }, project: { runDefaults: { base_branch: 'develop', mode: 'remote' } } });
  await H.open(page, 'changes');
  assert.equal(H.textOf(H.inCard(page, 'question-title')[0]), 'Do you work alone or in a team?');
  assert.deepEqual(H.inCard(page, 'question-option').map((el) => H.attr(el, 'data-option-id')), ['local', 'solo-pr', 'team-direct', 'remote']);
  assert.deepEqual(H.checked(page), ['solo-pr']);
  assert.deepEqual(H.inCard(page, 'question-recommended').map((el) => H.attr(el.closest('[data-testid="question-option"]'), 'data-option-id')), ['local']);
});

test('#608 the open card takes the focus; back returns to the list with the focus on its row and no unsaved change', async () => {
  const page = await settingsPage();
  await H.open(page, 'test_order');
  const focusInCard = !!page.document.activeElement?.closest?.('[data-testid="project-how-card"]');
  await H.back(page);
  const focused = page.document.activeElement?.closest?.('[data-testid="project-how-row"]');
  assert.deepEqual([focusInCard, H.partShown(page, 'project-how-card'), H.attr(focused, 'data-question'), H.unsaved(page), H.updates(page).length], [true, false, 'test_order', false, 0]);
});

test('#608 a question typed to the Oracle in the card is no unsaved change', async () => {
  const page = await settingsPage();
  await H.open(page, 'test_order');
  await H.press(H.inCard(page, 'question-open')[0], 'Ask the Oracle (question-open)');
  const input = H.inCard(page, 'question-ask-input')[0];
  assert.equal(!!input, true, 'the card has the line to write to the Oracle (question-ask-input)');
  page.dom.type(input, 'Why after?');
  await H.leave(page, input);
  assert.equal(H.unsaved(page), false);
});

test('#608 filtering the branches in the card is no unsaved change', async () => {
  const page = await settingsPage();
  await H.open(page, 'work_branch');
  const filter = await H.filterBranches(page, 'sta');
  await H.leave(page, filter);
  assert.equal(H.unsaved(page), false);
});

// ---- f, g: what a choice moves, and the push ----------------------------------------------------------------------------

test('#608 confirming an option shows what it moves, with before, after and cause, before Save and with nothing sent', async () => {
  const page = await settingsPage({ answers: { ai_merge: 'see_first' } });
  await H.choose(page, 'test_environment', 'none');
  // the push recommended moves too (yes → no), but the push in force already was no: it is not said to have changed
  assert.deepEqual([H.partShown(page, 'project-how-changed'), H.movedIds(page)], [true, ['release', 'release_candidate']]);
  const release = H.movedText(page, 'release');
  assert.match(release, /Milestone · tag \+ notes.*Release candidate · then stable/);
  const candidate = H.movedText(page, 'release_candidate');
  assert.match(candidate, /\bNo\b.*\bYes\b/);
  assert.match(candidate, /no test environment/i, 'the cause: the answer that moved it');
  assert.deepEqual([H.unsaved(page), H.updates(page).length], [true, 0]);
});

test('#608 publishing on each change moves how a version goes out', async () => {
  const page = await settingsPage({ facts: ALONE });
  await H.choose(page, 'when_release', 'each');
  assert.deepEqual([H.movedIds(page), valueOf(page, 'release').includes('Per merge · tag + notes')], [['release'], true]);
});

test('#608 an option that moves nothing else shows no list of what changed', async () => {
  const page = await settingsPage();
  await H.choose(page, 'test_order', 'before');
  assert.deepEqual([valueOf(page, 'test_order').includes('Before the code'), H.partShown(page, 'project-how-changed'), H.movedIds(page)], [true, false, []]);
});

test('#608 a choice the person set themselves stays when its recommendation moves, and is not listed', async () => {
  const page = await settingsPage({ answers: { ai_merge: 'always' }, project: { autoMerge: { enabled: true } } });
  await H.choose(page, 'test_environment', 'none');
  assert.deepEqual([H.movedIds(page), valueOf(page, 'ai_merge').includes('Yes, always')], [['release', 'release_candidate'], true]);
});

test('#608 a choice the person had set that the new answer makes unavailable moves, and the list says so', async () => {
  const page = await settingsPage({ access: { push: false }, answers: { changes: 'local', ai_merge: 'always' }, project: { autoMerge: { enabled: true } } });
  await H.choose(page, 'changes', 'fork');
  assert.equal(H.movedIds(page).includes('ai_merge'), true, H.movedIds(page).join(', ') || 'nothing listed');
  assert.match(H.movedText(page, 'ai_merge'), /Yes, always.*No\b/);
  assert.match(valueOf(page, 'ai_merge'), /^No\b/);
});

test('#608 picking the recommended work branch leaves the auto-merge off when no production branch is set, saved too', async () => {
  // the project runs on develop, the readings recommend main, and main goes to the customers: production follows the pick
  const facts = { ...DEVELOP, testBranch: 'no', baseBranch: 'main' };
  const page = await settingsPage({ facts, project: { productionBranch: null, runDefaults: { base_branch: 'develop', mode: 'local' } } });
  const before = [valueOf(page, 'work_branch'), valueOf(page, 'ai_merge')];
  await H.chooseBranch(page, 'work_branch', 'main');
  const after = [valueOf(page, 'work_branch'), valueOf(page, 'ai_merge')];
  const moved = H.movedIds(page).includes('ai_merge');
  const ticked = page.$('#ps-auto-merge').checked;
  await H.save(page);
  assert.deepEqual({ before, after, moved, ticked, updates: H.updates(page).length, base: page.record.project.runDefaults.base_branch, saved: page.record.project.autoMerge.enabled },
    { before: ['develop', 'No, it waits for your yes'], after: ['main', 'No, it waits for your yes'], moved: false, ticked: false, updates: 1, base: 'main', saved: false });
});

test('#608 the push with nothing saved is "no" though the rules recommend yes, and opening its card does not turn it on', async () => {
  const page = await settingsPage();
  const before = valueOf(page, 'push');
  await H.open(page, 'push');
  const marked = H.checked(page);
  await H.back(page);
  await H.params(page);
  assert.deepEqual([says(before, PUSH_NO), marked, H.unsaved(page), H.pressed(page, 'push_after_merge', 'yes')], [true, ['no'], false, 'false']);
});

test('#608 the push is "yes" when the project saved it or the repository\'s file gives it', async () => {
  const saved = valueOf(await settingsPage({ feature: { push_after_merge: 'yes' } }), 'push');
  const given = valueOf(await settingsPage({ manifest: fileSays({ push_after_merge: 'yes' }) }), 'push');
  assert.deepEqual([says(saved, PUSH_YES), says(given, PUSH_YES)], [true, true], `${saved} / ${given}`);
});

test('#608 a repository the person cannot push to is not offered the push', async () => {
  const page = await settingsPage({ access: { push: false }, answers: { changes: 'local' } });
  const value = valueOf(page, 'push');
  await H.open(page, 'push');
  const yes = H.option(page, 'yes');
  assert.deepEqual([says(value, PUSH_NO), !!H.option(page, 'no'), !yes || H.attr(yes, 'aria-disabled') === 'true'], [true, true, true]);
});

// ---- h: one draft with the other sections, both ways -----------------------------------------------------------------------

test('#608 a choice made here shows in Parameters, General and Advanced before Save', async () => {
  const page = await settingsPage();
  await H.choose(page, 'test_order', 'before');
  await H.choose(page, 'push', 'yes');
  await H.chooseBranch(page, 'work_branch', 'stage');
  await H.chooseBranch(page, 'production_branch', 'homolog');
  await H.choose(page, 'ai_merge', 'ask_when_unsure');
  await H.params(page);
  assert.deepEqual([H.pressed(page, 'test_order', 'e2e_first'), H.pressed(page, 'push_after_merge', 'yes')], ['true', 'true']);
  assert.deepEqual([page.$('#ps-base').value, page.$('#ps-production-branch').value, page.$('#ps-auto-merge').checked], ['stage', 'homolog', true]);
  await H.go(page, 'how');
  await H.choose(page, 'changes', 'remote');
  await H.params(page);
  assert.equal(H.pressed(page, 'mode', 'remote'), 'true');
  assert.equal(H.updates(page).length, 0);
});

test('#608 a change made in Parameters, General and Advanced shows here before Save', async () => {
  const page = await settingsPage();
  await H.params(page);
  await H.click(page, 'param-tile-test_order-e2e_first');
  await H.click(page, 'param-tile-push_after_merge-yes');
  await H.go(page, 'general');
  await H.typeIn(page, '#ps-base', 'stage');
  await H.typeIn(page, '#ps-production-branch', 'homolog');
  await H.go(page, 'advanced');
  await H.click(page, 'project-auto-merge-toggle');
  await H.go(page, 'how');
  const said = { test_order: 'Before the code', push: PUSH_YES, work_branch: 'stage', production_branch: 'homolog', ai_merge: 'Yes, and call me when in doubt' };
  assert.deepEqual(Object.entries(said).filter(([id, text]) => !says(valueOf(page, id), text)).map(([id]) => `${id}: ${valueOf(page, id)}`), []);
  await H.params(page);
  await H.click(page, 'param-tile-mode-remote');
  await H.go(page, 'how');
  // the parameter says only that each change is a pull request, not whether the person works in a team
  assert.match(valueOf(page, 'changes'), /^(In a team(?!, straight)|Alone, by pull request)/);
  assert.equal(H.updates(page).length, 0);
});

test('#608 Feature\'s own mode wins over the project\'s run default', async () => {
  const page = await settingsPage({ facts: TEAM, feature: { mode: 'remote' }, fix: { mode: 'remote' }, project: { runDefaults: { base_branch: 'main', mode: 'local' } } });
  assert.match(valueOf(page, 'changes'), /^In a team(?!, straight)/);
});

// ---- i, j, k: Save and Discard ------------------------------------------------------------------------------------------

const releaseOf = (p) => p.workflows?.find((w) => w.name === 'release')?.variant;
const SENSITIVE = { ...DEVELOP, sensitive: ['src/pay.js'] };
// [the row, the option, the setting it lands in (read from the saved record), its value there, the row's value then, facts]
const SETTINGS = [
  ['changes', 'remote', (p) => [modeOf(p, 'feature'), modeOf(p, 'fix')].join(), 'remote,remote', 'In a team'],
  ['test_order', 'before', (p) => p.workflowInputs?.feature?.test_order, 'e2e_first', 'Before the code'],
  ['push', 'yes', (p) => p.workflowInputs?.feature?.push_after_merge, 'yes', PUSH_YES],
  ['ai_merge', 'ask_when_unsure', (p) => p.autoMerge?.enabled, true, 'Yes, and call me when in doubt'],
  ['release', 'train', releaseOf, 'train', 'Release train · tag + notes'],
  ['work_branch', 'stage', (p) => p.runDefaults?.base_branch, 'stage', 'stage'],
  ['production_branch', 'homolog', (p) => p.productionBranch, 'homolog', 'homolog'],
  ['ask_first', 'none', (p) => JSON.stringify(p.sensitivePaths), '[]', 'No part marked', SENSITIVE],
];
for (const [id, option, read, expected, text, facts = DEVELOP] of SETTINGS) {
  test(`#608 Save sends "${id}" to its setting in one update, and the settings opened again show it`, async () => {
    const page = await settingsPage({ facts, project: { sensitivePaths: ['src/pay.js'] } });
    await (id.endsWith('_branch') ? H.chooseBranch : H.choose)(page, id, option);
    await H.save(page);
    assert.deepEqual([H.updates(page).length, read(page.record.project)], [1, expected]);
    const again = await H.reopen(page, facts);
    assert.equal(says(valueOf(again, id), text), true, valueOf(again, id));
  });
}

// the choices no setting holds, or holds with less detail: kept with the import's answers
const ANSWERS = [
  ['when_release', 'date', 'On a fixed date'],
  ['test_environment', 'none', 'No'],
  ['release_candidate', 'on', 'Yes'],
  ['tasks', 'local', /Craftorio|this computer/],
  ['changes', 'solo-pr', 'Alone, by pull request'],
  ['ai_merge', 'always', 'Yes, always'],
  ['publisher', 'ai', 'The AI', TEAM],
];
for (const [id, option, text, facts = DEVELOP] of ANSWERS) {
  test(`#608 Save keeps "${id}: ${option}" with the import's answers in one update, and the settings opened again show it`, async () => {
    const page = await settingsPage({ facts });
    await H.choose(page, id, option);
    await H.save(page);
    assert.equal(H.updates(page).length, 1);
    assert.equal(page.record.project.onboarding?.picks?.answers?.[id], option);
    const again = await H.reopen(page, facts);
    assert.equal(text instanceof RegExp ? text.test(valueOf(again, id)) : valueOf(again, id).startsWith(text), true, valueOf(again, id));
  });
}

test('#608 Save keeps the rest of the import\'s record: its step, finished, the fork choice, the other picks and answers', async () => {
  const page = await settingsPage({ answers: { tasks: 'local' }, forkChoice: 'declined' });
  const before = H.clone(page.record.project.onboarding);
  await H.choose(page, 'when_release', 'date');
  await H.save(page);
  const { picks, ...after } = page.record.project.onboarding;
  const { answers, ...others } = picks;
  const { answers: _was, ...othersBefore } = before.picks;
  assert.deepEqual([H.updates(page).length, after.step, after.finished, after.forkChoice, answers.tasks, answers.when_release], [1, 'summary', true, 'declined', 'local', 'date']);
  for (const [key, value] of Object.entries(othersBefore)) assert.deepEqual(others[key], value, `the pick "${key}" is kept`);
});

test('#608 only the folder: what moves is listed, going back keeps the repository address, and Save clears it', async () => {
  // the project came in by its folder, the only way "Where it comes from" is asked
  const opts = { picks: { viaFolder: true } };
  const back = await settingsPage(opts);
  const address = back.record.project.repo;
  await H.choose(back, 'source', 'folder');
  assert.equal(H.movedIds(back).includes('tasks'), true, H.movedIds(back).join(', ') || 'nothing listed');
  await H.choose(back, 'source', 'repository');
  await H.choose(back, 'test_order', 'before');
  await H.save(back);
  const folder = await settingsPage(opts);
  await H.choose(folder, 'source', 'folder');
  await H.save(folder);
  assert.deepEqual([address !== '', back.record.project.repo, folder.record.project.repo], [true, address, '']);
});

test('#608 a choice with no setting is kept for a project that never had an import, which stays active', async () => {
  const opts = NOTHING_READ['no onboarding'];
  const page = await settingsPage(opts);
  await H.choose(page, 'when_release', 'date');
  await H.save(page);
  const { onboarding } = page.record.project;
  // an onboarding that is not finished makes the project inactive (packages/engine/domains/project/projects.js)
  assert.deepEqual([H.updates(page).length, onboarding?.picks?.answers?.when_release, onboarding?.finished], [1, 'date', true]);
});

test('#608 a change here erases no other setting: merge method and score, workflows per type, commands, other parameters, sensitive paths', async () => {
  const saved = {
    runDefaults: { base_branch: 'develop', mode: 'local', test_command: 'npm run unit', check_command: 'npm run check', base_behind: 'update' },
    autoMerge: { enabled: false, method: 'rebase', require_review_score: 4 },
    sensitivePaths: ['src/pay.js', 'db/schema.sql'],
    workflowKinds: { refactor: { name: 'my-refactor', inputs: {} } },
  };
  const page = await settingsPage({ facts: SENSITIVE, feature: { novel_knob: 'beta' }, fix: { hotfix_lane: 'fast' }, project: saved });
  await H.choose(page, 'ai_merge', 'ask_when_unsure');
  await H.choose(page, 'test_order', 'before');
  await H.save(page);
  const p = page.record.project;
  assert.deepEqual(H.clone([
    H.updates(page).length, p.autoMerge, p.workflowKinds?.refactor?.name, p.runDefaults?.test_command, p.runDefaults?.check_command, p.runDefaults?.base_behind,
    p.workflowInputs?.feature?.novel_knob, p.workflowInputs?.fix?.hotfix_lane, p.sensitivePaths,
  ]), [1, { enabled: true, method: 'rebase', require_review_score: 4 }, 'my-refactor', 'npm run unit', 'npm run check', 'update', 'beta', 'fast', saved.sensitivePaths]);
});

test('#608 Discard puts the rows and the parameters back, nothing sent', async () => {
  const page = await settingsPage();
  await H.choose(page, 'test_order', 'before');
  await H.choose(page, 'when_release', 'date');
  assert.equal(H.unsaved(page), true, 'the choices are unsaved changes');
  await H.click(page, 'project-settings-discard');
  const back = [valueOf(page, 'test_order').includes('After the code'), valueOf(page, 'when_release').includes('When I decide'), H.partShown(page, 'project-how-changed')];
  await H.params(page);
  assert.deepEqual([...back, H.pressed(page, 'test_order', 'code_first'), H.unsaved(page), H.updates(page).length], [true, true, false, 'true', false, 0]);
});

// ---- l: what is being read, missing or refused -----------------------------------------------------------------------------

test('#608 the section says it is reading while the import\'s readings are on their way, then lists the choices', async () => {
  const status = deferred();
  const page = await settingsPage({ api: { onboardingStatus: () => status.promise } });
  const loading = H.partShown(page, 'project-how-loading');
  status.resolve(page.state());
  await H.settle(40);
  assert.deepEqual([loading, H.partShown(page, 'project-how-loading'), H.rowIds(page).includes('changes')], [true, false, true]);
});

for (const [name, opts] of Object.entries(NOTHING_READ)) {
  test(`#608 a project with ${name} lists its choices from its settings`, async () => {
    const page = await settingsPage({ ...opts, feature: { test_order: 'e2e_first' } });
    assert.deepEqual([valueOf(page, 'test_order').includes('Before the code'), valueOf(page, 'work_branch').includes('develop'), H.partShown(page, 'project-how-loading')], [true, true, false]);
  });
}

test('#608 readings that could not be read leave the saved values, with a line saying so', async () => {
  const page = await settingsPage({ feature: { test_order: 'e2e_first' }, api: { onboardingStatus: async () => { throw new Error('engine gone'); } } });
  assert.deepEqual([H.partShown(page, 'project-how-unread'), valueOf(page, 'test_order').includes('Before the code')], [true, true]);
});

test('#608 a Save that fails keeps the choices unsaved and shows the error', async () => {
  const page = await settingsPage({ api: { updateProject: async () => { throw new Error('disk full'); } } });
  await H.choose(page, 'test_order', 'before');
  await H.save(page);
  assert.deepEqual([valueOf(page, 'test_order').includes('Before the code'), H.unsaved(page), H.textOf(page.$('#ps-error')).includes('disk full')], [true, true, true]);
});

// ---- m, n: the words, and kinds with different modes --------------------------------------------------------------------------

for (const lang of ['en', 'pt-BR']) {
  test(`#608 the section in ${lang} says "merge" and shows no raw text key, in the list and in a card`, async () => {
    const page = await settingsPage({ lang });
    const list = H.textOf(H.how(page)) + H.textOf(H.q(page, 'project-settings-nav-how'));
    await H.open(page, 'ai_merge');
    const text = `${list} ${H.textOf(H.card(page))}`;
    const keys = text.match(/\b(?:project_import|project\.(?:settings|how)_|question\.[a-z]|onboarding\.[a-z])\w*/g) || [];
    assert.deepEqual([keys, /\bmerges?\b/i.test(list), /mescla|fundir|fus[aã]o/i.test(text)], [[], true, false]);
    assert.equal(H.textOf(H.inCard(page, 'question-title')[0]), lang === 'en' ? 'May the AI merge by itself?' : 'A IA pode fazer o merge sozinha?');
  });
}

test('#608 a project on GitLab reads "merge request", never "pull request"', async () => {
  const page = await settingsPage({ facts: TEAM, project: { repo: 'https://gitlab.com/acme/web-shop.git' } });
  const list = H.textOf(H.how(page));
  await H.open(page, 'changes');
  const text = `${list} ${H.textOf(H.card(page))}`;
  assert.deepEqual([/merge request/i.test(text), /pull request/i.test(text)], [true, false]);
});

test('#608 with Feature and Fix in different modes the row shows Feature\'s and says Fix differs', async () => {
  const differs = await settingsPage({ facts: TEAM, feature: { mode: 'remote' }, fix: { mode: 'local' } });
  const agrees = await settingsPage({ facts: TEAM, feature: { mode: 'remote' }, fix: { mode: 'remote' } });
  assert.match(valueOf(differs, 'changes'), /^In a team(?!, straight)/);
  assert.deepEqual([/\bFix\b/.test(H.textOf(H.row(differs, 'changes'))), /\bFix\b/.test(H.textOf(H.row(agrees, 'changes')))], [true, false]);
});

test('#608 changing how the work lands applies to Feature and Fix', async () => {
  const page = await settingsPage({ facts: TEAM, feature: { mode: 'remote' }, fix: { mode: 'local' } });
  await H.choose(page, 'changes', 'solo-pr');
  const tiles = [];
  for (const kind of ['feature', 'fix']) {
    await H.params(page, kind);
    tiles.push(H.pressed(page, 'mode', 'remote'));
  }
  await H.save(page);
  assert.deepEqual([tiles, modeOf(page.record.project, 'feature'), modeOf(page.record.project, 'fix')], [['true', 'true'], 'remote', 'remote']);
});
