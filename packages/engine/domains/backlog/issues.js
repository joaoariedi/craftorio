// Issues as the git platform gives them (#345: moved down from packages/engine/domains/backlog/backlog.js so packages/engine/domains/backlog/epics.js and
// packages/engine/domains/roadmap/roadmap.js no longer require the backlog, which requires them; packages/engine/domains/backlog/backlog.js re-exports all).
// - PLATFORMS, parseRepoUrl, platformOfHost, cliTarget (cliTargetOrName: an owner/name too): a repository URL read for gh (GitHub) / glab (GitLab);
// - execCli: runs a platform CLI; fetchIssues / fetchIssue: the issues, normalized (taskProgress, #381 the `links` of
//   the body's `## Depends on` / `## Blocks`, packages/shared/issue-links.js); a repository
//   with Issues turned off rejects with `issuesDisabled: true` on the error (#845, the adapter's issuesDisabled);
// - issueCreateCommand, repoLabels, ensureLabel (a missing label created first): filing or labelling an issue;
//   #833 triageLabel(name): the color and description a missing complexity:n / impact:n / area:* label gets;
//   #1048 estimateGroup(name): which of those three a label is, or null;
//   #90: each synced issue carries its author's association and `outside` (issue-author.js withAuthors);
// - issueFields, itemIssues, withSyncedText: the read-only copies queue and roadmap items keep (#168);
// - ARCHIVED_COLOR, sameLabel: the `archived` label of the synced and the local archive (#238, #35);
// - isPrivateSecurityIssue: a local issue of a Security finding (#158), never pushed, its run's commits neutral.
// The commands and JSON of each platform come from its adapter (packages/shared/platforms/, #351):
// adapterOf (the adapter of a syncing platform, or null), runCommand ({ cli, args } with an exec),
// commandDisplay (a command as a preview shows it).

const { resolveCommand } = require('../../engine/providers');
const { execShim } = require('../machine/shell');
const Platforms = require('@craftorio/shared/platforms');
const { isLocalRef } = require('@craftorio/shared/roadmap-model');
const { parseIssueLinks } = require('@craftorio/shared/issue-links');
const { trustFields, withAuthors } = require('./issue-author');
const { LABEL: SECURITY_LABEL } = require('../security');

// the backlog's platforms: the adapters, and Bitbucket (no sync yet)
const PLATFORMS = {
  ...Object.fromEntries(Platforms.PLATFORMS.map((p) => [p.id, { label: p.label, cli: p.cli, host: p.host }])),
  bitbucket: { label: 'Bitbucket', cli: null, host: 'bitbucket.org' },
};
const { DEFAULT_PLATFORM } = Platforms;
const MAX_ISSUES = 300;

// a repository URL → { host, path: 'owner/repo' } or null (the registry's, shared with the renderer: #641)
const { parseRepoUrl } = Platforms;

// The platform a well-known host belongs to (self-hosted hosts: unknown).
const platformOfHost = (host) => Object.keys(PLATFORMS).find((p) => PLATFORMS[p].host === host) || null;

// Progress of the markdown task list in an issue body ("- [ ]" / "- [x]").
function taskProgress(body) {
  const boxes = String(body || '').match(/^\s*[-*+] \[[ xX]\]/gm) || [];
  return { done: boxes.filter((b) => /\[[xX]\]/.test(b)).length, total: boxes.length };
}

// The `archived` label's colour (hex, without '#', as the platform CLIs take it) and a label name test,
// shared by the synced archive (backlog.js) and the local one (local-backlog.js, #35).
const ARCHIVED_COLOR = 'ededed';
const sameLabel = (l, name) => String(l?.name ?? l).toLowerCase() === name;
// #158: a private security issue: a local one (no URL) labelled `security` (security-issue.js LABEL), a finding of a
// public repository; it is never pushed to the platform (local-backlog.js fileLocalIssues) and its run's commits stay
// neutral (backlog.js securityNotice)
const isPrivateSecurityIssue = (i) => !!i && !i.url && (i.labels || []).some((l) => sameLabel(l, SECURITY_LABEL));

// The platform's issues (the adapter's parseIssue) with their task progress and (#381) dependency links.
function normalize(adapter, raw) {
  return raw.map((i) => {
    const issue = adapter.parseIssue(i);
    return { ...issue, tasks: taskProgress(issue.body), links: parseIssueLinks(issue.body) };
  });
}

// { cli, args } run with `exec`
const runCommand = (exec, c) => exec(c.cli, c.args);

// The adapter of a platform that syncs (packages/shared/platforms/), or null.
const adapterOf = (platform) => Platforms.findPlatform(platform);

// Runs a platform CLI and resolves with its stdout.
function execCli(cli, args) {
  const r = resolveCommand(cli);
  if (!r) return Promise.reject(new Error(`The ${cli} CLI is not installed (see Settings › Agents & CLIs).`));
  return new Promise((resolve, reject) => {
    execShim(r.file, args, { windowsHide: true, timeout: 60000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cli} ${args.slice(0, 2).join(' ')} failed: ${String(stderr || err.message).trim()}`));
      else resolve(stdout);
    });
  });
}

// How many issues the repository has, or null: the count is only for the screen, so it never fails the read.
async function readIssueCount(p, parsed, exec) {
  try { return p.parseIssueCount(await runCommand(exec, p.issueCountCommand(parsed))); } catch { return null; }
}

// #781: the raw list read in the adapter's steps, reporting { what, read, total } after each one; total is null
// until the count answers, and never above what the steps can read. A repository smaller than the first step
// costs one list call, as the single read does.
async function readIssueSteps(p, parsed, exec, onProgress) {
  const steps = p.issueListSteps(p.cliTarget(parsed), MAX_ISSUES);
  let raw = [];
  let total = null;
  let reading = true;
  const report = () => onProgress({ what: 'issues', read: raw.length, total: total === null ? null : Math.max(total, raw.length) });
  // not awaited: the list does not wait for the count
  readIssueCount(p, parsed, exec).then((count) => {
    if (count === null || !reading) return;
    total = Math.min(count, steps.at(-1).upTo);
    report();
  });
  try {
    for (const step of steps) {
      const answer = JSON.parse((await runCommand(exec, step)) || '[]');
      raw = step.adds ? [...raw, ...answer] : answer;
      if (raw.length < step.upTo) break;
      report();
    }
  } finally {
    reading = false;
  }
  return raw;
}

// #90: who wrote the listed issues (the adapter's authors read). A read that fails answers no authors and its
// error: an issue whose author stays unknown is outside (issue-author.js, fail closed), and the sync keeps the
// association it knew (backlog.js syncBacklog, authorsError)
// #277: GitHub's read also carries the native issue types; a host without that field is asked again without it
async function readAuthors(p, parsed, list, exec) {
  const numbers = list.map((i) => i.number);
  const read = async (types) => {
    const c = p.issueAuthorsCommand(parsed, numbers, { types });
    return c ? p.parseIssueAuthors(await runCommand(exec, c)) : [];
  };
  try {
    try { return { authors: await read(true), error: null }; } catch (e) {
      if (!p.issueTypesMissing?.(e.message)) throw e;
      return { authors: await read(false), error: null };
    }
  } catch (e) {
    console.error('issue authors:', e.message);
    return { authors: [], error: e.message || String(e) };
  }
}

/**
 * Fetches every issue (open and closed, newest first, up to MAX_ISSUES) of a repository.
 * #781: with onProgress the list is read in steps, for a count that grows on screen; the steps read more, so only a
 * sync someone watches asks for them.
 * @param {{ platform: string, repo: string, exec?: (cli: string, args: string[]) => Promise<string>, onProgress?: Function }} opts
 */
async function fetchIssues({ platform, repo, exec = execCli, onProgress }) {
  const p = adapterOf(platform);
  if (!p && PLATFORMS[platform]) throw new Error(`${PLATFORMS[platform].label} sync is not available yet. Pick GitHub or GitLab.`);
  if (!p) throw new Error(`Unknown backlog platform: ${platform}`);
  const parsed = parseRepoUrl(repo);
  if (!parsed) throw new Error(`The project's repository is not a recognizable git URL: ${repo || '(none)'}`);
  const owner = platformOfHost(parsed.host);
  if (owner && owner !== p.id) throw new Error(`The project's repository is on ${parsed.host}; pick ${PLATFORMS[owner].label} to sync it.`);

  try {
    const list = onProgress ? normalize(p, await readIssueSteps(p, parsed, exec, onProgress))
      : normalize(p, JSON.parse((await runCommand(exec, p.issueListCommand(p.cliTarget(parsed), MAX_ISSUES))) || '[]'));
    const { authors, error } = await readAuthors(p, parsed, list, exec);
    // the list carries the failed read's message (authorsError) for the sync's note
    return Object.assign(withAuthors(list, authors), error ? { authorsError: error } : {});
  } catch (e) {
    // #845: Issues turned off is a setting of the repository: the error says so (issuesDisabled), with its message
    if (p.issuesDisabled(e.message)) e.issuesDisabled = true;
    throw e;
  }
}

// The --repo value of gh/glab for a repository URL (same rules as fetchIssues).
function cliTarget(platform, repo) {
  const p = adapterOf(platform);
  if (!p) throw new Error(`Saving to an issue needs GitHub or GitLab (the backlog's platform is ${PLATFORMS[platform]?.label || platform || 'not set'}).`);
  const parsed = parseRepoUrl(repo);
  if (!parsed) throw new Error(`The project's repository is not a recognizable git URL: ${repo || '(none)'}`);
  return p.cliTarget(parsed);
}

// The --repo value for a repository URL, or an owner/name already (base health, seed tools)
function cliTargetOrName(platform, repo) {
  try { return cliTarget(platform, repo); } catch (e) {
    if (adapterOf(platform) && /^[^\s/]+\/\S+$/.test(String(repo || ''))) return String(repo);
    throw e;
  }
}

// The command as shown in a preview: `text` (a document passed as an argument) replaced.
const commandDisplay = ({ cli, args }, text) => `${cli} ${args.map((a) => (a === text ? '<document>' : /\s/.test(a) ? `"${a}"` : a)).join(' ')}`;

/**
 * The CLI call that files a new issue (the Product Owner's Create, #117): gh reads the body from
 * `file` (--body-file), glab takes it as an argument. { cli, args, display }.
 */
function issueCreateCommand({ platform, repo, title, labels = [], file, text }) {
  const target = cliTarget(platform, repo);
  const t = String(title || '').trim();
  if (!t) throw new Error('The issue has no title.');
  const c = adapterOf(platform).issueCreateCommand({ target, title: t, labels, file, text });
  return { ...c, display: commandDisplay(c, text) };
}

/** The repository's label names (GitHub), or null when unknown (GitLab creates missing labels itself). */
async function repoLabels({ platform, repo, exec = execCli }) {
  const p = adapterOf(platform);
  if (!p?.readsLabels) return null;
  return p.parseLabelNames(await runCommand(exec, p.labelListCommand(cliTarget(platform, repo))));
}

/**
 * Creates label `label` ({ name, color, description }) when the repository lacks it (a platform that reads labels;
 * GitLab creates a missing label itself). `known`: the repository's label names already read (else read here).
 * Answers the label names known after it. `optional` (#277, a filing's type label): a creation the platform
 * refuses (no right to add labels on that repository) is logged and answers the names without it, so the label is
 * skipped like any other missing one instead of failing the filing. #1048: `onRefused` gets that refusal's error.
 * `force: false` is for a caller that could not read the labels: a label that turns out to exist is left as it is.
 * @param {{ platform: string, repo: string, label: { name: string, color?: string, description?: string },
 *   exec?: (cli: string, args: string[]) => Promise<any>, known?: string[] | null, optional?: boolean, force?: boolean,
 *   onRefused?: (error: Error) => void }} opts
 * @returns {Promise<string[] | null>}
 */
async function ensureLabel({ platform, repo, label, exec = execCli, known = undefined, optional = false, force = true, onRefused = undefined }) {
  const p = adapterOf(platform);
  if (!p?.readsLabels) return null;
  const names = known === undefined ? await repoLabels({ platform, repo, exec }) : known;
  if ((names || []).some((n) => sameLabel(n, String(label.name).toLowerCase()))) return names;
  const c = p.labelCreateCommand({ target: cliTarget(platform, repo), name: label.name, color: label.color, description: label.description, force });
  try {
    if (c) await runCommand(exec, c);
  } catch (e) {
    const exists = !force && /already exists/i.test(e.message);
    if (!exists && !optional) throw e;
    if (!exists) {
      console.error(`label ${label.name}:`, e.message);
      onRefused?.(e);
      return names;
    }
  }
  return [...(names || []), label.name];
}

// #833 the triage labels' look when a repository lacks them (ensureLabel creates them first): `complexity:n` (the
// Product Owner's size, #162; a plan's issue, docs-signoff.js), `impact:n` and `area:<name>`; any other name bare
const TRIAGE_LABELS = [
  { test: /^refine-on-pull$/i, color: 'fef2c0', description: 'Refresh the technical part after its dependency lands' },
  { test: /^complexity:\d+$/i, color: 'c5def5', description: 'Size of the issue (the Product Owner sizes groups with it)' },
  { test: /^impact:\d+$/i, color: 'fbca04', description: 'How much the issue matters to the people who use the product' },
  { test: /^area:.+$/i, color: 'bfd4f2', description: 'The part of the product the issue changes' },
];
/** The label to ensure for `name`: a triage label with its color and description, else the name only. @param {string} name */
function triageLabel(name) {
  const spec = TRIAGE_LABELS.find((l) => l.test.test(String(name)));
  return spec ? { name: String(name), color: spec.color, description: spec.description } : { name: String(name) };
}

/**
 * #1048 the group of a label that estimates or places an issue ('complexity', 'impact' or 'area'), null for any other.
 * @param {string} name
 */
function estimateGroup(name) {
  const m = /^(?:(complexity|impact):\d+|(area):.+)$/i.exec(String(name));
  return m ? (m[1] || m[2]).toLowerCase() : null;
}

/** One issue, read again from the platform (same shape as fetchIssues). */
async function fetchIssue({ platform, repo, number, exec = execCli }) {
  const target = cliTargetOrName(platform, repo); // #381: an owner/name too (issue-links.js)
  const p = adapterOf(platform);
  const out = await runCommand(exec, p.issueViewCommand(target, String(Number(number))));
  return normalize(p, [JSON.parse(out)])[0];
}

// An item's copy of an issue (#168: read-only, refreshed by each sync and right before its run starts)
const issueFields = (i) => ({
  number: i.number, url: i.url, title: i.title, body: i.body || '', labels: i.labels || [], updatedAt: i.updatedAt || null,
  knownPullRequests: i.knownPullRequests || [],
  // #207: a local issue's copy says so: it is never the platform's issue with the same number
  ...(isLocalRef(i) ? { local: true } : {}),
  // #90: who wrote it, whether it came from outside and the owner's approval
  ...trustFields(i),
  // #277: the platform's native issue type, read as the issue's type when it has no `type:*` label
  ...(i.issueType ? { issueType: i.issueType } : {}),
  // #381: the issue's dependency links, as the sync read them
  ...(i.links ? { links: i.links } : {}),
});
/** The issues of a queue item: its `issues` (a group), or the item itself. */
const itemIssues = (item) => (Array.isArray(item.issues) && item.issues.length ? item.issues : [issueFields(item)]);

/** The item with its issues as its start read them (`open`: the ones still open), the shape runInputs takes. */
const withIssuesRead = (item, open) => ({ ...item, ...open[0], ...(open.length > 1 ? { issues: open } : { issues: undefined }) });

/**
 * A copy of an issue with the text of `synced` (title, body, labels, updatedAt), or the copy when there is none.
 * #207: a local issue's copy never takes a platform issue's text (nor the other way round).
 */
function withSyncedText(copy, synced) {
  if (!synced || isLocalRef(copy) !== isLocalRef(synced)) return copy;
  return { ...copy, url: synced.url || copy.url, title: synced.title, body: synced.body || '', labels: synced.labels || [], updatedAt: synced.updatedAt || null, ...trustFields(synced), ...(synced.links ? { links: synced.links } : {}) };
}

/** What an issue-create command answered: { url, number } (the number in the platform's URL, or the local backlog's). */
function filedIssue(out, command = {}) {
  const text = String(out || '');
  const url = text.match(/https?:\/\/\S+/)?.[0] || null;
  const number = Number(url?.match(/\/(\d+)\/?$/)?.[1]) || (command.local && Number(text)) || null;
  return { url, number };
}

module.exports = {
  adapterOf,
  ARCHIVED_COLOR,
  cliTarget,
  cliTargetOrName,
  commandDisplay,
  DEFAULT_PLATFORM,
  ensureLabel,
  estimateGroup,
  execCli,
  fetchIssue,
  fetchIssues,
  filedIssue,
  isPrivateSecurityIssue,
  issueCreateCommand,
  issueFields,
  itemIssues,
  MAX_ISSUES,
  parseRepoUrl,
  platformOfHost,
  PLATFORMS,
  repoLabels,
  runCommand,
  sameLabel,
  taskProgress,
  triageLabel,
  withIssuesRead,
  withSyncedText,
};
