// Steps of fronts/plan/features/docs.feature (#647, write doc phase 1): Plan & Design > Documents, the
// editor of an item's intent and spec with the writer's chat, the changes by request, the unreviewed
// queue and the SDLC gates (docs/work/write-doc/spec.md R1, R8-R13). Opening the screen reuses
// app.steps.js ("I open {string} in the sidebar"). The run is simulated (CRAFTORIO_SIMULATION_ONLY):
// the writer's draft, its turns and the review come from the mock provider.
//
// Assumes these data-testids (the developer adds them; skills/ui-conventions):
//   docs-new-item                  (#319) the New item composer on top of the list, data-moment="idea" (#364 docs-new-another)
//                                  (see the #319 block below for its controls)
//   docs-item-card                 (#319) an item's card in the list, data-item (its folder) and data-state; its
//                                  title (docs-item-title), its actions as buttons named by their label
//                                  (data-action="<id>", e.g. "Write the spec")
//   doc-editor                     the editor, data-stage="intent|spec"; the reader's <iframe> inside
//                                  it renders the document (headings by role, blocks with data-src)
//   doc-selection-chip             the selection chip above the writer's chat (shown once a passage
//                                  is selected on the page)
//   agent-chat-input, -send,       the writer's chat (packages/ui-kit/agent-chat.js) inside doc-editor
//   agent-chat-messages
//   doc-changes                    the changes by request; doc-change one entry per request (its text
//                                  holds the request), inside it doc-undo-change ("Undo this change");
//                                  #362 drawn in the git view only (the "Compare versions" tab, doc-versions)
//   doc-unreviewed-count           the count of unreviewed changes, in words ("1 change to review")
//   (#366: no "Send to review" any more: the reviewer runs right after the draft and the editor opens on the
//   reviewed draft, its verdict and open notes shown, see the #329 block below)
//   docs-review-stale              (#366) inside docs-review-verdict (#329), once the text changed after the review:
//                                  says the verdict was given "before your changes" (absent while the review is current)
//   docs-review-again              (#366) "Review again", the next step bar's secondary (ghost) button once the
//                                  text changed after the review; absent while the review is current
//   doc-gate-accept                the approval gate's button: "Accept intent" or "Sign off spec" (#329 the sign-off
//                                  is the next step bar's docs-next-step once no review note is open)
//   doc-status                     the document's status ("Draft", "Accepted", "Signed off")
//   doc-folder                     (#264) the editor head's folder of the document, under its title
//                                  ("docs/work/<item>/", or the project's own documents folder)
// After the sign-off, "Create epic and phase issues" and "Start the Build" are buttons of doc-editor,
// found by their names.
//
// The accepted intent of scenario 2 is seeded as files committed to the demo project's folder (a git
// repository, fixed identity), the way an earlier run would have left it; nothing else is seeded.

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { execFileSync } = require('child_process');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('../../../../features/steps/fixtures');
const { projectSettings, revealInProjectSettings } = require('../../../../features/support/project-page');
// a size off by a pixel or two still matches the baseline (features/support/baseline-size.js)
const { fitToBaseline } = require('../../../../features/support/baseline-size');

const RUN_TIMEOUT = 60000; // a simulated writer's or reviewer's turn
const TURN_TIMEOUT = 120000; // #328 the same with slow simulated turns (run-pause.steps.js's TURN_TIMEOUT)
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const slugOf = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const editor = (page) => page.getByTestId('doc-editor');
const reader = (page) => editor(page).locator('iframe').first().contentFrame();
const heading = (page, name) => reader(page).getByRole('heading', { name: new RegExp(`^\\s*${escapeRe(name)}\\s*$`) });
// the section's first block below its heading (a paragraph or a list the reader tagged with data-src)
const firstBlock = (page, section) => heading(page, section).locator('xpath=following-sibling::*[@data-src][1]');
const chat = (page) => editor(page);
const changes = (page) => editor(page).getByTestId('doc-changes');
const change = (page, text) => changes(page).getByTestId('doc-change').filter({ hasText: text });
// #319: an item of the list is a card (it was a one-line row, docs-item)
const CARD = 'docs-item-card';
const item = (page, title) => page.getByTestId(CARD).filter({ hasText: title });
const composer = (page) => page.getByTestId('docs-new-item');
// #325 the section list on the left (one docs-section-item per `##` heading) and the label of the review request
const sectionList = (page) => page.getByTestId('docs-section-list');
const sectionItem = (page, name) => sectionList(page).getByTestId('docs-section-item')
  .filter({ has: page.getByText(name, { exact: true }) });

// git in the project's folder with a fixed identity, never the machine's config
// #652 `who`: another person's commit ({ name, date }: a teammate publishing to the documents' remote)
function git(e2e, cwd, args, who = null) {
  const config = path.join(e2e.scratch, 'empty.gitconfig');
  if (!fs.existsSync(config)) fs.writeFileSync(config, '');
  const date = who?.date || '2026-10-01T10:00:00Z';
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  if (who?.name) {
    const email = `${slugOf(who.name)}@example.com`;
    Object.assign(env, { GIT_AUTHOR_NAME: who.name, GIT_COMMITTER_NAME: who.name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_EMAIL: email });
  }
  return execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', '-c', 'core.autocrlf=false', ...args], { cwd, env, encoding: 'utf8' }).trim();
}

const demoFolder = (e2e) => {
  const folder = e2e.project && e2e.project.folder;
  expect(folder, 'the demo project has a folder').toBeTruthy();
  return folder;
};

// #264 a draft keeps the inline YAML comment the writer's template gives its status line (as the
// project's own docs/work/*/intent.md do): the app shows the status without it
const STATUS_COMMENT = { draft: '          # the owner\'s decisions: accepted, or back to the writer' };

// #327 the open decisions of a draft, as the writers write them (**D<n>. question**, then its recommended option and
// its alternatives, the house format of docs/write-doc-proposal-2026-10): each one becomes an option card
// #374 D1's recommendation is a longer sentence starting in lower case: its option's short label is its first clause,
// capitalised ("The runs shown on the Runs screen"), the whole sentence its full text
const OPEN_DECISIONS = {
  en: [
    '**D1. Which runs the file holds**',
    '- **Recommended:** the runs shown on the Runs screen, with the filters the person set there.',
    '- Alternatives:',
    '  - Every run of the project.',
    '  - The runs of the last 30 days.',
    '',
    '**D2. The separator between the columns**',
    '- **Recommended:** A comma.',
    '- Alternatives:',
    '  - A semicolon.',
  ],
  'pt-BR': [
    '**D1. Quais execuções o arquivo leva**',
    '- **Recomendado:** as execuções mostradas na tela Runs, com os filtros que a pessoa escolheu lá.',
    '- Alternativas:',
    '  - Todas as execuções do projeto.',
    '  - As execuções dos últimos 30 dias.',
    '',
    '**D2. O separador entre as colunas**',
    '- **Recomendado:** Uma vírgula.',
    '- Alternativas:',
    '  - Um ponto e vírgula.',
  ],
};

const intentMd = (slug, title, lang, status = 'accepted', decisions = false) => [
  '---',
  `item: ${slug}`,
  'issue: "#1"',
  'stage: intent',
  `status: ${status}${STATUS_COMMENT[status] || ''}`,
  'approver: Product Owner',
  'date: 2026-10-01',
  lang === 'en' ? 'translation: intent.pt-BR.md' : 'source: intent.md',
  '---',
  '',
  `# Intent: ${title}`,
  '',
  '## Problem',
  '',
  'Owners cannot take a list of runs out of the app to share it.',
  '',
  '## Proposed outcome',
  '',
  'A button exports the visible runs as a CSV file.',
  '',
  '## Affected users and systems',
  '',
  'Owners; the Runs screen.',
  '',
  '## Constraints',
  '',
  'No network; the file stays on the machine.',
  '',
  '## Open questions',
  '',
  ...(decisions ? OPEN_DECISIONS[lang === 'en' ? 'en' : 'pt-BR'] : ['None.']),
  '',
].join('\n');

// ---- the Documents screen ---------------------------------------------------------------------------

// #319: New item is the composer on top of the list (it was the #671 side panel): the idea, the title (the
// suggestion overwritten with the given one), start; #364 the new item's editor opens at once
async function newDocument(page) {
  const c = composer(page);
  if (!await c.isVisible()) await page.getByTestId('docs-new-trigger').click();
  await expect(c).toBeVisible();
  return c;
}

async function expandDocument(row) {
  const more = row.locator('details.docs-row-extras');
  if (await more.getAttribute('open') === null) await more.locator('summary').click();
}

When('I start a new item {string}', async ({ e2e }, title) => {
  const c = await newDocument(e2e.window);
  await c.getByTestId('docs-new-idea').fill(title);
  await c.getByTestId('docs-new-title').fill(title);
  await c.getByTestId('docs-new-start').click();
  for (const step of ['confirm', 'done']) {
    await e2e.window.getByTestId('docs-interview-' + step).click({ timeout: TURN_TIMEOUT });
  }
  await expect(editor(e2e.window)).toBeVisible({ timeout: RUN_TIMEOUT });
});

Given('the demo project\'s repository has the item {string} with an accepted intent', async ({ e2e }, title) => {
  seedAcceptedIntent(e2e, title, slugOf(title));
});

// #696: a long title under a short folder name (docs/work/<folder>/), the path stays short on Windows
Given('the demo project\'s repository has the item {string} in the folder {string} with an accepted intent', async ({ e2e }, title, slug) => {
  seedAcceptedIntent(e2e, title, slug);
});

// #650: an intent the writer drafted and nobody accepted yet; #264 its status line keeps an inline comment
// #327 "and its open decisions": its Open questions hold two open decisions (OPEN_DECISIONS) instead of "None."
Given(/^the demo project's repository has the item "([^"]*)" with a draft intent( and its open decisions)?$/, async ({ e2e }, title, decisions) => {
  seedAcceptedIntent(e2e, title, slugOf(title), 'draft', !!decisions);
});

function seedAcceptedIntent(e2e, title, slug, status = 'accepted', decisions = false) {
  const folder = demoFolder(e2e);
  const dir = path.join(folder, 'docs', 'work', slug);
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(folder, '.git'))) git(e2e, folder, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'intent.md'), intentMd(slug, title, 'en', status, decisions));
  fs.writeFileSync(path.join(dir, 'intent.pt-BR.md'), intentMd(slug, title, 'pt-BR', status, decisions));
  git(e2e, folder, ['add', '-A']);
  git(e2e, folder, ['commit', '-q', '-m', `${status === 'accepted' ? 'Accept' : 'Draft'} the intent of ${title}`]);
  e2e.docItem = { title, slug, dir };
}

// "on the item": a button of the item's card; "in the document of the item": a button of the item's document, opened
// from its card first (#369 the card only opens the document, its next step runs inside it, e.g. "Create epic and
// phase issues" of a signed-off spec)
When(/^I choose "([^"]*)" (on|in the document of) the item "([^"]*)"$/, async ({ e2e }, action, where, title) => {
  if (where !== 'on') {
    const doc = editor(e2e.window);
    await expect(doc).toBeVisible({ timeout: RUN_TIMEOUT });
    await doc.getByRole('button', { name: action, exact: true }).click();
    return;
  }
  const row = item(e2e.window, title);
  await expect(row).toBeVisible({ timeout: RUN_TIMEOUT });
  await expandDocument(row);
  const primary = row.getByTestId('docs-row-open');
  if (await primary.getAttribute('title') === action) {
    await expect(primary).toHaveText(action.startsWith('Abrir ') ? 'Abrir' : 'Open');
    await primary.click();
  } else await row.getByRole('button', { name: action, exact: true }).click();
});

// ---- the editor and the writer ------------------------------------------------------------------------

// Keep the first request in flight long enough to queue the second. The draft also runs internal review.
Given('the app is open with slow simulated document requests', async ({ e2e }) => {
  await e2e.open({ mockDelayScale: 5 });
});

Then('the writer drafts the {word} with the section {string}', async ({ e2e }, stage, section) => {
  const page = e2e.window;
  await expect(editor(page)).toBeVisible();
  await expect(editor(page)).toHaveAttribute('data-stage', stage);
  // #325 the section pane shows one section (the first): choose the named one in the section list when it is another
  const entry = sectionItem(page, section);
  await expect(entry.first()).toBeVisible({ timeout: TURN_TIMEOUT });
  if ((await entry.first().getAttribute('aria-current')) !== 'true') {
    await entry.first().click();
    await expect(entry.first()).toHaveAttribute('aria-current', 'true');
  }
  await expect(heading(page, section)).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(firstBlock(page, section)).not.toHaveText('');
  // Open the writer on demand unless the drawer is already open.
  const ask = editor(page).locator('[data-docs-read=writer]:visible');
  await expect(ask.or(chat(page).locator('[data-testid=agent-chat-input]:visible')).first()).toBeEnabled({ timeout: RUN_TIMEOUT });
});

When('I select a passage of the {string} section', async ({ e2e }, section) => {
  const page = e2e.window;
  // #325 the section pane shows one section: the section is chosen in the section list first
  const entry = sectionItem(page, section);
  if (await entry.count() && (await entry.first().getAttribute('aria-current')) !== 'true') {
    await entry.first().click();
    await expect(entry.first()).toHaveAttribute('aria-current', 'true');
  }
  const block = firstBlock(page, section);
  await expect(block).toBeVisible();
  e2e.docBefore = { section, text: (await block.innerText()).trim() };
  // a triple click selects the block on the rendered page, as a person would
  await block.click({ clickCount: 3 });
  await expect(editor(page).getByTestId('doc-selection-chip')).toBeVisible();
});

// #328 the selected passage offered "Apply now" and "Queue" (docs-selection-actions); #566 they left the screen: one
// "Ask" (agent-chat-send), a request made while the writer or the reviewer is busy waiting by itself in "Your requests"
// (docs-writer-queue). ", and the request waits": the request is asked while the run is busy and waits there (its
// passage remembered for "my waiting requests hold …"); ", and the writer starts applying it" returns once the request
// is sent, without waiting for the writer's reply (the run's moment is checked meanwhile)
When(/^I ask the writer "([^"]*)" about the selected passage(?:(, and the writer starts applying it)|(, and the request waits))?$/, async ({ e2e }, request, starting, waits) => {
  const page = e2e.window;
  const actions = page.getByTestId('docs-selection-actions');
  await expect(actions.getByRole('button', { name: /^\s*(Apply now|Queue)\s*$/ }), 'no "Apply now" / "Queue" on the selection (#566)').toHaveCount(0);
  const input = chat(page).getByTestId('agent-chat-input');
  await input.fill(request);
  const send = chat(page).getByTestId('agent-chat-send');
  await expect(send).toBeEnabled();
  if (waits) {
    e2e.queuedPassages = { ...e2e.queuedPassages, [request]: e2e.docBefore };
    await send.click();
    await expect(queueItem(page, request)).toHaveCount(1, { timeout: RUN_TIMEOUT });
    return;
  }
  const replies = chat(page).locator('[data-testid="agent-chat-message"][data-role="agent"]');
  const before = await replies.count();
  await send.click();
  await expect(chat(page).getByTestId('agent-chat-messages')).toContainText(request);
  if (starting) return;
  // the writer's turn is over when its reply joins the conversation; Send stays off after a request
  // until a passage is selected again (the selection is used up by the change)
  await expect(replies).toHaveCount(before + 1, { timeout: RUN_TIMEOUT });
});

// ---- the changes by request and the unreviewed queue ------------------------------------------------

// #362 (frame C1) the changes by request are the git view's, behind "Compare versions" (doc-versions), no longer under
// the sections: the check opens it, then goes back to the tab that was open.
// #566 (proposal: "Compare versions" goes to the ⋯) the plan's sign-off takes the document's place, the view tabs with
// it: the check opens Compare versions the way a person has in every state, the editor's ⋯ › "Compare versions"
// (docs-more-versions), which brings the document back on that view while it is open
async function inGitView(page, check) {
  const tabs = editor(page).getByTestId('doc-toolbar').getByRole('tab', { includeHidden: true });
  const versions = editor(page).getByTestId('doc-versions');
  const menu = editor(page).getByTestId('docs-more-menu');
  await expect(menu).toBeVisible({ timeout: RUN_TIMEOUT });
  const was = tabs.and(page.locator('[aria-selected="true"]'));
  // the tab to go back to: the one open, none when Compare versions already was, One at a time under the sign-off
  const shown = await was.count() > 0;
  const back = !shown ? 'edit' : (await was.getAttribute('data-testid')) === 'doc-versions' ? null : await was.getAttribute('data-docs-tab');
  if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click();
  await page.getByTestId('docs-more-items').getByRole('menuitem', { name: 'Compare versions', exact: true }).click();
  await expect(versions).toHaveAttribute('aria-selected', 'true');
  await requireDisplayTabs(page);
  await expect(versions).toBeVisible();
  await collapseDisplayTabs(page);
  await check();
  if (back) {
    await requireDisplayTabs(page);
    await tabs.and(page.locator(`[data-docs-tab="${back}"]`)).click();
    await collapseDisplayTabs(page);
  }
}

// #566 TURN_TIMEOUT: a request that waited while the reviewer read (slow simulated turns) is applied after the review
Then('the changes by request show the change {string}', async ({ e2e }, request) => {
  await inGitView(e2e.window, async () => {
    await expect(change(e2e.window, request)).toHaveCount(1, { timeout: TURN_TIMEOUT });
    await expect(change(e2e.window, request)).toBeVisible();
  });
});

// the undo of the unreviewed queue (#647) left E2E with its stale scenario (#220, see docs.feature)

// ---- review and the gates ---------------------------------------------------------------------------

// #366 (replaces "I send the document to review": the review comes with the draft) a secondary button of the next
// step bar ("Review again", docs-review-again): once clicked it leaves the bar, the simulated reviewer runs again and
// the approval gate waits for the person again
// #328 ", and the reviewer starts reading": returns once the run is in its reviewer-reading moment, before the
// review is over (a request can be queued meanwhile); the moment seen at the review after the draft is forgotten
// first, so this one is the new review's (TURN_TIMEOUT: the run moments' scenario plays slow simulated turns)
// #566 "Review again" is a quiet link beside the review's score once the text changed (docs-review-again, found in the
// editor, no longer only in the bar); when the review failed it is the main button itself (docs-next-step), with the
// quiet "Go on without a review" in the bar beside it (found by its name)
const BAR_SECONDARY = { 'Review again': 'docs-review-again' };
const barButton = (page, name) => (BAR_SECONDARY[name]
  ? editor(page).getByTestId(BAR_SECONDARY[name])
  : nextStepBar(page).getByRole('button', { name, exact: true }));

// #568 "in the editor's ⋯ menu": a quiet action of the ⋯ (docs-more-menu, its items in docs-more-items, e.g. "Approve
// without writing now"): the menu is opened, the item chosen by its name; what follows is checked by the next steps
When(/^I choose "([^"]*)" (in the next step bar|in the editor's ⋯ menu)(, and the reviewer starts reading)?$/, async ({ e2e }, name, where, reading) => {
  const page = e2e.window;
  if (where !== 'in the next step bar') {
    const only = /^Approve .* without writing/.test(name);
    if (only) await finishReading(page);
    const menu = editor(page).getByTestId('docs-more-menu');
    await expect(menu).toBeVisible({ timeout: RUN_TIMEOUT });
    if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click();
    const items = page.getByTestId('docs-more-items');
    const entry = items.getByRole('menuitem', { name, exact: true }).or(items.getByRole('button', { name, exact: true })).first();
    await expect(entry).toBeEnabled({ timeout: RUN_TIMEOUT });
    await entry.click();
    if (only) {
      const confirm = page.locator('#btn-confirm-yes');
      await expect(confirm).toHaveAccessibleName(/^Approve (Intent|Spec) only$/);
      await confirm.click();
    }
    await expect(menu).toHaveAttribute('aria-expanded', 'false', { timeout: RUN_TIMEOUT });
    return;
  }
  const guided = name === 'Review again' && await trackedReading(page).isVisible();
  let button = barButton(page, name);
  if (guided) {
    const review = await showGuidedReview(page);
    const details = review.locator('.docs-review-details');
    if (await details.getAttribute('open') === null) await details.locator('summary').click();
    button = details.locator('[data-docs-gate=review_again]');
    await expect(button).toBeVisible({ timeout: RUN_TIMEOUT });
  }
  await expect(button).toHaveAccessibleName(name, { timeout: TURN_TIMEOUT });
  await expect(button).toBeEnabled();
  if (reading) {
    await recordRunMoments(page);
    await page.evaluate(() => { delete window.e2eDocsRunMoments.reviewing; });
  }
  await button.click();
  if (reading) {
    await expect.poll(() => seenMoment(page, 'reviewing'), { timeout: TURN_TIMEOUT, message: 'the run\'s reviewer-reading moment is shown' }).toBeTruthy();
    return;
  }
  if (guided) {
    await expect(button).toBeHidden({ timeout: TURN_TIMEOUT });
    await expect(guidedPoint(page)).toBeVisible({ timeout: TURN_TIMEOUT });
    return;
  }
  await expect(button).toHaveCount(0, { timeout: TURN_TIMEOUT });
  // #329 the new review's score is shown (#566 not after "Go on without a review": the document goes on with none) and
  // the main button is the person's again (#566 "Apply the N recommended" while the new review's notes are open)
  if (BAR_SECONDARY[name]) await expect(reviewVerdict(page)).toBeVisible({ timeout: TURN_TIMEOUT });
  await expect(primaryAction(page)).toHaveCount(1, { timeout: TURN_TIMEOUT });
  await expect(primaryAction(page)).toBeEnabled({ timeout: TURN_TIMEOUT });
});

// #746 signing Plan only saves it. Issue creation is tested separately at Roadmap.
When('I choose {string} at the approval gate', async ({ e2e }, label) => {
  if (await trackedReading(e2e.window).isVisible() && (label === 'Sign Plan' || /^Approve the (intention|spec) and /.test(label))) {
    await finishReading(e2e.window);
    await recordNextDraft(e2e.window);
    await guidedAction(e2e.window, 'approve').click();
    return confirmGuidedApproval(e2e.window);
  }
  const bar = primaryAction(e2e.window);
  const gate = label === 'Back to editing' ? editor(e2e.window).getByTestId('doc-gate-revise')
    : (await bar.count()) ? bar : editor(e2e.window).getByTestId('doc-gate-accept');
  await expect(gate).toBeEnabled({ timeout: TURN_TIMEOUT });
  await expect(gate).toHaveAccessibleName(label, { timeout: TURN_TIMEOUT });
  await recordNextDraft(e2e.window);
  await gate.click();
});

// #568 approving starts the next document's writer: its "first draft" moment is recorded from the approve on (a quick
// simulated draft is still read), an earlier document's first draft forgotten
async function recordNextDraft(page) {
  await recordRunMoments(page);
  await page.evaluate(() => { delete window.e2eDocsRunMoments['first-draft']; });
}

Then('the document is shown as {string}', async ({ e2e }, status) => {
  await expect(editor(e2e.window).getByTestId('doc-status')).toContainText(status, { timeout: RUN_TIMEOUT });
});

// #263: the one highlighted primary action, by the document's state ("Accept intent", "Sign off spec", "Accept
// plan" for a draft with no run; the next stage's action, "Write the spec", once accepted; "Send to review" while
// editing; the gate's "Accept intent" after the review). #325: it is the person's one next step in the bottom bar
// (docs-next-step-bar > docs-next-step, it was the toolbar's doc-primary-action), the only filled button: no other
// visible button of the screen has its background (toggles and tabs that are on, aria-pressed / aria-selected,
// aside). A confirmation (the app's confirm dialog, data-testid="confirm-modal") asks before it accepts.
const nextStepBar = (page) => page.getByTestId('docs-next-step-bar');
const primaryAction = (page) => nextStepBar(page).getByTestId('docs-next-step');
// the messages of the writer's chat before an act, by role
async function countChat(e2e) {
  const messages = (role) => chat(e2e.window).locator(`[data-testid="agent-chat-message"][data-role="${role}"]`);
  e2e.docChatBefore = { user: await messages('user').count(), agent: await messages('agent').count() };
}

// #327 ", disabled with the reason ...": the button is there but waits, its reason in its tooltip (title, or its
// wrapper's, #322) and in the bar's status line (docs-next-step-status)
// #366 ', with "Review again" beside it': the bar's secondary (ghost) button next to it, enabled (docs-review-again);
// ', with no "A" or "B" beside it': no button of the screen named so ("Send to review" is gone, "Review again" only
// once the text changed after the review)
// #362 (frame C1) ', "B" waiting with the reason ...': the bar's secondary B beside the filled step is disabled, its
// reason in its tooltip, while the writer's changes are left to review (#366 rebased on #362: B is "Review again")
// #374 ', its status "..."': the bar's status line (docs-next-step-status) beside the step
// #567 the decisions' own buttons ("Next: D2", "Record N decisions") are gone with their variants of this step; the
// status "N left" is read by its number ("1 left", "1 of 1 left", "1 answer left"), any other status as written
// ("Warning" for an approve below 7 with an important note left as it is, the approve still on)
// #566 the main button of each state: "Apply the N recommended" (N the count of recommended notes and questions, its
// status "N left"), "Approve the intent and write the spec", "Approve the spec and write the plan", "Approve the plan
// and create N issues", "Review again" (the review failed; its status "The draft is whole", "Go on without a review"
// quiet beside it). ', no toast over it': no toast shown (data-testid="toast") covers the main button (the 1366×768
// window, where "Approval waiting" covered the bar)
Then(/^the document's primary action reads "([^"]*)"(?:, disabled with the reason "([^"]*)")?(?:, with (no )?"([^"]*)"(?: (?:or|and) "([^"]*)")? beside it(?: and no "([^"]*)")?|, "([^"]*)" waiting with the reason "([^"]*)")?(?:, its status "([^"]*)")?(, no toast over it)?$/, async ({ e2e }, label, reason, none, first, second, absent, waiting, waitWhy, status, noToast) => {
  const page = e2e.window;
  if (await trackedReading(page).isVisible()) {
    if (label === 'Apply the N recommended') {
      await expect(guidedAction(page, 'notes')).toContainText(/1 (decision|optional)/, { timeout: RUN_TIMEOUT });
      const review = await showGuidedReview(page);
      await expect(review.locator('[data-docs-read=pick-apply], [data-docs-read=review-send]')).toBeEnabled({ timeout: RUN_TIMEOUT });
      return;
    }
    if (label === 'Sign Plan' || /^Approve the (intention|spec) and write/.test(label)) {
      await finishReading(page);
      const approve = guidedAction(page, 'approve');
      await expect(approve).toHaveAccessibleName(label === 'Sign Plan' ? label : label.includes('intention') ? 'Approve Intent' : 'Approve Spec', { timeout: RUN_TIMEOUT });
      await expect(approve).toBeEnabled();
      return;
    }
  }
  const primary = primaryAction(page);
  const left = /^(\d+) left$/.exec(status || '');
  if (status) await expect(nextStepBar(page).getByTestId('docs-next-step-status')).toContainText(left ? new RegExp(`\\b${left[1]}\\b.*\\bleft\\b`, 'i') : status, { timeout: RUN_TIMEOUT });
  if (waiting) {
    const send = barButton(page, waiting);
    await expect(send).toHaveAccessibleName(waiting, { timeout: RUN_TIMEOUT });
    await expect(send).toBeDisabled({ timeout: RUN_TIMEOUT });
    await expect(send).toHaveAttribute('title', waitWhy);
  }
  await expect(primary).toHaveCount(1, { timeout: RUN_TIMEOUT });
  // #384 "N" in a plan's sign-off ("Accept the plan and create N issues") stands for its issues' count
  const named = /\bN\b/.test(label) ? new RegExp(`^${label.split(/\bN\b/).map(escapeRe).join('\\d+')}$`) : label;
  await expect(primary).toHaveAccessibleName(named, { timeout: RUN_TIMEOUT });
  if (noToast) {
    const button = await boxOf(primary, 'the main button');
    for (const toast of await page.getByTestId('toast').filter({ visible: true }).all()) {
      const t = await toast.boundingBox();
      if (!t) continue;
      const covers = t.x < button.x + button.width && button.x < t.x + t.width && t.y < button.y + button.height && button.y < t.y + t.height;
      expect(covers, `the toast "${normalised(await toast.textContent())}" covers the main button`).toBe(false);
    }
  }
  const missing = none ? [first, second] : [absent];
  for (const name of missing.filter(Boolean)) {
    await expect(page.getByRole('main').getByRole('button', { name, exact: true }), `no "${name}"`).toHaveCount(0);
  }
  for (const name of none ? [] : [first, second].filter(Boolean)) {
    const secondary = barButton(page, name);
    await expect(secondary).toHaveAccessibleName(name);
    await expect(secondary).toBeEnabled();
    const [filled, own] = await Promise.all([primary, secondary].map((b) => b.evaluate((el) => getComputedStyle(el).backgroundColor)));
    expect(own, `"${name}" is a secondary button, not filled like "${label}"`).not.toBe(filled);
  }
  if (reason) {
    const said = new RegExp(escapeRe(reason), 'i');
    await expect(primary).toBeDisabled();
    await expect(nextStepBar(page).getByTestId('docs-next-step-status')).toContainText(said);
    const tip = (await primary.getAttribute('title')) || (await primary.locator('xpath=..').getAttribute('title')) || '';
    expect(tip, `the tooltip of "${label}"`).toMatch(said);
    return;
  }
  await expect(primary).toBeEnabled();
  const filled = await primary.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(filled, 'the next step is a filled button').not.toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
  const others = await page.getByRole('main').locator('button:visible').evaluateAll((els, next) => els
    .filter((el) => el.getAttribute('data-testid') !== 'docs-next-step')
    .filter((el) => el.getAttribute('aria-pressed') !== 'true' && el.getAttribute('aria-selected') !== 'true' && el.getAttribute('role') !== 'tab')
    .filter((el) => getComputedStyle(el).backgroundColor === next)
    .map((el) => (el.getAttribute('aria-label') || el.textContent || '').trim()), filled);
  expect(others, `"${label}" is the only filled button`).toEqual([]);
});

// #327 the writer's chat is counted first, for "the writer gets the {int} answers in one request" (#567: after "Apply the
// N recommended")
When(/^I click the document's primary action( and confirm)?$/, async ({ e2e }, confirmed) => {
  const page = e2e.window;
  if (await guidedAction(page, 'pick-apply').isVisible() || await guidedAction(page, 'review-send').isVisible()) return chooseGuidedNote(e2e, 'Apply');
  const guided = await guidedAction(page, 'approve').isVisible();
  const primary = guided ? guidedAction(page, 'approve') : primaryAction(page);
  await expect(primary).toBeEnabled({ timeout: RUN_TIMEOUT });
  await countChat(e2e);
  await primary.click();
  if (guided) return confirmGuidedApproval(page);
  if (!confirmed) return;
  const confirm = page.getByTestId('confirm-modal');
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button').filter({ hasNotText: /^\s*Cancel\s*$/ }).last().click();
  await expect(confirm).toBeHidden();
});

// ---- #566: one flow from the idea to the Roadmap (craftorio-docs assets/issues/documents-simple-flow) -----------------
// Assumes these data-testids (the developer adds them; the unit tests use the same):
//   doc-step-state         in each doc-step of the editor's top (Intent · Spec · Plan · Roadmap, a control each), its
//                          state in words; the doc-step's data-state carries it (#376's done | current | skipped | pending,
//                          and the flow's own: writing, reviewing, notes, ready, review-failed, ...)
//   docs-more-menu         (#332) the editor's ⋯ menu button (aria-expanded; its name holds "More", e.g. "More options"),
//                          its items in docs-more-items (role menuitem): "Pause this document", "Details" (docs-more-details:
//                          the approval's details and the issues' language), "View the original …", ...
//   docs-note-more         a review note's ⋯ (aria-expanded), holding its "Edit" (docs-note-edit)
//   docs-review-again      "Review again", a quiet link beside the review's score once the text changed
//   docs-next-step         (#325) the one main button; absent while the writer writes or the reviewer reads, and on an
//                          approved step shown from the top; docs-next-step-status its line ("1 left", "The draft is whole")
//   docs-writer-queue      (#328) now "Your requests": the requests that wait while the writer or the reviewer is busy
//   toast                  a toast (packages/ui-kit), never over the main button

// no main button (the writer writes, the reviewer reads, an approved step only shown): the screen says what is the case
Then('the document offers no main button, the screen saying {string}', async ({ e2e }, said) => {
  const page = e2e.window;
  await expect(editor(page)).toContainText(said, { ignoreCase: true, timeout: RUN_TIMEOUT });
  await expect(primaryAction(page).filter({ visible: true }), 'no main button').toHaveCount(0);
  await expect(guidedAction(page, 'approve')).toBeHidden();
  await expect(guidedEditor(page).getByTestId('docs-section-pane')).toBeVisible();
});

// the whole path by keyboard: Tab (from no focus) reaches the main button, its focus visible, and Enter presses it
When('I reach the document\'s primary action with Tab and press Enter', async ({ e2e }) => {
  const page = e2e.window;
  const guided = await guidedAction(page, 'approve').isVisible();
  const review = await guidedAction(page, 'pick-apply').isVisible() || await guidedAction(page, 'review-send').isVisible();
  if (review && await guidedAction(page, 'pick-apply').isVisible()) await guidedAction(page, 'pick-apply').click();
  const primary = await createIssues(page).isVisible() ? createIssues(page) : guided ? guidedAction(page, 'approve') : review ? page.locator('#docs-review-step :is([data-docs-read=confirm-point],[data-docs-read=review-send])') : primaryAction(page);
  await expect(primary).toBeEnabled({ timeout: TURN_TIMEOUT });
  await page.evaluate(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); });
  const focused = () => primary.evaluate((el) => el === document.activeElement);
  let reached = await focused();
  for (let i = 0; i < 80 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await focused();
  }
  expect(reached, 'Tab reaches the main button').toBe(true);
  const ring = await primary.evaluate((el) => {
    const s = getComputedStyle(el);
    return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (!!s.boxShadow && s.boxShadow !== 'none');
  });
  expect(ring, 'the focus on the main button is visible').toBe(true);
  // #568 the plan's approve from the keyboard: the creating line is read from the Enter on (as from the click), and the
  // next document's first draft after an approve
  if (await editor(page).getByTestId('signoff-preview').getByTestId('signoff-issue').count()) await recordSignoffCreating(page);
  await recordNextDraft(page);
  // #746 the project's issues before the press: the plan's approve creates none, "Create issues" one per planned issue
  e2e.backlogBefore = backlogIssues(e2e).length;
  await page.keyboard.press('Enter');
  if (guided) await confirmGuidedApproval(page);
});

// the words that left the screen (#566): not in its text, nor in a control's name, tooltip or placeholder; the
// document itself (the reader's frame) is the writer's text and is not read. A word matches whole, case aside, its
// space or hyphen either way ("sign-off" also finds "Sign off" and "signoff"). Only the Documents view (#view-docs)
// and what it shows is read: the other views stay in the page hidden (Home's "What needs you" keeps an engine's
// message such as "Resume on the queue" in a title), and they are not the Documents screen
Then('the Documents screen shows none of the words {string}', async ({ e2e }, list) => {
  const view = e2e.window.locator('#view-docs');
  await expect(editor(e2e.window)).toBeVisible({ timeout: RUN_TIMEOUT });
  const said = await view.evaluate((root) => {
    const texts = [root.innerText];
    for (const el of root.querySelectorAll('[aria-label], [title], [placeholder]')) {
      if (!el.checkVisibility()) continue;
      texts.push(el.getAttribute('aria-label') || '', el.getAttribute('title') || '', el.getAttribute('placeholder') || '');
    }
    return texts.join('\n');
  });
  for (const word of listOf(list)) {
    const re = new RegExp(`(^|[^\\p{L}])${escapeRe(word).replace(/[- ]/g, '[- ]?')}([^\\p{L}]|$)`, 'iu');
    expect(said.match(re)?.[0] || null, `the screen does not say "${word}"`).toBeNull();
  }
});

// the editor's ⋯ menu holds the quiet actions (#566): opened, each item named; closed again with Escape
Then('the editor\'s ⋯ menu offers {string}', async ({ e2e }, names) => {
  const page = e2e.window;
  const menu = editor(page).getByTestId('docs-more-menu');
  await expect(menu).toBeVisible({ timeout: RUN_TIMEOUT });
  if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  const items = page.getByTestId('docs-more-items');
  await expect(items.getByTestId('docs-more-details')).toHaveCount(0);
  for (const name of listOf(names)) {
    await expect(items.getByRole('menuitem', { name, exact: true }).or(items.getByRole('button', { name, exact: true })).first(), `the ⋯ menu offers "${name}"`).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
});

// a document waiting for me, from Home's "What needs you" (features/steps/home.steps.js: home-needs-you, home-needs-item):
// its one action opens the document (the editor), not the run screen
When('I open the document {string} waiting for me in "What needs you" on Home', async ({ e2e }, title) => {
  const entry = e2e.window.getByTestId('home-needs-you').getByTestId('home-needs-item').filter({ hasText: title }).first();
  await expect(entry).toBeVisible({ timeout: RUN_TIMEOUT });
  await entry.getByRole('button').first().click();
});

Given('the simulated reviewer fails the next document\'s automatic review', async ({ e2e }) => {
  await e2e.window.evaluate(() => { window.e2eDocsMockSequences = { timeouts: { automatic_review: 2 } }; });
});

// #264 the editor's head names the folder the document really is in (the project's documents folder,
// docs/work/ by default, intents/ in a project that keeps them there), and the current step's status badge
// reads the status alone, without the inline YAML comment of its front matter line. #261: the status is shown
// in the editor's head, outside the stage steps (they keep a fixed size), so it is found in the editor.
Then('the editor names the document\'s folder {string} and its status {string}, without the front matter\'s comment', async ({ e2e }, folder, status) => {
  const ed = editor(e2e.window);
  await expect(ed.getByTestId('doc-folder')).toHaveText(folder, { timeout: RUN_TIMEOUT });
  const badge = ed.getByTestId('doc-status');
  await expect(badge).toHaveText(new RegExp(`^\\s*${escapeRe(status)}\\s*$`, 'i'));
  await expect(badge).not.toContainText('#');
});

// #261 the stage steps keep one fixed size: the open one (aria-current="step") is as wide as the others,
// whatever its document's status, none overlaps the next, and none holds the status badge
// #566 four steps on top (Intent · Spec · Plan · Roadmap), no longer the six SDLC stages
Then('the document\'s four steps on top have the same width, the open one included', async ({ e2e }) => {
  const steps = editor(e2e.window).getByTestId('doc-stepper').getByTestId('doc-step');
  await expect(steps).toHaveCount(4);
  const stepper = editor(e2e.window).getByTestId('doc-stepper');
  await expect(stepper.locator('[aria-current="step"]')).toHaveCount(1);
  await expect(stepper.getByTestId('doc-status')).toHaveCount(0);
  const boxes = [];
  for (let i = 0; i < 4; i++) boxes.push(await steps.nth(i).boundingBox());
  const widths = await steps.locator('.docs-step-num').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
  expect(widths).toHaveLength(4);
  expect(Math.max(...widths) - Math.min(...widths), `step widths: ${widths.join(', ')}`).toBeLessThanOrEqual(1);
  for (let i = 1; i < 4; i++) expect(boxes[i].x, `step ${i + 1} overlaps step ${i}`).toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].width - 1);
});

// #376: the signed-off spec no longer offers the old cards (the plan's sign-off is the one accept that files issues)
Then('the document offers neither {string} nor {string}', async ({ e2e }, first, second) => {
  const doc = editor(e2e.window);
  await expect(primaryAction(e2e.window).filter({ visible: true }).or(guidedAction(e2e.window, 'mark')).first()).toBeVisible({ timeout: RUN_TIMEOUT });
  for (const name of [first, second]) {
    await expect(doc.getByRole('button', { name, exact: true }), `no "${name}"`).toHaveCount(0);
    await expect(doc.getByText(name, { exact: true }), `no "${name}"`).toHaveCount(0);
  }
});

// #566 "no issue was filed and no build was started" left with the spec's sign-off: approving the spec writes the plan

// ---- #671: the screens as in the mockups (docs/work/write-doc/images/mock-1..5.jpg, living-doc.jpg) ----
// Assumes the data-testids of the #671 contract: doc-stepper with six doc-step (aria-current="step" on the
// open one); doc-toolbar (tabs by role, doc-versions, doc-send-to-review; #332 no doc-lang-en / doc-lang-pt any more);
// doc-writer-panel (doc-apply-now, doc-queue, doc-attach-image; #325 inside the writer's drawer, the outline
// doc-toc replaced by the section list). The review's score and notes and the sign-off panel of mock-4/5 were redrawn
// by #329 (its block below). The list and the New item panel of #671 were redrawn by #319 (its block below).

const listOf = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);

// a toggle is on: a checkbox checked, or a button aria-pressed / a radio aria-checked
// a control, or an option row whose control (a radio, a pressed button) is inside it (#857: the row is not a button)
const isOn = (control) => control.evaluate((el) => (el.matches('input') ? el.checked
  : el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-checked') === 'true'
    || !!el.querySelector('input:checked, [aria-checked="true"], [aria-pressed="true"]')));

Then('the Documents screen looks like the baseline {string}', async ({ e2e }, name) => {
  await expect(e2e.window).toHaveScreenshot(name);
});

// #566 ", each with its state": each step on top shows its state in words (doc-step-state, e.g. "Writing", "Being
// reviewed", "4 left", "Ready to approve", "Approved", "Review failed") and carries it in data-state
const docSteps = (page) => guidedEditor(page).getByTestId('doc-stepper').getByTestId('doc-step');
Then(/^the document's stages are "([^"]*)" with "([^"]*)" open(, each with its state)?$/, async ({ e2e }, names, open, withState) => {
  const steps = docSteps(e2e.window);
  const expected = listOf(names);
  await expect(steps).toHaveCount(expected.length, { timeout: RUN_TIMEOUT });
  for (const [i, name] of expected.entries()) {
    await expect(steps.nth(i)).toContainText(name);
    if (name === open) await expect(steps.nth(i)).toHaveAttribute('aria-current', 'step', { timeout: RUN_TIMEOUT });
    else await expect(steps.nth(i)).not.toHaveAttribute('aria-current', 'step');
    if (!withState) continue;
    await expect(steps.nth(i), `the step "${name}" has its state`).toHaveAttribute('data-state', /\S/);
    await expect(steps.nth(i).getByTestId('doc-step-state'), `the step "${name}" says its state`).toHaveText(/\S/);
  }
});

// #566 a step on top is a control: an approved one only shows its document (nothing changes, nothing is lost)
When('I open the {string} step on top', async ({ e2e }, name) => {
  const step = docSteps(e2e.window).filter({ hasText: name }).first();
  await expect(step).toBeEnabled({ timeout: RUN_TIMEOUT });
  await step.click();
  await expect(step).toHaveAttribute('aria-current', 'step', { timeout: RUN_TIMEOUT });
});

// #376 a stage's state on the editor's stepper: each doc-step carries data-state (done | current | skipped | pending);
// a document the item never had (it started later: no intent.md, no spec.md) is "skipped", not "done"
Then('the document\'s stages show {string} as {string}', async ({ e2e }, names, state) => {
  const steps = editor(e2e.window).getByTestId('doc-stepper').getByTestId('doc-step');
  for (const name of listOf(names)) {
    const step = steps.filter({ hasText: name }).first();
    await expect(step).toHaveAttribute('data-state', state, { timeout: RUN_TIMEOUT });
    if (state !== 'done') await expect(step).not.toHaveClass(/\bdone\b/);
  }
});

// The guided reader collapses display tabs into Options, including after a background refresh.
async function requireDisplayTabs(page) {
  const ed = editor(page);
  const toolbar = ed.getByTestId('doc-toolbar');
  const options = ed.locator('.docs-display-options > summary');
  if (await ed.locator('#docs-review-step:visible, #docs-read-finish:visible').count()) await ed.getByTestId('docs-section-item').first().click();
  await expect(async () => {
    if (!await toolbar.isVisible()) await options.click({ timeout: 1200 });
    await expect(toolbar).toBeVisible({ timeout: 1200 });
  }).toPass({ timeout: RUN_TIMEOUT });
  return toolbar;
}

async function collapseDisplayTabs(page) {
  const open = editor(page).locator('.docs-display-options[open] > summary');
  if (await open.isVisible()) await open.click();
}

Then('the toolbar offers the tabs {string}, {string} and {string}', async ({ e2e }, a, b, c) => {
  const toolbar = await requireDisplayTabs(e2e.window);
  for (const name of [a, b, c]) await expect(toolbar.getByRole('tab', { name, exact: true })).toBeVisible();
  await collapseDisplayTabs(e2e.window);
});

// #332: the EN / PT switch (#671's doc-lang-en / doc-lang-pt) is gone: the document shows in the documents language
// of Settings, and no tab or button of the editor picks a language
Then('the editor offers no language tabs', async ({ e2e }) => {
  const ed = editor(e2e.window);
  await expect(ed).toBeVisible({ timeout: RUN_TIMEOUT });
  await requireDisplayTabs(e2e.window);
  await expect(ed.getByTestId(/^doc-lang-/)).toHaveCount(0);
  const languageName = /^\s*(EN|PT|PT-BR|English|Português|Português \(Brasil\))\s*$/;
  await expect(ed.getByRole('tab', { name: languageName })).toHaveCount(0);
  await expect(ed.getByRole('button', { name: languageName })).toHaveCount(0);
  await collapseDisplayTabs(e2e.window);
});

// #566 "Apply now" and "Queue" (doc-apply-now, doc-queue) left the panel: one "Ask" (the chat's send, agent-chat-send,
// which read "Send") and "Attach image"
const WRITER_CONTROLS = { Ask: 'agent-chat-send', 'Attach image': 'doc-attach-image' };

Then('the writer panel offers {string} and {string}', async ({ e2e }, a, b) => {
  const panel = editor(e2e.window).getByTestId('doc-writer-panel');
  await expect(panel).toBeVisible();
  for (const name of [a, b]) {
    const testId = WRITER_CONTROLS[name];
    const control = testId ? panel.getByTestId(testId) : panel.getByRole('button', { name, exact: true });
    await expect(control).toBeVisible();
    await expect(control).toHaveAccessibleName(new RegExp(`^\\W*${escapeRe(name)}\\b`));
  }
  await expect(panel.getByTestId(/^doc-(apply-now|queue)$/), 'no "Apply now" / "Queue"').toHaveCount(0);
});

// a toast (e.g. "Approval waiting") goes away by itself: the baseline waits for it, so it never covers the bar
Then('the editor looks like the baseline {string}', async ({ e2e }, name) => {
  await expect(e2e.window.getByTestId('toast').filter({ visible: true }), 'no toast over the editor').toHaveCount(0, { timeout: RUN_TIMEOUT });
  await fitToBaseline(editor(e2e.window), name);
  await expect(editor(e2e.window)).toHaveScreenshot(name);
});

// ---- #329: the review's verdict and its open notes pinned to the sections ---------------------------------
// The reviewer's note was loose text in an amber band, under a big sign-off panel over the document (#671 mock-4/5).
// Assumes these data-testids (the developer adds them, fronts/plan/views/docs/; the unit tests use the same):
//   docs-review-verdict    the review's score as its own element, data-quality="good|acceptable|weak" (good >= 9
//                          "Ready to accept", acceptable >= 7 "Good · with caveats", weak < 7 "Needs changes"), its
//                          text the score ("5.5 / 10") and the verdict in words; coloured by its quality (green, blue,
//                          red), never amber
//   docs-review-notes      the open notes, apart from the verdict; each docs-review-note with data-docs-section (the
//                          id of the section it is pinned to, the section list's data-docs-section; "general" for a
//                          note that names no section of the document, e.g. an old review's, shown under "General"),
//                          its text docs-note-text and its buttons docs-note-apply ("Apply": sent to the writer, the
//                          note leaves the open notes), docs-note-edit ("Edit": its text in the writer's drawer, to
//                          rework before it is sent) and docs-note-discard ("Discard": the note leaves the open notes
//                          at once, an Undo brings it back)
//   docs-section-notes     in a docs-section-item, the count of the section's open notes (none or 0 when it has none)
// The next step bar (#325): its one filled button is the sign-off (#384 "Go to the Spec", "Go to the Plan", "Accept
// plan"), off with "N open notes" while notes are open, "Apply N notes" a ghost beside it. The big sign-off panel is gone.
// The simulated reviewer (packages/engine/engine/providers.js MOCK_SEQUENCES.score) scores 5.5 at the first review,
// 7 at the second and 8.6 after, each with one major note whose anchor names no section ("General"): a good verdict
// (>= 9), a note pinned to a section and a section's count above 0 are covered by the unit tests.
const reviewVerdict = (page) => editor(page).getByTestId('docs-review-verdict');
const openNotes = (page) => answersList(page).getByTestId('docs-review-note');
// #567 (craftorio-docs assets/issues/documents-simple-flow) the notes and the writer's questions are ONE list to answer,
// each with two answers. Assumes these data-testids (the developer adds them; the unit tests use the same):
//   docs-review-notes      the one list: the open notes (docs-review-note) and the unanswered questions
//                          (docs-decision-card, its options docs-decision-option, data-recommended="true" on the
//                          recommended one), shown with or without the old fold (details.docs-notes-fold) around it
//   docs-answers-left      at its top, "N of M left"
//   docs-answer-done       an answered one, data-answer="applied|left", its text and what was answered in words
//                          ("Applied", "Left as it is"); docs-answer-undo inside it opens it again
// showNotes: the list in view (its fold opened first when it has one), as a person reads it → the list
const guidedEditor = (page) => page.locator('#docs-editor.docs-reading');
// Drafts track reading progress. Approved sections use free navigation in the same reader.
const trackedReading = (page) => guidedEditor(page).and(page.locator('.docs-tracking'));
const guidedPoint = (page) => guidedEditor(page).locator('.docs-review-point').first();
const guidedAction = (page, id) => guidedEditor(page).locator('[data-docs-read="' + id + '"]:visible').first();

async function showGuidedReview(page) {
  const point = guidedPoint(page);
  await expect(point).toBeVisible({ timeout: RUN_TIMEOUT });
  if (await point.getAttribute('aria-current') !== 'true') await point.click();
  const review = guidedEditor(page).locator('#docs-review-step');
  await expect(review).toBeVisible();
  await expect(point).toHaveAttribute('aria-current', 'true');
  return review;
}

async function finishReading(page) {
  const done = guidedEditor(page).locator('#docs-read-finish');
  if (!await done.isVisible()) await guidedAction(page, 'finish').click({ timeout: RUN_TIMEOUT });
  await expect(done).toBeVisible();
}

Then('the document still has an unread section', async ({ e2e }) => {
  const page = e2e.window;
  const unread = trackedReading(page).getByTestId('docs-section-item')
    .and(page.locator('[data-state="to-read"]:not(.docs-read-checked)'));
  await expect(unread.first()).toBeVisible({ timeout: RUN_TIMEOUT });
});

Then('the internal document review has no user-facing controls', async ({ e2e }) => {
  const doc = editor(e2e.window);
  await expect(doc).toBeVisible();
  for (const id of ['docs-review-verdict', 'docs-review-note', 'docs-review-again']) {
    await expect(doc.getByTestId(id)).toBeHidden();
  }
  await expect(doc.getByRole('button', { name: /review again|send to review|apply the \d+ recommended|go on without a review/i })).toHaveCount(0);
  await expect(doc.getByText(/reviewer.s score|the reviewer is reading/i)).toHaveCount(0);
});

Then('approval directs me to the pending questions', async ({ e2e }) => {
  const page = e2e.window;
  await guidedAction(page, 'finish').click();
  await expect(sectionItem(page, 'Pending questions')).toHaveAttribute('aria-current', 'true');
  await expect(guidedAction(page, 'approve')).toBeHidden();
  await expect(page.getByRole('dialog')).toBeHidden();
});

When('I answer the remaining pending questions with their recommendations', async ({ e2e }) => {
  const page = e2e.window;
  const pending = sectionItem(page, 'Pending questions');
  if (!await pending.isVisible()) return;
  await pending.click();
  const reader = guidedEditor(page);
  const total = await reader.locator('.docs-intent-question[data-question] .docs-interview-dot[data-answered=false]').count();
  expect(total).toBeGreaterThan(0);
  for (let i = 0; i < total; i++) {
    const question = reader.locator('.docs-intent-question[data-question]:visible');
    const id = await question.getAttribute('data-question');
    const save = question.locator('[data-docs-save-pick]');
    await expect(save).toBeDisabled();
    await question.locator('[data-docs-pick]:has(.docs-decision-rec)').click();
    await save.click();
    await expect(reader.locator('[data-question="' + id + '"]')).toHaveCount(0, { timeout: RUN_TIMEOUT });
  }
  await expect(pending).toHaveCount(0);
});

async function confirmGuidedApproval(page) {
  const button = page.locator('#btn-confirm-yes');
  const stage = await editor(page).getAttribute('data-stage');
  if (stage === 'intent') await expect(button).toHaveAccessibleName('Approve Intent and go to Spec');
  if (stage === 'spec') await expect(button).toHaveAccessibleName('Approve Spec and go to Plan');
  if (stage === 'plan') await expect(button).toHaveAccessibleName('Sign Plan and go to Roadmap');
  await expect(button).toHaveClass(/\bprimary\b/);
  await button.click();
}

async function chooseGuidedNote(e2e, action) {
  const page = e2e.window;
  const review = await showGuidedReview(page);
  if (action === 'Undo') return review.locator('[data-docs-answer-undo]').click();
  e2e.docNoteText = await guidedPoint(page).getAttribute('title');
  expect(e2e.docNoteText).toMatch(/\S/);
  const id = { Apply: 'apply', 'Leave as it is': 'dismiss', Edit: 'edit' }[action];
  expect(id).toBeTruthy();
  const prompt = review.locator('#docs-review-request');
  if (await prompt.isVisible()) {
    await expect(prompt).toHaveValue(e2e.docNoteText);
    if (id === 'edit') return prompt.focus();
    return guidedAction(page, id === 'apply' ? 'review-send' : 'review-keep').click();
  }
  const choice = guidedAction(page, 'pick-' + id);
  await expect(choice).toBeEnabled({ timeout: RUN_TIMEOUT });
  await choice.click();
  await expect(guidedAction(page, 'confirm-point')).toBeEnabled();
  await guidedAction(page, 'confirm-point').click();
}

const answersList = (page) => editor(page).getByTestId('docs-review-notes');
async function showNotes(page) {
  const list = answersList(page);
  await expect(list).toHaveCount(1, { timeout: RUN_TIMEOUT });
  const fold = editor(page).locator('details.docs-notes-fold');
  if (await fold.count() && !(await fold.evaluate((d) => d.open))) await fold.locator('summary').click();
  await expect(list).toBeVisible();
  return list;
}
const answeredNote = (e2e) => answersList(e2e.window).getByTestId('docs-answer-done').filter({ hasText: e2e.docNoteText });
const ANSWERS = { Applied: 'applied', 'Left as it is': 'left' };
// #566 one word per act: "Discard" reads "Leave as it is" (its data-testid kept, docs-note-discard); "Edit" moved to
// the note's ⋯ (docs-note-more, aria-expanded), opened first when the button is not shown
const NOTE_ACTIONS = { Apply: 'docs-note-apply', Edit: 'docs-note-edit', 'Leave as it is': 'docs-note-discard' };
// the hue ranges (0-360) of each quality's colour (red wraps around 0); amber (hue 30-60) is never one of them
const QUALITY_HUES = { good: [[90, 170]], acceptable: [[200, 260]], weak: [[340, 360], [0, 20]] };

// the saturated hues of an element's text, border and background colours ("rgb(a)" strings)
const huesOf = (el) => {
  const s = getComputedStyle(el);
  return [s.color, s.borderTopColor, s.borderLeftColor, s.backgroundColor, s.outlineColor].map((c) => {
    const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/.exec(c || '');
    if (!m || (m[4] !== undefined && Number(m[4]) === 0)) return null;
    const [r, g, b] = [m[1], m[2], m[3]].map((x) => Number(x) / 255);
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    if (d < 0.2) return null; // grey, white, black: not a quality's colour
    let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
    return ((h % 360) + 360) % 360; // 0-360, so the blue of "acceptable" (#7c9cff, 225) stays 225
  }).filter((h) => h !== null);
};

// "good" | "acceptable" | "weak"; the score as the scenario writes it ("7" also reads "7.0")
// #366 'marked "before your changes"': the text changed after the review, the verdict (docs-review-verdict, #329)
// says so (docs-review-stale inside it); 'on the current text': no such mark, the review read the text as it is
// (one definition with the score's, rebased on #328: the documents suite's step budget)
// #567 ', saying it does not block the approval': the score's line says so in words
Then(/^the review verdict (?:reads "([^"]*)" out of 10 and "([^"]*)", coloured as "([^"]*)"(, saying it does not block the approval)?|is marked "([^"]*)"|is on the current text)$/, async ({ e2e }, score, words, quality, noBlock, stale) => {
  if (await trackedReading(e2e.window).isVisible()) {
    const review = await showGuidedReview(e2e.window);
    const details = review.locator('.docs-review-details');
    if (await details.getAttribute('open') === null) await details.locator('summary').click();
    await expect(details).toBeVisible();
    await expect(details).toContainText(score ? "Reviewer's score: " + score + ' of 10' : /score: [0-9.]+ of 10/);
    if (stale) await expect(details).toContainText(stale);
    else await expect(details).not.toContainText('before your changes');
    return;
  }
  const verdict = reviewVerdict(e2e.window);
  await expect(verdict).toBeVisible({ timeout: RUN_TIMEOUT });
  if (score == null) { // an unmatched group: null (playwright-bdd) or undefined
    await expect(verdict).toContainText(/\d(\.\d+)?\s*(\/|of)\s*10/);
    const mark = verdict.getByTestId('docs-review-stale');
    if (stale) {
      await expect(mark).toBeVisible({ timeout: RUN_TIMEOUT });
      await expect(mark).toContainText(stale);
    } else {
      await expect(mark.filter({ visible: true }), 'the verdict is on the current text').toHaveCount(0, { timeout: RUN_TIMEOUT });
    }
    return;
  }
  expect(QUALITY_HUES[quality], `"${quality}" is a quality of the review`).toBeTruthy();
  await expect(verdict).toHaveAttribute('data-quality', quality, { timeout: RUN_TIMEOUT });
  // #566 the score reads "5.5 of 10 · needs changes: …" (the mockup's "5,5 de 10 · precisa de ajustes"), "/ 10" still taken
  await expect(verdict).toContainText(new RegExp(`(^|[^\\d.])${escapeRe(score)}(\\.0)?\\s*(/|of)\\s*10(\\D|$)`));
  await expect(verdict).toContainText(words, { ignoreCase: true });
  if (noBlock) await expect(verdict, 'the score says it does not block').toContainText(/does not (block|stop|prevent)/i);
  const hues = await verdict.evaluate(huesOf);
  const inRange = (h) => QUALITY_HUES[quality].some(([from, to]) => h >= from && h <= to);
  expect(hues.some(inRange),`the verdict is coloured as "${quality}" (hues ${hues.join(', ')})`).toBe(true);
  expect(hues.some((h) => h >= 30 && h <= 60), 'the verdict is never amber').toBe(false);
});

// "no open note" or N open notes; "under <section>": each pinned to that section (its id, read from the section list),
// or to "General" (data-docs-section="general") for the notes that name no section of the document
// #567 ', "N of M left" on top of its list': the count of what is left to answer, notes and questions; ', the answered one
// "Applied" | "Left as it is"': the note last acted on is listed as answered, saying how, with its Undo
Then(/^the review shows (no|\d+) open notes?(?: under "([^"]*)")?(?:, "([^"]*)" on top of its list)?(?:, the answered one "(Applied|Left as it is)")?$/, async ({ e2e }, count, section, left, answer) => {
  const page = e2e.window;
  const n = count === 'no' ? 0 : Number(count);
  if (await trackedReading(page).isVisible()) {
    const points = guidedEditor(page).locator('.docs-review-point');
    const open = points.filter({ hasNotText: /✓|…/ });
    await expect(open).toHaveCount(n, { timeout: RUN_TIMEOUT });
    if (section) await expect(open.first()).toContainText(section);
    if (left && n) await expect(guidedAction(page, 'notes').locator('span')).toContainText(new RegExp('\\b' + n + ' (decision|optional)'));
    if (answer) {
      await expect(points.first()).toContainText('✓', { timeout: RUN_TIMEOUT });
      const review = await showGuidedReview(page);
      await expect(review.locator('[data-review-state=done]')).toContainText(answer);
      await expect(review.locator('[data-docs-answer-undo]')).toBeEnabled();
    }
    return;
  }
  await expect(openNotes(page), 'the open notes').toHaveCount(n, { timeout: RUN_TIMEOUT });
  if (left) {
    const list = await showNotes(page);
    const top = list.getByTestId('docs-answers-left');
    await expect(top).toBeVisible();
    await expect(top).toHaveText(new RegExp(`^\\s*${escapeRe(left)}\\s*$`, 'i'), { timeout: RUN_TIMEOUT });
  }
  if (answer) {
    await showNotes(page);
    const done = answeredNote(e2e);
    await expect(done, 'the answered note is listed').toHaveCount(1, { timeout: RUN_TIMEOUT });
    await expect(done).toHaveAttribute('data-answer', ANSWERS[answer]);
    await expect(done).toContainText(answer, { ignoreCase: true });
    await expect(done.getByTestId('docs-answer-undo')).toBeEnabled();
  }
  if (!n || !section) return;
  const id = /^general$/i.test(section) ? 'general' : await sectionItem(page, section).first().getAttribute('data-docs-section');
  expect(id, `the section "${section}" has an id in the section list`).toBeTruthy();
  for (let i = 0; i < n; i++) await expect(openNotes(page).nth(i)).toHaveAttribute('data-docs-section', id);
  await expect(answersList(page), `the notes are shown under "${section}"`).toContainText(section);
});

// #566 the note's two answers, named by the one word of their act; no "Discard" any more
Then('a review note offers {string} and {string}', async ({ e2e }, a, b) => {
  if (await trackedReading(e2e.window).isVisible()) {
    const review = await showGuidedReview(e2e.window);
    const inline = await review.locator('#docs-review-request').isVisible();
    const choices = inline ? [['review-send', /^Send request/], ['review-keep', 'Keep text']]
      : [['pick-apply', 'Ask the Writer to make this change'], ['pick-dismiss', b]];
    for (const [id, label] of choices) {
      const button = guidedAction(e2e.window, id);
      await expect(button).toBeEnabled({ timeout: RUN_TIMEOUT });
      await expect(button).toHaveAccessibleName(label);
    }
    await expect(review.getByRole('button', { name: 'Discard', exact: true })).toHaveCount(0);
    return;
  }
  await showNotes(e2e.window);
  const note = openNotes(e2e.window).first();
  await expect(note).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(note.getByTestId('docs-note-text')).toHaveText(/\S/);
  for (const name of [a, b]) {
    const button = NOTE_ACTIONS[name] ? note.getByTestId(NOTE_ACTIONS[name]) : note.getByRole('button', { name, exact: true });
    await expect(button).toHaveAccessibleName(name);
    await expect(button).toBeEnabled();
  }
  await expect(note.getByRole('button', { name: 'Discard', exact: true }), 'no "Discard"').toHaveCount(0);
});

Then('the section {string} shows {int} open note(s) in the section list', async ({ e2e }, section, n) => {
  await expect(sectionItem(e2e.window, section)).toHaveCount(1, { timeout: RUN_TIMEOUT });
  await expectCount(sectionItem(e2e.window, section).getByTestId('docs-section-notes'), n, `the open notes of "${section}"`);
});

// "Apply" | "Leave as it is" | "Edit" on the first open note; its text is kept for "with the review note's text"
// (#566 "Edit" from the note's ⋯ when it is not shown on the note)
// #567 "Undo": the note answered last, opened again from its answered line
When('I choose {string} on the review note', async ({ e2e }, action) => {
  if (await trackedReading(e2e.window).isVisible()) return chooseGuidedNote(e2e, action);
  await showNotes(e2e.window);
  if (action === 'Undo') {
    expect(e2e.docNoteText, 'a review note was answered before').toBeTruthy();
    const undo = answeredNote(e2e).getByTestId('docs-answer-undo');
    await expect(undo).toBeEnabled({ timeout: RUN_TIMEOUT });
    await undo.click();
    return;
  }
  expect(NOTE_ACTIONS[action], `"${action}" is a review note's action`).toBeTruthy();
  const note = openNotes(e2e.window).first();
  await expect(note).toBeVisible({ timeout: RUN_TIMEOUT });
  e2e.docNoteText = ((await note.getByTestId('docs-note-text').textContent()) || '').trim();
  const button = note.getByTestId(NOTE_ACTIONS[action]);
  if (!(await button.isVisible())) {
    const more = note.getByTestId('docs-note-more');
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
  }
  await expect(button).toBeEnabled();
  await button.click();
});

// ---- #696: a long title cut with an ellipsis (mock-2) ----------------------------------------------------
// Assumes docs-item-title, the title of an item's card (#319; the one-line rows of #696 became cards).
// #325: "Send to review" left the toolbar's right end for the next step bar ("the toolbar ends with ... right
// after ..." is gone; the scenario checks it with "the document's primary action reads").

const boxOf = async (locator, what) => {
  await expect(locator, what).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${what} has a box on the screen`).toBeTruthy();
  return box;
};

Then('the title of the item {string} is cut with an ellipsis', async ({ e2e }, title) => {
  const name = item(e2e.window, title).getByTestId('docs-item-title');
  await expect(name).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(name).toHaveCSS('text-overflow', 'ellipsis');
  await expect(name).toHaveCSS('white-space', 'nowrap');
  const cut = await name.evaluate((el) => el.scrollWidth > el.clientWidth);
  expect(cut, 'the title is wider than its room, so the ellipsis shows').toBe(true);
});

// ---- #650: Maintain (maintain.md's incidents) and the front for intents --------------------------------
// Assumes these data-testids and roles (the developer adds them):
//   the Documents screen's views are tabs (role=tab) in <main>, one of them "Intents"
//   docs-intents        the Intents list (every item's intent.md); docs-intent-row one row per intent,
//                       its title and its status ("draft", "accepted") in its text; a click opens the
//                       intent in the editor (doc-editor, data-stage="intent")
//   docs-item-title     a list row's title (#696); a click opens the item in the editor
//   doc-stepper/doc-step the editor's six stages (#671); a click on a step opens that stage's document
//                       (data-stage="maintain" for maintain.md), rendered in the reader's iframe
// maintain.md's "## Incidents" table (docs/work/write-doc/maintain.md) is a table in the reader; its
// "New intent" cell links to the new intent. The new intent links back to the item's maintain.md.

const intentRow = (page, title) => page.getByTestId('docs-intents').getByTestId('docs-intent-row').filter({ hasText: title });

When('I open the {string} tab of the Documents screen', async ({ e2e }, name) => {
  await e2e.window.locator('#docs-list-more > summary').click();
  const tab = e2e.window.getByRole('main').getByRole('tab', { name, exact: true, includeHidden: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
});

Then('the intents list shows the intent {string} as {string}', async ({ e2e }, title, status) => {
  const row = intentRow(e2e.window, title);
  await expect(row).toHaveCount(1, { timeout: RUN_TIMEOUT });
  await expect(row).toContainText(new RegExp(`(^|\\W)${escapeRe(status)}(\\W|$)`, 'i'));
  // #264 the status alone, never the front matter's inline YAML comment ("draft # the owner's ...")
  await expect(row).not.toContainText(/(^|\s)#\s/);
});

When('I open the intent {string}', async ({ e2e }, title) => {
  const row = intentRow(e2e.window, title);
  await expect(row).toBeVisible({ timeout: RUN_TIMEOUT });
  await row.click();
  await expect(editor(e2e.window)).toHaveAttribute('data-stage', 'intent', { timeout: RUN_TIMEOUT });
});

When('I open the {string} stage of the item {string}', async ({ e2e }, stage, title) => {
  const page = e2e.window;
  // the row by its slug (data-item): a title can be part of another item's, as "checkout" is of "POST /api/checkout"
  const row = page.locator(`[data-testid="${CARD}"][data-item="${slugOf(title)}"]`);
  await expect(row).toBeVisible({ timeout: RUN_TIMEOUT });
  // #566 the editor's steps on top are Intent · Spec · Plan · Roadmap: Build, Shipped and Maintain stay on the item's
  // card, so the stage is opened from the card's own button of that name, and the editor shows that document
  await row.getByRole('button', { name: stage, exact: true }).click();
  await expect(editor(page)).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(editor(page)).toHaveAttribute('data-stage', stage.toLowerCase(), { timeout: RUN_TIMEOUT });
});

// #362 the reader shows one section at a time (the document's start first): the Incidents section is chosen in the
// section list, as the owner does, before its table is read
Then('the document\'s incidents list the error {string} with a link to its new intent', async ({ e2e }, error) => {
  const page = e2e.window;
  const doc = reader(page);
  const incidents = sectionItem(page, 'Incidents');
  await expect(incidents).toBeVisible({ timeout: RUN_TIMEOUT });
  await incidents.click();
  await expect(incidents).toHaveAttribute('aria-current', 'true');
  await expect(doc.getByRole('heading', { name: 'Incidents', exact: true })).toBeVisible({ timeout: RUN_TIMEOUT });
  const row = doc.getByRole('row').filter({ hasText: error });
  await expect(row).toHaveCount(1, { timeout: RUN_TIMEOUT });
  await expect(row.getByRole('link').first()).toBeVisible();
});

Then('the document links back to the maintain of the item {string}', async ({ e2e }, title) => {
  const slug = slugOf(title);
  const links = reader(e2e.window).getByRole('link');
  const pointsBack = new RegExp(`(^|/)${escapeRe(slug)}/maintain(\\.[a-z-]+)?\\.md(#.*)?$`, 'i');
  await expect.poll(async () => (await links.evaluateAll((as) => as.map((a) => a.getAttribute('href') || '')))
    .some((href) => pointsBack.test(href)), { timeout: RUN_TIMEOUT, message: `a link to docs/work/${slug}/maintain.md` }).toBe(true);
});

// ---- #12: a row reads its documents' `issue:` front matter, and a built and tested item is done --------
// Assumes these data-testids (the developer adds them), inside an item's card (docs-item-card, #319):
//   docs-item-issue-link   the link to the issue named in the item's documents' `issue:` front matter,
//                          its text holding the issue's number ("#629") (its href depends on the
//                          project's remote, not checked); absent when no document names an issue
//   docs-item-done         the row's "Done" state, shown once the plan is built and the test passed
// #369 the row's one button opens the document ("Open the spec", "Open the plan"); "Write the plan" and "Create epic
// and phase issues" are buttons of the opened document, found by their names.
// The items are seeded as committed files of the demo project's repository, as an earlier run leaves them:
// an accepted intent and a signed-off spec, and for a done item a built plan (every Progress row done)
// and a test.md with `status: passed`.

const SEED_DOCS = {
  intent: { status: 'accepted', title: 'Intent', body: ['## Problem', '', 'Owners cannot take old runs out of the list.'] },
  spec: { status: 'signed off', title: 'Spec', body: ['## Requirements', '', '**R1. Export.** A button exports the runs.'] },
  plan: { status: 'accepted', title: 'Plan', body: ['## Order of work', '', '1. Step 1.', '2. Step 2.', '', '## Progress', '', '| Step | Status | Run | Commit / PR |', '|---|---|---|---|', '| 1. Step 1 | done | run-1 | abc1234 |', '| 2. Step 2 | done | run-2 | def5678 |'] },
  test: { status: 'passed', title: 'Test', body: ['## Suite and tests', '', '| Run | Unit | E2E | Result |', '|---|---|---|---|', '| run-2 | 120 passed | 3 passed | pass |'] },
};
// #369 an accepted plan, not built: its Order of work and its Progress. #376 step 1 is done (its sign-off row will not
// be created: "já feito"), step 2 is not (its issue will be created)
const ACCEPTED_PLAN = { ...SEED_DOCS.plan, body: ['## Order of work', '', '1. Step 1.', '2. Step 2.', '', '## Progress', '', '| Step | Status | Run | Commit / PR |', '|---|---|---|---|', '| 1. Step 1 | done | run-1 | abc1234 |', '| 2. Step 2 | todo | | |'] };

const seedDoc = (slug, title, doc, issue, lang, override) => {
  const d = override || SEED_DOCS[doc];
  return [
    '---',
    `item: ${slug}`,
    ...(issue ? [`issue: ${JSON.stringify(issue)}`] : []),
    `stage: ${doc}`,
    `status: ${d.status}`,
    'date: 2026-10-01',
    lang === 'en' ? `translation: ${doc}.pt-BR.md` : `source: ${doc}.md`,
    '---',
    '',
    `# ${d.title}: ${title}`,
    '',
    ...d.body,
    '',
  ].join('\n');
};

function seedItem(e2e, title, docs, issue, overrides = {}) {
  const folder = demoFolder(e2e);
  const slug = slugOf(title);
  const dir = path.join(folder, 'docs', 'work', slug);
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(folder, '.git'))) git(e2e, folder, ['init', '-q', '-b', 'main']);
  for (const doc of docs) {
    fs.writeFileSync(path.join(dir, `${doc}.md`), seedDoc(slug, title, doc, issue, 'en', overrides[doc]));
    fs.writeFileSync(path.join(dir, `${doc}.pt-BR.md`), seedDoc(slug, title, doc, issue, 'pt-BR', overrides[doc]));
  }
  git(e2e, folder, ['add', '-A']);
  git(e2e, folder, ['commit', '-q', '-m', `Record the ${docs[docs.length - 1]} of ${title}`]);
  e2e.docItem = { title, slug, dir };
}

Given('the demo project\'s repository has the item {string} with a signed-off spec filed as {string}', async ({ e2e }, title, issue) => {
  seedItem(e2e, title, ['intent', 'spec'], issue);
});

// #369 "an accepted plan": the intent, the signed-off spec and the accepted plan (its Order of work, two steps)
// #376 "... that skipped its intent and spec": the accepted plan alone, no intent.md nor spec.md
Given(/^the demo project's repository has the item "([^"]*)" with (a signed-off spec|an accepted plan|an accepted plan that skipped its intent and spec) and no issue$/, async ({ e2e }, title, last) => {
  if (last === 'an accepted plan') seedItem(e2e, title, ['intent', 'spec', 'plan'], null, { plan: ACCEPTED_PLAN });
  else if (last !== 'a signed-off spec') seedItem(e2e, title, ['plan'], null, { plan: ACCEPTED_PLAN });
  else seedItem(e2e, title, ['intent', 'spec'], null);
});

Given('the demo project\'s repository has the item {string} built and tested, its test passed', async ({ e2e }, title) => {
  seedItem(e2e, title, ['intent', 'spec', 'plan', 'test'], '#629 (phase 1 of epic eduardogalbiati/multiagent-orchestrator#628)');
});

Then('the item {string} does not offer {string}', async ({ e2e }, title, action) => {
  const row = item(e2e.window, title);
  await expect(row).toBeVisible({ timeout: RUN_TIMEOUT });
  await expandDocument(row);
  await expect(row.getByRole('button', { name: action, exact: true })).toHaveCount(0);
});

// #369: the card's only action is its filled button (class "primary", docs-list.js), which opens the document; its line
// (docs-item-detail) says in words what comes next, with no second button for it
Then('the item {string} has one button, {string}, filled, and its line says {string}', async ({ e2e }, title, label, line) => {
  const row = item(e2e.window, title);
  await expect(row).toBeVisible({ timeout: RUN_TIMEOUT });
  await expandDocument(row);
  const actions = row.locator('button[data-action]');
  await expect(actions, 'the card has one action').toHaveCount(1);
  const button = row.getByTestId('docs-row-open');
  await expect(button).toHaveText('Open');
  await expect(button).toHaveAttribute('title', label);
  await expect(button).toHaveAccessibleName(label + ' · ' + title);
  await expect(button).toBeEnabled();
  await expect(button).toHaveClass(/\bprimary\b/);
  await expect(row.getByTestId('docs-item-detail')).toContainText(line);
});

Then('the item {string} links to the issue {string}', async ({ e2e }, title, issue) => {
  const row = item(e2e.window, title);
  await expect(row).toBeVisible({ timeout: RUN_TIMEOUT });
  await expandDocument(row);
  const link = row.getByTestId('docs-item-issue-link');
  await expect(link).toHaveCount(1);
  await expect(link).toBeVisible();
  await expect(link).toContainText(issue);
});

Then('the item {string} links to no issue', async ({ e2e }, title) => {
  const row = item(e2e.window, title);
  await expect(row).toBeVisible({ timeout: RUN_TIMEOUT });
  await expandDocument(row);
  await expect(row.getByTestId('docs-item-issue-link')).toHaveCount(0);
});

Then('the item {string} is shown as {string}', async ({ e2e }, title, state) => {
  const row = item(e2e.window, title);
  await expect(row).toBeVisible({ timeout: RUN_TIMEOUT });
  await expandDocument(row);
  const done = row.getByTestId('docs-item-done');
  await expect(done).toBeVisible();
  await expect(done).toHaveText(new RegExp(`^\\s*${escapeRe(state)}\\s*$`));
});

Then('the item {string} is not shown as done', async ({ e2e }, title) => {
  const row = item(e2e.window, title);
  await expect(row).toBeVisible({ timeout: RUN_TIMEOUT });
  await expandDocument(row);
  await expect(row.getByTestId('docs-item-done')).toHaveCount(0);
});

// ---- #182: dated folders, docs/work/YYYY-MM-DD-<name>/ ------------------------------------------------
// Assumes these data-testids (the developer adds them):
//   docs-item-date   inside an item's card (docs-item-card, #319): the item's creation date (its folder's YYYY-MM-DD) formatted in
//                    the interface language (uiLocale: en → en-US "11/29/2026", pt-BR "29/11/2026"), its
//                    text only the date
//   docs-sort        the Items list's sort control, a <select> (role=combobox) in <main> with the option
//                    "Newest first" (newest creation date at the top)
// A row's data-item stays its folder's name (the dated one); docs-item-title shows the name without the date.
// The dated items are seeded with the #696 step (an accepted intent in the folder given).

const DATED = /^(\d{4})-(\d{2})-(\d{2})-/;
const anyDate = /\d{4}-\d{2}-\d{2}/;
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

Then('the item {string} shows its name {string} without the date of its folder', async ({ e2e }, title, name) => {
  const row = item(e2e.window, title);
  await expect(row).toHaveCount(1, { timeout: RUN_TIMEOUT });
  await expect(row).toHaveAttribute('data-item', DATED);
  const shown = row.getByTestId('docs-item-title');
  await expect(shown).toHaveText(new RegExp(`^\\s*${escapeRe(name)}\\s*$`));
  await expect(shown).not.toContainText(anyDate);
});

Then('the item {string} shows the date {string}', async ({ e2e }, title, date) => {
  const row = item(e2e.window, title);
  await expect(row).toHaveCount(1, { timeout: RUN_TIMEOUT });
  await expect(row.getByTestId('docs-item-date')).toHaveText(new RegExp(`^\\s*${escapeRe(date)}\\s*$`));
});

When('I sort the items by {string}', async ({ e2e }, order) => {
  const sort = e2e.window.getByRole('main').getByTestId('docs-sort');
  await expect(sort).toBeVisible({ timeout: RUN_TIMEOUT });
  await sort.selectOption({ label: order });
  await expect(sort.locator('option:checked')).toHaveText(order);
});

// the given items, in this order, among the rows ("A, B, C"); other rows may sit between them
Then('the items are listed in the order {string}', async ({ e2e }, names) => {
  const page = e2e.window;
  const expected = listOf(names);
  for (const name of expected) await expect(item(page, name)).toHaveCount(1, { timeout: RUN_TIMEOUT });
  await expect.poll(async () => {
    const titles = (await page.getByTestId(CARD).getByTestId('docs-item-title').allTextContents()).map((t) => t.trim());
    return titles.filter((t) => expected.includes(t));
  }, { message: `the items read ${names}` }).toEqual(expected);
});

// the row of the folder <date>-<slug of the title>, the date today's (local, or UTC around midnight), shown
// in the interface language (English: en-US, M/D/YYYY)
Then('the new item {string} is listed with today\'s date', async ({ e2e }, title) => {
  const row = e2e.window.locator(`[data-testid="${CARD}"][data-item$="-${slugOf(title)}"]`);
  await expect(row).toHaveCount(1, { timeout: RUN_TIMEOUT });
  const folder = await row.getAttribute('data-item');
  const m = DATED.exec(folder || '');
  expect(m, `the new item's folder "${folder}" starts with its date`).toBeTruthy();
  const now = new Date();
  const today = [isoDay(now), now.toISOString().slice(0, 10)];
  expect(today, `the folder "${folder}" carries today's date`).toContain(`${m[1]}-${m[2]}-${m[3]}`);
  await expect(row.getByTestId('docs-item-title')).not.toContainText(anyDate);
  await expect(row.getByTestId('docs-item-date')).toHaveText(new RegExp(`^\\s*${Number(m[2])}/${Number(m[3])}/${m[1]}\\s*$`));
});

// ---- #308: the documents repository the manifest names, not a project of the workspace ------------------------
// The demo project's .craftorio/project.yaml says `docs: { repo, folder }`. Without network the repository is a
// local git repository under the scenario's scratch folder named by its file:// URL (as onboarding.steps.js imports
// one: git ls-remote and git clone accept it, no provider check); the unreachable one is the file:// URL of a folder
// that does not exist (git ls-remote fails as for a repository with no access). The engine is assumed to accept any
// git URL in `docs.repo` as it accepts an owner/name, and to name the repository by its last path segment.
// Assumes these data-testids (the developer adds them):
//   docs-missing-repo      the Documents screen's notice "<project>'s documents live in <repo>", shown instead of the
//                          items while the manifest's repository is not a project of the workspace
//   docs-add-repo          its button "Add <repo name>" (clones it with projects:create { repo }, links it with
//                          push off); the notice goes away and the list shows that repository's items
//   docs-add-repo-error    next to it, why it could not add it (no access, offline); nothing else changes
// Project Settings > Documents shows "from the repository's manifest" next to the location (project-docs).

const missingRepo = (page) => page.getByTestId('docs-missing-repo');
const ADD_TIMEOUT = 45000; // the access check (git ls-remote) and a local clone, as onboarding.steps.js's IMPORT_TIMEOUT

function writeManifest(e2e, docs) {
  const folder = demoFolder(e2e);
  if (!fs.existsSync(path.join(folder, '.git'))) git(e2e, folder, ['init', '-q', '-b', 'main']);
  fs.mkdirSync(path.join(folder, '.craftorio'), { recursive: true });
  const lines = ['version: 1', 'docs:', `  repo: ${JSON.stringify(docs.repo)}`, ...(docs.folder ? [`  folder: ${docs.folder}`] : []),
    ...(docs.push ? ['  push: true'] : []), ''];
  fs.writeFileSync(path.join(folder, '.craftorio', 'project.yaml'), lines.join('\n'));
  git(e2e, folder, ['add', '-A']);
  git(e2e, folder, ['commit', '-q', '-m', 'Keep the documents in their own repository']);
}

// #652 "with a draft intent and its open decisions": the item's intent is a draft whose Open questions hold D1 and D2
// (OPEN_DECISIONS), else an accepted one; ", and turns publishing on for everybody": the manifest's team rule
// (`docs.push: true`, the key of the #652 unit tests, docs-location-publish-652.test.js), every act published at once. The repository is the remote the workspace
// clones: a non-bare one whose checked-out main accepts a push (receive.denyCurrentBranch updateInstead), so a
// teammate's publish is a commit in it (below) and the app's push lands in it
Given(/^the demo project's manifest keeps its documents in the folder "([^"]*)" of the repository "([^"]*)", not in the workspace, which has the item "([^"]*)"( with a draft intent and its open decisions)?(, and turns publishing on for everybody)?$/, async ({ e2e }, docsFolder, name, title, draft, publish) => {
  const repo = path.join(e2e.scratch, 'folders', name);
  const slug = slugOf(title);
  const dir = path.join(repo, docsFolder, slug);
  const status = draft ? 'draft' : 'accepted';
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(repo, 'README.md'), `# ${name}\n`);
  fs.writeFileSync(path.join(dir, 'intent.md'), intentMd(slug, title, 'en', status, !!draft));
  fs.writeFileSync(path.join(dir, 'intent.pt-BR.md'), intentMd(slug, title, 'pt-BR', status, !!draft));
  git(e2e, repo, ['init', '-q', '-b', 'main']);
  git(e2e, repo, ['config', 'receive.denyCurrentBranch', 'updateInstead']);
  git(e2e, repo, ['add', '-A']);
  git(e2e, repo, ['commit', '-q', '-m', `${draft ? 'Draft' : 'Accept'} the intent of ${title}`]);
  e2e.docsRemote = { name, dir: repo, folder: docsFolder };
  writeManifest(e2e, { repo: pathToFileURL(repo).href, folder: docsFolder, push: !!publish });
});

Given('the demo project\'s manifest keeps its documents in the repository {string}, which cannot be reached', async ({ e2e }, name) => {
  const repo = path.join(e2e.scratch, 'folders', 'missing', name);
  expect(fs.existsSync(repo), 'the unreachable repository has no folder').toBe(false);
  writeManifest(e2e, { repo: pathToFileURL(repo).href, folder: 'intents' });
});

Then('the Documents screen says the documents of {string} live in {string} and offers {string}', async ({ e2e }, project, repo, action) => {
  const notice = missingRepo(e2e.window);
  await expect(notice).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(notice).toContainText(new RegExp(`${escapeRe(project)}.{0,4}s documents live in .*${escapeRe(repo)}`));
  const add = notice.getByTestId('docs-add-repo');
  await expect(add).toHaveAccessibleName(action);
  await expect(add).toBeEnabled();
  await expect(notice.getByTestId('docs-add-repo-error')).toHaveCount(0);
});

// #652 "on the conflict screen": one of its answers (Keep mine, Keep theirs, Join both), a button named by its label
When(/^I choose "([^"]*)" on the (Documents|conflict) screen$/, async ({ e2e }, action, where) => {
  if (where === 'conflict') {
    const answer = conflictScreen(e2e.window).getByRole('button', { name: action, exact: true });
    await expect(answer).toBeEnabled({ timeout: RUN_TIMEOUT });
    await answer.click();
    return;
  }
  const add = missingRepo(e2e.window).getByTestId('docs-add-repo');
  await expect(add).toHaveAccessibleName(action);
  e2e.docsReposBefore = reposOf(e2e);
  await add.click();
});

// the clone folders of the workspace (<workspace>/repos), to tell that a failed add cloned nothing
function reposOf(e2e) {
  const repos = path.join(e2e.scratch, 'workspace', 'repos');
  return fs.existsSync(repos) ? fs.readdirSync(repos).sort() : [];
}

Then('the Documents screen says why it cannot add {string} and nothing was added', async ({ e2e }, repo) => {
  const notice = missingRepo(e2e.window);
  const error = notice.getByTestId('docs-add-repo-error');
  await expect(error).toBeVisible({ timeout: ADD_TIMEOUT });
  // the reason in words: no access, or the repository cannot be reached (offline, not found)
  await expect(error).toContainText(/access|reach|offline|not found|does not exist/i);
  await expect(notice).toContainText(repo);
  await expect(notice.getByTestId('docs-add-repo')).toBeVisible();
  expect(reposOf(e2e), 'no repository was cloned into the workspace').toEqual(e2e.docsReposBefore);
  await expect(e2e.window.getByTestId(CARD)).toHaveCount(0);
});

Then('the item {string} is not listed', async ({ e2e }, title) => {
  await expect(item(e2e.window, title)).toHaveCount(0, { timeout: ADD_TIMEOUT });
});

// #652 "the project settings say "…"": a line of the Documents section, e.g. the manifest's team rule on publishing
Then(/^the project settings say (?:the documents' location comes )?"([^"]*)"$/, async ({ e2e }, origin) => {
  const where = projectSettings(e2e.window).getByTestId('project-docs');
  await revealInProjectSettings(e2e.window, where, RUN_TIMEOUT);
  await expect(projectSettings(e2e.window).getByText(origin).filter({ visible: true }).first()).toBeVisible({ timeout: RUN_TIMEOUT });
});

// ---- #652: the documents live on the remote, every act published at once ----------------------------------------
// The remote is the #308 documents repository (the manifest's Given above, its folder e2e.docsRemote.dir): a teammate's
// publish is a commit in it under their name (the push the app would receive); "cannot be reached" moves its folder
// away (git fails as offline: the file:// URL leads nowhere) and "can be reached again" brings it back. Opening the
// Documents screen or a document fetches first; an act (a note applied or left, an answer, an approval, a section
// finished) is committed and pushed at once. Assumed: the app publishes what was kept "not published" when the remote
// answers again, at the latest when the Documents screen is opened (the step polls).
// Assumes these data-testids (the developer adds them):
//   docs-remote-news      on the Documents screen, one line per arrival from the remote ("Ana published the intent of
//                         Dark mode"); absent when nothing arrived
//   docs-unpublished      on the editor (doc-editor) and on an item's card (docs-item-card): "Not published" with the
//                         reason (the remote cannot be reached); absent once published
//   docs-conflict         the conflict screen (docs-conflict.js), data-section="<section>": one section at a time,
//                         docs-conflict-count its "1 of N", two docs-conflict-version side by side: data-version="mine"
//                         ("Your version", my text) on the left, data-version="theirs" ("<name>'s version, published N
//                         min ago", their text) on the right; docs-conflict-why the line saying it is a product decision
//                         two people answered differently; the answers are buttons named "Keep mine", "Keep theirs",
//                         "Join both" (docs-conflict-mine, docs-conflict-theirs, docs-conflict-join: the ids of the #652
//                         renderer unit test, so the versions' panels carry another id)
const remoteNews = (page) => page.getByRole('main').getByTestId('docs-remote-news');
const conflictScreen = (page) => page.getByTestId('docs-conflict');
const PUBLISH_TIMEOUT = 45000; // a fetch, a commit and a push to the local remote (ADD_TIMEOUT's order)
const OFFLINE_REASON = /reach|offline|network|connect|not found|does not exist/i;

const docsRemoteOf = (e2e, name) => {
  const remote = e2e.docsRemote;
  expect(remote && remote.name, `the documents repository "${name}" was seeded`).toBe(name);
  return remote;
};

// the lines of the decision `id` (**D<n>. …**) up to its last non-blank line, in an intent's markdown
const decisionBlock = (lines, id) => {
  const start = lines.findIndex((l) => l.startsWith(`**${id}.`));
  if (start < 0) return null;
  let end = start;
  for (let i = start + 1; i < lines.length && !/^\*\*D\d+\./.test(lines[i]) && !/^#/.test(lines[i]); i++) if (lines[i].trim()) end = i;
  return { start, end };
};
const chosenIn = (md, id) => {
  const lines = md.split('\n');
  const b = decisionBlock(lines, id);
  return b ? lines.slice(b.start, b.end + 1).map((l) => /^\*\*Chosen:\*\*\s*(.*)$/.exec(l)?.[1]).filter(Boolean).map((s) => s.trim()) : [];
};

// a teammate's publish: a new item with a draft intent, or the answer to a decision of an item's intent (its
// **Chosen:** line, as the app records it, docs-decisions.js keepDecisions), committed in the remote under their
// name, "N minutes ago" dating the commit (the conflict screen says how long ago it was published)
When(/^"([^"]*)" (?:publishes|published) (?:the item "([^"]*)" with a draft intent|the answer "([^"]*)" to the decision "([^"]*)" of the item "([^"]*)") in "([^"]*)"(?: (\d+) minutes ago)?$/, async ({ e2e }, who, newItem, answer, decision, answered, name, minutes) => {
  const remote = docsRemoteOf(e2e, name);
  // The local draft must be loaded before the competing change reaches the remote.
  if (decision) await openQuestion(e2e.window, decision);
  const date = new Date(Date.now() - (Number(minutes) || 0) * 60000).toISOString();
  const title = newItem || answered;
  const slug = slugOf(title);
  const dir = path.join(remote.dir, remote.folder, slug);
  if (newItem) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'intent.md'), intentMd(slug, title, 'en', 'draft'));
    fs.writeFileSync(path.join(dir, 'intent.pt-BR.md'), intentMd(slug, title, 'pt-BR', 'draft'));
  } else {
    const file = path.join(dir, 'intent.md');
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const b = decisionBlock(lines, decision);
    expect(b, `the intent of "${title}" holds the decision ${decision}`).toBeTruthy();
    lines.splice(b.end + 1, 0, `**Chosen:** ${answer}`);
    fs.writeFileSync(file, lines.join('\n'));
  }
  git(e2e, remote.dir, ['add', '-A'], { name: who, date });
  git(e2e, remote.dir, ['commit', '-q', '-m', newItem ? `Draft the intent of ${title}` : `Record the chosen option for ${decision}: ${answer}`], { name: who, date });
});

Then('the Documents screen says in one line {string}', async ({ e2e }, said) => {
  // one line per arrival (the #652 renderer unit test): the one saying it
  const line = remoteNews(e2e.window).filter({ hasText: said });
  await expect(line).toHaveCount(1, { timeout: PUBLISH_TIMEOUT });
  await expect(line).toBeVisible();
  const { height, lineHeight } = await line.evaluate((el) => {
    const s = getComputedStyle(el);
    const lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2;
    return { height: el.getBoundingClientRect().height, lineHeight: lh };
  });
  expect(height, `"${said}" fits one line`).toBeLessThan(lineHeight * 1.6 + 16); // its padding allowed
});

When(/^"([^"]*)" (cannot be reached|can be reached again)$/, async ({ e2e }, name, state) => {
  const remote = docsRemoteOf(e2e, name);
  const away = `${remote.dir}.away`;
  if (state === 'cannot be reached') fs.renameSync(remote.dir, away);
  else fs.renameSync(away, remote.dir);
});

// "Not published" with its reason on the open document, or on an item's card; "no longer": the act was published
Then(/^(?:the document|the item "([^"]*)") (says|no longer says) "Not published"(, with the reason)?$/, async ({ e2e }, title, says, reason) => {
  const page = e2e.window;
  const scope = title ? item(page, title) : editor(page);
  await expect(scope).toBeVisible({ timeout: RUN_TIMEOUT });
  const mark = scope.getByTestId('docs-unpublished');
  if (says !== 'says') {
    await expect(mark).toHaveCount(0, { timeout: PUBLISH_TIMEOUT });
    return;
  }
  await expect(mark).toBeVisible({ timeout: PUBLISH_TIMEOUT });
  await expect(mark).toContainText(/not published/i);
  if (reason) await expect(mark).toContainText(OFFLINE_REASON);
});

// what the remote's main holds (git show, never the workspace's clone): the intent's status, or the one answer
// chosen for a decision
Then(/^"([^"]*)" holds the intent of "([^"]*)" (?:as "([^"]*)"|with "([^"]*)" chosen for the decision "([^"]*)")$/, async ({ e2e }, name, title, status, answer, decision) => {
  const remote = docsRemoteOf(e2e, name);
  const file = `${remote.folder}/${slugOf(title)}/intent.md`;
  const shown = () => {
    try { return git(e2e, remote.dir, ['show', `main:${file}`]); } catch { return ''; }
  };
  if (status) {
    await expect.poll(() => /^status:\s*(\S+)/m.exec(shown())?.[1] || null, { message: `${name} holds ${file} as "${status}"`, timeout: PUBLISH_TIMEOUT }).toBe(status);
    return;
  }
  await expect.poll(() => chosenIn(shown(), decision), { message: `${name} holds "${answer}" chosen for ${decision}`, timeout: PUBLISH_TIMEOUT }).toEqual([answer]);
});

// one section at a time, side by side: my version and the teammate's; "published N min ago" may read N + 1 or N + 2
// (the minute turns while the writer records the answer); a version's text holds its **Chosen:** answer
Then(/^the conflict screen (?:shows the section "([^"]*)", (\d+) of (\d+): "Your version" with "([^"]*)" beside "([^"]*)" with "([^"]*)"|is closed)$/, async ({ e2e }, section, n, total, mine, theirsLabel, theirs) => {
  const page = e2e.window;
  const screen = conflictScreen(page);
  if (!section) {
    await expect(screen).toHaveCount(0, { timeout: PUBLISH_TIMEOUT });
    return;
  }
  await expect(screen).toBeVisible({ timeout: PUBLISH_TIMEOUT });
  await expect(screen).toHaveAttribute('data-section', section);
  await expect(screen).toContainText(section);
  await expect(screen.getByTestId('docs-conflict-count')).toHaveText(new RegExp(`\\b${n} of ${total}\\b`));
  const minePanel = screen.getByTestId('docs-conflict-version').and(page.locator('[data-version="mine"]'));
  const theirsPanel = screen.getByTestId('docs-conflict-version').and(page.locator('[data-version="theirs"]'));
  await expect(minePanel).toContainText('Your version');
  await expect(minePanel).toContainText(new RegExp(`Chosen\\W*${escapeRe(mine)}`));
  const ago = /^(.*published )(\d+)( min ago.*)$/.exec(theirsLabel);
  const label = ago ? new RegExp(`${escapeRe(ago[1])}(${[0, 1, 2].map((k) => Number(ago[2]) + k).join('|')})${escapeRe(ago[3])}`) : theirsLabel;
  await expect(theirsPanel).toContainText(label);
  await expect(theirsPanel).toContainText(new RegExp(`Chosen\\W*${escapeRe(theirs)}`));
  const [a, b] = [await minePanel.boundingBox(), await theirsPanel.boundingBox()];
  expect(a && b, 'both versions are laid out').toBeTruthy();
  expect(a.x + a.width, 'my version on the left of theirs').toBeLessThanOrEqual(b.x + 1);
  expect(Math.abs(a.y - b.y), 'the two versions side by side, at the same height').toBeLessThan(40);
});

Then('the conflict screen says it is a product decision two people answered differently, and offers {string}', async ({ e2e }, answers) => {
  const screen = conflictScreen(e2e.window);
  await expect(screen).toBeVisible({ timeout: PUBLISH_TIMEOUT });
  const why = screen.getByTestId('docs-conflict-why');
  await expect(why).toContainText(/product decision/i);
  await expect(why).toContainText(/two people/i);
  await expect(why).toContainText(/differently/i);
  for (const name of listOf(answers)) await expect(screen.getByRole('button', { name, exact: true }), `the conflict screen offers "${name}"`).toBeEnabled();
});

Then('the item {string} is listed after the item {string}', async ({ e2e }, later, earlier) => {
  const page = e2e.window;
  await expect(item(page, later)).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(item(page, earlier)).toBeVisible();
  const titles = await page.getByTestId(CARD).getByTestId('docs-item-title').allTextContents();
  const at = (title) => titles.findIndex((t) => t.includes(title));
  expect(at(earlier), `"${earlier}" is listed`).toBeGreaterThanOrEqual(0);
  expect(at(later), `"${later}" is listed after "${earlier}"`).toBeGreaterThan(at(earlier));
});

// ---- #319: the Documents screen redesign (frozen mockup documentos-proposta@2026-12-06) -------------------------
// One centred column: the New item composer on top (no side panel), then the items' cards. Assumes (the developer
// adds them):
//   docs-new-item       the composer, data-moment="idea" (#364 its only moment: starting opens the new item's editor,
//                       unless docs-new-another, the "Create another" checkbox, is checked)
//   docs-new-idea       its idea text box; docs-new-title its title (an input, the suggestion editable);
//                       docs-new-folder the folder under it, its text "docs/work/<YYYY-MM-DD>-<slug>/"
//   [data-docs-start="intent|spec|plan"]  the three start choices, the chosen one aria-pressed="true" (or
//                       aria-checked="true" as a radio), its name in its text
//   docs-new-start      the start button, named by what it does ("Write the intent"), disabled with no idea
//   docs-item-card      an item's card, data-item (its folder) and data-state; inside it docs-item-title,
//                       docs-item-summary (its summary line), docs-item-date, docs-item-badge (the state badge),
//                       five [data-stage="intent|spec|plan|build|shipped"] in that order with data-status one of
//                       done|running|waiting|failed|pending|skipped (done, agents working, waits for me, failed,
//                       to do, skipped), and the state's actions as buttons with data-action="<id>"
//   docs-legend         the legend of the track's colours
//   [data-docs-filter="all|you|running|done|stopped"]  the filters, each with its count (a number) in its text

const STAGES = ['intent', 'spec', 'plan', 'roadmap'];
const STATUS_WORDS = { done: 'done', working: 'running', 'waiting for me': 'waiting', failed: 'failed', 'to do': 'pending', skipped: 'skipped' };
const FILTERS = { All: 'all', 'Needs you': 'you', 'In progress': 'running', Shipped: 'done', Stopped: 'stopped' };
const countIn = async (locator) => Number(((await locator.textContent()) || '').match(/\d+/)?.[0]);
When('I open New document', async ({ e2e }) => { await newDocument(e2e.window); });

Then('only Intent is available and the interview needs an idea', async ({ e2e }) => {
  const c = composer(e2e.window);
  await expect(c.getByTestId('docs-new-start-intent')).toBeChecked();
  for (const type of ['rfc', 'prd']) await expect(c.getByTestId('docs-new-start-' + type)).toBeDisabled();
  await expect(c.locator('#docs-new-writers, #docs-new-another, [data-docs-start], [data-testid=docs-new-how-direct]')).toHaveCount(0);
  await expect(c.getByTestId('docs-new-start')).toBeDisabled();
  await expect(c.getByTestId('docs-new-start')).toHaveAccessibleName('Start interview');
});

When('I type the idea {string} in the New item composer', async ({ e2e }, idea) => {
  const c = await newDocument(e2e.window);
  await c.getByTestId('docs-new-idea').fill(idea);
  await expect(c.getByTestId('docs-new-start')).toBeEnabled();
});

// the folder carries today's date (local, or UTC around midnight) and the title's slug
Then('the New item composer suggests the title {string}', async ({ e2e }, title) => {
  const c = composer(e2e.window);
  await expect(c.getByTestId('docs-new-title')).toHaveValue(title);
  await expect(c.getByTestId('docs-new-title')).toBeEditable();
});

When('I start the new item from the composer', async ({ e2e }) => {
  await composer(e2e.window).getByTestId('docs-new-start').click();
});

// #364 starting a document opens it: its editor, the list hidden, its title in the title bar
// #333 ", with no interview": written directly, no interview card is shown (docs-interview)
// #566 ", not the run screen": opened from Home, the document's editor, not the Run screen (run-tab-row, run-screen.js)
Then(/^the editor opens on the (\w+) of "([^"]*)"(?:(, with no interview)|(, not the run screen))?$/, async ({ e2e }, stage, title, direct, notRun) => {
  const page = e2e.window;
  await expect(editor(page)).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(editor(page)).toHaveAttribute('data-stage', stage);
  await expect(page.getByTestId('doc-titlebar')).toContainText(title);
  await expect(composer(page)).toBeHidden();
  if (direct) await expect(interview(page), 'no interview when written directly').toHaveCount(0);
  if (notRun) await expect(page.getByTestId('run-tab-row').filter({ visible: true }), 'not the run screen').toHaveCount(0);
});

// "Intent" or "Intent, Spec, Plan, Build" as "done" | "working" | "waiting for me" | "failed" | "to do" | "skipped";
// #352 each stage shows that name on the card, the editor's stepper naming its steps the same way
Then('the item {string} shows {string} as {string} on its track', async ({ e2e }, title, names, status) => {
  const card = item(e2e.window, title);
  await expect(card).toHaveCount(1, { timeout: RUN_TIMEOUT });
  expect(STATUS_WORDS[status], `"${status}" is a status of the track`).toBeTruthy();
  for (const name of listOf(names)) {
    const stage = card.locator(`[data-stage="${name.toLowerCase()}"]`);
    await expect(stage).toHaveAttribute('data-status', STATUS_WORDS[status], { timeout: RUN_TIMEOUT });
    await expect(stage.locator('.docs-track-name')).toHaveText(name);
  }
});

Then('the item {string} shows its title, its summary, its date, its badge, its four stages and its actions', async ({ e2e }, title) => {
  const card = item(e2e.window, title);
  await expect(card).toHaveCount(1, { timeout: RUN_TIMEOUT });
  await expect(card).toHaveAttribute('data-state', /\S/);
  await expect(card.getByTestId('docs-item-title')).toContainText(title);
  await expandDocument(card);
  for (const part of ['docs-item-summary', 'docs-item-date', 'docs-item-badge']) {
    await expect(card.getByTestId(part)).toBeVisible();
    await expect(card.getByTestId(part)).toHaveText(/\S/);
  }
  const stages = card.locator('[data-stage]');
  await expect(stages).toHaveCount(STAGES.length);
  for (const [i, stage] of STAGES.entries()) {
    await expect(stages.nth(i)).toHaveAttribute('data-stage', stage);
    await expect(stages.nth(i)).toHaveAttribute('data-status', new RegExp(`^(${Object.values(STATUS_WORDS).join('|')})$`));
  }
  const actions = card.locator('button[data-action]');
  expect(await actions.count(), 'the card offers its state\'s actions').toBeGreaterThan(0);
  await expect(actions.first()).toBeEnabled();
  await card.locator('details.docs-row-extras > summary').click();
});

Then('the Documents screen shows the filters {string}, each with its count', async ({ e2e }, labels) => {
  const page = e2e.window;
  for (const label of listOf(labels)) {
    const filter = page.locator(`[data-docs-filter="${FILTERS[label]}"]`);
    await expect(filter, `the filter "${label}"`).toBeVisible();
    await expect(filter).toContainText(label);
    await expect(filter).toContainText(/\d+/);
  }
  // "All" counts every card
  await expect.poll(async () => (await countIn(page.locator('[data-docs-filter="all"]'))) === await page.getByTestId(CARD).count(),
    { message: 'the "All" filter counts every card' }).toBe(true);
});

// ---- #325: the editor's sections layout -------------------------------------------------------------------------
// The 3-column editor (outline, document, writer's chat, queue, changes, review) became a section list on the left
// and the chosen section on the right, the person's one next step in a bottom bar and the writer's chat in a compact
// drawer at the bottom, closed by default, in a window that never scrolls as a whole (each panel scrolls inside).
// Assumes these data-testids (the developer adds them; the unit tests use the same):
//   docs-section-list      the section list on the left: one docs-section-item per `##` heading of the document,
//                          its name in its text, data-state="to-read|decisions|changes|reviewed" (to read, has
//                          open decisions, has changes to review, reviewed), aria-current="true" on the chosen one;
//                          a click shows that section in the section pane
//   docs-section-pane      the chosen section as text (the reader, with its open decisions and changes marked);
//                          docs-section-prev / docs-section-next its previous / next section links (disabled or
//                          absent at the first / last section)
//   docs-next-step-bar     the bottom bar: docs-next-step its one filled button (the person's next step, named by
//                          its label), docs-next-step-status the status line on its left saying why it is disabled
//   docs-writer-drawer     the writer's chat drawer at the bottom (the `hidden` attribute when closed), opened by
//                          docs-writer-toggle or by selecting a passage; the toggle closes it too
// The toolbar's language switch (#671 doc-lang-en / doc-lang-pt) is gone with #332 (see its block below). A disabled
// control's reason (#322) is its title (or its wrapper's, as a disabled button gets no hover), the same text shown
// as a visible line of the screen.

const SECTION_STATES = { 'to read': 'to-read', 'with open decisions': 'decisions', 'with changes to review': 'changes', reviewed: 'reviewed' };
const drawer = (page) => page.getByTestId('docs-writer-drawer');

Then('the section list shows the sections {string}, each with its review state', async ({ e2e }, names) => {
  const page = e2e.window;
  const items = sectionList(page).getByTestId('docs-section-item');
  if (await trackedReading(page).isVisible() && !await items.and(page.locator('[aria-current=true]')).count()) await items.first().click();
  const expected = listOf(names);
  await expect(sectionList(page)).toBeVisible({ timeout: RUN_TIMEOUT });
  for (const name of expected) await expect(sectionItem(page, name), `the section "${name}" is listed`).toHaveCount(1, { timeout: RUN_TIMEOUT });
  // in the document's order (other sections may sit between them)
  const texts = (await items.allTextContents()).map((t) => t.trim());
  const at = expected.map((name) => texts.findIndex((t) => new RegExp(`(^|\\W)${escapeRe(name)}(\\W|$)`).test(t)));
  expect(at, `the sections read ${names}, in order`).toEqual([...at].sort((a, b) => a - b));
  const states = await items.evaluateAll((els) => els.map((el) => el.getAttribute('data-state')));
  for (const [i, state] of states.entries()) expect(Object.values(SECTION_STATES), `the review state of "${texts[i]}"`).toContain(state);
  await expect(items.and(page.locator('[aria-current="true"]'))).toHaveCount(1);
  // on the left of the section pane
  const list = await boxOf(sectionList(page), 'the section list');
  const pane = await boxOf(page.getByTestId('docs-section-pane'), 'the section pane');
  expect(list.x + list.width, 'the section list is left of the section pane').toBeLessThanOrEqual(pane.x + 1);
});

// the section's heading in the pane, chosen in the list; its previous / next links by its place in the list
Then('the section pane shows the section {string} with its previous and next section links', async ({ e2e }, section) => {
  const page = e2e.window;
  const pane = page.getByTestId('docs-section-pane');
  await expect(sectionItem(page, section)).toHaveAttribute('aria-current', 'true', { timeout: RUN_TIMEOUT });
  await expect(heading(page, section)).toBeVisible({ timeout: RUN_TIMEOUT });
  const items = sectionList(page).getByTestId('docs-section-item');
  const current = await items.evaluateAll((els) => els.findIndex((el) => el.getAttribute('aria-current') === 'true'));
  const last = (await items.count()) - 1;
  await expect(guidedEditor(page)).toBeVisible();
  if (await trackedReading(page).isVisible()) {
    const allRead = await items.and(page.locator('.docs-read-checked')).count() === last + 1;
    await expect(guidedAction(page, allRead ? 'finish' : 'mark')).toBeEnabled();
    if (current > 0) await expect(items.nth(current - 1)).toBeEnabled();
    if (current < last) await expect(items.nth(current + 1)).toBeEnabled();
    return;
  }
  for (const [testId, edge] of [['docs-section-prev', current === 0], ['docs-section-next', current === last]]) {
    const link = pane.getByTestId(testId);
    if (edge) {
      if (await link.count()) await expect(link, `${testId} at the edge`).toBeDisabled();
    } else {
      await expect(link, testId).toBeVisible();
      await expect(link, testId).toBeEnabled();
    }
  }
});

// #567 "I answer the decision "D<n>" with its recommendation | with its option "…"": a question of the one list
// (docs-decision-card in docs-review-notes) answered by a click on an option, with nothing else to press: it leaves the
// questions to answer and goes to the writer at once (the chat is counted first, for "the writer gets the {int} answers
// in one request")
When(/^I (?:open the section "([^"]*)" (from the section list|with the next section link|with the previous section link)|answer the decision "([^"]*)" with its (?:recommendation|option "([^"]*)"))$/, async ({ e2e }, section, how, decision, label) => {
  const page = e2e.window;
  if (decision) {
    await expect(guidedEditor(page)).toBeVisible({ timeout: RUN_TIMEOUT });
    const q = await openQuestion(page, decision);
    const pick = label ? q.locator('[data-docs-pick]').filter({ hasText: label }) : q.locator('[data-docs-pick]:has(.docs-decision-rec)');
    await expect(q.locator('[data-docs-save-pick]')).toBeDisabled();
    await pick.click();
    await expect.poll(() => isOn(pick), { message: 'the option is chosen (its row or its control)' }).toBe(true);
    await q.locator('[data-docs-save-pick]').click();
    await expect(q).toBeHidden({ timeout: RUN_TIMEOUT });
    return;
  }
  const target = /list/.test(how) ? sectionItem(page, section)
    : page.getByTestId('docs-section-pane').getByTestId(/next/.test(how) ? 'docs-section-next' : 'docs-section-prev');
  await expect(target).toBeEnabled({ timeout: RUN_TIMEOUT });
  await target.click();
  await expect(sectionItem(page, section)).toHaveAttribute('aria-current', 'true');
});

// "to read" | "with open decisions" | "with changes to review" | "reviewed"
Then('the section {string} is shown in the section list as {string}', async ({ e2e }, section, state) => {
  expect(SECTION_STATES[state], `"${state}" is a review state of a section`).toBeTruthy();
  await expect(sectionItem(e2e.window, section)).toHaveAttribute('data-state', SECTION_STATES[state], { timeout: RUN_TIMEOUT });
});

// open: shown at the bottom, compact (at most half the window); closed: hidden. #326 "with the passage of the
// change": "Ask for an adjustment" opened it with the change's passage as the selection (its chip), ready for a request
// #329 "with the review note's text": "Edit" on a review note opened it with the note's text in the request box, to
// rework before it is sent.
// #328 "back on the panel the queue was opened from": what the drawer showed before "I open the writer's queue" (its
// chat, the run's moment) is shown again and the queue is collapsed; ", its close control an × …": the close control
// (docs-writer-close) sits in the drawer's header row at its top right, reads ×, its tooltip the given text
// #566 ", its text box clear of the next step bar": the drawer's request box (agent-chat-input) is visible, inside the
// window and not covered by the next step bar (docs-next-step-bar), e.g. at 1366×768 where it sat behind the bar
Then(/^the writer's (?:drawer|request editor) is (open|closed)(?:( with the passage of the change)|( with the review note's text)|( back on the panel the queue was opened from)|, its close control an × at the top right of its header with the tooltip "([^"]*)")?(, its text box clear of the next step bar)?$/, async ({ e2e }, state, withPassage, withNote, back, tooltip, clearOfBar) => {
  const page = e2e.window;
  if (clearOfBar) {
    const input = chat(page).getByTestId('agent-chat-input');
    const box = await boxOf(input, 'the drawer\'s text box');
    const guided = await trackedReading(page).isVisible();
    const bar = await boxOf(guided ? guidedEditor(page).locator('#docs-section-nav') : nextStepBar(page), 'the next step controls');
    const view = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    expect(box.y + box.height, 'the text box sits in the window').toBeLessThanOrEqual(view.height + 1);
    const overlaps = box.x < bar.x + bar.width && bar.x < box.x + box.width && box.y < bar.y + bar.height && bar.y < box.y + box.height;
    expect(overlaps, 'the next step bar covers the drawer\'s text box').toBe(false);
    // #753 A short toast clears the input but a long approval can cover the writer's header.
    // Use the app's 15-second approval notice, even when the original has already timed out.
    await page.evaluate(() => {
      const run = {
        title: 'Write the specification for the notification center and review all pending issues in the current backlog',
        workflow: 'write-doc', project: 'pre-production-operations-and-delivery-services',
      };
      const what = 'The reviewer scored the intent of 2026-12-13-export-runs-as-csv 6.5/10: Check scope. Edit it with the writer (select a passage, ask for a change, apply a note, undo what you do not want).';
      showGateToast({ run }, { run_id: 'demo-docs', shape: { what } });
    });
    const toast = page.getByTestId('toast');
    await expect(toast).toContainText('notification center');
    const notice = await boxOf(toast, 'the approval toast');
    for (const control of ['docs-writer-head', 'docs-writer-close', 'agent-chat-input', 'agent-chat-send']) {
      const target = await boxOf(drawer(page).getByTestId(control), control);
      const covers = target.x < notice.x + notice.width && notice.x < target.x + target.width
        && target.y < notice.y + notice.height && notice.y < target.y + target.height;
      expect(covers, 'the approval toast covers ' + control).toBe(false);
    }
    // the box is the one on top where its middle is: nothing (the bar, a toast) drawn over it
    const onTop = await input.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return !!hit && (hit === el || el.contains(hit));
    });
    expect(onTop, 'something is drawn over the drawer\'s text box').toBe(true);
  }
  if (withNote && await page.locator('#docs-review-request').isVisible()) {
    const input = page.locator('#docs-review-request');
    await expect(input).toHaveValue(e2e.docNoteText);
    await expect(input).toBeFocused();
    await input.fill(' ');
    await expect(guidedAction(page, 'review-send')).toBeDisabled();
    await input.fill('Clarify the export format.');
    await expect(guidedAction(page, 'review-send')).toBeEnabled();
    await expect(guidedAction(page, 'notes')).toContainText('1 decision required');
    return;
  }
  if (withNote) {
    expect(e2e.docNoteText, 'a review note was edited before').toBeTruthy();
    await expect(drawer(page)).toBeVisible({ timeout: RUN_TIMEOUT });
    await expect(chat(page).getByTestId('agent-chat-input'), 'the note\'s text is in the request box').toHaveValue(new RegExp(escapeRe(e2e.docNoteText)));
  }
  if (back) {
    expect(e2e.drawerPanel, 'the writer\'s queue was opened first').toBeTruthy();
    await expect(queueToggle(page, true)).toHaveCount(0, { timeout: RUN_TIMEOUT });
    await expect.poll(() => drawerPanel(page), { timeout: RUN_TIMEOUT, message: 'the drawer shows the panel the queue was opened from' }).toEqual(e2e.drawerPanel);
  }
  if (tooltip) {
    const d = drawer(page);
    await expect(d).toBeVisible({ timeout: RUN_TIMEOUT });
    const close = d.getByTestId('docs-writer-close');
    await expect(close).toBeVisible();
    await expect(close).toHaveText(/^\s*[×✕]?\s*$/);
    await expect(close).toHaveAttribute('title', tooltip);
    const box = await boxOf(d, 'the writer\'s drawer');
    const x = await boxOf(close, 'the drawer\'s close control');
    expect(x.y - box.y, 'the close control is in the drawer\'s header row, at its top').toBeLessThanOrEqual(48);
    expect(box.x + box.width - (x.x + x.width), 'the close control is at the drawer\'s right end').toBeLessThanOrEqual(48);
    // the #325 "Close the writer" button at the bottom left is gone
    await expect(page.getByRole('button', { name: /^close the writer$/i })).toHaveCount(0);
  }
  if (withPassage) {
    await expect(drawer(page)).toBeVisible({ timeout: RUN_TIMEOUT });
    await expect(editor(page).getByTestId('doc-selection-chip'), 'the change\'s passage is the selection').toBeVisible();
    await expect(chat(page).getByTestId('agent-chat-input')).toBeEnabled({ timeout: RUN_TIMEOUT });
  }
  const d = drawer(page);
  await expect(d).toHaveCount(1, { timeout: RUN_TIMEOUT });
  if (state === 'closed') {
    await expect(d).toBeHidden();
    expect(await d.evaluate((el) => el.hasAttribute('hidden')), 'the closed drawer has the hidden attribute').toBe(true);
    return;
  }
  await expect(d).toBeVisible({ timeout: RUN_TIMEOUT });
  const box = await boxOf(d, 'the writer\'s drawer');
  const view = await page.evaluate(() => ({ height: window.innerHeight }));
  const pane = await boxOf(page.getByTestId('docs-section-pane'), 'the section pane');
  expect(box.y + box.height, 'the drawer sits in the window').toBeLessThanOrEqual(view.height + 1);
  const frame = await boxOf(guidedEditor(page), 'the guided editor');
  expect(box.x + box.width, 'the writer fits inside the editor').toBeLessThanOrEqual(frame.x + frame.width + 1);
  if (frame.width > 1000) {
    expect(box.x, 'the writer is beside the document').toBeGreaterThanOrEqual(pane.x + pane.width - 1);
    expect(box.width, 'the writer fits its side panel').toBeLessThanOrEqual(420);
  } else {
    expect(box.y, 'the writer sits below the active section').toBeGreaterThan(pane.y);
    expect(box.height, 'the compact writer leaves the section visible').toBeLessThanOrEqual(view.height / 2);
  }
});

// open: the drawer's button (docs-writer-toggle); #328 close: the × of the drawer's header (docs-writer-close, the
// #325 bottom-left "Close the writer" is gone). The writer's queue (docs-writer-queue): "open" / "collapse" its header
// button (aria-expanded), what the drawer showed before remembered; "send" its send control once the run allows it
// (enabled), or nothing when the queue went on its own
When(/^I (open|close|collapse|send) the writer's (drawer|queue)$/, async ({ e2e }, action, what) => {
  const page = e2e.window;
  if (what === 'drawer') {
    expect(['open', 'close'], `"${action}" is open or close for the drawer`).toContain(action);
    if (action === 'open') {
      if (await trackedReading(page).isVisible() && !await guidedAction(page, 'writer').isVisible()) await sectionList(page).getByTestId('docs-section-item').first().click();
      const toggle = await trackedReading(page).isVisible() ? guidedAction(page, 'writer') : page.getByTestId('docs-writer-toggle');
      await expect(toggle).toBeVisible({ timeout: RUN_TIMEOUT });
      await expect(toggle, 'the one way to ask by hand (#567)').toHaveAccessibleName(/^\W*(Ask for|Request) a change\b/);
      await toggle.click();
      await expect(drawer(page)).toBeVisible();
      return;
    }
    const close = drawer(page).getByTestId('docs-writer-close');
    await expect(close).toBeVisible({ timeout: RUN_TIMEOUT });
    await close.click();
    await expect(drawer(page)).toBeHidden();
    return;
  }
  expect(['open', 'collapse', 'send'], `"${action}" is open, collapse or send for the queue`).toContain(action);
  const queue = page.getByTestId('docs-writer-queue');
  if (action === 'open') {
    e2e.drawerPanel = await drawerPanel(page);
    await expect(queueToggle(page, false)).toBeVisible({ timeout: RUN_TIMEOUT });
    await queueToggle(page, false).click();
    await expect(queueToggle(page, true)).toBeVisible();
    await expect(queue.getByTestId('docs-queue-item').first()).toBeVisible();
    return;
  }
  if (action === 'collapse') {
    await expect(queueToggle(page, true)).toBeVisible({ timeout: RUN_TIMEOUT });
    await queueToggle(page, true).click();
    await expect(queueToggle(page, false)).toBeVisible();
    return;
  }
  const send = queue.getByRole('button', { name: /\b(send|apply)\b/i }).first();
  await expect.poll(async () => (await send.isEnabled({ timeout: 500 }).catch(() => false)) || (await queue.getByTestId('docs-queue-item').count()) === 0,
    { timeout: TURN_TIMEOUT, message: 'the queue can be sent, or went on its own' }).toBe(true);
  if (await queue.getByTestId('docs-queue-item').count()) await send.click();
});

// #322: every visible disabled control of the screen says what it waits for, in its tooltip and in a visible line;
// the next step's reason is the status line on its left
Then('every disabled control of the editor says what it waits for, in its tooltip and in a visible line', async ({ e2e }) => {
  const page = e2e.window;
  const main = page.getByRole('main');
  await expect(editor(page)).toBeVisible({ timeout: RUN_TIMEOUT });
  const send = main.locator('[data-docs-save-pick]:visible');
  await expect(send).toBeDisabled();
  await expect(send).toHaveAccessibleDescription(/\S/);
  const controls = main.locator('button:disabled:visible, input:disabled:visible, select:disabled:visible, textarea:disabled:visible, [aria-disabled="true"]:visible');
  const all = await controls.all();
  expect(all.length, 'disabled controls on the screen').toBeGreaterThan(0);
  for (const control of all) {
    const name = ((await control.getAttribute('aria-label')) || (await control.textContent()) || (await control.getAttribute('data-testid')) || '').trim();
    const reason = ((await control.getAttribute('title')) || (await control.locator('xpath=..').getAttribute('title')) || '').trim();
    expect(reason, `the tooltip of the disabled control "${name}"`).not.toBe('');
    await expect(main.getByText(reason, { exact: true }).filter({ visible: true }).first(), `the visible reason of "${name}"`).toBeVisible();
  }
  const next = primaryAction(page);
  if (await next.isVisible() && await next.isDisabled()) {
    const status = nextStepBar(page).getByTestId('docs-next-step-status');
    await expect(status, 'the next step\'s status line says why').toHaveText(/\S/);
    const s = await boxOf(status, 'the status line');
    const b = await boxOf(next, 'the next step');
    expect(s.x + s.width, 'the status line is left of the next step').toBeLessThanOrEqual(b.x + 1);
  }
});

// the window's content set to the size, then: the page does not scroll (nor the editor), the editor ends inside
// the window, and the section list and the section pane scroll inside (overflow-y auto or scroll)
// #566 "fits 1366 and 1024 px": the desktop window stops at 1100×700 (host/main.js WINDOW.minWidth, the other screens'
// minimum), 1024 is the served UI's in a browser: the window's minimum is lowered to the size for the check
Then('the editor fits a {int}×{int} window, the page not scrolling as a whole and each panel scrolling inside', async ({ e2e }, width, height) => {
  const page = e2e.window;
  const native = await e2e.app.browserWindow(page);
  await native.evaluate((win, size) => {
    const [mw, mh] = win.getMinimumSize();
    win.setMinimumSize(Math.min(mw, size.width), Math.min(mh, size.height));
    if (win.isMaximized()) win.unmaximize();
    win.setContentSize(size.width, size.height);
  }, { width, height });
  const [dx, dy] = await page.evaluate(([w, h]) => [innerWidth - w, innerHeight - h], [width, height]);
  if (dx || dy) await native.evaluate((win, diff) => {
    const [w, h] = win.getSize();
    win.setSize(w - diff.dx, h - diff.dy);
  }, { dx, dy });
  await expect.poll(() => page.evaluate(() => [window.innerWidth, window.innerHeight]), { message: `the window is ${width}×${height}` }).toEqual([width, height]);
  const doc = await page.evaluate(() => {
    const el = document.scrollingElement || document.documentElement;
    return { sh: el.scrollHeight, ch: el.clientHeight, sw: el.scrollWidth, cw: el.clientWidth };
  });
  expect(doc.sh, 'the page does not scroll down').toBeLessThanOrEqual(doc.ch);
  expect(doc.sw, 'the page does not scroll sideways').toBeLessThanOrEqual(doc.cw);
  const ed = editor(page);
  expect(await ed.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), 'the editor does not scroll as a whole').toBe(true);
  const box = await boxOf(ed, 'the editor');
  expect(box.y + box.height, 'the editor ends inside the window').toBeLessThanOrEqual(height + 1);
  const controls = guidedEditor(page).locator('#docs-section-nav');
  const bar = await boxOf(controls, 'the next step controls');
  expect(bar.y + bar.height, 'the next step controls are inside the window').toBeLessThanOrEqual(height + 1);
  for (const testId of ['docs-section-list', 'docs-section-pane']) {
    await expect(page.getByTestId(testId), `${testId} scrolls inside`).toHaveCSS('overflow-y', /^(auto|scroll)$/);
  }
});

// ---- #332: the documents language is a preference, the other follows unseen ----------------------------
// (frozen frames craftorio-docs assets/issues/editor-redesign/C6.dc.html, C6b.dc.html) The toolbar's EN / PT switch is
// gone (the steps "I switch the document to …" and "the toolbar switches the language between …" went with it): the
// document shows in Settings › General's "Documents" language (settings-language.steps.js), each accepted change
// updates the other language in the same run. Assumes these data-testids (the developer adds them):
//   docs-translation-lag    the line saying the other language is behind (absent while it is in step)
//   docs-more-menu          the editor's discreet "More" menu button (aria-expanded); docs-view-original its item
//                           "View the original (<language>) · read-only"
//   docs-original-banner    shown while the original is shown, naming its language and "read-only"; its button
//                           docs-original-back takes me back to the document in my language
const originalBanner = (page) => editor(page).getByTestId('docs-original-banner');

Then('the editor shows no lag of the other language', async ({ e2e }) => {
  const ed = editor(e2e.window);
  await expect(ed).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(ed.getByTestId('docs-translation-lag')).toHaveCount(0, { timeout: RUN_TIMEOUT });
});

When('I open the original from the editor\'s {string} menu', async ({ e2e }, name) => {
  const menu = editor(e2e.window).getByTestId('docs-more-menu');
  await expect(menu).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(menu).toHaveAccessibleName(name);
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  const item = editor(e2e.window).getByTestId('docs-view-original');
  await expect(item).toBeVisible();
  await expect(item).toContainText(/read-only/i);
  await item.click();
});

// read-only: the banner names the language, nothing writes (no writer's drawer toggle, no next step to click, no
// note's Apply / Edit / Discard, no change's Undo / Mark reviewed: each absent or disabled)
Then('the editor shows the original in {string}, read-only, on the section {string}', async ({ e2e }, language, section) => {
  const page = e2e.window;
  const banner = originalBanner(page);
  await expect(banner).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(guidedEditor(page).getByTestId('docs-section-pane')).toBeVisible();
  await expect(banner).toContainText(language);
  await expect(banner).toContainText(/read-only/i);
  await expect(heading(page, section)).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(firstBlock(page, section)).not.toHaveText('');
  for (const testId of ['docs-writer-toggle', 'docs-next-step', 'docs-note-apply', 'docs-note-edit', 'docs-note-discard', 'doc-undo-change', 'doc-mark-reviewed']) {
    const control = page.getByTestId(testId).filter({ visible: true });
    if (await control.count()) await expect(control.first(), `${testId} is disabled on the original`).toBeDisabled();
  }
});

When('I go back from the original to the document in my language', async ({ e2e }) => {
  const page = e2e.window;
  const back = originalBanner(page).getByTestId('docs-original-back');
  await expect(back).toBeVisible({ timeout: RUN_TIMEOUT });
  await back.click();
  await expect(originalBanner(page)).toHaveCount(0);
});

// ---- #326: the writer's changes reviewed one at a time in the section pane ------------------------------
// Assumes these data-testids (the developer adds them; the unit tests use the same):
//   docs-change-review      the review panel of the change under review, inside docs-section-pane
//   docs-change-title       its name in plain words, after the request and its section ("Reviewer note · Constraints")
//   docs-change-counter     "1 of N"
//   docs-change-before      the passage before the change, as rendered text (not markdown)
//   docs-change-after       the passage after it, as rendered text, the changed words (only them) inside <mark>
//   docs-change-accept      "Looks good"; docs-change-undo "Undo" (reverts the text); docs-change-adjust "Ask for an
//                           adjustment" (opens the writer's drawer with the passage); after an answer the focus moves
//                           to the next change
//   docs-change-git-view    the discreet link to the git-like view (docs-diff.js)
//   docs-section-pending    in a docs-section-item, how many changes the section still has to review (none or 0 when
//                           there are none)
//   docs-changes-remaining  in the next step bar, how many changes are left to review before the sign-off (#366)
// A change that only records a chosen option enters reviewed (#326 task 4): no E2E path picks an option in the
// simulated writer's draft, so the unit tests cover it.

const changeReview = (page) => page.getByTestId('docs-section-pane').getByTestId('docs-change-review');
// #566 "Ask for an adjustment" reads "Ask for a change" (one word per act; its data-testid kept)
async function showChange(page) {
  const panel = changeReview(page);
  if (!await panel.isVisible() && await trackedReading(page).isVisible()) {
    const toggle = guidedAction(page, 'compare');
    await expect(toggle).toBeVisible({ timeout: RUN_TIMEOUT });
    await toggle.click();
  }
  await expect(panel).toBeVisible({ timeout: RUN_TIMEOUT });
}
const CHANGE_ANSWERS = { 'Looks good': 'docs-change-accept', Undo: 'docs-change-undo', 'Ask for a change': 'docs-change-adjust' };
const words = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const normalised = (s) => String(s || '').replace(/\s+/g, ' ').trim();
// a count: the number shown, or (for 0) the badge absent, hidden or reading 0; #362 (frame C1) in words, its plural
// right: "1 change to review", "2 changes to review"
async function expectCount(locator, n, what) {
  if (n === 0) {
    await expect(locator.filter({ hasText: /[1-9]/ }).filter({ visible: true }), `${what}: none left`).toHaveCount(0, { timeout: RUN_TIMEOUT });
    return;
  }
  await expect(locator, what).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(locator, what).toHaveText(new RegExp(`(^|\\D)${n} ${n === 1 ? 'change' : 'changes'} to review(\\W|$)`), { timeout: RUN_TIMEOUT });
}

Then('the section {string} shows {int} change(s) left to review in the section list', async ({ e2e }, section, n) => {
  await expect(sectionItem(e2e.window, section)).toHaveCount(1, { timeout: RUN_TIMEOUT });
  await expectCount(sectionItem(e2e.window, section).getByTestId('docs-section-pending'), n, `the changes left in "${section}"`);
});

// #566 "the next step bar says N changes are left to review before the sign-off" left: the approve marks the changes
// left as reviewed, so the bar no longer counts them (the section list still does)

// the name reads in plain words: the section's name in it, no commit hash, no "docs(<item>):" subject, no markdown
Then('the section pane shows the change {int} of {int}, named in plain words after the section {string}', async ({ e2e }, n, total, section) => {
  const panel = changeReview(e2e.window);
  await showChange(e2e.window);
  await expect(panel.getByTestId('docs-change-counter')).toHaveText(new RegExp(`(^|\\D)${n}\\D+${total}(\\D|$)`));
  const title = panel.getByTestId('docs-change-title');
  await expect(title).toContainText(section);
  const text = normalised(await title.textContent());
  expect(text, 'the change\'s name has no commit hash').not.toMatch(/\b[0-9a-f]{7,40}\b/);
  expect(text, 'the change\'s name is not a commit subject').not.toMatch(/docs\(|Doc-Request/);
  expect(text, 'the change\'s name has no markdown').not.toMatch(/[#*`]/);
});

// before and after as rendered text (no markdown syntax), different; the changed words in <mark>, only them: the
// words both sides share stay outside the marks
Then('the change shows its passage before and after as text, only the changed words marked', async ({ e2e }) => {
  const panel = changeReview(e2e.window);
  await showChange(e2e.window);
  const before = panel.getByTestId('docs-change-before');
  const after = panel.getByTestId('docs-change-after');
  await expect(before).toHaveText(/\S/, { timeout: RUN_TIMEOUT });
  await expect(after).toHaveText(/\S/);
  const b = normalised(await before.innerText());
  const a = normalised(await after.innerText());
  expect(a, 'the passage changed').not.toBe(b);
  for (const [side, text] of [['before', b], ['after', a]]) {
    expect(text, `the ${side} text is rendered, not markdown`).not.toMatch(/(^|\s)#{1,6}\s|\*\*|__|`|^\s*[-*]\s|\[[^\]]*\]\([^)]*\)/);
  }
  const marks = after.locator('mark');
  await expect(marks.first(), 'the changed words are marked').toBeVisible();
  const marked = normalised((await marks.allInnerTexts()).join(' '));
  const shared = words(a).filter((w) => words(b).includes(w));
  const unmarked = words(await after.evaluate((el) => {
    const copy = el.cloneNode(true);
    copy.querySelectorAll('mark').forEach((m) => m.remove());
    return copy.textContent;
  }));
  if (shared.length) expect(unmarked.length, `the words kept ("${shared.slice(0, 5).join(' ')}") are not marked (marked: "${marked}")`).toBeGreaterThan(0);
});

// "Looks good" | "Undo" | "Ask for a change" (#566) on the change under review; with "and the focus moves to the next
// change", another change takes its place in the review panel and the focus is in it
When(/^I answer "([^"]*)" to the change under review(, and the focus moves to the next change)?$/, async ({ e2e }, label, next) => {
  const page = e2e.window;
  expect(CHANGE_ANSWERS[label], `"${label}" is an answer to a change`).toBeTruthy();
  const panel = changeReview(page);
  if (await trackedReading(page).isVisible()) await showChange(page);
  // #362 a change left in another section: the bar's filled step "Review the next change" opens it first
  const toNext = primaryAction(page).and(page.getByRole('button', { name: /^\s*Review the next change\s*$/ }));
  await expect(panel.or(toNext).first()).toBeVisible({ timeout: RUN_TIMEOUT });
  if (!(await panel.isVisible())) await toNext.click();
  await expect(panel).toBeVisible({ timeout: RUN_TIMEOUT });
  const title = panel.getByTestId('docs-change-title');
  const counter = panel.getByTestId('docs-change-counter');
  const was = `${normalised(await title.textContent())} | ${normalised(await counter.textContent())}`;
  const button = panel.getByTestId(CHANGE_ANSWERS[label]);
  await expect(button).toHaveAccessibleName(label);
  await expect(button).toBeEnabled({ timeout: RUN_TIMEOUT });
  await button.click();
  if (!next) return;
  await expect(panel, 'a next change is under review').toBeVisible({ timeout: RUN_TIMEOUT });
  await expect.poll(async () => `${normalised(await title.textContent())} | ${normalised(await counter.textContent())}`,
    { message: 'the review panel moved to the next change', timeout: RUN_TIMEOUT }).not.toBe(was);
  await expect.poll(() => panel.evaluate((el) => el.contains(document.activeElement)),
    { message: 'the focus is on the next change', timeout: RUN_TIMEOUT }).toBe(true);
});

// ---- #331: a plan's sign-off previews the issues, links the epic and puts them on the roadmap ---------
// #746: the preview and its action appear only after signing. Labels are checked on created issues.
async function previewTitle(row) {
  const title = row.getByTestId('signoff-issue-title');
  await expect(title).toHaveText(/\S/);
  await expect(title).toHaveAttribute('title', /\S/);
  return normalised(await title.getAttribute('title'));
}
const createIssues = (page) => editor(page).locator('[data-docs-primary=issues]:visible');
const signoffPreview = (page) => editor(page).getByTestId('signoff-preview');
const signoffDone = (page) => guidedEditor(page).locator('#docs-read-finish').getByTestId('signoff-done');
const pressed = (group, name) => group.getByRole('button', { name, pressed: true }).or(group.getByRole('radio', { name, checked: true }));
const choice = (group, name) => group.getByRole('button', { name }).or(group.getByRole('radio', { name }));
const roadmapStage = (page, n) => page.getByTestId('roadmap-stage').filter({ hasText: new RegExp(`\\bStage ${n}\\b`) }).first();

Then('the sign-off lists the issues to create with their titles and no label chips', async ({ e2e }) => {
  const rows = signoffPreview(e2e.window).getByTestId('signoff-issue');
  await expect(rows.first()).toBeVisible({ timeout: RUN_TIMEOUT });
  e2e.signoffIssues = await rows.count();
  e2e.signoffTitles = [];
  for (let k = 0; k < e2e.signoffIssues; k += 1) {
    e2e.signoffTitles.push(await previewTitle(rows.nth(k)));
  }
  await expect(signoffPreview(e2e.window).getByTestId('signoff-issue-label')).toHaveCount(0);
});

// The project determines the issue language, even when the interface is changed to Portuguese.
Then('the sign-off uses the project language without asking for it', async ({ e2e }) => {
  const preview = signoffPreview(e2e.window);
  await expect(preview).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(preview.getByTestId('signoff-issue-title').first()).toHaveText(/\S/);
  await expect(preview.getByTestId('signoff-language')).toHaveCount(0);
});

Then('the sign-off links the issues to {string}', async ({ e2e }, epic) => {
  await expect(signoffPreview(e2e.window).getByTestId('signoff-epic')).toHaveAttribute('title', epic);
});

// #566 the roadmap stage is no longer chosen before the approve (the Roadmap step on top comes after it, its done
// state's "Put on the roadmap"): "the sign-off puts the issues in the roadmap stage …" and "the sign-off's roadmap stage
// says …" left

Then('the sign-off\'s accept reads {string}', async ({ e2e }, name) => {
  await expect(createIssues(e2e.window)).toBeEnabled();
  await expect(editor(e2e.window).getByRole('button', { name: /^(Sign Plan|Approve|Create epic and phase issues|Start the Build)$/ })).toHaveCount(0);
  // #329 the sign-off is the bar's one filled button, never repeated (no doc-gate-accept in a panel over the document)
  await expect(createIssues(e2e.window)).toHaveAccessibleName(name);
  await expect(editor(e2e.window).getByRole('button', { name, exact: true }), `"${name}" is offered once`).toHaveCount(1);
});

Then('the sign-off offers unrefined issues', async ({ e2e }) => {
  await expect(editor(e2e.window).getByTestId('signoff-unrefined')).toBeVisible({ timeout: RUN_TIMEOUT });
});

// Include skipped steps without relying on a redundant status label on the active ones.
const signoffRows = (page) => signoffPreview(page).locator('li').filter({ has: page.getByTestId('signoff-issue-title') });

Then('the completion page shows the preview {string} and names the repository {string}', async ({ e2e }, title, repo) => {
  const page = e2e.window;
  const preview = guidedEditor(page).locator('#docs-read-finish').getByTestId('signoff-preview');
  await expect(preview).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(preview).toHaveAccessibleName(title);
  await expect(preview.getByTestId('signoff-row-repo')).toHaveText(repo);
  await expect(page.getByTestId('docs-section-pane'), 'the document is not shown under the sign-off').toBeHidden();
  await expect(guidedAction(page, 'approve')).toBeHidden();
});

// The creating line, recorded as it changes from the accept's click on (a MutationObserver started by "I choose ...
// at the approval gate" before an "N issues" accept): its text and its progress bar's aria-valuemax.
async function recordSignoffCreating(page) {
  await page.evaluate(() => {
    if (window.e2eSignoffCreating) return;
    const seen = [];
    window.e2eSignoffCreating = seen;
    const note = () => {
      for (const el of document.querySelectorAll('[data-testid="signoff-creating"]')) {
        if (!el.getClientRects().length) continue;
        const bar = el.querySelector('[role="progressbar"]');
        seen.push({ text: el.textContent.replace(/\s+/g, ' ').trim(), max: bar ? bar.getAttribute('aria-valuemax') : null });
      }
    };
    note();
    new MutationObserver(note).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  });
}

Then('the sign-off says {string} with its progress until the issues are created', async ({ e2e }, line) => {
  const page = e2e.window;
  const n = e2e.signoffIssues;
  expect(n, 'the sign-off listed the issues before the accept').toBeTruthy();
  await expect.poll(() => page.evaluate(({ text, max }) => (window.e2eSignoffCreating || [])
    .some((s) => s.text.includes(text) && s.max === max), { text: line, max: String(n) }),
  { timeout: TURN_TIMEOUT, message: `"${line}" was shown with a progress of ${n} issues` }).toBe(true);
  await expect(signoffDone(page)).toBeVisible({ timeout: TURN_TIMEOUT });
  await expect(editor(page).getByTestId('signoff-creating'), 'the creating line ends with the done state').toBeHidden();
});

// a row of the preview by its position (1 is the first), created or not: its state and the complete title of the issue to create
Then('the sign-off skips row {int} as {string} and will create row {int}', async ({ e2e }, skipped, state, active) => {
  const rows = signoffRows(e2e.window);
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(skipped - 1).getByTestId('signoff-row-state')).toHaveText(state);
  await expect(rows.nth(skipped - 1)).not.toHaveAttribute('data-testid', 'signoff-issue');
  await expect(rows.nth(active - 1)).toHaveAttribute('data-testid', 'signoff-issue');
  await expect(rows.nth(active - 1).getByTestId('signoff-issue-title')).toHaveAttribute('title', e2e.signoffTitles[0]);
});

// a choice of the sign-off: a roadmap stage before the accept (then it is the chosen one), or a button of the done
// state after it ("Put on the roadmap", "Open the Roadmap")
// #568 "K" in a done state's button ("Put in stage K of the Roadmap") is the stage its done state named
When('I choose {string} at the sign-off', async ({ e2e }, name) => {
  const page = e2e.window;
  const done = signoffDone(page);
  if (await done.isVisible()) {
    const label = stageNamed(name, e2e.signoffStage);
    await done.getByRole('button', { name: label, exact: typeof label === 'string' }).or(done.getByRole('link', { name: label, exact: typeof label === 'string' })).first().click();
    return;
  }
  const group = signoffPreview(page).getByTestId('signoff-stage');
  await choice(group, name).first().click();
  await expect(pressed(group, name)).toHaveCount(1);
});

// #746 ', the project's backlog holding each one and their epic under the numbers shown': after "Create issues", the
// backlog gained one issue per planned issue (each step's and the epic: backlog:create-issue once each), each under the
// number the done state shows, with the title the preview listed
Then(/^the sign-off shows the issues created, each with its number, and the link to their epic(, the project's backlog holding each one and their epic under the numbers shown)?$/, async ({ e2e }, inBacklog) => {
  await showsIssuesCreated(e2e);
  if (inBacklog) await backlogHoldsIssuesCreated(e2e);
});

async function showsIssuesCreated(e2e) {
  const done = signoffDone(e2e.window);
  await expect(done).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(guidedAction(e2e.window, 'revisit')).toBeEnabled();
  await expect(createIssues(e2e.window)).toBeHidden();
  await expect(e2e.window.getByTestId('docs-section-pane')).toBeHidden();
  const rows = done.getByTestId('signoff-issue');
  if (e2e.signoffIssues) await expect(rows).toHaveCount(e2e.signoffIssues, { timeout: RUN_TIMEOUT });
  const n = await rows.count();
  expect(n, 'the done state lists the issues created').toBeGreaterThan(0);
  e2e.signoffNumbers = [];
  for (let k = 0; k < n; k += 1) {
    await expect(rows.nth(k)).toContainText(ISSUE_NUMBER, { timeout: RUN_TIMEOUT });
    e2e.signoffNumbers.push(((await rows.nth(k).textContent()) || '').match(ISSUE_NUMBER)[0]);
  }
  // #746 a platform epic is a link to its page; a local one (L-n, no URL) is its number as text, never a link to "#"
  const epic = done.getByTestId('signoff-epic');
  await expect(epic).toBeVisible();
  await expect(epic).toContainText(ISSUE_NUMBER);
  const shown = ((await epic.textContent()) || '').match(ISSUE_NUMBER)[0];
  const links = epic.getByRole('link');
  if (shown.startsWith('L-')) {
    for (let k = 0; k < await links.count(); k += 1) expect((await links.nth(k).getAttribute('href')) || '','a local epic links nowhere empty').not.toMatch(/^#?$/);
  } else {
    await expect(links.first(), 'a platform epic links to its page').toBeVisible();
  }
  e2e.signoffEpic = shown;
}

// ---- #746: approving the plan only saves it; its issues are created by a separate "Create issues" ------------------
// The approve writes the plan (approved) in the project's repository and creates no issue. The screen then shows the
// preview of the issues the plan would create (signoff-preview: one signoff-issue row per step of its Order of work, and
// their epic in signoff-epic), and the next step bar's main button "Create issues" creates them, calling
// backlog:create-issue once per planned issue (each step's issue and the epic): they land in the project's backlog (the
// local one of a project with no remote too, numbered "L-<n>"), the done state showing each one's number.
// #746 an issue's number as the screen shows it: "#12" (the platform's) or "L-3" (the local backlog's)
const ISSUE_NUMBER = /#\d+|\bL-\d+\b/;
const engineModule = (...p) => require(path.join(__dirname, '..', '..', '..', '..', 'packages', 'engine', ...p));
// the project's issues as the app reads them (the synced ones and the local backlog's, backlog.js readBacklog)
function backlogIssues(e2e) {
  if (!e2e.project) return [];
  const dir = path.join(e2e.scratch, 'workspace', 'backlog');
  return engineModule('domains', 'backlog', 'backlog').readBacklog(dir, e2e.project.id)?.issues || [];
}
const issueNumbered = (issues, shown) => (shown.startsWith('L-')
  ? issues.find((i) => i.local && Number(i.number) === Number(shown.slice(2)))
  : issues.find((i) => !i.local && Number(i.number) === Number(shown.slice(1))));
// the item's plan as the repository holds it (its last commit, else the file on disk)
function savedPlan(e2e) {
  const item = e2e.docItem;
  expect(item, 'the item was seeded in the demo project\'s repository').toBeTruthy();
  const rel = path.relative(demoFolder(e2e), path.join(item.dir, 'plan.md')).split(path.sep).join('/');
  try { return git(e2e, demoFolder(e2e), ['show', `HEAD:${rel}`]); } catch { /* not committed: read the file */ }
  const file = path.join(item.dir, 'plan.md');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}
// the steps of a plan's "## Order of work" (its top-level numbered or bulleted lines)
const orderOfWork = (md) => {
  const section = md.split(/^## /m).find((s) => /^Order of work\b/.test(s));
  return section ? section.split('\n').filter((l) => /^(\d+\.|[-*])\s+\S/.test(l)).length : 0;
};

// the approve saved the plan and created no issue; the preview after it: one row per step of the saved plan's Order of
// work, each with its title and labels, none created yet (no number); their count and titles are kept for "Create issues"
Then('the plan is saved as approved with no issue created, and the sign-off previews one issue per step of its Order of work, none created yet', async ({ e2e }) => {
  const page = e2e.window;
  const plan = docSteps(page).filter({ hasText: 'Plan' }).first();
  await expect(plan.getByTestId('doc-step-state'), 'the Plan step says it is approved').toHaveText(/approved/i, { timeout: TURN_TIMEOUT });
  await expect.poll(() => /^status:\s*(accepted|approved)\b/m.test(savedPlan(e2e)),
    { message: 'the plan is saved approved in the project\'s repository', timeout: TURN_TIMEOUT }).toBe(true);
  e2e.planSteps = orderOfWork(savedPlan(e2e));
  expect(e2e.planSteps, 'the saved plan has its Order of work').toBeGreaterThan(0);
  await expect(editor(page).getByTestId('signoff-creating').filter({ visible: true }), 'no issue is being created').toHaveCount(0);
  await expect(editor(page).getByTestId('signoff-done'), 'no done state: no issue was created').toBeHidden();
  expect(e2e.backlogBefore, 'the project\'s issues were counted before the approve').toBeDefined();
  expect(backlogIssues(e2e).length, 'the approve created no issue in the project\'s backlog').toBe(e2e.backlogBefore);
  const rows = signoffPreview(page).getByTestId('signoff-issue');
  await expect(rows).toHaveCount(e2e.planSteps, { timeout: RUN_TIMEOUT });
  e2e.signoffTitles = [];
  for (let k = 0; k < e2e.planSteps; k += 1) {
    e2e.signoffTitles.push(await previewTitle(rows.nth(k)));
    await expect(rows.nth(k)).not.toContainText(ISSUE_NUMBER);
  }
  e2e.signoffIssues = e2e.planSteps;
  expect(backlogIssues(e2e).length, 'the preview creates no issue').toBe(e2e.backlogBefore);
});

async function backlogHoldsIssuesCreated(e2e) {
  const n = e2e.signoffIssues;
  expect(n && e2e.signoffNumbers && e2e.signoffEpic, 'the done state showed the issues created and their epic').toBeTruthy();
  await expect.poll(() => backlogIssues(e2e).length, { message: 'one new issue per step and one for the epic', timeout: RUN_TIMEOUT })
    .toBe(e2e.backlogBefore + n + 1);
  const issues = backlogIssues(e2e);
  for (const [k, shown] of e2e.signoffNumbers.entries()) {
    const issue = issueNumbered(issues, shown);
    expect(issue, `the backlog holds the issue ${shown}`).toBeTruthy();
    expect(issue.labels.map((l) => l.name || l)).toContain('enhancement');
    expect(normalised(issue.title), `the issue ${shown} is the preview's row ${k + 1}`).toContain(e2e.signoffTitles[k]);
  }
  const epic = issueNumbered(issues, e2e.signoffEpic);
  expect(epic, `the backlog holds the epic ${e2e.signoffEpic}`).toBeTruthy();
  expect(epic.labels.map((l) => l.name || l)).toContain('epic');
}

// a done state's control named with "K": the stage's number when it is known, else any number (a pattern)
const stageNamed = (name, k) => (!/\bK\b/.test(name) ? name
  : k ? name.replace(/\bK\b/g, String(k))
    : new RegExp(`^\\s*${escapeRe(name).replace(/\bK\b/g, '(\\d+)')}\\s*$`));

// "K" in the line is the roadmap stage's number, kept for the Roadmap
// #568 "K" in the offered button too ("Put in stage K of the Roadmap", the Roadmap step's button names the stage): read
// from the button when the line has none; once known, every later "K" (the line "In stage K of the Roadmap") is the same
Then('the sign-off\'s done state says {string} and offers {string}', async ({ e2e }, line, action) => {
  const done = signoffDone(e2e.window);
  // #376 "N" is the number of issues the sign-off listed ("Plan accepted · N issues created")
  const counted = e2e.signoffIssues ? line.replace(/\bN\b/g, String(e2e.signoffIssues)) : line;
  const pattern = new RegExp(escapeRe(counted).replace(/\bK\b/g, '(\\d+)'), 'i');
  await expect(done).toContainText(pattern, { timeout: RUN_TIMEOUT });
  const k = ((await done.textContent()) || '').match(pattern)?.[1];
  if (k && e2e.signoffStage) expect(Number(k), 'the done state names the stage its button named').toBe(e2e.signoffStage);
  if (k) e2e.signoffStage = Number(k);
  const label = stageNamed(action, e2e.signoffStage);
  const exact = typeof label === 'string';
  const control = done.getByRole('button', { name: label, exact }).or(done.getByRole('link', { name: label, exact })).first();
  await expect(control).toBeEnabled();
  if (!exact) {
    const named = await control.evaluate((el) => el.getAttribute('aria-label') || el.textContent || '');
    e2e.signoffStage = Number(named.match(new RegExp(escapeRe(action).replace(/\bK\b/g, '(\\d+)')))?.[1]) || e2e.signoffStage;
  }
});

Then('stage K of the roadmap holds the issues created', async ({ e2e }) => {
  expect(e2e.signoffStage, 'the done state named the roadmap stage').toBeTruthy();
  expect(e2e.signoffNumbers && e2e.signoffNumbers.length, 'the done state listed the issues created').toBeTruthy();
  const target = roadmapStage(e2e.window, e2e.signoffStage);
  await expect(target).toBeAttached({ timeout: RUN_TIMEOUT });
  for (const number of e2e.signoffNumbers) await expect(target).toContainText(number);
});

// the undo really reverted the file: the section's first block on the page reads as it did when its passage was selected
Then('the {string} section reads again as it did before the change', async ({ e2e }, section) => {
  const before = e2e.docBefore;
  expect(before && before.section, 'the passage was selected before the change').toBe(section);
  await expect.poll(async () => normalised(await firstBlock(e2e.window, section).innerText()),
    { message: `the "${section}" section reads as before the change`, timeout: RUN_TIMEOUT }).toBe(normalised(before.text));
});

// ---- #327: the writer's open decisions, questions of the one list (#567) -------------------------------------------
// Each open decision (**D<n>.** under "Open questions") is a question with its options, the recommended one marked, and
// "Other" for a free text. #567 (it replaces #374's one card at a time in the section pane, "Next: D2", "Record N
// decisions" and "Accept all recommendations"): the questions sit in the list of the reviewer's notes
// (docs-review-notes), a click on an option is the answer and is recorded at once, and the main button's "Apply the N
// recommended" answers the ones left with their recommended option. A document opened with no run gets its writer for the
// first answer (a write-doc run on the existing document), which is sent at the run's edit gate.
// Assumes these data-testids (the unit tests use the same):
//   docs-decision-card          one per unanswered question, inside docs-review-notes, data-docs-decision="D<n>"
//   docs-decision-option        one of its options (a button), data-recommended="true" on the recommended one
//   docs-decision-option-label  inside it: its short label (the first clause, capitalised); the option's full text in its
//                               tooltip (title on the option or on its label)
//   docs-decision-other         its free-text answer
//   docs-decision-row           in docs-section-list, one per open decision ("D1 · to decide"), data-docs-decision="D<n>"
//   docs-decisions-decided      the section list's collapsed group of the decided ones ("Decided · N")
// Gone: docs-decision-next, docs-decisions-record, docs-decisions-accept-all.
// The request is the writer's chat message of the person (agent-chat-message data-role="user"), the decision's label with
// its answer; the writer's turn ends with its reply (data-role="agent").

async function openQuestion(page, label) {
  const question = page.locator(label ? '[data-question="' + label + '"]' : '.docs-intent-question[data-question]:visible');
  if (!await question.isVisible()) await sectionItem(page, 'Pending questions').click();
  await expect(question).toBeVisible();
  return question;
}

const decisionCards = (page) => answersList(page).getByTestId('docs-decision-card');
const decisionCard = (page, label) => decisionCards(page).and(page.locator(`[data-docs-decision="${label}"]`));
const decisionRow = (page, label) => sectionList(page).getByTestId('docs-decision-row').and(page.locator(`[data-docs-decision="${label}"]`));

// "D1" with its options' short labels, each one's full text on demand; or (#333) the questions the interview left open,
// whatever their number and labels, each with at least two options
Then(/^the document asks (?:the decision "([^"]*)" with the options "([^"]*)", each with its full text on demand|the writer's open questions, each with its options), the recommended one marked "([^"]*)", and "([^"]*)" for a free text$/, async ({ e2e }, label, labels, recommended, other) => {
  const page = e2e.window;
  if (await trackedReading(page).isVisible()) {
    const q = await openQuestion(page, label);
    const options = q.locator('[data-docs-pick]:not([data-docs-pick=unknown],[data-docs-pick=other]) .docs-decision-text');
    if (labels) await expect(options).toHaveText(listOf(labels).map((label) => new RegExp('^' + escapeRe(label), 'i')));
    else expect(await options.count()).toBeGreaterThanOrEqual(2);
    await expect(q.locator('.docs-decision-rec')).toContainText(recommended);
    await expect(q.locator('[data-docs-pick=other]')).toContainText(other);
    await expect(q.locator('[data-docs-pick=unknown]')).toContainText("I don't know");
    await expect(q.locator('[data-docs-save-pick]')).toBeDisabled();
    return;
  }
  const list = await showNotes(page);
  const cards = label ? decisionCard(page, label) : decisionCards(page);
  await expect(cards.first()).toBeVisible({ timeout: RUN_TIMEOUT });
  if (label) await expect(cards).toHaveCount(1);
  for (const card of await cards.all()) {
    const options = card.getByTestId('docs-decision-option');
    expect(await options.count(), 'the options of the question').toBeGreaterThanOrEqual(2);
    await expect(options.and(page.locator('[data-recommended="true"]')), 'one recommended option').toHaveCount(1);
    await expect(card).toContainText(recommended);
    await expect(card.getByTestId('docs-decision-other')).toContainText(other, { ignoreCase: true });
  }
  if (label) {
    const options = cards.getByTestId('docs-decision-option');
    const expected = listOf(labels);
    await expect(options, `the options of ${label}`).toHaveCount(expected.length);
    for (const [i, short] of expected.entries()) {
      const shown = options.nth(i).getByTestId('docs-decision-option-label');
      await expect(shown, `option ${i + 1} of ${label} reads its short label`).toHaveText(new RegExp(`^\\s*${escapeRe(short)}\\s*$`));
      const full = (await options.nth(i).getAttribute('title')) || (await shown.getAttribute('title')) || '';
      expect(full.toLowerCase(), `the full text of "${short}" on demand`).toContain(short.toLowerCase());
    }
  }
  // an option is the answer: nothing else to press
  for (const gone of ['docs-decision-next', 'docs-decisions-record', 'docs-decisions-accept-all']) {
    await expect(editor(page).getByTestId(gone), `no ${gone}`).toHaveCount(0);
  }
  await expect(list.getByTestId('docs-answers-left')).toBeVisible();
});

Then('the outcome shows the chosen options {string}', async ({ e2e }, options) => {
  const page = e2e.window;
  await expect(sectionItem(page, 'Pending questions')).toHaveCount(0);
  await sectionItem(page, 'Proposed outcome').click();
  const selected = page.locator('#docs-intent-decisions .docs-choice-picked');
  await expect(selected).toHaveCount(listOf(options).length);
  for (const name of listOf(options)) await expect(selected.filter({ hasText: name })).toHaveCount(1);
});

// ---- #328: the writer's drawer with its queue in context, and the run's moments ---------------------------------
// Assumes these data-testids (the developer adds them; the unit tests use the same):
//   docs-writer-drawer        the writer's drawer (#325); docs-writer-close its close control in its header row, at
//                             the top right: an icon ×, its tooltip (title) "Close (Esc)" ("Fechar (Esc)" in pt-BR);
//                             Esc closes the drawer too
//   docs-selection-actions    shown on a selected passage (English or pt-BR text): the buttons "Apply now" and "Queue"
//                             ("Aplicar agora" / "Fila" in pt-BR); #566 no longer offered (one "Ask")
//   docs-writer-queue         the writer's queue: its header button (aria-expanded) opens it over the drawer and
//                             collapses it back to the panel it was opened from; its send control (a button named
//                             Send / Apply…), enabled once the run allows it (at the edit gate)
//   docs-queue-item           one queued request (its text, data-docs-queue-id="<id>"), with docs-queue-item-section (its section's name) and
//                             docs-queue-item-passage (the selected passage, may be cut); an "Edit" button (the
//                             request becomes a textbox, Enter saves) and a "Remove" button
//   docs-run-moment           the run's moment, data-moment="first-draft|applying|reviewing|merging|filing-issues",
//                             read from the run's recorded events; inside it docs-run-elapsed (the time it has taken)
//                             and docs-run-usual (the usual time of that moment in past runs, absent when unknown)

const queueOf = (page) => page.getByTestId('docs-writer-queue');
const queueItem = (page, text) => queueOf(page).getByTestId('docs-queue-item').filter({ hasText: text });
// the queue's header button, by its state (aria-expanded)
const queueToggle = (page, expanded) => queueOf(page).locator(`[aria-expanded="${expanded}"]`).first();
// what the drawer shows besides the queue: its chat's text box, the run's moment
const drawerPanel = async (page) => ({
  chat: await drawer(page).getByTestId('agent-chat-input').isVisible(),
  moment: await page.getByTestId('docs-run-moment').first().isVisible(),
});

const MOMENTS = { 'first draft': 'first-draft', 'requests being applied': 'applying', 'reviewer reading': 'reviewing', 'accept and merge': 'merging', 'issue creation': 'filing-issues' };

// Each moment the editor shows, recorded as it changes (a MutationObserver in the window): a moment as short as the
// local merge after the accept is still read. Per moment, the elapsed time and the usual time it was shown with.
// #566 also, per moment: whether a main button (docs-next-step) was ever shown with it, and what the screen said (the
// moment's text and the next step bar's status line)
async function recordRunMoments(page) {
  await page.evaluate(() => {
    if (window.e2eDocsRunMoments) return;
    const seen = {};
    window.e2eDocsRunMoments = seen;
    const shown = (el) => !!el && el.getClientRects().length > 0 && !!el.textContent.trim();
    const note = () => {
      const main = [...document.querySelectorAll('[data-testid="docs-next-step"]')].some((b) => b.getClientRects().length > 0);
      const status = [...document.querySelectorAll('[data-testid="docs-next-step-status"]')].filter(shown).map((s) => s.textContent.trim());
      // The guided reader moves the review clock to its sidebar.
      const review = document.querySelector('.docs-review-status');
      const clock = review?.querySelector('[data-testid="docs-run-elapsed"]');
      if (shown(clock)) seen.reviewing = { elapsed: clock.textContent.trim(), usual: '', main, said: [review.textContent] };
      for (const el of document.querySelectorAll('[data-testid="docs-run-moment"]')) {
        const id = el.getAttribute('data-moment');
        if (!id || !el.getClientRects().length) continue;
        const elapsed = el.querySelector('[data-testid="docs-run-elapsed"]');
        const usual = el.querySelector('[data-testid="docs-run-usual"]');
        const prev = seen[id] || { elapsed: '', usual: '', main: false, said: [] };
        seen[id] = {
          elapsed: shown(elapsed) ? elapsed.textContent.trim() : prev.elapsed,
          usual: shown(usual) ? usual.textContent.trim() : prev.usual,
          main: prev.main || main,
          said: [...new Set([...prev.said, el.textContent.replace(/\s+/g, ' ').trim(), ...status])],
        };
      }
    };
    note();
    new MutationObserver(note).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  });
}
const seenMoment = (page, id) => page.evaluate((m) => (window.e2eDocsRunMoments || {})[m] || null, id);

// #566 "the selected passage offers "Apply now" and "Queue"" left with the two buttons (one "Ask")

// hold: the waiting request with its section's name and its passage (the one selected when it was asked, maybe cut)
// #566 the writer's queue became "Your requests" (docs-writer-queue kept): a request waits there by itself while the
// writer or the reviewer is busy, and leaves it once applied
Then(/^my waiting requests (hold|no longer hold) "([^"]*)"(?: on the section "([^"]*)", with its passage)?$/, async ({ e2e }, holds, request, section) => {
  const page = e2e.window;
  const row = queueItem(page, request);
  if (holds !== 'hold') {
    await expect(row, `"${request}" left the queue`).toHaveCount(0, { timeout: TURN_TIMEOUT });
    return;
  }
  await expect(row, `"${request}" is queued`).toHaveCount(1, { timeout: RUN_TIMEOUT });
  if (!section) return;
  await expect(row.getByTestId('docs-queue-item-section')).toContainText(section);
  const passage = row.getByTestId('docs-queue-item-passage');
  await expect(passage).toHaveText(/\S/);
  const selected = normalised(e2e.queuedPassages?.[request]?.text);
  expect(selected, `the passage "${request}" was queued with`).not.toBe('');
  const shown = normalised(await passage.textContent()).replace(/[…"“”]/g, '').trim();
  expect(selected.includes(shown.slice(0, 20)), `the queued passage "${shown}" is the selected one`).toBe(true);
});

// #566 "I edit / remove the queued request …" left with the queue's own controls (the request waits by itself)

// the moment's state, its elapsed time and its usual time (from the seeded past runs: "4 min"), or none when no past
// run recorded that moment; never "The writer is working" alone (#320)
// #566 ', with no main button meanwhile, the screen saying "…"': no docs-next-step was shown with the moment, and the
// moment's line (or the bar's status) said the words and about how long ("~2 min", "4 min", "30 s")
// #568 the usual time may be left out of the phrase ("with its elapsed time, with no main button meanwhile, …"): the
// next document's first draft right after an approve, whose usual time depends on the runs the walk itself left; the
// "about how long" is then not checked either (it is the usual time)
Then(/^the writer's run shows the moment "([^"]*)" with its elapsed time(?: and (?:the usual time of past runs, (\d+) min|(no usual time), no past run having recorded it))?(?:, with no main button meanwhile, the screen saying "([^"]*)")?$/, async ({ e2e }, name, usual, noUsual, said) => {
  const id = MOMENTS[name];
  expect(id, `"${name}" is a moment of the writer's run`).toBeTruthy();
  const page = e2e.window;
  await recordRunMoments(page);
  const usualRe = usual ? new RegExp(`(^|\\D)${usual}(\\s*(min|m)\\b|:00\\b)`, 'i') : null;
  await expect.poll(async () => {
    const rec = await seenMoment(page, id);
    return !!rec && /\d/.test(rec.elapsed) && (!usualRe || usualRe.test(rec.usual));
  }, { timeout: TURN_TIMEOUT, message: `the moment "${name}" is shown with its elapsed time${usual ? ` and its usual ${usual} min` : ''}` }).toBe(true);
  if (noUsual) expect((await seenMoment(page, id)).usual, `no usual time for "${name}"`).toBe('');
  if (!said) return;
  const rec = await seenMoment(page, id);
  expect(rec.main, `no main button while "${name}"`).toBe(false);
  const lines = rec.said.join(' | ');
  expect(lines.toLowerCase(), `the screen says "${said}" while "${name}"`).toContain(said.toLowerCase());
  if (usual) expect(lines, `the screen says about how long "${name}" takes`).toMatch(/~\s*\d|\d+\s*(min|s)\b/);
});

// Past write-doc runs of the demo project, as the engine records them (events.jsonl and summary.json in the
// workspace's runs folder, like sidebar-run-attempts.steps.js): the draft step, a request at the edit gate (the
// writer's turn), the review step, the accept then the local merge; none files issues
Given(/^the demo project has (\d+) past writer runs that recorded their first draft in (\d+) minutes, a request applied in (\d+), the review in (\d+) and the accept and merge in (\d+), and no issue creation$/, async ({ e2e }, n, draft, apply, review, merge) => {
  const MIN = 6e4;
  const DAY = 24 * 60 * MIN;
  const iso = (t) => new Date(t).toISOString();
  const stamp = (t) => iso(t).slice(0, 10).replace(/-/g, '');
  const runs = path.join(e2e.scratch, 'workspace', 'runs');
  for (let i = 1; i <= Number(n); i++) {
    const start = Date.now() - (i + 1) * DAY;
    const runId = `${stamp(start)}-10000${i}-write-doc-past-${i}`;
    const item = `2026-09-0${i}-past-item-${i}`;
    const inputs = { item, document: 'intent', title: `Past item ${i}` };
    let t = start;
    const at = (minutes) => { t += minutes * MIN; return iso(t); };
    const turn = (step, turnNo, minutes) => [
      { ts: iso(t), type: 'session.message_sent', session_id: `${step === 'review' ? 'reviewer' : 'writer'}-1`, turn: turnNo, step_id: step },
      { ts: at(minutes), type: 'session.message_received', session_id: `${step === 'review' ? 'reviewer' : 'writer'}-1`, turn: turnNo, step_id: step },
    ];
    const events = [
      { ts: iso(t), type: 'workflow.started', workflow: 'write-doc', file: 'write-doc.yaml', project_id: e2e.project.id, mock: false, inputs },
      { ts: iso(t), type: 'step.started', step_id: 'draft', visit: 1, step_type: 'agent', agent: 'writer' },
      ...turn('draft', 1, Number(draft)),
      { ts: iso(t), type: 'step.finished', step_id: 'draft', visit: 1, duration_ms: Number(draft) * MIN },
      { ts: iso(t), type: 'step.started', step_id: 'edit', visit: 1, step_type: 'human_edit', agent: 'writer' },
      { ts: iso(t), type: 'approval.requested', approval_id: `${runId}-edit`, step_id: 'edit', choices: [{ id: 'send_to_review' }, { id: 'stop' }] },
      ...turn('edit', 2, Number(apply)),
      { ts: at(1), type: 'approval.resolved', approval_id: `${runId}-edit`, step_id: 'edit', choice: 'send_to_review', by: 'user' },
      { ts: iso(t), type: 'step.finished', step_id: 'edit', visit: 1, duration_ms: (Number(apply) + 1) * MIN },
      { ts: iso(t), type: 'step.started', step_id: 'review', visit: 1, step_type: 'agent', agent: 'reviewer' },
      ...turn('review', 1, Number(review)),
      { ts: iso(t), type: 'step.finished', step_id: 'review', visit: 1, duration_ms: Number(review) * MIN },
      { ts: iso(t), type: 'step.started', step_id: 'approval', visit: 1, step_type: 'human_approval' },
      { ts: iso(t), type: 'approval.requested', approval_id: `${runId}-approval`, step_id: 'approval', choices: [{ id: 'accept' }, { id: 'revise' }, { id: 'stop' }] },
      { ts: at(2), type: 'approval.resolved', approval_id: `${runId}-approval`, step_id: 'approval', choice: 'accept', by: 'user' },
      { ts: iso(t), type: 'step.finished', step_id: 'approval', visit: 1, duration_ms: 2 * MIN },
      { ts: at(Number(merge)), type: 'worktree.merged', branch: `write-doc/${item}-intent-${runId}`, base: 'main', commit: `c0ffee${i}` },
      { ts: iso(t), type: 'workflow.finished', status: 'succeeded' },
    ];
    const dir = path.join(runs, runId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'events.jsonl'), `${events.map((e, k) => JSON.stringify({ seq: k + 1, run_id: runId, ...e })).join('\n')}\n`);
    fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({
      run_id: runId, workflow: 'write-doc', project_id: e2e.project.id, mock: false, sessions: [], inputs,
      status: 'succeeded', started_at: iso(start), finished_at: iso(t), duration_ms: t - start,
    }, null, 2));
  }
});

// ---- #333 the interview before an intent's draft (frozen frames craftorio-docs assets/issues/editor-redesign/C7a,
// C7b, C7c) ----------------------------------------------------------------------------------------------------------
// New item › Intent starts with the interview (preselected, recommended) or writes directly. The interview's first card
// restates the idea; "Adjust" sends a correction and the writer rewrites the whole understanding; only "It's right"
// opens the questions, one per card (4 to 6), each with its options (one recommended), "Other", back, skip and "Done,
// go ahead and write" at any time. Each answer enters the draft beside it at once; a skipped question becomes an open
// decision with the writer's recommendation. The understanding and the questions come from the simulated writer: the
// steps read their shape (a text, options, one recommended), never their words.
// Assumes these data-testids (the developer adds them; contract shared with the unit tests):
//   docs-new-how-interview, docs-new-how-direct   in docs-new-item: role="radio", aria-checked (the interview preselected)
//   docs-interview                 the interview; inside it:
//   docs-interview-understanding   the "I understood it like this: …" card's text
//   docs-interview-confirm         "It's right" (opens the questions); docs-interview-adjust "Adjust"
//   docs-interview-correction      the textarea "What did I get wrong?", docs-interview-correction-send its send
//   docs-interview-question        the question card's question; docs-interview-progress "Question N of ~6"
//   docs-interview-option          an option row (its control, a radio or a button inside the row since #857, is
//                                  aria-pressed / aria-checked / checked once chosen), data-recommended="true" on the
//                                  recommended one; docs-interview-other "Other"
//   docs-interview-back, docs-interview-skip, docs-interview-done   "← Back", "Skip this one", "Done, go ahead and write"
//   docs-interview-draft           the draft after the questions; docs-interview-draft-line one line, data-tag="answered"
//                                  (an answer) or "open" (a skipped question, an open decision)
//   docs-interview-other-text      the "Other" text (holding a given "Other" answer when its question shows again)
// Frame C7b's logic class (review round 1): choosing an option only selects it, its line entering the draft at once;
// the next step bar's one filled button (docs-next-step, "Answer and continue") opens the next question.
const interview = (page) => page.getByTestId('docs-interview');
const INTERVIEW_ACTIONS = {
  'confirm the understanding': 'docs-interview-confirm',
  'go back to the previous question': 'docs-interview-back',
  'skip the question': 'docs-interview-skip',
  'tell the writer to write now': 'docs-interview-done',
};
// the actions outside the interview's box: the next step bar's filled button
const INTERVIEW_PAGE_ACTIONS = {
  'answer and continue': 'docs-next-step',
};

// "rewrites its whole understanding": after a correction, the card's text is another one (the writer rewrote it all)
Then(/^the interview (restates my idea|rewrites its whole understanding) and asks whether it understood it right, with no question yet$/, async ({ e2e }, how) => {
  const box = interview(e2e.window);
  await expect(box).toBeVisible({ timeout: RUN_TIMEOUT });
  const card = box.getByTestId('docs-interview-understanding');
  await expect(card).not.toHaveText(/^\s*$/, { timeout: TURN_TIMEOUT });
  if (how !== 'restates my idea') {
    const before = e2e.interviewUnderstanding;
    expect(before, 'the first understanding was read').toBeTruthy();
    await expect.poll(async () => normalised(await card.textContent()),
      { message: 'the writer rewrote the whole understanding', timeout: TURN_TIMEOUT }).not.toBe(before);
  }
  await expect(box.getByTestId('docs-interview-confirm')).toBeEnabled({ timeout: TURN_TIMEOUT });
  await expect(box.getByTestId('docs-interview-adjust')).toBeEnabled();
  e2e.interviewUnderstanding = normalised(await card.textContent());
  await expect(box.getByTestId('docs-interview-correction'), 'the correction box is closed').toBeHidden();
  await expect(box.getByTestId('docs-interview-question'), 'no question before the understanding is confirmed').toHaveCount(0);
});

When('I adjust the interview\'s understanding with {string}', async ({ e2e }, text) => {
  const box = interview(e2e.window);
  await box.getByTestId('docs-interview-adjust').click();
  const input = box.getByTestId('docs-interview-correction');
  await expect(input).toBeVisible();
  await input.fill(text);
  await box.getByTestId('docs-interview-correction-send').click();
});

// 'write my own answer "X"': "Other"'s text opened (a click on "Other" when the text is not shown yet) and filled,
// replacing what it held
When(/^I (?:(confirm the understanding|choose the recommended option|answer and continue|go back to the previous question|skip the question|tell the writer to write now)|write my own answer "([^"]*)") in the interview$/, async ({ e2e }, action, own) => {
  const box = interview(e2e.window);
  if (typeof own === 'string' && !action) {
    const input = box.getByTestId('docs-interview-other-text');
    if (!(await input.isVisible())) await box.getByTestId('docs-interview-other').click();
    await expect(input).toBeVisible({ timeout: TURN_TIMEOUT });
    await input.fill(own);
    return;
  }
  const target = action === 'choose the recommended option'
    ? box.getByTestId('docs-interview-option').and(box.locator('[data-recommended="true"]'))
    : INTERVIEW_PAGE_ACTIONS[action] ? e2e.window.getByTestId(INTERVIEW_PAGE_ACTIONS[action]) : box.getByTestId(INTERVIEW_ACTIONS[action]);
  await expect(target).toHaveCount(1, { timeout: TURN_TIMEOUT });
  await expect(target).toBeEnabled({ timeout: TURN_TIMEOUT });
  await target.click();
});

// one question per card: "Question N of ~T", its text (the same one when I come back to it), at least two options with
// one recommended, "Other", back (waiting on the first question), skip and "Done, go ahead and write"; ", its answer
// kept" / ", its answer chosen": the recommended option chosen (before, or just now: the question stays until
// "Answer and continue"); ', my own answer "X" kept': a question shown again after an "Other" answer, its text still
// holding that answer and no option chosen
Then(/^the interview asks the question (\d+) of about (\d+), with its options, the recommended one marked, and a free answer(?:, its answer (kept|chosen)|, my own answer "([^"]*)" kept)?$/, async ({ e2e }, num, total, which, own) => {
  const kept = !!which;
  const box = interview(e2e.window);
  const n = Number(num);
  await expect(box.getByTestId('docs-interview-progress')).toContainText(new RegExp(`\\b${n}\\b\\D+~?\\s*${total}\\b`), { timeout: TURN_TIMEOUT });
  const question = box.getByTestId('docs-interview-question');
  await expect(question).toHaveCount(1);
  await expect(question).not.toHaveText(/^\s*$/);
  const text = normalised(await question.textContent());
  const asked = (e2e.interviewQuestions ||= {});
  if (asked[n]) expect(text, `question ${n} is the same question when I come back to it`).toBe(asked[n]);
  asked[n] = text;
  const options = box.getByTestId('docs-interview-option');
  expect(await options.count(), `the options of question ${n}`).toBeGreaterThanOrEqual(2);
  const marked = options.and(box.locator('[data-recommended="true"]'));
  await expect(marked, 'one option is marked recommended').toHaveCount(1);
  await expect(box.getByTestId('docs-interview-other')).toBeVisible();
  expect(await isOn(marked), kept ? 'the answer given before is kept' : 'no answer chosen yet').toBe(!!kept);
  const back = box.getByTestId('docs-interview-back');
  await expect(back).toBeVisible();
  await expect(back).toBeEnabled();
  await expect(box.getByTestId('docs-interview-skip')).toBeEnabled();
  await expect(box.getByTestId('docs-interview-done')).toBeEnabled();
  if (typeof own === 'string') {
    const input = box.getByTestId('docs-interview-other-text');
    await expect(input).toBeVisible({ timeout: TURN_TIMEOUT });
    await expect(input).toHaveValue(own);
  }
});

// #857: an option's text can be selected and copied (to paste part of it into "Other" and adjust it, or to combine two
// options). The option row keeps its test id (docs-interview-option) and its label element (.docs-decision-text), the
// row a button or a radio with its label. A mouse drag over the label selects its text and chooses nothing.
const interviewOptionText = (box, n) => box.getByTestId('docs-interview-option').nth(Number(n) - 1).locator('.docs-decision-text');
const selectWithMouse = async (page, target) => {
  await target.scrollIntoViewIfNeeded();
  const b = await target.boundingBox();
  expect(b, 'the option text is shown').toBeTruthy();
  const dy = Math.min(4, b.height / 2);
  await page.mouse.move(b.x + 1, b.y + dy);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 1, b.y + b.height - dy, { steps: 8 });
  await page.mouse.up();
};
const chosenOptions = (box) => box.getByTestId('docs-interview-option').evaluateAll((els) => els.filter((el) => (el.matches('input') && el.checked)
  || el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-checked') === 'true'
  || !!el.querySelector('input:checked, [aria-checked="true"], [aria-pressed="true"]')).length);

// 'copy the text of ... options N and M into my own answer': each option's text selected with the mouse and copied
// (Ctrl / Cmd+C, the system clipboard: the scenario is @serial), pasted into "Other"'s text (Ctrl / Cmd+V), joined
// by "; " (the two options combined in my own words)
When(/^I (?:select the text of the interview's option (\d+) with the mouse|copy the text of the interview's options (\d+) and (\d+) into my own answer)$/, async ({ e2e }, one, first, second) => {
  const page = e2e.window;
  const box = interview(page);
  if (one) {
    await selectWithMouse(page, interviewOptionText(box, one));
    return;
  }
  const input = box.getByTestId('docs-interview-other-text');
  const copied = [];
  for (const n of [first, second]) {
    const label = interviewOptionText(box, n);
    const text = normalised(await label.textContent());
    await e2e.app.evaluate(({ clipboard }) => clipboard.writeText(''));
    await selectWithMouse(page, label);
    await page.keyboard.press('ControlOrMeta+C');
    await expect.poll(async () => normalised(await e2e.app.evaluate(({ clipboard }) => clipboard.readText())),
      { message: `option ${n}'s text is copied` }).toBe(text);
    if (!(await input.isVisible())) await box.getByTestId('docs-interview-other').click();
    await expect(input).toBeVisible({ timeout: TURN_TIMEOUT });
    await input.click();
    await input.press('ControlOrMeta+End');
    if (copied.length) await input.pressSequentially('; ');
    await input.press('ControlOrMeta+V');
    copied.push(text);
  }
  e2e.interviewCopiedOptions = copied;
});

// 'option N text is selected, under a text cursor': the page's selection holds the option's whole text, the pointer over
// it a text cursor; ', and no option is chosen': no option row pressed or checked (the drag chose nothing)
Then(/^the interview's (?:option (\d+) text is selected, under a text cursor|own answer holds the text of its options (\d+) and (\d+)), and no option is chosen$/, async ({ e2e }, one, first, second) => {
  const page = e2e.window;
  const box = interview(page);
  if (one) {
    const label = interviewOptionText(box, one);
    const text = normalised(await label.textContent());
    expect(text, `option ${one} has a text`).not.toBe('');
    expect(normalised(await page.evaluate(() => String(window.getSelection()))), `option ${one}'s text is selected`).toContain(text);
    const style = await label.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { cursor: cs.cursor, select: cs.userSelect || cs.webkitUserSelect };
    });
    expect(style.cursor, 'a text cursor over the option text').toBe('text');
    expect(style.select, 'the option text can be selected').not.toBe('none');
  } else {
    const texts = [first, second].map((n) => interviewOptionText(box, n));
    const want = await Promise.all(texts.map(async (l) => normalised(await l.textContent())));
    expect(e2e.interviewCopiedOptions, 'the options copied are the ones asked').toEqual(want);
    const input = box.getByTestId('docs-interview-other-text');
    await expect(input).toBeVisible();
    await expect.poll(async () => normalised(await input.inputValue()), { message: 'my own answer holds both options\' text' }).toBe(want.join('; '));
  }
  expect(await chosenOptions(box), 'no option is chosen').toBe(0);
});

Then(/^the interview shows (\d+) answered questions? without a running summary$/, async ({ e2e }, answered) => {
  const box = interview(e2e.window);
  await expect(box.locator('[data-docs-interview-go][data-answered="true"]')).toHaveCount(Number(answered));
  await expect(box.getByTestId('docs-interview-draft')).toHaveCount(0);
});

// back to a new item from its card in the list (its folder starts with today's date): the card's one action
When('I open the new item {string} from its card', async ({ e2e }, title) => {
  const row = e2e.window.locator(`[data-testid="${CARD}"][data-item$="-${slugOf(title)}"]`);
  await expect(row).toHaveCount(1, { timeout: RUN_TIMEOUT });
  // the list comes back on the tab last used: the cards sit on "Items", so return there when "Intents" was left open
  const items = e2e.window.getByRole('main').getByRole('tab', { name: 'Items', exact: true });
  if (!await row.isVisible()) {
    await e2e.window.locator('#docs-list-more > summary').click();
    await items.click();
  }
  await row.locator('.docs-open-name').click();
  await expect(editor(e2e.window)).toBeVisible({ timeout: RUN_TIMEOUT });
});

// frame C7c: the writing over, the interview's card says the draft waits for my reading and offers to answer more
// questions or to open the draft; the draft beside it keeps its answered lines and open decisions
Then('the document opens directly after writing', async ({ e2e }) => {
  await expect(editor(e2e.window).getByTestId('docs-section-item').first()).toBeVisible({ timeout: TURN_TIMEOUT });
  await expect(e2e.window.getByTestId('docs-interview-ready')).toHaveCount(0);
});
