// @ts-check
// #833 the size of a plan's step, the one rule the Documents sign-off shows and files (fronts/plan/views/docs/
// docs-signoff.js): each issue made from a plan carries `complexity:n` and `impact:n` (1–5, the PO's labels, #162,
// read by issue-complexity.js for the run's allowance, the light path and the Roadmap's estimates) and, when the
// project knows them, the `area:*` labels its files fall in. Pure, dual-load (Node + <script>, global PlanStepSize).
//   newFiles(markdown)        the paths "Files that change" lists as new (under **New** / **Novos**, or "(new)")
//   sizeStep({ text, files, created, refs })  { complexity, impact, level }: the step's files (a new one counts twice),
//       its requirements (R1) and tasks (its list lines), and what it builds (a client, a server, a suite, a module,
//       an API…, in English or Portuguese, singular or plural one; a path such as src/api/x.js names none); a step
//       that creates a file or builds one of those is never low (≥ 3)
//   levelOf(complexity)       'low' (1–2), 'medium' (3), 'high' (4–5)
//   resize(complexity, delta) the complexity one step up or down, kept within 1–5
//   areasOf(files, known)     the `area:*` labels of `known` naming a folder of one of the files (area:engine for
//       packages/engine/…); [] when the project has none
//   stepLabels(size, areas)   ['complexity:n', 'impact:n', ...areas]
(function (root) {
  const FILES = ['## Files that change', '## Arquivos que mudam'];
  const NEW_GROUP = /^\s*(?:\*\*|__)?\s*(?:new|novos?|novas?)\s*(?:files?|arquivos?)?\s*:?\s*(?:\*\*|__)?\s*:?\s*$/i;
  const OTHER_GROUP = /^\s*(?:\*\*|__)[^*_]+(?:\*\*|__)\s*:?\s*$/;
  const NEW_MARK = /\((?:new|novo|nova)\)|\b(?:new file|arquivo novo)\b/i;
  // what a step builds that takes more than an edit, each with its words (English, Portuguese, singular, plural):
  // each distinct key counts once ('suite' and 'suites', 'serviço' and 'service' are one)
  const TERMS = [
    ['adapter', 'adapters?|adaptador(?:es)?'],
    ['api', 'apis?'],
    ['client', 'clients?|clientes?'],
    ['contract', 'contracts?|contratos?'],
    ['endpoint', 'endpoints?'],
    ['migration', 'migrations?|migra[cç](?:[aã]o|[oõ]es)'],
    ['module', 'modules?|m[oó]dulos?'],
    ['protocol', 'protocols?|protocolos?'],
    ['schema', 'schemas?|esquemas?'],
    ['server', 'servers?|servidor(?:es)?'],
    ['service', 'services?|servi[cç]os?'],
    ['suite', 'su[ií]tes?'],
  ];
  const BUILDS = new RegExp(`(?<![\\p{L}\\d_])(?:${TERMS.map(([, words]) => `(${words})`).join('|')})(?![\\p{L}\\d_])`, 'giu');
  // a path or a file name names a folder, not something the step builds ('src/api/x.js', `services/`, cart.service.js)
  const PATHS = /`[^`\n]*`|\S*[/\\]\S*|\S+\.[\p{L}\d]{1,5}(?![\p{L}\d])/gu;
  /** The distinct things `text` builds, by key. @param {string} text */
  const buildsOf = (text) => new Set([...text.replace(PATHS, ' ').matchAll(BUILDS)].map((m) => TERMS[m.slice(1).findIndex(Boolean)][0]));
  const AREA = /^area:(.+)$/i;
  const clamp = (/** @type {number} */ n) => Math.max(1, Math.min(5, Math.round(n)));

  /** @typedef {{ complexity: number, impact: number, level: 'low' | 'medium' | 'high' }} StepSize */

  /** The paths "Files that change" lists as new. @param {string | null | undefined} markdown @returns {string[]} */
  function newFiles(markdown) {
    const lines = String(markdown ?? '').split(/\r?\n/);
    const at = lines.findIndex((l) => FILES.includes(l.trim()));
    if (at < 0) return [];
    const out = [];
    let group = false;
    for (let i = at + 1; i < lines.length && !/^#{1,2}\s/.test(lines[i]); i += 1) {
      const line = lines[i];
      if (NEW_GROUP.test(line)) { group = true; continue; }
      if (OTHER_GROUP.test(line)) { group = false; continue; }
      const code = /`([^`\n]+)`/.exec(line)?.[1]?.trim();
      if (code && (group || NEW_MARK.test(line)) && !out.includes(code)) out.push(code);
    }
    return out;
  }

  /** @param {number} complexity @returns {StepSize['level']} */
  const levelOf = (complexity) => (complexity >= 4 ? 'high' : complexity >= 3 ? 'medium' : 'low');

  /**
   * A step's size. `files`: the plan's files the step names; `created`: those of them the plan lists as new;
   * `refs`: its requirements (R1).
   * @param {{ text?: string, files?: string[], created?: string[], refs?: string[] }} step
   * @returns {StepSize}
   */
  function sizeStep({ text = '', files = [], created = [], refs = [] } = {}) {
    const body = String(text || '');
    const own = [...new Set(files || [])];
    const made = own.filter((f) => (created || []).includes(f));
    const reqs = [...new Set(refs || [])];
    const tasks = body.split(/\r?\n/).slice(1).filter((l) => /^\s*(?:[-*+]|\d+[.)])\s+\S/.test(l)).length;
    const builds = buildsOf(body);
    const points = own.length + made.length + 0.5 * reqs.length + 0.5 * tasks + Math.min(3, builds.size);
    let complexity = 1;
    if (points >= 8) complexity = 5;
    else if (points >= 5) complexity = 4;
    else if (points >= 3) complexity = 3;
    else if (points >= 2) complexity = 2;
    if (made.length || builds.size) complexity = Math.max(3, complexity);
    let impact = 2;
    if (reqs.length >= 2) impact = 4;
    else if (reqs.length === 1) impact = 3;
    return { complexity, impact, level: levelOf(complexity) };
  }

  /** The complexity `delta` steps away, within 1–5. @param {number} complexity @param {number} delta */
  const resize = (complexity, delta) => clamp((Number(complexity) || 3) + (Number(delta) || 0));

  /**
   * The `area:*` labels of `known` (the project's label names) naming a folder of one of `files`.
   * @param {string[] | null | undefined} files @param {string[] | null | undefined} known @returns {string[]}
   */
  function areasOf(files, known) {
    const areas = [...new Set((known || []).map(String).filter((l) => AREA.test(l)))];
    const parts = new Set((files || []).flatMap((f) => String(f).toLowerCase().split('/').slice(0, -1)));
    return areas.filter((l) => parts.has(String(AREA.exec(l)?.[1] || '').trim().toLowerCase())).sort();
  }

  /** @param {StepSize} size @param {string[]} [areas] @returns {string[]} */
  const stepLabels = (size, areas = []) => [`complexity:${clamp(size.complexity)}`, `impact:${clamp(size.impact)}`, ...areas];

  const api = {
    areasOf,
    levelOf,
    newFiles,
    resize,
    sizeStep,
    stepLabels,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlanStepSize = api;
})(/** @type {{ PlanStepSize?: object }} */ (typeof window !== 'undefined' ? window : globalThis));
