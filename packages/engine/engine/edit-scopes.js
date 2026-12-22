// @ts-check
// #1035 Two edits of one file compared by the part of it each one changes: the rule that lets the Roadmap run two items
// beside each other on a shared file (domains/roadmap/roadmap-schedule.js sharedEntries). Pure: no file, git or model.
// - An edit record (editOf): { path, format, operation, scope, source }: the repository-relative path, a name of FORMATS
//   or null, `change` (add, change or remove, compared alike), the list of keys or null (none declared, or not readable),
//   and `declared` (an issue's text: expected-files.js declaredEdits) or `diff` (what a run really changed: diffEdits).
// - compareEdits(a, b): two sides' records on a path they share, each side a list (its declared record, its diff record
//   or both) → { verdict, reason, edits }, `edits` the record that decided each side, a's first. Swapped sides give the
//   same verdict and reason. Only `independent` proves that the two edits never meet:
//     unsupported_format  unknown      no format reads the file (source code, a lockfile, a changelog, generated output)
//     keys_undeclared     unknown      a run changed a part it did not declare, or its changes cannot be read
//     keys_missing        unknown      a side declares no valid scope, or names the file through a folder or a pattern
//     keys_overlap        conflict     the two scopes meet
//     keys_disjoint       independent  complete scopes on both sides, none meets the other
//   With several problems the first one above wins (firstReason).
// - FORMATS: how each format recognizes its files (`matches`, a pattern of them too; `exact`, one file), validates a
//   declared scope (`valid`) and compares two scopes (`covers`, `overlap`). A new format is one more entry here.
// json-keys: the translation catalogs of #618 (isCatalog: a .json file in a translations folder, never a lockfile, a
// changelog or a generated file) by dotted key; a key and its parent are the same place.

'use strict';

/** @typedef {import('@craftorio/shared/types').EditRecord} EditRecord */
/** @typedef {import('@craftorio/shared/types').EditVerdict} EditVerdict */
/**
 * @typedef {object} EditFormat
 * @property {(file: string) => boolean} matches
 * @property {(file: string) => boolean} exact
 * @property {(scope: any) => boolean} valid
 * @property {(declared: string[], real: string[]) => boolean} covers
 * @property {(a: string[], b: string[]) => boolean} overlap
 */

/** A path with forward slashes, no `./`. @param {unknown} p */
const norm = (p) => String(p ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '');

// ---- json-keys: translation catalogs (#618)
const CATALOG_FOLDERS = new Set(['i18n', 'lang', 'locale', 'locales', 'translations']);
// always protected, whatever their folder: lockfiles, changelogs, and generated files (no trusted record of their inputs)
const PROTECTED_NAME = /(?:^|[._-])(?:lock|shrinkwrap)\.json$|^change-?log\b/i;
const GENERATED_PATH = /(?:^|[/._-])generated(?:[/._-]|$)/i;

/** A translation catalog, or a pattern of them. @param {string} file */
function catalogPlace(file) {
  const p = norm(file);
  const folders = p.split('/');
  const name = folders.pop() || '';
  return /\.json$/i.test(name) && folders.some((d) => CATALOG_FOLDERS.has(d.toLowerCase())) && !PROTECTED_NAME.test(name) && !GENERATED_PATH.test(p);
}
/** One translation catalog, named by its exact path. @param {string} file */
const isCatalog = (file) => catalogPlace(file) && !/[*?{}]/.test(file);

// dotted names, never empty between two dots, never a wildcard
const KEY = /^[\p{L}\p{N}_$@-]+(?:\.[\p{L}\p{N}_$@-]+)*$/u;
/** Whether every key is a whole dotted name. @param {string[]} keys */
const validKeys = (keys) => keys.every((k) => KEY.test(k));

const under = (/** @type {string} */ key, /** @type {string} */ parent) => key === parent || key.startsWith(`${parent}.`);
/** Whether two key sets meet: an equal key, or one a dotted parent of the other. @param {string[]} a @param {string[]} b */
const keysOverlap = (a, b) => a.some((x) => b.some((y) => under(x, y) || under(y, x)));
/** Whether every one of `keys` is declared, itself or through a parent. @param {string[]} declared @param {string[]} keys */
const coversKeys = (declared, keys) => keys.every((k) => declared.some((d) => under(k, d)));

// ---- the formats
/** @type {Map<string, EditFormat>} */
const FORMATS = new Map([
  ['json-keys', {
    matches: catalogPlace,
    exact: isCatalog,
    valid: (scope) => Array.isArray(scope) && scope.length > 0 && validKeys(scope),
    covers: coversKeys,
    overlap: keysOverlap,
  }],
]);

/**
 * The record of one edit; a file no format reads has no scope, whatever its line declares.
 * @param {string} path @param {string[] | null | undefined} scope @param {'declared' | 'diff'} source
 * @returns {EditRecord}
 */
function editOf(path, scope, source) {
  const format = [...FORMATS].find(([, f]) => f.matches(path))?.[0] ?? null;
  return { path, format, operation: 'change', scope: format && Array.isArray(scope) ? scope : null, source };
}

/**
 * The records of what a run really changed; a file whose changes could not be read has no scope.
 * @param {{ changedFiles?: string[], changedKeys?: Record<string, string[] | null> | null }} run
 * @returns {EditRecord[]}
 */
const diffEdits = ({ changedFiles = [], changedKeys = null }) => changedFiles.map((f) => editOf(f, changedKeys?.[f], 'diff'));

// ---- the comparator
/** Each reason's verdict, the reason that wins first. @type {Map<EditVerdict['reason'], EditVerdict['verdict']>} */
const VERDICTS = new Map([
  ['unsupported_format', 'unknown'],
  ['keys_undeclared', 'unknown'],
  ['keys_missing', 'unknown'],
  ['keys_overlap', 'conflict'],
  ['keys_disjoint', 'independent'],
]);

/**
 * The one answer of several: the first reason in the table's order, with its verdict.
 * @param {Array<EditVerdict['reason'] | null>} reasons
 * @returns {{ verdict: EditVerdict['verdict'], reason: EditVerdict['reason'] }}
 */
function firstReason(reasons) {
  const [reason, verdict] = [...VERDICTS].find(([r]) => reasons.includes(r)) || ['unsupported_format', 'unknown'];
  return { verdict, reason };
}

/**
 * The record that stands for one side, and why it proves nothing (null: its declared scope is complete).
 * @param {EditRecord[]} side @param {EditFormat} format
 * @returns {{ edit: EditRecord | null, problem: EditVerdict['reason'] | null }}
 */
function sideOf(side, format) {
  const declared = side.find((e) => e.source === 'declared') || null;
  const real = side.find((e) => e.source === 'diff');
  const scope = declared && format.valid(declared.scope) ? declared.scope : null;
  if (real && !(declared && real.scope && format.covers(scope || [], real.scope))) return { edit: real, problem: 'keys_undeclared' };
  return { edit: declared, problem: scope ? null : 'keys_missing' };
}

/**
 * Whether the edits of two sides on a path they share can be made side by side.
 * @param {EditRecord[]} a @param {EditRecord[]} b
 * @returns {EditVerdict}
 */
function compareEdits(a, b) {
  const names = new Set([...a, ...b].flatMap((e) => (e.format ? [e.format] : [])));
  const format = names.size === 1 ? FORMATS.get([...names][0]) : undefined;
  if (!format) return { ...firstReason(['unsupported_format']), edits: [a[0] || null, b[0] || null] };
  const [x, y] = [sideOf(a, format), sideOf(b, format)];
  const edits = [x.edit, y.edit];
  if (x.problem || y.problem) return { ...firstReason([x.problem, y.problem]), edits };
  // a folder or a pattern on one side: no scope says what it changes in this file
  const path = x.edit?.path || '';
  if (path !== y.edit?.path || !format.exact(path)) return { ...firstReason(['keys_missing']), edits };
  const meet = format.overlap(x.edit?.scope || [], y.edit?.scope || []);
  return { ...firstReason([meet ? 'keys_overlap' : 'keys_disjoint']), edits };
}

module.exports = {
  compareEdits,
  diffEdits,
  editOf,
  firstReason,
  FORMATS,
  isCatalog,
  norm,
  validKeys,
};
