// @ts-check
// #652 Join both (the Documents' conflict screen, fronts/plan/views/docs/docs-conflict.js): the writer proposes ONE
// text of a `##` section with the ideas of both versions (the person's and the one published on the remote), which the
// person edits and approves (docs:resolve-conflict `join`). One fresh read-only turn, no session kept: the prompt
// carries both versions. The writer is write-doc's (the channel passes its writer_provider / writer_model defaults,
// workflows/write-doc.yaml; claude and claude-opus-5-5 when none). Each real turn is recorded in `usageFile`
// (agents-usage.js appendTurn, agent writer) and its cost returned. A turn that fails or answers no text gives the two
// versions one after the other with `error` (the person edits them into one). Simulated (CRAFTORIO_SIMULATION_ONLY):
// no model call, the two versions one after the other, $0.
// #914: with Accounts v2 on the turn is a guarded call (packages/engine/domains/accounts/support-turn.js) on an account of
// the owner's distribution; a refused one gives the two versions with its message as `error`.
// proposeJoin({ conflict: { section, mine: { text }, theirs: { text, author } }, cwd, language, simulated, runTurn,
//   provider, model, usageFile, projectId }) → { text, costUsd, simulated?, error? }; never throws for the turn.
'use strict';

const { supportTurn } = require('@craftorio/engine/domains/accounts/support-turn');
const agentsUsage = require('@craftorio/engine/domains/agents/agents-usage');

const DEFAULT_PROVIDER = 'claude';
const DEFAULT_MODEL = 'claude-opus-5-5';
const TIMEOUT_MS = 5 * 60 * 1000;
const RULES = [
  'You are the writer of this product\'s documents. Two people changed the same section of a document in different',
  'ways: each version is a product decision. Write ONE version of the section that keeps the ideas of both; where',
  'they contradict each other, keep both options side by side and say they need a decision. Keep the section\'s',
  'heading line, its style and its requirement ids. Never run a command, never write a file.',
  'Answer with the section only, in one ```markdown block.',
].join('\n');

// a section's text without its `##` heading line
const body = (text) => String(text || '').replace(/^##[^\n]*\n+/, '').trim();
// the two versions one after the other: the person edits them into one (simulated, or when the turn fails)
const stacked = (c) => `${String(c.mine?.text || '').trim()}\n\n${body(c.theirs?.text)}\n`;

// the last ```markdown (or ```md, or bare ```) block of the answer, else the whole answer
function sectionOf(text) {
  const blocks = [...String(text || '').matchAll(/```(?:markdown|md)?[ \t]*\n([\s\S]*?)```/g)];
  const out = blocks.length ? blocks[blocks.length - 1][1] : String(text || '');
  return out.trim() ? `${out.trim()}\n` : '';
}

// the writer's CLI by id (the shared registry, as workflow-compose.js takes it), read-only as the mockup designer
// (mockup-designer.js modelTurn): Claude's own tool flags, another CLI its read-only capability flags
function writerCli(providerId) {
  const registry = require('@craftorio/shared/providers');
  const id = registry.byId(providerId)?.definition ? providerId : DEFAULT_PROVIDER;
  const provider = registry.byId(id).definition;
  const { readOnlyTurnArgs } = require('@craftorio/engine/engine/capabilities');
  return { id, provider, extraArgs: readOnlyTurnArgs(provider, { claude: id === DEFAULT_PROVIDER }) };
}

/** @param {{ conflict: any, cwd?: string, language?: string, simulated?: boolean, runTurn?: Function|null, provider?: string|null, model?: string|null, usageFile?: string|null, projectId?: string|null }} opts */
async function proposeJoin({ conflict, cwd, language = 'en', simulated = false, runTurn = null, provider = DEFAULT_PROVIDER, model = DEFAULT_MODEL, usageFile = null, projectId = null }) {
  if (simulated) return { text: stacked(conflict), costUsd: 0, simulated: true };
  // an injected runTurn (tests) never reaches a CLI
  if (!runTurn) require('@craftorio/engine/engine/simulation').refuseReal('the writer\'s CLI (Join both)');
  const { render } = require('@craftorio/engine/engine/workflow');
  const cli = writerCli(provider || DEFAULT_PROVIDER);
  const chosen = model || DEFAULT_MODEL;
  const prompt = [
    RULES,
    `Write in the language of the versions (${language}).`,
    `## Your version (the person answering)\n${String(conflict.mine?.text || '')}`,
    `## ${conflict.theirs?.author || 'The other person'}'s version (published)\n${String(conflict.theirs?.text || '')}`,
  ].join('\n\n');
  let res = null;
  try {
    res = await supportTurn({ type: cli.provider.type, model: chosen }, ({ options }) => (runTurn || require('@craftorio/engine/engine/providers').runTurn)({
      provider: cli.provider, model: chosen, providerSessionId: null, prompt, cwd, extraArgs: cli.extraArgs, timeoutMs: TIMEOUT_MS, render,
      hint: { stepId: 'docs-join', visit: 1, agent: 'writer' }, ...options,
    }));
  } catch (e) {
    return { text: stacked(conflict), costUsd: null, error: String(e?.message || e).split('\n')[0] };
  }
  const costUsd = res?.costUsd == null ? null : Number(res.costUsd) || 0;
  if (usageFile) {
    try {
      agentsUsage.appendTurn(usageFile, { agent: 'writer', projectId, provider: cli.id, model: chosen, tokens: res?.usage || {}, costUsd, sessionId: res?.providerSessionId || null, startReason: 'one-shot', extra: { section: conflict.section || null } });
    } catch { /* the usage is not the answer: the joined text still reaches the person */ }
  }
  const text = sectionOf(res?.text);
  if (!text) return { text: stacked(conflict), costUsd, error: 'The writer answered no joined text.' };
  return { text, costUsd };
}

module.exports = {
  proposeJoin,
  stacked,
};
