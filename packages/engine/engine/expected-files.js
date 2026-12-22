// @ts-check
// The docs an issue expects, checked before the code review without an agent (#757): the
// `type: docs_check` step (packages/engine/engine/run/machine-steps.js runDocsCheckStep; the
// `docs_check` step of workflows/feature.yaml and the AI Development heroes, next to rule_check).
// - parseExpectedFiles(text): the paths listed under every `## Expected files` section of the run's
//   task (one issue body or several): #647 every backticked path of each list item (files, folders,
//   patterns; past the first span of a line only a path with a folder, never a bare name, a command,
//   a call or a setting), `(new)` markers dropped, directories kept with their trailing slash, each
//   path once; expectedEntries(text): the same with `isNew` (#640: the Roadmap never looks for a file
//   the issue creates) and `lead` (the first path of its line);
// - touches(entry, file): a file answers an entry (the same path, under a folder entry, or matched by a
//   pattern entry, `src/*.js`);
// - docsEntries(paths): only the docs among them (under docs/, README.md, any *.md); expectedDocs(text):
//   the docs among the first path of each line (#647: the docs check expects no more than before);
// - checkExpectedDocs({ text, changed, leftOut }): `skipped` without docs to expect, `pass` when the
//   diff touches at least one expected doc (a directory entry is satisfied by any file under it) or
//   every untouched doc is declared in left_out with a reason, `missing` otherwise; the message
//   starts with the counts the timeline shows ("docs expected: 2, touched: 0").
// The issues written with the issue-creator skill list their files under `## Expected files` (#429).
// #698 the section is read however it is written: list items or bare lines, numbered lists, paths with or without
// backticks (a line without backticks: each word that looks like a path, `src/a.js, src/b.js and lib/c.js`), a
// `file.js:123` line mention without its line number (one rule with the city's impact preview: packages/shared/
// city-impact.js pathOf, loose); prose lines give no path; a line without a marker gives only what looks like a path,
// and an indented line under a list item continues it (its paths are never `lead`). The issue forms' optional field
// (`### Expected files`) is read the same. textEntries(text): the paths an issue names anywhere in its text (code spans,
// words that look like a path, `file.js:123` mentions), for an issue with no section; the Roadmap keeps only the ones
// on the base or marked `(new)` (domains/roadmap/roadmap-files.js). norm(path): a path with forward slashes, no `./`.
// #956 listedEntries(text): the entries of expectedEntries a line lists, without the ones only its description names
// (after "docs/files.md:", a workspace file it explains). Its readers: the refresh of an issue, which checks only these
// on the base (domains/po/issue-refresh.js), and #967 the Roadmap: an item's file map, its fallback with no map yet and
// the free lane (domains/roadmap/roadmap-files.js, roadmap-schedule.js). The others read every path of a line. A remark in
// parentheses is description too, except parentheses with only paths before any other path of the line: its list,
// unless a colon or a dash and a path follow them (the list is what follows).
// #804 plainMarks(text): `(to create)` and a mark in bold or italics (`**(new)**`) written as `(new)`, so every reader
// here and the issue contract (issue-contract.js) take them for the same mark.
// #618 the translation keys a line declares for its catalogs, what lets the Roadmap run two items beside each other on
// one catalog (domains/roadmap/roadmap-schedule.js): `` `i18n/en.json`, `i18n/pt-BR.json`: keys `a.b`, `a.c` ``.
// declaredKeys(text): each listed path → its keys, null when a line that lists it declares none or declares them badly;
// changedCatalogKeys(before, after): the keys whose value differs between two contents of a catalog. #1035
// declaredEdits(text): the same as edit records (edit-scopes.js, which says what a catalog is and compares the records;
// its isCatalog and norm are exported here too).

'use strict';

// a body's section title, the same rule as the dependency links' sections (#381)
const { HEADING } = require('@craftorio/shared/issue-links');
const { globMatcher } = require('@craftorio/shared/globs');
const cityImpact = require('@craftorio/shared/city-impact');
const {
  editOf,
  isCatalog,
  norm,
  validKeys,
} = require('./edit-scopes');

/** @typedef {import('@craftorio/shared/types').EditRecord} EditRecord */

const EXPECTED = /^expected files\b/i;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;

// #804: a new file's mark however it is written, `**(new)**` or `(to create)`, as the plain `(new)` the rules below read
const ANY_NEW_MARK = /([*_]{0,3})\((?:new|to create)\)\1/gi;
const plainMarks = (/** @type {unknown} */ text) => String(text || '').replace(ANY_NEW_MARK, '(new)');

const NEW_MARK = /\s*\(new\)\s*$/i;
const CODE = /`([^`]+)`(\s*\(new\))?/gi;
// #647: never a path: a command or prose (a space), a call `f()`, a setting `a=b`, a URL
const NOT_PATH = /\s|[()=]|:\/\//;
// #647: past the first span of a line only a path with a folder counts (`src/a.js`, `src/`, `src/*.js`), never a bare
// name beside its folder (`expected-files.js`), a package (`@scope/name`), a placeholder (`<dir>/x`), a home, absolute
// or drive path, a variable or an option
const LATER_PATH = /^(?![@~/$-]|[A-Za-z]:)[^<>$]*\/[^<>$]*$/;

// #698: a token as a path (the rule of the city's impact preview: a `file.js:123`, `:12:5` or `#L12` mention without its
// line, the punctuation around it dropped), folders, patterns and root file names included; null when it is not one
const pathOf = (/** @type {string} */ token, quoted = false) => cityImpact.pathOf(token, quoted, { loose: true });

/** A code span's path as written: normalized, without its line mention (a span that is no path stays as written). @param {string} raw */
const cleanPath = (raw) => pathOf(raw, true) || norm(raw);

/**
 * #698: the words of a text without backticks that look like a path, in order, `isNew` when `(new)` follows one.
 * @param {string} text
 * @returns {Array<{ path: string, isNew: boolean }>}
 */
function barePaths(text) {
  /** @type {Array<{ path: string, isNew: boolean }>} */
  const out = [];
  for (const word of cityImpact.linkText(text).split(/[\s,;]+/)) {
    if (/^\(new\)[.,;:]*$/i.test(word)) {
      if (out.length) out[out.length - 1].isNew = true;
      continue;
    }
    const p = word && pathOf(word);
    if (p) out.push({ path: p, isNew: false });
  }
  return out;
}

/**
 * The paths of one line, in order: its code spans (`isNew` when marked `(new)` inside or right after them); a line
 * without backticks (#698), or with `bare` the rest of the line, its words that look like a path.
 * @param {string} line
 * @param {{ bare?: boolean }} [options]
 * @returns {Array<{ path: string, isNew: boolean }>}
 */
function linePaths(line, { bare = false } = {}) {
  const spans = [...line.matchAll(CODE)].map((code) => ({ path: cleanPath(code[1].replace(NEW_MARK, '')), isNew: NEW_MARK.test(code[1]) || !!code[2] }));
  if (!spans.length) return barePaths(line);
  return bare ? [...spans, ...barePaths(line.replace(CODE, ' '))] : spans;
}

// adds a line's paths to `out`, each path once (#647: past the first, only a path with a folder; #698 `lead: false`, a
// list item's continuation line: none is the first of its line)
function addLine(out, paths, { lead: first = true } = {}) {
  paths.forEach(({ path: p, isNew }, index) => {
    const lead = first && index === 0;
    if (!p || NOT_PATH.test(p) || (!lead && !LATER_PATH.test(p))) return;
    const seen = out.find((e) => e.path === p);
    if (!seen) out.push({ path: p, isNew, lead });
    else {
      if (lead) seen.lead = true;
      if (isNew) seen.isNew = true;
    }
  });
}

/**
 * The lines under every `## Expected files` section: a list item's text, `more` (an indented line that continues the
 * item above) or `bare` (a line without a marker).
 * @param {string} text
 * @returns {Array<{ kind: 'item' | 'more' | 'bare', line: string }>}
 */
function sectionLines(text) {
  /** @type {Array<{ kind: 'item' | 'more' | 'bare', line: string }>} */
  const out = [];
  let inSection = false;
  let afterItem = false;
  for (const line of plainMarks(text).split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading) {
      inSection = EXPECTED.test(heading[1]);
      afterItem = false;
      continue;
    }
    if (!inSection || !line.trim()) continue;
    const item = LIST_ITEM.exec(line);
    if (item) {
      afterItem = true;
      out.push({ kind: 'item', line: item[1] });
    } else if (afterItem && /^\s/.test(line)) {
      out.push({ kind: 'more', line });
    } else {
      afterItem = false;
      out.push({ kind: 'bare', line });
    }
  }
  return out;
}

/**
 * #640: the entries under every `## Expected files` section, in order, each path once: `isNew` when the
 * issue marks it `(new)`, inside the backticks or right after them (a file the issue creates).
 * #647: every path of a line counts, in any position; `lead` when the path is the first of its line (the
 * only one read before, what the docs check still expects).
 * #698: list items and bare lines, with or without backticks (a line without backticks: its words that look like a path).
 * @param {string} text
 * @returns {Array<{ path: string, isNew: boolean, lead: boolean }>}
 */
function expectedEntries(text) {
  /** @type {Array<{ path: string, isNew: boolean, lead: boolean }>} */
  const out = [];
  for (const { kind, line } of sectionLines(text)) {
    if (kind === 'item') addLine(out, linePaths(line));
    // an indented line under a list item continues it: its paths are context, never the first of a line
    else if (kind === 'more') addLine(out, linePaths(line), { lead: false });
    // a line without a marker: only what looks like a path (a folder or an extension), never a bare word in backticks
    else addLine(out, linePaths(line).filter((e) => pathOf(e.path, true)));
  }
  return out;
}

// #956: what may stand between two paths of one list: separators and the words that join it (English, Portuguese)
const JOINS = /^(?:[\s,;&+|/[\])*_]|\b(?:and|or|e|ou)\b)*$/i;
// a remark in parentheses, never `(new)`; a code span is matched first, so its own parentheses stay
const REMARK = /(`[^`]*`)|\((?!\s*new\s*\))[^()]*\)/gi;
// #967: parentheses with only paths, before any path of the line, are its list: "the screen (`src/a.js`, `src/b.js`)"
const onlyPaths = (/** @type {string} */ text) => linePaths(text).length > 0
  && text.replace(CODE, ' ').split(/[\s,;()]+/).every((word) => JOINS.test(word) || pathOf(word));
// a colon or a dash and then a path: the list starts there, "the settings (`accounts/runs.json`): `src/a.js`"
const LIST_AFTER = /^\s*(?:[:—–]|-\s)\s*(?:`([^`]+)`|([^\s,;]+))/;
const listAfter = (/** @type {string} */ rest) => {
  const [, code, word] = LIST_AFTER.exec(rest) || [];
  return !!pathOf((code || word || '').replace(NEW_MARK, ''), !!code);
};
const withoutRemarks = (/** @type {string} */ line) => line.replace(REMARK, (group, code, at) => {
  if (code) return code;
  const isList = onlyPaths(group) && !linePaths(line.slice(0, at)).length && !listAfter(line.slice(at + group.length));
  return isList ? group : ' ';
});

/**
 * #956: the paths a line lists: its first one of `known` and the ones joined to it; the first other word starts the
 * line's description.
 * @param {string} line
 * @param {Set<string>} known the paths expectedEntries reads
 * @returns {string[]}
 */
function listedPaths(line, known) {
  const text = withoutRemarks(line);
  const spans = [...text.matchAll(CODE)];
  if (!spans.length) return listedWords(line);
  /** @type {string[]} */
  const out = [];
  let end = 0;
  for (const span of spans) {
    const p = cleanPath(span[1].replace(NEW_MARK, ''));
    if (out.length ? !JOINS.test(text.slice(end, span.index)) : !known.has(p)) {
      if (out.length) break;
      continue;
    }
    out.push(p);
    end = span.index + span[0].length;
  }
  return out;
}

/** listedPaths of a line without backticks: a path that ends with ":" closes the list too. @param {string} line */
function listedWords(line) {
  /** @type {string[]} */
  const out = [];
  for (const word of withoutRemarks(cityImpact.linkText(line)).split(/[\s,;]+/)) {
    const mark = /^\(new\)/i.test(word);
    const p = !mark && word ? pathOf(word) : null;
    if (p) out.push(p);
    if (out.length && ((!p && !mark && !JOINS.test(word)) || word.endsWith(':'))) break;
  }
  return out;
}

/**
 * #956: the entries of expectedEntries the lines list, without the ones only a description names (context: a file of
 * the workspace, a setting). A continuation line goes on with its item, so it lists a path only when the item's list is
 * still open.
 * @param {string} text
 */
function listedEntries(text) {
  const entries = expectedEntries(text);
  const listed = new Set(listedLines(text, entries).flatMap((l) => l.paths));
  return entries.filter((e) => listed.has(e.path));
}

/**
 * Each line of the sections, its continuation lines joined to it, with the paths it lists.
 * @param {string} text
 * @param {Array<{ path: string }>} entries expectedEntries of the text
 * @returns {Array<{ line: string, paths: string[] }>}
 */
function listedLines(text, entries) {
  const known = new Set(entries.map((e) => e.path));
  /** @type {string[]} */
  const lines = [];
  for (const { kind, line } of sectionLines(text)) {
    if (kind === 'more') lines[lines.length - 1] += ` ${line.trim()}`;
    else lines.push(line);
  }
  return lines.map((line) => ({ line, paths: listedPaths(line, known) }));
}

// ---- #618 translation catalogs and the keys an issue declares for them
// ": keys" straight after the paths, then only keys in backticks, separated by commas; a final period or "; remark"
const KEYS_LINE = /^(.*?):\s*keys\b(.*)$/i;
const KEYS_LIST = /^\s*(`[^`]+`(?:\s*,\s*`[^`]+`)*)\s*(?:\.\s*|;(.*))?$/;
const SAYS_GENERATED = /\bgenerated\b|\bgerad[oa]s?\b/i;

/** The keys a line declares, or null: none, not only keys, or a file the line calls generated. @param {string} line */
function lineKeys(line) {
  const [, head = '', tail = ''] = KEYS_LINE.exec(line) || [];
  const [, list = '', remark = ''] = KEYS_LIST.exec(tail) || [];
  if (!list || !JOINS.test(withoutRemarks(head).replace(CODE, ' ')) || SAYS_GENERATED.test(line.replace(CODE, ' '))) return null;
  // "; and `c.d`": a key after the semicolon is not a remark
  if (remark.includes('`') && JOINS.test(remark.slice(0, remark.indexOf('`')))) return null;
  const keys = [...list.matchAll(CODE)].map((code) => code[1].trim());
  return validKeys(keys) ? keys : null;
}

/**
 * #618: the keys the sections declare for each path they list: all its lines' keys, or null (the evidence is incomplete)
 * when one of its lines declares none or declares them badly.
 * @param {string} text
 * @returns {Map<string, string[] | null>}
 */
function declaredKeys(text) {
  /** @type {Map<string, string[] | null>} */
  const out = new Map();
  for (const { line, paths } of listedLines(text, expectedEntries(text))) {
    const keys = lineKeys(line);
    for (const p of paths) {
      const before = out.has(p) ? out.get(p) : [];
      out.set(p, keys && before ? [...before, ...keys] : null);
    }
  }
  return out;
}

/**
 * #1035: the edits the sections declare, one record per path they list, in order: its scope only where its lines declare
 * one for a format that reads the file, never guessed from the file's content.
 * @param {string} text
 * @returns {EditRecord[]}
 */
function declaredEdits(text) {
  const keys = declaredKeys(text);
  return listedEntries(text).map(({ path: p }) => editOf(p, keys.get(p), 'declared'));
}

// a catalog's values by dotted key, nested objects opened (a flat "a.b" and a nested a: { b } are the same key)
function keyValues(/** @type {string} */ text) {
  /** @type {Map<string, string[]>} */
  const out = new Map();
  const isObject = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const walk = (/** @type {any} */ value, /** @type {string} */ key) => {
    if (isObject(value) && Object.keys(value).length) for (const [k, v] of Object.entries(value)) walk(v, `${key}.${k}`);
    else out.set(key, [...(out.get(key) || []), JSON.stringify(value)]);
  };
  const root = JSON.parse(text);
  if (!isObject(root)) throw new Error('a catalog is a JSON object');
  for (const [k, v] of Object.entries(root)) walk(v, k);
  return out;
}

/**
 * #618: the keys added, changed or removed between two contents of a catalog; throws when one is not a JSON object.
 * @param {string} before @param {string} after
 * @returns {string[]}
 */
function changedCatalogKeys(before, after) {
  const [was, now] = [keyValues(before), keyValues(after)];
  return [...new Set([...was.keys(), ...now.keys()])].filter((k) => JSON.stringify(was.get(k)) !== JSON.stringify(now.get(k))).sort();
}

/**
 * #698: the paths an issue names anywhere in its text (an issue with no `## Expected files`: "Where" or "Files"
 * sections, code spans in prose, lines that are paths, `file.js:123` mentions), in order, each once, `isNew` when
 * marked `(new)`. Not checked against any tree: the caller keeps the ones that exist.
 * @param {string} text
 * @returns {Array<{ path: string, isNew: boolean }>}
 */
function textEntries(text) {
  /** @type {Array<{ path: string, isNew: boolean, lead: boolean }>} */
  const out = [];
  for (const line of plainMarks(text).split(/\r?\n/)) {
    if (!line.trim() || HEADING.test(line)) continue;
    const item = LIST_ITEM.exec(line);
    // every path of a prose line counts (no #647 rule: the tree decides)
    for (const entry of linePaths(item ? item[1] : line, { bare: true })) addLine(out, [entry]);
  }
  return out.map(({ path: p, isNew }) => ({ path: p, isNew }));
}

/**
 * The paths under every `## Expected files` section of the text, in order, each once.
 * @param {string} text
 * @returns {string[]}
 */
function parseExpectedFiles(text) {
  return expectedEntries(text).map((e) => e.path);
}

/**
 * #647: the docs the docs check expects: the docs among the first path of each line, as before every path of a line
 * counted (a doc named further on a line is context, "see `docs/x.md`", not a doc to write).
 * @param {string} text
 * @returns {string[]}
 */
function expectedDocs(text) {
  return docsEntries(expectedEntries(text).filter((e) => e.lead).map((e) => e.path));
}

/**
 * The docs among the paths: under docs/ (docs/readme/ included), README.md, any *.md.
 * @param {string[]} paths
 * @returns {string[]}
 */
function docsEntries(paths) {
  return (Array.isArray(paths) ? paths : []).map(norm).filter((p) => p.startsWith('docs/') || /(^|\/)README\.md$/i.test(p) || /\.md$/i.test(p));
}

const isGlob = (/** @type {string} */ p) => /[*?]/.test(p);
// the glob comes from an issue's text: globMatcher never backtracks (a RegExp could stall the dispatch)
const MATCHERS = new Map();
const matcher = (/** @type {string} */ glob) => {
  if (!MATCHERS.has(glob)) {
    if (MATCHERS.size >= 256) MATCHERS.delete(MATCHERS.keys().next().value);
    MATCHERS.set(glob, globMatcher(glob));
  }
  return MATCHERS.get(glob);
};

// a changed file answers an expected entry: the same path, or a file under it (a folder, written with its slash or
// not); #647: a pattern (`src/*.js`) answers the files it matches and the files under a folder it matches
const touches = (/** @type {string} */ entry, /** @type {string} */ file) => {
  const e = norm(entry);
  const f = norm(file);
  if (!e || !f) return false;
  const base = e.replace(/\/$/, '');
  if (isGlob(e)) return matcher(e.endsWith('/') ? `${e}**` : e).test(f) || matcher(`${base}/**`).test(f);
  return f === e || f.startsWith(`${base}/`);
};

const escapeRe = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// the path as a whole word: after the start, a space, a backtick, a quote or '('; before the end,
// a space or punctuation ('/' only after a directory entry, which carries its own slash)
const PATH_BEFORE = '(?:^|[\\s`\'"(])';
const PATH_AFTER = '(?=$|[\\s`\'")\\],;:!?]|\\.(?:\\s|$))';
/** @type {(entry: string, text: string) => boolean} */
const namesPath = (entry, text) => {
  if (entry.endsWith('/')) {
    const dir = escapeRe(entry.slice(0, -1));
    return new RegExp(`${PATH_BEFORE}${dir}(?:/|${PATH_AFTER})`).test(text);
  }
  return new RegExp(`${PATH_BEFORE}${escapeRe(entry)}${PATH_AFTER}`).test(text);
};

// a left_out item with a reason that names the entry (its path, or a directory without the slash)
/** @type {(entry: string, leftOut: Array<{ requirement?: string, reason?: string }>) => boolean} */
const declared = (entry, leftOut) => (Array.isArray(leftOut) ? leftOut : []).some((g) => {
  if (!g || !String(g.reason ?? '').trim()) return false;
  return namesPath(entry, String(g.requirement ?? '').replace(/\\/g, '/'));
});

/**
 * The docs check of a run: the docs the task expects against the run's changed files.
 * @param {{ text?: string, changed?: string[], leftOut?: Array<{ requirement?: string, reason?: string }> }} args
 * @returns {{ status: 'pass' | 'missing' | 'skipped', expected: string[], touched: string[], declared: string[], missing: string[], message: string }}
 */
function checkExpectedDocs({ text = '', changed = [], leftOut = [] } = {}) {
  const expected = expectedDocs(text);
  const files = Array.isArray(changed) ? changed : [];
  const touched = expected.filter((e) => files.some((f) => touches(e, f)));
  const counts = `docs expected: ${expected.length}, touched: ${touched.length}`;
  if (!expected.length) {
    return { status: 'skipped', expected, touched, declared: [], missing: [], message: `${counts}. Docs check skipped: the issue lists no docs under ## Expected files.` };
  }
  if (touched.length) {
    return { status: 'pass', expected, touched, declared: [], missing: [], message: `${counts}. The diff touches ${touched.join(', ')}.` };
  }
  const excused = expected.filter((e) => declared(e, leftOut));
  const missing = expected.filter((e) => !excused.includes(e));
  if (!missing.length) {
    return { status: 'pass', expected, touched, declared: excused, missing, message: `${counts}. Every expected doc is in left_out with a reason (${excused.join(', ')}): the reviewer judges it.` };
  }
  const lines = [
    `${counts}. The issue expects these docs; none changed:`,
    ...missing.map((m) => `- ${m}`),
    'Write them (a directory entry: any file under it), or put each one you leave out in left_out with its reason.',
  ];
  return { status: 'missing', expected, touched, declared: excused, missing, message: lines.join('\n') };
}

/** Whether `entry` (a file, a folder with its slash, a glob) is in `tree`. */
function present(entry, tree) {
  if (/[*?]/.test(entry)) {
    // the glob comes from an issue's text: globMatcher never backtracks, a RegExp could stall the dispatch
    const matcher = globMatcher(entry.replace(/\/$/, '/**'));
    return [...tree].some((f) => matcher.test(f));
  }
  if (tree.has(entry)) return true;
  const dir = entry.endsWith('/') ? entry : `${entry}/`;
  return [...tree].some((f) => f.startsWith(dir));
}

module.exports = {
  changedCatalogKeys,
  checkExpectedDocs,
  declaredEdits,
  declaredKeys,
  docsEntries,
  expectedDocs,
  expectedEntries,
  isCatalog,
  listedEntries,
  norm,
  parseExpectedFiles,
  plainMarks,
  present,
  textEntries,
  touches,
};
