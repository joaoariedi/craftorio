// @ts-check
// The mockups the spec's requirements cite, for the issues plan-to-issues files (#938). No model.
// - citations(spec): every image named in the Requirements section, with its requirement: a link, an <img>, a path in the
//   item's folder or a bare name (`[menu.png, home.png]`), → [{ requirement, target, linked }]. Not cited: a code
//   block, an HTML comment, an outside page, a placeholder, a name marked `(new)`.
// - readMockups({ spec, item folder and location, records }) → { images: [{ name, url, file, requirements }], problems:
//   [{ image, requirements, reason }] }. A relative link is read from the item's folder, then the repository's root; a
//   bare name from the item's `images/`, then its folder. Each image is pinned to a commit whose file is the one on
//   disk: on the remote's documents branch when there is a remote (a page link, for whoever can open the repository),
//   else a local commit (`<path>?at=<commit>`). One that only this computer has is a problem (`unpublished`,
//   `uncommitted`), as one missing, empty or not an image. An image of another site keeps its link, unless it has a key.
// - blockedMessage(problems): why nothing was filed, in the interface's language (plan-issue-job.js).
// - addMockups(issue, images, differences, language): an issue's body with its `## Mockups` section: each image of its
//   requirements, and where a signed decision differs from one. Nothing for an issue without images.

'use strict';

const fs = require('fs');
const path = require('path');
const I18n = require('@craftorio/shared/i18n');
const { parseRepoUrl, pinnedFileUrl, projectPlatform } = require('@craftorio/shared/platforms');
const { TECH } = require('@craftorio/engine/domains/po/issue-refresh');
const { mockupSection } = require('@craftorio/engine/domains/po/issue-mockup-links');
const { defaultBase, tryGit } = require('@craftorio/engine/engine/git-exec');
const {
  contentProblem,
  imageNames,
  originOf,
  parseFileLink,
  pathLink,
  readBlob,
  sameRepository,
} = require('@craftorio/engine/engine/mockup-files');
const { FETCH_TIMEOUT_MS, isUnder } = require('@craftorio/engine/engine/worktree');

/** @typedef {{ requirement: string, target: string, linked: boolean }} Citation */
/** @typedef {{ name: string, url: string, file: string, requirements: string[] }} Image */

const HISTORY = 100;
const IMAGE = /\.(?:png|jpe?g|gif|webp|svg)$/i;
const PAGE = /\.html?$/i;
const OUTSIDE = /^https?:\/\//i;
const REQUIREMENT = /^(?:\s*[-*]\s+)?(?:\*\*)?\b(R\d+)\./;
const KEY = /:\/\/[^/@]*@|[?&][^=&]*(?:token|key|signature|sig|secret|password|credential)[^=&]*=/i;
const LINK = /!?\[((?:\\.|[^\]\\])*)\]\(\s*(?:<([^>\n]+)>|([^)\s]+))[^)\n]*\)/g;
const REFERENCE = /!?\[([^\]\n]+)\]\[([^\]\n]*)\]/g;
const DEFINITION = /^\s{0,3}\[([^\]\n]+)\]:\s*<?([^\s>]+)>?.*$/gm;
const IMG = /<img\b[^>]*?\bsrc\s*=\s*["']([^"'>]+)["'][^>]*>/gi;
const NEW_AFTER = /^[`*_]*\s*\*{0,2}\((?:new|to create|novo|nova)\)/i;

const requirementsSection = (/** @type {string} */ spec) => spec.split(/(?=^## )/m).find((part) => /^## (?:Requirements|Requisitos)\s*$/mi.test(part)) || '';
const withoutExamples = (/** @type {string} */ text) => text.replace(/\r\n/g, '\n').replace(/<!--[\s\S]*?-->/g, '').replace(/^\s{0,3}(`{3,}|~{3,})[\s\S]*?(?:^\s{0,3}\1.*$|(?![\s\S]))/gm, '');

// the section cut by requirement: the same ids requirementsOf reads (plan-issue-draft.js); a heading ends one
function blocksOf(/** @type {string} */ section) {
  const blocks = [{ requirement: '', text: '' }];
  for (const line of section.split('\n')) {
    const id = REQUIREMENT.exec(line)?.[1];
    if (id || /^#{1,6}\s/.test(line)) blocks.push({ requirement: id || '', text: '' });
    blocks[blocks.length - 1].text += `${line}\n`;
  }
  return blocks;
}

/**
 * @param {string} spec @param {string[]} [known] the images the item has, for a name with spaces
 * @returns {Citation[]}
 */
function citations(spec, known = []) {
  const source = withoutExamples(String(spec || ''));
  const definitions = new Map([...source.matchAll(DEFINITION)].map((m) => [m[1].toLowerCase(), m[2]]));
  /** @type {Citation[]} */
  const out = [];
  for (const { requirement, text } of blocksOf(requirementsSection(source))) {
    const cite = (/** @type {string} */ target, linked = true) => {
      const file = target.replace(/[?#].*$/, '');
      const counts = IMAGE.test(file) || (PAGE.test(file) && !OUTSIDE.test(target));
      if (counts && !out.some((c) => c.requirement === requirement && c.target === target)) out.push({ requirement, target, linked });
    };
    let rest = text.replace(DEFINITION, ' ');
    const take = (/** @type {RegExp} */ form, /** @type {(m: any[]) => string} */ targetOf) => {
      rest = rest.replace(form, (...m) => {
        const [at, whole] = m.slice(-2);
        if (!NEW_AFTER.test(whole.slice(at + m[0].length))) cite(targetOf(m));
        return ' ';
      });
    };
    take(LINK, (m) => (m[2] || m[3] || '').trim());
    take(REFERENCE, (m) => definitions.get((m[2] || m[1]).toLowerCase()) || '');
    take(IMG, (m) => m[1].trim());
    take(/https?:\/\/[^\s<>"'`)\]]+/g, (m) => m[0]);
    take(/(?<![\p{L}\d_/.%\\}>*$-])(?:\.\/)?images\/[^\s`"'()[\]<>{}*,;|]+?\.(?:png|jpe?g|gif|webp|svg)(?![\p{L}\d])/giu, (m) => m[0]);
    for (const name of [...known].sort((a, b) => b.length - a.length)) {
      for (let at = rest.indexOf(name); at >= 0; at = rest.indexOf(name, at + 1)) {
        if (/[\p{L}\d_/.%-]$/u.test(rest.slice(0, at)) || /^[\p{L}\d_-]/u.test(rest.slice(at + name.length))) continue;
        if (!NEW_AFTER.test(rest.slice(at + name.length))) cite(name, false);
        rest = rest.slice(0, at) + ' '.repeat(name.length) + rest.slice(at + name.length);
      }
    }
    for (const { name, index } of imageNames(rest)) if (!NEW_AFTER.test(rest.slice(index + name.length))) cite(name, false);
  }
  return out;
}

const filesIn = (/** @type {string} */ dir) => { try { return fs.readdirSync(dir).filter((f) => IMAGE.test(f)); } catch { return []; } };

function readLocal(/** @type {string} */ repo, /** @type {string} */ file) {
  const full = path.join(repo, ...file.split('/'));
  try { return isUnder(repo, full) && fs.statSync(full).isFile() ? fs.readFileSync(full) : null; } catch { return null; }
}

// where a citation may be, from the repository's root: what it says from the item's folder first
function placesOf(/** @type {Citation} */ { target, linked }, /** @type {string} */ itemDir) {
  if (!linked) return [`${itemDir}/images/${target}`, `${itemDir}/${target}`];
  let file = target.replace(/[?#].*$/, '');
  try { file = decodeURIComponent(file); } catch { /* as it is written */ }
  if (/^[a-z][a-z0-9+.-]*:/i.test(file)) return [];
  const root = file.startsWith('/');
  return (root ? [file.slice(1)] : [`${itemDir}/${file}`, file]).map((f) => path.posix.normalize(f)).filter((f) => !f.startsWith('../') && !f.startsWith('/'));
}

// the commit and the link of a file as it is on disk
class Pins {
  /** @param {string} repo @param {Array<Record<string, any> | null | undefined>} records the projects whose repository it may be */
  constructor(repo, records) {
    this.repo = repo;
    this.records = records;
    this.remote = false;
    this.prefix = '';
  }

  async open() {
    this.remote = !!await tryGit(['config', '--get', 'remote.origin.url'], this.repo);
    this.origin = await originOf(this.repo);
    this.prefix = await tryGit(['rev-parse', '--show-prefix'], this.repo) || '';
    const branch = this.remote ? await defaultBase(this.repo) : null;
    if (branch) await tryGit(['fetch', '-q', '--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], this.repo, { timeout: FETCH_TIMEOUT_MS, auth: true });
    const tip = this.remote ? `refs/remotes/origin/${branch}` : 'HEAD';
    this.tip = await tryGit(['rev-parse', '--verify', '--quiet', `${tip}^{commit}`], this.repo);
  }

  // the newest commit of the branch that has this very file, the branch's tip first
  async commitOf(/** @type {string} */ file) {
    const full = this.prefix + file;
    const hash = this.tip && await tryGit(['hash-object', '--', file], this.repo);
    if (!hash || !this.tip) return null;
    const has = async (/** @type {string} */ commit) => await tryGit(['rev-parse', '--verify', '--quiet', `${commit}:${full}`], this.repo) === hash;
    if (await has(this.tip)) return this.tip;
    const log = await tryGit(['log', '-n', String(HISTORY), '--format=%H', this.tip, '--', `:(top,literal)${full}`], this.repo);
    for (const commit of (log || '').split('\n').filter(Boolean)) if (await has(commit)) return commit;
    return null;
  }

  // the repository's address for a person: the project's own when an ssh alias hides the host
  link(/** @type {string} */ file, /** @type {string} */ commit) {
    const full = this.prefix + file;
    if (!this.origin) return pathLink(full, commit);
    const same = this.records.find((r) => parseRepoUrl(r?.repo)?.path.toLowerCase() === this.origin?.path.toLowerCase());
    const repo = same?.repo || this.origin.url;
    const { host, path: name } = parseRepoUrl(repo) || this.origin;
    const port = /^https?:\/\/(?:[^@/]+@)?[^/:]+(:\d+)/i.exec(repo)?.[1] || '';
    return pinnedFileUrl(projectPlatform(same || { repo })?.id, { host: host + port, path: name }, { commit, file: full });
  }
}

/** @param {{ spec: string, itemDir: string, repo: string, records?: Array<Record<string, any> | null | undefined> }} options */
async function readMockups({ spec, itemDir, repo, records = [] }) {
  const known = [`${itemDir}/images`, itemDir].flatMap((dir) => filesIn(path.join(repo, ...dir.split('/'))));
  const cited = citations(spec, known);
  /** @type {Map<string, Image>} */
  const images = new Map();
  /** @type {Map<string, { image: string, requirements: string[], reason: string }>} */
  const problems = new Map();
  if (!cited.length) return { images: [], problems: [] };
  const pins = new Pins(repo, records);
  await pins.open();

  const pinned = async (/** @type {string} */ name, /** @type {string[]} */ places) => {
    for (const file of places) {
      const data = readLocal(repo, file);
      if (!data) continue;
      const reason = contentProblem(file, data);
      if (reason) return { reason };
      const commit = await pins.commitOf(file);
      return commit ? { name: path.posix.basename(file), file, url: pins.link(file, commit) } : { reason: pins.remote ? 'unpublished' : 'uncommitted' };
    }
    return { reason: 'missing', name };
  };
  const resolve = async (/** @type {Citation} */ citation) => {
    const { target } = citation;
    const name = decodeName(target);
    if (!OUTSIDE.test(target)) return pinned(name, placesOf(citation, itemDir));
    const link = parseFileLink(target);
    if (link && sameRepository(pins.origin || null, link)) {
      const data = /^[0-9a-f]{40,64}$/i.test(link.ref) ? await readBlob(repo, link.ref, link.file) : null;
      if (data) return contentProblem(link.file, data) ? { reason: contentProblem(link.file, data) } : { name, file: link.file, url: pins.link(link.file.slice(pins.prefix.length), link.ref) };
      return pinned(name, [link.file.slice(pins.prefix.length)]);
    }
    return KEY.test(target) ? { reason: 'credentials' } : { name, file: target, url: target };
  };

  for (const citation of cited) {
    const found = await resolve(citation);
    const image = decodeName(citation.target);
    if ('url' in found && found.url) {
      const entry = images.get(found.url) || { name: found.name, url: found.url, file: found.file, requirements: [] };
      images.set(found.url, entry);
      if (citation.requirement) entry.requirements = [...new Set([...entry.requirements, citation.requirement])];
    } else {
      const reason = String('reason' in found ? found.reason : 'missing');
      const entry = problems.get(`${image}\n${reason}`) || { image, requirements: [], reason };
      problems.set(`${image}\n${reason}`, entry);
      if (citation.requirement) entry.requirements.push(citation.requirement);
    }
  }
  return { images: [...images.values()], problems: [...problems.values()] };
}

function decodeName(/** @type {string} */ target) {
  const name = target.replace(/[?#].*$/, '').split('/').pop() || target;
  try { return decodeURIComponent(name); } catch { return name; }
}

function blockedMessage(/** @type {Array<{ image: string, requirements: string[], reason: string }>} */ problems) {
  const list = problems.map(({ image, requirements, reason }) => `${requirements.length ? `${requirements.join(', ')}: ` : ''}${image}, ${I18n.t(`engine.mockup_${reason}`, { place: '', detail: '' })}`).join('; ');
  return I18n.t('engine.plan_mockups_blocked', { list });
}

/** @type {Record<string, { intro: string, difference: (d: Record<string, string>) => string }>} */
const TEXT = {
  en: {
    intro: 'The approved images of the requirements this issue covers:',
    difference: (d) => `Differs from the image: ${d.difference} Follow the signed decision in ${d.document}.md: "${d.decision}".`,
  },
  'pt-BR': {
    intro: 'As imagens aprovadas dos requisitos que esta issue cobre:',
    difference: (d) => `Difere da imagem: ${d.difference} Siga a decisão assinada em ${d.document}.md: "${d.decision}".`,
  },
};

const OWN_SECTION = /^## Mockups[ \t]*$[\s\S]*?(?=^#{1,2} |(?![\s\S]))/gm;
const escaped = (/** @type {string} */ name) => name.replace(/[[\]\\]/g, '\\$&');
const sentence = (/** @type {string} */ text) => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * @param {{ body: string, requirements: string[] }} issue @param {Image[]} images
 * @param {Array<{ image: string, difference: string, document: string, decision: string }>} differences @param {string} language
 */
function addMockups({ body, requirements }, images, differences, language) {
  // what the model wrote about the images' place: the service's links replace it
  const text = body.replace(/\r\n/g, '\n').replace(OWN_SECTION, '').replace(LINK, (link, _alt, angled, plain) => {
    const target = angled || plain;
    const name = decodeName(target);
    return IMAGE.test(name) && (!OUTSIDE.test(target) || images.some((i) => i.name === name && i.url !== target)) ? `\`${name}\`` : link;
  });
  const named = new Set(citations(`## Requirements\n\n${text.replace(/^#/gm, ' #')}`, images.map((i) => i.name)).map((c) => decodeName(c.target)));
  const own = images.filter((i) => i.requirements.some((r) => requirements.includes(r)) || named.has(i.name));
  if (!own.length) return text.trim();
  const words = TEXT[language] || TEXT.en;
  const items = own.map((image) => [
    `- [${escaped(image.name)}](${image.url})${image.requirements.length ? ` (${image.requirements.join(', ')})` : ''}`,
    ...differences.filter((d) => d.image === image.name).map((d) => `  - ${words.difference({ ...d, difference: sentence(d.difference) })}`),
  ].join('\n'));
  const at = text.search(TECH);
  const section = mockupSection(items, words.intro);
  return (at < 0 ? [text.trim(), section] : [text.slice(0, at).trim(), section, text.slice(at).trim()]).filter(Boolean).join('\n\n');
}

module.exports = {
  addMockups,
  blockedMessage,
  citations,
  readMockups,
};
