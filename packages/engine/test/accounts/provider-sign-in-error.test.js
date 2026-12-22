// #900 (acceptance tests, written before the code): an expired or missing sign-in of a provider's CLI
// is told apart from a usage limit and from credits that ran out.
//
// Interface assumed (the issue leaves the name open):
// - `isSignInError(type, message)` exported by packages/engine/engine/provider-limits.js, next to
//   isQuotaError: `type` a provider type (claude-code | codex-cli | grok-cli), `message` an Error or
//   its message; true when that CLI says its session expired or nobody is signed in.
//
// The messages are samples, with no account name, e-mail or credential. Grok's are assumed until the
// check by hand records the real ones. The file sits in `accounts`, the module that owns
// provider-limits.js.
const test = require('node:test');
const assert = require('node:assert/strict');

// loaded inside each test: the export does not exist before the change
const load = () => {
  const limits = require('../../engine/provider-limits');
  assert.equal(typeof limits.isSignInError, 'function', 'provider-limits.js exports isSignInError');
  return limits;
};

// what each message is classified as, in one line per message: a failure names the wrong ones
const classify = ({ isSignInError, isQuotaError, isCreditsOut }, type, message) =>
  [isSignInError(type, message) && 'sign-in', isQuotaError(type, message) && 'quota', isCreditsOut(message) && 'credits'].filter(Boolean).join('+') || 'other';

function checkAll(type, expected) {
  const limits = load();
  const got = expected.map(([, message]) => [classify(limits, type, message), message]);
  assert.deepEqual(got, expected);
}

test('#900 Claude: an expired session is a sign-in error, not a usage limit nor credits that ran out', () => {
  checkAll('claude-code', [
    ['sign-in', 'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired. Please obtain a new token or refresh your existing token."}} · Please run /login'],
    ['sign-in', 'Not logged in · Please run /login'],
    ['quota', 'Claude AI usage limit reached|1760227200'],
    ['quota', "You've hit your 5-hour limit · resets 5:40pm"],
    ['quota+credits', 'Credit balance is too low'],
    ['other', 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}'],
    ['other', 'Timed out after 1800s'],
  ]);
});

test('#900 Codex: an expired session is a sign-in error, not a usage limit nor credits that ran out', () => {
  checkAll('codex-cli', [
    ['sign-in', 'Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.'],
    ['sign-in', 'unexpected status 401 Unauthorized: Missing bearer or basic authentication in header'],
    ['quota', "You've hit your usage limit. Upgrade to Plus to continue using Codex (https://openai.com/chatgpt/pricing), or try again at 3:15 PM."],
    ['quota+credits', 'You exceeded your current quota, please check your plan and billing details.'],
    ['other', 'invalid_request: the model gpt-x does not exist'],
  ]);
});

// a failed turn's error carries the tail of the CLI's stderr after the CLI's own message (#860)
test('#900 Codex: a usage limit stays only a usage limit when an MCP server\'s 401 is in the stderr tail', () => {
  checkAll('codex-cli', [
    ['quota', "You've hit your usage limit. Upgrade to Plus to continue using Codex (https://openai.com/chatgpt/pricing), or try again at 3:15 PM.\n\nstderr: ERROR rmcp::transport::worker: worker quit with fatal error: unexpected server response: HTTP 401 Unauthorized"],
  ]);
});

test('#900 Grok: an expired session is a sign-in error, not a usage limit nor credits that ran out', () => {
  checkAll('grok-cli', [
    ['sign-in', 'Your session has expired. Run `grok login` to sign in again.'],
    ['sign-in', 'You are not logged in. Run `grok login` to sign in.'],
    ['quota', "You've reached your free Grok Build usage limit"],
    ['quota+credits', 'Your team has either used all available credits or reached its monthly spending limit. To continue making API requests, please purchase more credits or raise your spending limit.'],
    ['other', 'Process exited with code 1'],
  ]);
});

test('#900 isSignInError reads an Error like its message, and no message is no sign-in error', () => {
  const { isSignInError } = load();
  assert.equal(isSignInError('claude-code', new Error('Not logged in · Please run /login')), true);
  for (const empty of [null, undefined, '']) assert.equal(isSignInError('claude-code', empty), false, String(empty));
});
