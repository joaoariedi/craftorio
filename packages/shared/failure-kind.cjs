// @ts-check
// #1139 What kind a failure is (pure): `environment` (a tool or dependency missing on the machine or the CI image),
// `code` (the change caused it, a developer's to fix) or `unknown` (the evidence does not say, or contradicts itself).
// The rule checks and the test suite (packages/engine/engine/check-step.js, #30/#67), the Probe's report
// (packages/engine/domains/probe/step-outcome.js, report.js) and the build and CI gates (the `failure_kind` and
// `failure_brief` template filters, packages/engine/engine/run/templates.js) read the same detection, so a gate never
// sends a developer to fix a machine. Node only (like project-toolchains.cjs): here, below the probe and the checks,
// so neither requires the other.
// - COMMAND_MISSING, MODULE_MISSING, NOT_FOUND: the shell's own line for a missing program (NOT_FOUND names it), a
//   missing module or package (moved from check-step.js and step-outcome.js, unchanged).
// - environmentSignal(text, { code }) → { reason: 'command_missing', tool } | { reason: 'module_missing' } | null.
// - classifyFailure({ branch, base, manifestChanged, claimed }) → { kind, signal, evidence: string[] }: branch and
//   base are { failed, text, code } (base null: not checked); claimed is the agent's own label (code | environment |
//   infra | unknown, infra being the old name of environment). The rule (#1139): a failing install is not enough to
//   call it environment, the diff is checked first, and a manifest change alone never decides it:
//     base passes  → code (the change caused it), unless only the branch shows a missing tool and the change touches
//                    no manifest and nobody says code: unknown (conflicting evidence);
//     base fails   → the same missing tool on both: environment, whatever manifest the change touches; a different
//                    one, or a signal on one side only: unknown; no signal: environment only when the agent says so,
//                    else unknown (the base is broken too: not the change's, not proven the machine's);
//     not checked  → a missing tool: environment, unless the change touches a manifest (then code only when the agent
//                    says so, else unknown); no signal: the agent's label (code when none: an unlabelled red, a
//                    conflict, went to the developer before #1139 and still does).
//   `unknown` is never turned into `environment` and never reaches a developer.
// - outputFailure(output, statusKey) → the classification of an agent step's output (the build's, CI's): its
//   failure_kind or failure_class, its report or failure_log, base_status (passed | failed | not_checked),
//   base_evidence, manifest_changed; null when the status is not 'failed'.
// - recoveryOf(kind, signal, again) → one line, in the interface language: what to do next.

'use strict';

const I18n = require('./i18n');

// #30: what a missing module or command prints (node, POSIX shells, Windows' cmd); a missing command is exit code
// 127 first, the text only as the shell's own line, never a check's finding like `docs: a.md: not found`
const MODULE_MISSING = /Cannot find module|MODULE_NOT_FOUND|Cannot find package/;
const COMMAND_MISSING = /^(?:\S*\/)?(?:sh|bash|dash|zsh|ksh)(?::| \d+:)? (?:line \d+: |\d+: )?(?:\S+: (?:command )?not found|command not found: \S+)\s*$|is not recognized as an internal or external command/m;
// the same line, naming the program (sh, bash, zsh, cmd)
const NOT_FOUND = /(?:^|\n)\s*(?:\S*\/)?(?:sh|bash|dash|zsh|ksh)(?::| \d+:)? (?:line \d+: |\d+: )?([\w.+-]+): (?:command )?not found|command not found: ([\w.+-]+)|'([\w.+-]+)' is not recognized as an internal or external command/;
// an agent's own words for a missing program ("`cargo` not found", "`cargo` is not installed", "cargo: command not found")
const SAID_NOT_FOUND = /`([\w.+-]+)`:? (?:is )?not (?:found|installed)|\b([\w.+-]+): command not found/;
const KINDS = ['code', 'environment', 'unknown'];
const LINE_MAX = 200;

/** @param {string} text @param {{ code?: number | null }} [opts] */
function environmentSignal(text, { code = null } = {}) {
  const s = String(text || '');
  const named = NOT_FOUND.exec(s) || SAID_NOT_FOUND.exec(s);
  if (named) return { reason: 'command_missing', tool: named[1] || named[2] || named[3] || '' };
  if (code === 127 || COMMAND_MISSING.test(s)) return { reason: 'command_missing', tool: '' };
  if (MODULE_MISSING.test(s)) return { reason: 'module_missing' };
  return null;
}

// the agent's label, infra being environment's old name
const claimOf = (claimed) => {
  const c = String(claimed || '').toLowerCase();
  return c === 'infra' ? 'environment' : KINDS.includes(c) ? c : '';
};
const sameSignal = (a, b) => a.reason === b.reason && (!a.tool || !b.tool || a.tool === b.tool);
const firstLine = (text) => {
  const line = String(text || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line;
};
const signalLine = (s) => (s.reason === 'module_missing'
  ? I18n.t('engine.failure_evidence_module')
  : I18n.t('engine.failure_evidence_tool', { tool: s.tool || '?' }));

/**
 * @param {{ failed?: boolean, text?: string, code?: number | null }} branch
 * @param {{ failed?: boolean, text?: string, code?: number | null } | null} base
 * @param {boolean} manifestChanged
 * @param {string} claim
 */
function decide(branch, base, manifestChanged, claim) {
  const sig = environmentSignal(branch.text || '', { code: branch.code });
  if (base && base.failed === false) return { kind: !sig || manifestChanged || claim === 'code' ? 'code' : 'unknown', sig };
  if (base && base.failed) {
    const baseSig = environmentSignal(base.text || '', { code: base.code });
    // the base said nothing of its own: the agent's word that it fails the same way
    const theirs = baseSig || (String(base.text || '').trim() ? null : sig);
    if (sig && theirs) return { kind: sameSignal(sig, theirs) ? 'environment' : 'unknown', sig };
    if (sig || baseSig) return { kind: 'unknown', sig };
    return { kind: claim === 'environment' ? 'environment' : 'unknown', sig };
  }
  if (sig) return { kind: !manifestChanged ? 'environment' : claim === 'code' ? 'code' : 'unknown', sig };
  // no label, no signal, no base: the agent's failure as before #1139 (a conflict, a red test), the developer's
  return { kind: claim || 'code', sig };
}

/**
 * @param {{ branch: { failed?: boolean, text?: string, code?: number | null, evidence?: string }, base?: { failed?: boolean, text?: string, code?: number | null } | null, manifestChanged?: boolean, claimed?: string }} input
 * @returns {{ kind: string, signal: any, evidence: string[] }}
 */
function classifyFailure({ branch, base = null, manifestChanged = false, claimed = '' }) {
  const { kind, sig } = decide(branch, base, !!manifestChanged, claimOf(claimed));
  const evidence = [
    sig ? signalLine(sig) : firstLine(branch.evidence || branch.text),
    base ? I18n.t(base.failed ? 'engine.failure_evidence_base_fails' : 'engine.failure_evidence_base_passes') : '',
    manifestChanged ? I18n.t('engine.failure_evidence_manifest') : '',
  ].filter(Boolean);
  return { kind, signal: sig, evidence };
}

/** @param {string} kind @param {any} signal @param {string} again */
function recoveryOf(kind, signal, again) {
  if (kind === 'code') return I18n.t('engine.failure_recovery_code');
  if (kind === 'unknown') return I18n.t('engine.failure_recovery_unknown', { again });
  if (signal?.reason === 'command_missing' && signal.tool) return I18n.t('engine.failure_recovery_tool', { tool: signal.tool, again });
  return I18n.t('engine.failure_recovery_environment', { again });
}

const BASE = { failed: { failed: true }, passed: { failed: false } };

/** @param {any} output @param {string} statusKey */
function outputFailure(output, statusKey) {
  if (!output || output[statusKey] !== 'failed') return null;
  const text = [output.failure_evidence, output.failure_log, output.report].filter(Boolean).join('\n');
  const base = BASE[String(output.base_status || '')] ? { ...BASE[output.base_status], text: output.base_evidence || '' } : null;
  const claimed = output.failure_kind || output.failure_class || '';
  return classifyFailure({ branch: { failed: true, text, evidence: output.failure_evidence }, base, manifestChanged: output.manifest_changed === true, claimed });
}

module.exports = {
  classifyFailure,
  COMMAND_MISSING,
  environmentSignal,
  MODULE_MISSING,
  NOT_FOUND,
  outputFailure,
  recoveryOf,
};
