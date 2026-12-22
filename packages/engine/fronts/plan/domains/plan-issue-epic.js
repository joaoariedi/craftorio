// @ts-check
// Formats a new Documents epic from the signed plan and the persisted refinement.
const DocModel = require('@craftorio/shared/doc-model');

const oneLine = (value) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
const readableTitle = (value) => oneLine(value).replace(/^(?:(?:plan|plano|intent|intenção|spec|especificação)\s*:\s*)+/i, '');
const singlePullRequest = /^(?:one(?: single)?|a single|single|um(?: único)?|único) (?:pull request|pr)\b/i;
const perIssueDelivery = /\b(?:per (?:step|issue)|(?:for )?each (?:step|issue)|por (?:etapa|passo|issue)|(?:para )?cada (?:etapa|passo|issue))\b/i;
const tableCell = (value) => value.replace(/\|/g, '\\|');

function normalizeEpic(value, plan, issueKeys) {
  if (value == null) return null;
  const title = readableTitle(value.title);
  const objective = oneLine(value.objective);
  const criteria = Array.isArray(value.criteria) ? value.criteria.map(oneLine) : [];
  if (!title || !objective || !criteria.length || criteria.some((text) => !text)) {
    throw new Error('Invalid plan-to-issues output: incomplete epic');
  }
  const requested = value.single_pr;
  let singlePr = null;
  if (requested) {
    const decision = oneLine(requested.decision);
    const excerpt = oneLine(requested.chosen);
    const issues = Array.isArray(requested.issues) ? [...new Set(requested.issues)] : [];
    const rows = String(plan || '').split(/\r?\n/);
    const index = /^D\d+$/.test(decision) ? rows.findIndex((line) => line.trim().startsWith(`**${decision}.`)) : -1;
    const chosenLine = index < 0 ? '' : rows.slice(index + 1, DocModel.decisionEnd(rows, index)).find((line) => DocModel.isChosenLine(line.trim()) && /^\s*\*\*/.test(line));
    const chosen = oneLine(chosenLine?.replace(/^\s*\*\*(?:Chosen|Escolhido):\*\*/, ''));
    const choice = chosen.split(/[.!?]/, 1)[0];
    if (excerpt && chosen === excerpt && singlePullRequest.test(choice) && !perIssueDelivery.test(choice) && issues.length >= 2 && issues.every((key) => issueKeys.has(key))) {
      singlePr = { decision, issues };
    }
  }
  return { title, objective, criteria, singlePr };
}

function legacyEpic({ title, intent, plan, language }) {
  const markdown = (doc) => ((language === 'pt-BR' ? doc?.translation : null) || doc?.source)?.markdown || '';
  const heading = /^## (?:Proposed outcome|Resultado proposto)\s*$/im;
  const section = markdown(intent).split(/(?=^## )/m).find((part) => heading.test(part)) || '';
  const objective = section.replace(heading, '').trim();
  const planText = markdown(plan);
  const planHeading = planText.match(/^# (.+)$/m)?.[1];
  return { title: readableTitle(planHeading) || readableTitle(title), objective, criteria: DocModel.planProof(planText), singlePr: null };
}

function epicBody({ epic, draft, file, numbers }) {
  const pt = draft.language === 'pt-BR';
  const origin = `${pt ? 'Plano assinado' : 'Signed plan'}: \`${file}\`.`;
  const heading = pt ? 'Como conferir' : 'How to verify';
  const criteria = epic.criteria.length ? `## ${heading}\n\n${epic.criteria.map((text) => `- ${text}`).join('\n')}` : '';
  const id = epic.singlePr?.decision;
  const delivery = id && (pt
    ? `## Entrega\n\nAs etapas marcadas compõem um único PR, conforme ${id} do plano assinado.`
    : `## Delivery\n\nThe marked steps ship in one pull request, per ${id} of the signed plan.`);
  const sections = [epic.objective, criteria];
  if (numbers) {
    const grouped = new Set(epic.singlePr?.issues);
    const ref = ({ number, url, local }) => url ? `[#${number}](${url})` : local ? `L-${number}` : `#${number}`;
    const headers = pt ? ['Etapa', 'Entrega', 'Depende de', 'PR conjunto'] : ['Stage', 'Issue', 'Depends on', 'Shared PR'];
    if (!id) headers.pop();
    const rows = draft.stages.flatMap((stage, index) => stage.issues.map((issue) => {
      const cells = [`${index + 1}. ${stage.name}`, `${ref(numbers[issue.key])} ${issue.title}`, issue.dependsOn.map((key) => ref(numbers[key])).join(', ') || '—'];
      if (id) cells.push(grouped.has(issue.key) ? (pt ? 'Sim' : 'Yes') : '—');
      return `| ${cells.map(tableCell).join(' | ')} |`;
    }));
    const table = [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows].join('\n');
    const order = pt ? 'Ordem técnica' : 'Technical order';
    sections.push(delivery, `## ${order}\n\n${table}`);
  }
  return [...sections, origin].filter(Boolean).join('\n\n');
}

function deliveryNote(draft, issue) {
  if (!draft.epic?.singlePr?.issues.includes(issue.key)) return '';
  return draft.language === 'pt-BR'
    ? 'Entrega em um único PR. Se precisar de código de outra etapa do grupo, confira-o na branch compartilhada.'
    : 'Ships in one pull request. If this issue needs code from another step in the group, check the shared branch.';
}

module.exports = {
  deliveryNote,
  epicBody,
  legacyEpic,
  normalizeEpic,
};
