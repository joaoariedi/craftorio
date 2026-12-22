// @ts-check
// A mockup's file, wherever an issue's link points (#938): a repository file at a commit, read from a clone the person
// already has (so with the access it has), or a page outside the project, downloaded. No model, no token in a link.
// - pathLink(file, commit) / parsePathLink(ref): the link of a file of a documents repository without a remote,
//   `<path from its root>?at=<commit>`, and it (or a plain path) read back; null for a URL, an absolute path or `..`;
// - parseFileLink(url): a GitHub or GitLab file link → { host, path, ref, file }, its file decoded; null for another URL;
// - originOf(repo): where a clone came from, { host, path, url }, or null; sameRepository(a, b) compares two of them;
// - readBlob(repo, commit, file): the file's bytes at that commit, null when it is not there;
// - contentProblem(file, data): 'empty', 'not_image' (not the PNG, JPEG, GIF or WebP its name says) or null;
// - imageNames(text): the image files a text names without a folder or a link, [{ name, index }]; never a placeholder;
// - downloadFile(url): a file outside the project, within the limits a person's PR review has (20 s, 10 MB); throws.
// Used by the run's start (issue-mockups.js) and by the plan's filing (fronts/plan/domains/plan-issue-mockups.js).

'use strict';

const { execFile } = require('child_process');
const { parseRepoUrl, PLATFORMS } = require('@craftorio/shared/platforms');
const { engineGitEnv, withSafeGit } = require('./engine-git');
const { tryGit } = require('./git-exec');

const READ_TIMEOUT_MS = 30e3;
const DOWNLOAD_TIMEOUT_MS = 20e3;
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_BLOB_BYTES = 64 * 1024 * 1024;

const encodePath = (/** @type {string} */ file) => file.split('/')
  .map((s) => encodeURIComponent(s).replace(/\(/g, '%28').replace(/\)/g, '%29')).join('/');
const pathLink = (/** @type {string} */ file, /** @type {string} */ commit) => `${encodePath(file)}?at=${commit}`;

const decoded = (/** @type {string} */ s) => { try { return decodeURIComponent(s); } catch { return s; } };
const escapes = (/** @type {string} */ file) => /^(?:[a-z]:|[\\/])/i.test(file) || file.split(/[\\/]/).includes('..');

/**
 * @param {string} ref
 * @returns {{ file: string, commit: string } | null}
 */
function parsePathLink(ref) {
  const s = String(ref || '').trim();
  if (!s || /^(?:[a-z][a-z0-9+.-]*:|#)/i.test(s)) return null;
  const file = decoded(s.replace(/[?#].*$/, '')).replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  if (!file || escapes(file)) return null;
  return { file, commit: /[?&]at=([0-9a-f]{40,64})(?:$|[&#])/i.exec(s)?.[1].toLowerCase() || '' };
}

/**
 * @param {string} url
 * @returns {{ host: string, path: string, ref: string, file: string } | null}
 */
function parseFileLink(url) {
  for (const p of PLATFORMS) {
    const link = p.parseFileUrl(url);
    if (!link) continue;
    const file = decoded(link.file);
    return escapes(file) ? null : { ...link, ref: decoded(link.ref), file };
  }
  return null;
}

/**
 * @param {string} repo
 * @returns {Promise<{ host: string, path: string, url: string } | null>}
 */
async function originOf(repo) {
  const url = repo ? await tryGit(['config', '--get', 'remote.origin.url'], repo) : null;
  const parsed = url ? parseRepoUrl(url) : null;
  return parsed && url ? { ...parsed, url } : null;
}

// a host without its port: an ssh origin never says the web's
const hostOf = (/** @type {{ host: string }} */ r) => r.host.replace(/:\d+$/, '').toLowerCase();
/** @param {{ host: string, path: string } | null} a @param {{ host: string, path: string } | null} b */
function sameRepository(a, b) {
  if (!a || !b || a.path.toLowerCase() !== b.path.toLowerCase()) return false;
  // an ssh alias (`git@work:acme/docs`) hides the host: the path alone says it
  return hostOf(a) === hostOf(b) || [a, b].some((r) => !hostOf(r).includes('.'));
}

/**
 * @param {string} repo @param {string} commit @param {string} file
 * @returns {Promise<Buffer | null>}
 */
function readBlob(repo, commit, file) {
  return new Promise((resolve) => {
    execFile('git', withSafeGit(['cat-file', 'blob', `${commit}:${file}`]), {
      cwd: repo, env: engineGitEnv(), encoding: 'buffer', timeout: READ_TIMEOUT_MS, windowsHide: true, maxBuffer: MAX_BLOB_BYTES,
    }, (err, stdout) => resolve(err ? null : stdout));
  });
}

const starts = (/** @type {Buffer} */ data, /** @type {string} */ bytes, at = 0) => data.subarray(at, at + bytes.length).toString('latin1') === bytes;
/** @type {Array<[RegExp, (data: Buffer) => boolean]>} */
const CONTENT = [
  [/\.png$/i, (d) => starts(d, '\x89PNG\r\n\x1a\n')],
  [/\.jpe?g$/i, (d) => starts(d, '\xff\xd8\xff')],
  [/\.gif$/i, (d) => starts(d, 'GIF87a') || starts(d, 'GIF89a')],
  [/\.webp$/i, (d) => starts(d, 'RIFF') && starts(d, 'WEBP', 8)],
];

/**
 * @param {string} file @param {Buffer} data
 * @returns {'empty' | 'not_image' | null}
 */
function contentProblem(file, data) {
  if (!data.length) return 'empty';
  const type = CONTENT.find(([name]) => name.test(file));
  return type && !type[1](data) ? 'not_image' : null;
}

// after a letter, a folder or a placeholder's end (`images/a.png`, `*-dark.png`, `{slug}.png`) it is part of something else
const IMAGE_NAME = /(?<![\p{L}\p{M}\d_/.%\\}>*$-])[\p{L}\d_][\p{L}\p{M}\d._()+@-]*\.(?:png|jpe?g|gif|webp|svg)(?![\p{L}\d_*{<-]|\.[\p{L}\d])/giu;

/**
 * @param {string} text
 * @returns {Array<{ name: string, index: number }>}
 */
const imageNames = (text) => [...String(text || '').matchAll(IMAGE_NAME)].map((m) => ({ name: m[0], index: m.index }));

/**
 * @param {string} url
 * @returns {Promise<Buffer>}
 */
async function downloadFile(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error(`larger than ${MAX_BYTES / 1024 / 1024} MB`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

module.exports = {
  contentProblem,
  downloadFile,
  imageNames,
  originOf,
  parseFileLink,
  parsePathLink,
  pathLink,
  readBlob,
  sameRepository,
};
