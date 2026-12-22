// @ts-check
// The recorded suite command and its folder-relative test paths, shared by the runner and the Oracle.
'use strict';

const path = require('node:path');

const PLAIN_FOLDER = /^[\w./-]+$/;

// A leading `cd` changes where the runner finds its files and executables.
const CD = /^cd\s+(?:\/d\s+)?(?:"([^"]+)"|'([^']+)'|([^\s"'&|;]+))\s*&&\s*(\S.*)$/i;
/** @param {string} command */
function cdPrefix(command) {
  const m = CD.exec(String(command || '').trim());
  if (!m) return null;
  const dir = String(m[1] || m[2] || m[3]).replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '');
  return dir && dir !== '.' ? { dir, rest: m[4].trim() } : null;
}

/** #575 The entries as one line: `cd <folder> && ` before each one outside the root, joined with ` && `; '' for none. */
function joinTestCommands(entries) {
  const cd = (folder) => (PLAIN_FOLDER.test(folder) ? folder : `"${folder}"`);
  return (entries || []).map((e) => (!e.folder || e.folder === '.' ? e.command : `(cd ${cd(e.folder)} && ${e.command})`)).join(' && ');
}

const shellEscape = (ch, quote, windows) => windows ? ch === '^' && !quote : ch === '\\' && quote !== "'";

// Split only at operators outside quotes and groups. Keep redirected file descriptors together.
function topLevelParts(line, { shell = false, platform = process.platform } = {}) {
  const parts = [];
  const windows = platform === 'win32';
  const separators = windows ? /[|&\n]/ : /[|&;\n]/;
  const quotes = shell && windows ? '"' : '"\'';
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];
    if (shell && shellEscape(ch, quote, windows)) { i++; continue; }
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (quotes.includes(ch)) { quote = ch; continue; }
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (depth !== 0) continue;
    const redirection = ch === '&' && (/[<>]/.test(line[i - 1] || '') || next === '>');
    const separator = shell ? !redirection && separators.test(ch) : line.startsWith(' && ', i);
    if (!separator) continue;
    parts.push(line.slice(start, i));
    const length = shell ? (ch === next && /[|&]/.test(ch) ? 2 : 1) : 4;
    i += length - 1;
    start = i + 1;
  }
  parts.push(line.slice(start));
  return parts.map((p) => p.trim());
}

/** Simple shell segments that can start an executable, including either side of a pipeline. */
const shellSegments = (line, platform) => topLevelParts(line, { shell: true, platform }).filter(Boolean);

// inside POSIX double quotes a backslash escapes only these; before anything else it stays
const DOUBLE_QUOTED_ESCAPE = /[$`"\\\n]/;
/**
 * #719 A simple segment's words, split at unquoted whitespace with topLevelParts' quote and escape rules (POSIX: `'`,
 * `"` and `\`; Windows: `"` and `^`), their quotes and escapes removed: `node --test "spec/price test.js"` and
 * `spec/price\ test.js` (`^ ` on Windows) are one word each.
 * @param {string} segment
 * @param {string} [platform]
 * @returns {string[]}
 */
function shellWords(segment, platform = process.platform) {
  const windows = platform === 'win32';
  const quotes = windows ? '"' : '"\'';
  const text = String(segment || '');
  const words = [];
  let word = null;
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (shellEscape(ch, quote, windows) && i + 1 < text.length) {
      const next = text[++i];
      word = (word ?? '') + (quote === '"' && !windows && !DOUBLE_QUOTED_ESCAPE.test(next) ? ch : '') + next;
    } else if (quote) {
      if (ch === quote) quote = '';
      else word += ch;
    } else if (quotes.includes(ch)) {
      quote = ch;
      word = word ?? '';
    } else if (/\s/.test(ch)) {
      if (word != null) words.push(word);
      word = null;
    } else word = (word ?? '') + ch;
  }
  if (word != null) words.push(word);
  return words;
}

const IN_FOLDER = /^\(cd (?:"([^"]+)"|(\S+)) && (.+)\)$/;

/** #575 The entries of a line joinTestCommands wrote → [{ folder, command }], or null (not such a line). */
function splitTestCommands(line) {
  const text = String(line || '').trim();
  if (!text.startsWith('(cd ')) return null;
  const entries = topLevelParts(text).map((p) => {
    const m = IN_FOLDER.exec(p);
    return m ? { folder: m[1] || m[2], command: m[3].trim() } : { folder: '.', command: p };
  });
  return entries.every((e) => e.command && !e.command.includes('(cd ')) ? entries : null;
}

const prefixed = (folder, file) => (file && folder !== '.' && !path.isAbsolute(file) ? `${folder}/${file}` : file);
// repository paths → the ones under `folder`, relative to it (the root's: all of them)
const underFolder = (folder, files) => (folder === '.' ? files : files.filter((f) => String(f).startsWith(`${folder}/`)).map((f) => String(f).slice(folder.length + 1)));

module.exports = {
  cdPrefix,
  joinTestCommands,
  prefixed,
  shellSegments,
  shellWords,
  splitTestCommands,
  underFolder,
};
