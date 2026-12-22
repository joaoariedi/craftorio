// @ts-check
// Service area: Craftorio reviews the pull requests people open (#421; the rules: engine/pr-review.js). A project with
// `pr_review.enabled` (project-manifest.js projectPrReview: Project Settings, else .craftorio/project.yaml) has its
// open PRs read every POLL_MS (run-pr.js listPulls: the run that opened each one, its author's bot flag, its head
// commit), driven by one unref'd timer (TICK_MS), like the platform triggers (areas/triggers.js). Each new head commit
// of a person's open PR (reviewStarts: never a factory run's, a bot's, a draft or a closed one; never once per poll)
// starts workflows/pr-review.yaml through the normal start (ctx.startWorkflowRun: budgets, occupancy slots, the memory
// guard), with the project's threshold and budget (the run's cost limit, checked between steps), the PR's title,
// description and changed files (pulls.js prReviewFacts), and the issue the PR links: its URL, its synced text and
// reviewPlan's `ui` (UI files changed: the UI review runs) with its design frames, the linked ones downloaded into the
// run's evidence/mockups/ for the UI Reviewer. A claim per PR and head (triggers.js claimEvent), with the state read
// again once claimed, keeps two apps from starting it twice. When the run ends, the code review's score and notes (and
// the UI review's notes) are posted on the PR (areas/pulls.js postPrReview: a GitHub review, or GitLab discussions +
// approval) with the PR template's gaps (templateFindings); the status follows only once it is posted (`commented`
// when the platform took it only as a comment), a failed post is tried again on the next ticks (on GitLab only the
// part not posted yet: `pending`), `failed` after POST_ATTEMPTS. A PR whose files cannot be read waits for the next
// poll. It never merges, never pushes, never answers a gate.
// The state, per project, is <workspace>/backlog/pr-review/<id>.json: { memory: { <url>: head reviewed },
// reviews: { <url>: { status: running | approved | changes_requested | commented | failed, score, threshold, costUsd,
// budgetUsd, runId, head, body, files, folders, posted, attempts, event?, pending?, error? } } }; prReviewOf(url) gives
// the PRs screen its record
// (run-pr.js listPulls reviewOf).
// Under CRAFTORIO_SIMULATION_ONLY=1 the platform is never read nor written: nothing polls.

const fs = require('fs');
const path = require('path');
const projects = require('../../domains/project/projects');
const { projectPrReview } = require('../../domains/project/project-manifest');
const backlog = require('../../domains/backlog/backlog');
const runPr = require('../../domains/run/run-pr');
const runs = require('../../domains/run/runs');
const triggers = require('../../domains/triggers');
const prReview = require('../../engine/pr-review');
const simulation = require('../../engine/simulation');
const { withProjectDefaults } = require('../seed-runs');
const { timedAs } = require('../../engine/blocking');
const { platformOrDefault } = require('@craftorio/shared/platforms');

const TICK_MS = 60 * 1000;
const POLL_MS = 5 * 60 * 1000;
const CACHE_MS = 10 * 1000;
const FILE = 'pr-review.yaml';
const POST_ATTEMPTS = 3;
const FRAME_TIMEOUT_MS = 20 * 1000;
const FRAME_MAX_BYTES = 10 * 1024 * 1024;

module.exports = (ctx) => {
  const stateDir = () => path.join(ctx.ws.backlog, 'pr-review');
  const plain = (projectId) => path.basename(String(projectId));
  const stateFile = (projectId) => path.join(stateDir(), `${plain(projectId)}.json`);

  function readState(projectId) {
    try {
      const s = JSON.parse(fs.readFileSync(stateFile(projectId), 'utf8'));
      return { memory: s.memory && typeof s.memory === 'object' ? s.memory : {}, reviews: s.reviews && typeof s.reviews === 'object' ? s.reviews : {} };
    } catch { return { memory: {}, reviews: {} }; }
  }
  function writeState(projectId, state) {
    fs.mkdirSync(stateDir(), { recursive: true });
    const file = stateFile(projectId);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, file);
    index = null; // prReviewOf reads it again
  }

  // the issue the PR links (its first "Closes #n" or bare "#n", in its title or its description, as templateFindings
  // reads it) → { url (the platform's issue URL in the project's repository), body (the synced backlog's text: its
  // design frames) }; empty when none
  function linkedIssue(project, title, body) {
    const text = `${String(title || '')}\n${String(body || '')}`;
    const n = backlog.referencedIssues({ title: text, body: text })[0];
    if (n == null || !project.repo) return { url: '', body: '' };
    const base = String(project.repo).replace(/\.git$/i, '').replace(/\/+$/, '');
    let issueBody = '';
    try {
      const issue = (backlog.readBacklog(ctx.ws.backlog, project.id)?.issues || []).find((i) => !i.local && Number(i.number) === Number(n));
      issueBody = String(issue?.body || '');
    } catch { /* no synced backlog: the frames stay unknown */ }
    return { url: platformOrDefault(backlog.platformOf(project)).issueUrl(base, n), body: issueBody };
  }

  // the issue's frames given by a link, downloaded into the run's evidence/mockups/ (the UI Reviewer reads files, it
  // has no web); a repository path is read in the worktree; a frame that cannot be downloaded keeps its link
  async function downloadFrames(runDir, mockups) {
    if (!runDir || typeof fetch !== 'function') return;
    const dir = path.join(runDir, 'evidence', 'mockups');
    for (const m of mockups) {
      if (!/^https?:\/\//i.test(m.ref)) continue;
      try {
        const res = await fetch(m.ref, { signal: AbortSignal.timeout(FRAME_TIMEOUT_MS) });
        const data = res.ok ? Buffer.from(await res.arrayBuffer()) : null;
        if (!data || data.length > FRAME_MAX_BYTES) continue;
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, path.basename(m.file)), data);
      } catch (e) {
        console.error(`[pr-review] the frame ${m.ref} could not be downloaded: ${e.message}`);
      }
    }
  }

  // `pull`: the listed PR (its title, its base branch: parsePull)
  async function startReview(project, settings, start, pull) {
    if (ctx.budgetBlock({}, 0)) return null;
    if (ctx.slotProblem({ mock: false, projectId: project.id })) return null;
    const facts = await ctx.prReviewFacts({ projectId: project.id, url: start.url }).catch(() => ({ files: [], body: '' }));
    // the PR's files unread: no review without them (the template check and the UI plan need them), the next poll
    // tries again
    if (!facts.files.length) {
      console.error(`[pr-review] ${project.id}: the files of ${start.url} cannot be read: the review waits for the next poll.`);
      return null;
    }
    const body = facts.body || '';
    const issue = linkedIssue(project, pull?.title, body);
    const notices = [{ level: 'info', message: `Started by the PR review (#421): ${start.url} at ${String(start.head).slice(0, 12)}.` }];
    // the project's parameters first (its ui_folders), the review's own inputs win (its threshold and budget are the
    // project's pr_review)
    const defaults = withProjectDefaults(ctx, { file: FILE, inputs: {}, projectId: project.id, notices });
    const folders = Array.isArray(defaults.ui_folders) ? defaults.ui_folders : [];
    const plan = prReview.reviewPlan({ files: facts.files, issueBody: issue.body, folders });
    const typed = {
      repo_path: project.folder, pr_url: start.url, head_sha: start.head, issue: issue.url, issue_body: issue.body,
      pr_title: String(pull?.title || ''), pr_body: body, changed_files: facts.files.join('\n'), ui: plan.ui,
      threshold: settings.threshold, budget_usd: settings.budget_usd, git_platform: platformOrDefault(backlog.platformOf(project)).short,
      ...(pull?.base ? { base_branch: String(pull.base) } : {}),
    };
    const started = await ctx.startWorkflowRun({ file: FILE, inputs: { ...defaults, ...typed }, mock: false, projectId: project.id, notices });
    if (!started) return null;
    if (started.runDir) {
      runPr.writeTrigger(started.runDir, { kind: 'pr_review', id: `${start.number}@${start.head}`, url: start.url });
      // the code review runs first (minutes): the frames are in place before the UI review starts
      if (plan.ui) await downloadFrames(started.runDir, plan.mockups);
    }
    return { runId: String(started.runId), body, files: facts.files, folders };
  }

  async function pollProject(project) {
    const settings = projectPrReview(project);
    if (!settings.enabled) return;
    const [listed] = await runPr.listPulls([project], { runs: runs.listRuns(ctx.ws.runs), withCounts: false });
    if (listed?.error || !listed?.pulls?.length) return;
    const state = readState(project.id);
    const { starts } = prReview.reviewStarts({ settings, pulls: listed.pulls, memory: state.memory });
    for (const s of starts) {
      const release = triggers.claimEvent(stateDir(), plain(project.id), `${s.number}-${s.head}`);
      if (!release) continue;
      try {
        // another app may have started (and released) this head since the state was read
        if (readState(project.id).memory[s.url] === s.head) continue;
        const started = await startReview(project, settings, s, listed.pulls.find((p) => p.url === s.url));
        // a start held (budget, a busy slot) stays unreviewed: the next poll tries again
        if (!started) continue;
        const now = readState(project.id);
        now.memory[s.url] = s.head;
        now.reviews[s.url] = {
          status: 'running', score: null, threshold: settings.threshold, costUsd: 0, budgetUsd: settings.budget_usd, runId: started.runId,
          head: s.head, body: started.body, files: started.files, folders: started.folders, posted: false, attempts: 0,
        };
        writeState(project.id, now);
      } catch (e) {
        console.error(`[pr-review] ${project.id}: the review of ${s.url} could not start: ${e.message}`);
      } finally {
        release();
      }
    }
  }

  // the run's end and the outputs of its review steps; null while it runs
  function endOf(runId) {
    let events = [];
    try { events = runs.runEvents(ctx.runFolder(runId)); } catch { return null; }
    const end = events.find((e) => e.type === 'workflow.finished');
    if (!end) return null;
    const output = (id) => [...events].reverse().find((e) => e.type === 'step.finished' && e.step_id === id && !e.error)?.output || null;
    let costUsd = 0;
    try { costUsd = Number(runs.readRun(ctx.ws.runs, runId)?.costUsd) || 0; } catch { /* unknown: 0 */ }
    return { status: end.status || 'finished', code: output('code_review'), ui: output('ui_review'), costUsd };
  }

  // posts the reviews of the runs that ended, once each: the status (approved / changes_requested) is written only
  // once the PR shows the review; a failed post is tried again on the next ticks, `failed` after POST_ATTEMPTS
  async function postEnded(project) {
    const state = readState(project.id);
    let changed = false;
    for (const [url, r] of Object.entries(state.reviews)) {
      if (r.status !== 'running' || !r.runId) continue;
      const end = endOf(r.runId);
      if (!end) continue;
      changed = true;
      r.costUsd = end.costUsd;
      if (!end.code || typeof end.code.score !== 'number') { r.status = 'failed'; continue; }
      r.score = end.code.score;
      const { event, error } = await postOne(project, url, r, end);
      if (r.posted) {
        delete r.pending;
        r.event = event || null;
        // what the PR shows: a review the platform took only as a comment (approving one's own PR) says so
        r.status = event === 'COMMENT' ? 'commented'
          : prReview.reviewEvent({ score: r.score, threshold: r.threshold }) === 'approve' ? 'approved' : 'changes_requested';
        continue;
      }
      r.attempts = (Number(r.attempts) || 0) + 1;
      console.error(`[pr-review] ${project.id}: posting the review on ${url} failed (attempt ${r.attempts}): ${error}`);
      if (r.attempts >= POST_ATTEMPTS) { r.status = 'failed'; r.error = error; }
    }
    if (changed) writeState(project.id, state);
  }

  // one ended run's review posted on its PR (record `r`: posted, pending) → { event (what the PR shows), error }
  async function postOne(project, url, r, end) {
    const notes = [...[].concat(end.code.notes || []), ...[].concat(end.ui?.notes || [])];
    // the PR's files as the platform lists them (the model's own list only for an older or empty record)
    const files = Array.isArray(r.files) && r.files.length ? r.files : [].concat(end.code.files || []);
    const findings = prReview.templateFindings({ body: r.body, files, folders: r.folders || [] });
    const summary = [end.code.summary, end.ui?.summary ? `UI review: ${end.ui.summary}` : null].filter(Boolean).join('\n\n');
    const review = { head: r.head, score: r.score, threshold: r.threshold, summary, notes, findings, ...(r.pending ? { pending: r.pending } : {}) };
    try {
      const res = await ctx.postPrReview({ projectId: project.id, url, review });
      r.posted = !!res?.ok;
      // GitLab: the discussions and the approval are posted, only the note is left for the next attempt
      if (res?.pending) r.pending = res.pending;
      return { event: String(res?.event || ''), error: res?.ok ? '' : String(res?.error || 'unknown error') };
    } catch (e) {
      return { event: '', error: String(e?.message || e) };
    }
  }

  const nextAt = new Map(); // projectId -> when it polls next
  let timer = null;
  let busy = false;

  async function tick() {
    if (busy || simulation.simulationOnly()) return;
    busy = true;
    try {
      for (const project of projects.listProjects(ctx.ws.projects)) {
        if (project.error) continue;
        try {
          await postEnded(project);
          if (Date.now() < (nextAt.get(project.id) || 0)) continue;
          nextAt.set(project.id, Date.now() + POLL_MS);
          await pollProject(project);
        } catch (e) {
          console.error(`[pr-review] ${project.id}: ${e.message}`);
        }
      }
    } finally {
      busy = false;
    }
  }

  // (Re)starts the watcher of the open workspace (setWorkspace calls it)
  function watchPrReviews() {
    stopPrReviews();
    timer = setInterval(timedAs('PR review check', () => { tick().catch((e) => console.error('[pr-review]', e.message)); }), TICK_MS);
    timer.unref?.();
  }

  function stopPrReviews() {
    if (timer) clearInterval(timer);
    timer = null;
    nextAt.clear();
  }

  // every project's reviews by PR url, read from the state files at most once per CACHE_MS (the PRs screen asks per PR)
  let index = null;
  let indexAt = 0;
  function reviewIndex() {
    if (index && Date.now() - indexAt < CACHE_MS) return index;
    index = new Map();
    indexAt = Date.now();
    let names = [];
    try { names = fs.readdirSync(stateDir()).filter((f) => f.endsWith('.json')); } catch { return index; }
    for (const name of names) {
      for (const [url, r] of Object.entries(readState(name.slice(0, -5)).reviews)) index.set(url, r);
    }
    return index;
  }

  // the PRs screen's record of a PR's review ({ status, score, threshold, costUsd, budgetUsd }), null when none
  function prReviewOf(url) {
    const r = url ? reviewIndex().get(url) : null;
    return r ? { status: r.status, score: r.score, threshold: r.threshold, costUsd: r.costUsd, budgetUsd: r.budgetUsd, runId: r.runId || null } : null;
  }

  return {
    prReviewOf,
    stopPrReviews,
    watchPrReviews,
  };
};
