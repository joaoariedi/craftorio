// @ts-check
// #1048 the triage labels (complexity:n, impact:n, area:*) of an issue the Product Owner files, around the filing
// itself (product-owner.js fileDraft; po-draft-command.js creates the missing ones before it):
//   sendDraft(draft, { platform, exec })   runs the filing command. The platform may still not know a label: the issue
//       is then sent again without it, only when the refusal says that nothing was filed (the adapter's missingLabel).
//   settleTriage(draft, where)             after a create: reads the issue back, since only the labels it carries count.
//       For the others it keeps the estimate (kept-estimates.js), comments the reason on the issue, records
//       `po.label.failed` and answers the sentences the Product Owner's reply adds.
// Labels never fail a filing: what goes wrong here is told in the reply.

const fs = require('fs');
const path = require('path');
const backlog = require('../backlog/backlog');
const { adapterOf, runCommand, sameLabel } = require('../backlog/issues');
const { keepEstimate } = require('../backlog/kept-estimates');
const { redactBaseline } = require('../../engine/redact-baseline');
const EventRecord = require('@craftorio/shared/event-record');
const I18n = require('@craftorio/shared/i18n');

const REASON_LIMIT = 300;

/**
 * @typedef {(cli: string, args: string[]) => Promise<any>} Exec
 * @typedef {{ label: string, reason: string | null }} Failed a label that is not on the issue; reason: what the platform said
 * @typedef {{ command: any, file: string, skippedLabels: string[], labels?: string[], triage?: string[], refused?: Failed[],
 *   commandFor?: (labels: string[]) => any }} Draft what po-draft-command.js answers; only a create on a platform has the last four
 * @typedef {{ backlogDir: string, projectId: string, platform: string, repo: string, number: number | null,
 *   issuesLanguage: string | null, exec: Exec }} Where
 */

/** @param {unknown} e */
const messageOf = (e) => (e instanceof Error ? e.message : String(e));
/** An error as one short line with no secret: it goes to the issue, the reply and the event. @param {unknown} e */
const reasonOf = (e) => redactBaseline(messageOf(e)).replace(/\s+/g, ' ').trim().slice(0, REASON_LIMIT);
/** @param {string} a @param {string} b */
const same = (a, b) => sameLabel(a, b.toLowerCase());

/**
 * Files the draft and answers what the CLI printed. A label taken out joins `draft.refused`, or `draft.skippedLabels`
 * when it is a free one.
 * @param {Draft} draft
 * @param {{ platform: string, exec: Exec }} opts
 */
async function sendDraft(draft, { platform, exec }) {
  if (draft.command.run) return draft.command.run();
  let { command, labels = [] } = draft;
  for (;;) {
    try {
      return await runCommand(exec, command);
    } catch (e) {
      const missing = adapterOf(platform)?.missingLabel(messageOf(e));
      const left = missing ? labels.filter((l) => !same(l, missing)) : labels;
      if (!missing || !draft.commandFor || left.length === labels.length) throw e;
      const triage = draft.triage?.find((l) => same(l, missing));
      if (triage) draft.refused?.push({ label: triage, reason: messageOf(e) });
      else draft.skippedLabels.push(missing);
      labels = left;
      command = draft.commandFor(labels);
    }
  }
}

/**
 * The triage labels the filed issue does not have. `unread`: why the issue could not be read back, when it could not
 * (every label then counts as missing).
 * @param {Draft} draft @param {Where} where
 * @returns {Promise<{ missing: Failed[], unread: string | null }>}
 */
async function missingLabels({ triage = [], refused = [] }, { platform, repo, number, exec }) {
  const failed = (/** @type {string} */ label) => {
    const refusal = refused.find((r) => same(r.label, label));
    return { label, reason: refusal ? reasonOf(refusal.reason) : null };
  };
  try {
    if (!number) throw new Error('the platform answered no issue number');
    const { labels } = await backlog.fetchIssue({ platform, repo, number, exec });
    return { missing: triage.filter((l) => !labels.some((/** @type {any} */ on) => sameLabel(on, l.toLowerCase()))).map(failed), unread: null };
  } catch (e) {
    return { missing: triage.map(failed), unread: reasonOf(e) };
  }
}

/** Whether the estimate is kept. @param {Failed[]} missing @param {Where} where */
function keep(missing, { backlogDir, projectId, number }) {
  if (!number) return false;
  try {
    keepEstimate(backlogDir, projectId, number, missing.map((m) => m.label));
    return true;
  } catch (e) {
    console.error('kept estimate:', projectId, `#${number}`, messageOf(e));
    return false;
  }
}

/** Comments the missing labels on the issue; answers why it could not, or null. @param {Failed[]} missing @param {Draft} draft @param {Where} where */
async function comment(missing, draft, { platform, repo, number, issuesLanguage, exec }) {
  const lang = issuesLanguage || 'en';
  // as code: a name or a number in the platform's message must not mention anyone
  const why = (/** @type {Failed} */ m) => (m.reason ? `\`${m.reason.replace(/`/g, "'")}\`` : I18n.t('po.triage_label_not_applied', {}, lang));
  const labels = missing.map((m) => `- \`${m.label}\`: ${why(m)}`).join('\n');
  const text = `${I18n.t('po.triage_labels_note', { labels }, lang)}\n`;
  try {
    const file = path.join(path.dirname(draft.file), `${path.basename(draft.file, '.md')}-labels.md`);
    fs.writeFileSync(file, text);
    await runCommand(exec, backlog.issueSaveCommand({ platform, repo, number, mode: 'comment', file, text }));
    return null;
  } catch (e) {
    return reasonOf(e);
  }
}

/** "complexity:2, impact:3 (reason); area:ui (another)" @param {Failed[]} failed */
function byReason(failed) {
  /** @type {Map<string, string[]>} */
  const groups = new Map();
  for (const { label, reason } of failed) {
    const why = reason || I18n.t('po.triage_label_not_applied');
    groups.set(why, [...(groups.get(why) || []), label]);
  }
  return [...groups].map(([why, labels]) => `${labels.join(', ')} (${why})`).join('; ');
}

/**
 * Settles the triage labels of an issue just filed. `missing`: the ones it does not carry, `text`: the sentences for
 * the reply (both empty when it carries them all).
 * @param {Draft} draft @param {Where} where
 * @returns {Promise<{ missing: string[], text: string }>}
 */
async function settleTriage(draft, where) {
  if (!draft.triage?.length) return { missing: [], text: '' };
  const { missing, unread } = await missingLabels(draft, where);
  if (!missing.length) return { missing: [], text: '' };
  const labels = missing.map((m) => m.label);
  const kept = keep(missing, where);
  const noteError = unread ? null : await comment(missing, draft, where);
  const reasons = [...new Set([...missing.map((m) => m.reason), unread].filter(Boolean))];
  EventRecord.recordEvent({
    name: 'po.label.failed',
    module: 'po',
    kind: 'failure',
    scope: { projectId: where.projectId },
    correlation: where.number ? { subject: `issue:${where.number}` } : {},
    cause: reasons.join('; ') || 'the platform filed the issue without the labels',
    evidence: { facts: { issue: where.number, labels, reasons, estimateKept: kept, ...(noteError ? { noteError } : {}) } },
  });
  // an issue not read back proves only the labels the platform refused
  const failed = unread ? missing.filter((m) => m.reason) : missing;
  const unconfirmed = missing.filter((m) => !failed.includes(m)).map((m) => m.label);
  const text = [
    failed.length ? I18n.t('po.filed_triage_labels_failed', { labels: byReason(failed) }) : '',
    unconfirmed.length ? I18n.t('po.filed_triage_labels_unconfirmed', { labels: unconfirmed.join(', '), error: unread }) : '',
    I18n.t(kept ? 'po.filed_triage_labels_kept' : 'po.filed_triage_labels_lost'),
    noteError ? I18n.t('po.filed_triage_note_failed', { error: noteError }) : '',
  ].filter(Boolean).join(' ');
  return { missing: labels, text };
}

module.exports = {
  sendDraft,
  settleTriage,
};
