// @ts-check
// #609 what an issue calls its design or its contract is a precondition, checked before any agent works (start of
// the run, workflow.js `start`; never again for a recovered or resumed run that got past it, which carries the choice
// instead: carryIssueContract). Methods (WorkflowRun, joined through run/steps.js):
// - checkIssueContract(): brings the documents repository's clone (input docs_repo) up to date and says how it went
//   (a `docs_refresh` log: updated, or from when its files are when it could not be); then looks for the files and
//   folders the task and its issues name as their design or contract (engine/issue-contract.js, no model). One
//   missing opens a gate (`issue_contract`): what is missing and where it was looked for (#704: each path where it
//   lives, code in the code checkout, documents in the documents repository; only a missing document suggests
//   "Try again", a missing code path suggests going on or fixing the issue's text); "Try again" fetches and
//   looks again, "Go on without it" goes on and records it (the `contract_missing` log, ctx.contract_missing for
//   the templates, summary.contract_missing, result.md), "Stop the run" ends it cancelled. Returns 'stop' when the run ends there, else null.
// - prepareIssueMockups(): #938 the mockups the issues link, read into the run's evidence/mockups (issue-mockups.js) and
//   listed in ctx.issue_mockups ([{ file, ref, path?, issues }]) for the developer and the UI reviewer. One that cannot
//   be read, or that the issue only names, opens the same gate with its reason. A resumed or recovered run reads them
//   again without asking: one that fails now is recorded like one the person went on without.
// The documents clone is fetched in a simulated run too: it is the project's documents, not the run's work, and a
// fast-forward never touches the person's changes there (refreshClone). Not for a run that writes the documents
// repository itself (writesDocsRepo, #652: write-doc), whose acts bring the remote in when they publish.

'use strict';

const path = require('path');
const I18n = require('@craftorio/shared/i18n');
const { describeMissing, missingNamed, refreshClone } = require('../issue-contract');
const { prepareMockups, runTexts } = require('../issue-mockups');
const { worktreeTarget } = require('./checkout');

const CHOICES = ['retry', 'continue', 'stop'];

// what the gate suggests: try again for what can be put back, go on when only code is missing (#704), and stop to add
// the link when the issue only names its mockups: trying again reads the same text (#938)
function recommendation(missing) {
  const reason = (key) => I18n.t(`engine.issue_contract_recommend${key}`);
  const open = missing.filter((m) => m.kind !== 'code' && m.reason !== 'name_only');
  if (open.length) return { option: 'retry', reason: reason(open.every((m) => m.kind === 'mockup') ? '_mockups' : '') };
  return missing.some((m) => m.reason === 'name_only') ? { option: 'stop', reason: reason('_names') } : { option: 'continue', reason: reason('_code') };
}

const placeName = (m) => (m.where === 'docs' ? 'the documents repository' : m.kind === 'code' ? 'the project\'s code' : 'the repository');
const contractLine = (m) => `- \`${m.path}\`: not in ${placeName(m)} (${m.looked_in})`;
const mockupLine = (m, why) => `- \`${m.path}\`${m.issue ? ` (${/^\d/.test(m.issue) ? '#' : ''}${m.issue})` : ''}: ${why}`;

// the gate's own text: the files first, then the mockups, each part only when it has something
function contractMessage(contract, mockups) {
  const onlyCode = contract.every((m) => m.kind === 'code');
  const one = contract.length === 1;
  return [
    ...(contract.length ? [
      `The issue names ${one ? 'a file or folder' : `${contract.length} files or folders`} as its design or contract, and ${one ? 'it is' : 'they are'} not there:`,
      contract.map(contractLine).join('\n'),
      onlyCode
        ? 'It is code the project does not have: go on without it, which the run\'s report records, or fix the issue\'s text and try again.'
        : 'Add it (push it to its repository), then try again; or go on without it, which the run\'s report records.',
    ] : []),
    ...(mockups.length ? [
      `The issue points at ${mockups.length === 1 ? 'a mockup that cannot be read' : `${mockups.length} mockups that cannot be read`}:`,
      mockups.map((m) => mockupLine(m, m.message)).join('\n'),
      'Put the image in its repository, then try again; or go on without it, which the run\'s report records. An image the issue only names needs a link in the issue and a new run.',
    ] : []),
  ].join('\n\n');
}

const methods = {
  // the text that names the run's design or contract: its task and its issues' bodies
  issueContractText() {
    const bodies = (this.issues || []).map((i) => (i && typeof i === 'object' ? String(i.body || '') : ''));
    return [String(this.inputs?.task || ''), ...bodies].filter(Boolean).join('\n\n');
  },

  // the documents clone brought up to date, said in the run's log
  async refreshDocsClone(docsRepo) {
    const r = await refreshClone(docsRepo, String(this.inputs?.docs_branch || ''));
    if (r.status === 'none') return r;
    const message = r.status === 'updated'
      ? `Documents: ${docsRepo} brought up to date (${String(r.from).slice(0, 7)} → ${String(r.to).slice(0, 7)}).`
      : r.status === 'current'
        ? `Documents: ${docsRepo} is up to date.`
        : `Documents: ${docsRepo} could not be brought up to date (${r.reason}); its files are as of ${r.as_of || 'an unknown date'}.`;
    this.emitEvent('log', { level: r.status === 'stale' ? 'warn' : 'info', kind: 'docs_refresh', status: r.status, ...(r.as_of ? { as_of: r.as_of } : {}), message });
    return r;
  },

  // A resumed run whose previous run got past the check keeps what it chose (resume.issueContract) and never asks
  // again: its agents have worked; one that stopped at the gate is checked again.
  carryIssueContract() {
    const prev = this.resume?.issueContract;
    if (!prev?.passed) return false;
    if (Array.isArray(prev.missing) && prev.missing.length) {
      this.ctx.contract_missing = prev.missing;
      this.emitEvent('log', { level: 'warn', kind: 'contract_missing', missing: prev.missing, message: `Goes on without what the issue names, as the person chose in the run it resumes: ${describeMissing(prev.missing)}.` });
    }
    return true;
  },

  // #938 a recovered run is the same run: what its log says the person chose stays, without saying it again
  recoverIssueContract() {
    const prev = this.recovered?.issueContract;
    if (!this.recovered || prev?.passed === false) return false;
    if (prev?.missing?.length) this.ctx.contract_missing = prev.missing;
    return true;
  },

  // the folders a check reads: the project's documents and its code
  issueContractPlaces() {
    const docsRepo = String(this.inputs?.docs_repo || '').trim();
    return { docsRepo, repo: this.ctx.worktree_dir || this.inputs?.repo_path || '', docsFolder: String(this.inputs?.docs_folder || '') };
  },

  async prepareIssueMockups(reported = []) {
    const { mockups, problems, linked } = await prepareMockups({
      ...this.issueContractPlaces(), reported,
      texts: runTexts(this.inputs?.task, this.issues),
      outDir: this.runDir ? path.join(this.runDir, 'evidence', 'mockups') : '',
      simulated: this.machine ? !!this.machine.simulated : true,
    });
    this.ctx.issue_mockups = mockups;
    return { problems, linked };
  },

  // #938 past the check already: the images again, and what can no longer be read only recorded
  async restoreIssueMockups() {
    const known = this.ctx.contract_missing || [];
    const lost = (await this.prepareIssueMockups()).problems.filter((p) => !known.some((m) => m.path === p.path));
    if (!lost.length) return;
    const missing = [...known, ...lost];
    this.ctx.contract_missing = missing;
    this.emitEvent('log', { level: 'warn', kind: 'contract_missing', missing, message: `Goes on without mockups that can no longer be read: ${describeMissing(lost)}.` });
  },

  // #652 the run writes the documents repository itself (write-doc: its worktree is on docs_repo, a simulated run writes
  // the clone): the clone is never moved under it. What a teammate published meanwhile comes in with the act's publish
  // (channels/docs.js), a conflict when both changed the same section, never as a fast-forward that drops an answer.
  writesDocsRepo(docsRepo) {
    const cfg = this.wf?.orchestrator?.worktree;
    if (!cfg) return false;
    const { repo } = worktreeTarget(cfg, this.ctx);
    return !!repo && path.resolve(repo) === path.resolve(docsRepo);
  },

  async checkIssueContract() {
    if (this.recoverIssueContract() || this.carryIssueContract()) {
      await this.restoreIssueMockups();
      return null;
    }
    const { docsRepo, repo, docsFolder } = this.issueContractPlaces();
    const refresh = !!docsRepo && !this.writesDocsRepo(docsRepo);
    if (refresh) await this.refreshDocsClone(docsRepo);
    const text = this.issueContractText();
    for (;;) {
      const named = missingNamed({ text, docsRepo, repo, docsFolder });
      const { problems, linked } = await this.prepareIssueMockups(named.map((m) => m.path));
      // a bare name the issue also links (or only names) is that mockup, said once
      const missing = [...named.filter((m) => !linked.includes(m.path) && !problems.some((p) => p.path === m.path)), ...problems];
      if (!missing.length) return null;
      const answer = await this.askMissingContract(missing);
      if (answer === 'retry') {
        if (refresh) await this.refreshDocsClone(docsRepo);
        continue;
      }
      const list = describeMissing(missing);
      if (answer === 'continue') {
        this.ctx.contract_missing = missing;
        this.emitEvent('log', { level: 'warn', kind: 'contract_missing', missing, message: `Went on without what the issue names, as the person chose: ${list}.` });
        return null;
      }
      this.endStatus = { status: 'cancelled', message: `Stopped before any agent worked: the issue names what is not there: ${list}.` };
      return 'stop';
    }
  },

  // The gate: what is missing and where it was looked for, and the three answers. A yes (an auto-approve) goes on
  // without it, a no or a timeout stops the run. #704 "try again" is suggested only for a missing document (it can
  // be pushed to its repository); a missing code path suggests going on, or fixing the issue's text.
  async askMissingContract(missing) {
    const contract = missing.filter((m) => m.kind !== 'mockup');
    const mockups = missing.filter((m) => m.kind === 'mockup');
    const why = (m) => I18n.t(`engine.mockup_${m.reason}`, { place: m.looked_in, detail: m.detail || '' });
    const choices = CHOICES.map((id) => ({ id, label: I18n.t(`engine.issue_contract_${id}`), help: I18n.t(`engine.issue_contract_${id}_help`) }));
    const { answer } = await this.requestApproval({
      id: 'issue_contract', raw: true,
      message: contractMessage(contract, mockups),
      choices,
      shape: {
        what: I18n.t(contract.length ? 'engine.issue_contract_what' : 'engine.issue_contract_mockups', { count: missing.length, path: missing[0].path }),
        recommend: recommendation(missing),
        options: choices.map((c) => ({ id: c.id, consequence: c.help })),
        details: [...contract.map(contractLine), ...mockups.map((m) => mockupLine(m, why(m)))],
      },
    });
    if (typeof answer === 'boolean') return answer ? 'continue' : 'stop';
    return CHOICES.includes(answer) ? answer : 'stop';
  },
};

module.exports = {
  methods,
};
