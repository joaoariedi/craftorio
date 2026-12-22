// @ts-check
// The Craftorio footer of the PRs/MRs a run opens (#427, fragments/pr-pipeline.yaml `ci` / `pr_open`): the
// `pr_footer` value of a project's .craftorio/project.yaml normalised (`parsePrFooter`, re-exported by
// domains/project/project-manifest.js) and the run's template fields the footer reads (`prFooterOf` the
// project's choice, `workflowName`, `costLabel` the run's cost when the project turns it on).
// #612 the PR/MR text written for the team: the agent gives the parts as data (`pr_text`) and the engine writes the
// body (history-guard.js ensureRunPrCloses):
//   buildPrBody({ parts, issues, refs, platform, language, template, runId, showCost, costUsd, footerText })
//       → Markdown: what changes (the summary as written), what was done (a list), how it was tested, what to look at
//       with care (only when there is something), one `Closes #n` per issue (the English keyword, every platform) and
//       `Refs #n` per issue the run keeps open, the cost only when the project turns it on, and one quiet last line
//       saying an AI agent wrote it, with the run's id when the footer is on (the only Craftorio word).
//       A repository template keeps its headings. The in-memory default (pr-template-default.js, #846) uses the
//       repository's language and points to the platform's current checks.
//   prBodyUpdateArgs({ platform, repo, number, bodyFile, host? }) → the argv (the CLI first) of the REST call that
//       sets the body from the file (`gh api` PATCH / `glab api` PUT: the CLI's own PR edit command fails on older gh).
//   prTemplate(dir) → the repository's PR/MR template text, or null.
// #616 `parsePrEvidence`: the project's `pr_evidence` choice (on | text | off) normalised (run/pr-evidence.js reads it).

const fs = require('fs');
const path = require('path');
const { resolvePlatform } = require('@craftorio/shared/platforms');
const { issueList } = require('../closing-trailer');
const { redactBaseline } = require('../redact-baseline');
const { prHeadings } = require('./pr-template-default');

/**
 * A pr_footer value → { enabled, text?, cost }: on unless `false` or `enabled: false`, a non-empty `text` kept (the
 * project's own line); #612 `cost: true` tells the run's cost in the body (off by default). Any other value: the
 * default (`cost` only when on, so the default stays `{ enabled: true }`). Never an error.
 * @param {*} v
 * @returns {{ enabled: boolean, text?: string, cost?: boolean }}
 */
function parsePrFooter(v) {
  if (v === false) return { enabled: false };
  const given = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  const text = typeof given.text === 'string' ? given.text.trim() : '';
  return { enabled: given.enabled !== false, ...(text ? { text } : {}), ...(given.cost === true ? { cost: true } : {}) };
}

/**
 * #616: a pr_evidence value (.craftorio/project.yaml) → 'on' | 'text' | 'off' (true / false too), null when absent or
 * unknown: the default by the repository's visibility (run/pr-evidence.js prEvidenceMode). Never an error.
 * @param {*} v
 * @returns {'on'|'text'|'off'|null}
 */
function parsePrEvidence(v) {
  if (v === true) return 'on';
  if (v === false) return 'off';
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return s === 'on' || s === 'text' || s === 'off' ? s : null;
}

/**
 * ctx.pr_footer: the project's choice (setup.js resolveRunSettings), on by default.
 * @param {{ pr_footer?: { enabled: boolean, text?: string, cost?: boolean } }} runSettings
 */
function prFooterOf(runSettings) {
  return runSettings.pr_footer || { enabled: true };
}

/**
 * ctx.workflow_name: the workflow's metadata.name, else its file name.
 * @param {*} wf
 * @param {string} file
 */
function workflowName(wf, file) {
  return wf?.metadata?.name || path.basename(file, path.extname(file));
}

/**
 * The run's cost, as the body prints it when the project turns it on.
 * @param {number} usd
 */
function costLabel(usd) {
  return `US$ ${usd.toFixed(2)}`;
}

// The platform is the authority for CI. Drop standalone status notes old agents could leave in their test prose.
// Keep actual local results, including an unrun individual suite, and leave the repository's template untouched.
/** @param {string} tests */
function localTestNotes(tests) {
  const status = /^(?:(?:ci\s*[:—-]?\s*(?:pending|pendiente|pendente|running|passed|failed|green|success|em andamento))|(?:pending ci)|(?:not tested (?:on ci|at this (?:step|stage)))|(?:nao testad[oa] (?:no ci|nesta etapa))|(?:no probad[oa] (?:en ci|en esta etapa)))\b/i;
  return tests.split('\n').map((line) => {
    const prefix = line.match(/^[ \t]*(?:[-*+][ \t]+)?/)?.[0] || '';
    const note = line.slice(prefix.length);
    const text = note.replace(/\*\*/g, '').normalize('NFD').replace(/\p{M}/gu, '');
    if (!status.test(text)) return line;
    const boundary = note.search(/[.!?;](?=(?:\*\*)?(?:[ \t]|$))/);
    const rest = boundary < 0 ? '' : note.slice(boundary + 1).replace(/^\*\*(?=[ \t]|$)/, '').trimStart();
    return rest ? prefix + rest : null;
  }).filter((line) => line !== null).join('\n').trim();
}

/** @param {*} value */
const tableCell = (value) => redactBaseline(String(value ?? '')).trim().replace(/\s+/g, ' ').replace(/\|/g, '&#124;');

/**
 * The text author ties each requested criterion to recorded evidence or an explicit gap.
 * @param {{ criterion: string, evidence?: string, gap?: string }[]|undefined} coverage
 * @param {ReturnType<typeof prHeadings>} h
 */
function acceptanceTable(coverage, h) {
  if (!Array.isArray(coverage) || !coverage.length) return '';
  const rows = coverage.filter((row) => row && tableCell(row.criterion)).map((row) => {
    const results = [tableCell(row.evidence), tableCell(row.gap)].filter(Boolean).join('<br>');
    return '| ' + tableCell(row.criterion) + ' | ' + (results || h.unverified) + ' |';
  });
  return rows.length ? ['| ' + h.criterion + ' | ' + h.evidence + ' |', '| --- | --- |', ...rows].join('\n') : '';
}

/** @param {*} v @returns {string[]} */
const textList = (v) => [].concat(v ?? []).map((x) => String(x ?? '').trim()).filter(Boolean);

// a template heading's role, by its words (any language the headings table knows, plus the usual template words)
const ROLES = /** @type {[string, RegExp][]} */ ([
  ['issue', /\b(issues?|tickets?|related|relacionad[ao]s?|refer[eê]ncias?)\b/i],
  ['tests', /\b(test|tests|tested|testing|teste|testes|testado|testada|qa|verifica|pruebas?|probado)/i],
  ['care', /\b(care|risks?|attention|notes?|reviewers?|riscos?|aten[cç][aã]o|cuidado)\b/i],
  ['summary', /\b(summary|description|what|changes?|changed|motivation|context|resumo|descri[cç][aã]o|mudan[cç]as?|o que|resumen|descripci[oó]n)/i],
]);

/**
 * The template filled: its headings kept in order, the summary and the changes under the description heading (else
 * the first), the tests under the test heading, the care points under theirs, the closing lines under the issue
 * heading; HTML comments (the template's hints to the author) left out. What has no heading goes after it, under
 * the body's own heading in the repository's language (the closing lines without one).
 * @param {string} template
 * @param {{ summary: string, changes: string[], tests: string, care: string[], closing: string[] }} parts
 * @param {ReturnType<typeof prHeadings>} h
 */
function filledTemplate(template, { summary, changes, tests, care, closing }, h) {
  const text = String(template).replace(/\r\n/g, '\n').replace(/<!--[\s\S]*?-->/g, '');
  /** @type {{ heading: string|null, lines: string[], role?: string }[]} */
  const sections = [{ heading: null, lines: [] }];
  for (const line of text.split('\n')) {
    if (/^#{1,6}\s+\S/.test(line)) sections.push({ heading: line.trimEnd(), lines: [] });
    else sections[sections.length - 1].lines.push(line);
  }
  const used = new Set();
  for (const [role, re] of ROLES) {
    const s = sections.find((x) => x.heading && !x.role && re.test(x.heading));
    if (s) { s.role = role; used.add(role); }
  }
  const first = sections.find((x) => x.heading);
  if (!used.has('summary') && first && !first.role) { first.role = 'summary'; used.add('summary'); }
  const fill = {
    summary: [summary, changes.map((c) => `- ${c}`).join('\n')],
    tests: [tests],
    care: [care.map((c) => `- ${c}`).join('\n')],
    issue: [closing.join('\n')],
  };
  const block = (/** @type {string[]} */ parts) => parts.filter((p) => p && p.trim()).join('\n\n');
  const out = [];
  for (const s of sections) {
    const own = s.lines.join('\n').trim();
    const added = s.role ? block(fill[/** @type {keyof typeof fill} */ (s.role)]) : '';
    const content = block([added, own]);
    if (!s.heading && !content) continue;
    out.push(block([s.heading || '', content]));
  }
  /** @type {Record<string, string>} */
  const ownHeading = { summary: h.summary, tests: h.tests, care: h.care, issue: '' };
  const rest = /** @type {(keyof typeof fill)[]} */ (['summary', 'tests', 'care', 'issue']).filter((r) => !used.has(r)).map((r) => {
    const content = block(fill[r]);
    return content ? block([ownHeading[r], content]) : '';
  });
  return block([...out, ...rest]);
}

/**
 * @param {{ parts: { summary?: string, changes?: string[], tests?: string, care?: string[], coverage?: { criterion: string, evidence?: string, gap?: string }[] }, issues?: number[],
 *   platform?: string, language?: string|null, template?: string|null, runId?: string, showCost?: boolean,
 *   costUsd?: number|null, footerText?: string, refs?: number[], ciOnPrs?: boolean }} o
 * @returns {string}
 */
function buildPrBody({ parts, issues = [], language = null, template = null, runId = '', showCost = false, costUsd = null, footerText = '', refs = [], ciOnPrs = true }) {
  const h = prHeadings(language);
  const summary = String(parts?.summary ?? '').replace(/\r\n/g, '\n').trim();
  const changes = textList(parts?.changes);
  const local = localTestNotes(String(parts?.tests ?? '').replace(/\r\n/g, '\n'));
  const tests = [local || h.noTests, acceptanceTable(parts?.coverage, h), ciOnPrs ? '' : h.noCi].filter(Boolean).join('\n\n');
  const care = textList(parts?.care);
  // the English keyword on every platform and language: GitHub and GitLab close on it; an issue the run keeps open
  // (`refs`) is linked without closing it
  const closed = issueList(issues);
  const closing = [...closed.map((n) => `Closes #${n}`), ...issueList(refs).filter((n) => !closed.includes(n)).map((n) => `Refs #${n}`)];
  /** @type {string[]} */
  let blocks;
  if (template && String(template).trim()) {
    blocks = [filledTemplate(template, { summary, changes, tests: ciOnPrs ? tests + '\n\n' + h.checks : tests, care, closing }, h)];
  } else {
    blocks = [
      summary ? `${h.summary}\n\n${summary}` : '',
      changes.length ? `${h.changes}\n\n${changes.map((c) => `- ${c}`).join('\n')}` : '',
      `${h.tests}\n\n${tests}`,
      ciOnPrs ? `${h.ci}\n\n${h.checks}` : '',
      care.length ? `${h.care}\n\n${care.map((c) => `- ${c}`).join('\n')}` : '',
      closing.join('\n'),
    ];
  }
  if (footerText) blocks.push(footerText);
  if (showCost && typeof costUsd === 'number' && Number.isFinite(costUsd)) blocks.push(`${h.cost}: ${costLabel(costUsd)}`);
  // the line that says an AI wrote it, always the last one; the run's id only with the footer on
  blocks.push(runId ? `<sub>🤖 Opened by Craftorio (run ${runId}) · ${h.ai}</sub>` : `<sub>🤖 ${h.ai}</sub>`);
  return `${blocks.filter((b) => b && b.trim()).join('\n\n')}\n`;
}

/**
 * @param {{ platform: string, repo: string, number: number|string, bodyFile: string, host?: string }} o
 * @returns {string[]} the CLI and its arguments
 */
function prBodyUpdateArgs({ platform, repo, number, bodyFile, host }) {
  const p = resolvePlatform(platform);
  const save = p.requestBodySaveCommand({ platform, host, repo, id: number }, { file: bodyFile });
  return [save.cli, ...save.args];
}

// the usual places of a repository's PR/MR template (GitHub's, GitLab's default)
const TEMPLATE_FILES = [
  '.github/pull_request_template.md',
  '.github/PULL_REQUEST_TEMPLATE.md',
  'pull_request_template.md',
  'PULL_REQUEST_TEMPLATE.md',
  'docs/pull_request_template.md',
  'docs/PULL_REQUEST_TEMPLATE.md',
  '.gitlab/merge_request_templates/Default.md',
  '.gitlab/merge_request_templates/default.md',
];

/**
 * @param {string|null|undefined} dir the repository's folder (the run's worktree)
 * @returns {string|null}
 */
function prTemplate(dir) {
  if (!dir) return null;
  for (const rel of TEMPLATE_FILES) {
    try {
      const text = fs.readFileSync(path.join(dir, rel), 'utf8');
      if (text.trim()) return text;
    } catch { /* not there */ }
  }
  return null;
}

module.exports = {
  buildPrBody,
  costLabel,
  filledTemplate,
  parsePrEvidence,
  parsePrFooter,
  prBodyUpdateArgs,
  prFooterOf,
  prTemplate,
  workflowName,
};
