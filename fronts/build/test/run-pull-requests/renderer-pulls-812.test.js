// #812 the PRs / MRs screen in the UI (fronts/build/views/pulls/pulls.js): its menu entry (PRs on GitHub, MRs on
// GitLab, in Code & Build) with the count of the pull requests that need the owner, the screen reading the header's
// project on open and again every few minutes, a PR no run opened never offering Ask for a fix, a project that cannot
// be read saying so. #231: the screen is the GitHub-like experience (pulls-preview.js) for everyone: the old list
// (pulls-entry cards, pulls-run-link, the need-you / waiting / others groups, pulls-empty with its reasons) is gone;
// what that list did is checked on the new screen here and in renderer-pulls-screen-231.test.js (Merge, Merge
// ignoring protection, Close, the stack rule). The page is the real one (@craftorio/ui-kit/test/renderer-app-harness
// loads index.html's scripts in a vm sandbox; nothing is parsed, the tests read the markup strings the views produce).
// Acceptance tests, written before the code: the view is reached inside each test.
//
// The interface these tests assume (the developer implements it as named):
//   views/pulls/pulls.js, loaded by index.html, registerView({ id: 'pulls', nav: { group: 'build', ... } }) and
//   window.PullsView = {
//     menuLabel(platformId) → 'PRs' (github) | 'MRs' (gitlab)   (i18n pulls.menu_prs / pulls.menu_mrs)
//     needYouCount(answer) → the number of Need-you entries in the answer (the menu's count)
//   }
//   On open (showView('pulls')) the screen calls window.api.listPullRequests(<the header's project id>, ...) → the
//     answer { projects: [{ projectId, name, platform, error, counts, pulls, groups: { needYou, waiting, others } }] }
//     (engine: run-pr.js listPulls, channel pulls:list), and reads again every few minutes: a timer of 1 to 15 minutes.
//   #231: the inbox entries data-testid="pulls-preview-entry" (data-number) in <section class="pulls-group"
//     data-group="needYou|agents|waiting|others">, the selected PR's buttons pr-merge / pr-merge-admin / pr-close
//     (pr-card.js TESTIDS) and never pr-ask-fix without a run; a project's error in data-testid="pulls-preview-error".
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const PROJECTS = [{ id: 'shop', name: 'Shop', repo: 'https://github.com/acme/shop' }, { id: 'site', name: 'Site', repo: 'https://gitlab.com/grp/site' }];
// #231: the screen for everyone: Simulation and Developer modes off, not a simulation-only app
const SETTINGS = { setupDone: true, simulationMode: false, developerMode: false };
const APP_INFO = { simulationOnly: false };
const OPTS = (merge) => ({ merge, bypass: false, close: true, blockers: merge ? [] : ['ci_running'], ignores: [], askFix: false });
const entry = (number, extra = {}) => ({
  number, title: `PR title ${number}`, url: `https://github.com/acme/shop/pull/${number}`, author: 'eduardo', bot: false, draft: false,
  head: `feat-${number}`, base: 'main', state: 'open', runId: null, stack: null, group: 'needYou', next: { key: 'ready' },
  createdAt: '2026-11-20T10:00:00Z', updatedAt: '2026-11-28T10:00:00Z', commits: 1, changedFiles: 1, additions: 1, deletions: 1,
  ci: { status: 'passed', passed: 1, total: 1, failed: [] }, review: { status: 'approved', by: [] }, conflicts: { status: 'none' }, comments: { unanswered: 0 },
  result: { ready: true, blockers: [] }, mergeOptions: OPTS(true), ...extra,
});
const WAITING = { group: 'waiting', next: { key: 'ci' }, ci: { status: 'running', passed: 0, total: 1, failed: [] }, result: { ready: false, blockers: ['CI running'] }, mergeOptions: OPTS(false) };
const project = (groups, extra = {}) => {
  const g = { needYou: [], waiting: [], others: [], ...groups };
  const pulls = [...g.needYou, ...g.waiting, ...g.others];
  return { projectId: 'shop', name: 'Shop', platform: 'github', repo: 'https://github.com/acme/shop', error: null, reason: null, counts: { open: pulls.length, merged: 0, closed: 0 }, pulls, groups: g, nextCursor: null, ...extra };
};

const ANSWER = {
  projects: [project({
    needYou: [entry(1, { runId: 'r1' }), entry(3, { runId: 'r3' })],
    waiting: [entry(5, { runId: 'r5', ...WAITING })],
    others: [entry(9, { author: 'app/dependabot', bot: true, group: 'others' }), entry(10, { group: 'others' })],
  })],
};

// every markup string the page holds that draws the new screen (its inbox, a PR's pane, its empty list or error)
function screen(app) {
  const all = [...app.elements.values(), ...app.created].map((el) => String(el.innerHTML || ''));
  return [...new Set(all.filter((h) => /data-testid="pulls-preview-(entry|details|empty|error)"/.test(h)))].join('\n');
}
const tagsOf = (html, testid) => [...html.matchAll(/<[a-z][^>]*>/gi)].map((m) => ({ tag: m[0], at: m.index })).filter((x) => x.tag.includes(`data-testid="${testid}"`));
const attr = (tag, name) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
const entries = (html) => tagsOf(html, 'pulls-preview-entry').map((e) => Number(attr(e.tag, 'data-number')));
const buttons = (html) => (html.match(/data-testid="(pr-merge|pr-merge-admin|pr-close|pr-ask-fix)"/g) || []).map((s) => s.slice(13, -1));

async function openPulls(answer = ANSWER, { timers } = {}) {
  const app = loadApp({
    api: { listProjects: async () => PROJECTS, listPullRequests: async () => answer, getSettings: async () => SETTINGS, appInfo: async () => APP_INFO },
    storage: { 'craftorio.currentProject': 'shop' },
  });
  await app.boot();
  assert.ok(app.defs.has('pulls'), 'a view registered under the id "pulls" (views/pulls/pulls.js, loaded by index.html)');
  if (timers) {
    const { setTimeout: later } = app.sandbox;
    app.sandbox.setInterval = (fn, ms) => { timers.push(Number(ms)); return 0; };
    app.sandbox.setTimeout = (fn, ms, ...a) => { timers.push(Number(ms)); return later(fn, ms, ...a); };
  }
  app.run("showView('pulls')");
  await app.settle(20);
  return app;
}
const pullsView = async () => {
  const app = loadApp({ api: { listProjects: async () => PROJECTS } });
  await app.boot();
  const v = app.run('window.PullsView');
  assert.ok(v, 'window.PullsView');
  return v;
};
// selects the PR `number` in the inbox (its entry's click: data-pp-act="select", as the screen draws it)
async function select(app, number) {
  await app.click(`#pp-entry-${number}`, { dataset: { ppAct: 'select', number: String(number) }, within: ['#pulls-preview'] });
  await app.settle(20);
}

// ---- the menu ----------------------------------------------------------------------------------

test('#812 menu: the screen is named PRs on GitHub and MRs on GitLab, in Build (#622)', async () => {
  const app = loadApp({ api: { listProjects: async () => PROJECTS } });
  await app.boot();
  const def = app.defs.get('pulls');
  const v = app.run('window.PullsView');
  assert.deepEqual([def?.nav?.area, v?.menuLabel('github'), v?.menuLabel('gitlab')], ['build', 'PRs', 'MRs']);
});

test('#812 menu: its count is the number of pull requests that need the owner', async () => {
  const v = await pullsView();
  assert.deepEqual([v.needYouCount(ANSWER), v.needYouCount({ projects: [project({ waiting: [entry(5, WAITING)] })] })], [2, 0]);
});

// ---- the screen --------------------------------------------------------------------------------

test('#812 #231 the screen reads the header\'s project on open and draws its PRs in the new screen\'s groups', async () => {
  const app = await openPulls();
  const html = screen(app);
  const groups = [...html.matchAll(/<section\b[^>]*class="[^"]*\bpulls-group\b[^"]*"[^>]*data-group="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual([app.callsTo('listPullRequests')[0]?.[0], groups, entries(html)], ['shop', ['needYou', 'waiting', 'others'], [1, 3, 5, 9, 10]]);
});

test('#812 the screen reads again every few minutes, not in a tight loop', async () => {
  const timers = [];
  await openPulls(ANSWER, { timers });
  const minutes = timers.filter((ms) => ms >= 60 * 1000 && ms <= 15 * 60 * 1000);
  assert.equal(minutes.length > 0, true, `a 1 to 15 minute timer, saw ${JSON.stringify(timers)}`);
});

test('#812 #231 a PR no run opened offers Merge and Close and never Ask for a fix', async () => {
  const app = await openPulls();
  await select(app, 10);
  assert.deepEqual([entries(screen(app)).includes(10), buttons(screen(app))], [true, ['pr-merge', 'pr-close']]);
});

// #421: the text of the element `testid` in the markup (its tag to the matching close tag), or null
function elementText(html, testid) {
  const open = tagsOf(html, testid)[0];
  if (!open) return null;
  const name = /^<([a-z][\w-]*)/i.exec(open.tag)[1];
  const re = new RegExp(`<(/?)${name}\\b[^>]*>`, 'gi');
  re.lastIndex = open.at;
  let depth = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return text(html.slice(open.at, m.index + m[0].length));
  }
  return text(html.slice(open.at));
}

test('#421 a person\'s PR Craftorio reviewed shows the review\'s score, threshold, cost and budget (#421)', async () => {
  const review = { status: 'changes_requested', score: 72, threshold: 80, costUsd: 0.4, budgetUsd: 2 };
  const answer = { projects: [project({ needYou: [entry(10, { craftorioReview: review }), entry(11)] })] };
  const app = await openPulls(answer);
  await select(app, 10);
  const shown = elementText(screen(app), 'pull-craftorio-review') ?? '';
  assert.deepEqual(['72', '80', '$0.40', '$2.00'].map((s) => shown.includes(s)), [true, true, true, true], `pull-craftorio-review: ${JSON.stringify(shown)}`);
});

test('#421 a PR without a Craftorio review shows no review block (#421)', async () => {
  const answer = { projects: [project({ needYou: [entry(11)] })] };
  const app = await openPulls(answer);
  await select(app, 11);
  const details = tagsOf(screen(app), 'pulls-preview-details').length;
  assert.deepEqual([details > 0, screen(app).includes('data-testid="pull-craftorio-review"')], [true, false]);
});

test('#812 #231 a project that cannot be read says so with its error', async () => {
  const answer = { projects: [project({}, { error: 'gh: HTTP 404: Could not resolve to a Repository' })] };
  const app = await openPulls(answer);
  const err = tagsOf(screen(app), 'pulls-preview-error')[0];
  const html = screen(app);
  assert.equal(err ? text(html.slice(err.at, err.at + 600)).includes('Could not resolve') : false, true);
});
