// @ts-check
// The supervisor's read-only tools over the service (#28): workflows, projects, runs, skills, agents,
// usage and analytics, the same data the screens show. The app-wide supervisor chat
// (packages/engine/domains/supervisor/supervisor-chat.js) offers them to its `claude` session through the MCP server
// (packages/engine/domains/supervisor/supervisor-mcp.js → packages/engine/domains/supervisor/supervisor-bridge.js → here). They read the app's data, never the
// repositories' code: no tool takes a free path, every id is reduced to a file name in the workspace.
// Each tool returns text (JSON or a report), clipped to MAX_CHARS.

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const agents = require('../agents/agents');
const analytics = require('../analytics/analytics');
const { fragmentSources } = require('../../engine/run/load');
const projects = require('../project/projects');
const skills = require('../agents/skills');
const supervisor = require('./supervisor');

const MAX_CHARS = 60000;
const clip = (s) => (s.length > MAX_CHARS ? `${s.slice(0, MAX_CHARS)}\n… (clipped: ${s.length - MAX_CHARS} more characters)` : s);
const json = (x) => JSON.stringify(x, null, 1);
// A list as compact JSON that never passes MAX_CHARS and is never cut in the middle (#661): when the whole list is
// too long, it keeps the first items that fit and ends with `{ "clipped": n, "note": … }` saying how many are left out.
function wholeItems(items, what, max = MAX_CHARS) {
  const all = JSON.stringify(items);
  if (all.length <= max) return all;
  const note = (n) => ({ clipped: n, note: `${n} more ${what} left out: the list was too long` });
  let kept = items.length;
  // the sizes add up (a comma between items), so one pass finds how many fit with the note
  let size = 2 + JSON.stringify(note(items.length)).length;
  kept = 0;
  for (const item of items) {
    const next = size + JSON.stringify(item).length + 1;
    if (next > max) break;
    size = next;
    kept += 1;
  }
  return JSON.stringify([...items.slice(0, kept), note(items.length - kept)]);
}
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description) => ({ type: 'string', description });
// Drops what only the UI shows (an input's label, help line and options' labels, an agent's colour) from list_workflows.
const withoutUi = (map, ...fields) => Object.fromEntries(Object.entries(map || {}).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).filter(([f]) => !fields.includes(f)))]));
// Drops a step's empty fields (agents null, goal/loop false, no skills): an absent field reads the same.
// Nor the transitions a mode turns on (#282): the roadmap card draws its pipeline with them, `next` already names where a step goes.
// Nor a station's display_key (#197): the i18n key of its label, `display` already says it.
// Nor a station's display (#166: the dependency steps pushed the list over MAX_CHARS again): the card's label of a
// step the supervisor names by its id, as it already drops the agents' display; read_workflow has it.
// Nor a step's own skills (#421: pr-review.yaml pushed the list over MAX_CHARS again): the description names the
// agents' skills, not the steps'; most are a template adding one skill on a retry; read_workflow has them.
const CARD_ONLY = ['display', 'display_key', 'skills', 'transitions'];
// Nor a step's type when it is the default `agent` (#279: the commit_check step pushed the list over MAX_CHARS again):
// a step with no type reads as an agent step, as the engine reads it.
const isDefault = (k, v) => k === 'type' && v === 'agent';
// Nor a parallel step's `agent` (#287: revert.yaml pushed the list over MAX_CHARS again): the card's label, its
// `agents` joined with ' · ', which the step keeps.
const isCardLabel = (step, k) => k === 'agent' && Array.isArray(step.agents) && step.agents.length > 0;
// Nor an agent's session when it is the default `persistent` (#283: test.yaml pushed the list over MAX_CHARS again):
// an agent with no session reads as persistent, as the engine reads it (packages/engine/engine/run/sessions.js).
// Nor the default ` · web: off` and ` · mcp: none` of its capabilities summary (packages/engine/engine/capabilities.js)
// (#283: deps.yaml and test.yaml together pushed the list over MAX_CHARS again): a summary without them reads as no
// web and no MCP servers.
// Nor the Maven and Gradle wrapper launchers next to mvn and gradle (#287: revert.yaml pushed the list over MAX_CHARS
// again): mvn and gradle already say the agent builds with them; read_workflow has the full allowlist.
// Nor python3 and py next to python, nor npx next to npm (#287: the same, by a few hundred characters more): the
// Python launchers of Linux/macOS and Windows and the runner npm ships; python and npm already say it.
// Nor pnpm and yarn next to npm (#288: the breaking pipeline's steps pushed the list over MAX_CHARS again): the
// package managers Node ships through corepack; npm already says the agent installs JavaScript packages. Nor uv and
// poetry next to pip, for the same reason: pip already says the agent installs Python packages.
const WRAPPER_LAUNCHERS = / (\.\/mvnw|mvnw\.cmd|\.\/gradlew|gradlew\.bat|python3|py|npx|pnpm|yarn|uv|poetry)(?= |$)/g;
const compactCapabilities = (s) => (typeof s === 'string' ? s.replace(' · web: off', '').replace(' · mcp: none', '').replace(WRAPPER_LAUNCHERS, '') : s);
// Nor a capabilities summary an earlier agent of the same workflow already gave (#281: perf.yaml pushed the list over
// MAX_CHARS again, by 4k): the same summary reads `as <agent>`, the same bash allowlist `bash: as <agent>` (the
// toolchain list alone is 160 characters, repeated by most agents of feature, refactor and perf).
const BASH = / bash: ([^·,]+?)(?= ·|$)/;
function dedupeCapabilities(agents) {
  const summaries = new Map();
  const lists = new Map();
  return Object.fromEntries(Object.entries(agents).map(([name, a]) => {
    const s = a.capabilities;
    if (typeof s !== 'string') return [name, a];
    if (summaries.has(s)) return [name, { ...a, capabilities: `as ${summaries.get(s)}` }];
    summaries.set(s, name);
    const list = BASH.exec(s)?.[1];
    if (!list || list === '*') return [name, a];
    if (!lists.has(list)) { lists.set(list, name); return [name, a]; }
    return [name, { ...a, capabilities: s.replace(BASH, ` bash: as ${lists.get(list)}`) }];
  }));
}
// Nor the `tools: ` every summary starts with (#425: refactor.yaml's clean_history step pushed the list over MAX_CHARS
// again): the field is already the capabilities, `read, bash: git` reads the same. After the dedupe, which reads it.
const TOOLS_WORD = /^tools: /;
const withoutToolsWord = (agents) => Object.fromEntries(Object.entries(agents).map(([name, a]) => [name, typeof a.capabilities === 'string' ? { ...a, capabilities: a.capabilities.replace(TOOLS_WORD, '') } : a]));
// Nor its empty skills (#287: revert.yaml pushed the list over MAX_CHARS again): an agent with no skills reads the
// same, as compactStep drops a step's empty fields.
// Nor an agent's provider when its model starts with `<provider>-` (#281): `claude-sonnet-5-5` already names claude.
// Nor when its model is a template whose default does (#288: the breaking pipeline's steps pushed the list over
// MAX_CHARS again): `{{ inputs.developer_model or 'claude-opus-5-5' }}` names claude too.
const namedByModel = (a, f, x) => f === 'provider' && typeof x === 'string' && typeof a.model === 'string' && (a.model.startsWith(`${x}-`) || a.model.includes(` or '${x}-`));
// An agent's or a step's only skill reads as its id, `"skills":"code-review"` (#288: the breaking pipeline's
// migration_notes and breaking_gate steps pushed the list over MAX_CHARS again), as a step's only next does.
const oneSkill = (x) => (Array.isArray(x.skills) && x.skills.length === 1 ? { ...x, skills: x.skills[0] } : x);
// Nor a skills value an earlier agent of the same workflow already gave (#333: write-doc's interview steps pushed the
// list over MAX_CHARS again; its six writers and reviewer repeat one 110-character skill template): it reads
// `as <agent>`, as a repeated capabilities summary does. A skill id has no space, so it never reads as one.
// Nor a model an earlier agent of the same workflow already gave (#421: pr-review.yaml pushed the list over MAX_CHARS
// again; most agents of a workflow share a model or its `{{ inputs.<x>_model or '…' }}` template): `as <agent>` too.
// A model id has no space, so it never reads as one. The provider is dropped before, from the agent's own model.
function dedupeField(agents, field) {
  const seen = new Map();
  return Object.fromEntries(Object.entries(agents).map(([name, a]) => {
    if (a[field] == null) return [name, a];
    const key = JSON.stringify(a[field]);
    if (seen.has(key)) return [name, { ...a, [field]: `as ${seen.get(key)}` }];
    seen.set(key, name);
    return [name, a];
  }));
}
const dedupeSkills = (agents) => dedupeField(dedupeField(agents, 'skills'), 'model');
// Nor the gate-text skill (#598: probe.yaml pushed the list over MAX_CHARS again; 31 bundled agents carry it): it
// shapes how an agent words what a gate shows (#438), not what the agent does; read_workflow has it. Before the empty
// skills are dropped: an agent with only gate-text reads with no skills.
const GATE_TEXT = 'gate-text';
const withoutGateText = (agents) => Object.fromEntries(Object.entries(agents || {}).map(([k, v]) => [k, Array.isArray(v?.skills) ? { ...v, skills: v.skills.filter((s) => s !== GATE_TEXT) } : v]));
const compactAgents = (agents) => dedupeSkills(withoutToolsWord(dedupeCapabilities(Object.fromEntries(Object.entries(agents || {}).map(([k, v]) => [k, oneSkill(Object.fromEntries(Object.entries(v).filter(([f, x]) => !(f === 'session' && x === 'persistent') && !(f === 'skills' && Array.isArray(x) && !x.length) && !namedByModel(v, f, x)).map(([f, x]) => [f, f === 'capabilities' ? compactCapabilities(x) : x])))])))));
// Nor the routes its `next` already lists (#285: ci.yaml and revert.yaml together pushed the list over MAX_CHARS
// again): the roadmap card's station entries (packages/engine/service/areas/workflows.js); a route `next` lacks stays.
const newRoutes = (step) => (Array.isArray(step?.routes) && Array.isArray(step.next) ? { ...step, routes: step.routes.filter((r) => !step.next.includes(r)) } : step);
const compactStep = (s) => {
  const step = newRoutes(s);
  return Object.fromEntries(Object.entries(step || {}).filter(([k, v]) => !CARD_ONLY.includes(k) && !isDefault(k, v) && !isCardLabel(step, k) && v != null && v !== false && !(Array.isArray(v) && !v.length)));
};
// The steps as a map keyed by their id, in the workflow's order (#281: perf.yaml pushed the list over MAX_CHARS
// again): `"<id>":{…}` instead of `{"id":"<id>",…}`, 7 characters per step. A step without an id keeps its index.
// An all-digit key reads `#<key>`: a JavaScript object (and JSON.parse) puts integer-like keys first, out of order.
const stepKey = (id, i) => { const k = id == null ? String(i) : String(id); return /^\d+$/.test(k) ? `#${k}` : k; };
// A human gate's type reads `gate` (#283 and #285 merged pushed the list over MAX_CHARS again: 111 steps of the
// bundled workflows are `human_approval`); read_workflow has the YAML's own word.
const shortType = (step) => (step.type === 'human_approval' ? { ...step, type: 'gate' } : step);
// A step's only next step reads as its id, `"next":"end"` (#303: the documents-repository inputs and sdlc-test's
// push steps pushed the list over MAX_CHARS again): most steps go one way; a step with several keeps the list.
const oneNext = (step) => (Array.isArray(step.next) && step.next.length === 1 ? { ...step, next: step.next[0] } : step);
// Nor a `next` that only names the following step, or `end` after the last one (#303): a step with no `next` goes
// there, as the engine runs it (packages/engine/engine/run/transitions.js, a step with no transitions).
const sequentialNext = (step, following) => (step.next === (following?.id ?? 'end') ? (({ next, ...rest }) => rest)(step) : step);
// Nor a step's type when it is the step's id (#443: refactor.yaml's clean_history (#425) pushed the list over
// MAX_CHARS again; 40 bundled steps, `"secret_scan":{"type":"secret_scan"}`): an agent step always names its agent or
// agents, so a step with neither a type nor an agent is of the type its id names.
// Nor a step's type when its id ends with it (#621: the whole_suite step of four workflows pushed the list over
// MAX_CHARS again): `whole_suite` is a suite, `release_gate` a gate, by the same rule.
const namesType = (type, id) => type === id || String(id).endsWith(`_${type}`);
const typeById = (step, id) => (step.type != null && namesType(step.type, id) ? (({ type, ...rest }) => rest)(step) : step);
// A step's own id in its next reads `self` (#548: refactor.yaml's task_check pushed the list over MAX_CHARS again; 60
// bundled steps retry themselves, `"clean_history":{"next":["clean_history",…]}`). After sequentialNext, which
// compares the ids: a step never goes on to itself as its following step.
const SELF = 'self';
const selfNext = (step, id) => {
  if (id == null || step.next == null) return step;
  const own = (n) => (n === id ? SELF : n);
  return { ...step, next: Array.isArray(step.next) ? step.next.map(own) : own(step.next) };
};
const compactSteps = (steps) => Object.fromEntries((steps || []).map((s, i) => { const { id, ...rest } = sequentialNext(oneNext(oneSkill(shortType(compactStep(s)))), steps[i + 1]); return [stepKey(id, i), typeById(selfNext(rest, id), id)]; }));
// Drops an input's `required: false` and `default: ""` (#277: the issue_type input pushed the list over MAX_CHARS
// again): an absent field reads the same (packages/engine/engine/run/setup.js checks `def.required`).
// Nor its `type: string` (#284: deps.yaml pushed the list over MAX_CHARS again): an input with no type reads as a
// string, as setup.js reads it (it only special-cases run and array).
// Nor its `default: []` and `default: false` (#285: ci.yaml and revert.yaml together pushed the list over MAX_CHARS
// again): like `default: ""`, an empty list or a no reads the same as no default.
const EMPTY_DEFAULT = (x) => x === '' || x === false || (Array.isArray(x) && !x.length);
// Nor a `type` its default already says (#283 and #285 merged pushed the list over MAX_CHARS again): `type: integer`
// with an integer default, `type: boolean` with a boolean one.
const TYPED_BY_DEFAULT = (v, x) => (x === 'integer' && Number.isInteger(v.default)) || (x === 'boolean' && typeof v.default === 'boolean');
const compactInputs = (inputs) => Object.fromEntries(Object.entries(inputs || {}).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).filter(([f, x]) => !(f === 'required' && x === false) && !(f === 'default' && EMPTY_DEFAULT(x)) && !(f === 'type' && (x === 'string' || TYPED_BY_DEFAULT(v, x)))))]));

// Nor an output's `type: string` (#287: revert.yaml pushed the list over MAX_CHARS again): as for the inputs, an
// output with no type reads as a string.
// An output whose only field left is its type reads as that type (#285: ci.yaml pushed the list over MAX_CHARS
// again): { count: 'number' } for { count: { type: 'number' } }.
const compactOutputs = (outputs) => Object.fromEntries(Object.entries(outputs || {}).map(([k, v]) => {
  const kept = Object.fromEntries(Object.entries(v || {}).filter(([f, x]) => !(f === 'type' && x === 'string')));
  const keys = Object.keys(kept);
  return [k, keys.length === 1 && keys[0] === 'type' ? kept.type : kept];
}));

// Drops a tag that repeats the workflow's category or name (#285: ci.yaml and revert.yaml together pushed the list
// over MAX_CHARS again): the item already says it.
// Nor a tag its `mode` input's values already list (#573: the push_after_merge input on eight workflows pushed the
// list over MAX_CHARS again; 15 bundled workflows carry `local` and `remote` tags): `inputs.mode.enum` says it.
const compactTags = (tags, category, name, inputs) => (Array.isArray(tags) ? tags.filter((t) => t !== category && t !== name && !(inputs?.mode?.enum || []).includes(t)) : tags);
// Nor an input an earlier workflow of the list already gave under the same name (#598: probe.yaml pushed the list over
// MAX_CHARS again; git_platform, mode, ci, push_after_merge and language repeat across most bundled workflows): it
// reads `{"as":"<workflow>"}` (that workflow's file without .yaml), only when shorter; an object, as every input is.
// The agents keep their per-workflow dedupe: a skills or capabilities `as <agent>` names an agent of the same workflow.
const stem = (file) => String(file || '').replace(/\.ya?ml$/, '');
const shorter = (value, ref) => (JSON.stringify(ref).length < JSON.stringify(value).length ? ref : value);
// Nor a step an earlier workflow of the list already gave under the same id (#613: release.yaml's waits and gates, #619:
// the E2E suite step on every workflow that changes code, pushed the list over MAX_CHARS again; the code workflows share
// their gates, scans and checks step for step): it reads `{"as":"<workflow>"}` too, only when shorter. After
// compactSteps: what is compared is what the list shows. Only a step with its own `next`: one without it goes on to the
// following step, which the other workflow may not share. `field`: 'inputs' or 'steps'.
const repeats = (field, value) => field !== 'steps' || value.next != null;
function dedupeAcross(list, field) {
  const seen = new Map();
  return list.map((w) => (w[field] ? { ...w, [field]: Object.fromEntries(Object.entries(w[field]).map(([k, v]) => {
    if (!repeats(field, v)) return [k, v];
    const key = `${k}=${JSON.stringify(v)}`;
    if (seen.has(key)) return [k, shorter(v, { as: seen.get(key) })];
    seen.set(key, stem(w.file));
    return [k, v];
  })) } : w));
}
// An empty map reads as absent (undefined: JSON.stringify leaves the field out)
const nonEmpty = (map) => (map && Object.keys(map).length ? map : undefined);

/** The tools over a service ctx (packages/engine/service/index.js): [{ name, description, inputSchema, run(args) }]. */
function supervisorTools(ctx) {
  const ws = () => ctx.ws;
  return [
    {
      name: 'list_workflows',
      description: 'The workflows of the workspace: file, name, description, inputs, agents (provider, model, skills, capabilities) and steps (a next of "self" is the step itself; an input or a step {"as":"<workflow>"} is that earlier workflow\'s same input or step).',
      inputSchema: obj(),
      // The fields the description names, not the screen's extras (builderProblems alone is a fifth of
      // the payload): the whole list must stay under MAX_CHARS, or clip() cuts the JSON mid-string.
      // Compact JSON: the indented list of the bundled workflows alone passed MAX_CHARS.
      // Nor the inputs' labels and agents' colours (#216, #224): they pushed the bundled workflows over MAX_CHARS again.
      // Nor the steps' empty fields (#223: the e2e and heal steps pushed them over again).
      // Nor the inputs' options (#260: release.yaml pushed them over again): the labels of the values `enum` already lists.
      // Nor the roadmap card's pipeline data (#282: the steps' mode transitions pushed them over again; the groups are not picked).
      // Nor the agents' runs_on (#262: the Start drawer's resolved provider/model, already in the agent, pushed them over again).
      // Nor the inputs' descriptions (#340: rust in the language enums pushed them over again): the Start panel's help
      // lines, a quarter of the inputs' payload; read_workflow has them.
      // Nor the inputs' group and show_if (#184: the ci input pushed them over again): how the Start panel lays a
      // field out and when it shows it; read_workflow has them.
      // Nor the outputs' value templates (#159: security.yaml pushed them over again): how the engine fills an
      // output, not what it is (its type and description stay); read_workflow has them.
      // Nor the outputs' descriptions (#282: chore.yaml and style.yaml pushed them over again, by 3.6k): the outputs
      // the tool's description does not name, their type stays; read_workflow has them.
      // Nor the agents' display, max_context and isolated, nor the steps' display_key (#197: sync-fork.yaml pushed
      // them over again): fields the description does not name; read_workflow has them.
      // Nor the inputs' label_key, help_key and options_key (#284: deps.yaml pushed them over again; #283: test.yaml
      // too): the i18n keys of the label, help line and options it already drops; read_workflow has them.
      // Nor the inputs' refuse (#614: tests_where pushed them over again): the start says the reason itself;
      // read_workflow has it.
      // Nor the inputs' project flag (#287: revert.yaml pushed them over again): that Settings › Workflow parameters
      // shows the field per project; the run report has the values a run resolved, read_workflow the flag.
      // Nor a tag that repeats the workflow's name or category (#281: revert.yaml and perf.yaml together pushed them
      // over again): the item already names both. Nor the inputs' main flag (#285: ci.yaml and revert.yaml together
      // pushed them over again): read_workflow has it.
      // Nor an empty outputs map (#438: the gate-text skill on the agents pushed them over again): a workflow with no
      // outputs reads the same without the field.
      // Nor an input (#598) or a step (#613, #619) an earlier workflow already gave: `{"as":"<workflow>"}`.
      run: () => wholeItems(dedupeAcross(dedupeAcross(ctx.listWorkflows().map(({ file, origin, name, version, description, category, tags, inputs, outputs, agents: a, steps }) => (
        { file, origin, name, version, description, category, tags: compactTags(tags, category, name, inputs), inputs: compactInputs(withoutUi(inputs, 'label', 'label_key', 'help_key', 'options', 'options_key', 'description', 'group', 'refuse', 'show_if', 'project', 'main')), outputs: nonEmpty(compactOutputs(withoutUi(outputs, 'value', 'description'))), agents: compactAgents(withoutGateText(withoutUi(a,'color', 'display', 'isolated', 'max_context', 'runs_on'))), steps: compactSteps(steps) })), 'inputs'), 'steps'), 'workflows'),
    },
    {
      name: 'read_workflow',
      description: 'One workflow\'s YAML and how the Builder opens it (full, fixed or readonly).',
      inputSchema: obj({ file: str('The workflow file name, e.g. software-development.yaml') }, ['file']),
      // #434: followed by the fragments its steps include (fragments/<name>.yaml in the app folder,
      // which no other tool reads), so the steps' prompts, schemas and transitions are in the answer
      run: ({ file }) => {
        const name = path.basename(String(file || ''));
        const text = fs.readFileSync(path.join(ws().workflows, name), 'utf8');
        let mode = null;
        try { mode = ctx.loadBuilderWorkflow(name).mode; } catch { /* not drawn by the builder */ }
        let fragments = [];
        try { fragments = fragmentSources(yaml.load(text)); } catch { /* the YAML alone */ }
        const included = fragments.map((f) => `\n\n# fragments/${f.name}.yaml (the bodies of the steps with \`fragment: ${f.name}\`; the step's own keys win)\n\n${f.text}`);
        return `# ${name} (builder mode: ${mode || 'unknown'})\n\n${text}${included.join('')}`;
      },
    },
    {
      name: 'list_projects',
      description: 'The projects: id, name, folder, repository and settings.',
      inputSchema: obj(),
      run: () => json(projects.listProjects(ws().projects)),
    },
    {
      name: 'list_runs',
      description: 'The runs, newest first, with their workflow, status, project and title; the runs in progress with the gates they wait at.',
      inputSchema: obj({
        limit: { type: 'number', description: 'How many runs (default 30)' },
        projectId: str('Only the runs of this project'),
        status: str('Only the runs with this status (e.g. failed, succeeded, interrupted)'),
      }),
      run: async (/** @type {{ limit?: number, projectId?: string, status?: string }} */ { limit, projectId, status } = {}) => {
        let list = (await ctx.listAllRuns()).runs;
        if (projectId) list = list.filter((r) => r.project?.id === projectId);
        if (status) list = list.filter((r) => r.status === status);
        return json({ active: ctx.activeRuns(), runs: list.slice(0, Math.max(1, Math.min(200, Number(limit) || 30))) });
      },
    },
    {
      name: 'run_report',
      description: 'The report of one run: steps, timeline, gates, errors, costs and handoff notes (what the supervisor reads to explain a run).',
      inputSchema: obj({ runId: str('The run id') }, ['runId']),
      run: ({ runId }) => supervisor.runReport(ctx.runFolder(runId), { workflowsDir: ctx.workflowDirs() }),
    },
    {
      name: 'list_skills',
      description: 'The skills of the workspace: id, name and description.',
      inputSchema: obj(),
      run: () => json(skills.listSkills(ws().skills).map((/** @type {Record<string, any>} */ s) => ({ id: s.id, name: s.name, description: s.description, uses: s.uses }))),
    },
    {
      name: 'read_skill',
      description: 'One skill\'s SKILL.md and its files.',
      inputSchema: obj({ id: str('The skill id, e.g. code-review') }, ['id']),
      run: ({ id }) => json(skills.readSkill(ws().skills, path.basename(String(id || '')))),
    },
    {
      name: 'list_agents',
      description: 'The agents (robots): id, name, provider, model, effort, skills and the workflows that use them.',
      inputSchema: obj(),
      // Without the prompts (half of the payload; read_workflow has them) nor the avatars, compact:
      // the bundled workflows' agents passed MAX_CHARS and clip() cut the JSON mid-string.
      run: () => wholeItems(agents.listAgents(ws().agents, { workflowsDir: ws().workflows })
        .map(({ prompt, appearance, ...agent }) => agent), 'agents'),
    },
    {
      name: 'get_usage',
      description: 'Tokens and cost this month per provider, the budgets and the recent runs.',
      inputSchema: obj({ scope: { type: 'string', enum: ['orchestrator', 'machine'], description: 'orchestrator (default): the app\'s runs; machine: every CLI session on this machine' } }),
      run: async (/** @type {{ scope?: string }} */ { scope } = {}) => json(await ctx.usageSnapshot(scope === 'machine' ? 'machine' : 'orchestrator')),
    },
    {
      name: 'get_analytics',
      description: 'The Analytics report of a date range: tokens, cost, sessions, tools and projects.',
      inputSchema: obj({
        from: str('First day, YYYY-MM-DD'),
        to: str('Last day, YYYY-MM-DD'),
        scope: { type: 'string', enum: ['orchestrator', 'machine'] },
      }),
      run: async (/** @type {{ from?: string, to?: string, scope?: string }} */ { from, to, scope } = {}) => analytics.analyticsReport(await ctx.analyticsSnapshot({ from, to, scope })),
    },
  ];
}

/** The MCP view of the tools (tools/list). */
const describeTools = (tools) => tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));

/**
 * Runs one tool: { text, isError } (an error is an answer the model can read, not a failure). A
 * tool may return { text, images: [{ data (base64), mimeType }] }: the images are passed on.
 */
async function callTool(tools, name, args) {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return { text: `Unknown tool: ${name}`, isError: true };
  try {
    const out = await tool.run(args || {});
    if (out && typeof out === 'object' && Array.isArray(out.images)) return { text: clip(String(out.text ?? '')), images: out.images, isError: false };
    return { text: clip(String(out ?? '')), isError: false };
  } catch (e) {
    return { text: e.message || String(e), isError: true };
  }
}

module.exports = {
  callTool,
  describeTools,
  MAX_CHARS,
  supervisorTools,
  wholeItems,
};
