// @ts-check
// The first agent of a run that has not started (#916), for the forecast of its account (service/areas/accounts.js).
// firstAgent(start) loads the workflow and settles its agents with the functions the WorkflowRun constructor uses
// (orchestratedWorkflow, resolveInputs, settleAgents), so the provider and the model are the start's. No run is built,
// nothing is written and no CLI starts. It throws where the constructor would: a workflow that does not load, a refused
// input or override.
// - The agent is the one of the first step with an agent, from the entry step on, in the workflow's order; the first one
//   of a fan-out. `skip:`, `agent_when` and the transitions are not evaluated: they depend on what the steps before answer.
// - It answers with what the agent would try, in order: its own provider and model, then its fallback chain (#262) as
//   openAccount takes it (accounts.js). `provider` is the CLI's id in the registry, null when it is no CLI of the app.
// - namedFirstAgent gives its name too (#918: the agents exclusive use holds back).

'use strict';

const path = require('path');
const { startStep } = require('@craftorio/shared/run-progress-model');
const { methods: accountsMethods } = require('./accounts');
const {
  loadWorkflow,
  MACHINE_STEP_TYPES,
} = require('./load');
const { orchestratedWorkflow } = require('./orchestrator-choice');
const { methods: setupMethods } = require('./setup');
const { methods: turnsMethods } = require('./turns');

/**
 * @typedef {{ provider: string | null, model: string }} Choice
 * @typedef {{ file: string, inputs: Record<string, any>, runsDir: string, bundledWorkflow?: boolean, orchestrator?: string,
 *   ownerCopy?: any, agentOverrides?: any, fallbacks?: Record<string, string[]> }} Start the WorkflowRun options of those names
 */

/**
 * @param {Start} start
 * @returns {{ agent: string, choices: Choice[] } | null} null when no step has an agent
 */
function namedFirstAgent({ file, inputs, runsDir, bundledWorkflow, orchestrator, ownerCopy, agentOverrides, fallbacks = {} }) {
  const { wf, inputs: given, onOrchestrator } = orchestratedWorkflow(loadWorkflow(file), inputs, { orchestrator, bundledWorkflow });
  // what those methods read of a run
  const run = Object.assign(Object.create({ ...setupMethods, ...turnsMethods, ...accountsMethods }), {
    wf, notices: [], runId: null, runDir: path.join(runsDir, 'not-started'), providerFallbacks: fallbacks, fallbackAt: new Map(), emitEvent() {},
  });
  run.inputs = run.resolveInputs(given);
  run.settleAgents({ onOrchestrator, ownerCopy, agentOverrides });

  const entry = startStep({ steps: wf.steps, inputs: wf.inputs, values: run.inputs });
  const step = wf.steps.slice(wf.steps.findIndex((/** @type {any} */ s) => s.id === entry))
    .find((/** @type {any} */ s) => !MACHINE_STEP_TYPES.includes(s.type));
  if (!step) return null;

  const name = step.agents?.[0] ?? step.agent;
  const agent = { ...wf.defaults, ...wf.agents[name] }; // as agentTurn reads it
  /** @type {Choice[]} */
  const choices = [];
  for (let next = agent; next; next = run.nextFallback(name, agent)) {
    Object.assign(agent, { provider: next.provider, model: next.model });
    choices.push({ provider: run.accountProvider(agent.provider), model: agent.model });
  }
  return { agent: name, choices };
}

/** @returns {Choice[] | null} what it would try, null when no step has an agent */
const firstAgent = (/** @type {Start} */ start) => namedFirstAgent(start)?.choices ?? null;

module.exports = {
  firstAgent,
  namedFirstAgent,
};
