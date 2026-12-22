// @ts-check
// The GitHub platform adapter (#351): what the app knows about GitHub and its `gh` CLI, so the rest
// of src/ never branches on the platform. Resolve it through the registry (./index.js, by either
// vocabulary: `github` or `gh`); the GitLab twin (./gitlab.js) has the same members.
// - identity: id, short (workflow input `git_platform`, skill suffix `-gh`), cli, label, host;
// - request: the terms of a pull request ("PR #12"); epics, readsLabels, closeReason, actionsQuota, releasePipeline:
//   what the platform offers (epics are issues whose sub-issues are their members, packages/engine/domains/backlog/epics.js);
// - cliTarget / apiHostArgs / issuesUrl / issueUrl / settingsUrl: a repository ({ host, path }) as the CLI and links want it;
// - olderCli / issuesDisabled: what a CLI error message means (an older CLI; Issues turned off, #845);
//   fileCommand / rawFileUrl: one file of its default branch, through the CLI or a public raw read;
//   pinnedFileUrl / parseFileUrl: the link of a file at a commit, and a file's link read back (#938);
// - *Command: the { cli, args } of each operation (issues, labels, pull requests, epics, the Oracle, probes);
// - parse*: the CLI's JSON → the app's objects;
// - parseIssueUrl / parseTargetUrl: issue, pull request and Actions run URLs.
// Browser: window.PlatformGitHub; Node: module.exports.
(function (root) {
  const OWN_HOST = 'github.com';
  const ISSUE_FIELDS = 'number,title,state,labels,url,author,assignees,body,createdAt,updatedAt';
  const REQUEST_FIELDS = 'number,title,url,isDraft,body';
  // #422: the merge methods a project's auto_merge may name (the first is the default)
  const MERGE_METHODS = ['squash', 'merge', 'rebase'];
  // #812: the PRs screen's list, the fields of a PR card (run-pr.js fetchPrMonitor's) and of a stack (the branches)
  // #225: and what the list shows of any PR, merged and closed ones too (dates, size, who merged it). Not `commits`:
  // gh reads it as commits(first:100) with their authors, too heavy for a list of 100 (pullCommitsCommand counts them)
  const PULL_FIELDS = 'number,title,url,author,isDraft,headRefName,baseRefName,state,mergeable,mergeStateStatus,reviewDecision,latestReviews,statusCheckRollup,createdAt,updatedAt,changedFiles,additions,deletions,mergedAt,mergedBy,closedAt,headRefOid';
  // #225: the list's states, as gh names them (gh's `closed` lists the merged PRs too: is:unmerged leaves them out)
  const PULL_STATES = ['open', 'merged', 'closed', 'all'];
  const PULL_TOTALS_QUERY = 'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){open:pullRequests(states:OPEN){totalCount} merged:pullRequests(states:MERGED){totalCount} closed:pullRequests(states:CLOSED){totalCount}}}';
  const PULL_TOTALS_JQ = '.data.repository | {open: .open.totalCount, merged: .merged.totalCount, closed: .closed.totalCount}';
  const GH_FAILED = ['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR'];
  const GH_PASSED = ['SUCCESS', 'NEUTRAL', 'SKIPPED'];
  const CLOSING_FIELD = 'closingIssuesReferences';
  const TYPED_EPICS = '.[] | select(((.type.name // "") | ascii_downcase) == "epic") | .number';
  const LIST_STEPS = [40, 100, 200];
  const ISSUE_COUNT_QUERY = 'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){issues{totalCount}}}';
  const cmd = (args) => ({ cli: 'gh', args });
  // #938: a repository path in a Markdown link: each segment encoded, the parentheses too
  const linkPath = (file) => String(file).split('/').map((s) => encodeURIComponent(s).replace(/\(/g, '%28').replace(/\)/g, '%29')).join('/');
  // the catalog's helper, at call time (in the browser i18n.js loads after this file)
  const t = (...a) => (typeof module === 'object' && module.exports ? require('../i18n') : root.I18n)?.t(...a) ?? a[0];

  // One check of statusCheckRollup → pass | fail | pending: statusCheckRollup mixes check runs (status + conclusion)
  // and commit statuses (state). The one copy of the rule (#812): the engine's probes.js and run-pr.js use it too.
  function checkBucket(c) {
    const bucket = (s) => (GH_FAILED.includes(s) ? 'fail' : GH_PASSED.includes(s) ? 'pass' : 'pending');
    if (c?.__typename === 'StatusContext' || (c?.state && !c?.status)) return bucket(String(c.state || '').toUpperCase());
    if (String(c?.status || '').toUpperCase() !== 'COMPLETED') return 'pending';
    return bucket(String(c.conclusion || '').toUpperCase());
  }

  // A PR's JSON (`gh pr view` / `gh pr list --json`) → its card's lines, one rule for the run's PR monitor (run-pr.js
  // ghMonitor / ghPrDisplay) and the PRs screen's list (#812).
  // The CI line: none, failed (its checks), running or passed
  function pullCi(p) {
    const buckets = (p.statusCheckRollup || []).map(checkBucket);
    const named = (bucket) => (p.statusCheckRollup || []).filter((c, i) => buckets[i] === bucket).map((c) => c.name || c.context || '?');
    const failed = named('fail');
    // #447: the checks still running, next to the failed ones (the card says "1 running")
    const running = named('pending');
    return { status: !buckets.length ? 'none' : failed.length ? 'failed' : running.length ? 'running' : 'passed', failed, running };
  }

  // The review line: changes requested (by whom), required, approved or none. A branch rule that requires no review
  // leaves reviewDecision empty: a latest review asking for changes still blocks.
  function pullReview(p) {
    const by = (s) => (p.latestReviews || []).filter((r) => r.state === s).map((r) => r.author?.login).filter(Boolean);
    const decision = String(p.reviewDecision || '').toUpperCase();
    if (decision === 'CHANGES_REQUESTED' || (decision !== 'APPROVED' && by('CHANGES_REQUESTED').length)) return { status: 'changes_requested', by: by('CHANGES_REQUESTED') };
    if (decision === 'REVIEW_REQUIRED') return { status: 'required', by: [] };
    return decision === 'APPROVED' || by('APPROVED').length ? { status: 'approved', by: by('APPROVED') } : { status: 'none', by: [] };
  }

  // Whether the PR conflicts with its base
  const pullConflict = (p) => p.mergeable === 'CONFLICTING' || p.mergeStateStatus === 'DIRTY';
  // #402: whether the PR is behind its base (the base protection wants it up to date)
  const pullBehind = (p) => String(p.mergeStateStatus || '').toUpperCase() === 'BEHIND';

  // The state the lists show (run-pr.js PR_STATES): merged | closed | draft | conflict | failing | pending | ready | open
  function pullState(p, ci = pullCi(p), conflict = pullConflict(p)) {
    const s = String(p.state || 'OPEN').toUpperCase();
    if (s === 'MERGED' || s === 'CLOSED') return s.toLowerCase();
    if (p.isDraft) return 'draft';
    if (conflict) return 'conflict';
    if (ci.status === 'failed') return 'failing';
    if (ci.status === 'running') return 'pending';
    return p.mergeable === 'MERGEABLE' && String(p.mergeStateStatus || '').toUpperCase() === 'CLEAN' ? 'ready' : 'open';
  }

  // #812: one `gh pr list --json` entry → a PR card's entry, read from the list's fields only. #225: with the bot flag,
  // the dates, the size, who merged it and the CI's counts (passed / total checks, checkBucket's rule; not in pullCi,
  // the run's monitor reads it as it is)
  function parsePull(p) {
    const ci = pullCi(p);
    const review = pullReview(p);
    const conflict = pullConflict(p);
    const state = pullState(p, ci, conflict);
    const buckets = (p.statusCheckRollup || []).map(checkBucket);
    const count = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
    return {
      number: p.number, title: p.title || '', url: p.url, author: p.author?.login || null, bot: !!p.author?.is_bot, draft: !!p.isDraft,
      head: p.headRefName || null, base: p.baseRefName || null, state,
      ci: { ...ci, passed: buckets.filter((b) => b === 'pass').length, total: buckets.length },
      review, conflicts: { status: conflict ? 'base' : 'none' },
      createdAt: p.createdAt || null, updatedAt: p.updatedAt || null,
      commits: Array.isArray(p.commits) ? p.commits.length : count(p.commits?.totalCount),
      changedFiles: count(p.changedFiles), additions: count(p.additions), deletions: count(p.deletions),
      mergedAt: p.mergedAt || null, mergedBy: p.mergedBy?.login || null, closedAt: p.closedAt || null,
      // #421: the head commit (one Craftorio review per head) and a review record a reader already carries
      ...(p.headRefOid ? { headSha: p.headRefOid } : {}),
      ...(p.craftorioReview ? { craftorioReview: p.craftorioReview } : {}),
    };
  }

  // #225: `gh pr list --state all --json state` → { open, merged, closed }
  function parsePullCounts(json) {
    const counts = { open: 0, merged: 0, closed: 0 };
    for (const p of Array.isArray(json) ? json : []) {
      const s = String(p?.state || '').toLowerCase();
      if (s in counts) counts[s] += 1;
    }
    return counts;
  }

  // #225: pullTotalsCommand's answer → { open, merged, closed }, null when it is not that (an older server, a fake)
  function parsePullTotals(json) {
    const ok = json && ['open', 'merged', 'closed'].every((k) => Number.isInteger(json[k]) && json[k] >= 0);
    return ok ? { open: json.open, merged: json.merged, closed: json.closed } : null;
  }

  const github = {
    id: 'github',
    short: 'gh',
    cli: 'gh',
    label: 'GitHub',
    host: OWN_HOST,
    request: Object.freeze({ noun: 'pull request', short: 'PR', sign: '#' }),
    epics: 'sub-issues',
    get epicHelp() { return t('platform.github.epic_help'); },
    // the repository's labels are read before one is used (GitLab creates a missing label itself)
    readsLabels: true,
    // a claim on a shared pool (packages/engine/domains/backlog/claims.js) assigns the signed-in account too
    claimAssignsIssues: true,
    // #230: a review may request changes (GitLab's may not)
    requestsChanges: true,
    closeReason: 'not planned',
    // GitHub Actions minutes can run out (packages/engine/engine/probes.js withQuota)
    actionsQuota: true,
    // #285: the release flow's pipeline file (packages/engine/domains/releases/release-flow-templates.js)
    releasePipeline: '.github/workflows/release.yml',
    // #787: the CI file a hotfix's verification starts by hand, whether it allows it, and the argv that starts it
    ciFile: (/** @type {string} */ workflow) => `.github/workflows/${workflow}`,
    ciDispatchable: (/** @type {string} */ text) => /\bworkflow_dispatch\b/.test(String(text || '')),
    ciDispatchArgv: ({ workflow, ref }) => (workflow ? ['gh', 'workflow', 'run', workflow, '--ref', ref] : null),
    // the check conclusions and a PR's card lines (#812: one copy, used by the engine's probes.js and run-pr.js)
    GH_FAILED,
    GH_PASSED,
    checkBucket,
    pullBehind,
    pullCi,
    pullConflict,
    pullReview,
    pullState,
    // the collaborator permissions that may push (#811 run-pr.js: a PR comment's author; triggers.js: a comment's author)
    WRITE_PERMISSIONS: ['admin', 'maintain', 'write'],
    // `gh api` → { permission } of `login` on the repository (an error, 404, for a stranger)
    permissionCommand: ({ host, path }, login) => cmd(['api', `repos/${path}/collaborators/${login}/permission`, ...github.apiHostArgs({ host })]),
    // #807/#612: the command a stacked run's agent runs to move its PR's base (REST: the number, never the URL)
    retargetHint: ({ host, repo, number, base }) => `gh api --method PATCH${host ? github.apiHostArgs({ host }).map((a) => ` ${a}`).join('') : ''} repos/${repo || '<owner>/<repo>'}/pulls/${number || '<its PR number>'} -f base=${base}`, // i18n-ignore

    // ---- a repository ({ host, path }: packages/engine/domains/backlog/issues.js parseRepoUrl)
    cliTarget: ({ host, path }, { explicitHost = false } = {}) => (host === OWN_HOST && !explicitHost ? path : `${host}/${path}`),
    apiHostArgs: ({ host }, { explicitHost = false } = {}) => (host === OWN_HOST && !explicitHost ? [] : ['--hostname', host]),

    deploymentCommand: ({ host, path }, page) => cmd(['api', ...github.apiHostArgs({ host }), `repos/${path}/deployments?per_page=100&page=${page}`]),
    deploymentStatusesCommand: ({ host, path }, id) => cmd(['api', ...github.apiHostArgs({ host }), `repos/${path}/deployments/${id}/statuses?per_page=100`]),
    deploymentCommitsCommand: ({ host, path }, branch, count) => cmd(['api', ...github.apiHostArgs({ host }), `repos/${path}/commits?sha=${encodeURIComponent(branch)}&per_page=${count}`]),
    deploymentPullsCommand: ({ host, path }) => cmd(['api', ...github.apiHostArgs({ host }), `repos/${path}/pulls?state=all&per_page=5`]),
    deploymentCommentsCommand: ({ host, path }, number) => cmd(['api', ...github.apiHostArgs({ host }), `repos/${path}/issues/${number}/comments?per_page=100`]),
    deploymentChecksCommands: ({ host, path }, ref) => ['check-runs', 'status'].map((route) => cmd(['api', ...github.apiHostArgs({ host }), `repos/${path}/commits/${encodeURIComponent(ref)}/${route}`])),
    issuesUrl: ({ host, path }) => `https://${host}/${path}/issues/`,
    issueUrl: (base, number) => `${base}/issues/${number}`,
    // #845: where the repository's Issues are turned on again
    settingsUrl: ({ host, path }) => `https://${host}/${path}/settings`,
    // a file of the default branch (#486): the contents API (JSON, base64 content), else a public raw read
    fileCommand: ({ host, path }, file) => cmd(['api', ...github.apiHostArgs({ host }), `repos/${path}/contents/${file}`]),
    deploymentsCommand: (repo, limit) => cmd(['api', ...github.apiHostArgs(repo, { explicitHost: true }), `repos/${repo.path}/deployments?per_page=${limit}`]),
    rawFileUrl: ({ path }, file) => `https://raw.githubusercontent.com/${path}/HEAD/${file}`,
    // #938: a file at a commit, for a signed-in person of a private repository too (evidenceImageUrl's form), and a
    // file's link read back → { host, path, ref, file } (`ref`: its first segment, a branch's slashes stay in `file`)
    pinnedFileUrl: ({ host, path }, { commit, file }) => `https://${host || OWN_HOST}/${path}/blob/${commit}/${linkPath(file)}?raw=true`,
    parseFileUrl: (url) => {
      const s = String(url || '').replace(/[?#].*$/, '');
      const raw = /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/(?:refs\/heads\/)?([^/]+)\/(.+)$/i.exec(s);
      if (raw) return { host: OWN_HOST, path: raw[1], ref: raw[2], file: raw[3] };
      const m = /^https?:\/\/([^/@]+)\/([^/]+\/[^/]+)\/(?:blob|raw)\/(?:refs\/heads\/)?([^/]+)\/(.+)$/i.exec(s);
      return m && m[2].split('/')[1] !== '-' ? { host: m[1].toLowerCase(), path: m[2], ref: m[3], file: m[4] } : null;
    },
    // #274: the repository's releases (`gh api`, read a page at a time by packages/engine/domains/releases/release-import.js)
    // and one of them as { tag, name, date, notes, prerelease, draft, url }
    releasesRoute: ({ path }) => `repos/${path}/releases`,
    parseRelease: (r) => ({ tag: String(r?.tag_name ?? '').trim(), name: String(r?.name ?? '').trim(), date: r?.published_at || r?.created_at || null, notes: String(r?.body ?? '').trim(), prerelease: !!r?.prerelease, draft: !!r?.draft, url: r?.html_url || null }),

    // ---- issues
    issueListCommand: (target, limit) => cmd(['issue', 'list', '--repo', target, '--state', 'all', '--limit', String(limit), '--json', ISSUE_FIELDS]),
    // #781: the list read in steps, so a count can grow: `gh issue list` has no offset, so each step reads the list
    // again with a higher limit (upTo: the most issues read once the step ended; adds: its answer joins the others')
    issueListSteps: (target, limit) => [...LIST_STEPS.filter((n) => n < limit), limit].map((upTo) => ({ ...github.issueListCommand(target, upTo), upTo, adds: false })),
    // how many issues the repository has, in one cheap call (the "of 120" of the count)
    issueCountCommand: ({ host, path }) => {
      const [owner, name] = path.split('/');
      return cmd(['api', 'graphql', ...github.apiHostArgs({ host }), '-f', `query=${ISSUE_COUNT_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '--jq', '.data.repository.issues.totalCount']);
    },
    parseIssueCount: (out) => (/^\d+$/.test(String(out).trim()) ? Number(out) : null),
    issueViewCommand: (target, n) => cmd(['issue', 'view', n, '--repo', target, '--json', ISSUE_FIELDS]),
    issueCreateCommand: ({ target, title, labels, file }) => cmd(['issue', 'create', '--repo', target, '--title', title, '--body-file', file, ...labels.flatMap((l) => ['--label', l])]),
    // #612: a body replaced through the REST API (`gh issue edit` reads Projects (classic) and fails on gh 2.46), read
    // from the file as written; a comment keeps `gh issue comment`
    issueSaveCommand: ({ target, n, mode, file }) => (mode === 'replace'
      ? github.issueApiCommand(target, n, ['--method', 'PATCH'], '', ['-F', `body=@${file}`])
      : cmd(['issue', 'comment', n, '--repo', target, '--body-file', file])),
    // #612 `gh api` on an issue of `target` (`owner/repo` or `host/owner/repo`, cliTarget): repos/<path>/issues/<n><sub>
    issueApiCommand: (target, n, method, sub, fields) => {
      const parts = String(target).split('/');
      const host = parts.length > 2 ? parts[0] : OWN_HOST;
      const repoPath = parts.length > 2 ? parts.slice(1).join('/') : String(target);
      return cmd(['api', ...method, ...github.apiHostArgs({ host }), `repos/${repoPath}/issues/${n}${sub}`, ...fields]);
    },
    // a comment on a pull request (#568: a trigger's report; `gh issue comment` may refuse a PR's number)
    prCommentCommand: ({ target, n, file }) => cmd(['pr', 'comment', n, '--repo', target, '--body-file', file]),
    issueCloseCommand: (target, n) => cmd(['issue', 'close', n, '--repo', target, '--reason', github.closeReason]),
    issueReopenCommand: (target, n) => cmd(['issue', 'reopen', n, '--repo', target]),
    // #612: through the REST API too (`gh issue edit` fails on gh 2.46): POST adds the label, DELETE removes it
    issueLabelCommand: ({ target, n, label, add }) => (add
      ? github.issueApiCommand(target, n, ['--method', 'POST'], '/labels', ['-f', `labels[]=${label}`])
      // #612: the REST DELETE answers 404 when the issue lacks the label (`gh issue edit` did not fail): done already
      : { ...github.issueApiCommand(target, n, ['--method', 'DELETE'], `/labels/${encodeURIComponent(label)}`, []), notFoundOk: true }),
    // `gh issue list|view --json` → the app's issue (packages/engine/domains/backlog/issues.js adds `tasks`)
    parseIssue: (i) => ({
      number: i.number,
      title: i.title,
      state: String(i.state).toLowerCase() === 'open' ? 'open' : 'closed',
      labels: (i.labels || []).map((l) => ({ name: l.name, color: l.color ? `#${l.color}` : null })),
      url: i.url,
      author: i.author?.login || null,
      // #90: OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE… (GraphQL's authorAssociation, REST's author_association)
      authorAssociation: String(i.authorAssociation ?? i.author_association ?? '').toUpperCase() || null,
      assignees: (i.assignees || []).map((a) => a.login),
      body: i.body || '',
      createdAt: i.createdAt,
      updatedAt: i.updatedAt,
      // #277: GitHub's native issue type (Bug, Feature, Task) when the JSON carries it (IssueTypes.issueTypeOf)
      ...(i.issueType || i.type ? { issueType: i.issueType?.name ?? i.issueType ?? i.type?.name ?? i.type } : {}),
    }),
    // #90: `gh issue list --json` has no authorAssociation: one GraphQL call reads it for the listed issues
    // (an alias per number) → [{ number, authorAssociation, issueType? }]; null when there is nothing to read.
    // #277: the same call reads the native issue type (`issueType{name}`, gh's --json has none); `types: false` for
    // a host whose schema lacks the field (issueTypesMissing: issues.js readAuthors asks again without it)
    issueAuthorsCommand: ({ host, path }, numbers, { types = true } = {}) => {
      const [owner, name] = path.split('/');
      const list = (numbers || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
      if (!list.length) return null;
      const fields = types ? 'number authorAssociation issueType{name}' : 'number authorAssociation';
      const query = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${list.map((n) => `i${n}:issue(number:${n}){${fields}}`).join(' ')}}}`;
      return cmd(['api', 'graphql', ...github.apiHostArgs({ host }), '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '--jq', '[.data.repository[] | select(. != null)]']);
    },
    issueTypesMissing: (message) => /issueType/.test(String(message || '')),
    parseIssueAuthors: (out) => {
      const list = JSON.parse(out || '[]');
      return (Array.isArray(list) ? list : []).filter((x) => x && x.number != null)
        .map((x) => ({
          number: Number(x.number),
          authorAssociation: String(x.authorAssociation ?? x.author_association ?? '').toUpperCase() || null,
          ...(x.issueType?.name ? { issueType: x.issueType.name } : {}),
        }));
    },

    // ---- labels
    labelListCommand: (target) => cmd(['label', 'list', '--repo', target, '--limit', '500', '--json', 'name']),
    // #1048: the label `gh issue create` says the repository does not have, or null: gh looks the labels up before it
    // files anything, so this refusal means no issue was made
    missingLabel: (message) => /could not add label: '(.+)' not found/i.exec(String(message || ''))?.[1] || null,
    // A label with no configured color uses gh's default. An empty --color is sent to GitHub as an invalid color.
    labelCreateCommand: ({ target, name, color, description, force }) => cmd([
      'label', 'create', name, '--repo', target,
      ...(color ? ['--color', color] : []),
      ...(description == null ? [] : ['--description', description]),
      ...(force ? ['--force'] : []),
    ]),
    parseLabelNames: (out) => JSON.parse(out || '[]').map((l) => l.name),

    // ---- pull requests
    // closing: false for gh versions that do not know closingIssuesReferences (see olderCli)
    requestListCommand: (target, limit, { closing = true } = {}) => cmd(['pr', 'list', '--repo', target, '--state', 'open', '--limit', String(limit), '--json', closing ? `${REQUEST_FIELDS},${CLOSING_FIELD}` : REQUEST_FIELDS]),
    olderCli: (message) => new RegExp(CLOSING_FIELD).test(String(message || '')),
    // #845: the repository has Issues turned off (a setting, not a failed read)
    issuesDisabled: (message) => /has disabled issues/i.test(String(message || '')),
    // #621: the repository cannot have a draft pull request (a private repository on GitHub's free plan): the run's
    // pull request opens ready instead (requestCreateCommand draft: false)
    draftsUnavailable: (message) => /draft pull requests are not supported/i.test(String(message || '')),
    // → { number, title, url, draft, body, closing: issue numbers }
    parseRequests: (out) => JSON.parse(out || '[]').map((p) => ({
      number: p.number, title: p.title, url: p.url, draft: !!p.isDraft, body: p.body, closing: (p[CLOSING_FIELD] || []).map((i) => i.number),
    })),
    // t: parseTargetUrl's { host, repo, id }; fields: gh's --json list
    // #614 the PR as the REST API gives it ({ base: { ref, sha } ... }): what an older gh's `pr view` cannot say
    pullApiCommand: (t) => cmd(['api', `repos/${t.repo}/pulls/${t.id}`, ...github.apiHostArgs({ host: t.host })]),
    requestViewCommand: (t, fields) => cmd(['pr', 'view', String(t.id), '--repo', `${t.host}/${t.repo}`, '--json', fields]),
    // #467: the description of a PR (read, then saved again from a file) → its text
    requestBodyCommand: (t) => github.requestViewCommand(t, 'body'),
    parseRequestBody: (out) => String(JSON.parse(out || '{}').body ?? ''),
    // #612: saved through the REST API (`gh pr edit` reads Projects (classic) and fails on gh 2.46), the body read
    // from the file as written (headings, lists, line breaks)
    requestBodySaveCommand: (t, { file }) => cmd(['api', '--method', 'PATCH', ...github.apiHostArgs({ host: t.host || OWN_HOST }), `repos/${t.repo}/pulls/${t.id}`, '-F', `body=@${file}`]),
    // #616: an evidence image of the PR's body, stored on a branch of its own (engine/run/pr-evidence.js) and linked
    // by commit: it renders for a signed-in member of a private repository and stays after the merge (never
    // raw.githubusercontent.com, which needs a token there); GitHub Enterprise on its own host
    evidenceImageUrl: (t, { commit, file }) => `https://${t.host || OWN_HOST}/${t.repo}/blob/${commit}/${file}?raw=true`,
    // #810: the merge from the app is always a merge commit (never --squash / --rebase / --auto); admin ignores
    // the branch protection (the account's permission is checked before), deleteBranch the project's setting;
    // #787: method (squash | merge | rebase) only for a hotfix's bypass, which merges with the project's method
    requestMergeCommand: (t, { admin = false, deleteBranch = false, method = 'merge' } = {}) => cmd(['pr', 'merge', String(t.id), '--repo', `${t.host}/${t.repo}`,
      `--${MERGE_METHODS.includes(method) ? method : 'merge'}`, ...(admin ? ['--admin'] : []), ...(deleteBranch ? ['--delete-branch'] : [])]),
    // #588: a version's pull request from the work branch to the production branch, run in the clone (its origin)
    // #621: a draft by default (ready once its whole pipeline passed); draft: false where drafts do not exist
    requestCreateCommand: ({ head, base, title, body = '', draft = true }) => cmd(['pr', 'create', '--head', head, '--base', base, '--title', title, '--body', body, ...(draft ? ['--draft'] : [])]),
    // #621: the run's draft marked ready for review once every check passed (engine/run/pr-draft.js)
    requestReadyCommand: (t) => cmd(['pr', 'ready', String(t.id), '--repo', `${t.host}/${t.repo}`]),
    // #422: the run's auto-merge, with the project's method (squash | merge | rebase, anything else a squash);
    // native: the repository's own auto-merge (--auto, merges once the checks pass). Never --admin.
    autoMergeCommand: (t, { method = 'squash', native = false } = {}) => cmd(['pr', 'merge', String(t.id), '--repo', `${t.host}/${t.repo}`,
      `--${MERGE_METHODS.includes(method) ? method : 'squash'}`, ...(native ? ['--auto'] : [])]),
    cancelAutoMergeCommand: (t) => cmd(['pr', 'merge', String(t.id), '--repo', `${t.host}/${t.repo}`, '--disable-auto']),
    requestCloseCommand: (t) => cmd(['pr', 'close', String(t.id), '--repo', `${t.host}/${t.repo}`]),
    runViewCommand: (t) => cmd(['run', 'view', String(t.id), '--repo', `${t.host}/${t.repo}`, '--json', 'status,conclusion,url,name']),
    // #229: a check's link → its Actions run and job ({ run, job }), or null (a commit status, another CI)
    checkRunOf: (url) => { const m = /\/actions\/runs\/(\d+)\/job\/(\d+)/.exec(String(url || '')); return m ? { run: m[1], job: m[2] } : null; },
    // #229 #397: a failed job's log (its failed steps, plain text; ids: checkRunOf's) and the re-run of a run's
    // failed jobs; t: the PR's target
    jobLogCommand: (t, ids) => cmd(['run', 'view', String(ids.run), '--job', String(ids.job), '--log-failed', '--repo', `${t.host}/${t.repo}`]),
    // #639: the other ways to a failed job's error when that log comes back empty (engine/check-logs.js readFailedJob):
    // the job's whole log through the REST API (plain text), its check run's annotations (an Actions job id is its
    // check run's id), the run's artifacts ({ artifacts: [{ name, size_in_bytes, expired }] }) and one of them
    // downloaded into `dir` (gh unzips it). Each reads the PR's own run and job only (ids: checkRunOf's).
    jobLogApiCommand: (t, ids) => cmd(['api', `repos/${t.repo}/actions/jobs/${Number(ids.job)}/logs`, ...github.apiHostArgs({ host: t.host })]),
    jobAnnotationsCommand: (t, ids) => cmd(['api', `repos/${t.repo}/check-runs/${Number(ids.job)}/annotations?per_page=100`, ...github.apiHostArgs({ host: t.host })]),
    runArtifactsCommand: (t, ids) => cmd(['api', `repos/${t.repo}/actions/runs/${Number(ids.run)}/artifacts?per_page=100`, ...github.apiHostArgs({ host: t.host })]),
    artifactDownloadCommand: (t, ids, name, dir) => cmd(['run', 'download', String(Number(ids.run)), '--name', String(name), '--dir', dir, '--repo', `${t.host}/${t.repo}`]),
    runRerunCommand: (t, runId) => cmd(['run', 'rerun', String(runId), '--failed', '--repo', `${t.host}/${t.repo}`]),
    // #812: the open PRs of a repository (the PRs screen), each with what its card shows
    // #225: state open (the default) | merged | closed (without the merged ones: is:unmerged) | all; search: gh's
    // search query (pullSearchTerms). gh has no offset: a page further down is read with a higher limit.
    pullListCommand: (target, limit, { state = 'open', search = '' } = {}) => {
      const query = [state === 'closed' ? 'is:unmerged' : '', String(search || '')].filter(Boolean).join(' ');
      return cmd(['pr', 'list', '--repo', target, '--state', PULL_STATES.includes(state) ? state : 'open', '--limit', String(limit), ...(query ? ['--search', query] : []), '--json', PULL_FIELDS]);
    },
    // #225: the counts per state in one GraphQL call (totalCount; parsePullTotals); pullCountCommand counts the list
    // when that answer is not usable (at most `limit` PRs)
    pullTotalsCommand: ({ host, path }) => {
      const [owner, name] = path.split('/');
      return cmd(['api', 'graphql', ...github.apiHostArgs({ host }), '-f', `query=${PULL_TOTALS_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '--jq', PULL_TOTALS_JQ]);
    },
    parsePullTotals,
    pullCountCommand: (target, limit) => cmd(['pr', 'list', '--repo', target, '--state', 'all', '--limit', String(limit), '--json', 'state']),
    // #225: the commits of the listed PRs, counted (an alias per number) → [{ number, commits }]; null when none
    pullCommitsCommand: ({ host, path }, numbers) => {
      const [owner, name] = path.split('/');
      const list = (numbers || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
      if (!list.length) return null;
      const query = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${list.map((n) => `p${n}:pullRequest(number:${n}){number commits{totalCount}}`).join(' ')}}}`;
      return cmd(['api', 'graphql', ...github.apiHostArgs({ host }), '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '--jq', '[.data.repository[] | select(. != null) | {number, commits: .commits.totalCount}]']);
    },
    parsePullCommits: (json) => (Array.isArray(json) ? json : [])
      .filter((x) => x && Number.isInteger(x.number) && Number.isInteger(x.commits)).map((x) => ({ number: x.number, commits: x.commits })),
    // #225: the review, CI and text filters as gh's search qualifiers (a value gh cannot search is left to the list's
    // filter). GitHub's search matches whole words, so the text is searched in titles only (in:title); a number
    // (12, #12) is not a word of the search: the list finds it by its number.
    pullSearchTerms: (/** @type {{ review?: string, ci?: string, search?: string }} */ { review, ci, search } = {}) => {
      const text = String(search || '').trim();
      const words = text && !/^#?\d+$/.test(text) ? ['in:title', text] : [];
      return [
        { approved: 'review:approved', changes_requested: 'review:changes_requested', required: 'review:required', none: 'review:none' }[review] || '',
        { passed: 'status:success', failed: 'status:failure', running: 'status:pending' }[ci] || '',
        ...words,
      ].filter(Boolean);
    },
    parsePullCounts,
    // #812: the list's parsed JSON → [{ number, title, url, author, draft, head, base, state, ci, review, conflicts }], [] when not a list
    parsePulls: (json) => (Array.isArray(json) ? json.filter((p) => p && p.number != null).map(parsePull) : []),

    // ---- epics (api: { path, hostArgs }, packages/engine/domains/backlog/epics.js apiTarget)
    typedEpicsCommand: (api) => cmd(['api', ...api.hostArgs, '--paginate', `repos/${api.path}/issues?state=all&per_page=100`, '--jq', TYPED_EPICS]),
    parseTypedEpics: (out) => new Set(String(out || '').split(/\s+/).filter((s) => /^\d+$/.test(s)).map(Number)),
    subIssuesCommand: (api, n) => cmd(['api', ...api.hostArgs, `repos/${api.path}/issues/${Number(n)}/sub_issues?per_page=100`]),
    // the sub-issues of the same repository
    parseSubIssues: (out, api) => {
      const own = `/repos/${api.path}`.toLowerCase();
      return JSON.parse(out || '[]')
        .filter((x) => !x.repository_url || String(x.repository_url).toLowerCase().endsWith(own))
        .map((x) => Number(x.number)).filter(Boolean);
    },
    issueIdCommand: (api, n) => cmd(['api', ...api.hostArgs, `repos/${api.path}/issues/${n}`, '--jq', '.id']),
    addSubIssueCommand: (api, epic, id) => cmd(['api', ...api.hostArgs, '--method', 'POST', `repos/${api.path}/issues/${epic}/sub_issues`, '-F', `sub_issue_id=${id}`, '-F', 'replace_parent=true']),
    // #381: issue `n` is blocked by the issue with id `id` (GitHub's issue dependencies; the id from issueIdCommand)
    issueBlockedByCommand: (api, n, id) => cmd(['api', ...api.hostArgs, '--method', 'POST', `repos/${api.path}/issues/${n}/dependencies/blocked_by`, '-F', `issue_id=${id}`]),

    // ---- the Oracle's read tools (packages/engine/domains/oracle/oracle-platform.js)
    searchCommand: ({ target, query, state, limit }) => cmd(['issue', 'list', '--repo', target, ...(query ? ['--search', query] : []), '--state', state, '--limit', String(limit), '--json', 'number,title,state,labels,url,updatedAt']),
    viewCommand: (target, n) => cmd(['issue', 'view', n, '--repo', target, '--json', 'number,title,state,body,labels,url,comments']),
    labelsCommand: (target, limit) => cmd(['label', 'list', '--repo', target, '--limit', String(limit), '--json', 'name,description']),
    // the CI's recent runs, read by an analysis seed that declares the need (#360); #613 `ref`: only a tag's or branch's
    ciRunsCommand: ({ target, limit, ref = '' }) => cmd(['run', 'list', '--repo', target, ...(ref ? ['--branch', ref] : []), '--limit', String(limit || 20), '--json', 'databaseId,name,status,conclusion,createdAt,updatedAt,url,headSha']),
    // #1103: `sha` the commit the run tested (the gate's evidence pack ties CI to it), null when not given
    parseCiRuns: (text) => {
      let list;
      try { list = JSON.parse(String(text || '')); } catch { return []; }
      return Array.isArray(list) ? list.map((r) => ({ id: r.databaseId, name: r.name, status: r.status, conclusion: r.conclusion || null, createdAt: r.createdAt, updatedAt: r.updatedAt, url: r.url, sha: r.headSha || null })) : [];
    },

    // ---- the signed-in account's repositories (#669, the wizard's list under the repository field)
    repoListCommand: (limit) => cmd(['repo', 'list', '--limit', String(limit || 30), '--json', 'nameWithOwner,isPrivate,updatedAt']),
    // → [{ name: 'owner/repo', private, updatedAt }], [] when the output holds no JSON list
    parseRepos: (text) => {
      const s = String(text || '');
      let list;
      try { list = JSON.parse(s.slice(s.indexOf('['), s.lastIndexOf(']') + 1)); } catch { return []; }
      return Array.isArray(list) ? list.map((r) => ({ name: r.nameWithOwner, private: !!r.isPrivate, updatedAt: r.updatedAt || null })).filter((r) => typeof r.name === 'string' && r.name) : [];
    },
    // #632: a new project's private repository, from its local folder (origin is added; never --public)
    repoCreateCommand: ({ name, folder }) => cmd(['repo', 'create', name, '--private', '--source', folder, '--remote', 'origin']),

    // ---- the push permission and the owner's fork (#738, the onboarding's Fork + PR)
    // a repository is named owner/repo (no subgroups)
    subgroups: false,
    repoInfoCommand: (path, host = OWN_HOST) => cmd(['api', `repos/${path}`, ...github.apiHostArgs({ host })]),
    // `gh api repos/<path>` → permissions.push (true / false), undefined when the answer has none
    parsePush: (info) => info?.permissions?.push,
    // #158: `gh api repos/<path>` → its visibility as GitHub writes it (index.js knownVisibility keeps the known ones),
    // else from its `private` flag, null when the answer has none
    parseVisibility: (info) => (info?.visibility ? String(info.visibility) : typeof info?.private === 'boolean' ? (info.private ? 'private' : 'public') : null),
    // #158: a private security advisory draft (its JSON body in `file`); needs the repository's admin or security manager role
    advisoryCreateCommand: ({ path, file }) => cmd(['api', '--method', 'POST', `repos/${path}/security-advisories`, '--input', file]),
    // #810: whether the account may merge from the app (unknown: yes, the platform refuses otherwise) and
    // bypass the branch protection (`--admin`: a repository admin)
    parseMergeRights: (info) => ({ canMerge: info?.permissions?.push !== false, canBypass: info?.permissions?.admin === true }),
    // #422: the repository has GitHub's own auto-merge turned on (Settings › Allow auto-merge)
    parseAutoMergeAllowed: (info) => info?.allow_auto_merge === true,
    userCommand: (host = OWN_HOST) => cmd(['api', 'user', ...github.apiHostArgs({ host })]),
    parseUser: (info) => info?.login,
    forkParentPath: (info) => info?.fork ? info.parent?.full_name : null,
    // the repository info is a fork of the repository `name` (owner/repo)
    isForkOf: (info, name) => github.forkParentPath(info) === name,
    repoWebUrl: (info, host = OWN_HOST) => info?.html_url || (info?.full_name ? `https://${host}/${info.full_name}` : null),
    // `gh repo fork` never sets remotes here (--clone=false); its output ends with the fork's URL
    forkCommand: (name, host = OWN_HOST) => cmd(['repo', 'fork', github.cliTarget({ host, path: name }), '--clone=false']),
    parseForkUrl: (out) => (String(out || '').match(/https:\/\/\S+/g) || []).slice(-1)[0] || null,

    // ---- git's push access (#79, workspace.js pushableUrl / checkPushAccess): the command that makes git push
    // over HTTPS with the CLI's login
    setupGitCommand: () => cmd(['auth', 'setup-git']),
    // #198: whether the CLI is logged in to a host (exit 0), and its git credential helper (one clone's own
    // `credential.<url>.helper`, never the global config)
    authStatusCommand: (host) => cmd(['auth', 'status', '--hostname', host]),
    credentialHelperCommand: () => cmd(['auth', 'git-credential']),

    // ---- URLs
    // https://host/owner/repo/issues/12 → { host, repo, number }, or null
    parseIssueUrl(url) {
      const m = /^https?:\/\/([^/\s?#]+)\/([^/\s?#]+\/[^/\s?#]+)\/issues\/(\d+)(?:[/?#].*)?$/.exec(String(url ?? '').trim());
      return m ? { host: m[1], repo: m[2], number: +m[3] } : null;
    },
    // https://host/owner/repo/pull/12, https://host/owner/repo/actions/runs/123[/job/4] → { host, repo, kind: 'pr' | 'run', id }, or null
    parseTargetUrl(url) {
      const m = /^https:\/\/([A-Za-z0-9.-]+(?::\d+)?)\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(pull|actions\/runs)\/(\d+)(?:[/?#].*)?$/.exec(String(url ?? '').trim());
      return m ? { host: m[1], repo: m[2], kind: m[3] === 'pull' ? 'pr' : 'run', id: +m[4] } : null;
    },
    // #797: a pull request's URL from its repository's (https://host/owner/repo) and its number
    requestUrl: (repo, number) => `${repo}/pull/${number}`,
  };

  if (typeof module === 'object' && module.exports) module.exports = github;
  else root.PlatformGitHub = github;
})(typeof window !== 'undefined' ? window : globalThis);
