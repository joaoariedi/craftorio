// #791: the kind of work of each issue of a plan (DefaultWorkflow.KINDS, one per issue type since #278), split out
// of product-owner.js (its size cap). kindOf: the model's `issue_kinds` first, else the labels (`bug` a
// fix, `refactor` a refactor), with a one-line reason; a reason of this code (not the model's words) also
// carries its `reasonKey`, the i18n key the drawer shows. kindGroups (normalizeAnswer's groups): a group of
// the model becomes one group per kind (`kind`, `kindReason`, the first; `kindReasons`, each issue's), each
// on that kind's workflow and inputs from the project's `workflowKinds` (the service's
// projects.workflowForKind; the owner's chosen workflow still wins, and a
// kind's input wins over the model's), suggesting no issue of another kind. kindsSection: what a plan
// turn's prompt says of them. The workflows offered are only the project's
// (DefaultWorkflow.projectWorkflows, #790). #133: a model's input the group's workflow would refuse at the
// start is dropped (po-chosen-inputs validGroupInputs) and named in the group's `warnings`. #277: each group's
// `types`, the type proposed for its issues with no `type:*` label (po-issue-type.js groupTypes).
// #278: a kind per issue type: kindOf reads an explicit `type:<t>` label right after the model (then the labels
// above; a native issue type never decides); every kind has its own entry (no longer refactor → Feature); a kind whose
// workflow is not installed runs feature.yaml (revert: fix.yaml) and its group carries `workflowFallback`
// { wanted, reason } (DefaultWorkflow.kindWorkflow), never when the owner chose the workflow.

const DefaultWorkflow = require('@craftorio/shared/default-workflow');
const IssueTypes = require('@craftorio/shared/issue-types');
const RoadmapModel = require('@craftorio/shared/roadmap-model');
const poChosen = require('./po-chosen-inputs');
const poIssueType = require('./po-issue-type');

// #277: a group's `types`, the type proposed for each of its issues with no type:* label (none: no field)
const typesField = (part, opts) => { const types = poIssueType.groupTypes(part, opts); return types.length ? { types } : {}; };

// what a label says of an issue's kind, with the one-line reason the plan shows and its i18n key
const LABEL_KINDS = [
  ['fix', /^bug$/i, 'Label `bug`: the current behaviour is wrong.', 'po.kind.reason_bug'],
  ['refactor', /^refactor(ing)?$/i, 'Label `refactor`: the code changes, not what it does.', 'po.kind.reason_refactor'],
];
// the reasons of this code, the simulated plan's included: a key the model sends is not one of them unless listed
const REASON_KEYS = [
  'po.kind.reason_bug',
  'po.kind.reason_feature',
  'po.kind.reason_model',
  'po.kind.reason_refactor',
  'po.kind.reason_title_refactor',
  'po.kind.reason_type',
];
const labelNames = (issue) => (issue?.labels || []).map((l) => String(l?.name ?? l));
// #278: the kind an issue's type gives it, with its reason (the type in `reasonParams`), or null
function typeKind(type) {
  const kind = DefaultWorkflow.kindOfType(type);
  return kind ? { kind, reason: `Type \`${type}\`: the issue says what kind of change it is.`, reasonKey: 'po.kind.reason_type', reasonParams: { type } } : null;
}

/**
 * The kind of work an issue is (DefaultWorkflow.KINDS) → { kind, reason, reasonKey? }: the model's
 * classification (`given`, a group's `issue_kinds`) when it names a known kind, else the labels (`bug`
 * a fix, `refactor` a refactor), else a feature; the reason is one line.
 */
// #207: `keyOf` names an issue of `given` by its issueKey ("L-<n>" a local issue); normalizeAnswer's resolves a bare number against the backlog
function kindOf(issue, given = [], keyOf = (v) => RoadmapModel.issueKeyOf(v)) {
  const own = issue ? RoadmapModel.issueKey(issue) : null;
  const model = (Array.isArray(given) ? given : []).find((k) => own != null && keyOf(k?.issue) === own && DefaultWorkflow.KINDS.includes(k?.kind));
  if (model) {
    const reason = String(model.reason || '').split('\n')[0].trim();
    if (!reason) return { kind: model.kind, reason: 'Classified by the Product Owner from the issue.', reasonKey: 'po.kind.reason_model' };
    const params = model.reasonParams && typeof model.reasonParams === 'object' ? { reasonParams: model.reasonParams } : {};
    return { kind: model.kind, reason, ...(REASON_KEYS.includes(model.reasonKey) ? { reasonKey: model.reasonKey, ...params } : {}) };
  }
  // #278: an explicit `type:<t>` label first (IssueTypes.labelTypeOf, as the Assign dialog and the item's note);
  // with none, the labels as before #278 (a native issue type does not decide: nothing changes without a type label)
  const typed = typeKind(IssueTypes.labelTypeOf(issue));
  if (typed) return typed;
  for (const [kind, re, reason, reasonKey] of LABEL_KINDS) if (labelNames(issue).some((n) => re.test(n))) return { kind, reason, reasonKey };
  return { kind: 'feature', reason: 'No bug or refactor label: new or changed behaviour.', reasonKey: 'po.kind.reason_feature' };
}

const entryOf = (kind, workflowKinds) => workflowKinds?.[DefaultWorkflow.entryKind(kind)] || null;

// #278: what a kind's group runs when the owner chose nothing: its entry's workflow, else (not installed)
// feature's (revert: fix's) with `fallback` { wanted, reason }; no entry: no file (the group's or the plan's fallback)
function kindFile(kind, workflowKinds, files) {
  if (!entryOf(kind, workflowKinds)) return { file: null, inputs: {}, fallback: null };
  return DefaultWorkflow.kindWorkflow({ workflowKinds }, null, kind, files);
}

// the issues that could join a kind's group: open, not in the model's group, of the same kind, once each
function suggestedOf(g, kind, nums, plan) {
  const { attached, byNumber, isOpen, keyOf } = plan;
  const moved = attached.size ? plan.keep(g.issues).filter((x) => !attached.has(x)).map((issue) => ({ issue, reason: 'Named by the Product Owner for this group.' })) : [];
  const suggested = [];
  for (const s of [...(g.suggested || []), ...moved]) {
    const x = keyOf(s?.issue);
    if (!isOpen(x) || attached.has(x) || nums.includes(x) || suggested.some((y) => y.issue === x)) continue;
    if (kindOf(byNumber.get(x), g.issue_kinds, keyOf).kind !== kind) continue; // never an issue of another kind
    suggested.push({ issue: x, reason: String(s.reason || '') });
  }
  return suggested;
}

// a simulated answer's applied state (#148), for the issues of this part
function simulatedField(g, part, { keep, mock }) {
  const covered = mock && g.simulated ? keep(g.simulated.covered).filter((x) => part.includes(x)) : [];
  if (!covered.length) return {};
  return { simulated: { covered, stage: Number.isInteger(g.simulated.stage) && g.simulated.stage > 0 ? g.simulated.stage : 1 } };
}

// the workflow of a kind's group and its inputs: the kind's only when the group runs on the kind's workflow
function workflowOf(g, kind, plan) {
  const { chosen, chosenInputs, fallback, files, inputsOf, runDefaults, workflowKinds } = plan;
  const { file: own, inputs: ownInputs, fallback: missing } = kindFile(kind, workflowKinds, files);
  const file = chosen || own || (files.includes(g.workflow) ? g.workflow : fallback);
  const defs = inputsOf(file);
  const { inputs: given, dropped } = poChosen.validGroupInputs(g.inputs, defs, file); // #133: what the start would refuse
  const fromKind = file && own === file ? ownInputs : null;
  // #278: the note names the issue type (a feature is `feat`); the owner's choice carries none
  const said = missing && own === file ? { workflowFallback: { ...missing, type: DefaultWorkflow.typeOfKind(kind) } } : {};
  return { workflow: file, inputs: poChosen.groupInputs({ ...given, ...fromKind }, chosenInputs, defs, runDefaults), ...said, dropped };
}

/**
 * A group of the model as one group per kind, in KINDS order; the parts share the stage. `plan`:
 * normalizeAnswer's { attached, byNumber, chosen, chosenInputs, fallback, files, inputsOf, isOpen, keep,
 * mock, runDefaults, sizeOf, workflowKinds }. With a selection, a group keeps only the open attached
 * issues; another one it names becomes a suggestion.
 */
function kindGroups(g, n, plan) {
  const { attached, byNumber, isOpen, keep, keyOf, sizeOf } = plan;
  const named = keep(g.issues);
  const nums = attached.size ? named.filter((x) => attached.has(x) && isOpen(x)) : named;
  const kindsOf = new Map(nums.map((x) => [x, kindOf(byNumber.get(x), g.issue_kinds, keyOf)]));
  const parts = DefaultWorkflow.KINDS.map((kind) => ({ kind, part: nums.filter((x) => kindsOf.get(x).kind === kind) })).filter((p) => p.part.length);
  return parts.map(({ kind, part }) => {
    const suggested = suggestedOf(g, kind, nums, plan);
    const { dropped, ...target } = workflowOf(g, kind, plan);
    // #162: the PO's own estimates of the unlabeled issues; the context warning at the workflow's limit
    const size = sizeOf(part, { estimates: g.complexity_estimates, workflow: target.workflow });
    return {
      name: String(g.name || `Group ${n + 1}`),
      issues: part,
      kind,
      kindReason: part.map((x) => kindsOf.get(x).reason).find(Boolean) || '',
      kindReasons: part.map((x) => { const { kind: _k, ...why } = kindsOf.get(x); return { issue: x, ...why }; }),
      ...typesField(part, { given: g.issue_types, byNumber, keyOf, kindsOf }),
      ...target,
      reason: String(g.reason || ''),
      ...(g.mode_reason ? { modeReason: String(g.mode_reason) } : {}),
      ...poChosen.reasonsField(g.input_reasons),
      files: (g.files || []).map(String).slice(0, 20),
      stage: Number.isInteger(g.stage) && g.stage > 0 ? g.stage : n + 1,
      ...size,
      warnings: [...new Set([...size.warnings, ...(g.warnings || []).map(String), ...dropped])],
      ...(suggested.length ? { suggested } : {}),
      ...simulatedField(g, part, plan),
    };
  });
}

// a plan turn's prompt section on the project's workflow of each kind of issue, and the one-kind-per-group rule
function kindsSection(workflowKinds, planMode) {
  if (!planMode) return '';
  const line = (kind) => {
    const e = workflowKinds?.[kind];
    if (!e?.name) return `- ${kind}: the default workflow`;
    const inputs = Object.entries(e.inputs || {}).map(([k, v]) => `${k}: ${v}`).join(', ');
    return `- ${kind}: ${DefaultWorkflow.label(e.name)}.yaml${inputs ? ` (${inputs})` : ''}`;
  };
  return [
    '## The project\'s workflow of each kind of issue',
    `Classify every issue of a group in \`issue_kinds\` ({ issue, kind, reason }: one of ${DefaultWorkflow.KINDS.map((k) => `\`${k}\``).join(', ')}, the reason one line). A \`type:<t>\` label names the kind (\`type:feat\` is feature), a \`bug\` label suggests fix and a \`refactor\` label suggests refactor, but the issue's content decides when a label is missing or wrong. A group holds issues of one kind only (a Fix and a Feature never share a run; groups of different kinds may share a stage), and runs on that kind's workflow and inputs, which the orchestrator sets from these:`,
    ...DefaultWorkflow.KINDS.map(line),
    poIssueType.PLAN_RULE,
  ].join('\n');
}

module.exports = {
  kindGroups,
  kindOf,
  kindsSection,
  labelNames,
};
