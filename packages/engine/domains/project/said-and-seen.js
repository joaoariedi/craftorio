// @ts-check
// #601 What was said and what was seen (pure): the import's answers compared with what the probe saw
// (craftorio-docs intents/2026-12-10-project-import/, "Você disse / Eu vi"). A plain fact (the command that works)
// is adjusted by itself, told and with undo; a decision (how they work, when they publish, whether the AI merges
// alone) is never changed by itself: it waits for "use what was seen" or "keep mine", and a kept one is not asked
// again while the setting and what was seen stay the same. Each setting knows whether it was checked and when, or
// that the probe cannot see it; changing it makes it unchecked again. No function mutates its input.
// - seenOf(report): the commands that passed in a probe report (report.js buildReport's `commands`, by step id of
//   workflows/probe.yaml) as settings { key, value, where };
// - compare(state, seen, { at }) → { state, adjusted, waiting, same }: state is { settings, checks?, differences?,
//   adjusted? }; `checks` { key: { at, value } } the settings the probe confirmed, `differences` { key: { seen,
//   where, at, kept? } } the ones it saw otherwise (a kept one is not asked again), `adjusted` { key: { said, seen,
//   where } } the facts a probe changed, undoable until the setting changes or is adjusted again (what undo reads);
//   an empty or missing command is not checked (the probe ran what it found: it never becomes the setting);
// - undo(state, key): an adjusted fact back to what was said, kept so the next probe does not adjust it again;
// - choose(state, key, 'seen' | 'mine'): "Usar o que vi" takes the seen value; "Manter o meu" keeps the setting;
// - change(state, key, value): the person changes a setting, now unchecked (the same value is no change);
// - statusOf(state, key) → { status: checked | unchecked | different | cannot_see, at? }.

'use strict';

// the settings the probe may adjust by itself: the commands that work
const FACTS = new Set([
  'build_command',
  'check_command',
  'install_command',
  'test_command',
]);

// the decisions the probe cannot see at all
const CANNOT_SEE = new Set([
  'ai_merge',
  'when_release',
]);

// the probe's steps (workflows/probe.yaml) whose passing command is a setting
const STEP_SETTINGS = {
  build: 'build_command',
  checks: 'check_command',
  install: 'install_command',
  suite: 'test_command',
};

/** @param {{ commands?: Record<string, string> }} report */
function seenOf(report) {
  const commands = (report && report.commands) || {};
  return Object.entries(STEP_SETTINGS)
    .filter(([step]) => typeof commands[step] === 'string' && commands[step].trim())
    .map(([step, key]) => ({ key, value: commands[step], where: `probe: ${step}` }));
}

const copy = (state) => ({
  ...state,
  settings: { ...(state.settings || {}) },
  checks: { ...(state.checks || {}) },
  differences: { ...(state.differences || {}) },
  adjusted: { ...(state.adjusted || {}) },
});

/**
 * @param {any} state
 * @param {{ key: string, value: any, where: string }[]} seen
 * @param {{ at: string }} options
 */
function compare(state, seen, { at }) {
  // an earlier probe's adjustment stays undoable until the setting changes or is adjusted again
  const next = copy(state);
  const adjusted = [];
  const waiting = [];
  for (const { key, value, where } of seen || []) {
    const said = next.settings[key];
    // an empty command is not an answer the probe checks: the probe ran what it found, which must not become fixed
    if (FACTS.has(key) && (typeof said !== 'string' || !said.trim())) continue;
    if (said === value) {
      next.checks[key] = { at, value };
      delete next.differences[key];
      continue;
    }
    const before = next.differences[key];
    if (before && before.kept && before.seen === value) {
      // kept by the person (keep mine, or an undone adjustment): not asked again while both stay the same
      next.differences[key] = { ...before, where, at };
      delete next.checks[key];
      continue;
    }
    if (FACTS.has(key)) {
      next.settings[key] = value;
      next.adjusted[key] = { said, seen: value, where };
      next.checks[key] = { at, value };
      delete next.differences[key];
      adjusted.push({ key, said, seen: value, where });
    } else {
      next.differences[key] = { seen: value, where, at };
      delete next.checks[key];
      waiting.push({ key, said, seen: value, where });
    }
  }
  return { state: next, adjusted, waiting, same: !adjusted.length && !waiting.length };
}

/** @param {any} state @param {string} key */
function undo(state, key) {
  const done = state.adjusted && state.adjusted[key];
  if (!done) return state;
  const next = copy(state);
  const at = next.checks[key] && next.checks[key].at;
  next.settings[key] = done.said;
  next.differences[key] = { seen: done.seen, where: done.where, at, kept: true };
  delete next.checks[key];
  delete next.adjusted[key];
  return next;
}

/** @param {any} state @param {string} key @param {'seen' | 'mine'} which */
function choose(state, key, which) {
  const difference = state.differences && state.differences[key];
  if (!difference) return state;
  const next = copy(state);
  if (which === 'seen') {
    next.settings[key] = difference.seen;
    next.checks[key] = { at: difference.at, value: difference.seen };
    delete next.differences[key];
  } else {
    next.differences[key] = { ...difference, kept: true };
  }
  return next;
}

/** @param {any} state @param {string} key @param {any} value */
function change(state, key, value) {
  // saving the same value is not a change: it keeps the check and a kept decision
  if (state.settings && state.settings[key] === value) return state;
  const next = copy(state);
  next.settings[key] = value;
  delete next.checks[key];
  delete next.differences[key];
  delete next.adjusted[key];
  return next;
}

/** @param {any} state @param {string} key */
function statusOf(state, key) {
  const difference = state.differences && state.differences[key];
  if (difference) return { status: 'different', at: difference.at };
  const check = state.checks && state.checks[key];
  if (check && state.settings && check.value === state.settings[key]) return { status: 'checked', at: check.at };
  if (CANNOT_SEE.has(key)) return { status: 'cannot_see' };
  return { status: 'unchecked' };
}

module.exports = {
  CANNOT_SEE,
  change,
  choose,
  compare,
  FACTS,
  seenOf,
  statusOf,
  undo,
};
