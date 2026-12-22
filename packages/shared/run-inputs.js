// #735, #785: what a run's inputs take and from where, the one rule of the engine and the screens: the
// run itself (packages/engine/domains/project/project-run-defaults.js), a plan's groups (packages/engine/
// domains/po/po-chosen-inputs.js), the forms and the Product Owner's card (packages/ui-kit/workflow-inputs.js,
// fronts/build/views/backlog/backlog-po-options.js). `project`: the project's run defaults.
// - blank(v): nothing, or a blank string; what an item saved counts as not saved then;
// - fits(def, v): the value is in the input's enum (a `multiple` input: each of its comma-separated
//   values) or a keptOption, compared as text, so a YAML number or boolean and its word are one value;
// - keptOption(def, v): #56: a value the enum no longer offers but `options` still names (an earlier model):
//   never a choice to pick, but what an owner saved as it still fits; not for a `multiple` input;
// - choices(def, v): the enum, and `v` after it when it is such a kept value;
// - sameValue(a, b): one value: a list and its comma-separated text, a boolean and its word;
// - projectValue(k, def, project): the project's value of an input, when it has one the input takes
//   (release.yaml's own names take theirs: unit_command ← test_command, e2e_suite ← e2e_tests);
// - shownDefault(k, def, project): what an input shows with nothing saved or typed: that, else the workflow's;
// - resolveRunInputs({ typed, roadmap, project, workflow }) → { values, sources }: per input of the
//   workflow, what the owner typed > the item's saved inputs > the project's > the workflow's default;
//   `sources[key]` says which one; what the item or the owner set for a key the workflow lacks stays;
// - #267 resolveProjectInputs({ workflow, kind, repository, detected, project, run }) → { values, origins }:
//   per `project: true` input of the workflow, the run's own value > this project's choice
//   (`project.workflowInputs[kind]`, Settings › Workflow parameters, else the run defaults the owner set on the
//   project, `project.runDefaults`, e.g. Advanced's check command) > the repository's (`repository[kind].inputs`,
//   .craftorio/project.yaml `kinds`) > what was detected in its files (`detected`, the run defaults) > the
//   workflow's default; `origins[key]`: run | project | repository | detected | workflow; a value outside the
//   enum is skipped (the next source is); another kind's values never apply, except #573 a project-wide
//   input (`PROJECT_WIDE`, the push after a local merge): only Feature's value (saved, then repository),
//   for every workflow, also one with no kind; savedKind(kind, key): the kind a value is saved under
//   (Feature for a project-wide input, whatever tab shows it); SELF_IMPROVEMENT (#785): the project inputs Skills ›
//   Self-improvement sets instead of Settings › Workflow parameters;
// - chosen(inputs, defs, project): the inputs worth saving on an item: never a blank one, never one equal
//   to what is shown anyway; an input the workflow does not declare stays;
// - toBoolean(k, v), startValue(k, def, v), startNames(defs, given): the start's own rules, which
//   packages/engine/engine/run/setup.js resolveInputs applies: a yes/no's value, a value checked against the
//   input (an enum compared strictly, a `multiple` enum, a boolean; throws the start's words), the given
//   inputs under the names it reads (#630 an old `mode: auto | validated` moved to `validation`, #631 an
//   input given by its `was:` old name);
// - isOn(v): #611: a yes/no value that is on (toBoolean's words), false for anything else, never throws
//   (seed-runs.js's urgent fix and the Start panel's note on its two branches);
// - refusal(k, def, v): #133: what the start would say of the value `v` of input `k` (startValue's
//   words), or null when it takes it; a blank value: null (the start puts the default there);
// - inputErrors(inputs, defs): #133: one such line per given input (after startNames) the workflow
//   declares and would refuse;
// - checksOff(command): #50: that check_command turns the rule checks off (`off`, any case);
// - withAliases(defaults): the defaults with release.yaml's names added, for the run dialog's fields.
// Browser: window.RunInputs; Node: module.exports.
(function (root) {
  // release.yaml names some inputs its own way
  const ALIASES = {
    unit_command: (d) => d.test_command,
    e2e_suite: (d) => (d.e2e_tests == null ? undefined : d.e2e_tests === 'off' ? 'skip' : 'run'),
  };

  // #573: one choice for the whole project: these inputs, saved once (under Feature, where Settings shows
  // them), apply to every workflow that declares them
  const PROJECT_WIDE = [
    'push_after_merge',
  ];
  const PROJECT_WIDE_KIND = 'feature';
  // #785: project inputs set in Skills › Self-improvement (Feature's, beside the automatic retrospectives), not in
  // Settings › Workflow parameters
  const SELF_IMPROVEMENT = [
    'retrospective',
  ];
  // the kind a project parameter is saved under: Feature's for a project-wide one, whatever tab shows it
  const savedKind = (kind, key) => (PROJECT_WIDE.includes(key) ? PROJECT_WIDE_KIND : kind);

  const given = (v) => v !== undefined && v !== null;
  const blank = (v) => !given(v) || (typeof v === 'string' && !v.trim());
  const text = (v) => (Array.isArray(v) ? v.join(',') : String(v ?? ''));
  const sameValue = (a, b) => text(a) === text(b);

  const checksOff = (command) => /^off$/i.test(text(command).trim());

  function fits(def, v) {
    if (!Array.isArray(def?.enum)) return true;
    const known = def.enum.map(String);
    return keptOption(def, v) || (def.multiple ? String(v).split(',') : [v]).every((x) => known.includes(String(x).trim()));
  }

  function keptOption(def, v) {
    if (!Array.isArray(def?.enum) || def.multiple || !def.options || typeof def.options !== 'object') return false;
    return Object.prototype.hasOwnProperty.call(def.options, String(v)) && !def.enum.map(String).includes(String(v));
  }

  const choices = (def, v) => (keptOption(def, v) ? [...def.enum, v] : def.enum);

  function projectValue(k, def, project) {
    const v = Object.prototype.hasOwnProperty.call(project || {}, k) ? project[k] : ALIASES[k]?.(project || {});
    return given(v) && fits(def, v) ? v : undefined;
  }

  const shownDefault = (k, def, project) => projectValue(k, def, project) ?? def?.default;

  /** The run's inputs from the four sources, highest first (see the header). */
  function resolveRunInputs({ typed = {}, roadmap = {}, project = {}, workflow = {} } = {}) {
    const values = {};
    const sources = {};
    for (const [k, def] of Object.entries(workflow?.inputs || {})) {
      const picks = [
        ['typed', typed?.[k]],
        ['roadmap', blank(roadmap?.[k]) ? undefined : roadmap[k]],
        ['project', projectValue(k, def, project)],
        ['workflow', def?.default],
      ];
      const found = picks.find(([, v]) => given(v));
      if (!found) continue;
      values[k] = found[1];
      sources[k] = found[0];
    }
    for (const src of [roadmap, typed]) for (const [k, v] of Object.entries(src || {})) if (!(k in values) && (src === typed ? given(v) : !blank(v))) { values[k] = v; sources[k] = src === typed ? 'typed' : 'roadmap'; }
    return { values, sources };
  }

  const own = (obj, k) => (obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : undefined);
  const taken = (def, v) => (blank(v) || !fits(def, v) ? undefined : v);

  /** #267: the `project: true` inputs of a workflow, their value and its origin (see the header). */
  function resolveProjectInputs({ workflow = {}, kind = null, repository = {}, detected = {}, project = {}, run = {} } = {}) {
    const values = {};
    const origins = {};
    const mine = kind ? own(project?.workflowInputs, kind) : undefined;
    const repo = kind ? own(own(repository, kind), 'inputs') : undefined;
    const shared = own(project?.workflowInputs, PROJECT_WIDE_KIND);
    const sharedRepo = own(own(repository, PROJECT_WIDE_KIND), 'inputs');
    for (const [k, def] of Object.entries(workflow?.inputs || {})) {
      if (def?.project !== true) continue;
      // #573: a project-wide input reads only the value saved under Feature (the project's, then the repository's)
      const wide = PROJECT_WIDE.includes(k);
      const picks = [
        ['run', blank(own(run, k)) ? undefined : run[k]],
        ['project', taken(def, own(wide ? shared : mine, k)) ?? taken(def, own(project?.runDefaults, k))],
        ['repository', taken(def, own(wide ? sharedRepo : repo, k))],
        ['detected', projectValue(k, def, detected)],
        ['workflow', def.default],
      ];
      const found = picks.find(([, v]) => given(v));
      if (!found) continue;
      values[k] = found[1];
      origins[k] = found[0];
    }
    return { values, origins };
  }

  /** The inputs worth saving (see the header). `defs`: the workflow's inputs; `project`: its run defaults, or null. */
  function chosen(inputs, defs = {}, project = null) {
    const out = {};
    for (const [k, v] of Object.entries(inputs || {})) {
      if (blank(v)) continue;
      if (defs?.[k] && sameValue(v, shownDefault(k, defs[k], project))) continue;
      out[k] = v;
    }
    return out;
  }

  const TRUE_WORDS = ['true', 'yes', 'on', '1'];
  const FALSE_WORDS = ['false', 'no', 'off', '0', ''];

  /** A `type: boolean` input's value: true/false, or their text; anything else throws the start's words, naming the value (#508). */
  function toBoolean(key, v) {
    if (typeof v === 'boolean') return v;
    const s = String(v).trim().toLowerCase();
    if (TRUE_WORDS.includes(s)) return true;
    if (FALSE_WORDS.includes(s)) return false;
    throw new Error(`Input "${key}" must be true or false, got "${String(v)}"`);
  }

  /** #611: a yes/no value that is on; anything else (off, blank, unknown): false. */
  const isOn = (v) => v === true || (typeof v === 'string' && TRUE_WORDS.includes(v.trim().toLowerCase()));

  /** What a run's start makes of value `v` of input `k` (a yes/no, a `multiple` enum, an enum), or throws its words. */
  function startValue(k, def, v) {
    if (def.type === 'boolean' && v !== undefined) v = toBoolean(k, v);
    // `multiple: true` (#340, e.g. language "js,rust"): one or more enum values, comma-separated, main one first
    if (def.enum && def.multiple && v !== undefined) {
      const items = [...new Set(String(v).split(',').map((x) => x.trim()).filter(Boolean))];
      if (!items.length || items.some((x) => !def.enum.includes(x))) throw new Error(`Input "${k}" must be one or more of ${def.enum.join(', ')}, comma-separated`);
      return items.join(',');
    }
    if (def.enum && v !== undefined && !def.enum.includes(v) && !keptOption(def, v)) throw new Error(`Input "${k}" must be one of ${def.enum.join(', ')}`);
    return v;
  }

  // window.DefaultWorkflow in the browser (loaded before what calls startNames there)
  const defaultWorkflow = () => (typeof module === 'object' && module.exports ? require('./default-workflow') : root.DefaultWorkflow);

  /** The given inputs under the names the start reads (see the header). */
  function startNames(defs, given) {
    let out = given || {};
    // #630: a workflow with `validation` (feature) reads an old `mode: auto | validated` as it
    if (defs?.validation && !defs.mode?.enum?.includes(out.mode)) out = defaultWorkflow().oldValidation(out);
    for (const [k, def] of Object.entries(defs || {})) {
      if (!def?.was || !(def.was in out) || (out[k] !== undefined && out[k] !== '')) continue;
      // #631: `was: <old name>`, the input's name before a rename
      const { [def.was]: old, ...rest } = out;
      out = { ...(defs[def.was] ? out : rest), [k]: old };
    }
    return out;
  }

  /** What a run's start would refuse of this value, or null (see the header). */
  function refusal(k, def, v) {
    if (blank(v) || !def) return null;
    try { startValue(k, def, v); return null; } catch (e) { return e.message; }
  }

  /** The refusals of the given inputs the workflow declares, under the start's names (see the header). */
  const inputErrors = (inputs, defs) => Object.entries(startNames(defs, inputs)).map(([k, v]) => refusal(k, defs?.[k], v)).filter(Boolean);

  function withAliases(defaults) {
    if (!defaults) return defaults;
    const out = { ...defaults };
    for (const [k, of] of Object.entries(ALIASES)) if (!(k in out) && of(out) !== undefined) out[k] = of(out);
    return out;
  }

  const api = {
    blank,
    checksOff,
    choices,
    chosen,
    fits,
    inputErrors,
    isOn,
    keptOption,
    projectValue,
    refusal,
    resolveProjectInputs,
    resolveRunInputs,
    sameValue,
    savedKind,
    SELF_IMPROVEMENT,
    shownDefault,
    startNames,
    startValue,
    toBoolean,
    withAliases,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RunInputs = api;
})(typeof window !== 'undefined' ? window : globalThis);
