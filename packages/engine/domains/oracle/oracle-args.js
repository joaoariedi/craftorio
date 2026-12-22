// @ts-check
// Claude Code's flags for the Oracle's turns (moved out of oracle.js, #602).
// readOnlyArgs(server): isolated, the Oracle's MCP server only, no built-in tool (a chat or a wake-up turn).
// #602 bareArgs(): no tools or MCP. Import questions with a prepared repository use readOnlyArgs (#722).

const MCP_NAME = 'orchestrator';

/**
 * Claude Code's flags for the Oracle: isolated, its MCP server only, no built-in tool (no file writes, no commands).
 * @param {{ command: string, args: string[], env: Record<string, string> }} server
 */
function readOnlyArgs(server) {
  return [
    ...bareArgs(),
    '--mcp-config', JSON.stringify({ mcpServers: { [MCP_NAME]: server } }),
    '--allowedTools', `mcp__${MCP_NAME}`,
  ];
}

/** #602: Claude Code's flags for a turn with no tool at all (no MCP server, no built-in tool). */
function bareArgs() {
  return require('../../engine/capabilities').bareClaudeArgs().args;
}

/** #714: the gate's tool turns are limited by --max-turns. #860: Claude Code applies
 * CLAUDE_CODE_MAX_OUTPUT_TOKENS to EACH response, so it is never a fraction of the budget
 * (1024 / 5 = 204 failed every analysis): at least GATE_MIN_RESPONSE_TOKENS per response.
 * #1103: the escalation passes its own turn cap (`maxTurns`). */
const GATE_MIN_RESPONSE_TOKENS = 1024;
function gateTokenArgs(args, maxTokens, maxTurns = undefined) {
  const cap = Number(maxTurns);
  const turns = Number.isSafeInteger(cap) && cap > 0 ? cap : Math.min(maxTokens, 5);
  const env = { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(Math.max(GATE_MIN_RESPONSE_TOKENS, Math.floor(maxTokens))) };
  const flags = [...args];
  const settingsAt = flags.indexOf('--settings') + 1;
  if (settingsAt) {
    const settings = JSON.parse(flags[settingsAt]);
    flags[settingsAt] = JSON.stringify({ ...settings, env: { ...settings.env, ...env } });
  } else {
    flags.push('--settings', JSON.stringify({ env }));
  }
  return [...flags, '--max-turns', String(turns)];
}

module.exports = {
  bareArgs,
  gateTokenArgs,
  MCP_NAME,
  readOnlyArgs,
};
