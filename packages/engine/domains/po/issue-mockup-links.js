// @ts-check
// The mockup links of an issue, kept through a refresh of its technical section (#938). Used by issue-refresh.js.
// - mockupSection(items): the `## Mockups` section the run's start reads (the same title in every language);
// - keepMockups({ product, technical, kept, answer, docsFolder }) → { product, answer }: `technical` is the section the
//   `answer` replaces and `kept` the rest of the issue. An answer that points at an image the issue already links gets
//   the issue's own link back, commit included; a link only the old section had, when the answer leaves it out, goes to
//   the product part's Mockups section, with the lines under it (the signed decision an image differs from).

'use strict';

const { parseFileLink, parsePathLink } = require('../../engine/mockup-files');
const { mockupLinks } = require('../../engine/ui-review-checks');

const TITLE = '## Mockups';
const SECTION = /^## Mockups[ \t]*$[\s\S]*?(?=^#{1,2} |(?![\s\S]))/m;
const mockupSection = (/** @type {string[]} */ items, intro = '') => [TITLE, intro, items.join('\n')].filter(Boolean).join('\n\n');

// the image a link shows, whatever its commit and whichever form it is written in
const imageOf = (/** @type {string} */ ref) => (parseFileLink(ref)?.file || parsePathLink(ref)?.file || ref.replace(/[?#].*$/, '')).toLowerCase();
const sameImage = (/** @type {string} */ a, /** @type {string} */ b) => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);

// the list item that starts with the link, with its nested lines; a link inside other text goes alone
function itemOf(/** @type {string} */ text, /** @type {{ file: string, ref: string }} */ { file, ref }) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((line) => /^\s*[-*+]\s+!?\[/.test(line) && line.includes(`](${ref}`) && line.indexOf('](') === line.indexOf(`](${ref}`));
  if (at < 0) return `- [${file.replace(/[[\]\\]/g, '\\$&')}](${ref})`;
  const indent = (/** @type {string} */ line) => line.length - line.trimStart().length;
  let end = at + 1;
  while (end < lines.length && lines[end].trim() && indent(lines[end]) > indent(lines[at])) end++;
  return lines.slice(at, end).map((line) => line.slice(indent(lines[at]))).join('\n');
}

function addToSection(/** @type {string} */ product, /** @type {string[]} */ items) {
  const own = SECTION.exec(product);
  if (!own) return [product, mockupSection(items)].filter(Boolean).join('\n\n');
  const rest = product.slice(own.index + own[0].length);
  return [product.slice(0, own.index) + [own[0].trimEnd(), ...items].join('\n'), rest].filter(Boolean).join('\n\n');
}

/** @param {{ product: string, technical: string, kept: string, answer: string, docsFolder?: string }} parts */
function keepMockups({ product, technical, kept, answer, docsFolder }) {
  const links = (/** @type {string} */ text) => mockupLinks(text, docsFolder || undefined);
  const own = [...links(product), ...links(technical), ...links(kept)];
  let text = answer;
  for (const { ref } of links(answer)) {
    if (own.some((o) => o.ref === ref)) continue;
    const same = own.find((o) => sameImage(imageOf(o.ref), imageOf(ref)));
    if (same) text = text.replaceAll(`](${ref}`, () => `](${same.ref}`);
  }
  const shown = new Set(links([product, kept, text].join('\n\n')).map((l) => l.ref));
  const lost = links(technical).filter((l) => !shown.has(l.ref));
  return { product: lost.length ? addToSection(product, lost.map((l) => itemOf(technical, l))) : product, answer: text };
}

module.exports = {
  keepMockups,
  mockupSection,
};
