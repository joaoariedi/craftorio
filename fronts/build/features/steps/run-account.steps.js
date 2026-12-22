// Steps of fronts/build/features/run/chat/run-account.feature (#926): which account each provider of a run used and
// why, a move to another account, and a wait for one, on the Run screen (its Overview and its Activity).
// The accounts, the Accounts v2 flag and the simulated run on them are accounts-v2.steps.js's and distribution.steps.js's
// ("the app is open with Accounts v2 on and these accounts…", "I start a simulated run on the accounts", "the simulated
// run waits for an account"). Locators are roles and data-testid only (skills/ui-conventions).
//
// What the scenarios expect of the UI (NEW: added by #926):
//   run-overview-accounts         the Overview's accounts block, with one run-overview-account per provider the run used
//   run-overview-account          a provider's line, data-provider="<provider id>" (claude, codex, grok). Inside it
//                                 run-overview-account-name (the account of the provider's latest session, leading the
//                                 line: its current name, else the recorded one with "removed" on the line) and
//                                 run-overview-account-reason (why that account was chosen, in words, never the code)
//   run-account-waiting           the "waiting" pill of a wait in progress, on its Activity row (run-waiting-credits,
//                                 existing) and on the provider's Overview line; gone once the agent goes on or the run ends
//   run-account-next-attempt      the wait's next attempt (a time, or "time not known"), on the same row and line
// and the existing run-chat-account-switch (the Activity row of agent.account_switch, data-agent), which names both
// accounts, the reason the new one was chosen and its time, never the provider's own message (the event's `reason`).
//
// The run of the first and third scenarios is written into the scratch workspace as the engine records it (#908, #912):
// workflow.started with accounts_v2, each session snapshot with account, account_id and choice_reason, and an
// agent.account_switch { from, to, from_id, to_id, choice_reason, reason, until } when an agent moves to another account
// of the same provider. It is finished (summary.json, no owner.json), so the accounts can be renamed or removed while it
// is open. The rename and the removal go through the app's service as another window would (window.api, which sends
// accounts:changed to every window), so the Run screen stays open: it must follow the change without being opened again.

const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { openRunPanel, runTabRow, runScreenStatus } = require('../../../../features/support/run-screen');
const { Given, When, Then } = require('../../../../features/steps/fixtures');

const LOAD_TIMEOUT = 30000;
const MIN = 6e4;
const WORKFLOW = 'ai-development-local-hero';
const visibleTestId = (page, id) => page.getByTestId(id).filter({ visible: true });
const accountId = (name) => name.toLowerCase().replace(/\W+/g, '-');
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// the provider's own message when an account hits its usage limit: recorded as the switch's `reason`, never shown
const RAW_LIMIT = "You've hit your usage limit · resets 7pm (Europe/Lisbon) [raw-926]";
// how the scenario says why an account was chosen, and the code the engine records (domains/accounts/choice.js)
const CHOSEN_BECAUSE = {
  'below its switching threshold': 'below-threshold',
  'its quota is not known': 'unknown-quota',
  'the reserve': 'reserve',
  'within its limits': 'within-limits',
  'next in turn': 'next-in-turn',
  'in exclusive use': 'exclusive-use',
};
// how the scenario says why a run waits, and the code of run.waiting_credits' `reason`
const WAITS_BECAUSE = {
  'its usage limit': 'usage-limit',
  'no credits left': 'out-of-credits',
  'the account limit': 'account-limit',
  'no account can be used now': 'none-eligible',
  'no accounts': 'no-accounts',
};
const PROVIDERS = { Claude: 'claude', Codex: 'codex', Grok: 'grok' };

// The Run screen's own words for a reason (run.account_reason.* / run.account_wait.*, #926), never Settings' forecast
// texts: the English copy is read when the step runs, so the wording stays the developer's; each literal part between
// {placeholders} must be on screen.
const EN = path.join(__dirname, '..', '..', '..', '..', 'packages', 'shared', 'i18n', 'en.json');
function copyParts(key) {
  const text = JSON.parse(fs.readFileSync(EN, 'utf8'))[key];
  if (typeof text !== 'string') throw new Error(`en.json has no "${key}"`);
  return text.split(/\{[^}]*\}/).map((s) => s.trim()).filter(Boolean);
}
function reasonParts(phrase) {
  if (CHOSEN_BECAUSE[phrase]) return copyParts(`run.account_reason.${CHOSEN_BECAUSE[phrase]}`);
  if (WAITS_BECAUSE[phrase]) return copyParts(`run.account_wait.${WAITS_BECAUSE[phrase]}`);
  throw new Error(`no reason "${phrase}" (known: ${[...Object.keys(CHOSEN_BECAUSE), ...Object.keys(WAITS_BECAUSE)].join(', ')})`);
}
const CODES = new RegExp([...Object.values(CHOSEN_BECAUSE), ...Object.values(WAITS_BECAUSE)].join('|'));
async function expectReason(locator, phrase) {
  for (const part of reasonParts(phrase)) await expect(locator).toContainText(part, { ignoreCase: true, timeout: LOAD_TIMEOUT });
  await expect(locator).not.toContainText(CODES);
}

function providerId(label) {
  if (!PROVIDERS[label]) throw new Error(`no provider "${label}" (known: ${Object.keys(PROVIDERS).join(', ')})`);
  return PROVIDERS[label];
}

// the accounts the scenario registered (accounts-v2.steps.js writes them before the app reads them)
function savedAccounts(e2e) {
  return JSON.parse(fs.readFileSync(path.join(e2e.scratch, 'workspace', 'accounts', 'config.json'), 'utf8')).accounts;
}

// ---- the recorded run ------------------------------------------------------------------------------------------

Given('the demo project has a finished run {string} whose agents ran on these accounts, in order, each move after a usage limit:', async ({ e2e }, suffix, table) => {
  const accounts = savedAccounts(e2e);
  const start = Date.now() - 2 * 3600e3;
  const runId = `${new Date(start).toISOString().slice(0, 10).replace(/-/g, '')}-121500-${suffix}`;
  const dir = path.join(e2e.scratch, 'workspace', 'runs', runId);
  const at = (m) => new Date(start + m * MIN).toISOString();
  const task = `A run on several accounts (${suffix})`;
  const rows = table.hashes().map((row) => {
    const code = CHOSEN_BECAUSE[row['chosen because']];
    if (!code) throw new Error(`no reason "${row['chosen because']}" (known: ${Object.keys(CHOSEN_BECAUSE).join(', ')})`);
    const account = accounts.find((a) => a.id === accountId(row.account));
    if (!account) throw new Error(`no account "${row.account}" was registered in this scenario`);
    return { agent: row.agent, account, code };
  });
  const agents = [...new Set(rows.map((r) => r.agent))];
  const events = [{
    ts: at(0), type: 'workflow.started', workflow: WORKFLOW, file: `${WORKFLOW}.yaml`, project_id: e2e.project.id, mock: true, accounts_v2: true,
    inputs: { task }, steps: agents.map((agent) => ({ id: `${agent}_turn`, type: 'agent', agent })),
  }];
  const sessions = [];
  const open = new Map(); // agent → its open session
  let minute = 1;
  for (const [n, { agent, account, code }] of rows.entries()) {
    const step = `${agent}_turn`;
    const before = open.get(agent);
    const session = {
      id: `s${n + 1}-${agent}`, agent, provider: account.provider, model: account.provider === 'claude' ? 'claude-opus-5-5' : 'gpt-6-luna',
      effort: null, parent_id: null, step_id: step, turns: 1, tokens: { input: 1200, output: 3400, cache_read: 0, cache_write: 0 },
      cost_usd: 0, status: 'success', provider_session_id: null, cwd: null, mode: 'ephemeral',
      account: account.name, account_id: account.id, choice_reason: code,
    };
    if (before) {
      // the account hit its usage limit: the session is left, and the same turn goes on in a new one on the next account
      events.push({ ts: at(minute), type: 'session.closed', session_id: before.id, status: 'success', session: before });
      events.push({
        ts: at(minute), type: 'agent.account_switch', agent, step_id: step, provider: account.provider,
        from: before.account, to: account.name, from_id: before.account_id, to_id: account.id,
        choice_reason: code, reason: RAW_LIMIT, until: new Date(Date.now() + 3 * 3600e3).toISOString(),
      });
    } else {
      events.push({ ts: at(minute), type: 'step.started', step_id: step, step_type: 'agent', agent, visit: 1 });
    }
    events.push({ ts: at(minute), type: 'session.opened', session_id: session.id, session: { ...session, status: 'running', turns: 0 } });
    events.push({ ts: at(minute + 5), type: 'session.message_received', session_id: session.id, step_id: step, text: 'Done.', turn: 1, cost_usd: 0, duration_ms: 5 * MIN, session });
    open.set(agent, session);
    sessions.push(session);
    minute += 10;
  }
  for (const [agent, session] of open) {
    events.push({ ts: at(minute), type: 'step.finished', step_id: `${agent}_turn`, duration_ms: 5 * MIN, output: { summary: `${agent} finished.` } });
    events.push({ ts: at(minute), type: 'session.closed', session_id: session.id, status: 'success', session });
  }
  events.push({ ts: at(minute + 1), type: 'workflow.finished', status: 'success' });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${events.map((e, i) => JSON.stringify({ seq: i + 1, run_id: runId, ...e })).join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({
    run_id: runId, workflow: WORKFLOW, project_id: e2e.project.id, mock: true, inputs: { task }, status: 'success',
    started_at: at(0), finished_at: at(minute + 1), duration_ms: (minute + 1) * MIN, sessions,
  }, null, 2));
});

// ---- the Overview's accounts -----------------------------------------------------------------------------------

const accountLine = (page, provider) => visibleTestId(page, 'run-overview-account').and(page.locator(`[data-provider="${providerId(provider)}"]`));

// One line per provider the run used, the account's name leading and the reason in words; `mark` "removed" for an
// account removed since (its recorded name stays)
Then('the run\'s overview lists one account per provider:', async ({ e2e }, table) => {
  const page = e2e.window;
  await openRunPanel(page, 'Overview');
  const block = visibleTestId(page, 'run-overview-accounts');
  const expected = table.hashes();
  await expect(block.getByTestId('run-overview-account')).toHaveCount(expected.length, { timeout: LOAD_TIMEOUT });
  for (const { provider, account, reason, mark = '' } of expected) {
    const line = accountLine(page, provider);
    await expect(line.getByTestId('run-overview-account-name')).toHaveText(new RegExp(`^\\s*${escRe(account)}\\b`), { timeout: LOAD_TIMEOUT });
    await expect(line).toHaveText(new RegExp(`^\\s*${escRe(account)}`));
    await expectReason(line.getByTestId('run-overview-account-reason'), reason);
    const removed = new RegExp(copyParts('run.account_removed').map(escRe).join('[\\s\\S]*'), 'i');
    if (mark === 'removed') await expect(line).toContainText(removed);
    else await expect(line).not.toContainText(removed);
  }
});

// ---- the Activity row of a move to another account -------------------------------------------------------------

Then('the Activity shows that {string} moved from {string} to {string}, with its time and the reason {string}, never the provider\'s own message', async ({ e2e }, agent, from, to, reason) => {
  const page = e2e.window;
  await openRunPanel(page, 'Activity');
  const row = visibleTestId(page, 'run-chat-account-switch').and(page.locator(`[data-agent="${agent}"]`)).first();
  await expect(row).toBeVisible({ timeout: LOAD_TIMEOUT });
  // both accounts, the one left first
  await expect(row).toContainText(new RegExp(`${escRe(from)}[\\s\\S]*${escRe(to)}`), { timeout: LOAD_TIMEOUT });
  await expectReason(row, reason);
  await expect(row).toContainText(/\d{1,2}:\d{2}/);
  await expect(row).not.toContainText(RAW_LIMIT);
  await expect(row).not.toContainText(/resets 7pm|raw-926/);
  await expect(page.getByText(RAW_LIMIT).filter({ visible: true })).toHaveCount(0);
});

// ---- the rename and the removal, from another window -----------------------------------------------------------

When(/^another window (renames|removes) the account "([^"]+)"(?: to "([^"]+)")?$/, async ({ e2e }, action, name, newName) => {
  if (action === 'renames') expect(newName, 'the new name').toBeTruthy();
  const answer = await e2e.window.evaluate(async ({ id, renamed }) => {
    try {
      const { revision } = await window.api.listAccounts();
      return renamed ? await window.api.renameAccount(revision, id, renamed) : await window.api.removeAccount(revision, id);
    } catch (e) { return { thrown: String(e?.message || e) }; }
  }, { id: accountId(name), renamed: action === 'renames' ? newName : null });
  expect(answer, `window.api.${action === 'renames' ? 'renameAccount' : 'removeAccount'}`).toMatchObject({ ok: true });
});

// ---- a wait for an account -------------------------------------------------------------------------------------

// The run distribution.steps.js started, shown on the Run screen as the Start panel shows the run it starts
When('I open the simulated run on the Run screen', async ({ e2e }) => {
  const runId = e2e.startedRunId;
  expect(runId, 'a run was started in this scenario').toBeTruthy();
  await e2e.window.evaluate((id) => window.showRun(id, { running: true }), runId);
  await expect(runTabRow(e2e.window)).toBeVisible({ timeout: LOAD_TIMEOUT });
});

// The Activity row of the wait (run-waiting-credits), or the provider's line on the Overview: the reason in words and
// the next attempt, with the "waiting" pill while the wait lasts and without it once the agent goes on or the run ends
Then(/^(the Activity|the run's overview) shows the wait for "([^"]+)" (with|without) the waiting pill, the reason "([^"]+)" and its next attempt$/, async ({ e2e }, where, provider, pill, reason) => {
  const page = e2e.window;
  const activity = where === 'the Activity';
  await openRunPanel(page, activity ? 'Activity' : 'Overview');
  const place = activity
    ? visibleTestId(page, 'run-waiting-credits').filter({ hasText: new RegExp(`\\b${escRe(provider)}\\b`, 'i') }).last()
    : accountLine(page, provider);
  await expect(place).toBeVisible({ timeout: LOAD_TIMEOUT });
  const waiting = place.getByTestId('run-account-waiting');
  if (pill === 'with') await expect(waiting).toHaveText(/waiting/i, { timeout: LOAD_TIMEOUT });
  else await expect(waiting).toHaveCount(0, { timeout: LOAD_TIMEOUT });
  await expectReason(place, reason);
  // a time, or the Run screen's "time not known" (run.account_next_attempt_unknown)
  const unknown = copyParts('run.account_next_attempt_unknown').map(escRe).join('[\\s\\S]*');
  await expect(place.getByTestId('run-account-next-attempt')).toHaveText(new RegExp(`\\d{1,2}:\\d{2}|${unknown}`, 'i'));
});

// The Run screen's Stop; the app's confirm dialog, when it asks, is answered Stop. (oracle.steps.js's "I stop the run"
// needs a gate card in view and always a dialog: a waiting run has neither)
When('I stop the run on the Run screen', async ({ e2e }) => {
  const page = e2e.window;
  await runTabRow(page).getByTestId('run-stop').click({ timeout: LOAD_TIMEOUT });
  const confirm = page.getByTestId('confirm-modal').filter({ visible: true });
  const stopped = runScreenStatus(page).and(page.locator(':not([data-status="running"])'));
  await expect(confirm.or(stopped).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  if (await confirm.count()) await confirm.getByRole('button').filter({ hasNotText: /^\s*Cancel\s*$/ }).click();
  await expect(runScreenStatus(page)).not.toHaveAttribute('data-status', 'running', { timeout: LOAD_TIMEOUT });
});
