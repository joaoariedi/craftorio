// @ts-check
// #467: the PR/MR a run opens closes the run's issues because the engine says so, not because the agent was asked
// to: once the step that opens or updates it (pr-pipeline's ci and pr_open, `wip_guard`) answers with its pr_url,
// its description gets one `Closes #<n>` line per issue it does not close yet. The CLIs come from the platform
// adapters (requestBodyCommand / parseRequestBody / requestBodySaveCommand, packages/shared/platforms/).
//   withPrClosingLines(body, issues)  → { body, added }: the lines go before the Craftorio footer's `---` (#427), else
//       at the end; `added` [] when every issue is closed already (closing-trailer.js closingIssues: close, fix and
//       resolve only; "Implements #n" closes nothing on GitHub and nothing closes the issue after the merge)
//   ensurePrCloses({ url, issues, dir, exec, body? })  → { added, skipped?, written? }: reads the description, saves it
//       again only when a line is missing (idempotent); #612 with `body` (the engine's own text) saves that one. The
//       save goes through the platform's REST API from the file (`gh api` / `glab api`: the CLI's own PR edit command fails on older gh).
//       exec(cli, args) → stdout, rejects on a failure (backlog's execCli).
//       #616 with `evidence` (and no body): edits the description read, body → { body, change } or null when it
//       stays (the run's evidence section replaced, run/pr-evidence.js through machine-actions.js); saved only when it
//       changed, `evidence: change` ('updated' | 'removed') in the answer.

'use strict';

const fs = require('fs');
const path = require('path');
const { resolvePlatform } = require('@craftorio/shared/platforms');
const { closingIssues, issueList } = require('./closing-trailer');
const { parseTarget } = require('./probes');

/** @param {string} body @param {number[]} issues @returns {{ body: string, added: number[] }} */
function withPrClosingLines(body, issues) {
  const text = String(body || '').replace(/\r\n/g, '\n');
  const closed = new Set(closingIssues(text));
  const added = issueList(issues).filter((n) => !closed.has(n));
  if (!added.length) return { body: text, added };
  const lines = added.map((n) => `Closes #${n}`).join('\n');
  // the footer: a `---` line (#427), or the quiet last line the engine writes (#612 run/pr-footer.js buildPrBody)
  const footer = [...text.matchAll(/^(?:---[ \t]*|<sub>🤖 .*)$/gm)].pop();
  if (!footer || footer.index === undefined) return { body: `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${lines}\n`, added };
  const before = text.slice(0, footer.index).trimEnd();
  return { body: `${before}${before ? '\n\n' : ''}${lines}\n\n${text.slice(footer.index)}`, added };
}

/**
 * @param {{ url: string, issues: number[], dir: string, exec: (cli: string, args: string[]) => Promise<any>, body?: string,
 *   evidence?: (body: string) => ({ body: string, change: string } | null) }} o
 *   body: #612 the body the engine wrote (run/pr-footer.js buildPrBody): saved as it is, without reading the PR's
 *   evidence: #616 (without body) the edit of the body read that replaces the run's evidence section
 * @returns {Promise<{ added: number[], skipped?: string, written?: boolean, evidence?: string }>}
 */
async function ensurePrCloses({ url, issues, dir, exec, body, evidence }) {
  const t = parseTarget(url);
  if (!t || t.kind !== 'pr') return { added: [], skipped: `${url || '(none)'} is not a pull/merge request URL` };
  const p = resolvePlatform(t.platform);
  const given = typeof body === 'string' && body.trim() ? body : null;
  let next;
  /** @type {string|undefined} */
  let section;
  if (given) next = withPrClosingLines(given, issues);
  else {
    const read = p.requestBodyCommand(t);
    next = withPrClosingLines(p.parseRequestBody(String(await exec(read.cli, read.args) || '')), issues);
    // #616: a new round of the run's evidence replaces its section, only when it changed
    const edited = typeof evidence === 'function' ? evidence(next.body) : null;
    if (edited) {
      next = { ...next, body: edited.body };
      section = edited.change;
    }
    if (!next.added.length && !section) return { added: [] };
  }
  const file = path.join(dir, `pr-${t.id}-body.md`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, next.body);
  const save = p.requestBodySaveCommand(t, { file });
  await exec(save.cli, save.args);
  return { added: next.added, ...(given ? { written: true } : {}), ...(section ? { evidence: section } : {}) };
}

module.exports = {
  ensurePrCloses,
  withPrClosingLines,
};
