// @ts-check
// Refresh only subscription profiles. Never substitute workspace spending for provider quota.
const { readConfig } = require('../domains/accounts/store');
const {
  recordClaudeEvent,
  recordCodexPlan,
  recordSignIn,
} = require('../domains/accounts/readings');
const { readClaudeQuota } = require('./claude-quota');
const { readQuota } = require('./codex-quota');

// Do not delay accounts:list or probe on every accounts:changed notification.
function quotaRefresh(providerId, probe, save) {
  const recent = new Map();
  return async (ws, accounts, defaultDir, changed) => {
    for (const { id, dir, type, provider, paused } of accounts) {
      if (provider !== providerId || type === 'api' || paused) continue;
      const folder = dir || defaultDir;
      const key = JSON.stringify([ws.root, id, folder]);
      if (recent.get(key) > Date.now()) continue;
      recent.set(key, Date.now() + 60000);
      try {
        const plan = await probe(folder);
        if (!plan) continue;
        const current = readConfig(ws).accounts.find((a) => a.id === id);
        if (!current || current.paused || current.type === 'api' || current.provider !== provider || current.dir !== dir) continue;
        await save(ws, id, plan);
        changed();
      } catch { /* Retain the last reading when the CLI or workspace is unavailable. */ }
    }
  };
}

const codexRefresh = (probe = readQuota) => quotaRefresh('codex', probe,
  (ws, accountId, plan) => recordCodexPlan(ws, { accountId, plan, partial: true }));
// An absent quota is not a failed login. Only an explicit negative from the CLI changes the status.
const claudeRefresh = (probe = readClaudeQuota, login = require('./claude-console').readLogin) => quotaRefresh('claude', async dir => {
  const event = await probe(dir);
  if (event) return { event };
  const now = Date.now();
  return await login(dir) === 'signed-out' ? { signedOut: true, now } : null;
}, (ws, accountId, result) => result.signedOut
  ? recordSignIn(ws, { accountId, status: { signedIn: false }, now: result.now })
  : recordClaudeEvent(ws, { accountId, event: result.event }));
module.exports = { codexRefresh, claudeRefresh };
