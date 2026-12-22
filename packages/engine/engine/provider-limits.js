// @ts-check
// A provider's limits read from its CLI's error messages, and the variable that selects an account
// (split from providers.js, which re-exports them): a quota / credit / usage-limit error (#262),
// out of credits with no reset (#584), when a usage limit resets (#312), an expired or missing
// sign-in (#900), and an account's config folder for the CLI process (#312). What differs per CLI
// lives in its adapter (packages/shared/providers/: quotaPattern, quotaReset, signInPattern, configDirEnv).
// CALL_REFUSED is the other kind of limit, the app's own (#909).

'use strict';

const registry = require('@craftorio/shared/providers');

// #909: the code of the error of a call refused before it started, by the general budget or the account's own limits:
// never a provider's usage limit, whatever its message says
const CALL_REFUSED = 'CALL_REFUSED';

// #860: what separates the CLI's own message from the tail of its stderr in a failed turn's error
const STDERR_TAIL = '\n\nstderr: ';

// #262: a provider out of credits or past its usage limit: retrying on it is pointless, the agent
// moves on to the next entry of its fallback chain. The messages every CLI may print, plus the
// CLI's own (`type`: its adapter's quotaPattern, e.g. Claude Code "5-hour limit reached ∙ resets 3pm").
const QUOTA_COMMON = /usage limit|credit balance is too low|insufficient[_ ](?:quota|credits?)|quota exceeded|exceeded your (?:current )?quota|out of credits/i;
/** @param {string} type @param {any} message an Error or its message @returns {boolean} */
function isQuotaError(type, message) {
  const text = String(message?.message ?? message ?? '');
  return QUOTA_COMMON.test(text) || !!registry.byType(type)?.quotaPattern?.test(text);
}

// #584: out of credits (billing), not a usage limit that resets by itself: waiting would not bring
// the provider back, the person has to buy credits or raise the spending limit
const CREDITS_OUT = /credit balance is too low|insufficient[_ ](?:quota|credits?)|exceeded your (?:current )?quota|out of credits|used all available credits|spending limit/i;
/** @param {any} message an Error or its message @returns {boolean} */
const isCreditsOut = (message) => CREDITS_OUT.test(String(message?.message ?? message ?? ''));

// #799: the same for a message whose CLI is not known (a finished run's error names no provider)
const isAnyQuotaError = (message) => registry.list().some((a) => isQuotaError(a.type, message));

// #312: when a CLI's usage limit resets (epoch ms), read from its message by its adapter, or null.
// now: epoch ms or a Date, when the message was read (a clock time is its next occurrence)
/** @param {string} type @param {any} message an Error or its message @param {number | Date} [now] @returns {number | null} */
function quotaResetAt(type, message, now = Date.now()) {
  const text = String(message?.message ?? message ?? '');
  return registry.byType(type)?.quotaReset?.(text, +now) ?? null;
}

// #785: an answer cut by the model's output limit (the adapter's outputLimitPattern): the same
// prompt would be cut again, a shorter answer fits
/** @param {string} type @param {any} message an Error or its message @returns {boolean} */
function isOutputLimitError(type, message) {
  return !!registry.byType(type)?.outputLimitPattern?.test(String(message?.message ?? message ?? ''));
}

// #900: the CLI says its session expired or nobody is signed in (the adapter's signInPattern): neither
// waiting nor buying credits helps, the person has to sign in again. Only the CLI's own message counts:
// the stderr tail after it may hold another service's 401 (an MCP server)
/** @param {string} type @param {any} message an Error or its message @returns {boolean} */
function isSignInError(type, message) {
  const [own] = String(message?.message ?? message ?? '').split(STDERR_TAIL);
  return !!registry.byType(type)?.signInPattern?.test(own);
}

// #312: the CLI process's variable that selects an account ({ name, dir }): its config folder
// through the adapter's configDirEnv; {} for no account or a CLI without one. Never agentEnv (printed
// in prompts and allow rules)
/** @param {string} type @param {{ name?: string, dir?: string | null } | null | undefined} account @returns {Record<string, string>} */
function accountEnv(type, account) {
  const name = registry.byType(type)?.configDirEnv;
  return account?.dir && name ? { [name]: account.dir } : {};
}

module.exports = {
  accountEnv,
  CALL_REFUSED,
  isAnyQuotaError,
  isCreditsOut,
  isOutputLimitError,
  isQuotaError,
  isSignInError,
  quotaResetAt,
  STDERR_TAIL,
};
