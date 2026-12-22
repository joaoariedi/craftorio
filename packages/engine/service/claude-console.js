// @ts-check
// Check Console login in the CLI's own account folder. Return no identity or authentication data.
const { execShim } = require('../domains/machine/shell');
const { resolveCommandAsync } = require('../engine/providers');
const { simulationOnly } = require('../engine/simulation');
const os = require('node:os');

function consoleSignedIn(status) {
  return status?.loggedIn === true && status.apiProvider === 'firstParty'
    && status.authMethod !== 'claude.ai' && !!status.authMethod && !status.subscriptionType;
}

// A signed-out CLI may exit 1. A timeout or unreadable response proves nothing.
function loginState(err, output) {
  if (err && (err.killed || err.signal || err.code !== 1)) return null;
  try {
    const status = JSON.parse(output);
    if (status?.loggedIn === false) return 'signed-out';
    if (!err && status?.loggedIn === true) return consoleSignedIn(status) ? 'console' : 'other';
  } catch { /* unavailable */ }
  return null;
}

async function readLogin(dir) {
  if (simulationOnly()) return null;
  const exe = await resolveCommandAsync('claude');
  if (!exe) return null;
  const env = { ...process.env, CLAUDE_CONFIG_DIR: dir };
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_BASE_URL']) delete env[key];
  return new Promise(resolve => {
    execShim(exe.file, ['auth', 'status', '--json'], { env, cwd: os.homedir(), windowsHide: true, timeout: 8000, maxBuffer: 65536 }, (err, out) => {
      resolve(loginState(err, out));
    });
  });
}

async function consoleStatus(dir) {
  return { signedIn: await readLogin(dir) === 'console' };
}

module.exports = {
  consoleSignedIn,
  consoleStatus,
  loginState,
  readLogin,
};
