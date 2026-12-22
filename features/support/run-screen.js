// What the steps read on the Run screen and how they reach the Start panel, once the header no longer
// holds the run's status, id, KPIs, Start, Stop and Pause (#412) and the Run screen's first row is its
// tab row (#410). Shared by the step files (features/steps/*.steps.js); locators are roles and
// data-testid only (skills/ui-conventions).
//
// The renderer's contract:
// - data-testid="run-tab-row": the Run screen's first row, the same on every tab
//   (above the fail, pause, chain and gate banners). It holds the one tablist named "Run view" (#407: role=tab
//   "Overview", "Activity", "Deliveries and comparison", "Diagnostics", "3D", aria-selected, each aria-controls naming its
//   role=tabpanel; the 3D tab keeps data-testid="run-3d"), the breadcrumb (data-testid="run-breadcrumb",
//   "Runs › <run>", its "Runs" opens Workflows › Runs), the run's actions
//   on the right (Ask the supervisor, Watch, Review changes, Open in Analytics, "+ When it finishes…"
//   for a live run without a chain) and, for a live run, "Stop" (data-testid="run-stop") at its right end.
// - data-testid="run-screen-status": the run's status pill on that row, data-status = the status id
//   (running, paused, cancelled…), its text the readable label ("Running", "Paused", "Cancelled").
//   Since the redesign of 2026-11-28 at most two of the run's actions are buttons of the row; the others are
//   entries (role=menuitem) of its ⋮ menu: data-testid="run-actions-more" opens data-testid="run-actions-menu"
//   (runAction finds an action either way).
// - data-testid="run-screen-id": the run's id, under that row (the stations row, data-testid="run-progress-row").
// - the Start panel opens from Projects › a project's card (it opens the project's page, data-testid=
//   "project-page") › the page's "Start workflow" (also Home, Workflows › Definitions); a card holds no button
//   (owner, 2026-12-03); the panel's own Start button stays data-testid="start-workflow".

const { expect } = require('@playwright/test');
const { openScreen } = require('./area-menu');

const LOAD_TIMEOUT = 30000;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const visibleTestId = (page, id) => page.getByTestId(id).filter({ visible: true }).first();
const runTabRow = (page) => visibleTestId(page, 'run-tab-row');
const runTabs = (page) => page.getByRole('tablist', { name: 'Run view', exact: true }).filter({ visible: true }).first();
const runTab = (page, name) => runTabs(page).getByRole('tab', { name: new RegExp(`^${escapeRe(name)}\\b`) });
// The run opens on Overview. Each panel is reachable from the same tab row.
async function openRunPanel(page, name) {
  const tab = runTabRow(page).getByRole('tab', { name, exact: true });
  await expect(tab).toBeVisible({ timeout: LOAD_TIMEOUT });
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

const sessionsDialog = page => page.getByRole('dialog', { name: /^(Sessions|Sessões)$/ });

async function openRunSessions(page) {
  if (await sessionsDialog(page).isVisible()) return;
  await openRunPanel(page, /^(Activity|Atividade)$/);
  await page.getByTestId('run-activity-sessions').click({ timeout: LOAD_TIMEOUT });
  await expect(sessionsDialog(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
}

async function closeRunSessions(page) {
  const dialog = sessionsDialog(page);
  await dialog.getByRole('button', { name: /^(Close|Fechar)$/ }).click({ timeout: LOAD_TIMEOUT });
  await expect(dialog).toBeHidden();
}

const runScreenStatus = (page) => visibleTestId(page, 'run-screen-status');
const runScreenId = (page) => visibleTestId(page, 'run-screen-id');

// One of the run's actions (redesign 2026-11-28): its button on the tab row, else its entry in the row's ⋮ menu,
// which this opens (left open, so the next action is read in it too). A glyph may lead the name ("◆ Watch").
async function runAction(page, name) {
  const re = new RegExp(`(^|\\s)${escapeRe(name)}`);
  const row = runTabRow(page);
  const button = row.getByRole('button', { name: re }).filter({ visible: true }).first();
  const more = row.getByTestId('run-actions-more').filter({ visible: true }).first();
  await expect(button.or(more).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  if (await button.count()) return button;
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
  return page.getByTestId('run-actions-menu').getByRole('menuitem', { name: re }).filter({ visible: true }).first();
}

// the demo project's card on Projects
const demoProjectCard = (e2e) => e2e.window.getByTestId('project-card').filter({ hasText: e2e.project?.name || 'demo-app' }).first();

async function openProjects(e2e) {
  await openScreen(e2e.window, 'Projects');
  await expect(demoProjectCard(e2e)).toBeVisible({ timeout: LOAD_TIMEOUT });
}

// the demo project's page, opened from its card (the card's title), and the page's Start button named `label`
// ("Start workflow"; "Iniciar workflow" in Portuguese): the first visible one, in the page's header
async function demoProjectStart(e2e, label = 'Start workflow') {
  const page = e2e.window;
  await openProjects(e2e);
  await demoProjectCard(e2e).getByText(e2e.project?.name || 'demo-app', { exact: true }).first().click();
  const projectPage = page.getByTestId('project-page').filter({ visible: true }).first();
  await expect(projectPage).toBeVisible({ timeout: LOAD_TIMEOUT });
  return projectPage.getByRole('button', { name: label, exact: true }).filter({ visible: true }).first();
}

// opens the Start panel (from the demo project's page) unless it is open already
async function openStartPanel(e2e) {
  const page = e2e.window;
  if (await page.getByTestId('start-workflow').isVisible()) return;
  await (await demoProjectStart(e2e)).click();
  await expect(page.getByTestId('start-workflow')).toBeVisible({ timeout: LOAD_TIMEOUT });
}

module.exports = {
  LOAD_TIMEOUT,
  escapeRe,
  visibleTestId,
  runTabRow,
  runTabs,
  runTab,
  openRunPanel,
  openRunSessions,
  closeRunSessions,
  runScreenStatus,
  runScreenId,
  runAction,
  demoProjectCard,
  demoProjectStart,
  openProjects,
  openStartPanel,
};
