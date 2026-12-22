// @ts-check
// The `oracleAdvice` contract (#729), below the Oracle so the engine's wait probe can use it too:
// normalizeAdvice turns a raw advice into the contract and enforces its invariants (only one of the
// decision point's real options, never landing a red suite unless the engine proved the red is on the
// base, no option with low confidence or at level 5); waitAdvice answers a waiting state without a model
// call. domains/oracle/oracle-advice.js re-exports both with the Oracle's own parts.
// Browser: window.OracleAdviceContract; Node: module.exports.
(function (root) {
  'use strict';

  const STATES = ['thinking', 'ready', 'none', 'failed'];
  const CONFIDENCES = ['high', 'medium', 'low'];
  const REASON_MAX = 400;
  const EVIDENCE_MAX = 8;

  // the text on one line, clipped: tool-labels.js `cut` (read when called: in the browser it loads after this file)
  /** @param {unknown} value @param {number} max @returns {string} */
  const short = (value, max) => (typeof module === 'object' && module.exports ? require('./tool-labels') : root.ToolLabels).cut(value ?? '', max);

  /** @param {unknown} list */
  function adviceEvidence(list) {
    if (!Array.isArray(list)) return [];
    return list.filter((e) => e && typeof e === 'object' && String(e.label ?? '').trim()).slice(0, EVIDENCE_MAX).map((e) => ({
      kind: short(e.kind || 'fact', 40),
      label: short(e.label, 200),
      ...(typeof e.ref === 'string' && e.ref.trim() ? { ref: e.ref.trim() } : {}),
    }));
  }

  /** @param {unknown} level */
  function adviceLevel(level) {
    const n = Number(level);
    return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
  }

  /** @param {any} option */
  const optionId = (option) => String(option?.id ?? option?.key ?? option ?? '');

  /** @param {any} input @param {any} point */
  function adviceDraft(input, point) {
    const state = STATES.includes(input.state) ? input.state : 'none';
    return {
      level: adviceLevel(point.level ?? input.level),
      confidence: CONFIDENCES.includes(input.confidence) ? input.confidence : 'medium',
      state,
      reason: short(input.reason, REASON_MAX),
      option: state === 'ready' && input.option != null && input.option !== '' ? String(input.option) : '',
      /** @type {{ option: string, why: string } | null} */
      dropped: null,
    };
  }

  /**
   * Applies the invariants to the draft's option; `drop(why, next)` clears it.
   * @param {ReturnType<typeof adviceDraft>} a @param {any} point @param {(why: string, next?: string) => void} drop
   */
  function guardOption(a, point, drop) {
    if (!a.option) return;
    const options = Array.isArray(point.options) ? point.options : [];
    const chosen = options.find((o) => optionId(o) === a.option);
    if (!chosen) {
      const offered = options.map(optionId).filter(Boolean).join(', ') || 'none';
      const reason = a.reason;
      drop(`"${a.option}" is not one of this decision point's options`);
      a.reason = `The Oracle named an option this decision point does not offer (offered: ${offered}).${reason ? ` ${reason}` : ''}`;
    } else if (chosen.landsRed && point.baseProof?.verdict !== 'red on base') {
      const reason = a.reason;
      drop('landing with a red suite needs the engine\'s proof that the red is on the base');
      a.reason = `Landing with a red suite is never recommended without proof that the same tests fail on the base (${point.baseProof?.verdict || 'no base check'}).${reason ? ` ${reason}` : ''}`;
    } else if (a.confidence === 'low') {
      drop('low confidence: the Oracle asks instead of recommending', 'ready');
      a.reason ||= 'The Oracle is not sure: it needs more facts before it recommends an option.';
    } else if (a.level === 5) {
      drop('a level 5 decision point never gets an option to act on', 'ready');
    }
  }

  /** @param {ReturnType<typeof adviceDraft>} a */
  function finalReason(a) {
    if (a.state === 'ready' && !a.option && !a.reason) a.state = 'none';
    if (a.reason || (a.state !== 'none' && a.state !== 'failed')) return;
    a.reason = a.state === 'failed' ? 'The Oracle could not analyse this decision point.' : 'The Oracle does not recommend an option here.';
  }

  /** @param {unknown} at */
  const adviceAt = (at) => (typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : new Date().toISOString());

  /**
   * The model's (or the engine's) raw advice → the contract. `point`: { options: [{ id, landsRed? }], level,
   * baseProof?: { verdict } , log?: (message) => void }. A dropped option is recorded in `dropped`.
   * @param {any} raw @param {{ options?: any[], level?: unknown, baseProof?: any, log?: (message: string) => void }} [point]
   */
  function normalizeAdvice(raw, point = {}) {
    const input = raw && typeof raw === 'object' ? raw : {};
    const a = adviceDraft(input, point);
    /** @param {string} why @param {string} [next] */
    const drop = (why, next = 'none') => {
      if (a.option) a.dropped = { option: a.option, why };
      point.log?.(`oracle advice: ${why}${a.option ? ` (option ${a.option})` : ''}`);
      a.option = '';
      a.state = next;
    };
    if (!STATES.includes(input.state)) {
      drop(`unknown advice state ${JSON.stringify(input.state ?? null)}`);
      a.reason ||= 'The Oracle gave no usable advice.';
    }
    guardOption(a, point, drop);
    finalReason(a);
    return {
      state: a.state,
      ...(a.option ? { option: a.option } : {}),
      reason: a.reason,
      evidence: adviceEvidence(input.evidence),
      level: a.level,
      confidence: a.confidence,
      at: adviceAt(input.at),
      // an engine-written reason's catalog key (the screen says it in the interface language), kept with the option
      ...(typeof input.reason_key === 'string' && input.reason_key && a.reason === short(input.reason, REASON_MAX)
        ? { reason_key: input.reason_key, ...(input.reason_params ? { reason_params: input.reason_params } : {}) } : {}),
      ...(a.dropped ? { dropped: a.dropped } : {}),
    };
  }

  /**
   * The advice of a waiting state (run.watcher_failed_log, run.watcher_checks_running): nothing to decide while
   * the wait is within its limit; past it, one of the real options (stop when offered). No model call.
   * @param {{ reason_key?: string, reason?: string, waitedMs?: number, limitMs?: number, options?: any[], level?: number }} input
   */
  function waitAdvice({ reason_key, reason, waitedMs, limitMs, options = [], level = 1 }) {
    const what = short(reason || reason_key || 'the run is waiting', 200);
    const ids = (Array.isArray(options) ? options : []).map(optionId).filter(Boolean);
    const over = Number.isFinite(limitMs) && Number(limitMs) > 0 && Number(waitedMs) >= Number(limitMs);
    // reason_key: the screen's words for the engine's reason; `what` is the watcher's own key (pr-watcher.js)
    const params = { what_key: reason_key || '' };
    if (!over || !ids.length) {
      return normalizeAdvice({ state: 'none', confidence: 'high', reason: `nothing to decide yet: ${what}`, reason_key: 'run.oracle_advice_wait_none', reason_params: params }, { options, level });
    }
    const minutes = Math.round(Number(waitedMs) / 60000);
    const option = ids.includes('stop') ? 'stop' : ids[0];
    return normalizeAdvice({
      state: 'ready', option, confidence: 'medium',
      reason: `The wait passed its limit (${minutes} min, ${what}): decide whether to keep waiting.`,
      reason_key: 'run.oracle_advice_wait_limit', reason_params: { ...params, minutes },
      evidence: [{ kind: 'wait', label: `${reason_key || 'wait'} for ${minutes} min` }],
    }, { options, level });
  }

  const api = {
    adviceLevel,
    CONFIDENCES,
    normalizeAdvice,
    optionId,
    short,
    STATES,
    waitAdvice,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OracleAdviceContract = api;
})(typeof window !== 'undefined' ? window : globalThis);
