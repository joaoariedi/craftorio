// @ts-check
// The Oracle's advice at a decision point (#729): the `oracleAdvice` contract a human gate, the failure
// banner (where to resume) and the PR watcher's waiting states carry. The contract and its invariants
// (normalizeAdvice, waitAdvice) live in packages/shared/oracle-advice-contract.js, so the engine's wait probe uses
// them without requiring the Oracle; this module adds the Oracle's parts. adviceModel picks the model
// per level (settings.oracle.adviceModels, else the cheaper gate model for levels 1-2 and the current one
// for 3-5). #1103: citedAdvice keeps a gate advice to the facts of its evidence pack (ids E1..En, labels from the
// cited items), writtenAdvice writes its reason once normalized (the option kept, or why none), factLine / isUnsure say an item's fact and whether it is unknown, checkedAdvice checks it again once normalized, abstainAdvice says no recommendation with the facts
// that stayed unknown, adviceText writes the published text from the validated advice. The advice only recommends: nothing here answers a gate, resumes a run or writes to a repository.
'use strict';

const { extractJson } = require('../../engine/run/outputs');
const {
  adviceLevel,
  CONFIDENCES,
  normalizeAdvice,
  optionId,
  short,
  STATES,
  waitAdvice,
} = require('@craftorio/shared/oracle-advice-contract');

/**
 * The model of one advice: settings.oracle.adviceModels[level], else the cheaper gate model for levels 1-2
 * (and a gate with no level) and the Oracle's current model for 3-5.
 * @param {any} settings @param {unknown} level @param {string | undefined} currentModel @param {{ gateModel: string }} defaults
 */
function adviceModel(settings, level, currentModel, defaults) {
  const oracle = settings?.oracle || {};
  const n = adviceLevel(level);
  const own = n && oracle.adviceModels && typeof oracle.adviceModels === 'object' ? oracle.adviceModels[n] ?? oracle.adviceModels[String(n)] : null;
  if (typeof own === 'string' && own.trim()) return own.trim();
  const cheap = String(oracle.gateModel || defaults.gateModel);
  return n && n >= 3 && currentModel ? currentModel : cheap;
}

/**
 * The simulated Oracle's advice on a failure banner (no model call): resume from the step that failed (else the
 * one the run stopped at, else the selector's suggestion) when the selector offers it.
 * @param {{ failedStep?: string | null, stoppedAt?: string | null, suggested?: string | null, error?: string, options?: any[], level?: number }} input
 */
function simulatedBannerAdvice({ failedStep, stoppedAt, suggested, error, options = [], level = 2 }) {
  const ids = (Array.isArray(options) ? options : []).map(optionId);
  const step = [failedStep, stoppedAt, suggested].find((s) => s && ids.includes(s));
  if (!step) return normalizeAdvice({ state: 'none', confidence: 'medium', reason: 'Simulated Oracle: no step of the resume selector can be resumed.' }, { options, level });
  const why = error ? short(error, 160) : 'it stopped there';
  return normalizeAdvice({
    state: 'ready', option: step, confidence: 'medium',
    reason: `Simulated Oracle: ${step} stopped (${why}) and nothing after it ran, so resume from it.`,
    evidence: [{ kind: 'log', label: `${step} is the last step that ran: ${why}` }],
  }, { options, level });
}

/**
 * The advice block of the model's text (a ```json block), or null. A model answers ready or none: its "thinking" or
 * "failed" (the engine's own states) reads as none, so a card never stays on "analysing".
 * @param {unknown} text
 */
function parseAdvice(text) {
  let out;
  try {
    out = extractJson(text);
  } catch {
    return null;
  }
  if (!out || typeof out !== 'object' || Array.isArray(out)) return null;
  const advice = out.oracleAdvice && typeof out.oracleAdvice === 'object' ? out.oracleAdvice : out;
  return advice.state === 'thinking' || advice.state === 'failed' ? { ...advice, state: 'none' } : advice;
}

/** @param {any} pack @returns {any[]} */
const packItems = (pack) => (Array.isArray(pack?.items) ? pack.items.filter((i) => i?.id) : []);
/** an item's fact as the pack says it: its first line, "[E4] CI: missing (...)" @param {any} item */
const factLine = (item) => `[${item.id}] ${String(item.text || item.kind || '').split('\n')[0]}`;
/** a pack item whose fact is unknown: missing, or contradicted by another item @param {any} item */
const isUnsure = (item) => item?.state === 'missing' || item?.state === 'contradictory';

// #1103: the pack items an abstention names (missing or contradictory), as "[E4] CI: missing (...)"
/** @param {any} pack */
const unsureFacts = (pack) => packItems(pack).filter(isUnsure).map(factLine);

/**
 * #1103: an advice against the gate's evidence pack keeps only the evidence that cites one of the pack's ids, each
 * shown with the cited item's own fact (never the model's wording of it), plus the escalation's verified
 * resolutions ({ id, tool, sha }: an unknown the investigator settled with a tool it called). Its public reason is
 * written from those facts, never from the model's prose. A recommendation that rests on no present fact (a fresh
 * or stale item, or a verified resolution; a missing or contradictory one is no ground) is not emitted.
 * @param {any} raw the parsed advice, or null @param {any} pack the evidence pack ({ items: [{ id, kind, text }] })
 * @param {{ id: string, tool: string, sha: string }[]} [resolved]
 */
function citedAdvice(raw, pack, resolved = []) {
  if (!raw || typeof raw !== 'object') return raw;
  const byId = new Map(packItems(pack).map((i) => [String(i.id), i]));
  const refs = [...new Set((Array.isArray(raw.evidence) ? raw.evidence : []).map((e) => String(e?.ref || '').trim()).filter((ref) => byId.has(ref)))];
  const settled = resolved.map((r) => ({ kind: 'fact', label: `[${r.id}] settled with ${r.tool} at ${String(r.sha).slice(0, 7)}`, ref: r.id }));
  const evidence = [...refs.map((ref) => ({ kind: 'fact', label: factLine(byId.get(ref)), ref })), ...settled];
  const grounded = settled.length > 0 || refs.some((ref) => !isUnsure(byId.get(ref)));
  const rest = { ...raw };
  delete rest.option;
  if (raw.state === 'ready' && grounded) {
    // the reason names no option yet: writtenAdvice writes it from the option normalization keeps
    return { ...raw, evidence, reason: `From the cited facts ${citedIds(evidence)}.` };
  }
  if (raw.state === 'ready') {
    return { ...rest, state: 'none', confidence: 'low', evidence: [], reason: 'No recommendation: the advice cited no present fact of the evidence pack.' };
  }
  const unknown = unsureFacts(pack);
  return { ...rest, evidence, reason: `No recommendation. Unknown: ${unknown.length ? unknown.join('; ') : 'what decides the gate is not in the evidence pack'}.` };
}

/** @param {any[]} evidence */
const citedIds = (evidence) => (evidence || []).map((e) => e?.ref).filter(Boolean).join(', ');

/**
 * #1103: the public reason of a normalized advice backed by a pack, written once normalization has kept or dropped
 * the option: a ready one names the option it kept; one whose option was dropped (low confidence, a level 5 point,
 * a red landing without base proof, an option not offered) says no recommendation and why, never the dropped option.
 * @param {any} advice normalized
 */
function writtenAdvice(advice) {
  if (!advice || typeof advice !== 'object') return advice;
  const ids = citedIds(advice.evidence);
  const from = ids ? ` The advice rested on ${ids}.` : '';
  if (advice.state === 'ready' && advice.option) return { ...advice, reason: `Recommended: ${advice.option}, from the cited facts ${ids}.` };
  if (advice.dropped) return { ...advice, reason: `No recommendation: ${advice.dropped.why}.${from}` };
  return advice;
}

/**
 * #1103: a normalized advice checked again against the pack: a ready one whose evidence cites no pack id (dropped
 * during normalization) becomes the normalized citedAdvice abstention.
 * @param {any} advice normalized @param {any} pack @param {any} point normalizeAdvice's point
 */
function checkedAdvice(advice, pack, point) {
  if (advice?.state !== 'ready') return advice;
  // the pack's ids, and 'base': a verified resolution of the base check (citedAdvice already dropped any other ref)
  const ids = new Set([...packItems(pack).map((i) => String(i.id)), 'base']);
  if ((advice.evidence || []).some((/** @type {any} */ e) => ids.has(String(e.ref || '')))) return advice;
  return normalizeAdvice(citedAdvice({ ...advice, evidence: [] }, pack), point);
}

/**
 * #1103: no recommendation, with the facts that stayed unknown (`unknown`: their lines; default the pack's missing
 * or contradictory items).
 * @param {any} pack @param {string} why @param {string[]} [unknown]
 */
function abstainAdvice(pack, why, unknown = unsureFacts(pack)) {
  return { state: 'none', confidence: 'low', evidence: [],
    reason: `No recommendation: ${why}. Unknown: ${unknown.length ? unknown.join('; ') : 'the facts that decide the gate'}.` };
}

/**
 * #1103: the published text of an advice backed by a pack, written from the validated advice only (its reason and
 * the cited facts), never from the model's prose.
 * @param {any} advice normalized
 */
function adviceText(advice) {
  const cited = (advice?.evidence || []).map((/** @type {any} */ e) => e.label).filter(Boolean);
  return [advice?.reason || '', cited.length ? `Evidence: ${cited.join('; ')}` : ''].filter(Boolean).join('\n');
}

module.exports = {
  abstainAdvice,
  adviceModel,
  adviceText,
  checkedAdvice,
  citedAdvice,
  CONFIDENCES,
  factLine,
  isUnsure,
  normalizeAdvice,
  parseAdvice,
  simulatedBannerAdvice,
  STATES,
  waitAdvice,
  writtenAdvice,
};
