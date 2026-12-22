// What the steps of Settings › Agents and accounts share (accounts-v2, distribution and exclusive-use steps, #756 reuse):
//   visibleTestId(page, id)  the visible elements of a data-testid (the hidden tab panels hold the same ids)
//   accountId(name)          the id the seeded accounts get from their name ("Claude API" → "claude-api")
//   accountRow(page, name)   the row of an account in the Accounts tab (accounts-v2-row holding the name)
//   savedConfig(e2e)         the accounts' saved config.json of the scenario's workspace ({} while it is being replaced)

const fs = require('fs');
const path = require('path');

const visibleTestId = (page, id) => page.getByTestId(id).filter({ visible: true });
const accountId = (name) => name.toLowerCase().replace(/\W+/g, '-');
const accountRow = (page, name) => visibleTestId(page, 'accounts-v2-row').filter({ has: page.getByText(name, { exact: true }) });

// the file is replaced while it is saved: an unreadable moment gives {}, and the caller asks again
function savedConfig(e2e) {
  try { return JSON.parse(fs.readFileSync(path.join(e2e.scratch, 'workspace', 'accounts', 'config.json'), 'utf8')); } catch { return {}; }
}

module.exports = { visibleTestId, accountId, accountRow, savedConfig };
