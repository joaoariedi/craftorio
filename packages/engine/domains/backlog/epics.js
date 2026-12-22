// Epics (#138): the level above the issue in a project's backlog.
// GitHub: an issue labelled `epic` or whose issue type is "Epic" (`typedEpics`, organizations with
// issue types), whose members are its sub-issues (`gh api .../sub_issues`).
// GitLab: a group epic when the project's issues carry one (`epic` in glab's JSON, paid tiers),
// otherwise an issue labelled `epic` whose members carry the scoped label `epic::<slug>` (the epic
// issue carries it too, or its slug is its title's).
// `readEpics` runs on every backlog sync (packages/engine/domains/backlog/backlog.js syncBacklog): each issue gets `epic` (the
// epic's id: `#12` for an issue epic, `&5` for a GitLab group epic) and the cache gets `epics`
// ({ id, number, iid?, groupId?, kind: issue | label | group, slug?, title, url, state, members,
// progress: { open, closed, total } }). A failed read leaves `epicsError`, not a failed sync.
// `applyEpic` creates an epic and/or moves issues into it; it writes to the platform, so it runs
// only on the owner's click (the Product Owner's proposals, packages/engine/domains/po/product-owner.js applyEpicProposal)
// or, for a new issue the PO registers or the issue tracker files (`filedToEpic`), when the project's
// `autoEpic` option is on. A preview never
// calls the CLI: it returns the commands it would run.
// #746 `createIssue` files one issue under an epic (backlog:create-issue with a remote, the owner's "Create issues").

const fs = require('fs');
const path = require('path');
const {
  adapterOf,
  cliTarget,
  ensureLabel,
  execCli,
  fetchIssue,
  filedIssue,
  issueCreateCommand,
  parseRepoUrl,
  repoLabels,
  runCommand,
  triageLabel,
} = require('./issues');
const { namesOf } = require('@craftorio/shared/default-workflow');
const Language = require('@craftorio/shared/language');

const EPIC_LABEL = 'epic';
const SCOPE = 'epic::';
const MAX_EPICS = 60;
const EPIC_COLOR = '5319E7';

const names = (issue) => (issue?.labels || []).map((l) => String(typeof l === 'string' ? l : l?.name || '').trim());
const isEpicIssue = (issue) => names(issue).some((n) => n.toLowerCase() === EPIC_LABEL);
const scopedSlug = (issue) => names(issue).find((n) => n.toLowerCase().startsWith(SCOPE))?.slice(SCOPE.length).trim().toLowerCase() || null;

/** A label-friendly slug of an epic's title: "Run safety and recovery" → run-safety-and-recovery. */
function slugify(title) {
  return String(title || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'epic';
}

// gh api / glab api need the path without the host, and the host apart for a self-hosted server.
function apiTarget(platform, repo) {
  const parsed = parseRepoUrl(repo);
  if (!parsed) throw new Error(`The project's repository is not a recognizable git URL: ${repo || '(none)'}`);
  return { path: parsed.path, host: parsed.host, hostArgs: platformOf(platform).apiHostArgs(parsed) };
}

// The adapter of an epic-capable platform (packages/shared/platforms/), or an error.
function platformOf(platform) {
  const p = adapterOf(platform);
  if (!p) throw new Error('Epics need GitHub or GitLab.');
  return p;
}

/**
 * The issues (open and closed, like the sync) whose GitHub issue type is "Epic" (organizations with
 * issue types): `gh issue list` cannot return the type, the REST issues list does (`type.name`). A
 * repository without issue types (or a failed read) gives none: the `epic` label still works.
 */
async function typedEpics({ platform, repo, exec = execCli }) {
  try {
    const p = platformOf(platform);
    return p.parseTypedEpics(await runCommand(exec, p.typedEpicsCommand(apiTarget(platform, repo))));
  } catch {
    return new Set();
  }
}

/** The member numbers of a GitHub epic: its sub-issues of the same repository. */
async function subIssues({ platform, repo, number, exec = execCli }) {
  const p = platformOf(platform);
  const t = apiTarget(platform, repo);
  return p.parseSubIssues(await runCommand(exec, p.subIssuesCommand(t, number)), t);
}

const progressOf = (members, byNumber) => {
  const states = members.map((n) => byNumber.get(n)?.state).filter(Boolean);
  return { open: states.filter((s) => s === 'open').length, closed: states.filter((s) => s !== 'open').length, total: members.length };
};

/**
 * Reads the epics of a synced repository: { issues (each member with `epic`), epics, epicsError }.
 * `issues` come from fetchIssues (packages/engine/domains/backlog/issues.js) (GitLab group epics from their `groupEpic`).
 */
// GitHub: the epic issues (labelled or typed) and their sub-issues → { epics, epicsError }
async function subIssueEpics({ platform, repo, issues, isEpic, exec }) {
  const epics = [];
  let epicsError = null;
  const found = issues.filter(isEpic).slice(0, MAX_EPICS);
  for (const e of found) {
    let members = [];
    try {
      members = await subIssues({ platform, repo, number: e.number, exec });
    } catch (err) {
      epicsError = `Sub-issues could not be read: ${err.message}`;
      break;
    }
    epics.push({ id: `#${e.number}`, number: e.number, kind: 'issue', title: e.title, url: e.url, state: e.state, members: members.filter((n) => n !== e.number) });
  }
  // an epic whose read failed still lists, with no members
  for (const e of found.slice(epics.length)) epics.push({ id: `#${e.number}`, number: e.number, kind: 'issue', title: e.title, url: e.url, state: e.state, members: [] });
  return { epics, epicsError };
}

// GitLab: the group epics the issues carry, then the label epics (members: epic::<slug>) → { epics, epicsError }
async function labelEpics({ issues }) {
  const groups = new Map();
  for (const i of issues) {
    const g = i.groupEpic;
    if (!g?.iid) continue;
    const id = `&${g.iid}`;
    if (!groups.has(id)) groups.set(id, { id, number: null, iid: g.iid, groupId: g.groupId ?? null, kind: 'group', title: g.title || id, url: g.url || null, state: 'open', members: [] });
    groups.get(id).members.push(i.number);
  }
  const epics = [...groups.values()];
  for (const e of issues.filter(isEpicIssue).slice(0, MAX_EPICS)) {
    const slug = scopedSlug(e) || slugify(e.title);
    const members = issues.filter((i) => i.number !== e.number && !isEpicIssue(i) && scopedSlug(i) === slug).map((i) => i.number);
    epics.push({ id: `#${e.number}`, number: e.number, kind: 'label', slug, title: e.title, url: e.url, state: e.state, members });
  }
  return { epics, epicsError: null };
}

// how each platform's epics are read: the adapter's `epics`
const EPIC_READERS = { labels: labelEpics, 'sub-issues': subIssueEpics };

async function readEpics({ platform, repo, issues, exec = execCli }) {
  const byNumber = new Map(issues.map((i) => [i.number, i]));
  const read = EPIC_READERS[adapterOf(platform)?.epics];
  const typed = read === subIssueEpics && issues.length ? await typedEpics({ platform, repo, exec }) : new Set();
  const isEpic = (i) => isEpicIssue(i) || typed.has(i.number);
  const { epics, epicsError } = read ? await read({ platform, repo, issues, isEpic, exec }) : { epics: [], epicsError: null };
  const memberOf = new Map();
  for (const e of epics) {
    e.progress = progressOf(e.members, byNumber);
    for (const n of e.members) if (!memberOf.has(n)) memberOf.set(n, e.id);
  }
  const out = issues.map((i) => {
    const next = { ...i };
    delete next.groupEpic;
    if (memberOf.has(i.number)) next.epic = memberOf.get(i.number);
    if (isEpic(i)) next.isEpic = true;
    return next;
  });
  return { issues: out, epics, epicsError };
}

// The command as shown in a preview (long texts replaced).
const display = (cli, args, text) => `${cli} ${args.map((a) => (text && a === text ? '<document>' : /\s/.test(a) ? `"${a}"` : a)).join(' ')}`;

// A new epic's body line in the issues language (#328), per platform (packages/shared/language.js).
const epicBodyLine = (p, issuesLanguage) => Language.issueHeadings(issuesLanguage).epic[p.id];

/**
 * Creates an epic and/or places issues in it, on the owner's click.
 * epic: { id } of an existing epic (from `epics`), or { title, goal } for a new one.
 * issues: the member numbers to move into it (an issue in another epic moves).
 * dir: where the text sent is kept (gh reads the new epic's body from a file there).
 * issuesLanguage (#328): the language of a new epic's body line.
 * Returns { preview, commands: string[], epic: { id, number, title, url }, linked: number[] }.
 * @param {{ platform: string, repo: string, epic: any, issues?: number[], epics?: any[], dir: string, preview?: boolean,
 *   issuesLanguage?: string | null, exec?: Function }} args
 */
async function applyEpic({ platform, repo, epic, issues = [], epics = [], dir, preview = false, issuesLanguage = null, exec = execCli }) {
  const p = platformOf(platform);
  const subIssueStyle = p.epics === 'sub-issues';
  const members = [...new Set((issues || []).map(Number).filter(Boolean))];
  const existing = epic?.id ? epics.find((e) => e.id === epic.id) : null;
  if (epic?.id && !existing) throw new Error(`Unknown epic ${epic.id}: sync the backlog again.`);
  const title = String(existing?.title || epic?.title || '').trim();
  if (!title) throw new Error('The epic has no title.');
  const commands = [];
  const run = async ({ cli, args }, text) => {
    commands.push(display(cli, args, text));
    return preview ? '' : String(await exec(cli, args) || '');
  };
  const t = apiTarget(platform, repo);
  const target = cliTarget(platform, repo);
  // GitLab group epics when the project already has some: a new epic goes to the same group
  const groupId = subIssueStyle ? null : epics.find((e) => e.kind === 'group' && e.groupId)?.groupId;
  let made = existing ? { id: existing.id, number: existing.number, title, url: existing.url, kind: existing.kind, slug: existing.slug, iid: existing.iid, groupId: existing.groupId } : null;
  if (!made) {
    const goal = String(epic?.goal || '').trim();
    const body = `${goal ? `${goal}\n\n` : ''}${epicBodyLine(p, issuesLanguage)}\n`;
    if (groupId) {
      const out = await run(p.groupEpicCreateCommand(t, groupId, title, body), `description=${body}`);
      const json = preview ? {} : JSON.parse(out || '{}');
      made = { id: `&${json.iid ?? '?'}`, number: null, iid: json.iid ?? null, groupId, kind: 'group', title, url: json.web_url || null };
    } else {
      const slug = slugify(title);
      const labels = subIssueStyle ? [EPIC_LABEL] : [EPIC_LABEL, `${SCOPE}${slug}`];
      if (p.readsLabels) {
        const known = preview ? [] : await repoLabels({ platform, repo, exec });
        if (!known.some((n) => n.toLowerCase() === EPIC_LABEL)) {
          await run(p.labelCreateCommand({ target, name: EPIC_LABEL, color: EPIC_COLOR, description: 'An epic: its sub-issues are its members', force: true }));
        }
      }
      const file = path.join(dir || '.', `${new Date().toISOString().replace(/[:.]/g, '-')}-epic-${slug}.md`);
      if (!preview && dir) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, body); }
      const out = await run(issueCreateCommand({ platform, repo, title, labels, file, text: body }), body);
      const { url, number: n } = filedIssue(out);
      made ={ id: n ? `#${n}` : '#?', number: n, kind: subIssueStyle ? 'issue' : 'label', slug, title, url };
    }
  }
  const linked = [];
  const result = { id: made.id, number: made.number, title, url: made.url, kind: made.kind };
  try {
    for (const n of members) {
      if (made.number && n === made.number) continue;
      if (subIssueStyle) {
        const id = (await run(p.issueIdCommand(t, n))).trim() || `<id of #${n}>`;
        await run(p.addSubIssueCommand(t, made.number || '<epic>', id));
      } else if (made.kind === 'group') {
        const raw = await run(p.projectIssueCommand(t, n));
        const id = preview ? `<id of #${n}>` : JSON.parse(raw || '{}').id;
        await run(p.groupEpicAddIssueCommand(t, made.groupId, made.iid, id));
      } else {
        // a scoped label replaces the issue's other epic::* label
        await run(p.issueLabelCommand({ target, n: String(n), label: `${SCOPE}${made.slug}`, add: true }));
      }
      linked.push(n);
    }
  } catch (e) {
    // a link failing after the epic exists: the error carries the epic and the issues already linked (no second epic on a retry)
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { epic: result, linked });
  }
  return { preview: !!preview, commands, epic: result, linked };
}

/**
 * #746 One new issue on the platform, under the epic `parent` when given (backlog:create-issue for a project with a
 * remote: the Documents screen's "Create issues"). GitHub: the issue, then linked as the epic's sub-issue
 * (linkToEpic); GitLab (epics by labels): the epic's scoped label `epic::<slug>` (what labelEpics reads as the
 * membership; the slug from `parentTitle`, else the epic read from the platform) and a "Part of #<parent>" line
 * ending its body. The `epic` label is created when the repository lacks it; another missing label the platform
 * refuses to create is left out (#833: a triage label, complexity:n / impact:n / area:*, created with its color,
 * issues.js triageLabel). `dir`: where gh reads the body from.
 * A link failing after the issue exists throws an error carrying `created` (the issue made): the caller keeps it,
 * and a retry links it again (linkToEpic) instead of filing a second issue.
 * Returns { number, title, url }.
 * @param {{ platform: string, repo: string, title: string, body?: string, labels?: string[], parent?: number | null,
 *   parentTitle?: string | null, dir: string, exec?: Function, footer?: string, requireLabels?: boolean }} args
 */
async function createIssue({ platform, repo, title, body = '', labels = [], parent = null, parentTitle = null, dir, exec = execCli, footer = '', requireLabels = false }) {
  const p = platformOf(platform);
  const subIssueStyle = p.epics === 'sub-issues';
  const epicN = epicNumber(parent);
  const text = `${String(body || '').trimEnd()}${epicN && !subIssueStyle ? `\n\nPart of #${epicN}` : ''}${footer ? `\n\n${footer}` : ''}\n`; // i18n-ignore
  const scoped = epicN && !subIssueStyle ? await epicScope({ platform, repo, number: epicN, title: parentTitle, exec }) : null;
  const wanted = scoped ? [...labels, scoped] : labels;
  let known = await repoLabels({ platform, repo, exec });
  for (const name of wanted) {
    const epic = name.toLowerCase() === EPIC_LABEL;
    // #833 a plan's sizes (complexity:n, impact:n, area:*) created with their look; only `epic` must exist
    const label = epic ? { name, color: EPIC_COLOR, description: 'An epic: its sub-issues are its members' } : triageLabel(name);
    known = await ensureLabel({ platform, repo, label, exec, known, optional: !epic && !requireLabels });
  }
  const kept = known ? wanted.filter((l) => known.some((n) => n.toLowerCase() === l.toLowerCase())) : wanted;
  const file = path.join(dir || '.', `${new Date().toISOString().replace(/[:.]/g, '-')}-issue-${slugify(title)}.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  let out;
  try { out = await runCommand(exec, issueCreateCommand({ platform, repo, title, labels: kept, file, text })); } finally { fs.rmSync(file, { force: true }); }
  const { url, number } = filedIssue(out);
  if (!number) throw new Error(`The platform answered no issue for "${title}".`);
  const created = { number, title, url };
  try {
    await linkToEpic({ platform, repo, number, parent: epicN, exec });
  } catch (e) {
    // the issue exists: the error carries it (a retry links it again, never files a second one)
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { created });
  }
  return created;
}

const epicNumber = (parent) => Number(String(parent ?? '').replace(/^#/, '')) || null;

// GitLab: the epic's scoped label `epic::<slug>` (its own, else its title's, as labelEpics reads it); null when the
// epic cannot be read (the "Part of #n" line still links it)
async function epicScope({ platform, repo, number, title, exec }) {
  if (title) return `${SCOPE}${slugify(title)}`;
  try {
    const epic = await fetchIssue({ platform, repo, number, exec });
    return epic?.title ? `${SCOPE}${scopedSlug(epic) || slugify(epic.title)}` : null;
  } catch { return null; }
}

/**
 * #746 Links issue `number` to the epic `parent` as its sub-issue (GitHub); nothing on a platform whose epics are
 * labels (createIssue gave the issue the epic's label) or with no parent. backlog:create-issue calls it again on a
 * retry whose first link failed.
 * @param {{ platform: string, repo: string, number: number, parent?: number | string | null, exec?: Function }} args
 */
async function linkToEpic({ platform, repo, number, parent = null, exec = execCli }) {
  const p = platformOf(platform);
  const epicN = epicNumber(parent);
  if (!epicN || p.epics !== 'sub-issues' || epicN === Number(number)) return;
  const t = apiTarget(platform, repo);
  const id = String(await runCommand(exec, p.issueIdCommand(t, Number(number))) || '').trim();
  await runCommand(exec, p.addSubIssueCommand(t, epicN, id));
}

/**
 * The epic an issue-tracker run (#81) places its created issues in when it ends: the analyzer's
 * `epic` with a `clear` match, after the owner chose create or create_assign at the review gate, or
 * without the gate (`mode: auto`, #133: the review never ran, the drafts were created as they were).
 * Only an existing epic: the issue tracker never creates one. Null otherwise. The service applies it
 * only when the project's autoEpic option is on and the epic is in the synced cache.
 * @returns {{ epic: string, numbers: number[] } | null}
 */
function filedToEpic({ workflow, status, steps } = {}) {
  // #648: the issue workflow, and the issue tracker's old runs (issue-tracker is now its alias)
  if (!namesOf('issue.yaml').includes(workflow) || status !== 'success') return null;
  const choice = steps?.review?.output ? steps.review.output.choice : steps?.file?.output ? 'create' : null;
  if (!['create', 'create_assign'].includes(choice)) return null;
  const epic = steps.analyze?.output?.epic;
  const id = String(epic?.id || '').trim();
  if (epic?.match !== 'clear' || !/^[#&]\d+$/.test(id)) return null;
  const numbers = [...new Set((steps.file?.output?.filed || []).filter((f) => f?.action === 'created' && Number.isInteger(f.number) && f.number > 0).map((f) => f.number))];
  return numbers.length ? { epic: id, numbers } : null;
}

module.exports = {
  applyEpic,
  createIssue,
  EPIC_LABEL,
  filedToEpic,
  isEpicIssue,
  linkToEpic,
  readEpics,
  slugify,
  subIssues,
  typedEpics,
};
