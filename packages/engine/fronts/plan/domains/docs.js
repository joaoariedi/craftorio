// Write doc (#647, craftorio-docs intents/2026-10-31-write-doc/spec.md R1, R3, R5, R11, R13): the Documents service, the
// only code that writes a work item's stage documents (the write-doc agents only read). Plain
// synchronous functions, the repository folder first; git runs in that folder with its own config.
// - listItems(dir) → [{ item, title?, stage, docs: [{ doc, file, status, translation }] }] from the front
//   matter of docs/work/<item>/intent.md, spec.md, (#633) plan.md and (#702) test.md once a run wrote it
//   (a `not started` skeleton is not listed) (stage: the latest document's; title: the latest document's
//   heading, #670; issue?: #12, the first document's `issue:` front matter, quotes dropped, when it names
//   a `#N`); [] without docs/work;
// - withIssueStates(items, backlog) (#12): the items with issueState / epicState, the states of the issue
//   and of the epic their `issue:` names, from the Backlog's synced issues (no network call);
// - withDelivery(items, { backlog, onRoadmap, releases }) (#319): the epic's issues, Roadmap place, open PR, release;
// - readDoc(dir, { item, doc }) → { item, doc, status, source: { file, markdown }, translation: { file, markdown } | null };
// - createDoc(dir, { item, doc, title, date, exact?, translated?, lang? }) → { item, doc, commit }: the playbook's
//   skeleton of the document and its pt-BR translation (the sections of DocModel's lint, one line each to write), one
//   commit; #580 `translated: false`, the source alone in `lang` (a project that keeps no translation); a folder that
//   is not a repository yet gets `git init` first;
// #182 a work item's folder is `YYYY-MM-DD-<name>` (its creation day): createDoc dates a new item (`date`,
// else today's local day; `exact`: the id as given), recordIncident's new intent too; listItems and
// listIntents add `name` (without the date) and `date`; every function taking an item accepts an old
// undated id and reads its dated folder (resolveItem), readDoc answering with the dated id;
// - applyDraft(dir, { item, doc, source, translation }) → { commit, problems }: the writer's whole
//   draft, written only when it passes the machine lint (DocModel.lintDoc), else the skeleton stays; #580
//   `translation` null: the source alone; #897 with `images` (the run's, [{ name, path }]) and `run` (its id), they are
//   in the same commit, linked in both languages (docs-images.js), `missing` the names of those that could not be read;
// - #894 restoreDoc(dir, { item, doc, source, translation }): the files back to these texts, no commit;
// - applyRequest(dir, { item, doc, messageId, request?, source: { lines, text }, translation: { lines, text } })
//   → { commit, problems }: the lines swapped in <doc>.md and <doc>.pt-BR.md, ONE commit whose message
//   has the request (subject) and the `Doc-Request: <messageId>` trailer; problems: the lint after it;
//   #569 lines that already say it: { commit: null, unchanged: true, problems }, no commit (the request is covered);
//   #858 only the selected lines change (DocModel.selectionAnswer): a text holding the whole document gives only its
//   selected lines, `outside` (when > 0) the lines it changed elsewhere, left as they were;
// - listChanges(dir, { base?, item?, doc? }) → [{ commit, messageId, subject, files, undone }] one per
//   request, newest last; undoChange(dir, { commit }) → { commit }: a revert with the `Doc-Undo:` trailer;
//   #569 refused: { commit: null, blockedBy: { commit, subject } | null }, the later request in the way;
// - unreviewed(dir, runDir, { base? }) / markReviewed(runDir, commit): the changes not undone and not
//   marked, the marks in <runDir>/docs-reviewed.json;
// - readAt(dir, { item, doc, commit }) → { file, before, after, translation }: the source at the change's parent and
//   at it, #362 translation { file, before, after } the pt-BR text alike (null without one);
// - acceptDoc(dir, { item, doc, approver?, date? }) → { commit, status }: intent → accepted, spec →
//   signed off, plan → accepted (#633), approver and date in both front matters, one commit, the bodies unchanged; already
//   accepted: HEAD, no commit;
// - ensureBranch(dir, branch): a detached checkout (a run's worktree) gets that branch, else its own.
// #650 (spec R16) Maintain: docs/work/<item>/maintain.md, written by the Monitor and the Night watch, never
// by the writer (readDoc and listChanges read it, listItems gives it as the item's `maintain: { file, status }`):
// - recordIncident(dir, { item, date?, source, error, diagnosis?, title? }) → { commit, intent: { item, file } }:
//   a row in the ## Incidents table of maintain.md (and of maintain.pt-BR.md when it exists; maintain.md
//   from the playbook's skeleton when the item has none) and a NEW item docs/work/<new>/intent.md (a
//   draft, English only, named after `title` or the error) whose `from:` and body link back; ONE commit;
// - writePostMortem(dir, { item, intent, text }) → { commit }: a ### <intent> paragraph under ## Post-mortems;
// - listIntents(dir) → [{ item, title?, file, status, from }] every docs/work/<item>/intent.md (from: the
//   link back of an incident's intent, null otherwise), the Documents' Intents tab.
// undoChange refuses (the files as they were, blockedBy) when a later request changed the same lines.
// A request, an item or a document outside docs/work/<item>/ is refused before anything is written.
// A repository without an identity commits as the person at this machine (user.name/user.email given
// to that commit only). git(dir, args) and commit(dir, files, message) are shared with the mockups
// domain (#625, packages/engine/fronts/plan/domains/mockups.js).
// #259 the documents folder: every function reads `folder` from its options (the options object, or the last
// argument of listItems / listIntents), relative to `dir`: DOCS_FOLDER (docs/work) by default, the project's
// own folder in a separate documents repository (packages/engine/domains/project/docs-location.js).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { gitSync } = require('@craftorio/engine/engine/engine-git');
const DocModel = require('@craftorio/shared/doc-model');
const { linkImages, saveImages } = require('./docs-images');
const { DOCS_FOLDER, workItemFolder } = require('@craftorio/engine/engine/work-item');
const { parseRepoUrl } = require('@craftorio/shared/platforms');
const { compareSemver, releaseSemver } = require('@craftorio/engine/domains/releases');
const { gitOut } = require('@craftorio/engine/service/common');

const DOCS = ['intent', 'spec', 'plan']; // #633: the plan, the pre-flow's third document
const LISTED = [...DOCS, 'test']; // #702: test.md (written by the runs, sdlc-record / sdlc-test) is listed, never created here
const READABLE = [...LISTED, 'maintain']; // #650: maintain.md is read and listed, never created or accepted
const MESSAGE_ID = /^[\w.:-]{1,100}$/;
const COMMIT = /^[0-9a-f]{7,40}$/i;
const REQUEST_TRAILER = /^Doc-Request: (\S+)$/m;
const UNDO_TRAILER = /^Doc-Undo: ([0-9a-f]+)$/m;
const REVIEWED_FILE = 'docs-reviewed.json';
// the playbook's sections per document, English then Português (Brasil), in the same order (DocModel's lint reads them)
const SKELETON = DocModel.SECTION_NAMES;
const TITLE = { intent: ['Intent', 'Intenção'], spec: ['Spec', 'Spec'], plan: ['Plan', 'Plano'] };
const TO_WRITE = ['To be written with the writer.', 'A escrever com o Escritor.']; // #806 the pt-BR screen's word
// #259 the folder of the documents (repository-relative, `/`) and its full path
const docsFolder = (folder) => String(folder || DOCS_FOLDER).replace(/\/+$/, '');
const workDir = (dir, folder) => path.join(dir, ...docsFolder(folder).split('/'));
// #264 a front matter status without its inline YAML comment (`proposed # note` → `proposed`); the file is untouched
const statusOf = (value) => String(value || '').replace(/\s+#.*$/, '').trim();

function git(dir, args) {
  return gitSync(dir, args, { stderr: 'pipe' }).trim();
}
const gitOrNull = gitOut;

// -c user.name/user.email when the repository has no identity of its own: the person at this
// machine, whose requests these commits are (identityArgs of worktree.js is the engine's own, async)
function identity(dir) {
  if (gitOrNull(dir, ['config', 'user.name']) && gitOrNull(dir, ['config', 'user.email'])) return [];
  let name = 'owner';
  try { name = os.userInfo().username || name; } catch { /* no user info */ }
  return ['-c', `user.name=${name}`, '-c', `user.email=${name}@localhost`];
}

function commit(dir, files, message) {
  git(dir, ['add', '--', ...files]);
  git(dir, [...identity(dir), 'commit', '-q', '-m', message, '--', ...files]);
  return git(dir, ['rev-parse', 'HEAD']);
}

// A run's worktree starts detached at its base: its requests go on this branch (merge: local takes it).
// The same lines as saveWork's in packages/engine/engine/worktree.js, kept synchronous here (that one is async and internal).
function ensureBranch(dir, branch) {
  if (gitOrNull(dir, ['symbolic-ref', '-q', 'HEAD'])) return git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
  git(dir, ['switch', '-q', '-c', branch]);
  return branch;
}

function checkItem(item) {
  const name = String(item ?? '');
  if (!DocModel.isItemName(name)) throw new Error(`Not a work item: ${name}`);
  return name;
}
// #182 the folder an id reads: the exact one, else the dated folder of an old undated id, else the id as given
function resolveItem(dir, item, folder) {
  return workItemFolder(dir, checkItem(item), docsFolder(folder));
}
// the name without the date and the date of a dated id, for the screens
const labelled = (id) => {
  const date = DocModel.itemDate(id);
  return { name: DocModel.itemLabel(id), ...(date ? { date } : {}) };
};
function checkDoc(doc, allowed = DOCS) {
  if (!allowed.includes(doc)) throw new Error(`Not a stage document: ${doc} (${allowed.join(', ')})`);
  return doc;
}

// { item, source, translation }: the item's folder (an old id resolved, #182), the repository-relative
// files of a document (`/`) and their full paths
function files(dir, asked, doc, allowed = DOCS, folder = DOCS_FOLDER) {
  const item = resolveItem(dir, asked, folder);
  const rel = (name) => `${docsFolder(folder)}/${item}/${name}`;
  const source = rel(`${checkDoc(doc, allowed)}.md`);
  const translation = rel(`${doc}.pt-BR.md`);
  const full = (r) => path.join(dir, ...r.split('/'));
  const root = path.join(workDir(dir, folder), item);
  for (const f of [source, translation]) {
    if (path.relative(root, full(f)).startsWith('..')) throw new Error(`Outside ${docsFolder(folder)}/${item}/: ${f}`);
  }
  return { item, source, translation, full };
}
const readText = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
// #670: the item's title, what the owner named it: the document's heading without "Intent: " / "Spec: " / "Plan: ",
// #806 nor the pt-BR "Intenção: " / "Plano: " (TITLE's every prefix), however many ("# Plano: Intenção: Carrinho salvo" → "Carrinho salvo")
const PREFIXES = [...new Set(Object.values(TITLE).flat())].map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const HEADING = new RegExp(`^# (?:(?:${PREFIXES}): )*(.+)$`, 'm');
const titleOf = (text) => {
  const heading = HEADING.exec(text);
  return heading ? heading[1].trim() : null;
};

// #319 the local day of the oldest of the item's stage documents (their files' modification time): the card's
// date of an undated folder (an old one, before #182); a dated folder's date stays its name's
function createdDay(work, name) {
  let oldest = Infinity;
  for (const doc of LISTED) {
    try { oldest = Math.min(oldest, fs.statSync(path.join(work, name, `${doc}.md`)).mtimeMs); } catch { /* not written */ }
  }
  return Number.isFinite(oldest) ? DocModel.localDay(new Date(oldest)) : '';
}

// one item folder's stage documents: { docs, stage, title, summary, issue }
function readItemDocs(work, name, folder) {
  const docs = [];
  let stage = null;
  let title = null;
  let issue = null;
  let summary = '';
  for (const doc of LISTED) {
    const text = readText(path.join(work, name, `${doc}.md`));
    if (text === null) continue;
    const fm = DocModel.frontMatter(text);
    // #702: a plan whose Progress is N of N done is built (sdlc-record sets it too); a status's inline comment is not shown
    const status = (doc === 'plan' ? DocModel.planStatus(text) : statusOf(fm.status)) || 'draft';
    // #702: a test.md no run wrote yet (`not started`, the skeleton) neither advances the stage nor is the latest document
    if (doc === 'test' && status === 'not started') continue;
    docs.push({ doc, file: `${docsFolder(folder)}/${name}/${doc}.md`, status, translation: fm.translation || null });
    stage = fm.stage || doc;
    if (doc !== 'test') title = titleOf(text) || title;
    // #319 the card's one-line summary: the intent's first paragraph under its first H2, from the text in hand
    if (doc === 'intent') summary = DocModel.summaryOf(text);
    // #12 the issue (or the epic's phase issue) the first document names in its `issue:` field
    issue = issue || DocModel.issueRef(fm.issue)?.text || null;
  }
  return { docs, stage, title, summary, issue };
}

function listItems(dir, { folder } = {}) {
  const work = workDir(dir, folder);
  if (!fs.existsSync(work)) return [];
  const items = [];
  for (const entry of fs.readdirSync(work, { withFileTypes: true })) {
    if (!entry.isDirectory() || !DocModel.isItemName(entry.name)) continue;
    const { docs, stage, title, summary, issue } = readItemDocs(work, entry.name, folder);
    // #650: the Maintain stage's document, apart from `docs` (the pre-flow's, whose latest is the row's
    // stage and pill) for the editor's stepper
    const text = docs.length ? readText(path.join(work, entry.name, 'maintain.md')) : null;
    const maintain = text === null ? null : { file: `${docsFolder(folder)}/${entry.name}/maintain.md`, status: statusOf(DocModel.frontMatter(text).status) || 'no incidents' };
    const created = docs.length && !DocModel.itemDate(entry.name) ? createdDay(work, entry.name) : '';
    if (docs.length) items.push({ item: entry.name, ...labelled(entry.name), ...(created ? { created } : {}), ...(title ? { title } : {}), ...(summary ? { summary } : {}), stage, docs, ...(issue ? { issue } : {}), ...(maintain ? { maintain } : {}) });
  }
  return items.sort((a, b) => a.item.localeCompare(b.item));
}

// #12 the items with the platform state of the issue (issueState) and of the epic (epicState) their
// `issue:` names, from the Backlog's synced issues (backlog.readBacklog: { repo, issues: [{ number, state }] },
// closed ones included); a ref to another repository or not in the list gets no state (no network call).
// Limit: the Backlog keeps the newest issues only (MAX_ISSUES, domains/backlog/issues.js), so an old closed
// epic, or a project never synced, has no state: unknown counts as open (Write the plan stays, no Done by epic).
// A phase number without repository (`#629 (phase 1 of epic o/r#628)`) is in its epic's repository.
// the Backlog's synced issue a ref names, null for a ref to another repository or an issue not synced
function backlogIssue(backlog) {
  const issues = Array.isArray(backlog?.issues) ? backlog.issues : [];
  if (!issues.length) return () => null;
  const here = String(parseRepoUrl(backlog.repo)?.path || '').toLowerCase();
  return (ref, repo) => (!ref || (repo && repo.toLowerCase() !== here) ? null : issues.find((i) => Number(i?.number) === Number(ref.number)) || null);
}

function withIssueStates(items, backlog) {
  if (!Array.isArray(backlog?.issues) || !backlog.issues.length) return items;
  const find = backlogIssue(backlog);
  const stateOf = (ref, repo) => {
    const found = find(ref, repo);
    return found?.state ? String(found.state).toLowerCase() : null;
  };
  return items.map((it) => {
    const ref = it.issue ? DocModel.issueRef(it.issue) : null;
    if (!ref) return it;
    const issueState = stateOf(ref, ref.repo || ref.epic?.repo);
    const epicState = ref.epic ? stateOf(ref.epic, ref.epic.repo) : null;
    return { ...it, ...(issueState ? { issueState } : {}), ...(epicState ? { epicState } : {}) };
  });
}

// #319 the Documents card's delivery data (DocModel.itemState), only what the engine already keeps: the epic's issues
// (the synced Backlog's epics[].members: issues [{ number, state, url }]) and whether one is on the Roadmap (roadmap,
// from onRoadmap(number), left out without a Roadmap), the open, non-draft PR of one of them (the Backlog's
// pullRequests: pr { number, url, state: 'open' }, without CI state), the most recent release once all of them
// shipped (release { version }).
// Not known here, so left out: a merged PR waiting for a release, the next release, the build run.
// whether release a shipped after b: its date (releases.json's ISO `date`), else its semver (compareSemver)
function newerRelease(a, b) {
  if (a?.date && b?.date && a.date !== b.date) return String(a.date) > String(b.date);
  const va = releaseSemver(a?.version);
  const vb = releaseSemver(b?.version);
  return !!(va && vb) && compareSemver(va, vb) > 0;
}

function withDelivery(items,{ backlog = null, onRoadmap = null, releases = [] } = {}) {
  const find = backlogIssue(backlog);
  const epics = Array.isArray(backlog?.epics) ? backlog.epics : [];
  const shipped = Array.isArray(releases) ? releases : [];
  return items.map((it) => {
    const ref = it.issue ? DocModel.issueRef(it.issue) : null;
    const epicRef = ref?.epic || ref;
    const own = epicRef ? find(epicRef, epicRef.repo || ref.repo) : null;
    if (!own) return it;
    const members = (epics.find((e) => Number(e?.number) === Number(own.number))?.members || []).map((n) => find({ number: n }, null)).filter(Boolean);
    const out = { ...it };
    if (members.length) {
      out.issues = members.map((i) => ({ number: Number(i.number), state: String(i.state || '').toLowerCase(), ...(i.url ? { url: i.url } : {}) }));
      if (typeof onRoadmap === 'function') out.roadmap = out.issues.some((i) => onRoadmap(i.number));
    }
    const targets = members.length ? members : [own];
    // a draft PR is still the agents' work, not a merge waiting for the owner
    const pull = targets.flatMap((i) => (Array.isArray(i.pullRequests) ? i.pullRequests : [])).find((p) => p?.number && !p.draft);
    if (pull) out.pr = { number: Number(pull.number), state: 'open', ...(pull.url ? { url: pull.url } : {}) };
    const releaseOf = (n) => shipped.find((r) => (r?.issues || []).some((i) => Number(i?.number) === Number(n)));
    const all = targets.map((i) => releaseOf(i.number));
    // shipped once every issue is in a release: the most recent of them
    const latest = all.every(Boolean) ? all.reduce((a, b) => (newerRelease(b, a) ? b : a), all[0]) : null;
    if (latest?.version) out.release = { version: String(latest.version) };
    return out;
  });
}

function readDoc(dir, { item, doc, folder }) {
  const f = files(dir, item, doc, READABLE, folder);
  const markdown = readText(f.full(f.source));
  if (markdown === null) throw new Error(`No ${doc} for ${item} yet.`);
  const translation = readText(f.full(f.translation));
  return {
    item: f.item,
    doc,
    status: statusOf(DocModel.frontMatter(markdown).status) || 'draft',
    source: { file: f.source, markdown },
    translation: translation === null ? null : { file: f.translation, markdown: translation },
  };
}

// a document's skeleton in `lang` (en, else pt-BR's names); `link`: its front matter's line naming the other file
// (`translation: <doc>.pt-BR.md` / `source: <doc>.md`), none for a document without a translation (#580)
function skeleton({ item, doc, title, date, lang, link }) {
  const i = lang === 'en' ? 0 : 1;
  const head = ['---', `item: ${item}`, `stage: ${doc}`, 'status: draft', `date: ${date}`,
    ...(link ? [link] : []), '---', '', `# ${TITLE[doc][i]}: ${title}`, ''];
  const body = SKELETON[doc].flatMap((names) => [`## ${names[i]}`, '', TO_WRITE[i], '']);
  return [...head, ...body].join('\n');
}

// #182 a new item's folder is dated with its creation day (an existing item, dated or found by its old
// id, keeps its folder); `exact`: the id as given (a write-doc run, whose prompts read docs/work/<inputs.item>/)
// #580 `translated` (true by default): the pt-BR translation's skeleton too; false, the source alone, in `lang`
// (the project's language: 'pt-BR' gives the source the Portuguese section names, anything else the English ones)
function createDoc(dir, { item: asked, doc, title, date, exact = false, folder, translated = true, lang = 'en' }) {
  const day = date || DocModel.localDay();
  let item = checkItem(asked);
  if (!exact) {
    const found = resolveItem(dir, asked, folder);
    item = fs.existsSync(path.join(workDir(dir, folder), found)) ? found : DocModel.datedItem(found, day);
  }
  const f = files(dir, item, doc, DOCS, folder);
  if (fs.existsSync(f.full(f.source))) throw new Error(`${f.source} already exists.`);
  if (!fs.existsSync(path.join(dir, '.git')) && gitOrNull(dir, ['rev-parse', '--is-inside-work-tree']) !== 'true') git(dir, ['init', '-q']);
  const name = String(title || f.item).replace(/\s+/g, ' ').trim().slice(0, 200);
  fs.mkdirSync(path.dirname(f.full(f.source)), { recursive: true });
  // `item:` is the folder's name (an old id given with `exact` writes into its dated folder)
  if (!translated) {
    fs.writeFileSync(f.full(f.source), skeleton({ item: f.item, doc, title: name, date: day, lang: lang === 'pt-BR' ? 'pt-BR' : 'en' }));
    return { item: f.item, doc, commit: commit(dir, [f.source], `docs(${f.item}): start the ${doc}`) };
  }
  fs.writeFileSync(f.full(f.source), skeleton({ item: f.item, doc, title: name, date: day, lang: 'en', link: `translation: ${doc}.pt-BR.md` }));
  fs.writeFileSync(f.full(f.translation), skeleton({ item: f.item, doc, title: name, date: day, lang: 'pt-BR', link: `source: ${doc}.md` }));
  return { item: f.item, doc, commit: commit(dir, [f.source, f.translation], `docs(${f.item}): start the ${doc}`) };
}

// #580 a document without a translation (null) is linted alone, its front matter naming none
function lint(doc, source, translation) {
  const problems = DocModel.lintDoc({ kind: doc, markdown: source, translated: translation !== null }).problems;
  return translation === null ? problems : [...problems, ...DocModel.lintTranslation(source, translation)];
}

// #580 `translation` null (a writer's answer without one): the source alone is linted and written
// #897 `images`: the run's attached images ([{ name, path }]), saved in the item's images/ folder in the draft's commit
// and linked where the draft cites them, once it passed the lint
function applyDraft(dir, { item, doc, source, translation, folder, images = [], run }) {
  const f = files(dir, item, doc, DOCS, folder);
  const en = String(source ?? '');
  const pt = translation == null || translation === '' ? null : String(translation);
  // #580: a document that keeps a translation (its skeleton has one) gets none from an answer without it
  if (pt === null && readText(f.full(f.translation)) !== null) return { commit: null, problems: [`The draft has no translation, but ${f.translation} is kept beside it: answer translation_text too.`] };
  const problems = lint(doc, en, pt);
  if (problems.length) return { commit: null, problems };
  const saved = saveImages(path.join(workDir(dir, folder), f.item, 'images'), images, String(run || 'draft'));
  const shots = saved.files.map((name) => `${docsFolder(folder)}/${f.item}/images/${name}`);
  const written = [f.source, ...(pt === null ? [] : [f.translation]), ...shots];
  const missing = saved.missing.length ? { missing: saved.missing } : {};
  fs.writeFileSync(f.full(f.source), linkImages(en, saved.links));
  if (pt !== null) fs.writeFileSync(f.full(f.translation), linkImages(pt, saved.links));
  // -f: a project that ignores images still gets the ones its document links to
  if (shots.length) git(dir, ['add', '-f', '--', ...shots]);
  if (!git(dir, ['status', '--porcelain', '--', ...written])) return { commit: null, problems, ...missing };
  return { commit: commit(dir, written, `docs(${f.item}): draft the ${doc}`), problems, ...missing };
}

// #894 a document's files back to these texts after a write that failed halfway (no commit)
function restoreDoc(dir, { item, doc, source, translation, folder }) {
  const f = files(dir, item, doc, DOCS, folder);
  fs.writeFileSync(f.full(f.source), source);
  if (translation !== null) fs.writeFileSync(f.full(f.translation), translation);
  gitOrNull(dir, ['add', '--', f.source, ...(translation === null ? [] : [f.translation])]);
}

const checkLines = (l, what) => {
  const start = Number(l?.start);
  const end = Number(l?.end);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) throw new Error(`Invalid lines of the ${what}.`);
  return { start, end };
};

function applyRequest(dir, { item, doc, messageId, request, source, translation, folder }) {
  const f = files(dir, item, doc, DOCS, folder);
  if (!MESSAGE_ID.test(String(messageId ?? ''))) throw new Error('A request needs its message id.');
  const en = readText(f.full(f.source));
  if (en === null) throw new Error(`No ${doc} for ${item} yet.`);
  const pt = readText(f.full(f.translation));
  const changed = [f.source];
  // #858 only the selected lines change: an answer holding the rest of the document gives only its selected lines
  const apply = (md, lines, what, text) => {
    const at = checkLines(lines, what);
    const answer = DocModel.selectionAnswer(md, at, String(text ?? ''));
    return { md: DocModel.replaceLines(md, at, answer.text), outside: answer.outside };
  };
  const en2 = apply(en, source?.lines, 'source', source?.text);
  const nextEn = en2.md;
  let nextPt = pt;
  let outside = en2.outside;
  if (translation && pt !== null) {
    const pt2 = apply(pt, translation.lines, 'translation', translation.text);
    nextPt = pt2.md;
    outside = Math.max(outside, pt2.outside);
    changed.push(f.translation);
  }
  const flagged = outside ? { outside } : {};
  fs.writeFileSync(f.full(f.source), nextEn);
  if (nextPt !== pt) fs.writeFileSync(f.full(f.translation), nextPt);
  // #569 the lines already said it: nothing to commit, the request is covered (never git's "nothing to commit" error)
  if (!git(dir, ['status', '--porcelain', '--', ...changed])) return { commit: null, unchanged: true, ...flagged, problems: lint(doc, nextEn, nextPt) };
  const subject = DocModel.requestSubject(request || `edit the ${doc}`);
  const sha = commit(dir, changed, `docs(${f.item}): ${subject}\n\nDoc-Request: ${messageId}`);
  return { commit: sha, ...flagged, problems: lint(doc, nextEn, nextPt) };
}

function listChanges(dir, { base, item, doc, folder } = {}) {
  if (base && !COMMIT.test(String(base))) throw new Error('Not a commit.');
  const range = base ? `${base}..HEAD` : 'HEAD';
  const root = docsFolder(folder);
  const scope = item ? [`${root}/${resolveItem(dir, item, folder)}/${doc ? `${checkDoc(doc, READABLE)}.` : ''}`] : [`${root}/`];
  const out = gitOrNull(dir, ['log', '--reverse', '--format=%x1e%H%x1f%B%x1f', '--name-only', range, '--', ...scope.map((s) => (s.endsWith('/') ? s : `${s}*`))]);
  if (!out) return [];
  const records = out.split('\x1e').filter(Boolean).map((rec) => {
    const [hash, body, names] = rec.split('\x1f');
    return { commit: hash.trim(), body: body || '', files: String(names || '').split('\n').map((s) => s.trim()).filter(Boolean) };
  });
  const undone = new Set(records.map((r) => r.body.match(UNDO_TRAILER)?.[1]).filter(Boolean));
  return records.filter((r) => REQUEST_TRAILER.test(r.body)).map((r) => ({
    commit: r.commit,
    messageId: r.body.match(REQUEST_TRAILER)[1],
    subject: r.body.split('\n')[0].replace(/^docs\([^)]*\): /, ''),
    files: r.files,
    undone: undone.has(r.commit),
  }));
}

// does undoing `full` apply on top of `rev`? (a revert is the merge of full^ into rev with full as the base)
// true / false (a conflict) / null (git could not say: no merge-tree --merge-base before git 2.40)
function revertApplies(dir, full, rev) {
  try {
    git(dir, ['merge-tree', '--write-tree', '--quiet', `--merge-base=${full}`, rev, `${full}^`]);
    return true;
  } catch (e) {
    return e.status === 1 ? false : null;
  }
}

// #569 the later request in the way of undoing `full` ({ commit, subject }), null when none is found: walking the
// commits after it from the oldest, the one from which the undo conflicts until HEAD (every request of a document
// touches the same file, so the newest one is not the one that rewrote the lines); a request already undone is never named
function blockerOf(dir, full, changed) {
  const out = gitOrNull(dir, ['log', '--reverse', '--format=%x1e%H%x1f%B', `${full}..HEAD`, '--', ...changed]) || '';
  const records = out.split('\x1e').filter(Boolean).map((rec) => {
    const [hash, body = ''] = rec.split('\x1f');
    return { commit: hash.trim(), body };
  });
  const undone = new Set(records.map((r) => r.body.match(UNDO_TRAILER)?.[1]).filter(Boolean));
  const requests = records.filter((r) => REQUEST_TRAILER.test(r.body) && !undone.has(r.commit));
  let from = null;
  for (const r of records) {
    const applies = revertApplies(dir, full, r.commit);
    if (applies === null) { from = requests[requests.length - 1] || null; break; }
    if (applies) from = null;
    else if (!from) from = r;
  }
  const later = from && requests.includes(from) ? from : null;
  return later ? { commit: later.commit, subject: later.body.split('\n')[0].replace(/^docs\([^)]*\): /, '') } : null;
}

function undoChange(dir, { commit: sha }) {
  if (!COMMIT.test(String(sha ?? ''))) throw new Error('Not a commit.');
  const body = git(dir, ['log', '-1', '--format=%B', sha]);
  const id = body.match(REQUEST_TRAILER)?.[1];
  if (!id) throw new Error(`${sha} is not a change by request.`);
  const full = git(dir, ['rev-parse', sha]);
  const changed = git(dir, ['show', '--name-only', '--format=', full]).split('\n').map((s) => s.trim()).filter(Boolean);
  try {
    git(dir, ['revert', '--no-commit', full]);
  } catch {
    // a later request changed the same lines: the files go back as they were, nothing is undone; #569 the answer
    // names the later change in the way (the screen says it in the interface's language, with an action)
    gitOrNull(dir, ['revert', '--abort']);
    return { commit: null, blockedBy: blockerOf(dir, full, changed) };
  }
  const subject = body.split('\n')[0].replace(/^docs\(([^)]*)\): /, 'docs($1): undo ');
  return { commit: commit(dir, changed, `${subject}\n\nDoc-Undo: ${full}`) };
}

// #671 the source markdown before a change and at it (the editor's Diff tab, mock-3); '' where the file
// did not exist. #362 `translation`: the pt-BR text before and at it (the change review in the language shown),
// null when the change leaves no translation
function readAt(dir, { item, doc, commit: sha, folder }) {
  if (!COMMIT.test(String(sha ?? ''))) throw new Error('Not a commit.');
  const f = files(dir, item, doc, DOCS, folder);
  const at = (rev, file = f.source) => gitOrNull(dir, ['show', `${rev}:${file}`]) || '';
  const tr = { file: f.translation, before: at(`${sha}^`, f.translation), after: at(sha, f.translation) };
  return { item: f.item, doc, commit: sha, file: f.source, before: at(`${sha}^`), after: at(sha), translation: tr.after ? tr : null };
}

const reviewedFile = (runDir) => path.join(runDir, REVIEWED_FILE);
function reviewedSet(runDir) {
  try { return new Set(JSON.parse(fs.readFileSync(reviewedFile(runDir), 'utf8')).commits || []); } catch { return new Set(); }
}

function markReviewed(runDir, sha) {
  if (!COMMIT.test(String(sha ?? ''))) throw new Error('Not a commit.');
  const set = reviewedSet(runDir);
  set.add(sha);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(reviewedFile(runDir), JSON.stringify({ commits: [...set] }, null, 2));
  return [...set];
}

function unreviewed(dir, runDir, opts = {}) {
  const seen = reviewedSet(runDir);
  return listChanges(dir, opts).filter((c) => !c.undone && !seen.has(c.commit));
}

function acceptDoc(dir, { item, doc, approver, date, folder }) {
  const f = files(dir, item, doc, DOCS, folder);
  const status = DocModel.ACCEPTED[doc];
  const fields = {
    status,
    approver: String(approver || gitOrNull(dir, ['config', 'user.name']) || 'owner').replace(/\s+/g, ' ').trim(),
    date: date || DocModel.localDay(),
  };
  const changed = [];
  for (const rel of [f.source, f.translation]) {
    const text = readText(f.full(rel));
    if (text === null) continue;
    fs.writeFileSync(f.full(rel), DocModel.setFrontMatter(text, fields));
    changed.push(rel);
  }
  if (!changed.length) throw new Error(`No ${doc} for ${item} yet.`);
  // accepted already (a second click after the gate's answer failed): nothing new to commit
  if (!git(dir, ['status', '--porcelain', '--', ...changed])) return { commit: git(dir, ['rev-parse', 'HEAD']), status };
  const verb = { spec: 'sign off the spec', plan: 'accept the plan' }[doc] || 'accept the intent';
  return { commit: commit(dir, changed, `docs(${f.item}): ${verb}`), status };
}

// #650 the playbook's maintain.md (craftorio-docs intents/2026-10-31-write-doc/maintain.md), for an item that has none yet
const MAINTAIN = {
  incidents: ['## Incidents', '## Incidentes'],
  empty: 'no incidents',
  postMortems: '## Post-mortems',
};
// the table's "nothing yet" row, in either language (its last cell says "no incidents" / "nenhum incidente")
const EMPTY_ROW = '| — | — | — | — |';
function maintainSkeleton(item) {
  return ['---', `item: ${item}`, 'stage: maintain', 'status: no incidents', '---', '',
    '# Maintain: incidents and post-mortems', '',
    'A Monitor error or a Night watch finding tied to this item comes in here; its diagnosis becomes a new intent, linking back.', '',
    MAINTAIN.incidents[0], '', '| Date | Source | Error | New intent | Fix |', '|---|---|---|---|---|',
    `${EMPTY_ROW} ${MAINTAIN.empty} |`, '', MAINTAIN.postMortems, '',
    'For each resolved incident, a short post-mortem: what happened, the impact, the cause, what was fixed and what changed so it does not happen again.', ''].join('\n');
}

// [start, end) of the lines of the section `heading` (its heading excluded), -1 when it is missing
function sectionRange(rows, heading) {
  const start = rows.findIndex((l) => l.trim() === heading);
  if (start < 0) return [-1, -1];
  const next = rows.findIndex((l, i) => i > start && /^##\s/.test(l));
  return [start + 1, next < 0 ? rows.length : next];
}

// the incident's row in the table of `heading`, in place of the skeleton's "no incidents" row
function addIncidentRow(text, heading, row) {
  const rows = text.split('\n');
  let [start, end] = sectionRange(rows, heading);
  if (start < 0) {
    rows.push('', heading, '', '| Date | Source | Error | New intent | Fix |', '|---|---|---|---|---|');
    [start, end] = [rows.length - 3, rows.length];
  }
  const at = rows.findIndex((l, i) => i >= start && i < end && l.startsWith(EMPTY_ROW));
  if (at >= 0) {
    rows[at] = row;
    return rows.join('\n');
  }
  let last = -1;
  for (let i = start; i < end; i += 1) if (rows[i].startsWith('|')) last = i;
  rows.splice(last < 0 ? end : last + 1, 0, row);
  return rows.join('\n');
}

const cell = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');

// a free item name under docs/work, dated with `day` (#182): the title's, then -2, -3…
function freeItem(dir, title, day, folder) {
  const base = DocModel.itemName(title).slice(0, 60).replace(/-+$/, '') || 'incident';
  for (let n = 1; ; n += 1) {
    const name = DocModel.datedItem(n === 1 ? base : `${base}-${n}`, day);
    if (!fs.existsSync(path.join(workDir(dir, folder), name))) return name;
  }
}

function recordIncident(dir, { item, date, source, error, diagnosis, title, folder: docs }) {
  const root = docsFolder(docs);
  const name = resolveItem(dir, item, docs);
  const folder = path.join(workDir(dir, docs), name);
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new Error(`No work item ${name} in ${root}.`);
  const day = date || DocModel.localDay();
  const what = String(error ?? '').replace(/\s+/g, ' ').trim();
  if (!what) throw new Error('An incident needs its error.');
  const origin = cell(source || 'monitor');
  const headline = String(title || what).replace(/\s+/g, ' ').trim().slice(0, 200);
  const fresh = freeItem(dir, headline, day, docs);
  const intentFile = `${root}/${fresh}/intent.md`;
  const back = `../${name}/maintain.md`;
  const intent = ['---', `item: ${fresh}`, 'stage: intent', 'status: draft', `date: ${day}`, `from: ${back}`, '---', '',
    `# Intent: ${headline}`, '',
    `From an incident of [${name}](${back}) (${origin}, ${day}).`, '',
    `## ${SKELETON.intent[0][0]}`, '', what, '',
    ...(diagnosis ? [String(diagnosis).trim(), ''] : []),
    ...SKELETON.intent.slice(1).flatMap((names) => [`## ${names[0]}`, '', TO_WRITE[0], ''])].join('\n');
  const row = `| ${cell(day)} | ${origin} | ${cell(what)} | [${fresh}](../${fresh}/intent.md) | — |`;
  const changed = [];
  for (const [i, rel] of [`${root}/${name}/maintain.md`, `${root}/${name}/maintain.pt-BR.md`].entries()) {
    const full = path.join(dir, ...rel.split('/'));
    let text = readText(full);
    if (text === null) {
      if (i > 0) continue;
      text = maintainSkeleton(name);
    }
    text = addIncidentRow(text, MAINTAIN.incidents[i], row);
    fs.writeFileSync(full, DocModel.setFrontMatter(text, { status: 'incidents' }));
    changed.push(rel);
  }
  fs.mkdirSync(path.join(workDir(dir, docs), fresh), { recursive: true });
  fs.writeFileSync(path.join(dir, ...intentFile.split('/')), intent);
  changed.push(intentFile);
  const subject = `docs(${name}): incident from the ${origin}, new intent ${fresh}`;
  return { commit: commit(dir, changed, subject), intent: { item: fresh, file: intentFile } };
}

function writePostMortem(dir, { item, intent, text, folder }) {
  const name = resolveItem(dir, item, folder);
  const rel = `${docsFolder(folder)}/${name}/maintain.md`;
  const full = path.join(dir, ...rel.split('/'));
  const markdown = readText(full);
  if (markdown === null) throw new Error(`No maintain for ${name} yet.`);
  const body = String(text ?? '').trim();
  if (!body) throw new Error('A post-mortem needs its text.');
  const rows = markdown.replace(/\n+$/, '').split('\n');
  let [, end] = sectionRange(rows, MAINTAIN.postMortems);
  if (end < 0) {
    rows.push('', MAINTAIN.postMortems);
    end = rows.length;
  }
  const heading = intent ? `### ${checkItem(intent)}` : '### Post-mortem';
  rows.splice(end, 0, '', heading, '', body, ...(end < rows.length ? [''] : []));
  fs.writeFileSync(full, `${rows.join('\n')}\n`);
  return { commit: commit(dir, [rel], `docs(${name}): post-mortem${intent ? ` of ${intent}` : ''}`) };
}

function listIntents(dir, { folder } = {}) {
  const work = workDir(dir, folder);
  if (!fs.existsSync(work)) return [];
  const out = [];
  for (const entry of fs.readdirSync(work, { withFileTypes: true })) {
    if (!entry.isDirectory() || !DocModel.isItemName(entry.name)) continue;
    const text = readText(path.join(work, entry.name, 'intent.md'));
    if (text === null) continue;
    const fm = DocModel.frontMatter(text);
    const title = titleOf(text);
    out.push({
      item: entry.name,
      ...labelled(entry.name),
      ...(title ? { title } : {}),
      file: `${docsFolder(folder)}/${entry.name}/intent.md`,
      status: statusOf(fm.status) || 'draft',
      from: fm.from || null,
    });
  }
  return out.sort((a, b) => a.item.localeCompare(b.item));
}

module.exports = {
  acceptDoc,
  applyDraft,
  applyRequest,
  commit,
  createDoc,
  DOCS_FOLDER,
  ensureBranch,
  git,
  listChanges,
  listIntents,
  listItems,
  markReviewed,
  readAt,
  readDoc,
  recordIncident,
  restoreDoc,
  undoChange,
  unreviewed,
  withDelivery,
  withIssueStates,
  writePostMortem,
};
