// The local backlog (#35): a project with no remote keeps its issues in the workspace, in
// <workspace>/backlog/<project id>.local-issues.json, apart from the synced cache (<id>.json, which a sync
// rewrites) and the push status (<id>.local.json). Each issue has the shape of a synced one (fetchIssues), with
// `url: null` and `local: true`, so the runs, the roadmap and the Product Owner read it unchanged; its number is
// the next free one in the file (past the platform's numbers known when it is filed). Reading and writing them never
// calls a platform CLI or git: nothing leaves the machine.
// #207: a local issue's identity is `local: true` with its number, shown "L-<n>" (roadmap-model.js issueKey /
// issueLabel), never a bare number: the platform keeps numbering issues and PRs on one counter and later reaches the
// local numbers, so a sync no longer renumbers them. The files a sync renumbered before keep their `was` history,
// which renumberedFrom reads; renumberLocalIssues has no caller in the app since #207: it stays only as the writer of
// that format, which the tests use to build a pre-#207 file. Every copy of a local issue (a roadmap item's, a run's record) carries `local: true`. markLocalRefs gives it to
// the copies saved before #207 (no url, no `local`), as closeMergedLocalIssues always read them.
// packages/engine/domains/backlog/backlog.js readBacklog joins these issues to the synced ones; once a repository
// is added the owner may file them on the platform (fileLocalIssues, backlog:file-local: a preview, then the only
// CLI call here, on the owner's click), which removes the filed ones from here. No push closes a local issue: the run
// that merged it locally does (#73, closeMergedLocalIssues, when the run ends well), with the run and the commit in `closedBy`.
// #38: in simulation (a mock issue run, the Product Owner's simulated Create) a project with no remote still gets its
// issues here, with `simulated: true`: never offered for filing on a platform (fileLocalIssues), never planned for a
// real run (simulatedRefusal: service/areas/backlog.js assignWorkflow, service/areas/roadmap.js dispatch), cleared in one action (clearSimulatedIssues, backlog:clear-simulated).

const fs = require('fs');
const path = require('path');
const {
  ARCHIVED_COLOR,
  execCli,
  filedIssue, // #746 moved to issues.js (epics.js createIssue reads it too); still exported from here
  issueCreateCommand,
  isPrivateSecurityIssue,
  sameLabel,
  taskProgress,
} = require('./issues');
const { ARCHIVED_LABEL, archiveBlockReason } = require('@craftorio/shared/backlog-archive');

const fileOf = (dir, projectId) => path.join(dir, `${path.basename(String(projectId))}.local-issues.json`);
const labelsOf = (labels) => (labels || []).map((l) => (typeof l === 'string' ? { name: l, color: null } : l)).filter((l) => l?.name);

/** The project's local issues, or null when it never had one (no file). */
function readLocalIssues(dir, projectId) {
  try {
    const data = JSON.parse(fs.readFileSync(fileOf(dir, projectId), 'utf8'));
    return Array.isArray(data?.issues) ? data.issues : [];
  } catch { return null; }
}

// #38 `lastNumber`: the highest number the project ever used, so a number freed by a removal (the simulated issues
// cleared) is never given again: a new issue never inherits the runs and the roadmap stage of the removed one
function lastLocalNumber(dir, projectId) {
  try { return Number(JSON.parse(fs.readFileSync(fileOf(dir, projectId), 'utf8'))?.lastNumber) || 0; } catch { return 0; }
}

function writeLocalIssues(dir, projectId, issues) {
  fs.mkdirSync(dir, { recursive: true });
  const lastNumber = Math.max(lastLocalNumber(dir, projectId), ...issues.map((i) => Number(i.number) || 0));
  fs.writeFileSync(fileOf(dir, projectId), JSON.stringify({ projectId: path.basename(String(projectId)), issues, lastNumber }, null, 2));
  return issues;
}

/** #38: a simulated issue (filed by a simulated run) is never real work: the message a real run's refusal gives, or null. */
function simulatedRefusal(issues, labelOf) {
  const ones = (issues || []).filter((i) => i?.simulated).map(labelOf);
  if (!ones.length) return null;
  return `${ones.join(', ')} ${ones.length > 1 ? 'are simulated issues' : 'is a simulated issue'}: only a simulated run takes ${ones.length > 1 ? 'them' : 'it'}.`;
}

/** The local backlog as backlog:get answers it: the synced cache's shape, no platform, no repository. */
function localBacklog(projectId, issues = []) {
  const sorted = [...issues].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return { projectId: path.basename(String(projectId)), platform: null, repo: null, local: true, syncedAt: null, issues: sorted, epics: [] };
}

/**
 * New issue: { number, ... } with the next free number (`taken`: numbers used elsewhere, e.g. the synced ones).
 * #38 `simulated`: filed by a simulated run, marked `simulated: true` (a regular issue has no such key).
 * #746 `parent`: the epic's number, kept as `parent` (the local sub-issue link); `key`: a stable key kept as `key`, a
 * second create with the same key answers the issue already there and writes nothing (a retry never duplicates).
 */
function createLocalIssue(dir, projectId, { title, body = '', labels = [], taken = [], simulated = false, parent = null, key = null }) {
  const name = String(title || '').trim();
  if (!name) throw new Error('An issue needs a title.');
  const issues = readLocalIssues(dir, projectId) || [];
  const keyed = key ? issues.find((i) => i.key === String(key)) : null;
  if (keyed) return keyed;
  const number = Math.max(lastLocalNumber(dir, projectId), ...issues.map((i) => i.number), ...taken.map(Number).filter(Number.isInteger)) + 1;
  const now = new Date().toISOString();
  const text = String(body || '');
  const issue = {
    number, title: name, state: 'open', labels: labelsOf(labels), url: null, local: true, author: null, assignees: [],
    body: text, createdAt: now, updatedAt: now, tasks: taskProgress(text), ...(simulated ? { simulated: true } : {}),
    ...(parent != null && parent !== '' ? { parent: Number(String(parent).replace(/^L-/, '')) || String(parent) } : {}),
    ...(key ? { key: String(key) } : {}),
  };
  writeLocalIssues(dir, projectId, [...issues, issue]);
  return issue;
}

// Changes one local issue with `fn`; throws when it is not a local issue of the project.
function patchLocalIssue(dir, projectId, number, fn) {
  const issues = readLocalIssues(dir, projectId) || [];
  const at = issues.findIndex((i) => i.number === Number(number));
  if (at < 0) throw new Error(`Issue #${number} is not in the local backlog.`);
  const issue = { ...fn(issues[at]), updatedAt: new Date().toISOString() };
  issue.tasks = taskProgress(issue.body);
  issues[at] = issue;
  writeLocalIssues(dir, projectId, issues);
  return issue;
}

/** Edit: a new title and/or body. */
function updateLocalIssue(dir, projectId, number, { title, body } = {}) {
  return patchLocalIssue(dir, projectId, number, (i) => ({
    ...i,
    ...(typeof title === 'string' && title.trim() ? { title: title.trim() } : {}),
    ...(typeof body === 'string' ? { body } : {}),
  }));
}

/** #162: adds the label `name` to a local issue (kept as it is when it already has it). */
function labelLocalIssue(dir, projectId, number, name) {
  return patchLocalIssue(dir, projectId, number, (i) => (labelsOf(i.labels).some((l) => sameLabel(l, name)) ? i : { ...i, labels: [...labelsOf(i.labels), { name, color: null }] }));
}

/** Closes an issue; #73 `closedBy`: { runId, commit } of the run whose local merge closed it (null: a person did). */
function closeLocalIssue(dir, projectId, number, closedBy = null) {
  return patchLocalIssue(dir, projectId, number, (i) => ({ ...i, state: 'closed', closedAt: new Date().toISOString(), ...(closedBy ? { closedBy } : {}) }));
}

// Open again: without what closed it and without the `archived` label (restore and #120's reopen share it)
const openedAgain = ({ closedAt: _closed, closedBy: _by, ...i }) => ({ ...i, state: 'open', labels: (i.labels || []).filter((l) => !sameLabel(l, ARCHIVED_LABEL)) });

/** #120: opens a closed issue again (a test red again on the base after its fix), as a restore does. */
function reopenLocalIssue(dir, projectId, number) {
  return patchLocalIssue(dir, projectId, number, openedAgain);
}

/**
 * #73: closes the open local issues among `refs` (a run's issues, backlog.js runIssues) and answers their numbers.
 * A ref with a url is the platform's issue, even when a local one has its number; an earlier number of a renumbered
 * issue (renumberedFrom) is that issue. One already closed keeps its record.
 */
function closeMergedLocalIssues(dir, projectId, refs, closedBy) {
  const own = (readLocalIssues(dir, projectId) || []).map((i) => ({ ...i, local: true }));
  // #207: a ref marked local, or one saved before #207 with no url (localRefMarker)
  const numbers = new Set((markLocalRefs(refs || [], own) || []).filter((r) => r?.local && !r.url).map((r) => Number(r.number)));
  const open = own.filter((i) => i.state === 'open' && numbers.has(i.number)).map((i) => i.number);
  for (const number of open) closeLocalIssue(dir, projectId, number, closedBy);
  return open;
}

const isLocal = (dir, projectId, number) => (readLocalIssues(dir, projectId) || []).some((i) => i.number === Number(number));

// Each number on its own: { number, ok, error? }, as archiveIssues answers for a synced issue.
function eachIssue(dir, projectId, numbers, fn) {
  return {
    results: (numbers || []).map(Number).map((number) => {
      try {
        fn(number);
        return { number, ok: true };
      } catch (e) { return { number, ok: false, error: e.message }; }
    }),
  };
}

/** Archive (#238's rules): closed with the `archived` label; `issues`: the Backlog's, with their roadmap and run links (the guards). */
function archiveLocalIssues(dir, projectId, { numbers, issues = [] }) {
  const known = new Map((issues || []).filter((i) => i?.local && !i.url).map((i) => [i.number, i])); // #207: the local ones
  return eachIssue(dir, projectId, numbers, (number) => {
    const refused = archiveBlockReason(known.get(number));
    if (refused) throw new Error(refused);
    patchLocalIssue(dir, projectId, number, (i) => ({
      ...i, state: 'closed', closedAt: new Date().toISOString(),
      labels: [...(i.labels || []).filter((l) => !sameLabel(l, ARCHIVED_LABEL)), { name: ARCHIVED_LABEL, color: `#${ARCHIVED_COLOR}` }],
    }));
  });
}

/** Restore: open again, without the `archived` label and what closed it. */
function restoreLocalIssues(dir, projectId, { numbers }) {
  return eachIssue(dir, projectId, numbers, (number) => patchLocalIssue(dir, projectId, number, openedAgain));
}

/**
 * A repository added after the local issues: the local issues whose number a synced issue has (`taken`) get the
 * next free numbers, so no number names two issues. Answers { old: new } ({} when none moved). A moved issue keeps
 * its earlier numbers in `was` (renumberedFrom): the runs and the Discovery card that name them stay its own.
 */
function renumberLocalIssues(dir, projectId, taken = []) {
  const own = readLocalIssues(dir, projectId) || [];
  const used = new Set(taken.map(Number).filter(Number.isInteger));
  let next = Math.max(lastLocalNumber(dir, projectId), ...used, ...own.map((i) => i.number)) + 1;
  const moved = {};
  const issues = own.map((i) => {
    if (!used.has(i.number)) return i;
    moved[i.number] = next;
    return { ...i, number: next++, was: [...(i.was || []), i.number] };
  });
  if (Object.keys(moved).length) writeLocalIssues(dir, projectId, issues);
  return moved;
}

/** The earlier numbers of the renumbered local issues among `issues`: old number → its current one. */
function renumberedFrom(issues = []) {
  const out = new Map();
  for (const i of issues || []) if (i?.local) for (const old of i.was || []) out.set(Number(old), i.number);
  return out;
}

/**
 * #207: the copies of local issues saved before #207 (a roadmap item's, a run's record: no url and no `local`) as
 * local issues: one whose number is a local issue's among `issues` (or an earlier number of a renumbered one,
 * renumberedFrom) gets `local: true` and the current number. A copy with a url, or already local, stays as it is.
 * Answers a function ref → ref (the same object when unchanged).
 */
function localRefMarker(issues = []) {
  const own = (issues || []).filter((i) => i?.local && !i.url);
  const numbers = new Set(own.map((i) => Number(i.number)));
  const moved = renumberedFrom(own);
  return (ref) => {
    if (!ref || typeof ref !== 'object' || ref.url || ref.local) return ref;
    const n = Number(ref.number);
    const number = moved.get(n) ?? (numbers.has(n) ? n : null);
    return number == null ? ref : { ...ref, number, local: true };
  };
}

/**
 * #207: `refs` with the copies of local issues saved before #207 marked (localRefMarker of `issues`, or the marker
 * itself); the same array when none changed (and anything that is not a list as it is).
 */
function markLocalRefs(refs, issues) {
  if (!Array.isArray(refs) || !refs.length) return refs;
  const mark = typeof issues === 'function' ? issues : localRefMarker(issues);
  const out = refs.map(mark);
  return out.some((r, n) => r !== refs[n]) ? out : refs;
}

/**
 * The issue workflow's run on a project with no remote (workflows/issue.yaml): the drafts the owner approved
 * (steps.write.output.issues) go into the local backlog, as its filer would have filed them. `create` and
 * `create_assign` add each draft; `add_to` appends the addition (or the draft's body) to the local issue it names.
 * Answers the filer's `filed` shape: [{ action, number, url: '', title }] ([] for any other choice).
 * #38 `simulated`: a simulated run's new drafts are marked simulated.
 */
function fileRunDrafts(dir, projectId, steps = {}, { simulated = false } = {}) {
  const reviewed = steps.review?.output?.choice;
  const choice = reviewed || (steps.file?.output ? 'create' : null);
  const draft = steps.write?.output || {};
  const drafts = (draft.issues || []).filter((i) => String(i?.title || '').trim());
  if (choice === 'add_to') {
    const number = Number(String(steps.review?.output?.feedback || '').match(/#(\d+)/)?.[1]) || Number(draft.existing_issue);
    if (!isLocal(dir, projectId, number)) return [];
    const text = draft.addition || drafts[0]?.body || '';
    const issue = patchLocalIssue(dir, projectId, number, (i) => ({ ...i, body: `${String(i.body || '').trimEnd()}\n\n${text}` }));
    return [{ action: 'edited', number: issue.number, url: '', title: issue.title }];
  }
  if (!['create', 'create_assign'].includes(choice)) return [];
  return drafts.map((d) => {
    const issue = createLocalIssue(dir, projectId, { title: d.title, body: d.body, labels: d.labels, simulated });
    return { action: 'created', number: issue.number, url: '', title: issue.title };
  });
}

/** Drops local issues (filed on the platform since): the others stay. */
function removeLocalIssues(dir, projectId, numbers) {
  const gone = new Set((numbers || []).map(Number));
  return writeLocalIssues(dir, projectId, (readLocalIssues(dir, projectId) || []).filter((i) => !gone.has(i.number)));
}

/** #38: drops every simulated local issue in one call; answers the numbers removed (the regular ones stay). */
function clearSimulatedIssues(dir, projectId) {
  const own = readLocalIssues(dir, projectId) || [];
  const gone = own.filter((i) => i.simulated).map((i) => i.number);
  if (gone.length) removeLocalIssues(dir, projectId, gone);
  return gone;
}

/**
 * Once a repository was added: files the open local issues on its platform, on the owner's click only. `preview`
 * names each issue and the command, and runs nothing. A filed issue leaves the local backlog (the next sync reads it
 * from the platform); one that fails stays, with its error. { preview, issues: [{ number, title, command, url?, error? }] }
 */
async function fileLocalIssues({ dir, projectId, platform, repo, preview = true, exec = execCli }) {
  if (!repo) throw new Error('Add a repository in Projects › Edit first: the local issues are filed there.');
  // #158: a private security issue (a finding of a public repository) is never pushed to the platform; #38 nor a simulated one
  const open = (readLocalIssues(dir, projectId) || []).filter((i) => i.state === 'open' && !i.simulated && !isPrivateSecurityIssue(i));
  const file = path.join(dir, `${path.basename(String(projectId))}.file-local.md`);
  const issues = [];
  const filed = [];
  for (const i of open) {
    const labels = (i.labels || []).map((l) => l.name);
    const command = issueCreateCommand({ platform, repo, title: i.title, labels, file, text: i.body || '' });
    const entry = { number: i.number, title: i.title, command: command.display };
    if (!preview) {
      try {
        fs.writeFileSync(file, i.body || '');
        entry.url = filedIssue(await exec(command.cli, command.args), command).url;
        filed.push(i.number);
      } catch (e) { entry.error = e.message; }
    }
    issues.push(entry);
  }
  if (!preview) {
    fs.rmSync(file, { force: true });
    removeLocalIssues(dir, projectId, filed);
  }
  return { preview: !!preview, issues };
}

// The Product Owner's filing into the local backlog (packages/engine/domains/po/product-owner.js fileDraft): what a
// platform command is for a repository, with `run` instead of a CLI. `run` answers the issue's number (as text).
const LOCAL_DISPLAY = 'add it to the local backlog (in the workspace; nothing is sent to a platform)';

/** A new issue in the local backlog, as a command { local, display, run } (#38 `simulated`: marked simulated). */
function localCreateCommand({ dir, projectId, title, labels = [], text = '', simulated = false }) {
  return { local: true, display: LOCAL_DISPLAY, ...(simulated ? { simulated: true } : {}), run: async () => String(createLocalIssue(dir, projectId, { title, labels, body: text, simulated }).number) };
}

/** A local issue's new body (`replace`) or `text` added at its end (`comment`: a local issue has no comments). */
function localSaveCommand({ dir, projectId, number, mode, text = '' }) {
  return {
    local: true,
    display: LOCAL_DISPLAY,
    run: async () => {
      const add = (i) => (mode === 'comment' ? `${String(i.body || '').trimEnd()}\n\n${text}` : text);
      return String(patchLocalIssue(dir, projectId, number, (i) => ({ ...i, body: add(i) })).number);
    },
  };
}

module.exports = {
  archiveLocalIssues,
  clearSimulatedIssues,
  closeLocalIssue,
  closeMergedLocalIssues,
  createLocalIssue,
  filedIssue,
  fileLocalIssues,
  fileRunDrafts,
  isLocal,
  labelLocalIssue,
  labelsOf,
  localBacklog,
  localCreateCommand,
  localRefMarker,
  localSaveCommand,
  markLocalRefs,
  patchLocalIssue,
  readLocalIssues,
  removeLocalIssues,
  renumberedFrom,
  renumberLocalIssues,
  reopenLocalIssue,
  restoreLocalIssues,
  simulatedRefusal,
  updateLocalIssue,
};
