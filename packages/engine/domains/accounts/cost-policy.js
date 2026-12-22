// @ts-check
// An API call can be metered by the CLI or by token rates. If a CLI misses a cost,
// the ledger keeps the hold across restarts until a balance correction or a price.
// Approval covers only the next call and never changes the account's limits or order.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { byId } = require('@craftorio/shared/providers');
const { priceOf, tokensCost } = require('@craftorio/shared/session-cost');
const { writeJsonSafe } = require('../workspace-files/atomic-state');
const { readSettings } = require('../workspace-files/settings');
const { readLedger } = require('./ledger');
const { readConfig, readState } = require('./store');

/**
 * @typedef {import('./store').Workspace} Workspace
 * @typedef {import('./store').Account} Account
 */

function permitFile(/** @type {Workspace} */ ws, /** @type {Account} */ account, /** @type {string} */ model) {
  const key = crypto.createHash('sha256').update(JSON.stringify([account.id, account.provider, model])).digest('hex');
  return path.join(ws.root, 'accounts', 'permit-' + key + '.json');
}

function approveOnce(/** @type {Workspace} */ ws, /** @type {Account} */ account, /** @type {string} */ model, /** @type {number} */ revision) {
  writeJsonSafe(permitFile(ws, account, model), { revision, expires: Date.now() + 10 * 60_000 });
}

// unlink is atomic across engine processes. Listing and forecasting only peek.
function permitted(/** @type {Workspace} */ ws, /** @type {string} */ file, /** @type {boolean} */ consume) {
  if (!fs.existsSync(file)) return false;
  try {
    const permit = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (permit.revision !== readConfig(ws).revision || !Number.isFinite(permit.expires) || permit.expires <= Date.now()) return false;
    if (consume) fs.unlinkSync(file);
    return true;
  } catch { return false; }
}

function costPolicy(/** @type {Workspace} */ ws, /** @type {Account} */ account) {
  const prices = readSettings(ws).prices;
  const provider = byId(account.provider);
  const reports = provider?.costReported === true;
  const since = readState(ws).accounts[account.id]?.balance?.updatedAt;
  const missing = new Set(readLedger(ws).lines.filter((line) => line.accountId === account.id &&
    line.source === 'unknown' && (!since || Date.parse(line.time) >= Date.parse(since))).map((line) => line.model));

  return (/** @type {string} */ model, consume = false) => {
    const price = priceOf(model, prices);
    if (price && Number.isFinite(tokensCost({ input: 1, output: 1, cache_read: 1 }, price))) return 'priced';
    if (!price && reports && provider?.models?.includes(model) && !missing.has(model)) return 'reported';
    return permitted(ws, permitFile(ws, account, model), consume) ? 'approved' : 'ask';
  };
}

module.exports = { approveOnce, costPolicy };
