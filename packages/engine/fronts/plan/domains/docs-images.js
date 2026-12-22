// @ts-check
// #897 The images attached to a write-doc run, kept with the document its draft becomes (applyDraft, domains/docs.js):
// - saveImages(folder, images, run) → { files, links, missing }: the run's copies ([{ name, path }], storeAttachments)
//   copied into the item's images/ folder (`folder`), under the safe name the run stored them with. An image that is
//   there already (the same content) is not saved twice; a name another content has becomes `<run>-<name>` (the rule of
//   record-docs-step.js collectImages), so an earlier document's image never changes. files: the names in images/;
//   links: what a document may call each image (its original name, its stored name, the run's path) → its link target,
//   null for one that could not be copied (`missing`: their original names). Two images with the same original name: the
//   name is the first one's.
// - linkImages(markdown, links) → the markdown with each image it names linked to its file: `[a.png, b.png]` becomes two
//   links, a name in the text too, and a link to the run's own copy or to the bare name gets the file's target. Front
//   matter, code, HTML and every other link stay as they are.
const fs = require('fs');
const path = require('path');
const DocModel = require('@craftorio/shared/doc-model');

/** @typedef {Map<string, string | null>} Links */

/** @param {string} folder @param {string} name @param {Buffer} data */
const holds = (folder, name, data) => {
  const file = path.join(folder, name);
  return fs.statSync(file).size === data.length && fs.readFileSync(file).equals(data);
};

// the name of `data` in the folder: the file that has it already, else a free one
/** @param {string} folder @param {string} base @param {Buffer} data @param {string} run */
function placeImage(folder, base, data, run) {
  const there = fs.readdirSync(folder, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  const same = [base, ...there].find((name) => there.includes(name) && holds(folder, name, data));
  if (same) return same;
  const { name, ext } = path.parse(`${run.replace(/[^\w.-]+/g, '-')}-${base}`);
  let free = base;
  for (let n = 1; fs.existsSync(path.join(folder, free)); n += 1) free = n === 1 ? `${name}${ext}` : `${name}-${n}${ext}`;
  fs.writeFileSync(path.join(folder, free), data);
  return free;
}

/** @param {string} folder @param {{ name: string, path: string }[]} images @param {string} run */
function saveImages(folder, images, run) {
  /** @type {Links} */
  const links = new Map();
  /** @type {Set<string>} */
  const files = new Set();
  /** @type {string[]} */
  const missing = [];
  const targets = images.map((img) => {
    try {
      const data = fs.readFileSync(img.path);
      fs.mkdirSync(folder, { recursive: true });
      const name = placeImage(folder, path.basename(img.path), data, run);
      files.add(name);
      return `images/${name}`;
    } catch {
      missing.push(img.name);
      return null;
    }
  });
  // the name the agents were given wins over another image's stored name
  for (const keyOf of [(/** @type {{ name: string }} */ img) => img.name, (/** @type {{ path: string }} */ img) => img.path, (/** @type {{ path: string }} */ img) => path.basename(img.path)]) {
    images.forEach((img, i) => {
      const key = keyOf(img);
      for (const said of [key, key.normalize('NFC'), key.replace(/\\/g, '/')]) if (!links.has(said)) links.set(said, targets[i]);
    });
  }
  return { files: [...files], links, missing };
}

const escapeRe = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const fileName = (/** @type {string} */ key) => key.split(/[\\/]/).pop() || key;
// only these between the names of one citation: `[a.png, b.png]`, `[a.png and b.png]`
const BETWEEN = /^(?:[\s,;&+/|]|\b(?:and|or|e|ou)\b)*$/i;
const DEFINITION = /^ {0,3}\[([^[\]]+)\]:[ \t]*\S+[ \t]*(?:["'(].*)?\r?$/;

// the target of a link's destination that names an attached image: the image's path in the run, its name, or images/<name>;
// undefined for any other destination
/** @param {string} dest @param {Links} links */
function targetOf(dest, links) {
  let url = dest.replace(/^<(.*)>$/, '$1').replace(/^file:\/\/(?:\/(?=[A-Za-z]:))?/i, '');
  try { url = decodeURI(url); } catch { /* not encoded: as it is */ }
  return links.get(url.replace(/^\.\//, '').replace(/^images\//, ''));
}

/** @param {string} markdown @param {Links} links */
function linkImages(markdown, links) {
  if (!links.size) return markdown;
  const names = [...links.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
  const name = new RegExp(String.raw`(?<![\p{L}\p{N}_./\\-])(?:${names})(?![\p{L}\p{N}_/-]|\.[\p{L}\p{N}])`, 'gu');
  const token = new RegExp([
    String.raw`(?<code>(?<!\x60)(?<tick>\x60+)(?!\x60)[\s\S]*?(?<!\x60)\k<tick>(?!\x60))`,
    String.raw`(?<html><[A-Za-z\/!][^>]*>)`,
    String.raw`(?<link>!?\[(?<text>(?:[^\[\]]|\[[^\[\]]*\])*)\](?:\((?<dest>(?:[^\(\)]|\([^\(\)]*\))*)\)|\[[^\[\]]*\]))`,
    String.raw`\[(?<group>[^\[\]]*)\]`,
    `(?<name>${name.source})`,
  ].join('|'), 'gu');
  const rows = DocModel.bodyRows(markdown);
  const defined = new Set(rows.flatMap((row) => (row.fenced ? [] : DEFINITION.exec(row.text)?.[1] ?? [])));

  const linked = (/** @type {string} */ key) => {
    const text = fileName(key);
    const target = links.get(key);
    return target ? `[${text.replace(/[[\]\\]/g, '\\$&')}](${target})` : text;
  };
  const citation = (/** @type {string} */ inner) => {
    const cited = inner.match(name);
    if (!cited || defined.has(inner)) return `[${inner}]`;
    if (!BETWEEN.test(inner.replace(name, ' '))) return `[${inline(inner)}]`;
    return inner.replace(name, (key) => (links.get(key) ? linked(key) : `[${fileName(key)}]`)).trim();
  };
  const relinked = (/** @type {string} */ whole, /** @type {string} */ text, /** @type {string} */ dest) => {
    const [, url = '', title = ''] = /^\s*([\s\S]*?)(\s+(?:"[^"]*"|'[^']*'))?\s*$/.exec(dest) || [];
    const target = targetOf(url, links);
    if (target === undefined) return whole;
    return target ? `${whole.startsWith('!') ? '!' : ''}[${text}](${target}${title})` : `[${text}]`;
  };
  /** @type {(text: string) => string} */
  const inline = (text) => text.replace(token, (whole, ...args) => {
    const at = args[args.length - 1];
    if (at.group !== undefined) return citation(at.group);
    if (at.name !== undefined) return linked(at.name);
    return at.dest === undefined ? whole : relinked(whole, at.text, at.dest);
  });

  // a paragraph at a time: a citation or a code span may go over a line's end, never over a blank line or a fence
  const raws = markdown.split('\n');
  const out = raws.slice(0, raws.length - rows.length);
  /** @type {string[]} */
  let open = [];
  const close = () => { if (open.length) out.push(inline(open.join('\n'))); open = []; };
  for (const row of rows) {
    const raw = raws[row.line - 1];
    if (!row.fenced && row.text.trim() && !DEFINITION.test(row.text)) { open.push(raw); continue; }
    close();
    out.push(raw);
  }
  close();
  return out.join('\n');
}

module.exports = { linkImages, saveImages };
