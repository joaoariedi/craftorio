// @ts-check
// An issue's dependency links (#381), written in its body as two fixed sections the backlog sync, the roadmap's
// schedule (packages/engine/domains/roadmap/roadmap-schedule.js) and the Backlog card read back. Pure, dual-load
// (Node + <script>, global IssueLinks).
//   parseIssueLinks(body)          { dependsOn, blocks }: the "#n" lines of the `## Depends on` / `## Blocks` sections
//   withIssueLinks(body, links)    the body with both sections replaced ("- #n" lines; an empty list drops the section)
//   issueLinksLabel(links, words)  'depends on #328 · blocks #364' ('' without links); `words` translates both sides
//   planIssueLinks(steps, numbers) the links of a plan's issues from its order of work: "after step 1", "after steps
//       1 and 2", "after 1, 2", "depends on step 1" link to those steps; "in parallel with" does not. #833 a plan
//       written in Portuguese too: "depois do passo 1", "depois dos passos 1 e 2", "após o passo 1", "depende do
//       passo 1" ("em paralelo com" no link)
(function (root) {
  const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
  const LINK_LINE = /^\s*(?:[-*+]\s+)?#(\d+)(?!\d)/;
  const STEP_WORD = String.raw`(?:steps?|passos?|etapas?)\s+`;
  const STEP_LEAD = String.raw`after|depends\s+on|depois\s+d[aeo]s?|depende\s+d[aeo]s?|ap[oó]s(?:\s+[ao]s?)?`;
  const STEP_REFS = new RegExp(String.raw`(?<![\p{L}\d])(?:${STEP_LEAD})\s+(?:${STEP_WORD})?(\d+(?:\s*(?:,|and|&|e)\s*(?:${STEP_WORD})?\d+)*)`, 'giu');

  /** @typedef {{ dependsOn: number[], blocks: number[] }} IssueLinks */

  /** @param {string} title @returns {'dependsOn' | 'blocks' | null} */
  const sectionOf = (title) => (/^depends\s+on\b/i.test(title) ? 'dependsOn' : /^blocks\b/i.test(title) ? 'blocks' : null);

  /**
   * The issue numbers of the body's `## Depends on` and `## Blocks` sections, in order, each once.
   * @param {string | null | undefined} body
   * @returns {IssueLinks}
   */
  function parseIssueLinks(body) {
    /** @type {IssueLinks} */
    const out = { dependsOn: [], blocks: [] };
    /** @type {'dependsOn' | 'blocks' | null} */
    let section = null;
    for (const line of String(body || '').split(/\r?\n/)) {
      const heading = HEADING.exec(line);
      if (heading) {
        section = sectionOf(heading[1]);
        continue;
      }
      const m = section ? LINK_LINE.exec(line) : null;
      if (section && m && !out[section].includes(Number(m[1]))) out[section].push(Number(m[1]));
    }
    return out;
  }

  /**
   * The body with its link sections replaced by these links (appended at the end), the rest kept.
   * @param {string | null | undefined} body
   * @param {Partial<IssueLinks>} links
   * @returns {string}
   */
  function withIssueLinks(body, links) {
    const kept = [];
    let dropping = false;
    for (const line of String(body || '').split(/\r?\n/)) {
      const heading = HEADING.exec(line);
      if (heading) dropping = sectionOf(heading[1]) !== null;
      if (!dropping) kept.push(line);
    }
    const section = (/** @type {string} */ title, /** @type {number[] | undefined} */ ns) => (ns && ns.length ? `${title}\n${ns.map((n) => `- #${n}`).join('\n')}` : '');
    const parts = [kept.join('\n').trimEnd(), section('## Depends on', links?.dependsOn), section('## Blocks', links?.blocks)];
    return parts.filter(Boolean).join('\n\n');
  }

  /**
   * The links as one short line: 'depends on #328 · blocks #364'.
   * @param {Partial<IssueLinks> | null | undefined} links
   * @param {{ dependsOn?: string, blocks?: string }} [words]
   * @returns {string}
   */
  function issueLinksLabel(links, words = {}) {
    const side = (/** @type {string} */ word, /** @type {number[] | undefined} */ ns) => (ns && ns.length ? `${word} ${ns.map((n) => `#${n}`).join(', ')}` : '');
    return [side(words.dependsOn || 'depends on', links?.dependsOn), side(words.blocks || 'blocks', links?.blocks)].filter(Boolean).join(' · ');
  }

  /**
   * The links of a plan's issues: step i (its text in `steps`) was filed as issue `numbers[i]`.
   * @param {string[]} steps
   * @param {number[]} numbers
   * @returns {Record<number, IssueLinks>}
   */
  function planIssueLinks(steps, numbers) {
    const list = Array.isArray(steps) ? steps : [];
    /** @type {Record<number, IssueLinks>} */
    const out = {};
    const nums = list.map((_, i) => Number(numbers?.[i]) || 0);
    nums.forEach((n) => { if (n) out[n] = { dependsOn: [], blocks: [] }; });
    list.forEach((text, i) => {
      if (!nums[i]) return;
      for (const m of String(text || '').matchAll(STEP_REFS)) {
        for (const ref of m[1].match(/\d+/g) || []) {
          const dep = nums[Number(ref) - 1];
          if (dep && dep !== nums[i] && !out[nums[i]].dependsOn.includes(dep)) out[nums[i]].dependsOn.push(dep);
        }
      }
    });
    for (const n of nums) for (const dep of n ? out[n].dependsOn : []) if (!out[dep].blocks.includes(n)) out[dep].blocks.push(n);
    return out;
  }

  const api = {
    HEADING, // a body's section title (expected-files.js reads the same headings)
    issueLinksLabel,
    parseIssueLinks,
    planIssueLinks,
    withIssueLinks,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.IssueLinks = api;
})(/** @type {{ IssueLinks?: object }} */ (typeof window !== 'undefined' ? window : globalThis));
