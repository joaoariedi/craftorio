// #985, the details behind the project page's sidebar navigation (the behaviour itself is in
// project-sidebar-navigation-985.test.js): the compact select is one element whose options change, so it keeps the
// focus after a pick; a project removed elsewhere takes its counts away without any screen being opened; the Next
// steps card's door to Quality moves the lit item.
const test = require('node:test');
const assert = require('node:assert/strict');
const { settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
const { loadProjectPage, sidebarCount } = require('../../../analyser/test/project-page-helpers');

const PROJECTS = [
  { id: 'p1', name: 'Project One', repo: 'https://github.com/o/one', folder: 'C:/work/one', exists: true, isGit: true },
  { id: 'p2', name: 'Project Two', repo: 'https://github.com/o/two', folder: 'C:/work/two', exists: true, isGit: true },
];
const open = () => loadProjectPage({ api: {
  listProjects: async () => PROJECTS,
  getSettings: async () => ({ lastProject: 'p1' }),
  listProjectRuns: async (id) => ({ runs: [], project: PROJECTS.find((p) => p.id === id), local: null }),
  listSeeds: async () => [],
} });
const lit = (page) => Array.from(page.document.querySelectorAll('nav.sidebar .nav-item[aria-current="page"]')).map((el) => el.querySelector('.nav-label').textContent.trim());
const select = (page) => page.$('[data-testid="project-nav-select"]');
const run = async (page, code) => { page.run(code); await settle(30); };

test('#985 the compact select stays the same element, with the focus, after a pick and after a count arrives', async () => {
  const page = await open();
  const before = select(page);
  before.focus();
  before.value = Array.from(before.options).find((o) => o.textContent === 'Quality').value;
  before.dispatchEvent(new page.dom.classes.Event('change', { bubbles: true }));
  await settle(30);
  await run(page, "noteSummaryData({ id: 'p1', open: 3, worst: 'high' })");
  assert.equal(select(page) === before, true, 'the same element');
  assert.equal(page.document.activeElement === before, true, 'it keeps the focus');
  assert.equal(before.options[before.selectedIndex].textContent, 'Quality');
  assert.equal(Array.from(before.options).some((o) => o.textContent === 'Security (3)'), true);
});

test('#985 a medium finding\'s count takes the warning tone, and zero takes the count away', async () => {
  const page = await open();
  await run(page, "noteSummaryData({ id: 'p1', open: 1, worst: 'medium' })");
  assert.match(sidebarCount(page, 'security').className, /\bwarn\b/);
  await run(page, "noteSummaryData({ id: 'p1', open: 0, worst: null })");
  assert.equal(sidebarCount(page, 'security'), null);
});

test('#985 a project removed while another screen is open takes its counts away, with no screen opened', async () => {
  const page = await open();
  await run(page, "noteSummaryData({ id: 'p1', open: 3, worst: 'high' })");
  await run(page, "showView('backlog')");
  assert.equal(sidebarCount(page, 'security')?.text, '3');
  await run(page, "CurrentProject.refresh(state.projects.filter((p) => p.id !== 'p1'))");
  assert.equal(page.run('CurrentProject.get()'), 'p2');
  assert.equal(sidebarCount(page, 'security'), null);
});

test('#985 the Next steps card\'s door to Quality lights the Quality item', async () => {
  const page = await open();
  await run(page, "onNextStepClick('cadence')");
  assert.deepEqual(lit(page), ['Quality']);
});
