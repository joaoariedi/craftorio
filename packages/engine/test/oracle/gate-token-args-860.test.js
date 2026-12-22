// #860: the Oracle's gate analysis failed on every gate with "Claude's response exceeded the 204 output
// token maximum": gateTokenArgs split gateMaxTokens (1024) by the 5 turns and Claude Code caps EACH response.
const test = require('node:test');
const assert = require('node:assert');
const { gateTokenArgs } = require('../../domains/oracle/oracle-args');

const envOf = (args) => JSON.parse(args[args.indexOf('--settings') + 1]).env;
const turnsOf = (args) => args[args.indexOf('--max-turns') + 1];

test('#860 the default gate budget gives each response at least 1024 tokens, not 204', () => {
  const args = gateTokenArgs([], 1024);
  assert.equal(envOf(args).CLAUDE_CODE_MAX_OUTPUT_TOKENS, '1024');
  assert.equal(turnsOf(args), '5');
});

test('#860 a small budget never caps a response below 1024 tokens', () => {
  assert.equal(envOf(gateTokenArgs([], 300)).CLAUDE_CODE_MAX_OUTPUT_TOKENS, '1024');
});

test('#860 a larger budget lets each response use it, the turns stay limited', () => {
  const args = gateTokenArgs([], 4000);
  assert.equal(envOf(args).CLAUDE_CODE_MAX_OUTPUT_TOKENS, '4000');
  assert.equal(turnsOf(args), '5');
});

test('#860 settings already passed keep their other env values', () => {
  const args = gateTokenArgs(['--settings', JSON.stringify({ env: { KEEP: '1' } })], 1024);
  assert.deepEqual(envOf(args), { KEEP: '1', CLAUDE_CODE_MAX_OUTPUT_TOKENS: '1024' });
});
