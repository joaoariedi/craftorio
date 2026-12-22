// Stands in for `claude -p --output-format stream-json` in tests of the account a turn runs on (#896).
// Never calls a model. `--record <file>` (a provider argument): each call appends one JSON line there with
// `configDir`, the config folder the real CLI would sign in from (CLAUDE_CONFIG_DIR, else ~/.claude),
// `resumed`, the session it was asked to resume (null: a new one), `session`, the one it answers in, and what
// it was given (`prompt`, `argv`).
// Like the real CLI, a session is found only in the folder that opened it. A file `limit` in the config
// folder is the usage-limit message the account answers with; a file `cost` there is the session's running
// total in US$ (0 without it, #913).
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const argv = process.argv.slice(2);
const after = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null);

let prompt = '';
process.stdin.on('data', (d) => { prompt += d; });
process.stdin.on('end', () => {
  const resumed = after('--resume');
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const session = resumed || crypto.randomUUID();
  fs.appendFileSync(after('--record'), `${JSON.stringify({ configDir, resumed, session, prompt, argv })}\n`);
  const out = (ev) => process.stdout.write(`${JSON.stringify(ev)}\n`);
  const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const cost = path.join(configDir, 'cost');
  const total = fs.existsSync(cost) ? Number(fs.readFileSync(cost, 'utf8')) : 0;
  const answer = (result) => out({ type: 'result', subtype: 'success', session_id: session, total_cost_usd: total, usage, ...result });
  const known = path.join(configDir, `session-${session}`);
  if (resumed && !fs.existsSync(known)) { answer({ is_error: true, result: `No conversation found with session ID: ${resumed}` }); return; }
  const limit = path.join(configDir, 'limit');
  if (fs.existsSync(limit)) { answer({ is_error: true, result: fs.readFileSync(limit, 'utf8') }); return; }
  fs.writeFileSync(known, '');
  out({ type: 'system', subtype: 'init', session_id: session, model: 'fake' });
  answer({ result: 'done' });
});
