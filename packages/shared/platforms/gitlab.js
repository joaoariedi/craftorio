// @ts-check
// The GitLab platform adapter (#351): what the app knows about GitLab and its `glab` CLI, the twin of
// ./github.js (same members; see its header). Resolve it through the registry (./index.js, by either
// vocabulary: `gitlab` or `gl`). GitLab paths may have subgroups (g/sub/project); a self-hosted
// server is named by URL in --repo and by --hostname in `glab api`. Epics: a group epic when the
// project's issues carry one (paid tiers), otherwise an issue labelled epic whose members carry the
// scoped label epic::<slug> (packages/engine/domains/backlog/epics.js).
// Browser: window.PlatformGitLab; Node: module.exports.
(function (root) {
  const OWN_HOST = 'gitlab.com';
  const LIST_PAGES = [1, 2, 3, 4];
  const LIST_PAGE_SIZE = 25;
  const cmd = (args) => ({ cli: 'glab', args });
  // #938: a repository path in a Markdown link: each segment encoded, the parentheses too
  const linkPath = (file) => String(file).split('/').map((s) => encodeURIComponent(s).replace(/\(/g, '%28').replace(/\)/g, '%29')).join('/');
  // the catalog's helper, at call time (in the browser i18n.js loads after this file)
  const t = (...a) => (typeof module === 'object' && module.exports ? require('../i18n') : root.I18n)?.t(...a) ?? a[0];
  // The pipeline states. The one copy (#812): the engine's probes.js and run-pr.js use them too.
  const GL_PENDING = ['created', 'waiting_for_resource', 'preparing', 'pending', 'running', 'scheduled', 'waiting_for_callback'];
  const GL_FAILED = ['failed', 'canceled', 'canceling'];

  // An MR's JSON (`glab mr view` / `glab mr list --output json`) → its card's lines, one rule for the run's PR monitor
  // (run-pr.js glMonitor / glMrDisplay) and the MRs screen's list (#812).
  // The pipeline's status, lower case ('' when it has none)
  const pullPipeline = (m) => String((m.head_pipeline || m.pipeline || null)?.status || '').toLowerCase();

  // The CI line from the pipeline's status: none, failed, passed, manual (a manual or scheduled job never finishes by
  // itself: someone has to act) or running. `failed` (the failed jobs) is the monitor's to fill.
  function pullCi(ps) {
    if (!ps) return { status: 'none', failed: [] };
    if (GL_FAILED.includes(ps)) return { status: 'failed', failed: [] };
    if (['success', 'skipped'].includes(ps)) return { status: 'passed', failed: [] };
    return { status: ['manual', 'scheduled'].includes(ps) ? 'manual' : 'running', failed: [] };
  }

  // #230: a discussion note's place in the diff → { file, line } (the new side first; null off the diff), and whether a
  // reviewer asks for changes: one rule for the run's PR monitor (run-pr.js glMonitor) and the MRs screen's detail
  // (pull-gitlab.js)
  const notePlace = (n) => {
    const pos = (n && n.position) || {};
    return { file: pos.new_path || pos.old_path || null, line: pos.new_line ?? pos.old_line ?? null };
  };
  const asksForChanges = (r) => !!r && r.state === 'requested_changes';

  // Whether the MR conflicts with its target branch
  const pullConflict = (m) => !!m.has_conflicts || m.detailed_merge_status === 'conflict';
  // #402: whether the MR is behind its target branch (it needs a rebase)
  const pullBehind = (m) => String(m.detailed_merge_status || m.merge_status || '').toLowerCase() === 'need_rebase';

  // The state the lists show (run-pr.js PR_STATES): merged | closed | draft | conflict | failing | pending | ready | open.
  // The merge status: detailed_merge_status (GitLab 15.6+), merge_status before it.
  function pullState(m) {
    const s = String(m.state || 'opened').toLowerCase();
    if (s === 'merged' || s === 'closed') return s;
    if (m.draft || m.work_in_progress) return 'draft';
    if (pullConflict(m)) return 'conflict';
    const ps = pullPipeline(m);
    const ci = pullCi(ps);
    if (ci.status === 'failed') return 'failing';
    if (GL_PENDING.includes(ps)) return 'pending';
    return ['passed', 'none'].includes(ci.status) && ['mergeable', 'can_be_merged'].includes(m.detailed_merge_status || m.merge_status) ? 'ready' : 'open';
  }

  // #812: an MR's review from its merge status alone (the list has no approvals): { status, by: [] }
  // (#596: the runs' summary reads it too, as github.js pullReview)
  function pullReview(m) {
    const ms = m.detailed_merge_status || m.merge_status || '';
    return { status: ms === 'requested_changes' ? 'changes_requested' : ms === 'not_approved' ? 'required' : 'none', by: [] };
  }

  // #812: one `glab mr list --output json` entry → a PR card's entry; the review from detailed_merge_status
  function parsePull(m) {
    const ci = pullCi(pullPipeline(m));
    const review = pullReview(m);
    const conflict = pullConflict(m);
    const draft = !!(m.draft || m.work_in_progress);
    const state = pullState(m);
    // #225: the list's dates and who merged it; the list has no size nor the pipeline's job counts (null)
    return {
      number: m.iid, title: m.title || '', url: m.web_url, author: m.author?.username || null, bot: !!m.author?.bot, draft,
      head: m.source_branch || null, base: m.target_branch || null, state,
      ci: { ...ci, passed: null, total: null }, review, conflicts: { status: conflict ? 'base' : 'none' },
      createdAt: m.created_at || null, updatedAt: m.updated_at || null,
      commits: null, changedFiles: null, additions: null, deletions: null,
      mergedAt: m.merged_at || null, mergedBy: m.merged_by?.username || m.merge_user?.username || null, closedAt: m.closed_at || null,
      // #421: the head commit (one Craftorio review per head) and a review record a reader already carries
      ...(m.sha ? { headSha: m.sha } : {}),
      ...(m.craftorioReview ? { craftorioReview: m.craftorioReview } : {}),
    };
  }

  // #225: the list's states as glab's flags (open is glab's default)
  const MR_STATE_FLAGS = { open: [], merged: ['--merged'], closed: ['--closed'], all: ['--all'] };
  // #225: the most items GitLab's API answers in one page
  const MAX_PER_PAGE = 100;

  const gitlab = {
    id: 'gitlab',
    short: 'gl',
    cli: 'glab',
    label: 'GitLab',
    host: OWN_HOST,
    request: Object.freeze({ noun: 'merge request', short: 'MR', sign: '!' }),
    epics: 'labels',
    get epicHelp() { return t('platform.gitlab.epic_help'); },
    readsLabels: false,
    // a claim on a shared pool (packages/engine/domains/backlog/claims.js) is the label only
    claimAssignsIssues: false,
    // #230: no "request changes" review from the app (the MRs screen hides the choice, the engine refuses it)
    requestsChanges: false,
    closeReason: null,
    actionsQuota: false,
    // #285: the release flow's pipeline file (packages/engine/domains/releases/release-flow-templates.js)
    releasePipeline: '.gitlab-ci.yml',
    // #787: the CI file a hotfix's verification starts by hand (any pipeline can), and the argv that starts it
    ciFile: () => '.gitlab-ci.yml',
    ciDispatchable: () => true,
    ciDispatchArgv: ({ ref }) => ['glab', 'ci', 'run', '--branch', ref],
    // the pipeline states and an MR's card lines (#812: one copy, used by the engine's probes.js and run-pr.js)
    GL_FAILED,
    GL_PENDING,
    asksForChanges,
    notePlace,
    pullBehind,
    pullCi,
    pullConflict,
    pullPipeline,
    pullReview,
    pullState,
    // #807/#612: the command a stacked run's agent runs to move its MR's target branch
    retargetHint: ({ number, base }) => `glab mr update ${number || '<its MR>'} --target-branch ${base}`, // i18n-ignore

    // ---- a repository ({ host, path }: packages/engine/domains/backlog/issues.js parseRepoUrl)
    cliTarget: ({ host, path }, { explicitHost = false } = {}) => (host === OWN_HOST && !explicitHost ? path : `https://${host}/${path}`),
    apiHostArgs: ({ host }) => (host === OWN_HOST ? [] : ['--hostname', host]),

    deploymentCommand: ({ host, path }, page) => gitlab.projectApiCommand({ host, repo: path }, `deployments?status=success&order_by=id&sort=desc&per_page=100&page=${page}`),
    deploymentEnvironmentsCommand: ({ host, path }) => gitlab.projectApiCommand({ host, repo: path }, 'environments?per_page=100'),
    deploymentCommitsCommand: ({ host, path }, branch, count) => gitlab.projectApiCommand({ host, repo: path }, `repository/commits?ref_name=${encodeURIComponent(branch)}&per_page=${count}`),
    deploymentPullsCommand: ({ host, path }) => gitlab.projectApiCommand({ host, repo: path }, 'merge_requests?order_by=updated_at&sort=desc&per_page=5'),
    deploymentCommentsCommand: ({ host, path }, number) => gitlab.projectApiCommand({ host, repo: path }, `merge_requests/${number}/notes?sort=desc&per_page=100`),
    deploymentChecksCommands: ({ host, path }, ref) => [gitlab.projectApiCommand({ host, repo: path }, `repository/commits/${encodeURIComponent(ref)}/statuses?per_page=100`)],
    issuesUrl: ({ host, path }) => `https://${host}/${path}/-/issues/`,
    issueUrl: (base, number) => `${base}/-/issues/${number}`,
    // #845: where the project's Issues are turned on again
    settingsUrl: ({ host, path }) => `https://${host}/${path}/edit`,
    // a file of the default branch (#486): the repository files API (raw text), else a public raw read
    fileCommand: ({ host, path }, file) => cmd(['api', ...gitlab.apiHostArgs({ host }), `projects/${encodeURIComponent(path)}/repository/files/${encodeURIComponent(file)}/raw?ref=HEAD`]),
    rawFileUrl: ({ host, path }, file) => `https://${host}/${path}/-/raw/HEAD/${file}`,
    // #938: a file at a commit, for a signed-in member of a private project too, and a file's link read back
    // → { host, path, ref, file } (`ref`: its first segment, a branch's slashes stay in `file`)
    pinnedFileUrl: ({ host, path }, { commit, file }) => `https://${host || OWN_HOST}/${path}/-/raw/${commit}/${linkPath(file)}`,
    parseFileUrl: (url) => {
      const m = /^https?:\/\/([^/@]+)\/(.+?)\/-\/(?:blob|raw)\/([^/]+)\/(.+)$/i.exec(String(url || '').replace(/[?#].*$/, ''));
      return m ? { host: m[1].toLowerCase(), path: m[2], ref: m[3], file: m[4] } : null;
    },
    // #274: the project's releases (`glab api`, read a page at a time by packages/engine/domains/releases/release-import.js)
    // and one of them as { tag, name, date, notes, prerelease (an upcoming release), draft, url }
    releasesRoute: ({ path }) => `projects/${encodeURIComponent(path)}/releases`,
    parseRelease: (r) => ({ tag: String(r?.tag_name ?? '').trim(), name: String(r?.name ?? '').trim(), date: r?.released_at || r?.created_at || null, notes: String(r?.description ?? '').trim(), prerelease: !!r?.upcoming_release, draft: false, url: r?._links?.self || null }),

    // ---- issues
    issueListCommand: (target) => cmd(['issue', 'list', '--repo', target, '--all', '--per-page', '100', '--output', 'json']),
    // #781: the list read in steps, so a count can grow: pages of the same 100 issues issueListCommand reads
    // (upTo: the most issues read once the step ended; adds: its answer joins the others')
    issueListSteps: (target) => LIST_PAGES.map((page) => ({
      ...cmd(['issue', 'list', '--repo', target, '--all', '--page', String(page), '--per-page', String(LIST_PAGE_SIZE), '--output', 'json']),
      upTo: page * LIST_PAGE_SIZE,
      adds: true,
    })),
    // how many issues the project has, in one cheap call (the "of 120" of the count)
    issueCountCommand: ({ host, path }) => cmd(['api', ...gitlab.apiHostArgs({ host }), `projects/${encodeURIComponent(path)}/issues_statistics`]),
    parseIssueCount: (out) => JSON.parse(out)?.statistics?.counts?.all ?? null,
    issueViewCommand: (target, n) => cmd(['issue', 'view', n, '--repo', target, '--output', 'json']),
    issueCreateCommand: ({ target, title, labels, text }) => cmd(['issue', 'create', '--repo', target, '--title', title, '--description', text, ...(labels.length ? ['--label', labels.join(',')] : []), '--yes']),
    issueSaveCommand: ({ target, n, mode, text }) => cmd(mode === 'replace' ? ['issue', 'update', n, '--repo', target, '--description', text] : ['issue', 'note', n, '--repo', target, '--message', text]),
    // a note on a merge request (#568: a trigger's report)
    prCommentCommand: ({ target, n, text }) => cmd(['mr', 'note', n, '--repo', target, '--message', text]),
    issueCloseCommand: (target, n) => cmd(['issue', 'close', n, '--repo', target]),
    issueReopenCommand: (target, n) => cmd(['issue', 'reopen', n, '--repo', target]),
    // a scoped label (epic::x) replaces the issue's other label of the same scope
    issueLabelCommand: ({ target, n, label, add }) => cmd(['issue', 'update', n, '--repo', target, add ? '--label' : '--unlabel', label]),
    // `glab issue list|view --output json` → the app's issue (packages/engine/domains/backlog/issues.js adds `tasks`)
    parseIssue: (i) => ({
      number: i.iid,
      title: i.title,
      state: i.state === 'opened' ? 'open' : 'closed',
      labels: (i.labels || []).map((name) => ({ name: typeof name === 'string' ? name : name.name, color: name.color || null })),
      url: i.web_url,
      author: i.author?.username || null,
      // #90: GitLab's issue has no association: fetchIssues maps the author through the members (issueAuthorsCommand)
      authorAssociation: null,
      assignees: (i.assignees || []).map((a) => a.username),
      body: i.description || '',
      createdAt: i.created_at,
      updatedAt: i.updated_at,
      // a group epic (GitLab paid tiers): read by packages/engine/domains/backlog/epics.js, not kept in the cache
      ...(i.epic?.iid ? { groupEpic: { iid: i.epic.iid, title: i.epic.title || null, groupId: i.epic.group_id ?? null, url: i.epic.web_url || i.epic.url || null } } : {}),
    }),
    // #90: the project's members (inherited ones too) → [{ login, accessLevel }]: an issue's author is mapped
    // through them (packages/engine/domains/backlog/issue-author.js gitlabAssociation, WRITE_LEVEL). Every page is
    // read (--paginate prints one JSON array per page, back to back): a member past the first 100 stays a member
    issueAuthorsCommand: ({ host, path }) => cmd(['api', ...gitlab.apiHostArgs({ host }), '--paginate', `projects/${encodeURIComponent(path)}/members/all?per_page=100`]),
    parseIssueAuthors: (out) => {
      const text = String(out || '').trim();
      const list = text ? JSON.parse(`[${text.replace(/\]\s*\[/g, ',').replace(/^\[|\]$/g, '')}]`) : [];
      return (Array.isArray(list) ? list : []).filter((m) => m && m.username).map((m) => ({ login: m.username, accessLevel: Number(m.access_level) || 0 }));
    },

    // ---- labels: GitLab creates a missing label itself, so none is read or created first
    labelListCommand: () => null,
    labelCreateCommand: () => null,
    missingLabel: () => null, // glab creates the labels an issue names
    parseLabelNames: (out) => JSON.parse(out || '[]').map((l) => l.name),

    // ---- merge requests
    requestListCommand: (target) => cmd(['mr', 'list', '--repo', target, '--per-page', '100', '--output', 'json']),
    olderCli: () => false,
    // #845: the project has Issues turned off (a setting, not a failed read)
    issuesDisabled: (message) => /issues? feature is disabled|issues are disabled/i.test(String(message || '')),
    // #621: every GitLab project can have a draft merge request
    draftsUnavailable: () => false,
    // → { number, title, url, draft, body, closing: issue numbers }
    parseRequests: (out) => JSON.parse(out || '[]').map((m) => ({
      number: m.iid, title: m.title, url: m.web_url, draft: !!(m.draft || m.work_in_progress), body: m.description, closing: [],
    })),
    // t: parseTargetUrl's { host, repo, id }
    requestViewCommand: (t) => cmd(['mr', 'view', String(t.id), '--repo', `https://${t.host}/${t.repo}`, '--output', 'json']),
    // #467: the description of an MR (read, then saved again) → its text; #612: saved through the REST API, read
    // from the file as written
    requestBodyCommand: (t) => gitlab.requestViewCommand(t),
    parseRequestBody: (out) => String(JSON.parse(out || '{}').description ?? ''),
    requestBodySaveCommand: (t, { file }) => gitlab.projectApiCommand({ ...t, host: t.host || OWN_HOST }, `merge_requests/${t.id}`, ['-X', 'PUT', '-F', `description=@${file}`]),
    // #616: an evidence image of the MR's description, uploaded to the project (POST projects/<path>/uploads, the
    // company's GitLab through --hostname); parseEvidenceUpload → the link it answered, null without one. The endpoint
    // takes a multipart file, which `glab api -F file=@x` never sends (it sends the file's text as a field): `form` is
    // the multipart/form-data body the caller wrote for `file` with `boundary` (run/pr-evidence.js uploadForm)
    evidenceUploadCommand: (t, { file, form = `${file}.form`, boundary = 'craftorio-evidence' }) => gitlab.projectApiCommand({ ...t, host: t.host || OWN_HOST }, 'uploads',
      ['-X', 'POST', '-H', `Content-Type: multipart/form-data; boundary=${boundary}`, '--input', form]),
    parseEvidenceUpload(out, t) {
      let r;
      try { r = JSON.parse(String(out || '')); } catch { return null; }
      const host = t?.host || OWN_HOST;
      if (r && typeof r.full_path === 'string' && r.full_path) return `https://${host}${r.full_path.startsWith('/') ? '' : '/'}${r.full_path}`;
      if (r && typeof r.url === 'string' && r.url && t?.repo) return `https://${host}/${t.repo}${r.url.startsWith('/') ? '' : '/'}${r.url}`;
      return null;
    },
    // #810: the merge from the app is a merge commit (no --squash / --rebase); GitLab has no merge that ignores
    // the approval rules (admin → null)
    requestMergeCommand: (t, { admin = false, deleteBranch = false } = {}) => (admin ? null
      : cmd(['mr', 'merge', String(t.id), '--repo', `https://${t.host}/${t.repo}`, '--yes', ...(deleteBranch ? ['--remove-source-branch'] : [])])),
    // #588: a version's merge request from the work branch to the production branch, run in the clone (its origin)
    // #621: a draft by default (ready once its whole pipeline passed); draft: false opens it ready
    requestCreateCommand: ({ head, base, title, body = '', draft = true }) => cmd(['mr', 'create', '--source-branch', head, '--target-branch', base, '--title', title, '--description', body, ...(draft ? ['--draft'] : []), '--yes']),
    // #621: the run's draft marked ready once its pipeline passed (engine/run/pr-draft.js)
    requestReadyCommand: (t) => cmd(['mr', 'update', String(t.id), '--repo', `https://${t.host}/${t.repo}`, '--ready']),
    // #422: the run's auto-merge, with the project's method (squash → --squash, rebase → --rebase, merge: neither;
    // anything else a squash); native: merge when the pipeline succeeds (--auto-merge)
    autoMergeCommand: (t, { method = 'squash', native = false } = {}) => cmd(['mr', 'merge', String(t.id), '--repo', `https://${t.host}/${t.repo}`, '--yes',
      ...(method === 'merge' ? [] : method === 'rebase' ? ['--rebase'] : ['--squash']), ...(native ? ['--auto-merge'] : [])]),
    cancelAutoMergeCommand: (t) => gitlab.projectApiCommand(t, `merge_requests/${t.id}/cancel_merge_when_pipeline_succeeds`, ['-X', 'POST']),
    requestCloseCommand: (t) => cmd(['mr', 'close', String(t.id), '--repo', `https://${t.host}/${t.repo}`]),
    // #230: the MRs screen's detail and review actions on one MR (t: parseTargetUrl's { host, repo, id }): a route of
    // the MR's project through `glab api` (its full path encoded, --hostname for a self-hosted server)
    projectApiCommand: (t, route, extra = []) => cmd(['api', ...gitlab.apiHostArgs({ host: t.host }), `projects/${encodeURIComponent(t.repo)}/${route}`, ...extra]),
    deploymentsCommand: ({ host, path }, limit) => gitlab.projectApiCommand({ host, repo: path }, `deployments?per_page=${limit}&order_by=id&sort=desc`, host === OWN_HOST ? ['--hostname', host] : []),
    // a note in a discussion (a reply: the screen's and the run's, run-pr.js replyToFixed)
    // (the discussion's id encoded: a free text from the channel never changes the route)
    discussionReplyCommand: (t, discussion, text) => gitlab.projectApiCommand(t, `merge_requests/${t.id}/discussions/${encodeURIComponent(discussion)}/notes`, ['-X', 'POST', '-f', `body=${text}`]),
    discussionResolveCommand: (t, discussion, resolved) => gitlab.projectApiCommand(t, `merge_requests/${t.id}/discussions/${encodeURIComponent(discussion)}`, ['-X', 'PUT', '-F', `resolved=${resolved ? 'true' : 'false'}`]),
    // a diff discussion from a JSON file { body, position } (a review draft's comment on a line)
    diffDiscussionCommand: (t, file) => gitlab.projectApiCommand(t, `merge_requests/${t.id}/discussions`, ['-X', 'POST', '-H', 'Content-Type: application/json', '--input', file]),
    requestApproveCommand: (t) => cmd(['mr', 'approve', String(t.id), '--repo', `https://${t.host}/${t.repo}`]),
    runViewCommand: (t) => cmd(['api', `projects/${encodeURIComponent(t.repo)}/pipelines/${t.id}`, '--hostname', t.host]),
    // #230: an MR's pipeline as the PRs screen's checks: the pipeline's jobs (the latest try of each), a job's trace
    // (plain text: read through the runner, never parsed as JSON) and a job's retry (a write)
    pipelineJobsCommand: (t, pipeline) => gitlab.projectApiCommand(t, `pipelines/${Number(pipeline)}/jobs?per_page=100`),
    jobTraceCommand: (t, job) => gitlab.projectApiCommand(t, `jobs/${Number(job)}/trace`),
    // #639: when a failed job's trace comes back empty (engine/check-logs.js readFailedJob): the job itself
    // ({ name, failure_reason, pipeline: { id } }) and its pipeline's test report (the JUnit reports GitLab parsed from
    // the jobs' artifacts: { test_suites: [{ name, test_cases: [{ status, name, classname, file, system_output }] }] })
    jobCommand: (t, job) => gitlab.projectApiCommand(t, `jobs/${Number(job)}`),
    pipelineTestReportCommand: (t, pipeline) => gitlab.projectApiCommand(t, `pipelines/${Number(pipeline)}/test_report`),
    jobRetryCommand: (t, job) => gitlab.projectApiCommand(t, `jobs/${Number(job)}/retry`, ['-X', 'POST']),
    // a job's status → its check bucket (pass | fail | pending | skipping): a manual job that was not played and a
    // skipped one did not run (skipping)
    jobBucket: (status) => {
      const s = String(status || '').toLowerCase();
      if (GL_FAILED.includes(s)) return 'fail';
      if (s === 'success') return 'pass';
      if (s === 'skipped' || s === 'manual') return 'skipping';
      return 'pending';
    },
    // a job's page (…/-/jobs/<id>) → its id, or null
    jobIdOf: (url) => { const m = /\/-\/jobs\/(\d+)(?:[/?#]|$)/.exec(String(url || '')); return m ? m[1] : null; },
    // #812: the open MRs of a project (the MRs screen; open is glab's default)
    // #225: state open (the default) | merged | closed | all as glab's flags; the search is the list's own filter (the
    // engine filters the titles), glab's search flag differs between versions. Known limit: GitLab's API answers at
    // most 100 per page (MAX_PER_PAGE), so a state lists its newest 100 MRs and the counts count at most 100 MRs.
    pullListCommand: (target, limit, { state = 'open' } = {}) => cmd(['mr', 'list', '--repo', target, ...(MR_STATE_FLAGS[state] || []), '--per-page', String(Math.min(limit, MAX_PER_PAGE)), '--output', 'json']),
    // #225: no cheap totals call (the API gives them in a header glab does not answer): the counts count the list
    pullTotalsCommand: () => null,
    parsePullTotals: () => null,
    // #225: the MRs of every state (the list's counts, at most MAX_PER_PAGE)
    pullCountCommand: (target, limit) => cmd(['mr', 'list', '--repo', target, '--all', '--per-page', String(Math.min(limit, MAX_PER_PAGE)), '--output', 'json']),
    // #225: glab's list has no commit count (the MR's commits are a call each): commits stays null
    pullCommitsCommand: () => null,
    parsePullCommits: () => [],
    // #225: glab's list has no review or CI search: the engine filters the list
    pullSearchTerms: () => [],
    // #225: the MRs of every state → { open, merged, closed } (GitLab's opened; locked counts as closed)
    parsePullCounts: (json) => {
      const counts = { open: 0, merged: 0, closed: 0 };
      for (const m of Array.isArray(json) ? json : []) {
        const s = String(m?.state || '').toLowerCase();
        counts[s === 'opened' ? 'open' : s === 'merged' ? 'merged' : 'closed'] += 1;
      }
      return counts;
    },
    // #812: the list's parsed JSON → [{ number, title, url, author, draft, head, base, state, ci, review, conflicts }], [] when not a list
    parsePulls: (json) => (Array.isArray(json) ? json.filter((m) => m && m.iid != null).map(parsePull) : []),

    // ---- epics (api: { path, hostArgs }, packages/engine/domains/backlog/epics.js apiTarget)
    groupEpicCreateCommand: (api, groupId, title, body) => cmd(['api', ...api.hostArgs, '--method', 'POST', `groups/${groupId}/epics`, '-f', `title=${title}`, '-f', `description=${body}`]),
    projectIssueCommand: (api, n) => cmd(['api', ...api.hostArgs, `projects/${encodeURIComponent(api.path)}/issues/${n}`]),
    groupEpicAddIssueCommand: (api, groupId, iid, id) => cmd(['api', ...api.hostArgs, '--method', 'POST', `groups/${groupId}/epics/${iid}/issues/${id}`]),
    // #381: issue `n` is blocked by issue `iid` of the same project (an issue link; `is_blocked_by` needs a paid tier)
    issueBlockedByCommand: (api, n, iid) => cmd(['api', ...api.hostArgs, '--method', 'POST', `projects/${encodeURIComponent(api.path)}/issues/${n}/links`,
      '-f', `target_project_id=${api.path}`, '-F', `target_issue_iid=${iid}`, '-f', 'link_type=is_blocked_by']),

    // ---- the Oracle's read tools (packages/engine/domains/oracle/oracle-platform.js)
    searchCommand: ({ target, query, state, limit }) => cmd(['issue', 'list', '--repo', target, ...(query ? ['--search', query] : []), ...(state === 'open' ? [] : [`--${state}`]), '--per-page', String(limit), '--output', 'json']),
    viewCommand: (target, n) => cmd(['issue', 'view', n, '--repo', target, '--output', 'json']),
    labelsCommand: (target, limit) => cmd(['label', 'list', '--repo', target, '--per-page', String(limit), '--output', 'json']),
    // the CI's recent pipelines, read by an analysis seed that declares the need (#360); #613 `ref`: only a tag's or branch's
    ciRunsCommand: ({ target, limit, ref = '' }) => cmd(['api', `projects/${encodeURIComponent(target)}/pipelines?per_page=${Number(limit) || 20}${ref ? `&ref=${encodeURIComponent(ref)}` : ''}`]),
    // #1103: `sha` the commit the pipeline tested (the gate's evidence pack ties CI to it), null when not given
    parseCiRuns: (text) => {
      let list;
      try { list = JSON.parse(String(text || '')); } catch { return []; }
      return Array.isArray(list) ? list.map((p) => ({ id: p.id, name: p.ref || null, status: p.status, conclusion: null, createdAt: p.created_at, updatedAt: p.updated_at, url: p.web_url, sha: p.sha || null })) : [];
    },

    // ---- the signed-in account's repositories (#669, the wizard's list under the repository field)
    repoListCommand: (limit) => cmd(['repo', 'list', '--per-page', String(limit || 30), '--output', 'json']),
    // → [{ name: 'group/project', private, updatedAt }], [] when the output holds no JSON list
    parseRepos: (text) => {
      const s = String(text || '');
      let list;
      try { list = JSON.parse(s.slice(s.indexOf('['), s.lastIndexOf(']') + 1)); } catch { return []; }
      return Array.isArray(list) ? list.map((r) => ({ name: r.path_with_namespace, private: r.visibility !== 'public', updatedAt: r.last_activity_at || null })).filter((r) => typeof r.name === 'string' && r.name) : [];
    },
    // #632: a new project's private repository (run in its folder; never --public)
    repoCreateCommand: ({ name }) => cmd(['repo', 'create', name, '--private']),

    // ---- the push permission and the owner's fork (#738, the onboarding's Fork + PR)
    // a project is named by its full path (subgroups kept)
    subgroups: true,
    repoInfoCommand: (path, host = OWN_HOST) => cmd(['api', ...gitlab.apiHostArgs({ host }), `projects/${encodeURIComponent(path)}`]),
    // the access level that may push: Developer (30) or more (parsePush; #811 run-pr.js, a comment's author)
    WRITE_LEVEL: 30,
    // `glab api` → the project's member `id` (its groups' members too): { access_level }
    memberCommand: ({ host, path }, id) => cmd(['api', ...gitlab.apiHostArgs({ host }), `projects/${encodeURIComponent(path)}/members/all/${id}`]),
    // `glab api projects/<path>` → WRITE_LEVEL or more in the project or its group
    // (permissions.project_access / group_access); undefined when the answer has no permissions
    parsePush: (info) => {
      const perms = info?.permissions;
      if (!perms || typeof perms !== 'object') return undefined;
      const levels = [perms.project_access, perms.group_access].map((a) => Number(a?.access_level) || 0);
      return Math.max(...levels) >= gitlab.WRITE_LEVEL;
    },
    // #158: `glab api projects/<path>` → its visibility as GitLab writes it (index.js knownVisibility keeps the known
    // ones), null when the answer has none
    parseVisibility: (info) => (info?.visibility ? String(info.visibility) : null),
    // #810: whether the account may merge from the app (unknown: yes, the platform refuses otherwise); never a
    // bypass (requestMergeCommand has no admin form)
    parseMergeRights: (info) => ({ canMerge: gitlab.parsePush(info) !== false, canBypass: false }),
    // #422: GitLab's project answer does not say reliably whether merge when the pipeline succeeds is usable: the
    // run merges directly
    parseAutoMergeAllowed: () => false,
    userCommand: (host = OWN_HOST) => cmd(['api', ...gitlab.apiHostArgs({ host }), 'user']),
    parseUser: (info) => info?.username,
    forkParentPath: (info) => info?.forked_from_project?.path_with_namespace,
    // the project info is a fork of the project `name` (its full path)
    isForkOf: (info, name) => gitlab.forkParentPath(info) === name,
    repoWebUrl: (info) => info?.web_url || null,
    // `glab repo fork` does not print the fork's URL: the caller reads the project again
    forkCommand: (name, host = OWN_HOST) => cmd(['repo', 'fork', gitlab.cliTarget({ host, path: name }), '--clone=false']),
    parseForkUrl: () => null,

    // ---- git's push access (#79, workspace.js pushableUrl / checkPushAccess): glab has no command that sets
    // git's credential helper (null: the fix says to configure one or use SSH)
    setupGitCommand: () => null,
    // #198: whether the CLI is logged in to a host (exit 0), and its git credential helper (`glab auth
    // git-credential`), set as one clone's own `credential.<url>.helper`, never in the global config
    authStatusCommand: (host) => cmd(['auth', 'status', '--hostname', host]),
    credentialHelperCommand: () => cmd(['auth', 'git-credential']),

    // ---- URLs
    // https://host/group/sub/project/-/issues/7 → { host, repo, number }, or null
    parseIssueUrl(url) {
      const m = /^https?:\/\/([^/\s?#]+)\/([^\s?#]+?)\/-\/issues\/(\d+)(?:[/?#].*)?$/.exec(String(url ?? '').trim());
      return m ? { host: m[1], repo: m[2], number: +m[3] } : null;
    },
    // https://host/group/sub/project/-/merge_requests/12, .../-/pipelines/123 → { host, repo, kind: 'pr' | 'run', id }, or null
    parseTargetUrl(url) {
      const m = /^https:\/\/([A-Za-z0-9.-]+(?::\d+)?)\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)\/-\/(merge_requests|pipelines)\/(\d+)(?:[/?#].*)?$/.exec(String(url ?? '').trim());
      return m ? { host: m[1], repo: m[2], kind: m[3] === 'merge_requests' ? 'pr' : 'run', id: +m[4] } : null;
    },
    // #797: a merge request's URL from its repository's (https://host/group/repo) and its number
    requestUrl: (repo, number) => `${repo}/-/merge_requests/${number}`,
  };

  if (typeof module === 'object' && module.exports) module.exports = gitlab;
  else root.PlatformGitLab = gitlab;
})(typeof window !== 'undefined' ? window : globalThis);
