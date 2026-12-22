// @ts-check
// Validates the plan-to-issues turn before any write and materializes bodies with real issue numbers.
const { isCatalog, validKeys } = require('@craftorio/engine/engine/edit-scopes');
const { withIssueLinks } = require('@craftorio/shared/issue-links');
const { deliveryNote, normalizeEpic } = require('./plan-issue-epic');
const { addMockups } = require('./plan-issue-mockups');

const PHASES = ['base', 'behaviour', 'surfaces', 'integration', 'cleanup'];
const clean = (value) => typeof value === 'string' ? value.trim() : '';
const lines = (value) => clean(value).replace(/\s+/g, ' ');
const unique = (items) => [...new Set(items)];
const list = (value) => Array.isArray(value) ? value : [];
const documents = ['intent', 'spec', 'plan'];
const provisionalLabel = 'refine-on-pull';
const fileSection = /^## Expected files[ \t]*\r?$[\s\S]*?(?=^## |(?![\s\S]))/m;

function requirementsOf(spec) {
  const source = String(spec || '').split(/(?=^## )/m).find((part) => /^## (?:Requirements|Requisitos)\s*$/mi.test(part)) || '';
  return unique([...source.matchAll(/^(?:\s*[-*]\s+)?(?:\*\*)?\b(R\d+)\./gm)].map((match) => match[1]));
}

// A reported contradiction is read before the filing draft, which can be empty while blocked.
const reportsConflicts = (value) => value?.conflicts != null && (!Array.isArray(value.conflicts) || value.conflicts.length > 0);

function conflictsOf(value) {
  if (!reportsConflicts(value)) return [];
  const invalid = () => { throw new Error('The refinement reported a conflict without complete evidence.'); };
  if (!Array.isArray(value.conflicts)) invalid();
  return value.conflicts.map((entry) => {
    const document = clean(entry?.document);
    const reference = lines(entry?.reference);
    const signedText = clean(entry?.signed_text);
    const evidence = lines(entry?.evidence);
    const alternative = lines(entry?.alternative);
    const issues = unique(list(entry?.issues).map(lines).filter(Boolean));
    if (!documents.includes(document) || !reference || !signedText || !evidence || !alternative || !issues.length) invalid();
    return { document, reference, signedText, evidence, alternative, issues };
  });
}

const includesQuote = (source, excerpt) => clean(source).replace(/\r\n/g, '\n').includes(excerpt);
const codePath = (file) => /^[^:/\\\r\n][^:\\\r\n]*$/.test(file) && !file.split('/').some((part) => !part || part === '.' || part === '..');

function supportsResolution(entry, original, { basis, sources, oldSources, readCode }) {
  const source = clean(entry.source);
  const reference = lines(entry.reference);
  const excerpt = clean(entry.excerpt).replace(/\r\n/g, '\n');
  if (!reference || !excerpt || !lines(entry.reason) || !original) return false;
  if (documents.includes(source)) {
    const old = oldSources?.[original.documents[source]];
    return typeof old === 'string' && !includesQuote(old, excerpt) && includesQuote(sources[source], excerpt);
  }
  return source === 'code' && codePath(reference) && !!original.sha && !!basis.sha && original.sha !== basis.sha
    && includesQuote(readCode(basis.sha, reference), excerpt) && !includesQuote(readCode(original.sha, reference), excerpt);
}

function assertReconciliations(value, conflictBases, current) {
  const entries = list(value?.reconciliations);
  const { basis, unidentifiedBasis } = current;
  if (unidentifiedBasis && unidentifiedBasis.sha === basis.sha &&
      documents.every((document) => unidentifiedBasis.documents[document] === basis.documents[document])) {
    throw new Error('Recheck after reconciling the signed documents or project base.');
  }
  const verified = new Set();
  for (const entry of entries) {
    const index = entry?.conflict_id - 1;
    if (Number.isInteger(index) && supportsResolution(entry, conflictBases[index], current)) verified.add(index);
  }
  if (verified.size !== conflictBases.length) throw new Error('Provide new evidence that resolves each previously reported signed-plan conflict.');
}

// #938 a screen may differ from its image only where a signed document says so: the decision is one the document has
function signedDifferences(item, sources) {
  const all = list(item?.mockup_differences).map((entry) => ({ image: lines(entry?.image).split('/').pop() || '', difference: lines(entry?.difference), document: clean(entry?.document), decision: lines(entry?.decision) }))
    .filter((entry) => entry.image && entry.difference);
  const signed = (entry) => documents.includes(entry.document) && !!entry.decision && saysDecision(lines(sources[entry.document]), entry.decision);
  return { signed: all.filter(signed), unsigned: all.filter((entry) => !signed(entry)) };
}
const plainText = (text) => text.replace(/[*_`]/g, '');
// an ID (`D4`) as a word of its own, or the decision's own words
function saysDecision(source, decision) {
  const text = plainText(source);
  const said = plainText(decision);
  return /^[A-Z]+\d+$/.test(said) ? new RegExp(`\\b${said}\\b`).test(text) : said.length >= 12 && text.includes(said);
}

/**
 * #1047 the keys of a translation catalog as expected-files.js declaredKeys reads them. One bad key drops the whole list:
 * a partial one would pass for the complete edit, a catalog without keys waits.
 * @param {string} file @param {unknown} keys
 */
function keysOf(file, keys) {
  const declared = list(keys);
  if (!declared.length || !isCatalog(file) || !declared.every((key) => typeof key === 'string') || !validKeys(declared)) return '';
  return `: keys ${unique(declared).map((key) => `\`${key}\``).join(', ')}`;
}

/**
 * @param {any} value
 * @param {{ requirements: string[], stamp: Record<string, any>, language: string, plan?: string, mockups?: import('./plan-issue-mockups').Image[], sources?: Record<string, string> }} options
 */
function normalizeDraft(value, { requirements, stamp, language, plan = '', mockups = [], sources = {} }) {
  const fail = (reason) => { throw new Error(`Invalid plan-to-issues output: ${reason}`); };
  const stages = list(value?.stages);
  const positions = new Map();
  const unsigned = [];
  let lastPhase = -1;
  if (!stages.length || !stamp?.sha) fail('no stages or code revision');
  const cooked = stages.map((stage, at) => {
    const phase = PHASES.indexOf(stage?.phase);
    const name = lines(stage?.name);
    if (phase < 0 || phase < lastPhase || !name || !list(stage?.issues).length) fail('invalid or out-of-order stage');
    lastPhase = phase;
    const stageFiles = new Map();
    const issues = stage.issues.map((item) => {
      const key = clean(item?.key);
      const title = lines(item?.title).replace(/^(?:(?:plan|plano|intent|intenção|spec|especificação)\s*:\s*)+/i, '');
      const body = clean(item?.body).replace(/^Technical part provisional:.*\r?\n/im, '').replace(/^Refined against the code on .*$/gim, '').trim();
      const { complexity, impact } = item || {};
      if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(key) || positions.has(key)) fail('invalid or repeated issue key');
      if (!title || !body || !Number.isInteger(complexity) || complexity < 1 || complexity > 3 || !Number.isInteger(impact) || impact < 1 || impact > 5) fail(`invalid issue ${key}`);
      positions.set(key, at);
      const dependsOn = unique(list(item.depends_on).map(clean));
      const provisional = item.provisional && { dependency: clean(item.provisional.dependency), creates: lines(item.provisional.creates) };
      if (provisional && (!provisional.creates || !dependsOn.includes(provisional.dependency))) fail(`invalid provisional dependency for ${key}`);
      const assigned = unique(list(item.requirements).map(clean));
      if (assigned.some((id) => !requirements.includes(id) || !new RegExp(`\\b${id}\\b`).test(body))) fail(`invalid requirement coverage for ${key}`);
      const labels = unique(list(item.labels).map(clean).filter((label) => label && !/^(?:complexity:|impact:|refine-on-pull$|epic$)/i.test(label)));
      labels.push(`complexity:${complexity}`, `impact:${impact}`);
      if (provisional) labels.push(provisionalLabel);
      // A provisional draft can only name paths the turn identified as existing or certain to be created.
      const expected = unique(list(item.expected_files).filter((file) => file?.certainty === 'existing' || file?.certainty === 'certain')
        .map(({ path, certainty, keys }) => {
          const name = clean(path).replace(/\\/g, '/');
          if (!name || /[\r\n`]|^(?:\/|[a-z]:)|(?:^|\/)\.\.(?:\/|$)/i.test(name)) fail(`invalid expected file for ${key}`);
          const previous = stageFiles.get(name);
          if (previous && previous !== key) fail(`shared file in parallel issues ${previous} and ${key}: ${name}`);
          stageFiles.set(name, key);
          return `- \`${name}\`${certainty === 'certain' ? ' (new)' : ''}${keysOf(name, keys)}`;
        }));
      const heading = `## Expected files\n\n${expected.join('\n')}\n\n`;
      if (!fileSection.test(body)) fail(`missing Expected files section for ${key}`);
      const differences = signedDifferences(item, sources);
      unsigned.push(...differences.unsigned.map(({ image, difference }) => `${image}: ${difference}`));
      const text = addMockups({ body: body.replace(fileSection, () => heading).trim(), requirements: assigned }, mockups, differences.signed, language);
      return { key, title, complexity, impact, body: text, labels, requirements: assigned, dependsOn, provisional };
    });
    return { phase: stage.phase, name, issues };
  });
  for (const [at, stage] of cooked.entries()) {
    for (const issue of stage.issues) {
      if (issue.dependsOn.some((key) => !positions.has(key) || positions.get(key) >= at)) fail(`dependencies for ${issue.key} must be in earlier stages`);
    }
  }
  const questions = list(value.questions).map((item) => {
    const question = lines(item?.question);
    const assumption = lines(item?.recommendation);
    const issues = unique(list(item?.issues).map(clean));
    const alternatives = list(item?.alternatives).map(lines).filter(Boolean);
    if (!question || !assumption || !issues.length || issues.some((key) => !positions.has(key))) fail('invalid owner assumption');
    return { question, assumption, alternatives, issues, source: lines(item?.source) };
  });
  const suggestions = unique([...list(value.suggestions).map(lines).filter(Boolean), ...unsigned]);
  const epic = normalizeEpic(value.epic, plan, positions);
  return { stages: cooked, requirements, questions, stamp, language, suggestions, epic };
}

const footerOf = ({ stamp }) => `Refined against the code on ${stamp.date} (${stamp.base} ${stamp.sha})`;

function issueBody(draft, issue, numbers, blocks = []) {
  const reference = (key) => numbers[key].number;
  const assumptions = draft.questions.filter((item) => item.issues.includes(issue.key));
  const assumptionsHeading = draft.language === 'pt-BR' ? 'Suposições' : 'Assumptions';
  const assumptionsText = assumptions.length ? `\n\n## ${assumptionsHeading}\n\n${assumptions.map(({ assumption, source }) => `- ${assumption}${source ? ` (${source})` : ''}`).join('\n')}` : '';
  const delivery = deliveryNote(draft, issue);
  const sharedDependency = draft.epic?.singlePr?.issues.includes(issue.provisional?.dependency);
  const provisional = issue.provisional
    ? delivery && sharedDependency
      ? `Technical part provisional: refine against #${reference(issue.provisional.dependency)} in the shared branch (it creates ${issue.provisional.creates}).`
      : `Technical part provisional: refine when #${reference(issue.provisional.dependency)} lands (it creates ${issue.provisional.creates}).`
    : '';
  return withIssueLinks([provisional, delivery, `${issue.body}${assumptionsText}`].filter(Boolean).join('\n\n'), { dependsOn: issue.dependsOn.map(reference), blocks });
}

module.exports = {
  assertReconciliations,
  conflictsOf,
  footerOf,
  issueBody,
  normalizeDraft,
  reportsConflicts,
  requirementsOf,
};
