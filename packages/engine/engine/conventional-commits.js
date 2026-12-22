// @ts-check
// #279: Conventional Commits for the commits a run makes, `type(scope)!: subject (#n)`. A small parser and
// builder (no dependency), the type and scope an issue's labels give, the project's own convention, and the
// guard the feature workflow's commit_check step runs on the run's commits (run/commit-check-step.js).
//   parseCommitMessage(message)   → null when the subject line does not parse, else
//                                   { type, scope, breaking, subject, issues, body, footers: [{ token, value }] }
//   buildCommitMessage({ type, scope, breaking, subject, issues, body, footers, convention }) → the message;
//                                   `breaking` as text adds `!` and a `BREAKING CHANGE: <text>` footer;
//                                   convention 'free' (the project keeps its own) → `subject (#n)` only
//   commitType({ labels, workflow }) → the issue's `type:*` label first (#277), else the workflow's kind
//   commitScope(labels)           → the `area:*` label's value (spaces → '-'), or null
//   commitPrefix({ issues, workflow, breaking }) → 'type(scope)' for the run's issues (ctx.commit_prefix in the
//                                   prompts), with `!` when `breaking` or an issue is breaking (#288)
//   breakingRun({ inputs, issues }) → #288: the run's input `breaking` or a breaking issue (ctx.breaking)
//   commitConvention(dir)         → .craftorio/project.yaml's `commit_convention` (free / conventional) first; else
//                                   'conventional' with a commitlint config; #580 else 'free' when the checkout's last
//                                   commits (10 or more, merges left out) are mostly not Conventional Commits, else
//                                   'conventional' (a new repository, too few commits, no git)
//   checkCommitMessages(messages, { convention, subjectMax }) → { status: 'pass'|'fail', findings } (each finding
//                                   names the offending subject and the expected form; #703 subjectMax: its length too)
//   commitSubjectMax(dir)         → #703 the longest subject the engine's own commits may have: commitlint's
//                                   header-max-length, else 50 (clean_history, history-clean.js)
//   checkRunCommits({ dir, base, range, convention }) → the same for the run's commits in dir (merges left out):
//                                   `range` (git log arguments, the secret scan's rule) or base..HEAD
const fs = require('fs');
const path = require('path');
const { isBreakingIssue } = require('@craftorio/shared/issue-types');
const { gitLogSync } = require('./engine-git');
const { labelValue, names } = require('./issue-labels');
const { git } = require('./git-exec');
const { projectDocument } = require('./project-document');

const TYPES = ['build', 'chore', 'ci', 'docs', 'feat', 'fix', 'perf', 'refactor', 'revert', 'style', 'test'];
const HEADER = new RegExp(`^(${TYPES.join('|')})(\\(([^()\\s]+)\\))?(!)?: (\\S.*)$`);
const ISSUES_SUFFIX = /\(\s*(#\d+(?:\s*,\s*#\d+)*)\s*\)\s*$/;
const FOOTER = /^(BREAKING CHANGE|[\w-]+): (.*)$/;
const ISSUE_FOOTER = /^([\w-]+) (#\d+.*)$/;
const EXPECTED = 'type(scope)!: subject (#n)';

// the issue's `type:*` label → the commit type
const TYPE_OF_LABEL = {
  bug: 'fix',
  build: 'build',
  chore: 'chore',
  ci: 'ci',
  doc: 'docs',
  docs: 'docs',
  documentation: 'docs',
  enhancement: 'feat',
  feat: 'feat',
  feature: 'feat',
  fix: 'fix',
  perf: 'perf',
  performance: 'perf',
  refactor: 'refactor',
  revert: 'revert',
  security: 'fix',
  style: 'style',
  test: 'test',
  tests: 'test',
};
// the workflow's kind → the commit type (an issue without a type:* label)
const TYPE_OF_WORKFLOW = {
  docs: 'docs',
  feature: 'feat',
  fix: 'fix',
  refactor: 'refactor',
  security: 'fix',
  'test-backfill': 'test',
  'write-doc': 'docs',
};

const footerOf = (line) => {
  const m = FOOTER.exec(line) || ISSUE_FOOTER.exec(line);
  return m ? { token: m[1], value: m[2].trim() } : null;
};

/** @param {string} message */
function parseCommitMessage(message) {
  const text = String(message ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  const [first, ...rest] = text.split('\n');
  const m = HEADER.exec(first || '');
  if (!m) return null;
  const subject = m[5].trim();
  const suffix = ISSUES_SUFFIX.exec(subject);
  const issues = suffix ? suffix[1].split(',').map((s) => Number(s.trim().slice(1))) : [];
  const paragraphs = rest.join('\n').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const last = paragraphs.length ? paragraphs[paragraphs.length - 1].split('\n') : [];
  const footerLines = last.length && last.every((l) => footerOf(l)) ? last : [];
  const footers = footerLines.map((l) => /** @type {{ token: string, value: string }} */ (footerOf(l)));
  const body = (footerLines.length ? paragraphs.slice(0, -1) : paragraphs).join('\n\n');
  const breaking = !!m[4] || footers.some((f) => f.token === 'BREAKING CHANGE');
  return { type: m[1], scope: m[3] || null, breaking, subject, issues, body, footers };
}

/**
 * @param {{ type?: string, scope?: string|null, breaking?: boolean|string, subject: string, issues?: number[],
 *   body?: string, footers?: { token: string, value: string }[], convention?: string }} parts
 */
function buildCommitMessage({ type = 'chore', scope = null, breaking = false, subject, issues = [], body = '', footers = [], convention = 'conventional' }) {
  const refs = (issues || []).length ? ` (${issues.map((n) => `#${n}`).join(', ')})` : '';
  const text = `${String(subject || '').trim()}${refs}`;
  const header = convention === 'free' ? text : `${type}${scope ? `(${scope})` : ''}${breaking ? '!' : ''}: ${text}`;
  const allFooters = [
    ...(convention !== 'free' && typeof breaking === 'string' && breaking.trim() ? [{ token: 'BREAKING CHANGE', value: breaking.trim() }] : []),
    ...(footers || []),
  ];
  const footerText = allFooters.map((f) => (f.token === 'BREAKING CHANGE' || !/^#/.test(f.value) ? `${f.token}: ${f.value}` : `${f.token} ${f.value}`)).join('\n');
  return [header, String(body || '').trim(), footerText].filter(Boolean).join('\n\n');
}

/** @param {{ labels?: any[]|null, workflow?: string|null }} input */
function commitType({ labels, workflow } = {}) {
  const fromLabel = labelValue(names({ labels: labels || [] }), 'type:');
  if (fromLabel && TYPE_OF_LABEL[fromLabel]) return TYPE_OF_LABEL[fromLabel];
  return TYPE_OF_WORKFLOW[String(workflow || '').toLowerCase()] || 'chore';
}

// the `area:*` value as a scope the header reads: no space nor parenthesis (`area:release notes` → release-notes)
/** @param {any[]|null|undefined} labels */
const commitScope = (labels) => labelValue(names({ labels: labels || [] }), 'area:')?.replace(/[()\s]+/g, '-').replace(/^-+|-+$/g, '') || null;

/**
 * The `type(scope)` a run's commits start with: the type of the first issue with a known `type:*` label, else the
 * workflow's; the scope of the first issue with an `area:*` label. Issues given as numbers or URLs carry no label.
 * #288: a `!` after it when the run is breaking (`breaking`) or one of its issues is.
 * @param {{ issues?: any[]|null, workflow?: string|null, breaking?: boolean }} input
 */
function commitPrefix({ issues, workflow, breaking = false } = {}) {
  const list = (issues || []).filter((i) => i && typeof i === 'object');
  const typed = list.find((i) => TYPE_OF_LABEL[labelValue(names(i), 'type:') || '']);
  const type = commitType({ labels: typed?.labels, workflow });
  const scope = list.map((i) => commitScope(i.labels)).find(Boolean);
  return `${type}${scope ? `(${scope})` : ''}${breaking || list.some(isBreakingIssue) ? '!' : ''}`;
}

/**
 * #288: whether a run carries a breaking change: its input `breaking` (true or 'true') or one of its issues
 * (labelled `breaking`, or titled `type!:`); the template context's `breaking`.
 * @param {{ inputs?: Record<string, any>|null, issues?: any[]|null }} input
 */
const breakingRun = ({ inputs, issues } = {}) => inputs?.breaking === true || String(inputs?.breaking) === 'true'
  || (issues || []).some((i) => i && typeof i === 'object' && isBreakingIssue(i));

// #580: how many of the checkout's last commits (merges left out) its own style is read from, and how many it needs
const HISTORY_COMMITS = 30;
const HISTORY_MIN = 10;
const COMMITLINT = /^(\.commitlintrc(\.(json|ya?ml|js|cjs|mjs|ts))?|commitlint\.config\.(js|cjs|mjs|ts))$/;

// the subjects of the checkout's last commits, merges left out; [] when git cannot read them
const recentSubjects = (dir) => gitLogSync(dir, ['--no-merges', '-n', String(HISTORY_COMMITS), '--format=%s'])
  .split('\n').map((s) => s.trim()).filter(Boolean);

/**
 * The project's commit style: its declared `commit_convention` (free / conventional) first; else conventional with
 * a commitlint config; #580 else its history's: free when at least HISTORY_MIN recent commits are mostly not
 * Conventional Commits, conventional otherwise (a new repository, too few commits, no git).
 * @param {string} dir the project's checkout
 */
function commitConvention(dir) {
  const declared = String(projectDocument(dir)?.commit_convention || '').trim().toLowerCase();
  if (declared === 'free' || declared === 'conventional') return declared;
  if (!dir || !fs.existsSync(dir)) return 'conventional';
  try { if (fs.readdirSync(dir).some((f) => COMMITLINT.test(f))) return 'conventional'; } catch { return 'conventional'; }
  const subjects = recentSubjects(dir);
  if (subjects.length < HISTORY_MIN) return 'conventional';
  const conventional = subjects.filter((s) => parseCommitMessage(s)).length;
  return conventional * 2 < subjects.length ? 'free' : 'conventional';
}

// #703: the longest subject line a commit the engine writes (clean_history) may have: the project's commitlint
// `header-max-length` when its config sets one (any format: the rule is read as text), else SUBJECT_MAX
const SUBJECT_MAX = 50;
const HEADER_MAX_RULE = /['"]?header-max-length['"]?\s*:\s*\[\s*\d\s*,\s*['"]?always['"]?\s*,\s*(\d+)\s*\]/;

/** @param {string} dir the project's checkout @returns {number} */
function commitSubjectMax(dir) {
  try {
    for (const f of fs.readdirSync(dir).filter((name) => COMMITLINT.test(name)).sort()) {
      const m = HEADER_MAX_RULE.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (m && +m[1] > 0) return +m[1];
    }
  } catch { /* no checkout: the default */ }
  return SUBJECT_MAX;
}

/** @param {string} msg @returns {string} */
const subjectOf = (msg) => String(msg).replace(/\r\n?/g, '\n').split('\n')[0];

/**
 * `subjectMax` (#703, optional): subject lines longer than it are findings too, whatever the convention.
 * @param {string[]} messages @param {{ convention?: string, subjectMax?: number|null }} [options]
 */
function checkCommitMessages(messages, { convention = 'conventional', subjectMax = null } = {}) {
  const findings = convention === 'free' ? [] : (messages || [])
    .filter((msg) => !parseCommitMessage(msg))
    .map((msg) => `"${subjectOf(msg)}" is not a Conventional Commit: write it as ${EXPECTED} (types: ${TYPES.join(', ')}).`);
  if (subjectMax) {
    for (const msg of messages || []) {
      const subject = subjectOf(msg).trim();
      if (subject.length > subjectMax) findings.push(`"${subject}" has ${subject.length} characters: a subject line has at most ${subjectMax}, the issue suffix included.`);
    }
  }
  return { status: findings.length ? 'fail' : 'pass', findings };
}

/**
 * `range`: the run's own commits as git log arguments (secret-scan.js commitRange + rangeArgs, the rule the secret
 * scan uses), else `base..HEAD`.
 * @param {{ dir: string, base?: string, range?: string[], convention?: string }} input
 */
async function checkRunCommits({ dir, base = 'HEAD', range, convention }) {
  const log = await git(['log', '--no-merges', '--format=%B%x1e', ...(range?.length ? range : [`${base}..HEAD`])], dir);
  const messages = log.split('\x1e').map((m) => m.trim()).filter(Boolean);
  return checkCommitMessages(messages, { convention: convention || commitConvention(dir) });
}

module.exports = {
  breakingRun,
  buildCommitMessage,
  checkCommitMessages,
  checkRunCommits,
  commitConvention,
  commitPrefix,
  commitScope,
  commitSubjectMax,
  commitType,
  EXPECTED,
  parseCommitMessage,
  SUBJECT_MAX,
  TYPES,
};
