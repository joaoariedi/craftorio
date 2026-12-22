// @ts-check
// Release notes (#224): the changelog section a release run writes after its version step, from what
// merged since the product's last tag. Pure: packages/engine/domains/releases/releases.js reads the
// changesets and the merged issues (sinceLastRelease) and writes the files (writeReleaseNotes).
// - `parseChangeset(file, text)`: a .changeset/*.md file → its packages and bump levels (front matter),
//   its user-facing text and its issues (`<slug>-<n>.md`, or a `#n` in its text);
// - `draftNotes({ version, date, issues, changesets, language, previous })`: the section in the existing
//   style: `## [x.y.z] - YYYY-MM-DD`, a one-line summary, then one section per intent (#280, the issues'
//   types, #277): Breaking changes / Features / Fixes / Performance / Other (pt-BR: Mudanças incompatíveis /
//   Funcionalidades / Correções / Desempenho / Outros). A changeset's line goes under its issue's type, else by
//   its level (major, minor → Features, patch → Fixes), with its `#n`; a minor / major one never goes below
//   Features; a merged issue with no changeset is
//   listed from its title under its own type (no type: Other), so work without a changeset is never missed;
//   docs / test / chore / ci / refactor / style / build / revert fold under Other; an issue is listed once;
// - `sectionOf(issue)`: an issue's section key (breaking | features | fixes | performance | other), null when
//   it has no type; `sectionHeading(key, language)`: its heading; SECTIONS: the keys in the notes' order;
// - `insertSection(changelog, section)`: the section as the newest release (after the front matter, the
//   title and the intro); a section of the same version (`## [1.2.0]` or Changesets' `## 1.2.0`) is replaced;
//   #685 without one, an `## [Unreleased]` section becomes the version's (Keep a Changelog): its items kept where
//   they are, the draft's added once (`mergeUnreleased`: an item whose `#n` it already lists is left out);
// - `ownerSection({ notes, version, date })`: #685 the notes the owner saved on the Releases screen as that section;
// - `changelogLanguage(file)`: `CHANGELOG.pt-BR.md` → pt-BR, any other file → en.
// The draft is deterministic (no model): the items keep the changesets' and the titles' English wording in
// every file; only the headings and the summary line are translated.

'use strict';

const { escapeRegExp } = require('../../engine/source-text');
const { issuesOf } = require('@craftorio/shared/city-release');
const { issueTypeOf } = require('@craftorio/shared/issue-types');
const { isBreaking } = require('@craftorio/shared/release-version');
const { names } = require('../../engine/issue-labels');

const SECTIONS = ['breaking', 'features', 'fixes', 'performance', 'other'];
const HEADINGS = {
  en: { breaking: 'Breaking changes', features: 'Features', fixes: 'Fixes', performance: 'Performance', other: 'Other' },
  'pt-BR': { breaking: 'Mudanças incompatíveis', features: 'Funcionalidades', fixes: 'Correções', performance: 'Desempenho', other: 'Outros' },
};
// an issue's type → its section; every other known type folds under Other
const SECTION_OF_TYPE = { feat: 'features', fix: 'fixes', perf: 'performance' };
const LEVELS = ['patch', 'minor', 'major'];

/** An issue's section: breaking (its `breaking` label) or its type's; null when it has no type. @param {any} issue */
function sectionOf(issue) {
  if (names(issue).some(isBreaking)) return 'breaking';
  const type = issueTypeOf(issue);
  return type ? SECTION_OF_TYPE[type] || 'other' : null;
}

/** A section's heading in the file's language (en for any other). @param {string} key @param {string} [language] */
const sectionHeading = (key, language) => (HEADINGS[language || 'en'] || HEADINGS.en)[key] || key;

// "1 item" / "3 items" since the last tag, in the file's language
function summaryLine(language, count, previous) {
  if (language === 'pt-BR') {
    const items = count === 1 ? '1 item' : `${count} itens`;
    return previous ? `> ${items} desde ${previous}.` : `> ${items} nesta release.`;
  }
  const items = count === 1 ? '1 item' : `${count} items`;
  return previous ? `> ${items} since ${previous}.` : `> ${items} in this release.`;
}

/**
 * A changeset file → { names: package names, level: the highest bump, body: its text, issues: number[] }.
 * `packages`: the product's package names: the level is the highest of those (a changeset that names none of
 * them, or no `packages`, counts every package).
 * @param {string} file the file's path or name
 * @param {string} text its whole text, front matter included
 * @param {string[]} [packages]
 */
function parseChangeset(file, text, packages = []) {
  const source = String(text || '');
  const match = /^---\r?\n([\s\S]*?)\r?\n?---[^\n]*\n?/.exec(source);
  const front = match?.[1] || '';
  const pairs = [...front.matchAll(/^\s*(['"]?)([^'":\s]+)\1[ \t]*:[ \t]*(\w+)?/gm)];
  const own = pairs.filter((m) => packages.includes(m[2]));
  const level = (own.length ? own : pairs).map((m) => LEVELS.indexOf(String(m[3] || '').toLowerCase())).reduce((a, b) => Math.max(a, b), -1);
  const number = /-(\d+)\.md$/.exec(String(file || ''));
  const issues = [...new Set([...(number ? [Number(number[1])] : []), ...issuesOf(source)])];
  return { names: pairs.map((m) => m[2]), level: LEVELS[level] || 'patch', body: source.slice(match ? match[0].length : 0).trim(), issues };
}

// One item line: the text on one line, its issues as `(#n)` unless it already names them
function itemLine(text, issues) {
  const line = String(text).replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  const missing = issues.filter((n) => !new RegExp(`#${n}\\b`).test(line));
  return `- ${line}${missing.length ? ` (${missing.map((n) => `#${n}`).join(', ')})` : ''}.`;
}

/**
 * The changelog section of a release (Markdown, ends with a newline).
 * @param {{ version: string, date: string, issues?: { number: number, title?: string, labels?: any[] }[],
 *   changesets?: { file: string, text: string }[], language?: string, previous?: string, packages?: string[] }} o
 *   `packages`: the product's package names (a changeset's bump level is the one of the product's packages)
 */
function draftNotes({ version, date, issues = [], changesets = [], language = 'en', previous = '', packages = [] }) {
  /** @type {Record<string, string[]>} */
  const groups = Object.fromEntries(SECTIONS.map((k) => [k, []]));
  /** @type {Map<number, string | null>} */
  const sectionByIssue = new Map((issues || []).map((i) => [Number(i?.number), sectionOf(i)]));
  const listed = new Set();
  for (const c of changesets || []) {
    const parsed = parseChangeset(c.file, c.text, packages);
    if (!parsed.body) continue;
    const first = parsed.body.split(/\r?\n\s*\r?\n/)[0];
    const typed = parsed.issues.map((n) => sectionByIssue.get(n)).find(Boolean);
    const byLevel = parsed.level === 'patch' ? 'fixes' : 'features';
    // a minor / major changeset stays at least a feature: a type (e.g. a round's `fix:` commit) never demotes it
    const demoted = typed && byLevel === 'features' && !['breaking', 'features'].includes(typed);
    groups[!typed || demoted ? byLevel : typed].push(itemLine(first, parsed.issues));
    for (const n of parsed.issues) listed.add(n);
  }
  // issues with no changeset, one item per title and section (a commit that closes two issues gives one item)
  /** @type {Map<string, { section: string, title: string, numbers: number[] }>} */
  const byTitle = new Map();
  for (const i of issues || []) {
    const n = Number(i?.number);
    if (!n || listed.has(n)) continue;
    listed.add(n);
    const title = String(i.title || '').trim() || `#${n}`;
    const section = sectionByIssue.get(n) || 'other';
    const key = `${section}\n${title}`;
    byTitle.set(key, { section, title, numbers: [...(byTitle.get(key)?.numbers || []), n] });
  }
  for (const { section, title, numbers } of byTitle.values()) groups[section].push(itemLine(title, numbers));
  const count = SECTIONS.reduce((a, k) => a + groups[k].length, 0);
  const out = [`## [${version}] - ${date}`, '', summaryLine(language, count, previous), ''];
  for (const key of SECTIONS) {
    if (!groups[key].length) continue;
    out.push(`### ${sectionHeading(key, language)}`, ...groups[key], '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}

/**
 * The changelog with `section` as its newest release; the same version's section is replaced.
 * @param {string} changelog the file's text ('' for a new file)
 * @param {string} section a draftNotes section
 */
function insertSection(changelog, section) {
  const text = String(changelog || '');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  let body = String(section).trim().split(/\r?\n/);
  const version = /^## \[?([^\]\s]+)\]?/.exec(body[0])?.[1] || '';
  const heading = (l) => /^## /.test(l);
  const sameVersion = version ? lines.findIndex((l) => new RegExp(`^## \\[?${escapeRegExp(version)}\\]?(\\s|$)`).test(l)) : -1;
  // #685 (Keep a Changelog): with no section of the version yet, an Unreleased one becomes it, merged with the draft
  const unreleased = sameVersion < 0 ? lines.findIndex((l) => UNRELEASED.test(l)) : -1;
  const same = sameVersion >= 0 ? sameVersion : unreleased;
  let at = same >= 0 ? same : lines.findIndex(heading);
  let end = at;
  if (same >= 0) {
    end = lines.findIndex((l, i) => i > same && heading(l));
    if (end < 0) end = lines.length;
  }
  if (unreleased >= 0) body = mergeUnreleased(lines.slice(unreleased + 1, end), body);
  if (at < 0) {
    // no release yet: after the title and the intro
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    if (lines.length) lines.push('');
    at = lines.length;
    end = at;
  }
  const rest = lines.slice(end);
  const block = rest.length && rest.some((l) => l.trim()) ? [...body, ''] : body;
  const out = [...lines.slice(0, at), ...block, ...rest];
  return `${out.join(eol).trimEnd()}${eol}`;
}

// #685: an `## [Unreleased]` heading (Keep a Changelog; `## Unreleased` too)
const UNRELEASED = /^## \[?unreleased\]?\s*$/i;
// a `### heading` of either side → the section key it stands for (Keep a Changelog's Added / Fixed too), else its text
const HEADING_KEYS = {
  breaking: ['breaking changes', 'breaking', 'mudanças incompatíveis'],
  features: ['features', 'added', 'funcionalidades', 'adicionado'],
  fixes: ['fixes', 'fixed', 'correções', 'corrigido'],
  performance: ['performance', 'desempenho'],
  other: ['other', 'outros'],
};
const headingKey = (line) => {
  const text = line.replace(/^###\s+/, '').trim().toLowerCase();
  return Object.keys(HEADING_KEYS).find((k) => HEADING_KEYS[k].includes(text)) || text;
};
const trimLines = (lines) => {
  const out = [...lines];
  while (out.length && !out[0].trim()) out.shift();
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out;
};
const issueRefs = (/** @type {string} */ line) => [...String(line).matchAll(/#(\d+)\b/g)].map((m) => m[1]);

// A section's lines → { intro: lines before the first `###`, groups: [{ heading, key, items }] }
/** @param {string[]} lines */
function sectionParts(lines) {
  /** @type {string[]} */
  const intro = [];
  /** @type {{ heading: string, key: string, items: string[] }[]} */
  const groups = [];
  for (const line of lines) {
    if (/^###\s/.test(line)) groups.push({ heading: line, key: headingKey(line), items: [] });
    else if (groups.length) groups[groups.length - 1].items.push(line);
    else intro.push(line);
  }
  return { intro, groups };
}

/**
 * #685: the version's section made from the Unreleased one (its lines below the heading) and the draft `body`
 * (its heading first): the draft's heading and summary, every Unreleased item where it was, then the draft's items
 * that are not there yet (an item whose `#n` all appear in the Unreleased section, or its exact line, is left out),
 * under the matching heading (Features ↔ Added, Fixes ↔ Fixed), else under their own one at the end.
 * @param {string[]} unreleased @param {string[]} body @returns {string[]}
 */
function mergeUnreleased(unreleased, body) {
  const kept = sectionParts(unreleased);
  const draft = sectionParts(body.slice(1));
  const text = unreleased.join('\n');
  const known = new Set(issueRefs(text));
  const lines = new Set(unreleased.map((l) => l.trim()).filter(Boolean));
  const fresh = (item) => {
    if (!item.trim()) return false;
    const refs = issueRefs(item);
    return refs.length ? refs.some((n) => !known.has(n)) : !lines.has(item.trim());
  };
  const groups = kept.groups.map((g) => ({ ...g, items: g.items.filter((l) => l.trim()) }));
  for (const g of draft.groups) {
    const items = g.items.filter(fresh);
    if (!items.length) continue;
    const into = groups.find((k) => k.key === g.key);
    if (into) into.items.push(...items);
    else groups.push({ ...g, items });
  }
  const intro = [trimLines(draft.intro), trimLines(kept.intro)].filter((a) => a.length).flatMap((a, i) => (i ? ['', ...a] : a));
  const out = [body[0], ''];
  if (intro.length) out.push(...intro, '');
  for (const g of groups) if (g.items.length) out.push(g.heading, ...g.items, '');
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out;
}

/**
 * #685: the notes the owner saved on the Releases screen (releases.js releaseNotes' Markdown, edited) as the
 * version's changelog section: its `# title` line and its closing "N runs, $x." line go, its `## ` headings become
 * `### `, under `## [version] - date`; '' when nothing is left.
 * @param {{ notes: string, version: string, date: string }} o
 */
function ownerSection({ notes, version, date }) {
  const lines = String(notes || '').replace(/\r\n/g, '\n').trim().split('\n');
  if (/^# /.test(lines[0] || '')) lines.shift();
  while (lines.length && (!lines[lines.length - 1].trim() || /^\d+ runs?(, \$[\d.,]+)?\.$/.test(lines[lines.length - 1].trim()))) lines.pop();
  const rest = lines.map((l) => (/^## /.test(l) ? `#${l}` : l)).join('\n').trim();
  return rest ? `## [${version}] - ${date}\n\n${rest}\n` : '';
}

/** The language of a changelog file: `<name>.pt-BR.md` → pt-BR, anything else → en. */
const changelogLanguage = (file) => (/\.pt-BR\.md$/i.test(String(file || '')) ? 'pt-BR' : 'en');

module.exports = {
  changelogLanguage,
  draftNotes,
  insertSection,
  ownerSection,
  parseChangeset,
  sectionHeading,
  sectionOf,
  SECTIONS,
};
