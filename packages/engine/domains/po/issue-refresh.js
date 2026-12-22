// @ts-check
// #841 Decide when the PO must refresh an issue and validate the replacement technical section.
// #956 ANSWER_RULES, the issue-writing skill and combine() state one contract for that section. A rejected one keeps
// its text and every problem ({ rule, path?, section? }, problemText in English), and gets one correction turn.
// #938 the mockups the issue links survive it, commit included, also one only the replaced section had (issue-mockup-links.js).
'use strict';
const { listedEntries, present } = require('../../engine/expected-files');
const { parseIssueLinks } = require('@craftorio/shared/issue-links');
const IssueModel = require('@craftorio/shared/issue-model');
const TimeZone = require('../analytics/time-zone');
const { taskProgress } = require('../backlog/issues');
const { keepMockups } = require('./issue-mockup-links');
const MARK = 'refine-on-pull';
const STAMP = /^Refined against the code on (\d{4}-\d\d-\d\d) \((.+) ([a-f0-9]{7,64})\)\.?\s*$/im;
// #940: new issues use "Technical part" / "Parte técnica"; the other headings are the ones older issues have
const TECH = /^(?:#{1,3}\s+|\*\*)(?:technical part|technical details|technical notes|parte técnica|implementação técnica|notas técnicas|expected files|arquivos esperados)(?:\*\*)?\s*$/im;
// where the part of the issue a refresh keeps starts, after its technical section
const LINKS = /^(?:## (?:Assumptions|Suposições|Depends on|Blocks|Owner decisions|Decisões)|Related:)\s*/im;
// #956: what an answer may not contain; its assumptions are merged into the issue's
const PROTECTED = /^(?:## (Depends on|Blocks|Owner decisions|Decisões)|(Related):)/gim;
const ASSUMPTIONS = /^## (?:Assumptions|Suposições)/i;
const SECTION_END = /^(?:#{1,2} |Related:)/i;
const PORTUGUESE = /^(?:\*\*(?:Parte técnica|Implementação técnica|Notas técnicas)\*\*|## (?:Parte técnica|Implementação técnica|Notas técnicas|Suposições|Decisões))\s*$/im;
const portuguese = (/** @type {string} */ body) => PORTUGUESE.test(body);
const DECISION = /^(?:[-*] )?\*\*(?:Decision|Decisão|Owner decision)\b/im;
// #891: the day is the owner's (settings.timeZone), UTC with no zone; the sha says how fresh the issue is
const stampLine = (base, sha, timeZone) => 'Refined against the code on ' + TimeZone.dayKey(Date.now(), timeZone || 'UTC') + ' (' + base + ' ' + sha + ')';
const marked = issue => (issue.labels || []).some(l => (l.name || l) === MARK);
const removed = body => body.replace(STAMP, '').replace(/^Technical part provisional:.*(?:\r?\n)*/gmi, '');
/** @param {{issue:any, tree:Set<string>, sha?:string, dependencies?:Array<{number:number, mergedAt:string, afterStamp?:boolean}>}} options */
function reasonFor({issue, tree, sha, dependencies = []}) {
  if (marked(issue)) return MARK;
  const stamp = STAMP.exec(issue.body || '');
  if (!stamp) return '';
  const newer = !sha?.startsWith(stamp[3]) && dependencies.find(d => d.afterStamp ?? (Date.parse(d.mergedAt) > Date.parse(stamp[1])));
  if (newer) return 'dependency #' + newer.number;
  const missing = listedEntries(issue.body).find(e => !e.isNew && !present(e.path, tree));
  return missing ? 'missing ' + missing.path : '';
}

const ANSWER_RULES = [
  'Write replacement text that starts with the technical heading in the language of the issue (## Parte técnica for Portuguese, ## Technical part for English). Keep ## Expected files and ## Tasks as machine-readable headings, with "- [ ]" tasks.',
  'Under ## Expected files each line lists its paths first, in backticks: each is on the base or marked (new). A path named only in the line\'s description is context and is not checked.',
  'Put the assumptions you add last, under ## Assumptions (## Suposições in Portuguese), one list item each. They are merged into the assumptions of the issue: repeat an existing item only to extend it, starting with its whole text.',
  'Copy the links to mockups you keep exactly as they are, commit included. The ones you leave out move to the product part, which the issue keeps.',
  'Leave out ## Depends on, ## Blocks, owner decisions, the Related line, other metadata and the refinement stamp: the issue keeps its own.',
].join('\n');

/** @typedef {import('@craftorio/shared/types').IssueRefreshProblem} Problem */
/** @type {Record<Problem['rule'], (p: Problem) => string>} */
const PROBLEM_TEXT = {
  heading: () => 'the text does not start with the technical heading',
  protected: (p) => `it has the protected section "${p.section}"`,
  stamp: () => 'it has a refinement stamp',
  tasks: () => 'it has no "- [ ]" task',
  no_files: () => 'it lists no path under Expected files',
  new_exists: (p) => `${p.path} is marked (new) but is already on the base`,
  missing: (p) => `${p.path} is not on the base and is not marked (new)`,
};
const problemText = (/** @type {Problem} */ p) => PROBLEM_TEXT[p.rule](p);
const rejection = (/** @type {Problem[]} */ problems) => `The refinement was rejected, problems: ${problems.length}. ${problems.map(problemText).join('; ')}.`;

/** Every problem of an answer, format and expected files together. `rest`: the answer without its assumptions. */
function problemsOf(answer, rest, tree) {
  /** @type {Problem[]} */
  const problems = [];
  if (answer.search(TECH) !== 0) problems.push({rule:'heading'});
  const sections = new Map([...answer.matchAll(PROTECTED)].map(m => [(m[1] || m[2]).toLowerCase(), m[1] || m[2]]));
  for (const section of sections.values()) problems.push({rule:'protected',section});
  if (STAMP.test(answer)) problems.push({rule:'stamp'});
  if (!/^- \[ \]/m.test(rest)) problems.push({rule:'tasks'});
  const entries = listedEntries(rest);
  if (!entries.length) problems.push({rule:'no_files'});
  for (const {path, isNew} of entries) {
    if (isNew === present(path,tree)) problems.push({rule:isNew ? 'new_exists' : 'missing',path});
  }
  return problems;
}

const ITEM = /^(?:[-*+]|\d+[.)])\s+/;
/** A text without its assumptions sections, and their items: each list item or paragraph with the lines that follow it. */
function splitAssumptions(text) {
  const kept = [];
  /** @type {string[]} */
  const items = [];
  let inside = false;
  let fresh = true; // the next unindented line starts an item
  for (const line of text.split(/\r?\n/)) {
    if (ASSUMPTIONS.test(line)) { inside = fresh = true; continue; }
    if (inside && SECTION_END.test(line)) inside = false;
    if (!inside) { kept.push(line); continue; }
    if (line.trim() && (!items.length || ITEM.test(line) || (fresh && !/^\s/.test(line)))) items.push(line);
    else if (items.length) items[items.length - 1] += '\n' + line;
    fresh = !line.trim();
  }
  return {rest:kept.join('\n').trim(),items:items.map(i => i.trimEnd())};
}

const NONE = /^(?:none|n\/a|nenhuma)\.?$/i;
const plain = (/** @type {string} */ item) => item.replace(ITEM,'').replace(/\s+/g,' ').trim();
const extended = (/** @type {string} */ text, /** @type {string} */ old) => text.startsWith(old) && !/^[\p{L}\p{N}]/u.test(text.slice(old.length));
/** #956: no assumption of the issue is lost: one the answer repeats or extends takes its place, the others follow. */
function mergeAssumptions(own, added) {
  const out = own.filter((item,i) => own.findIndex(o => plain(o) === plain(item)) === i);
  for (const item of added) {
    const text = plain(item);
    const same = out.filter(o => extended(text,plain(o))).sort((a,b) => plain(b).length - plain(a).length)[0];
    if (same) out[out.indexOf(same)] = item;
    else out.push(item);
  }
  return out.map((item,i) => (i ? (ITEM.test(item) && ITEM.test(out[i - 1]) ? '\n' : '\n\n') : '') + item).join('');
}

/** The issue with the answer in place of its technical section, or the answer's problems. An error is the issue's own. */
function combine({issue, tree, base, sha, decision, timeZone, docsFolder}, technical) {
  const clean = removed(issue.body);
  const start = clean.search(TECH);
  if (start < 0) throw Error('No safe boundary between product and technical text.');
  const offset = clean.slice(start).search(LINKS);
  const links = offset < 0 ? -1 : start + offset;
  if (DECISION.test(clean.slice(start, links < 0 ? undefined : links))) {
    throw Error('The technical section contains a protected owner decision.');
  }
  const answer = String(technical || '').trim();
  const {rest:updated,items:given} = splitAssumptions(answer);
  const items = given.filter(i => !NONE.test(plain(i)));
  const problems = problemsOf(answer,updated,tree);
  if (problems.length) return {issue:null,problems};
  let product = clean.slice(0,start).trimEnd();
  let tail = links > start ? clean.slice(links).trimEnd() : '';
  let assumptions = '';
  if (items.length) {
    const above = splitAssumptions(product);
    const below = splitAssumptions(tail);
    // an issue with no technical heading of its own has the language of the answer
    const inPortuguese = portuguese(clean) || (/files|arquivos/i.test(clean.slice(start).split('\n',1)[0]) && portuguese(answer));
    assumptions = (inPortuguese ? '## Suposições' : '## Assumptions') + '\n\n' + mergeAssumptions([...above.items,...below.items],items);
    product = above.rest;
    tail = below.rest;
  }
  const kept = keepMockups({product,technical:clean.slice(start,links < 0 ? undefined : links),kept:[assumptions,tail].join('\n\n'),answer:updated,docsFolder});
  const choice = decision ? ['**Owner decision**', decision.question, decision.answer]
    .map(line => line.replace(/\r?\n/g, '\n> ')).join('\n> ') : '';
  const body = [kept.product,choice,kept.answer,assumptions,tail,stampLine(base,sha,timeZone)].filter(Boolean).join('\n\n');
  const labels = (issue.labels || []).filter(l => (l.name || l) !== MARK);
  return {issue:{...issue,body,labels,links:parseIssueLinks(body),tasks:taskProgress(body)},problems};
}

/**
 * The issue refreshed: `ask` answers the full refinement and, when its text is rejected, one correction of that text
 * ({ correction: { proposal, problems }, base, sha }, #956). `rejected`: a proposal rejected before, against this issue
 * and base: only its correction is asked. `onReject` runs before a correction is paid for and may refuse it.
 * A failure keeps the last proposal with its problems; `turnError` is set when the correction turn itself failed.
 */
async function refreshIssue(options) {
  const {issue, ask, onReject, base, sha} = options;
  const reason = reasonFor(options);
  if (!reason) return {state:'fresh',issue};
  let rejected = options.rejected;
  try {
    if (!rejected) {
      const answer = await ask({...options,reason});
      if (answer?.question && answer.recommendation) {
        return {state:'question',issue,question:answer.question,recommendation:answer.recommendation};
      }
      if (!answer?.technical || answer.question) throw Error('The Product Owner returned no usable proposal.');
      const first = combine(options,answer.technical);
      if (first.issue) return {state:'updated',issue:first.issue};
      rejected = {proposal:answer.technical,problems:first.problems};
      await onReject?.(rejected);
    }
    const fixed = await ask({correction:rejected,base,sha});
    if (!fixed?.technical) throw Error('The Product Owner returned no usable correction.');
    const second = combine(options,fixed.technical);
    if (second.issue) return {state:'updated',issue:second.issue};
    return {state:'failed',issue,error:rejection(second.problems),proposal:fixed.technical,problems:second.problems};
  } catch (e) {
    return {state:'failed',issue,error:e.message,...(rejected ? {...rejected,turnError:e.message} : {})};
  }
}

const ISSUE_AGENT = IssueModel.DEFAULT;

// Preserve the base that was actually inspected, including through filing-time link edits.
function stampDraft(draft, folder, mock = false, timeZone = null) {
  if (mock || !folder || !draft?.body) return;
  const {gitSync} = require('../../engine/engine-git');
  try {
    const sha = gitSync(folder,['rev-parse','--verify','HEAD'],{timeout:5000}).trim();
    const base = gitSync(folder,['rev-parse','--abbrev-ref','HEAD'],{timeout:5000}).trim();
    if (base && /^[a-f0-9]{40,64}$/.test(sha)) {
      draft.body = draft.body.replace(STAMP,'').trimEnd() + '\n\n' + stampLine(base,sha,timeZone);
    }
  } catch { /* No revision exists for a project outside Git. */ }
}
function stampSpec(spec, folder, mock, timeZone) {
  for (const draft of spec?.issues || []) stampDraft(draft, folder, mock, timeZone);
}
// #885: what writes an issue runs on the configured model (agent.issueModel: the project's, else the workspace
// agent's, joined by service/channels/product-owner.js agentOptions), else ISSUE_AGENT; the rest on the agent's.
function issueModel(issueMode, spec, agent) {
  return issueMode || spec ? IssueModel.chosen(null, agent) : agent;
}
function stampLast(body) {
  const stamp = STAMP.exec(body);
  return stamp ? body.replace(STAMP,'').trimEnd() + '\n\n' + stamp[0].trim() : body;
}
module.exports = {
  ANSWER_RULES,
  ISSUE_AGENT,
  issueModel,
  marked,
  portuguese,
  problemText,
  reasonFor,
  refreshIssue,
  STAMP,
  stampDraft,
  stampLast,
  stampSpec,
  TECH,
};
