// @ts-check
// Read the subscription of the selected CLI profile without opening a model turn.
const { runShim } = require('../domains/machine/shell');
const { resolveCommandAsync, OWN_GROUP, killTree } = require('../engine/providers');
const { simulationOnly } = require('../engine/simulation');

function planOf(result, now = Date.now()) {
  const limits = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits;
  if (!limits || (limits.limitId && limits.limitId !== 'codex')) return null;
  const windows = [];
  for (const w of [limits.primary, limits.secondary]) {
    if (![300, 10080].includes(w?.windowDurationMins) || !Number.isFinite(w.usedPercent)
      || w.usedPercent < 0 || w.usedPercent > 100 || !Number.isInteger(w.resetsAt)
      || w.resetsAt * 1000 <= now || w.resetsAt > 8640000000000) continue;
    windows.push({ windowMinutes: w.windowDurationMins, usedPercent: w.usedPercent, resetsAt: new Date(w.resetsAt * 1000).toISOString() });
  }
  if (!windows.length) return null;
  return { windows, updatedAt: new Date(now).toISOString() };
}

async function readQuota(dir) {
  if (simulationOnly()) return null;
  const exe = await resolveCommandAsync('codex');
  if (!exe) return null;
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, CODEX_HOME: dir };
  delete env.CODEX_API_KEY;
  delete env.OPENAI_API_KEY;
  return new Promise((resolve) => {
    const child = runShim(exe.file, ['app-server'], { cwd: dir, env, windowsHide: true, ...OWN_GROUP });
    let buffer = '', done = false, ready = false;
    const timer = setTimeout(() => finish(null), 10000);
    function finish(value) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdin.end();
      if (child.exitCode === null && child.signalCode === null) killTree(child);
      resolve(value);
    }
    const fail = () => finish(null);
    child.on('error', fail).on('close', fail);
    child.stdin.on('error', fail);
    child.stderr.resume();
    const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');
    child.stdout.setEncoding('utf8').on('error', fail).on('data', (chunk) => {
      buffer += chunk;
      if (buffer.length > 512 * 1024) return fail();
      let end;
      while (!done && (end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg?.method || !msg) continue;
        if (!ready && msg.id === 1) {
          if (!msg.result) return fail();
          ready = true;
          send({ method: 'initialized' });
          send({ id: 2, method: 'account/rateLimits/read' });
        } else if (ready && msg.id === 2) finish(planOf(msg.result));
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'craftorio', version: '1' } } });
  });
}

module.exports = { planOf, readQuota };
