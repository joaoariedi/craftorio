// Electron main process of the Playwright E2E suite (#222): features/support/app.js launches
// `electron features/support/electron-main.js` with Playwright's _electron, on a scratch workspace
// it has already seeded. This file only sets what has to happen inside Electron, then loads the
// real app (apps/desktop/host/main.js):
// - the theme Electron reports (CRAFTORIO_E2E_THEME: light | dark), for the visual baselines;
// - a fixed window content size (CRAFTORIO_E2E_SIZE, default 1400x900);
// - the channels that would call a model (Product Owner, Oracle, supervisor chat, analysis) answer
//   with simulated data or previews, as in scripts/screenshot.js;
// - the window stays off-screen, so a run never takes the owner's screen (CRAFTORIO_E2E_SHOW=1
//   shows it, e.g. to watch a scenario); Chromium keeps painting it (no occlusion throttling);
// - the main process's clock starts at CRAFTORIO_E2E_NOW (ms) when set: the visual scenarios
//   render at a fixed instant (#362, features/support/fixed-clock.js);
// - the locale is en-US, so the interface is English until a scenario chooses another (#329);
// - the service's base-health area (packages/engine/service/areas/base-health.js) is kept in
//   global.craftorioE2E.baseHealth when the service loads it, so a step can start the base check a
//   real run's local merge starts (afterBaseMerge): a simulated run never reaches it (#527); with it,
//   global.craftorioE2E.runEventListeners() counts the service's listeners of run:event (#76);
// - the main process's log is recorded from before the app loads (#76): global.craftorioE2E.warnings, each
//   process warning as { name, type, message } (a listener leak is a MaxListenersExceededWarning), and
//   global.craftorioE2E.errors, the text of each console.error (still written), which is how Electron says a
//   channel's handler failed ("Error occurred in handler for '<channel>': …");
// - with CRAFTORIO_E2E_PR_FILE (a file name in the launch's scratch folder, which does not exist
//   before the launch), a run's PR is read from that JSON file on each call, at the service's
//   host.readPrJson: gh's answer, or { fail: message } for a read that fails. Sync then reaches the
//   real backlog:sync, with only its read of the platform's issues replaced by the cached ones, and
//   global.craftorioE2E.backlogSyncs counts the syncs answered (#797). A file of several pull requests
//   ({ pulls: [...] }, #812's PRs screen) answers `gh pr list` with its open ones and `gh pr view <n>` with
//   that one; a merge or close changes only the pull request it names. #227: `gh api` REST reads of a pull's
//   files, commits, reviews, a commit (its files, check runs, status) and a compare are answered from the pull's
//   gh fields (restAnswer below).
// - #228 (the PRs screen's review threads and review): in either file the review threads' query answers the asked
//   pull's reviewThreads and `gh api repos/<o>/<r>/pulls/<n>/files` its e2eFiles; a one-PR file is listed by
//   `gh pr list` as the pull request the threads were last read for (while its state matches). A reply, a
//   resolution (or unresolution), a review (`… pulls/<n>/reviews --input <file>`) and a comment are recorded in
//   prActions ({ action: 'reply' | 'resolve' | 'unresolve' | 'review' | 'comment', number, … }) and change the
//   file; while the pull has e2eWriteError each one is refused with it (exit 1) and nothing is recorded.

const fs = require('fs');
const path = require('path');
const { format } = require('util');
const { app, ipcMain, nativeTheme } = require('electron');
const { shiftClock } = require('./fixed-clock');

// #76: the log's warnings and errors, recorded before anything of the app is loaded
const warnings = [];
const errors = [];
global.craftorioE2E = { ...(global.craftorioE2E || {}), warnings, errors };
process.on('warning', (w) => warnings.push({ name: w.name, type: w.type, message: w.message }));
const writeError = console.error.bind(console);
console.error = (...args) => {
  errors.push(format(...args));
  writeError(...args);
};

if (process.env.CRAFTORIO_E2E_NOW) shiftClock(Number(process.env.CRAFTORIO_E2E_NOW));
// the helpers only: scripts/screenshot.js runs its own capture in an Electron main process otherwise
global.craftorioScreenshotHelpers = true;
const { simulateChannels } = require('../../scripts/screenshot');

const theme = process.env.CRAFTORIO_E2E_THEME;
if (theme) nativeTheme.themeSource = theme;
const [width, height] = String(process.env.CRAFTORIO_E2E_SIZE || '1400x900').split('x').map(Number);
const show = process.env.CRAFTORIO_E2E_SHOW === '1';

// an off-screen or covered window must keep rendering: the steps and the screenshots read it
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
// #849: a machine without a usable GPU (Xvfb on Linux, WSL, a CI runner) has WebGL turned off, so the
// City and the run's 3D view would only say "WebGL is not available". A scenario tagged @webgl
// (CRAFTORIO_E2E_SOFTWARE_WEBGL=1, features/steps/fixtures.js) gets Chromium's software WebGL
// (SwiftShader), only a fallback: where the GPU works, WebGL stays on it, and nothing but WebGL changes
// (compositing and rasterization stay as they were). Not for every scenario: a city drawn in software
// keeps the renderer busy, and a scenario that watches a short simulated run (the City's "Analyzing")
// would miss it.
if (process.env.CRAFTORIO_E2E_SOFTWARE_WEBGL === '1') app.commandLine.appendSwitch('enable-unsafe-swiftshader');
// #329: the scenarios run in English whatever the computer's language (the interface follows it until chosen)
app.commandLine.appendSwitch('lang', 'en-US');

app.on('browser-window-created', (_e, win) => {
  const resize = () => { if (!win.isDestroyed()) { win.setMinimumSize(400, 300); win.setContentSize(width, height); } };
  resize();
  // the constructor sets the app's own minimum (1100 wide) after this event: a narrower window is set again once it returned
  setImmediate(resize);
  if (!show) {
    win.setPosition(-(width + 4000), 0);
    win.setSkipTaskbar(true);
  }
});

const handleIpc = ipcMain.handle.bind(ipcMain);
simulateChannels(ipcMain);

// the base-health area as the service creates it (the service requires the area files by path: the
// cached module's export is the factory it calls)
const baseHealthArea = require.resolve(path.join(__dirname, '..', '..', 'packages', 'engine', 'service', 'areas', 'base-health'));
const makeBaseHealth = require(baseHealthArea);
require.cache[baseHealthArea].exports = (ctx) => {
  const area = makeBaseHealth(ctx);
  global.craftorioE2E = { ...(global.craftorioE2E || {}), baseHealth: area, runEventListeners: () => ctx.events.listenerCount('run:event') };
  return area;
};

// #797: the PR's answers, and a sync that reads them (simulateChannels answers it with backlog:get, which
// reads no PR). The host is completed in place: it has getters to read later (locale). main.js requires
// the service by its package name, which resolves to this same file
if (process.env.CRAFTORIO_E2E_PR_FILE) {
  const engine = path.join(__dirname, '..', '..', 'packages', 'engine');
  const answers = path.resolve(path.dirname(process.env.CRAFTORIO_WORKSPACE), process.env.CRAFTORIO_E2E_PR_FILE);
  const readAnswer = () => JSON.parse(fs.readFileSync(answers, 'utf8'));
  let threadsOf = null; // #811: the PR number the review threads were last read for
  let threadsRepo = null; // #228: the `<owner>/<name>` they were read in (the simulated run's PR: acme/app)
  // #810: the repository's permissions (bypass only with the file's viewerCanBypass) and the signed-in account
  const readPrJson = async (cli, args = []) => {
    const answer = readAnswer();
    if (answer.fail) throw new Error(answer.fail);
    // #230: a GitLab project's reads (glab), answered in GitLab's vocabulary from the same file
    if (cli === 'glab') return glabAnswer(answer, args);
    if (args[0] === 'api' && args.includes('user')) return { login: 'e2e-owner' };
    // #811: the review threads' query (the file's reviewThreads) and each author's access (e2ePermissions, read when absent)
    // (the PR file has no number: the reply records the one the threads were last read for, `-F n=<number>`)
    const asked = args[0] === 'api' && args[1] === 'graphql' && args.map((a) => /^n=(\d+)$/.exec(a)).find(Boolean);
    if (asked) threadsOf = Number(asked[1]);
    // #228: and its repository (`-f owner=<o> -f name=<n>`): the run's PR, whatever the project's remote
    const field = (name) => args.map((a) => new RegExp(`^${name}=(.+)$`).exec(a)).find(Boolean)?.[1];
    if (asked && field('owner') && field('name')) threadsRepo = `${field('owner')}/${field('name')}`;
    if (args[0] === 'api' && args[1] === 'graphql' && args.some((a) => /reviewThreads/.test(a))) {
      const pull = pullOf(answer, asked ? Number(asked[1]) : threadsOf);
      if (pull.e2eReadError) throw new Error(pull.e2eReadError);
      return { data: { repository: { pullRequest: { reviewThreads: { nodes: pull.reviewThreads || [] } } } } };
    }
    // #228: a one-PR file's changed files with their patch (the REST answer; a file of several PRs: #227's restAnswer)
    const files = !Array.isArray(answer.pulls) && args[0] === 'api' && args.map((a) => /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)\/files(\?.*)?$/.exec(a)).find(Boolean);
    if (files) {
      const pull = pullOf(answer, Number(files[1]));
      if (pull.e2eReadError) throw new Error(pull.e2eReadError);
      return pull.e2eFiles || [];
    }
    // #228: a one-PR file listed as the pull request the threads were last read for, in their repository (its
    // URL is the run's PR's, which names the run in the list and the detail), else in the --repo asked
    if (!Array.isArray(answer.pulls) && args[0] === 'pr' && args[1] === 'list') {
      if (!threadsOf) return [];
      const repo = threadsRepo || flag(args, '--repo') || '';
      const url = /^https?:/.test(repo) ? `${repo}/pull/${threadsOf}` : `https://${repo.includes('/') && repo.split('/').length > 2 ? repo : `github.com/${repo}`}/pull/${threadsOf}`;
      return pullsListed([{ title: `Pull request #${threadsOf}`, url, ...answer, number: threadsOf }], args);
    }
    const access = args[0] === 'api' && args.map((a) => /^repos\/[^/]+\/[^/]+\/collaborators\/([^/]+)\/permission$/.exec(a)).find(Boolean);
    if (access) return { permission: answer.e2ePermissions?.[access[1]] || 'read' };
    if (args[0] === 'api' && args.some((a) => /^repos\/[^/]+\/[^/]+$/.test(a))) return { permissions: { push: true, admin: answer.viewerCanBypass === true } };
    // #812: a file of several pull requests ({ pulls: [...] }): `gh pr list` answers the open ones, `gh pr view <n|url>` that one
    if (Array.isArray(answer.pulls)) {
      if (args[0] === 'pr' && args[1] === 'list') return pullsListed(answer.pulls, args);
      // #227: the REST reads of a pull's files, commits and reviews (features/steps/pulls.steps.js changesOf)
      const rest = args[0] === 'api' && args.map((a) => /(?:^|\/)repos\/[^/]+\/[^/]+\/((?:pulls|commits|compare)\/[^?]+)/.exec(String(a))).find(Boolean);
      if (rest) return restAnswer(answer.pulls, rest[1]);
      if (args[0] === 'pr' && args[1] === 'view') {
        const pull = answer.pulls.find((p) => p.number === pullNumber(args[2])) || {};
        // #226: a PR that cannot be read (deleted, no access): its view fails with the file's e2eReadError, the list still shows it
        if (pull.e2eReadError) throw new Error(pull.e2eReadError);
        return pull;
      }
    }
    return answer;
  };
  // #225: `gh pr list` as gh answers it: by --state (none / open the OPEN ones, merged the MERGED ones, closed the
  // CLOSED and MERGED ones, all every one) and --search (its words without a qualifier, in the title)
  const flag = (args, name) => { const at = args.indexOf(name); return at < 0 ? null : String(args[at + 1] ?? ''); };
  const pullsListed = (pulls, args) => {
    const state = (flag(args, '--state') || 'open').toLowerCase();
    const shown = { open: ['OPEN'], merged: ['MERGED'], closed: ['CLOSED', 'MERGED'], all: ['OPEN', 'MERGED', 'CLOSED'] }[state] || ['OPEN'];
    const words = String(flag(args, '--search') || '').split(/\s+/).filter((w) => w && !w.includes(':')).map((w) => w.toLowerCase());
    return pulls.filter((p) => shown.includes(p.state) && words.every((w) => String(p.title || '').toLowerCase().includes(w)));
  };
  // #227: GitHub's REST answers from a pull's gh fields: pulls/<n>/files (its e2eFiles: filename, status, additions,
  // deletions, patch), pulls/<n>/commits, pulls/<n>/reviews (commit_id), commits/<sha> (its e2eFiles),
  // commits/<sha>/check-runs and /status (its e2eCi), compare/<base>...<head> (the commits after base, their files)
  const restCommit = (c) => ({
    sha: c.oid,
    commit: { message: c.messageHeadline, author: { name: c.authors?.[0]?.name, date: c.authoredDate }, committer: { name: c.authors?.[0]?.name, date: c.committedDate } },
    author: { login: c.authors?.[0]?.login },
  });
  const CI_STATE = { SUCCESS: 'success', FAILURE: 'failure', PENDING: 'pending' };
  const restAnswer = (pulls, route) => {
    const notFound = () => { throw new Error(`HTTP 404: Not Found (${route})`); };
    const sameSha = (a, b) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));
    const commitOf = (sha) => pulls.flatMap((p) => p.commits || []).find((c) => sameSha(c.oid, sha));
    let m = /^pulls\/(\d+)\/(files|commits|reviews)\/?$/.exec(route);
    if (m) {
      const pull = pulls.find((p) => p.number === Number(m[1])) || notFound();
      if (pull.e2eReadError) throw new Error(pull.e2eReadError);
      if (m[2] === 'files') return pull.e2eFiles || [];
      if (m[2] === 'commits') return (pull.commits || []).map(restCommit);
      return (pull.reviews || []).map((r) => ({ id: r.id, user: { login: r.author?.login }, state: r.state, body: r.body || '', submitted_at: r.submittedAt, commit_id: r.commit?.oid || null }));
    }
    m = /^commits\/([^/]+)(?:\/(check-runs|status))?\/?$/.exec(route);
    if (m) {
      const c = commitOf(m[1]) || notFound();
      const ci = c.e2eCi || 'SUCCESS';
      if (m[2] === 'check-runs') return { total_count: 1, check_runs: [{ name: 'CI', status: ci === 'PENDING' ? 'in_progress' : 'completed', conclusion: ci === 'PENDING' ? null : ci.toLowerCase() }] };
      if (m[2] === 'status') return { state: CI_STATE[ci] || 'success', statuses: [{ context: 'CI', state: CI_STATE[ci] || 'success' }] };
      return { ...restCommit(c), files: c.e2eFiles || [] };
    }
    m = /^compare\/([^.]+)\.\.\.?([^/]+)\/?$/.exec(route);
    if (m) {
      const pull = pulls.find((p) => (p.commits || []).some((c) => sameSha(c.oid, m[2]))) || notFound();
      const list = pull.commits;
      const from = list.findIndex((c) => sameSha(c.oid, m[1]));
      const to = list.findIndex((c) => sameSha(c.oid, m[2]));
      const after = list.slice(from + 1, to + 1);
      const files = new Map();
      for (const c of after) {
        for (const f of c.e2eFiles || []) {
          const was = files.get(f.filename);
          files.set(f.filename, was ? { ...was, additions: was.additions + f.additions, deletions: was.deletions + f.deletions, changes: was.changes + f.changes, patch: `${was.patch}\n${f.patch}` } : f);
        }
      }
      return { status: 'ahead', ahead_by: after.length, total_commits: after.length, commits: after.map(restCommit), files: [...files.values()] };
    }
    return notFound();
  };
  // #230: glab's answers from the PR file's gh fields (the feature's comment): `mr list` by its state flag, `mr view`,
  // and `api projects/<id>/…` (an MR's diffs, commits, discussions, approvals and reviewers; a commit, its diff and
  // pipeline; a member's access), `api user`
  const MR_STATES = { OPEN: 'opened', MERGED: 'merged', CLOSED: 'closed' };
  const PIPELINE = { SUCCESS: 'success', FAILURE: 'failed', PENDING: 'running' };
  const glUser = (a) => (a?.login ? { username: String(a.login).replace(/^app\//, ''), bot: !!a.is_bot } : null);
  const mrOf = (p) => ({
    iid: p.number,
    project_id: 4242,
    title: p.title,
    web_url: p.url,
    state: MR_STATES[p.state] || 'opened',
    draft: !!p.isDraft,
    author: glUser(p.author),
    source_branch: p.headRefName,
    target_branch: p.baseRefName,
    description: p.body || '',
    labels: (p.labels || []).map((l) => l.name),
    created_at: p.createdAt || null,
    merged_by: glUser(p.mergedBy),
    merged_at: p.mergedAt || null,
    closed_at: p.closedAt || null,
    detailed_merge_status: p.state === 'OPEN' ? 'mergeable' : 'not_open',
    sha: (p.commits || []).at(-1)?.oid || null,
    reviewers: (p.reviewRequests || []).map((r) => ({ username: r.login })),
  });
  const glDiff = (f) => ({
    new_path: f.filename, old_path: f.filename, new_file: f.status === 'added', deleted_file: f.status === 'removed', renamed_file: f.status === 'renamed', diff: f.patch || '',
  });
  const glCommit = (c) => ({
    id: c.oid, short_id: String(c.oid).slice(0, 8), title: c.messageHeadline, author_name: c.authors?.[0]?.name, authored_date: c.authoredDate, committed_date: c.committedDate,
  });
  // a person's latest review per login (gh's reviews, oldest first)
  const latestByLogin = (p) => {
    const out = new Map();
    for (const r of p.reviews || []) if (r.author?.login) out.set(r.author.login, r.state);
    return out;
  };
  const discussionsOf = (p) => [
    ...(p.reviewThreads || []).map((t) => ({
      id: t.id,
      individual_note: false,
      notes: (t.comments?.nodes || []).map((c) => ({
        id: c.databaseId || c.id, author: { username: c.author?.login }, body: c.body, created_at: c.createdAt, system: false, resolvable: true, resolved: !!t.isResolved, position: { new_path: t.path, new_line: t.line },
      })),
    })),
    ...(p.comments || []).map((c, i) => ({
      id: `note_${p.number}_${i}`, individual_note: true, notes: [{ id: i + 1, author: { username: c.author?.login }, body: c.body, created_at: c.createdAt, system: false, resolvable: false }],
    })),
  ];
  const glabAnswer = (answer, args) => {
    const pulls = Array.isArray(answer.pulls) ? answer.pulls : [answer];
    if (args[0] === 'mr' && args[1] === 'list') {
      const state = args.includes('--all') ? null : args.includes('--merged') ? 'MERGED' : args.includes('--closed') ? 'CLOSED' : 'OPEN';
      return pulls.filter((p) => !state || p.state === state).map(mrOf);
    }
    if (args[0] === 'mr' && args[1] === 'view') {
      const pull = pulls.find((p) => p.number === pullNumber(args[2])) || {};
      if (pull.e2eReadError) throw new Error(pull.e2eReadError);
      return mrOf(pull);
    }
    // #230 pipelines: the scenarios' MRs have no pipeline jobs (no Checks rows on GitLab in E2E)
    if (args[0] === 'ci') return [];
    if (args[0] !== 'api') return answer;
    if (args.includes('user')) return { username: 'e2e-owner' };
    const route = String(args.find((a) => /^projects\//.test(String(a))) || '').replace(/^projects\/[^/]+\//, '');
    const [where, query = ''] = route.split('?');
    if (/(^|&)page=([2-9]|\d\d)/.test(query)) return [];
    const notFound = () => { throw new Error(`HTTP 404: Not Found (${where})`); };
    let m = /^members\/all\/[^/]+$/.exec(where);
    if (m) return { access_level: 30 };
    if (/^merge_requests\/\d+\/pipelines$|^pipelines(\/\d+\/jobs)?$/.test(where)) return [];
    if (/^jobs\/\d+(\/trace)?$/.test(where)) notFound();
    m = /^merge_requests\/(\d+)\/(diffs|changes|commits|discussions|approvals|reviewers)$/.exec(where);
    if (m) {
      const pull = pulls.find((p) => p.number === Number(m[1])) || notFound();
      if (pull.e2eReadError) throw new Error(pull.e2eReadError);
      if (m[2] === 'diffs') return (pull.e2eFiles || []).map(glDiff);
      if (m[2] === 'changes') return { ...mrOf(pull), changes: (pull.e2eFiles || []).map(glDiff) };
      if (m[2] === 'commits') return [...(pull.commits || [])].reverse().map(glCommit);
      if (m[2] === 'discussions') return discussionsOf(pull);
      const latest = latestByLogin(pull);
      if (m[2] === 'approvals') return { approved: true, approvals_left: 0, approved_by: [...latest].filter(([, s]) => s === 'APPROVED').map(([username]) => ({ user: { username } })) };
      return [...latest].map(([username, s]) => ({ user: { username }, state: s === 'CHANGES_REQUESTED' ? 'requested_changes' : s === 'APPROVED' ? 'approved' : 'unreviewed' }));
    }
    m = /^repository\/commits\/([^/]+)(\/diff)?$/.exec(where);
    if (m) {
      const c = pulls.flatMap((p) => p.commits || []).find((x) => x.oid === m[1] || String(x.oid).startsWith(m[1])) || notFound();
      if (m[2]) return (c.e2eFiles || []).map(glDiff);
      return { ...glCommit(c), last_pipeline: { status: PIPELINE[c.e2eCi || 'SUCCESS'] || 'success' } };
    }
    return answer;
  };
  // #812: a PR named by its number or its URL (…/pull/<n>)
  const pullNumber = (ref) => Number((/(\d+)\/?$/.exec(String(ref || '')) || [])[1]);
  // #810: a merge or close from the app, recorded in prActions; a merge rewrites the PR file to MERGED unless it
  // has `merge_fail` (then the platform refuses it with that message), a close to CLOSED
  const writeAnswer = (answer) => {
    const tmp = `${answers}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(answer));
    fs.renameSync(tmp, answers);
  };
  // #228: the pull request `number` of the file (a one-PR file is that one), and the file with it changed
  const pullOf = (answer, number) => (Array.isArray(answer.pulls) ? answer.pulls.find((p) => p.number === number) || {} : answer);
  const withPull = (answer, number, fn) => (Array.isArray(answer.pulls) ? { ...answer, pulls: answer.pulls.map((p) => (p.number === number ? fn(p) : p)) } : fn(answer));
  // the pull holding a review thread → its number (a one-PR file: the one the threads were last read for)
  const threadPull = (answer, thread) => (Array.isArray(answer.pulls)
    ? answer.pulls.find((p) => (p.reviewThreads || []).some((t) => t.id === thread))?.number ?? null
    : Number(answer.number) || threadsOf);
  const argOf = (args, name) => args.map((a) => new RegExp(`^${name}=([\\s\\S]*)$`).exec(a)).find(Boolean)?.[1];
  // #811: a reply on a review thread (run-pr.js replyToFixed: `gh api graphql … -f thread=<id>`), recorded and added
  // to the thread in the file, the thread left unresolved (resolving it is the reviewer's). #228: a resolution
  // (resolveReviewThread / unresolveReviewThread) sets the thread's isResolved; e2eWriteError refuses either
  const onThread = (args) => {
    const thread = argOf(args, 'thread');
    const body = argOf(args, 'body') || '';
    const query = argOf(args, 'query') || '';
    const answer = readAnswer();
    const number = threadPull(answer, thread);
    const pull = pullOf(answer, number);
    if (pull.e2eWriteError) return { exit_code: 1, output: pull.e2eWriteError };
    const resolve = /\b(un)?resolveReviewThread\b/.exec(query);
    const action = resolve ? (resolve[1] ? 'unresolve' : 'resolve') : 'reply';
    global.craftorioE2E.prActions.push({ action, number, thread });
    const change = (t) => (resolve ? { ...t, isResolved: !resolve[1] } : {
      ...t, comments: { nodes: [...(t.comments?.nodes || []), { id: `${thread}_reply_${(t.comments?.nodes || []).length}`, author: { login: 'e2e-owner' }, body, createdAt: new Date().toISOString() }] },
    });
    writeAnswer(withPull(answer, number, (p) => ({ ...p, reviewThreads: (p.reviewThreads || []).map((t) => (t.id !== thread ? t : change(t))) })));
    return { exit_code: 0, output: '{}' };
  };
  // #228: a review (`gh api repos/<o>/<r>/pulls/<n>/reviews --input <file>`) or a comment (`… issues/<n>/comments`)
  const onPullWrite = (args, [, kind, n]) => {
    const number = Number(n);
    const pull = pullOf(readAnswer(), number);
    if (pull.e2eWriteError) return { exit_code: 1, output: pull.e2eWriteError };
    if (kind === 'issues') {
      global.craftorioE2E.prActions.push({ action: 'comment', number, body: argOf(args, 'body') || '' });
      return { exit_code: 0, output: '{}' };
    }
    const at = args.indexOf('--input');
    let review = {};
    try { review = JSON.parse(fs.readFileSync(args[at + 1], 'utf8')); } catch { review = {}; }
    const comments = (review.comments || []).map(({ path: file, line, body }) => ({ path: file, line, body }));
    global.craftorioE2E.prActions.push({ action: 'review', number, event: review.event, comments });
    return { exit_code: 0, output: '{}' };
  };
  // #229: a pull's checks (statusCheckRollup, each a GitHub Actions job: …/actions/runs/<run>/job/<job>, databaseId <job>)
  const pullsOf = (answer) => (Array.isArray(answer.pulls) ? answer.pulls : [answer]);
  const jobOf = (c) => Number(c.databaseId) || Number((/\/job\/(\d+)/.exec(String(c.detailsUrl || '')) || [])[1]);
  const runOfCheck = (c) => Number((/\/actions\/runs\/(\d+)\//.exec(String(c.detailsUrl || '')) || [])[1]);
  // #229: `gh run view <run> --job <job> --log[-failed]` answers that check's e2eLog; `gh run rerun <run> --failed`
  // records { action: 'rerun', number, check } per failed check of that run and queues it again in the file
  const onRunCommand = (args) => {
    const answer = readAnswer();
    const numberOf = (p) => (Array.isArray(answer.pulls) ? p.number : Number(answer.number) || null);
    if (args[1] === 'view') {
      const job = Number(flag(args, '--job'));
      const check = pullsOf(answer).flatMap((p) => p.statusCheckRollup || []).find((c) => jobOf(c) === job);
      return check?.e2eLog ? { exit_code: 0, output: check.e2eLog } : { exit_code: 1, output: `HTTP 404: Not Found (job ${job})` };
    }
    const run = Number(args.slice(2).find((a) => /^\d+$/.test(String(a))));
    const pull = pullsOf(answer).find((p) => (p.statusCheckRollup || []).some((c) => runOfCheck(c) === run));
    if (!pull) return { exit_code: 1, output: `HTTP 404: Not Found (run ${run})` };
    if (pull.e2eWriteError) return { exit_code: 1, output: pull.e2eWriteError };
    const failed = (c) => runOfCheck(c) === run && ['FAILURE', 'CANCELLED', 'TIMED_OUT'].includes(String(c.conclusion || '').toUpperCase());
    for (const c of pull.statusCheckRollup.filter(failed)) global.craftorioE2E.prActions.push({ action: 'rerun', number: numberOf(pull), check: c.name });
    const queued = (p) => ({ ...p, statusCheckRollup: p.statusCheckRollup.map((c) => (failed(c) ? { ...c, status: 'QUEUED', conclusion: null, completedAt: null } : c)) });
    writeAnswer(Array.isArray(answer.pulls) ? withPull(answer, pull.number, queued) : queued(answer));
    return { exit_code: 0, output: '' };
  };
  const runPrCommand = async (_cmd, args = []) => {
    if (args[0] === 'api' && args[1] === 'graphql' && args.some((a) => /^thread=/.test(a))) return onThread(args);
    if (args[0] === 'run' && (args[1] === 'view' || args[1] === 'rerun')) return onRunCommand(args);
    const pullWrite = args[0] === 'api' && args.map((a) => /^repos\/[^/]+\/[^/]+\/(pulls|issues)\/(\d+)\/(reviews|comments)$/.exec(a)).find(Boolean);
    if (pullWrite) return onPullWrite(args, pullWrite);
    const action = args[1];
    const number = pullNumber(args[2]);
    global.craftorioE2E.prActions.push(action === 'merge'
      ? { action, number, method: args.includes('--squash') ? 'squash' : args.includes('--rebase') ? 'rebase' : 'merge', admin: args.includes('--admin') }
      : { action, number });
    const answer = readAnswer();
    if (action === 'merge' && answer.merge_fail) return { exit_code: 1, output: answer.merge_fail };
    // #812: in a file of several pull requests, only the one named changes state
    if (Array.isArray(answer.pulls)) {
      const state = action === 'merge' ? { state: 'MERGED', mergeStateStatus: 'UNKNOWN', mergeCommit: { oid: 'e2e812merge0commit' } } : action === 'close' ? { state: 'CLOSED' } : null;
      if (state) writeAnswer({ ...answer, pulls: answer.pulls.map((p) => (p.number === number ? { ...p, ...state } : p)) });
      return { exit_code: 0, output: '' };
    }
    if (action === 'merge') writeAnswer({ ...answer, state: 'MERGED', mergeStateStatus: 'UNKNOWN', mergeCommit: { oid: 'e2e810merge0commit' } });
    else if (action === 'close') writeAnswer({ ...answer, state: 'CLOSED' });
    return { exit_code: 0, output: '' };
  };
  const serviceFile = require.resolve(path.join(engine, 'service'));
  const service = require(serviceFile);
  require.cache[serviceFile].exports = {
    ...service,
    createService: (options) => service.createService({ ...options, host: Object.assign(options.host, { readPrJson, runPrCommand }) }),
  };
  const backlog = require(path.join(engine, 'domains', 'backlog', 'backlog'));
  backlog.syncBacklog = async ({ dir, project }) => backlog.readBacklog(dir, project.id);
  global.craftorioE2E = { ...(global.craftorioE2E || {}), backlogSyncs: 0, prActions: [] };
  const simulated = ipcMain.handle;
  ipcMain.handle = (channel, fn) => {
    if (channel !== 'backlog:sync') return simulated(channel, fn);
    return handleIpc(channel, async (e, arg) => {
      try { return await fn(e, arg); } finally { global.craftorioE2E.backlogSyncs += 1; }
    });
  };
}

// Windows reads appData from the user's profile, which features/support/app.js moved to the scratch home
// (USERPROFILE); without this the host's app.getPath('appData'/'userData') throws (as scripts/screenshot.js, #428)
if (process.platform === 'win32' && process.env.APPDATA) app.setPath('appData', process.env.APPDATA);
require(path.join(__dirname, '..', '..', 'apps', 'desktop', 'host', 'main'));
