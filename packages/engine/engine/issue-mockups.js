// @ts-check
// The mockups a run's issues point at, read before any agent works (#938), so the developer and the UI reviewer get the
// same files and nobody guesses how to open a link. No model.
// - runTexts(task, issues): what the run was asked, one text per issue ({ number: '12' or 'L-3', text }) and what the task
//   says besides them: two issues may link different images with one name. The bodies of a run's issues are in its task:
//   a group's task has one `## 1. #12 title` section per issue (backlog.js groupTask);
// - prepareMockups({ texts, docsRepo, repo, docsFolder, outDir, simulated, fetchFile, reported }) →
//   { mockups: [{ file, ref, path?, issues }], problems: [{ path, where, kind: 'mockup', looked_in, reason, issue?, message }],
//   linked: the file names of every link }.
//   `mockups` are copied to outDir (the run's evidence/mockups): `file` is the name there, the issue's number before it
//   when another image took that name; no `path` without an outDir, nor for a page outside the project in a simulated run
//   (it makes no network call, the link is kept). `problems` say why a mockup cannot be read: `missing`, `no_commit`,
//   `empty`, `not_image`, `download`, or `name_only` (only an image's name, which says nothing of where it is).
// What counts as a mockup: each link to one (ui-review-checks.js mockupLinks), a path under the documents folder, and an
// image's bare name on a line about a mockup, under a Mockups heading or in a `[a.png, b.png]` list. Not counted: code
// examples, the `## Expected files` section, what the issues create (issue-contract.js createdBy), and for a path or a
// name, one the same issue links. A path that is not there is a problem only where the text demands a mockup; `reported`
// are the paths the contract check already says are missing.
// A link is read from the clone of its repository (the project's documents or its code) at the commit it says, or the
// branch; a link to another place is downloaded. The gate on it: run/issue-preconditions.js.

'use strict';

const fs = require('fs');
const path = require('path');
const I18n = require('@craftorio/shared/i18n');
const { HEADING } = require('@craftorio/shared/issue-links');
const { issueLabel } = require('@craftorio/shared/roadmap-model');
const { plainMarks } = require('./expected-files');
const { tryGit } = require('./git-exec');
const { createdBy, NEW_BEFORE } = require('./issue-contract');
const {
  contentProblem,
  downloadFile,
  imageNames,
  originOf,
  parseFileLink,
  parsePathLink,
  readBlob,
  sameRepository,
} = require('./mockup-files');
const { issueMockups, mockupLinks } = require('./ui-review-checks');
const { FETCH_TIMEOUT_MS, git, isUnder } = require('./worktree');

/** @typedef {{ number: string | null, text: string }} RunText */
/** @typedef {{ dir: string, origin: { host: string, path: string } | null }} Root */
/** @typedef {{ data?: Buffer, kept?: boolean, reason?: string, path?: string, looked_in?: string, detail?: string }} Read */

const FULL_COMMIT = /^[0-9a-f]{40,64}$/i;
const LINK = /!?\[(?:\\.|[^\]\\])*\]\([^)\n]*\)/g;
const NAME_LIST = /\[([^[\]\n]+)\](?![([:])/g;
const EXPECTED = /^expected files\b/i;
const MOCKUPS_TITLE = /^(?:mock-?ups?|designs?)\b/i;
const MOCKUP_WORD = /\bmock-?ups?\b/i;
const DESIGN_WORD = /\bdesigns?\b/i;

const unix = (/** @type {unknown} */ s) => String(s || '').replace(/\r\n/g, '\n');

// a group's task cut at the title of each of its issues, in their order
function groupTexts(/** @type {string} */ task, /** @type {any[]} */ issues) {
  /** @type {RunText[]} */
  const texts = [];
  let rest = task;
  let number = null;
  for (const [n, issue] of issues.entries()) {
    const title = `## ${n + 1}. ${issueLabel(issue)} `;
    const at = rest.startsWith(title) ? 0 : rest.indexOf(`\n${title}`);
    if (at < 0) continue;
    texts.push({ number, text: rest.slice(0, at) });
    rest = rest.slice(at + title.length);
    number = issueLabel(issue).replace(/^#/, '');
  }
  return [...texts, { number, text: rest }];
}

/**
 * @param {unknown} task @param {any[]} issues
 * @returns {RunText[]}
 */
function runTexts(task, issues) {
  const own = (issues || []).filter((i) => i && typeof i === 'object' && i.number != null);
  const bodies = own.map((i) => ({ number: issueLabel(i).replace(/^#/, ''), text: unix(i.body).trim() })).filter((b) => b.text);
  const rest = bodies.reduce((text, b) => text.split(b.text).join('\n\n'), unix(task));
  const said = bodies.length || !own.length ? [{ number: null, text: rest }]
    : own.length === 1 ? [{ number: issueLabel(own[0]).replace(/^#/, ''), text: rest }] : groupTexts(rest, own);
  return [...bodies, ...said].filter((t) => t.text.trim());
}

// the text without its code examples: a fenced block, and a link shown inside backticks
function withoutExamples(/** @type {string} */ text) {
  let fence = '';
  return unix(text).split('\n').map((line) => {
    const mark = /^\s{0,3}(?:[-*+]\s+)?(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (!fence || (mark[0] === fence[0] && mark.length >= fence.length))) { fence = fence ? '' : mark; return ''; }
    return fence ? '' : line.replace(/`[^`\n]*\]\([^`\n]*`/g, '');
  }).join('\n');
}

// the image names of a line that stand for a mockup, with the folder named before each
function namesOf(/** @type {string} */ line, /** @type {boolean} */ demanded) {
  const lists = [...line.matchAll(NAME_LIST)].filter((m) => m[1].split(/[,;]/).every((p) => imageNames(p.trim())[0]?.name === p.trim().replace(/^[`*_]+|[`*_]+$/g, '')));
  const listed = (/** @type {number} */ at) => lists.some((m) => at > m.index && at < m.index + m[0].length);
  return imageNames(line).filter(({ index }) => demanded || listed(index) || (line[index - 1] === '`' && DESIGN_WORD.test(line)))
    .map(({ name, index }) => ({ name, index, within: [...line.slice(0, index).matchAll(/`([^`\s]+\/)`/g)].pop()?.[1] || '' }));
}

/**
 * What a text names without a link: the paths under the documents folder ({ path, demanded }) and the bare image names
 * ({ name, within }).
 * @param {string} text @param {string} docsFolder @param {(p: string, within: string) => boolean} created
 */
function unlinked(text, docsFolder, created) {
  /** @type {Map<string, boolean>} */
  const paths = new Map();
  /** @type {Map<string, string>} */
  const names = new Map();
  let title = '';
  for (const raw of plainMarks(text).split('\n')) {
    const heading = HEADING.exec(raw);
    if (heading) title = heading[1];
    if (heading || EXPECTED.test(title)) continue;
    const line = raw.replace(LINK, ' ').replace(/<[^>\n]*>/g, ' ');
    const demanded = MOCKUPS_TITLE.test(title) || MOCKUP_WORD.test(line);
    const isNew = (/** @type {number} */ at, /** @type {number} */ length) => /^[`"'*_]*\s*\(new\)/i.test(line.slice(at + length)) || NEW_BEFORE.test(line.slice(0, at).replace(/[`"'*_]+$/, ''));
    for (const { ref } of issueMockups(line, docsFolder)) {
      const at = line.indexOf(ref);
      const inUrl = /:\/\/\S*$/.test(line.slice(0, at));
      if (isNew(at, ref.length) || created(ref, '')) continue;
      paths.set(ref, !!paths.get(ref) || (demanded && !inUrl));
    }
    for (const { name, index, within } of namesOf(line.replace(/\bhttps?:\/\/\S+/g, (url) => ' '.repeat(url.length)), demanded)) {
      if (!names.has(name) && !isNew(index, name.length) && !created(name, within)) names.set(name, within);
    }
  }
  return { paths: [...paths].map(([p, d]) => ({ path: p, demanded: d })), names: [...names].map(([name, within]) => ({ name, within })) };
}

function readDisk(/** @type {string} */ root, /** @type {string} */ file) {
  const full = path.join(root, ...file.split('/'));
  try { return isUnder(root, full) && fs.statSync(full).isFile() ? fs.readFileSync(full) : null; } catch { return null; }
}

// a link's branch and file, the branch's slashes taken back: `feat/cart` + `a.png` of `feat` + `cart/a.png`
function branchForms(/** @type {string} */ ref, /** @type {string} */ file) {
  const parts = [ref, ...file.split('/')];
  return parts.slice(0, -1).map((_, i) => ({ branch: parts.slice(0, i + 1).join('/'), file: parts.slice(i + 1).join('/') }));
}

class Reader {
  /** @param {Root[]} roots @param {boolean} simulated @param {(url: string) => Promise<Buffer>} fetchFile */
  constructor(roots, simulated, fetchFile) {
    this.roots = roots;
    this.simulated = simulated;
    this.fetchFile = fetchFile;
    /** @type {Set<string>} */
    this.fetched = new Set();
  }

  async hasCommit(/** @type {string} */ dir, /** @type {string} */ commit) {
    return await tryGit(['cat-file', '-e', `${commit}^{commit}`], dir) !== null;
  }

  // the file at a commit; one the clone does not have yet is fetched once (never in a simulated run)
  async atCommit(/** @type {Root} */ root, /** @type {string} */ commit, /** @type {string} */ file) {
    const data = await readBlob(root.dir, commit, file);
    const key = `${root.dir}\n${commit}`;
    if (data || this.simulated || !root.origin || this.fetched.has(key) || await this.hasCommit(root.dir, commit)) return data;
    this.fetched.add(key);
    const got = await git(['fetch', '-q', '--no-tags', 'origin', commit], root.dir, { timeout: FETCH_TIMEOUT_MS, auth: true }).then(() => true, () => false);
    return got ? readBlob(root.dir, commit, file) : null;
  }

  async atBranch(/** @type {Root} */ root, /** @type {string} */ ref, /** @type {string} */ file) {
    for (const form of branchForms(ref, file)) {
      for (const name of [`refs/remotes/origin/${form.branch}`, form.branch]) {
        const commit = await tryGit(['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`], root.dir);
        const data = commit && FULL_COMMIT.test(commit) ? await readBlob(root.dir, commit, form.file) : null;
        if (data) return data;
      }
    }
    return null;
  }

  /** @returns {Promise<Read>} */
  async repositoryFile(/** @type {Root[]} */ roots, /** @type {string} */ ref, /** @type {string} */ file) {
    const pinned = FULL_COMMIT.test(ref);
    for (const root of roots) {
      const data = pinned ? await this.atCommit(root, ref, file) : await this.atBranch(root, ref, file);
      if (data) return { data };
    }
    const known = !pinned || (await Promise.all(roots.map((r) => this.hasCommit(r.dir, ref)))).includes(true);
    return { reason: known ? 'missing' : 'no_commit', path: file, looked_in: roots[0]?.dir || '' };
  }

  /** @returns {Read} */
  diskFile(/** @type {string[]} */ files) {
    for (const root of this.roots) {
      for (const file of files) {
        const data = readDisk(root.dir, file);
        if (data) return { data };
      }
    }
    return { reason: 'missing', path: files[0], looked_in: this.roots[0]?.dir || '' };
  }

  /** @returns {Promise<Read>} */
  async link(/** @type {string} */ ref) {
    if (!/^https?:\/\//i.test(ref)) {
      const link = parsePathLink(ref);
      if (!link) return { reason: 'missing', path: ref.slice(0, 200), looked_in: this.roots[0]?.dir || '' };
      return link.commit ? this.repositoryFile(this.roots, link.commit, link.file) : this.diskFile([link.file]);
    }
    const file = parseFileLink(ref);
    const root = file && this.roots.find((r) => sameRepository(r.origin, file));
    if (file && root) return this.repositoryFile([root], file.ref, file.file);
    if (this.simulated) return { kept: true };
    // the address without its query: a signed link carries a key there
    const address = ref.replace(/[?#].*$/, '').replace(/\/\/[^/@]*@/, '//');
    try {
      return { data: await this.fetchFile(ref) };
    } catch (e) {
      return { reason: 'download', path: address, looked_in: address.split('/')[2], detail: e instanceof Error ? e.message : String(e) };
    }
  }
}

// the copies of a run: a name another image took gets the issue's number before it, then a counter
class Copies {
  /** @param {string} outDir */
  constructor(outDir) {
    this.outDir = outDir;
    /** @type {Map<string, { name: string, data: Buffer }>} */
    this.taken = new Map();
  }

  /** @returns {{ file: string, path?: string }} */
  add(/** @type {string} */ file, /** @type {Buffer} */ data, /** @type {RunText['number']} */ number) {
    const plain = file.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
    const numbered = number ? `${number}-${plain}` : plain;
    for (let i = 0; ; i++) {
      const name = i === 0 ? plain : i === 1 ? numbered : `${i}-${numbered}`;
      const other = this.taken.get(name.toLowerCase());
      if (other && !other.data.equals(data)) continue;
      const full = this.outDir && path.join(this.outDir, other?.name || name);
      if (!other) {
        this.taken.set(name.toLowerCase(), { name, data });
        if (full) { fs.mkdirSync(this.outDir, { recursive: true }); fs.writeFileSync(full, data); }
      }
      return { file: other?.name || name, ...(full ? { path: full } : {}) };
    }
  }
}

async function rootsOf(/** @type {string[]} */ dirs) {
  const there = [...new Set(dirs.filter(Boolean).map((d) => path.resolve(d)))].filter((d) => fs.existsSync(d));
  return Promise.all(there.map(async (dir) => ({ dir, origin: await originOf(dir) })));
}

/**
 * @param {{ texts: RunText[], docsRepo?: string, repo?: string, docsFolder?: string, outDir?: string, simulated?: boolean,
 *   fetchFile?: (url: string) => Promise<Buffer>, reported?: string[] }} options
 */
async function prepareMockups({ texts, docsRepo = '', repo = '', docsFolder = '', outDir = '', simulated = false, fetchFile = downloadFile, reported = [] }) {
  const clean = texts.map((t) => ({ number: t.number, text: withoutExamples(t.text) }));
  const found = clean.map((t) => ({ ...t, links: mockupLinks(t.text, docsFolder || undefined) }));
  const created = createdBy(plainMarks(clean.map((t) => t.text).join('\n\n')));
  const allLinks = found.flatMap((t) => t.links);
  const said = found.map((t) => ({ ...t, ...unlinked(t.text, docsFolder, created) }));
  if (!said.some((t) => t.links.length || t.paths.length || t.names.length)) return { mockups: [], problems: [], linked: [] };
  const reader = new Reader(await rootsOf([docsRepo, repo]), simulated, fetchFile);
  const copies = new Copies(outDir);
  /** @type {Array<{ file: string, ref: string, path?: string, issues: any[] }>} */
  const mockups = [];
  /** @type {Array<Record<string, any>>} */
  const problems = [];
  /** @type {Map<string, { issues: any[] } | null>} */
  const seen = new Map();

  const fail = (/** @type {Read} */ read, /** @type {RunText['number']} */ number) => {
    const { reason = 'missing', path: file = '', looked_in = '', detail = '' } = read;
    if (problems.some((p) => p.path === file && p.reason === reason)) return;
    problems.push({ path: file, where: 'docs', kind: 'mockup', looked_in, reason, ...(number ? { issue: number } : {}), ...(detail ? { detail } : {}),
      message: I18n.t(`engine.mockup_${reason}`, { detail, place: looked_in }, 'en') });
  };
  const take = (/** @type {string} */ file, /** @type {string} */ ref, /** @type {Read} */ read, /** @type {RunText['number']} */ number) => {
    const bad = read.data ? contentProblem(file, read.data) : null;
    if (read.reason || bad) { fail(bad ? { reason: bad, path: parsePathLink(ref)?.file || parseFileLink(ref)?.file || file, looked_in: read.looked_in } : read, number); return null; }
    const copy = read.data ? copies.add(file, read.data, number) : { file };
    const same = mockups.find((m) => (copy.path ? m.path === copy.path : m.ref === ref));
    const entry = same || { ...copy, ref, issues: [] };
    if (!same) mockups.push(entry);
    if (number && !entry.issues.includes(number)) entry.issues.push(number);
    return entry;
  };

  for (const { number, links } of found) {
    for (const { file, ref } of links) {
      const before = seen.get(ref);
      if (before && number && !before.issues.includes(number)) before.issues.push(number);
      if (!seen.has(ref)) seen.set(ref, take(file, ref, await reader.link(ref), number));
    }
  }
  for (const { number, links, paths, names } of said) {
    const linked = new Set((number ? links : allLinks).map((l) => l.file));
    for (const { path: file, demanded } of paths.filter((p) => !linked.has(path.posix.basename(p.path)))) {
      const read = reader.diskFile([file]);
      if (read.data || (demanded && !reported.includes(file))) take(path.posix.basename(file), file, read, number);
    }
    for (const { name, within } of names.filter((n) => !linked.has(n.name) && !paths.some((p) => path.posix.basename(p.path) === n.name))) {
      const read = reader.diskFile([...(within && parsePathLink(within) ? [`${within}${name}`] : []), name]);
      take(name, within && read.data ? `${within}${name}` : name, read.data ? read : { reason: 'name_only', path: name, looked_in: read.looked_in }, number);
    }
  }
  return { mockups, problems, linked: allLinks.map((l) => l.file) };
}

module.exports = {
  prepareMockups,
  runTexts,
};
