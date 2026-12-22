// #182 a project's work items on disk (docs/work/<YYYY-MM-DD-name>/), the one place the engine turns an
// id into a folder (the rules are DocModel's, packages/shared/doc-model.js):
// - workItemNames(dir) → the folder names under <dir>/docs/work ([] without the folder);
// - workItemFolder(dir, item) → the folder an id reads: the exact one, else the dated folder of an old
//   undated id (DocModel.pickItem), else the id as given (the plan front's documents, the Product
//   Owner's mockups, the sdlc-record step, the Roadmap's plan status);
// - newWorkItem(dir, name, day?) → the folder a new document of `name` goes to: an existing one of
//   that name, else dated `day` (DocModel.itemFor; a Discovery card's write-doc run).
// - findItemByIssue(dir, issue, folder?) (#290) → the item whose front matter (intent.md first, then its other
//   .md files) lists the issue under `issues:` (an inline or a block list) or `issue:`, else null (the chain of
//   sdlc-record for an issue no plan path names, workflow.js); a local issue (L-12) never matches.
// - listedIssues(text) (#290) → [{ repo, number }] a document's front matter lists (record-docs-step.js withStage).
// - docsTranslation({ project, docs, folder, item, doc }) (#580) → the tag of the translation an item's documents keep
//   (pt-BR, DOCS_TRANSLATION: declared in the manifest's `docs.translation`, the person's documents language
//   `wanted`, or the item has one), else null.
// - issueKey(issue), sameIssue(a, b) (#312) → an issue's { repo, number } and findItemByIssue's matching rule
//   (domains/releases/release-items.js: every initiative a shipped release holds an issue of).
// - sameWork(a, b), issueName(issue) (#699) → whether two run issues are the same work (the repository counts),
//   and `owner/repo#12` for a message (service/areas/runs.js liveRunForIssues, areas/resume.js keptWorkForIssues).
// @ts-check
'use strict';

const fs = require('fs');
const path = require('path');
const DocModel = require('@craftorio/shared/doc-model');
const Language = require('@craftorio/shared/language');
const RoadmapModel = require('@craftorio/shared/roadmap-model');
const { projectDocument } = require('./project-document');

// #259 the documents folder relative to the repository: docs/work by default, `intents` for a separate
// documents repository (packages/engine/domains/project/docs-location.js)
const DOCS_FOLDER = 'docs/work';
const folderPath = (dir, folder) => path.join(dir, ...String(folder || DOCS_FOLDER).split('/'));

/** @param {string | null | undefined} dir @param {string} [folder] @returns {string[]} */
function workItemNames(dir, folder = DOCS_FOLDER) {
  if (!dir) return [];
  try { return fs.readdirSync(folderPath(dir, folder)); } catch { return []; }
}

/** @param {string | null | undefined} dir @param {unknown} item @param {string} [folder] @returns {string} */
function workItemFolder(dir, item, folder = DOCS_FOLDER) {
  const id = String(item ?? '');
  return DocModel.pickItem(workItemNames(dir, folder), id) || id;
}

/** @param {string | null | undefined} dir @param {string} name @param {string} [day] @param {string} [folder] @returns {string} */
function newWorkItem(dir, name, day, folder = DOCS_FOLDER) {
  return DocModel.itemFor(workItemNames(dir, folder), name, day);
}

// #290 { repo, number } of a run's issue: a number, '#12', 'owner/repo#12', an issue URL or { number, url, repo? };
// null for a local issue (`local: true`, L-12: its own identity since #207, RoadmapModel.isLocalRef)
/** @param {unknown} issue @returns {{ repo: string | null, number: number } | null} */
function issueKey(issue) {
  if (issue && typeof issue === 'object') {
    if (RoadmapModel.isLocalRef(issue)) return null;
    const o = /** @type {{ number?: unknown, url?: unknown, repo?: unknown }} */ (issue);
    const byUrl = o.url ? DocModel.issueRef(String(o.url)) : null;
    const number = Number(o.number ?? byUrl?.number);
    // #699 the URL names the repository, else an `owner/repo` the ref carries
    const repo = byUrl?.repo || (typeof o.repo === 'string' && o.repo.includes('/') ? o.repo : null);
    return Number.isInteger(number) && number > 0 ? { repo, number } : null;
  }
  if (typeof issue === 'number') return Number.isInteger(issue) && issue > 0 ? { repo: null, number: issue } : null;
  const ref = DocModel.issueRef(/^\d+$/.test(String(issue ?? '').trim()) ? `#${String(issue).trim()}` : issue);
  return ref ? { repo: ref.repo || null, number: ref.number } : null;
}

// the `- entry` lines of a YAML block list under `<key>:` (an empty value) in the front matter
/** @param {string} text @param {string} key @returns {string[]} */
function blockList(text, key) {
  const rows = String(text || '').split('\n').map((l) => l.replace(/\r$/, ''));
  if (rows[0]?.trim() !== '---') return [];
  const at = rows.findIndex((l, i) => i > 0 && new RegExp(`^${key}:\\s*$`).test(l));
  const end = rows.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (at < 0 || (end > 0 && at > end)) return [];
  const out = [];
  for (let i = at + 1; i < rows.length && i !== end; i += 1) {
    const m = rows[i].match(/^\s*-\s+(.*)$/);
    if (!m) break;
    out.push(m[1]);
  }
  return out;
}

// the refs an item document's front matter lists: `issues: [o/r#11, "#12"]` (an inline list), `issues:` with
// `- o/r#11` lines (a block list) and `issue: "#40"`
/** @param {string} text @returns {{ repo: string | null, number: number }[]} */
function listedIssues(text) {
  const fm = DocModel.frontMatter(text);
  const entries = [
    ...String(fm.issues || '').replace(/^\[|\]$/g, '').split(','),
    ...blockList(text, 'issues'),
    ...(fm.issue ? [fm.issue] : []),
  ].map((s) => s.trim()).filter(Boolean);
  return entries.flatMap((e) => {
    const r = DocModel.issueRef(e);
    return r ? [{ repo: r.repo || null, number: r.number }] : [];
  });
}

// #290 a listed ref and an issue's key name the same issue: the same number, and the same repository when both name one
/** @param {{ repo: string | null, number: number }} a @param {{ repo: string | null, number: number }} b @returns {boolean} */
function sameIssue(a, b) {
  return a.number === b.number && (!a.repo || !b.repo || a.repo.toLowerCase() === b.repo.toLowerCase());
}

// #699 whether two run issues are the same work: two platform issues by sameIssue (issue #2 of another
// repository is other work; one with no repository known matches by number), two local issues by their
// "L-<n>" key; a local issue is never a platform one (#207)
/** @param {unknown} a @param {unknown} b @returns {boolean} */
function sameWork(a, b) {
  const ka = issueKey(a);
  const kb = issueKey(b);
  if (ka && kb) return sameIssue(ka, kb);
  if (ka || kb) return false;
  return a != null && a !== '' && localKey(a) === localKey(b);
}

// #699 the "L-<n>" key (or the bare number) of a run issue that issueKey does not read (a local one)
/** @param {unknown} x @returns {string | number} */
function localKey(x) {
  if (typeof x === 'number' || typeof x === 'string') return RoadmapModel.issueKeyOf(x);
  return x && typeof x === 'object' ? RoadmapModel.issueKeyOf(/** @type {{ number?: number, local?: boolean }} */ (x)) : '';
}

// #699 how a run's issue is named in a message: `owner/repo#12` when its repository is known, "#12", "L-12" a local one
/** @param {unknown} issue @returns {string} */
function issueName(issue) {
  const key = issueKey(issue);
  if (key) return `${key.repo || ''}#${key.number}`;
  const own = localKey(issue);
  return typeof own === 'string' ? own : `#${own}`;
}

// #580 the one translation the documents flow keeps beside a source document (`<doc>.pt-BR.md`)
const TRANSLATION = 'pt-BR';

/**
 * #580 the language tag of the translation a work item's documents keep, null when they keep none: the project's
 * manifest declares it (`docs: { translation: pt-BR }` in .craftorio/project.yaml) or the item already has a
 * `<name>.pt-BR.md` (`doc` given: that document's, else any of the item's). A project written in that language
 * keeps none. Read by write-doc's prompts (the `doc_translation` filter) and the Documents service (a new document).
 * @param {{ project?: string | null, docs?: string | null, folder?: string, item?: unknown, doc?: string, wanted?: unknown }} where
 *   project: the product's checkout (its manifest); docs: the documents' repository (the project's own by default);
 *   wanted: the documents language the person chose (Settings › Language › Documents): pt-BR keeps the translation
 * @returns {string | null}
 */
function docsTranslation({ project = null, docs = null, folder = DOCS_FOLDER, item = null, doc = '', wanted = null } = {}) {
  const manifest = projectDocument(project);
  // compared as Craftorio's language codes (Language.repositoryCode): `language: pt` is a pt-BR project
  if (Language.repositoryCode(String(manifest?.language || '')) === TRANSLATION) return null;
  // the person reads documents in it (Settings › Language › Documents, the write-doc run's docs_translation input)
  if (Language.repositoryCode(String(wanted || '')) === TRANSLATION) return TRANSLATION;
  const declared = manifest?.docs && typeof manifest.docs === 'object' ? /** @type {Record<string, unknown>} */ (manifest.docs).translation : null;
  if (Language.repositoryCode(String(declared || '')) === TRANSLATION) return TRANSLATION;
  const repo = docs || project;
  if (!repo || !item || !DocModel.isItemName(String(item))) return null;
  const at = path.join(folderPath(repo, folder || DOCS_FOLDER), workItemFolder(repo, item, folder || DOCS_FOLDER));
  const own = doc ? [`${doc}.${TRANSLATION}.md`] : null;
  try {
    return fs.readdirSync(at).some((f) => (own ? own.includes(f) : f.endsWith(`.${TRANSLATION}.md`))) ? TRANSLATION : null;
  } catch { return null; }
}

/**
 * #290 the item folder (under <dir>/<folder>) whose front matter lists the issue, intent.md first, then its other
 * .md files; null when none does. A bare `#n` entry matches any repository, `owner/repo#n` only that repository's
 * issue (when the issue names one).
 * @param {string | null | undefined} dir @param {unknown} issue @param {string} [folder] @returns {string | null}
 */
function findItemByIssue(dir, issue, folder = DOCS_FOLDER) {
  const key = issueKey(issue);
  if (!dir || !key) return null;
  const same = (/** @type {{ repo: string | null, number: number }} */ e) => sameIssue(e, key);
  for (const name of workItemNames(dir, folder)) {
    if (!DocModel.isItemName(name)) continue;
    const at = path.join(folderPath(dir, folder), name);
    let files = [];
    try { files = fs.readdirSync(at).filter((f) => f.endsWith('.md')); } catch { continue; }
    files.sort((a, b) => Number(b === 'intent.md') - Number(a === 'intent.md'));
    for (const f of files) {
      let text = '';
      try { text = fs.readFileSync(path.join(at, f), 'utf8'); } catch { continue; }
      if (listedIssues(text).some(same)) return name;
    }
  }
  return null;
}

module.exports = {
  DOCS_FOLDER,
  DOCS_TRANSLATION: TRANSLATION,
  docsTranslation,
  findItemByIssue,
  folderPath,
  issueKey,
  issueName,
  listedIssues,
  newWorkItem,
  sameIssue,
  sameWork,
  workItemFolder,
  workItemNames,
};
