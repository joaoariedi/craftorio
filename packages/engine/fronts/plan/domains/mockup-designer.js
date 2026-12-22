// The mockup designer's chat turn (#625, D8): ONE agent with a persistent session per screen (project +
// slug), like the Oracle and the supervisor chats (packages/engine/domains/oracle/oracle.js realTurn), not a
// workflow run per message (the mockup-generate run stays for a new screen). The session lives in
// chat/<slug>.session.json ({ sessionId, provider, model, account, lastAt }); idle for FRESH_AFTER_IDLE_MS (55 min, the
// prompt cache's lifetime), with another model or on another provider account (#896), the next turn starts a fresh session whose opening
// prompt carries the mockup-design skill and a handoff note (the chat's last messages). cwd = the
// project's mockup folder; the designer only reads (Read, Glob, Grep; the project's folder added
// read-only) and answers its reply plus the whole new screen in one ```html block
// (MockupModel.parseDesignerReply), which the domain commits (one commit per turn, D10) and lints (D11).
// Each turn's cost goes on the assistant's chat entry (costUsd, Q-8) and in chat/usage.jsonl (agent
// designer, packages/engine/domains/agents/agents-usage.js). Simulated (CRAFTORIO_SIMULATION_ONLY): the
// same session bookkeeping, a marked turn and no model call, $0 (#344: slowed or failed by the E2E hooks).
// designerTurn({ workspace, projectId, slug, payload, projectFolder, provider, model, skillsDirs, simulated, now, runTurn })
//   (#194: provider claude | codex | grok, the turn runs on that CLI; the session records provider and model)
//   → { commit, problems, reply, costUsd, sessionId, startReason, totalUsd }.
// reviewTurn({ workspace, projectId, slug, axe, projectFolder, model, simulated, runTurn }) → { findings, costUsd,
//   model } (#836 Review this screen, on demand: never called by a designer turn).
// #914: with Accounts v2 on, the turns of both are guarded calls (packages/engine/domains/accounts/support-turn.js). The
// designer's conversation stays on its account, whose id the session file keeps (`accountId`, then no `account`), until
// it is removed or not available. A refused turn rejects with CALL_REFUSED, after the owner's message was kept.

const fs = require('fs');
const path = require('path');
const MockupModel = require('@craftorio/shared/mockup-model');
const accounts = require('@craftorio/engine/domains/accounts/support-turn');
const agentsUsage = require('@craftorio/engine/domains/agents/agents-usage');
const mockups = require('./mockups');

const FRESH_AFTER_IDLE_MS = 55 * 60 * 1000;
const TIMEOUT_MS = 10 * 60 * 1000;
// #194 a turn with no model given uses the designer's default (Fable 5.2); the channel passes the screen's own
const DEFAULT_MODEL = MockupModel.DEFAULT_DESIGNER_MODEL;
const RULES = [
  'You are the designer of this project\'s mockups. The current folder is its mockup folder:',
  'kit/ (tokens.css, components.css, kit.json), screens/<slug>/index.html, refs/ (pasted references).',
  'Read what you need; never write a file and never run a command. Follow the kit: its tokens, never raw values.',
  'Answer with a short reply for the owner, then the WHOLE new screen in one ```html block (keep the',
  'data-mid attributes of the elements you keep). No ```html block means the screen does not change.',
].join('\n');

const sessionFile = (dir, slug) => path.join(dir, 'chat', `${slug}.session.json`);
function readSession(dir, slug) {
  try { return JSON.parse(fs.readFileSync(sessionFile(dir, slug), 'utf8')) || {}; } catch { return {}; }
}
function writeSession(dir, slug, st) {
  fs.writeFileSync(sessionFile(dir, slug), `${JSON.stringify(st, null, 2)}\n`);
}

// a fresh session's handoff note: the chat's last messages, oldest first (the current one excluded)
const handoffNote = (history) => accounts.handoffNote(history, (m) => (m.role === 'user' ? 'Owner' : 'Designer'));

function skillBody(skillsDirs) {
  try {
    const { resolveSkill } = require('@craftorio/engine/domains/agents/skills');
    return resolveSkill((skillsDirs || []).filter(Boolean), 'mockup-design').body || '';
  } catch { return ''; }
}

function realRunTurn() {
  return require('@craftorio/engine/engine/providers').runTurn;
}

// #896: the account the turn runs on (its name; null: the CLI's own folder)
function accountOf(providerId) {
  const { PROVIDERS } = require('@craftorio/engine/domains/workflow/workflow-builder');
  return require('@craftorio/engine/engine/providers').turnAccountName((PROVIDERS[providerId] || PROVIDERS.claude).type);
}

// #194 `providerId`: the CLI of the turn (claude, codex, grok: the workflow builder's definitions by id)
// #914 `accountId`: the account the conversation is on; `open(account)`: the turn's { prompt, sessionId, sessionAccount,
// freshPrompt }, once its account is known (null: Settings' accounts, or the CLI's own folder)
async function modelTurn({ dir, model, projectFolder, runTurn, providerId = 'claude', accountId = null, open }) {
  const { PROVIDERS } = require('@craftorio/engine/domains/workflow/workflow-builder');
  const id = PROVIDERS[providerId] ? providerId : 'claude';
  const provider = PROVIDERS[id];
  // an injected runTurn (tests) never reaches a CLI
  if (!runTurn) require('@craftorio/engine/engine/simulation').refuseReal(`the mockup designer's CLI (${id})`);
  const { render } = require('@craftorio/engine/engine/workflow');
  const { readOnlyTurnArgs } = require('@craftorio/engine/engine/capabilities');
  const providers = require('@craftorio/engine/engine/providers');
  const claude = id === 'claude';
  // read-only: Claude's own tool flags; another CLI gets its read-only capability flags
  const repo = claude && projectFolder && fs.existsSync(projectFolder) ? ['--add-dir', projectFolder] : [];
  const extraArgs = readOnlyTurnArgs(provider, { claude, extra: repo });
  return accounts.supportTurn({ type: provider.type, model, accountId }, ({ account, options }) => {
    const { prompt, sessionId = null, sessionAccount = null, freshPrompt } = open(account);
    // #233: a resumed session reports its cumulative cost; the turn costs its own
    if (claude && sessionId) providers.seedClaudeTotal?.(sessionId, agentsUsage.readLines(path.join(dir, 'chat', 'usage.jsonl')).filter((u) => u.sessionId === sessionId).at(-1)?.cumulativeUsd);
    return (runTurn || realRunTurn())({
      provider, model, providerSessionId: sessionId, sessionAccount, freshPrompt, prompt, cwd: dir, extraArgs, timeoutMs: TIMEOUT_MS, render,
      hint: { stepId: 'mockup-designer', visit: 1, agent: 'designer' }, ...options,
    });
  });
}

// the simulated designer: a marked turn, so each message is one commit (D10), no model call
function simulatedTurn({ html, payload, sessionId }) {
  const marked = html.replace(/(<\/body>|$)/i, `<!-- designer: ${payload.message.replace(/--/g, '- -')} -->$1`);
  const reply = `Simulated designer: noted "${payload.message}"${payload.selection.length ? ` for ${payload.selection.map((s) => s.mid).join(', ')}` : ''}.`;
  return { text: `${reply}\n\n\`\`\`html\n${marked}\n\`\`\``, costUsd: 0, usage: {}, providerSessionId: sessionId || `mock-designer-${Date.now().toString(36)}` };
}

// #344 the E2E hooks of a simulated turn (simulation only, engine/simulation.js): it takes
// CRAFTORIO_E2E_DESIGNER_DELAY_MS, and the first CRAFTORIO_E2E_DESIGNER_FAIL turns of the process' life fail
// like a real turn whose answer has no screen (after the owner's entry, before the designer's)
let simulatedTurns = 0;
async function e2eHooks() {
  const sim = require('@craftorio/engine/engine/simulation');
  const ms = sim.e2eDesignerDelayMs();
  if (ms) await new Promise((resolve) => { setTimeout(resolve, ms); });
  simulatedTurns += 1;
  if (simulatedTurns <= sim.e2eDesignerFail()) throw new Error('The simulated designer failed (e2e): the model answered no html');
}

// whether the next turn resumes the saved session `st`, else why a fresh one starts. on: { account } (its name in
// Settings) or, with Accounts v2 on, { accountId } (#914): a session opened with one is not resumed with the other
function sessionPlan(st, { provider, model, on, now }) {
  if (!st.sessionId) return { resume: false, startReason: 'first' };
  if (st.lastAt != null && now - Number(st.lastAt) > FRESH_AFTER_IDLE_MS) return { resume: false, startReason: 'idle' };
  if (st.model !== model || (st.provider || 'claude') !== provider) return { resume: false, startReason: 'model-change' };
  if ((st.account || null) !== (on.account || null) || (st.accountId || null) !== (on.accountId || null)) return { resume: false, startReason: 'account-change' };
  return { resume: true, startReason: null };
}

async function designerTurn({ workspace, projectId, slug, payload, projectFolder = null, provider = 'claude', model = DEFAULT_MODEL, skillsDirs = [], simulated = false, now = Date.now(), runTurn = null }) {
  const dir = mockups.ensureProject(workspace, projectId);
  const history = mockups.readChat(workspace, projectId, slug);
  const st = readSession(dir, slug);
  mockups.appendChat(workspace, projectId, slug, { role: 'user', text: payload.message, payload });
  const message = `## This turn\n${JSON.stringify(payload)}`;
  const freshPrompt = () => [RULES, skillBody(skillsDirs), handoffNote(history), `The screen: screens/${slug}/index.html`, message].filter(Boolean).join('\n\n');
  // the turn's account, as the session file keeps it, and its plan
  let on = st.accountId ? { accountId: st.accountId } : { account: st.account || null };
  let plan = sessionPlan(st, { provider, model, on, now });
  // after the owner's entry: it throws when no account may run the turn
  const open = (account) => {
    on = account ? { accountId: account.id } : { account: accountOf(provider) };
    plan = sessionPlan(st, { provider, model, on, now });
    return { prompt: plan.resume ? message : freshPrompt(), sessionId: plan.resume ? st.sessionId : null, sessionAccount: on.account ?? null, freshPrompt };
  };
  if (simulated) await e2eHooks();
  const res = simulated
    ? simulatedTurn({ html: mockups.screenHtml(workspace, projectId, slug), payload, sessionId: plan.resume ? st.sessionId : null })
    : await modelTurn({ dir, model, projectFolder, runTurn, providerId: provider, accountId: st.accountId, open });
  const { resume, startReason } = plan;
  const sessionId = res.providerSessionId || (resume ? st.sessionId : null);
  writeSession(dir, slug, { sessionId, provider, model, ...on, ...(res.account ? { account: res.account } : {}), lastAt: now });
  const startedBy = res.startedFresh ? 'account-change' : startReason;
  const costUsd = res.costUsd == null ? null : Number(res.costUsd) || 0;
  try {
    agentsUsage.appendTurn(path.join(dir, 'chat', 'usage.jsonl'), { agent: 'designer', projectId, model, tokens: res.usage || {}, costUsd, sessionId, startReason: startedBy, extra: { slug, cumulativeUsd: res.cliTotalCostUsd ?? null } });
  } catch (e) { console.error('Mockup designer: the turn\'s usage was not recorded:', e.message); }
  const { reply, html } = MockupModel.parseDesignerReply(res.text);
  const turn = html ? mockups.saveTurn(workspace, projectId, { slug, html, message: payload.message }) : { commit: null, problems: [] };
  const text = reply || (html ? 'Updated the screen.' : 'No change.');
  mockups.appendChat(workspace, projectId, slug, { role: 'assistant', text, costUsd, sessionId, commit: turn.commit });
  const totalUsd = MockupModel.chatCostUsd(mockups.readChat(workspace, projectId, slug));
  return { ...turn, reply: text, costUsd, sessionId, startReason: startedBy, totalUsd };
}

// #836 Review this screen (D11, on demand only, never on a designer turn): the free findings (kit lint, the
// given axe violations, mockups.reviewScreen) and, real only, ONE fresh read-only Sonnet turn (no session
// kept) that answers more findings (kit conformance, layout) in a ```json block; its cost goes in
// chat/usage.jsonl (agent reviewer). → { findings, costUsd, model }
const REVIEW_RULES = [
  'You review one mockup screen of this project. The current folder is its mockup folder: kit/ (tokens.css,',
  'components.css, kit.json) and screens/<slug>/index.html. Read; never write a file, never run a command.',
  'Check kit conformance (tokens and kit classes, never raw values) and layout (alignment, spacing, overflow,',
  'controls at least 24 x 24 px). Answer ONLY a ```json block: {"findings":[{"kind":"kit"|"layout","rule":"...",',
  '"mid":"<data-mid or empty>","message":"one sentence"}]}. No problem: {"findings":[]}.',
].join('\n');
const REVIEW_KINDS = new Set(['kit', 'axe', 'layout']);

function parseFindings(text) {
  const blocks = [...String(text || '').matchAll(/```json\s*([\s\S]*?)```/g)];
  let doc = null;
  try { doc = JSON.parse(blocks.length ? blocks.at(-1)[1] : String(text || '')); } catch { doc = null; }
  return (Array.isArray(doc?.findings) ? doc.findings : []).filter((f) => f && REVIEW_KINDS.has(f.kind) && f.message).map((f) => ({
    kind: f.kind, rule: String(f.rule || f.kind), ...(f.mid ? { mid: String(f.mid) } : {}), message: String(f.message),
  }));
}

async function reviewTurn({ workspace, projectId, slug, axe = [], projectFolder = null, model = MockupModel.estimateCost('review-screen').model, simulated = false, runTurn = null }) {
  const free = mockups.reviewScreen(workspace, projectId, { slug, axe });
  if (simulated) return { findings: free, costUsd: 0, model: 'simulated' };
  const dir = mockups.ensureProject(workspace, projectId);
  const known = free.length ? `## Already found (do not repeat)\n${JSON.stringify(free)}` : '';
  const prompt = [REVIEW_RULES, `The screen: screens/${slug}/index.html`, known].filter(Boolean).join('\n\n');
  const res = await modelTurn({ dir, model, projectFolder, runTurn, open: () => ({ prompt }) });
  const costUsd = res.costUsd == null ? null : Number(res.costUsd) || 0;
  try {
    agentsUsage.appendTurn(path.join(dir, 'chat', 'usage.jsonl'), { agent: 'reviewer', projectId, model, tokens: res.usage || {}, costUsd, sessionId: res.providerSessionId || null, startReason: 'first', extra: { slug } });
  } catch (e) { console.error('Mockup review: the turn\'s usage was not recorded:', e.message); }
  return { findings: [...free, ...parseFindings(res.text)], costUsd, model };
}

module.exports = {
  designerTurn,
  FRESH_AFTER_IDLE_MS,
  handoffNote,
  reviewTurn,
};
