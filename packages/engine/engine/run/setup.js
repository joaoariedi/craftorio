// @ts-check
// Run setup (#250, from packages/engine/engine/workflow.js): the inputs with their defaults and types
// (`resolveInputs`, #148 the light path said at the start and given up in `decideAfterStep`, an input's `was:` old name #631, `resolveRunInput` for `type: run`), the project-level run settings whatever the workflow declares (`resolveRunSettings`, #439: auto_merge, #427: pr_footer, #667: resolve_conflicts), the images attached to inputs (#129:
// `checkInputAttachments`, `copyAttachments`, `stepAttachments`), what each agent runs on (`settleAgents`: the one
// order, also for the forecast of first-agent.js, #916), with the per-run agent overrides
// (`applyAgentOverrides`, #262) and the disabled agents (`dropDisabledAgents`), `persona: random`
// (`pickPersonas`) and the agents' names for the screens (`agentNames`, `displayNames` #245).

'use strict';

const fs = require('fs');
const path = require('path');
const { checkAttachments, storeAttachments } = require('../providers');
const { resolveSkill } = require('../../domains/agents/skills');
const { displayName } = require('@craftorio/shared/display-name');
const {
  startNames,
  startValue,
} = require('@craftorio/shared/run-inputs');
const { evalExpr, inputsRead, render } = require('./templates');
const { lightPath } = require('../light-path');
const { changedUiFiles, visualImpact } = require('../project-pages');
const { MACHINE_STEP_TYPES } = require('./load');
const {
  applyCodexFallback,
  resolveAgentTemplates,
} = require('./orchestrator-choice');
const { parsePrEvidence, parsePrFooter } = require('./pr-footer');

// `required_unless: <other input>` (#648, issue's request or spec): one of the two must be given
function checkRequiredUnless(inputs, out) {
  const blank = (v) => v === undefined || v === null || String(v).trim() === '';
  for (const [k, def] of Object.entries(inputs || {})) {
    const other = def.required_unless;
    if (other && blank(out[k]) && blank(out[other])) throw new Error(`Required input not provided: ${k} (or ${other})`);
  }
}

// #614 `refuse: [{ when, reason }]` on an input: a combination of inputs the run does not start with (`when`, an
// expression over the inputs by name, e.g. tests on the CI in Local mode); the start fails with the reason
function checkRefusals(inputs, out) {
  for (const def of Object.values(inputs || {})) {
    for (const r of Array.isArray(def?.refuse) ? def.refuse : []) {
      if (r?.when && evalExpr(String(r.when), out)) throw new Error(r.reason || `Refused inputs: ${r.when}`);
    }
  }
}

// Each input's value as the run gets it, before its checks: what was given, else its default. Also what says
// a run is local before it starts (#805, service/areas/local-push.js localRunTarget).
function inputValues(inputs, raw) {
  // #630 an old `mode: auto | validated`, #631 an input's `was:` old name (an old run's or a saved pipeline's inputs)
  const given = startNames(inputs, raw);
  return Object.fromEntries(Object.entries(inputs).map(([k, def]) => {
    const v = given[k];
    return [k, v === undefined || v === '' ? def.default : v];
  }));
}

const methods = {
  /** @param {string} current */
  async prepareFirstStep(current) {
    await this.renewAccounts(); // #908 a recovered run is in progress again on its accounts (run/accounts.js)
    if (current !== 'end' && current !== 'fail' && !await this.approveSensitivePaths(current)) return 'end';
    await this.setupWorktree();
    const next = this.restoreRunThrowawayCopy(current); // #598: a resumed or recovered probe's copy
    if (await this.startResumed() === 'end') return 'end'; // #691 a resumed run whose change already landed
    if (await this.checkIssueContract?.() === 'stop') return 'end'; // #609 the issue's design is a precondition
    return next;
  },

  resolveInputs(raw) {
    const out = {};
    const values = inputValues(this.wf.inputs || {}, raw);
    for (const [k, def] of Object.entries(this.wf.inputs || {})) {
      let v = values[k];
      if (def.required && (v === undefined || v === '')) throw new Error(`Required input not provided: ${k}`);
      // a yes/no (a boolean, or its text from a form, the CLI or inputs saved before it was one), a
      // `multiple` enum, an enum: the one rule the roadmap and the PO's plan check with (#133, run-inputs)
      v = startValue(k, def, v);
      if (def.type === 'run') v = this.resolveRunInput(k, v);
      // a list typed in a form arrives as text: one item per line or comma
      if (def.type === 'array' && typeof v === 'string') v = v.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
      out[k] = v;
    }
    checkRequiredUnless(this.wf.inputs, out);
    checkRefusals(this.wf.inputs, out);
    // #148: a workflow with a `route` input says at its start which path it takes and why
    if (this.wf.inputs?.route) {
      const atStart = lightPath(out);
      this.lightStart = atStart.light;
      this.lightNotice = { level: 'info', message: atStart.reason };
      this.notices.push(this.lightNotice);
    }
    return out;
  },

  // #439: the project-level settings the start gives with the inputs (`auto_merge`, service/seed-runs.js
  // overlayParams), whatever inputs the workflow declares: resolveInputs keeps only the declared ones, so they
  // are the run's own (`ctx.auto_merge`, read by run/pr-auto-merge.js), recorded in workflow.started `run_settings`
  // (supervisor.js resumeSpec gives them back to a resume or a recovery) → { auto_merge? }
  resolveRunSettings(raw) {
    const out = {};
    const am = raw?.auto_merge;
    if (am && typeof am === 'object' && am.enabled === true) {
      const score = am.require_review_score;
      out.auto_merge = { enabled: true, method: typeof am.method === 'string' && am.method ? am.method : 'squash', ...(typeof score === 'number' && Number.isFinite(score) ? { require_review_score: score } : {}) };
    }
    // #427: the project's PR footer (service/seed-runs.js overlayParams), kept only when it differs from the default
    // (#612: the cost told is a difference too)
    const footer = raw?.pr_footer == null ? null : parsePrFooter(raw.pr_footer);
    if (footer && (!footer.enabled || footer.text || footer.cost)) out.pr_footer = footer;
    // #613: the project's `close_issues_at: release` (delivered issues kept open until the version goes up)
    if (raw?.close_issues_at === 'release') out.close_issues_at = 'release';
    // #616: the project's evidence in the PR/MR body (on | text | off), only when it chose one
    const evidence = parsePrEvidence(raw?.pr_evidence);
    if (evidence) out.pr_evidence = evidence;
    // #667: the project's switch off (run/pr-conflict.js reads `ctx.resolve_conflicts === false`); on is left out
    if (raw?.resolve_conflicts === false) out.resolve_conflicts = false;
    return out;
  },

  // #148: a resumed or recovered run whose earlier change already went back to the full path
  // (`vars.light_path`, restored by seedResume / seedRecovery) says so at its start, not "light path",
  // and records `vars` on that notice's log event: a resume of this run reads it from its own log (lightPathOf).
  restoreLightPath() {
    if (!this.lightStart || this.ctx.vars.light_path !== 'full') return;
    const now = lightPath(this.inputs, this.ctx.vars);
    if (now.light || !this.lightNotice) return;
    this.lightNotice.message = now.reason;
    this.lightNotice.vars = { light_path: 'full' };
  },

  // After each agent step: the test command again (#81), and #148 the light path given up for good when
  // the step's change touches a UI folder or (#576) a file a page loads: `vars.light_path: full`, which the filter reads
  // (recorded on the log event as `vars`, so a recovery's runStateFromEvents and a resume's spec restore it).
  decideAfterStep(stepId, output) {
    this.decideTestCommand(this.ctx.worktree_dir, undefined, stepId);
    if (!this.lightStart || this.ctx.vars.light_path === 'full' || !Array.isArray(output?.files_changed)) return;
    const after = lightPath(this.inputs, this.ctx.vars, output.files_changed, this.ctx.worktree_dir || undefined);
    if (after.light) return;
    const vars = { light_path: 'full' };
    Object.assign(this.ctx.vars, vars);
    this.emitEvent('log', { level: 'info', message: `back to the full path after step ${stepId}: ${after.reason.replace(/^full path: /, '')}`, vars });
  },

  // #576: the UI files of develop's change, read in the worktree, for result.md's "Screen not reviewed". #1100: without
  // screens listed by develop, only those whose change is visual or uncertain: a non-visual one was never due a review
  developUiFiles() {
    const develop = this.ctx.steps?.develop?.output;
    const ui = changedUiFiles(this.ctx.worktree_dir, develop?.files_changed, this.inputs?.ui_folders);
    if (!ui.length || (Array.isArray(develop?.screenshots) && develop.screenshots.length)) return ui;
    const impact = visualImpact(this.ctx.worktree_dir, this.inputs?.base_branch, ui, this.inputs?.ui_folders, { remote: this.worktree?.remote !== false });
    return impact.filter((v) => v.verdict !== 'non-visual').map((v) => v.file);
  },

  // The end of the run's folder: the programs left in it stopped, #576 develop's UI files read while its pages
  // are still there, then the folder removed or kept (run/checkout.js finishWorktree) → those UI files
  async closeWorktree(status) {
    await this.stopWorktreeProcesses('run end');
    const uiFiles = this.developUiFiles();
    await this.finishWorktree(status);
    return uiFiles;
  },

  // The images attached to inputs (constructor's `attachments`): only the workflow's inputs, each
  // image within the limits (checkAttachments), and no more images in all than one turn may carry.
  checkInputAttachments(given) {
    const out = {};
    for (const [k, list] of Object.entries(given)) {
      if (!Array.isArray(list) || !list.length) continue;
      if (!this.wf.inputs?.[k]) throw new Error(`Images are attached to "${k}", which is not an input of this workflow.`);
      out[k] = checkAttachments(list);
    }
    checkAttachments(Object.values(out).flat());
    return out;
  },

  // Copies images into <run_dir>/attachments/<folder>/ (storeAttachments): the run keeps them whatever
  // happens to the originals. Returns [{ name, path }] of the copies.
  copyAttachments(files, folder) {
    return storeAttachments(files, path.join(this.runDir, 'attachments', String(folder).replace(/[^A-Za-z0-9_.-]+/g, '-')));
  },

  storeInputAttachments() {
    for (const [k, files] of Object.entries(this.inputImages)) this.attachments[k] = this.copyAttachments(files, k);
  },

  // The input images a prompt template gets: those of every input it uses ({{ inputs.<name> }}).
  stepAttachments(template) {
    const used = new Set(inputsRead(template));
    return Object.entries(this.attachments).filter(([k]) => used.has(k)).flatMap(([, files]) => files);
  },

  // The provider, model and effort each agent of this run works on, from this.wf and this.inputs: the templates over
  // the inputs, the owner's workspace copy (#554), this run's overrides (#262), without the disabled agents
  settleAgents({ onOrchestrator, ownerCopy, agentOverrides }) {
    resolveAgentTemplates(this.wf, this.inputs, onOrchestrator);
    this.applyOwnerCopy(ownerCopy);
    this.applyAgentOverrides(agentOverrides);
    this.dropDisabledAgents();
    // #111: a Codex model the account does not offer runs on its fallback, noted in the log (any orchestrator);
    // after dropDisabledAgents, so an agent left out of the run gets no note
    for (const message of applyCodexFallback(this.wf)) this.notices.push({ level: 'warn', message });
  },

  // #262: this run's provider / model / effort of an agent (the constructor's agentOverrides), over the
  // workflow's resolved values; this.wf is this run's own copy, so the file and the next runs keep theirs.
  // Names are looked up as own keys only: "__proto__" or "constructor" must not reach Object.prototype.
  applyAgentOverrides(overrides) {
    this.agentOverrides = {};
    for (const [name, o] of Object.entries(overrides || {})) {
      if (!Object.hasOwn(this.wf.agents, name)) throw new Error(`Agent override: the workflow has no agent "${name}".`);
      const a = this.wf.agents[name];
      const clean = {};
      if (o?.provider) {
        if (!Object.hasOwn(this.wf.providers || {}, o.provider)) throw new Error(`Agent override of "${name}": provider "${o.provider}" is not defined in the workflow.`);
        clean.provider = String(o.provider);
      }
      if (o?.model) {
        clean.model = String(o.model).trim();
        if (!clean.model) throw new Error(`Agent override of "${name}": the model must be a model id, not blank.`);
      }
      if (o && 'effort' in o && o.effort !== undefined) clean.effort = o.effort ? String(o.effort) : '';
      const changed = Object.entries(clean).filter(([k, v]) => (a[k] || '') !== v);
      if (!changed.length) continue;
      Object.assign(a, clean);
      this.agentOverrides[name] = Object.fromEntries(changed);
    }
  },

  // #554: the owner's per-agent provider / model / effort of their workspace copy (ownerCopy), over the
  // repository copy's; the providers that copy defines come with them (it ran with them), never over one
  // the workflow defines. Agents the workflow lacks are skipped; this run's choice (#262) goes on top.
  applyOwnerCopy(owner) {
    this.ownerAgents = {};
    const providers = owner?.providers || {};
    for (const [name, o] of Object.entries(owner?.agents || {})) {
      if (!Object.hasOwn(this.wf.agents, name)) continue;
      const p = o?.provider;
      if (p && Object.hasOwn(providers, p) && !Object.hasOwn(this.wf.providers || {}, p)) this.wf.providers = { ...this.wf.providers, [p]: providers[p] };
      Object.assign(this.wf.agents[name], Object.fromEntries(['provider', 'model', 'effort'].filter((k) => o?.[k]).map((k) => [k, String(o[k])])));
      this.ownerAgents[name] = true;
    }
  },

  // `agents.<name>.enabled` (a boolean or a template over the inputs) leaves an agent out of
  // the run, e.g. the contender slots of ai-arena the user did not fill. Fan-out steps run
  // without it (`min_success` is capped at the agents left); a single-agent step can't.
  dropDisabledAgents() {
    const off = (v) => ['', 'false', '0', 'no', 'off', 'none'].includes(String(v).trim().toLowerCase());
    for (const [name, a] of Object.entries(this.wf.agents)) {
      if (a.enabled === undefined) continue;
      const enabled = typeof a.enabled === 'string' ? !off(render(a.enabled, { inputs: this.inputs })) : !!a.enabled;
      if (!enabled) delete this.wf.agents[name];
    }
    for (const s of this.wf.steps) {
      if (MACHINE_STEP_TYPES.includes(s.type)) continue;
      if (!s.agents) {
        if (!this.wf.agents[s.agent]) throw new Error(`Step "${s.id}" uses agent "${s.agent}", which is disabled for this run.`);
        continue;
      }
      s.agents = s.agents.filter((n) => this.wf.agents[n]);
      if (!s.agents.length) throw new Error(`Step "${s.id}": every agent of the fan-out is disabled for this run.`);
      if (s.min_success > s.agents.length) s.min_success = s.agents.length;
    }
  },

  // `persona: random` (the builder's "random agent" desk): the agent becomes one of the user's
  // agents, picked when the run starts; its prompt goes before the agent's own system prompt and its
  // skills are added. A resumed run keeps the previous pick. Recorded as `personas` in
  // workflow.started: { <agent>: { id, name } }.
  pickPersonas(personas, previous) {
    this.personas = {};
    for (const [name, a] of Object.entries(this.wf.agents)) {
      if (a.persona !== 'random') continue;
      const pool = personas.filter((p) => p && p.prompt);
      const p = pool.find((x) => x.id === previous?.[name]?.id) || pool[Math.floor(Math.random() * pool.length)];
      if (!p) {
        this.notices.push({ level: 'warn', message: `${name}: no agent in the Agents menu to pick at random; it runs with its own prompt.` });
        continue;
      }
      a.system_prompt = [p.prompt, a.system_prompt].filter(Boolean).join('\n\n');
      // an agent may list skills that no longer exist (the Agents screen keeps them): left out here
      const found = (p.skills || []).filter((k) => { try { return !!resolveSkill(this.skillsDirs, k); } catch { return false; } });
      const missing = (p.skills || []).filter((k) => !found.includes(k));
      if (missing.length) this.notices.push({ level: 'warn', message: `${name}: skills of "${p.name}" not found, left out: ${missing.join(', ')}.` });
      a.skills = [...new Set([...(a.skills || []), ...found])];
      this.personas[name] = { id: p.id, name: p.name };
      this.notices.push({ level: 'info', message: `${name}: random agent "${p.name}".` });
    }
  },

  // `type: run` inputs name another run by its id (its folder in runs/). Empty or "latest" picks
  // the most recent run of another workflow (so a retrospective that failed is not analyzed by the
  // next one); an id with no run folder is refused before this run starts.
  resolveRunInput(key, value) {
    const runsDir = path.dirname(this.runDir);
    const hasEvents = (id) => fs.existsSync(path.join(runsDir, id, 'events.jsonl'));
    const v = String(value ?? '').trim();
    if (!v || /^(latest|last)$/i.test(v)) {
      const workflowOf = (id) => {
        try {
          const first = fs.readFileSync(path.join(runsDir, id, 'events.jsonl'), 'utf8').split('\n', 1)[0];
          return JSON.parse(first).workflow || null;
        } catch { return null; }
      };
      const ids = fs.existsSync(runsDir) ? fs.readdirSync(runsDir).filter((id) => id !== this.runId && hasEvents(id)).sort().reverse() : [];
      const latest = ids.find((id) => workflowOf(id) !== this.wf.metadata?.name);
      if (!latest) throw new Error(`Input "${key}": there is no run to use as "latest" in ${runsDir}.`);
      return latest;
    }
    const id = path.basename(v);
    if (id !== v || !hasEvents(id)) {
      throw new Error(`Input "${key}": "${v}" is not a run id. Use the id of a run (its folder name in ${runsDir}, shown in the run view) or "latest".`);
    }
    return id;
  },

  // The name of an agent imported from the Agents menu (or picked by `persona: random`), for
  // the UI; an agent written in the YAML has none and shows its key.
  agentNames() {
    const looks = this.wf['x-builder']?.agents || {};
    const names = {};
    for (const k of Object.keys(this.wf.agents)) {
      const name = this.personas[k]?.name || looks[k]?.agent_name;
      if (name) names[k] = String(name);
    }
    return Object.keys(names).length ? names : undefined;
  },

  // #245: what the screens call each agent and step (the YAML's `display`, else the readable id),
  // recorded in workflow.started so a past run keeps its own version's names
  displayNames() {
    const named = (id, x) => (typeof x?.display === 'string' && x.display.trim()) || displayName(id, null, 'en');
    return {
      agents: Object.fromEntries(Object.entries(this.wf.agents).map(([k, a]) => [k, named(k, a)])),
      steps: Object.fromEntries(this.wf.steps.map((s) => [s.id, named(s.id, s)])),
    };
  },

  // #598: where a module's step works (refactor proposals, the probe): the run's project (or the input project_id),
  // its folder (the input repo_path, else project_path) and the workspace (the runs folder's parent); null when unknown
  runPlace() {
    return {
      projectId: this.projectId || this.ctx.inputs?.project_id || null,
      folder: this.ctx.inputs?.repo_path || this.ctx.inputs?.project_path || null,
      wsRoot: path.dirname(path.dirname(this.runDir)),
    };
  },
};

module.exports = {
  inputValues,
  methods,
};
