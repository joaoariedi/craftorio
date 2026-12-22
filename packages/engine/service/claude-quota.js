// @ts-check
// Claude Code's get_usage control request only. Never send a user message or request a model turn.
const os = require('node:os');
const { runShim } = require('../domains/machine/shell');
const { resolveCommandAsync, OWN_GROUP, killTree } = require('../engine/providers');
const { simulationOnly } = require('../engine/simulation');

// get_usage uses percent and ISO time. The normal turn event uses fractions and epoch seconds.
function usageEvent(response, now = Date.now()) {
  if (response?.rate_limits_available !== true) return null;
  const unifiedWindows = {};
  for (const key of ['five_hour', 'seven_day']) {
    const w = response.rate_limits?.[key];
    const percent = w?.utilization;
    const end = Date.parse(w?.resets_at);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100 || !Number.isFinite(end) || end <= now) continue;
    unifiedWindows[key] = { utilization: percent / 100, resetsAt: end / 1000 };
  }
  return Object.keys(unifiedWindows).length ? { type: 'rate_limit_event', rate_limit_info: { unifiedWindows } } : null;
}

function readUsage(dir, file) {
  const env = { CLAUDE_CONFIG_DIR: dir, DISABLE_AUTOUPDATER: '1' };
  for (const key of ['HOME', 'PATH', 'LANG', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'Path']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const args = ['-p', '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--setting-sources', '',
    '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'];
  return new Promise((resolve) => {
    const child = runShim(file, args, { cwd: os.tmpdir(), env, windowsHide: true, ...OWN_GROUP });
    let buffer = '', done = false;
    const timer = setTimeout(() => finish(null), 15000);
    function finish(value) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) killTree(child);
      resolve(value);
    }
    const fail = () => finish(null);
    child.on('error', fail).on('close', fail);
    child.stderr.resume();
    child.stdin.on('error', fail);
    child.stdout.setEncoding('utf8').on('error', fail).on('data', chunk => {
      buffer += chunk;
      if (buffer.length > 1024 * 1024) return fail();
      let end;
      while (!done && (end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        const reply = msg?.response;
        if (msg?.type === 'control_response' && reply?.request_id === 'get_usage') {
          finish(reply.subtype === 'success' ? usageEvent(reply.response) : null);
        }
      }
    });
    const request = (subtype, fields = {}) => JSON.stringify({ type: 'control_request', request_id: subtype, request: { subtype, ...fields } });
    child.stdin.end(request('initialize') + '\n' + request('get_usage', { refresh: true, force_refresh: true, include_rate_limits: true }) + '\n');
  });
}

async function readClaudeQuota(dir) {
  if (simulationOnly()) return null;
  const exe = await resolveCommandAsync('claude');
  return exe ? readUsage(dir, exe.file) : null;
}
module.exports = { readClaudeQuota, usageEvent };
