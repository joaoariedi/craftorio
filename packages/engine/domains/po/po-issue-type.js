// @ts-check
// #277: the Product Owner's part in an issue's intent (packages/shared/issue-types.js), split out of
// product-owner.js (its size cap). DRAFT_SCHEMA / RULE: the issue answer's `draft.type` (one of the 11 ids) and
// `type_reason`, and the prompt line that names them; draftType: the normalized draft's { type, typeReason }
// (a `type:<t>` label already on the draft wins, an unknown type is dropped with its reason); mockType: a
// simulated draft's proposal. For a plan: groupSchema (a group's `issue_types`), PLAN_RULE (kindsSection's
// line) and groupTypes (normalizeAnswer's groups, po-kinds.js kindGroups): the type proposed for each issue
// with no `type:*` label, the model's first, else read from its labels / native type, else from its kind.
// #288 draftLabels: the draft's labels with `breaking` added once for a draft marked breaking.
// withType: the draft with the owner's pick (po:file `type`), its type label in place of any other.

const DefaultWorkflow = require('@craftorio/shared/default-workflow');
const IssueTypes = require('@craftorio/shared/issue-types');
const RoadmapModel = require('@craftorio/shared/roadmap-model');

const { ISSUE_TYPES } = IssueTypes;
const oneLine = (s) => String(s || '').split('\n')[0].trim();
const known = (t) => (ISSUE_TYPES.includes(t) ? t : null);
const hasTypeLabel = (labels) => (labels || []).some((l) => IssueTypes.typeOfLabel(l));

const DRAFT_SCHEMA = {
  type: { type: 'string', enum: [...ISSUE_TYPES] },
  type_reason: { type: 'string' },
  breaking: { type: 'boolean' }, // #288
};

const RULE = `The issue's intent: set \`draft.type\` to one of ${ISSUE_TYPES.map((t) => `\`${t}\``).join(', ')} (one per issue, filed as the label \`type:<t>\` when the repository already uses \`type:\` labels) and \`draft.type_reason\` to one line saying why; a \`type:<t>\` label already on the issue wins, and \`bug\` reads as fix, \`enhancement\` as feat. Set \`draft.breaking\` to true only when the change breaks what users rely on (they must change something to upgrade): it is a modifier of the type, filed as the label \`${IssueTypes.BREAKING_LABEL}\`.`;

/** The normalized draft's type: { type, typeReason, breaking? } or {} (none, or an unknown one). `labels`: the
 * draft's. #288: `breaking: true` for a draft marked breaking or labelled `breaking`, whatever its type. */
function draftType(d, labels) {
  const breaking = d?.breaking === true || IssueTypes.isBreakingIssue({ labels }) ? { breaking: true } : {};
  const own = hasTypeLabel(labels) ? IssueTypes.issueTypeOf({ labels }) : null;
  if (own) return { type: own, typeReason: `Label \`type:${own}\`.`, ...breaking };
  const type = known(String(d?.type || '').trim().toLowerCase());
  if (!type) return breaking;
  const reason = oneLine(d.type_reason);
  return { type, ...(reason ? { typeReason: reason } : {}), ...breaking };
}

/** #288: the normalized draft's labels: its own, plus IssueTypes.BREAKING_LABEL for a draft marked breaking that
 * carries no breaking label yet (one breaking label per issue). */
const draftLabels = (d, labels) => (d?.breaking === true && !IssueTypes.isBreakingIssue({ labels })
  ? [...labels, IssueTypes.BREAKING_LABEL] : labels);

/** A simulated draft's proposal (raw answer fields): the type suggested by its title and body. */
function mockType(title, body) {
  const type = IssueTypes.suggestIssueType({ title, body });
  return { type, type_reason: `Suggested from the request's words (simulated): ${IssueTypes.issueTypeMeaning(type, 'en')}` };
}

/** A plan group's `issue_types` schema property. */
const groupSchema = (issueId) => ({
  issue_types: { type: 'array', items: { type: 'object', required: ['issue', 'type', 'reason'], properties: { issue: issueId, type: { type: 'string', enum: [...ISSUE_TYPES] }, reason: { type: 'string' } } } },
});

const PLAN_RULE = `For each issue of a group with no \`type:<t>\` label, propose its intent in \`issue_types\` ({ issue, type, reason }: one of ${ISSUE_TYPES.join(', ')}, the reason one line); it is shown beside the group as a proposal, nothing is labelled from the plan.`;

/**
 * The type proposed for each issue of `part` with no `type:*` label → [{ issue, type, reason }]: the model's
 * (`given`, a group's `issue_types`), else the issue's legacy label or native type, else its kind's.
 * `kindsOf`: issue → { kind, reason } (po-kinds kindOf).
 */
function groupTypes(part, { given = [], byNumber, keyOf = (v) => RoadmapModel.issueKeyOf(v), kindsOf }) {
  const out = [];
  for (const x of part) {
    const issue = byNumber.get(x);
    if (hasTypeLabel(issue?.labels)) continue;
    const model = (Array.isArray(given) ? given : []).find((g) => keyOf(g?.issue) === x && known(g?.type));
    if (model) { out.push({ issue: x, type: model.type, reason: oneLine(model.reason) || 'Proposed by the Product Owner from the issue.' }); continue; }
    const read = IssueTypes.issueTypeOf(issue);
    const kind = kindsOf.get(x);
    const type = read || DefaultWorkflow.typeOfKind(kind?.kind) || 'feat';
    out.push({ issue: x, type, reason: read ? 'Read from the issue\'s labels or its platform type.' : oneLine(kind?.reason) || 'New or changed behaviour.' });
  }
  return out;
}

/**
 * The draft issue filed with the owner's pick (the drawer's type select, po:file's `type`): its `type` replaced
 * and its labels carrying `type:<t>` in place of any other type label (IssueTypes.withTypeTag), so one type is
 * filed. An unknown or missing pick keeps the draft's.
 */
function withType(issue, t) {
  const type = known(String(t || '').trim().toLowerCase());
  if (!type || !issue?.draft) return issue;
  const labels = IssueTypes.withTypeTag(issue.draft.labels, type);
  return { ...issue, draft: { ...issue.draft, type, typeReason: issue.draft.type === type ? issue.draft.typeReason : 'Chosen by the owner.', labels } };
}

module.exports = {
  DRAFT_SCHEMA,
  draftLabels,
  draftType,
  groupSchema,
  groupTypes,
  mockType,
  PLAN_RULE,
  RULE,
  withType,
};
