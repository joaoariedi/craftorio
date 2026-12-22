// @ts-check
// Sessions, turns and handoff notes (#250, from packages/engine/engine/workflow.js): session records and their
// events (`openSession`, `setStatus`, `closeSession`, `snapshot`, `cacheState` #320), `sendToAgent`
// builds one turn and `agentTurn` runs it in the agent's session (modes persistent / ephemeral /
// handoff, `max_context` and `fresh_after_idle` rotation, the test-file and protected-file guards and
// the test conflicts a resolve_merge turn hands to the test writer (`handOverTests`, #252),
// cuts by `max_requests` #302), the handoff notes (`saveHandoff`, `requestHandoffNote`,
// `continueAfterCut`; `takeHandoff` reads one, packages/engine/engine/run/outputs.js), the skills a prompt
// includes (`loadSkills`) and the repository's instructions a session starts with (`sessionInstructions`, #45; the workspace's own stay out,
// `workspaceExcludes` #43). The provider call itself is packages/engine/engine/run/turns.js.

'use strict';

const fs = require('fs');
const path = require('path');
const { emptyUsage, imageInput } = require('../providers');
const { resolveSkill, skillPrompt } = require('../../domains/agents/skills');
const {
  priceOf,
  totalTokens,
} = require('../../domains/usage/usage');
const capabilities = require('../capabilities');
const evidence = require('../../domains/evidence/evidence');
const {
  composeInstructions,
  instructionsExcludes,
  instructionsRoot,
} = require('../project-instructions');
const { parseExpectedFiles } = require('../expected-files');
const testPaths = require('../test-paths');
const { bundledDir } = require('../../domains/workspace/app-root');
const chain = require('@craftorio/shared/chain-model');
const { isWriteDocRun } = require('@craftorio/shared/doc-model');
const Language = require('@craftorio/shared/language');
const registry = require('@craftorio/shared/providers');
const { changedFiles } = require('../affected-tests');
const {
  expandSkillNames,
  filesChangedByOutputs,
  languagesFor,
  splitValues,
} = require('../language-skills');
const sessionCache = require('../../domains/session/session-cache');
const { isUnder } = require('../worktree');
const { contentLanguage } = require('../repository-language');
const { editsTestsOf } = require('../refactor-contract');

// #116: what a sandboxed writer (Codex) must write outside its folder to switch a branch and commit in a linked
// worktree: the worktree's own git dir (<common>/worktrees/<run>: its HEAD, index and reflog) and, of the repository's
// common git dir, only objects/, refs/ and logs/ (the branch's reflog). Never the common dir itself: its config,
// hooks/ and info/ hold what the engine's own git would run (core.fsmonitor, core.hooksPath, a hook).
const COMMON_WRITABLE = ['objects', 'refs', 'logs'];
function gitWritableRoots(wt) {
  if (!wt) return [];
  const own = wt.gitDir && !(wt.commonDir && path.resolve(wt.gitDir) === path.resolve(wt.commonDir)) ? [wt.gitDir] : [];
  const shared = wt.commonDir ? COMMON_WRITABLE.map((d) => path.join(wt.commonDir, d)) : [];
  return [...new Set([...own, ...shared])].filter((d) => !(wt.dir && isUnder(wt.dir, d)));
}
const { render } = require('./templates');
const {
  parseDuration,
  parseRequests,
  parseTokens,
  renderFileList,
} = require('./load');
const { gib } = require('./turns');
const { pausedError } = require('./resume');
const { kTokens } = require('./costs');
const rebaseGuard = require('./rebase-guard');

// Skills bundled with the app (skills/ folder at the root). Workspace skills take precedence.
const BUNDLED_SKILLS = bundledDir('skills');

// ---------------------------------------------------------------------------
// Handoff notes: at the end of each turn an agent that comes back (persistent or handoff session)
// leaves a short note for whoever continues in a fresh session. The engine removes it from the
// answer, saves it in runs/<id>/handoffs/ and starts the agent's next fresh session from it.
const HANDOFF_INSTRUCTIONS = [
  'Handoff note: your next turn in this run may start in a fresh session that does not have this conversation.',
  'Before the final ```json block (or at the very end if there is none), write a ```handoff block, at most 250 words of',
  'plain Markdown bullets, no code blocks inside:',
  '- Goal: what this agent is trying to achieve in the run',
  '- State: branch, commits (hashes), PR/MR, what is running',
  '- Done: what this turn did',
  '- Left: what is still open, in order',
  '- Decisions: each decision and why',
  '- Key files: path (what matters there)',
  '- Known problems: blockers, flaky things, what did not work',
  'The code is in git: point to files and commits instead of pasting code. The orchestrator removes this block from your answer.',
].join('\n');
// #327: the note's language line follows the agents language (English: today's text)
const handoffInstructions = (code) => `${HANDOFF_INSTRUCTIONS}\n${Language.handoffLanguage(code)}`;
// #327: a turn's [Language] line, unless its prompt already carries it (the supervisor's prompts)
const languagePart = (prompt, line) => (String(prompt).includes(line) ? [] : [line]);

// The checkout guards of sendToAgent (refusedLoop): what each refuses, the key named in its messages,
// its `tests.refused` flag, log kind and send-back prompt (edits_tests, protect_files #220, edits_code #283)
const GUARDS = {
  tests: { what: 'test files', key: 'edits_tests: false', may: ', which it may not edit (edits_tests: false)', them: 'them', tail: ' Only the test writer edits tests.', flag: {}, kind: 'tests_refused', prompt: 'testsRefusedPrompt' },
  // #495: `edits_tests: paths` (a move refactor): test files may only move and change their import paths
  testsPaths: { what: 'test files beyond their paths', key: 'edits_tests: paths', may: ', which it may only move or re-point (edits_tests: paths)', them: 'them', tail: ' A move only moves tests and updates their require/import paths.', flag: {}, kind: 'tests_refused', prompt: 'testsPathsRefusedPrompt' },
  protect: { what: 'protected files', key: 'protect_files', may: ' (protect_files)', them: 'them', tail: '', flag: { protected: true }, kind: 'protected_refused', prompt: 'protectedRefusedPrompt' },
  production: { what: 'production code', key: 'edits_code: false', may: ', which it may not edit (edits_code: false)', them: 'it', tail: ' This step writes tests only.', flag: { production: true }, kind: 'production_refused', prompt: 'productionRefusedPrompt' },
};

// Ends the prompt of a step with an output schema: project instructions (e.g. a CLAUDE.md asking for
// another chat language) must not turn the final message into prose the engine cannot parse (#94).
// The English text; another agents language keeps keys and enum values (Language.outputInstruction, #327).
const OUTPUT_LANGUAGE = Language.outputInstruction('en');

const HANDOFF_ONLY = 'Write only your ```handoff block now, following the format asked before (Goal, State, Done, Left, Decisions, Key files, Known problems; at most 250 words). Nothing else.';

// #302: a turn cut by its request budget (max_requests) gets this one wrap-up request in the same
// conversation (WRAP_UP_REQUESTS model requests at most, to commit), then its step visit continues
// in a fresh session from the note; the MAX_CUTS-th cut of a visit fails the step.
const WRAP_UP = 'Your turn reached its request budget (max_requests) and ends now. Commit what is consistent on your branch'
  + ' (a WIP commit is fine; the rules on protected files and test files still apply), then write only your ```handoff block,'
  + ' following the format asked before (Goal, State, Done, Left, Decisions, Key files, Known problems; at most 250 words):'
  + ' a fresh session continues this step from it. Nothing else.';
const WRAP_UP_REQUESTS = 10;
const MAX_CUTS = 3;

const methods = {
  // ---- sessions -------------------------------------------------------------
  // simulates: a simulated session's workflow provider (provider is `mock`), shown instead of it (#262);
  // fallbackFrom: { from: '<provider>:<model>', reason } the session an agent fell back from (#262);
  // account: { name, dir } the provider account it runs on (#312; its folder is never recorded), with its id and
  // the reason it was picked when Accounts v2 is on (#908)
  openSession({ agent, provider, model, effort = null, parentId, stepId, mode = null, simulates = null, fallbackFrom = null, account = null }) {
    const acct = /** @type {{ name?: string, dir?: string | null, id?: string, reason?: string } | null} */ (account);
    const s = {
      id: agent === 'orchestrator' ? 'orchestrator' : `s${++this.nSession}`,
      agent, provider, model, effort, parentId, stepId, mode, simulates, fallbackFrom,
      account: acct?.name || null, accountDir: acct?.dir || null, accountId: acct?.id || null, choiceReason: acct?.reason || null,
      openedAt: Date.now(), closedAt: null,
      turns: 0, activeMs: 0, tokens: emptyUsage(), costUsd: 0,
      status: 'idle', providerSessionId: null,
    };
    this.sessions.set(s.id, s);
    this.emitEvent('session.opened', { session_id: s.id, session: this.snapshot(s) });
    return s;
  },

  setStatus(s, status) {
    s.status = status;
    this.emitEvent('session.status', { session_id: s.id, status });
  },

  closeSession(s, status) {
    if (s.closedAt) return;
    s.closedAt = Date.now();
    s.status = status;
    this.emitEvent('session.closed', { session_id: s.id, status, session: this.snapshot(s) });
  },

  snapshot(s) {
    const duration = (s.closedAt || Date.now()) - s.openedAt;
    return {
      id: s.id, agent: s.agent, provider: s.provider, model: s.model, effort: s.effort || null,
      parent_id: s.parentId, step_id: s.stepId,
      opened_at: new Date(s.openedAt).toISOString(),
      closed_at: s.closedAt ? new Date(s.closedAt).toISOString() : null,
      duration_ms: duration, active_ms: s.activeMs, idle_ms: Math.max(0, duration - s.activeMs),
      turns: s.turns, tokens: { ...s.tokens }, cost_usd: +s.costUsd.toFixed(6),
      status: s.status, provider_session_id: s.providerSessionId, cwd: s.cwd || null, mode: s.mode || null,
      // #233: the part of cost_usd estimated from the stream of attempts killed before their result
      ...(s.estimatedUsd ? { estimated_cost_usd: +s.estimatedUsd.toFixed(6) } : {}),
      ...(s.costNotRecorded ? { cost_not_recorded: true } : {}),
      // the CLI's own running total of its session (Claude): seeds the per-turn cost when a resumed run continues it
      ...(s.cliTotalUsd != null ? { cli_total_cost_usd: s.cliTotalUsd } : {}),
      // #369: a model Claude Code does not know: cost_usd priced from tokens (source tokens) or left
      // out (source unknown, no price); { source, model, cli_version, cli_cost_usd: the CLI's figure,
      // unknown_cli_usd: the part of it of turns with no price (#72) }
      ...(s.costEstimate ? { cost_estimate: { ...s.costEstimate } } : {}),
      ...(s.simulates ? { simulates: s.simulates } : {}),
      ...(s.fallbackFrom ? { fallback_from: s.fallbackFrom } : {}),
      // #312: the name of the provider account the session runs on (Settings' accounts)
      ...(s.account ? { account: s.account } : {}),
      // #908: with Accounts v2 on, the account's id and why it was picked
      ...(s.accountId ? { account_id: s.accountId, choice_reason: s.choiceReason } : {}),
      // #45: the instruction files of the repository the engine gave it (sessionInstructions)
      ...(s.instructions ? { instructions: [...s.instructions.files] } : {}),
      ...this.cacheState(s),
    };
  },

  // #320: the session's prompt-cache state (packages/engine/domains/session/session-cache.js): when its last turn ended, its
  // context at the last request, whether its agent has a handoff note, and what its next turn re-reads
  cacheState(s) {
    if (s.agent === 'orchestrator') return {};
    // a simulated run keeps the subscription's hour, whatever key the machine has
    const auth = !this.machine.simulated && process.env.ANTHROPIC_API_KEY ? 'api_key' : 'subscription';
    const lifetime = sessionCache.cacheLifetimeMs(s.simulates || s.provider, { auth, tier: s.cacheTier || null });
    const state = {
      last_turn_at: s.lastTurnAt ? new Date(s.lastTurnAt).toISOString() : null,
      context_tokens: s.contextTokens ?? null,
      start_context_tokens: s.startContextTokens ?? null,
      has_note: this.handoffNotes.has(s.agent),
      fresh_after_idle_ms: s.freshAfterIdleMs ?? null,
      cache_lifetime_ms: lifetime,
      cold_resume_usd: sessionCache.cacheWriteUsd(s.contextTokens, priceOf(s.model, this.prices), lifetime),
      // its last turn passed max_context: the next one starts a fresh session (agentTurn's rotation)
      ...(!s.closedAt && this.rotate.has(s.agent) && this.agentSessions.get(s.agent) === s.id ? { rotate_pending: true } : {}),
    };
    const closed = s.closedAt ? new Date(s.closedAt).toISOString() : null;
    return { ...state, next_turn: sessionCache.nextTurn({ ...state, agent: s.agent, mode: s.mode, closed_at: closed }) };
  },

  // Read once per run: editing the skill mid-run does not change what the agents already received.
  // Expands `uses:` from the skills' frontmatter: dependencies come first, each skill
  // once, cycles ignored. E.g. unit-test-writer-go uses testing-principles.
  loadSkills(names) {
    const out = [];
    const seen = new Set();
    const visit = (name, chain) => {
      if (!name || seen.has(name) || chain.includes(name)) return;
      const skill = this.loadSkill(name);
      for (const dep of skill.uses) visit(dep, [...chain, name]);
      seen.add(name);
      out.push(skill);
    };
    for (const n of names) visit(n, []);
    return out;
  },

  // The skill names of a turn, rendered with `scope`; several languages (#340, "js,rust"): a
  // language skill once per language whose files the run changed (packages/engine/engine/language-skills.js).
  skillNames(names, scope = this.ctx) {
    const languages = splitValues(scope.inputs?.language);
    if (languages.length < 2) return names.map((n) => render(n, scope).trim());
    const base = this.worktree?.base;
    let diff = [];
    // a diff that cannot be read: the steps' outputs still say what changed (else every language)
    try { diff = this.ctx.worktree_dir && base ? changedFiles(this.ctx.worktree_dir, base, { remote: this.worktree?.remote !== false }) : []; } catch (e) {
      this.emitEvent('log', { level: 'warn', message: `Could not list the files this run changed (language skills): ${e.message}` });
    }
    const changed = [...diff, ...filesChangedByOutputs(this.ctx.steps)];
    return expandSkillNames(names, scope, languagesFor(languages, changed), render);
  },

  loadSkill(name) {
    this.skillCache ??= new Map();
    if (!this.skillCache.has(name)) {
      const skill = resolveSkill(this.skillsDirs, name);
      this.skillCache.set(name, skill);
      this.emitEvent('log', { level: 'info', message: `skill "${skill.name}" loaded from ${skill.path}` });
    }
    return this.skillCache.get(name);
  },

  // One turn of an agent. `session` in the YAML (agent or defaults):
  // - persistent (default): one conversation for the whole run. With `max_context` (e.g. 150k), a turn
  //   that ends above it makes the next turn start a fresh session from the agent's handoff note
  //   (never in the middle of a turn); with `fresh_after_idle` (e.g. 55m), so does a turn that comes
  //   longer than that after the last one (#247: a cold prompt cache after a long gate wait);
  // - ephemeral: a fresh session per turn with only the prompt;
  // - handoff: a fresh session per turn that starts from the agent's latest handoff note.
  // Persistent and handoff agents end each turn with a handoff note (runs/<id>/handoffs/).
  // opts.capabilities: the step's capabilities over the agent's; opts.retry: a schema retry
  // (no new note, no rotation); opts.editsTests: the step's `edits_tests` over the agent's.
  // `edits_tests: false`: the turn may not change test files (tests_paths, packages/engine/engine/test-paths.js).
  // The engine checks the checkout after the turn and sends it back with the list of files, at most
  // twice; after that the turn fails (the supervisor or the step's on_error take over). A snapshot or
  // a check that cannot run (git error) fails the turn too; only a folder outside git is unchecked.
  // `protect_files` (#220; opts.protectFiles: the step's over the agent's, rendered now): the same
  // guard on exactly these files (e.g. the acceptance tests written before the code), whatever
  // edits_tests says, so the agent may still add and edit its own tests.
  // `edits_code: false` (#283; opts.editsCode: the step's over the agent's): the same guard turned
  // around, for an agent that writes tests only (workflows/test.yaml): the turn may not change a file
  // outside tests_paths (`tests.refused` with `production: true`). Opt-in: without the key, no check.
  // Stop pressed at a refusal: the refusal is still reported, but no send-back and no new check (#456).
  // `edits_tests: paths` (#495, the Refactor workflow's `move`): the same check, but a test file moved to
  // a path the suite runs or changed only in its require/import paths passes; the tools allow test edits.
  async sendToAgent(agentName, prompt, opts = {}) {
    const agent = { ...(this.wf.defaults || {}), ...this.wf.agents[agentName] };
    // a delegated turn passes the step's raw `edits_tests` (a template in refactor.yaml): rendered here
    const mode = this.wf.agents[agentName] ? editsTestsOf(opts.editsTests ?? agent.edits_tests, this.ctx) : undefined;
    const guarded = mode === false;
    const pathsOnly = mode === 'paths';
    const dir = guarded || pathsOnly ? this.workingDir(agent) : null;
    const snap = guarded || pathsOnly ? await this.guardSnapshot(dir, this.wf.tests_paths, { pathsOnly })
      .catch((e) => { throw new Error(`Could not snapshot the test files before ${agentName}'s turn in ${opts.stepId || 'a delegated turn'} (edits_tests: ${mode}): ${e.message}`); }) : null;
    const protect = this.wf.agents[agentName] ? renderFileList(opts.protectFiles ?? agent.protect_files, this.ctx) : [];
    const psnap = protect.length ? await this.guardSnapshot(this.workingDir(agent), protect)
      .catch((e) => { throw new Error(`Could not snapshot the protected files before ${agentName}'s turn in ${opts.stepId || 'a delegated turn'} (protect_files): ${e.message}`); }) : null;
    // #283: the production-code guard; not passed to agentTurn as `guarded` (that denies test edits)
    const codeGuarded = !!this.wf.agents[agentName] && (opts.editsCode ?? agent.edits_code) === false;
    const csnap = codeGuarded ? await this.guardSnapshot(this.workingDir(agent), this.wf.tests_paths, { production: true })
      .catch((e) => { throw new Error(`Could not snapshot the production code before ${agentName}'s turn in ${opts.stepId || 'a delegated turn'} (edits_code: false): ${e.message}`); }) : null;
    const turnOpts = { ...opts, guarded, protect };
    let res = await this.agentTurn(agentName, prompt, { ...turnOpts });
    res = await this.serveTestRequests(agentName, prompt, res, { ...turnOpts });
    res = await this.refusedLoop(agentName, prompt, res, snap, pathsOnly ? GUARDS.testsPaths : GUARDS.tests, turnOpts);
    // #252: a step that hands test conflicts over (resolve_merge) sends what protect_files would refuse to the test writer
    const handover = psnap && opts.handsOverTests ? await this.handOverTests(agentName, res, psnap, turnOpts) : null;
    if (handover) res = handover.res;
    res = await this.refusedLoop(agentName, prompt, res, handover?.handed ? null : psnap, GUARDS.protect, turnOpts);
    return this.refusedLoop(agentName, prompt, res, csnap, GUARDS.production, turnOpts);
  },

  // One guard of sendToAgent (GUARDS): checks the checkout against its snapshot (none: no check) and
  // sends the turn back with the files it changed, at most twice; then the step fails. An unchecked
  // turn fails the step too: passing it would let the changes through the guard.
  async refusedLoop(agentName, prompt, res, snap, guard, turnOpts) {
    const stepId = turnOpts.stepId || 'a delegated turn';
    for (let attempt = 1; snap; attempt++) {
      const files = await this.guardCheck(snap)
        .catch((e) => { throw new Error(`Could not check the ${guard.what} changed by ${agentName} in ${stepId} (${guard.key}): ${e.message}`); });
      if (!files.length) break;
      this.emitEvent('tests.refused', { agent: agentName, step_id: turnOpts.stepId || null, files, attempt, ...guard.flag });
      this.emitEvent('log', { level: 'warn', kind: guard.kind, agent: agentName, message: `[${agentName}] changed ${guard.what} in ${stepId}${guard.may}: ${files.join(', ')}` });
      if (this.abort.signal.aborted) throw new Error('Cancelled');
      if (attempt > 2) throw new Error(`${agentName} changed ${guard.what} in ${stepId} and did not put ${guard.them} back: ${files.join(', ')}.${guard.tail}`);
      res = await this.agentTurn(agentName, this[guard.prompt](agentName, prompt, res.text, files, snap.head), { ...turnOpts, retry: true });
    }
    return res;
  },

  // #252 (opts.handsOverTests, run/rebase-guard.js): the protected files the turn changed beyond a pure
  // combination of both sides are not refused: the answer gets `test_conflict` (the files back in conflict)
  // and the step's route takes them to the test writer. A turn that changed none ends mid-rebase with the
  // commit being replayed in its answer (`rebase_commit`). A check that fails is left to the refusal loop.
  // → { res, handed }
  async handOverTests(agentName, res, snap, turnOpts) {
    const files = await this.guardCheck(snap).catch(() => null);
    if (!files) return { res, handed: false };
    if (!files.length) {
      const text = await rebaseGuard.markRebaseCommit(snap.root, res.text).catch(() => null);
      return { res: text ? { ...res, text } : res, handed: false };
    }
    const handed = await rebaseGuard.handOverTestConflict(snap.root, files, res.text).catch(() => null);
    if (!handed) return { res, handed: false };
    const stepId = turnOpts.stepId || null;
    this.emitEvent('tests.handed_over', { agent: agentName, step_id: stepId, files, commit: handed.commit });
    this.emitEvent('log', { level: 'warn', kind: 'test_conflict_handed_over', agent: agentName, step_id: stepId, files, message: `[${agentName}] resolved protected test files with lines neither side has in ${stepId}: ${files.join(', ')}; the engine hands them to the test writer (test_conflict).` });
    return { res: { ...res, text: handed.text }, handed: true };
  },

  // #525: the guard's snapshot and check reuse, per run, what a turn cannot change: the repository
  // root and git dir of a working folder, and which base refs exist. HEAD, the local changes and the
  // rebase state are asked again on every snapshot and check.
  // #283 `production`: the production-code guard's snapshot (edits_code: false)
  // #495 `pathsOnly`: the `edits_tests: paths` guard's snapshot (kept on it for guardCheck)
  async guardSnapshot(dir, patterns, { production = false, pathsOnly = false } = {}) {
    this.guardRepos ??= new Map();
    const snap = await testPaths.snapshot(dir, patterns, { repo: this.guardRepos.get(dir), production, pathsOnly });
    if (snap) this.guardRepos.set(dir, { root: snap.root, gitDir: snap.gitDir });
    return snap;
  },

  async guardCheck(snap) {
    const bases = this.baseRefs();
    const key = [snap.root, ...bases].join('\n');
    this.guardBases ??= new Map();
    if (!this.guardBases.has(key)) this.guardBases.set(key, await testPaths.existingRefs(snap.root, bases));
    return testPaths.changedTestFiles(snap, { existing: this.guardBases.get(key) });
  },

  // creates the run folders an agent with commands may write to; the temp folder (#414) comes from
  // the machine adapter: none in a simulation
  prepareRunDirs(runDirs) {
    const tmpDir = path.join(this.runDir, 'tmp');
    for (const dir of runDirs) if (dir !== tmpDir) fs.mkdirSync(dir, { recursive: true });
    if (runDirs.includes(tmpDir)) this.machine.runTmp(this.runDir);
  },

  // #327: the settings' language ({ agents, issues }) now, or null (English); read at each turn.
  // #420: plus `repository`, the run's repository's own language (.craftorio/project.yaml), read once per folder
  languageSetting() {
    const chosen = this.language?.() || null;
    const repository = this.repositoryLanguageCode();
    return repository ? { ...(chosen || {}), repository } : chosen;
  },

  // #420: the content language the run's repository (its worktree, else repo_path) sets, or null; #612 without a
  // saved one, the language its README, recent commits and the run's issues (inputs.task, their titles and
  // bodies) are written in. #795 a separate documents repository (inputs.docs_repo, write-doc's worktree): the
  // product's (inputs.project_path), whose language the documents are written in
  repositoryLanguageCode() {
    const product = this.inputs?.docs_repo && this.inputs?.project_path;
    const folder = product || this.ctx?.worktree_dir || this.inputs?.repo_path;
    if (!folder || typeof folder !== 'string') return null;
    if (this._repositoryLanguage?.folder !== folder) {
      const issuesText = typeof this.inputs?.task === 'string' ? this.inputs.task : '';
      this._repositoryLanguage = { folder, code: contentLanguage(folder, issuesText) };
    }
    return this._repositoryLanguage.code;
  },

  // #327: the AI agents' language code now ('en' when unset)
  agentsLanguageCode() {
    return Language.agentsLanguage({ language: this.languageSetting() });
  },

  // #795: the language of the document a write-doc run writes: the repository's, else the agents'; null for the other
  // workflows (their output instruction is unchanged). #804 told by the workflow, the one rule for a write-doc run,
  // never by an output field. Not by writesDocsRepo: a write-doc run may keep its documents in the project, and
  // sdlc-record writes the documents repository without answering a document
  documentsLanguageCode() {
    return isWriteDocRun(this) ? this.repositoryLanguageCode() || this.agentsLanguageCode() : null;
  },

  // #45: the file with the repository's instructions for an isolated session whose CLI loads none by
  // itself (Claude Code), or null. Composed once per session, so its turns all get the same text;
  // the session's record and a log line say which files it holds ("none" too: losing them is seen).
  // ownArgs: the workflow's own arguments; an appended system prompt there is the CLI's only one.
  // A simulation reads no repository.
  sessionInstructions(session, agent, { providerType, isolated, ownArgs }) {
    const flags = registry.byType(providerType)?.instructionsFlags;
    if (!flags || !isolated || this.machine.simulated) return null;
    if (session.instructions === undefined) {
      const own = ownArgs.find((a) => flags.includes(String(a).split('=')[0]));
      const inputs = this.ctx.inputs || {};
      const root = own ? null : instructionsRoot(this.workingDir(agent), {
        runDir: this.runDir, roots: [this.worktree?.dir, this.ctx.worktree_dir, inputs.project_path, inputs.repo_path],
      });
      const { files, text, refused, overCap = [] } = root
        ? composeInstructions(root, parseExpectedFiles(String(inputs.task || '')))
        : { files: [], text: '', refused: [] };
      let file = null;
      if (files.length) {
        file = path.join(this.runDir, 'instructions', `${session.id}.md`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
      }
      session.instructions = { files, file };
      const none = own ? `none: the workflow's own arguments have ${own}` : root ? `none: no CLAUDE.md or AGENTS.md of the repository in ${root}` : 'none: the agent works in no repository';
      this.emitEvent('log', {
        level: own || refused.length || overCap.length ? 'warn' : 'info', kind: 'instructions', agent: session.agent, session_id: session.id, files, refused,
        message: `[${session.agent}] ${session.id} project instructions: ${files.join(', ') || none}${refused.length ? ` · not followed, outside the repository: ${refused.join('; ')}` : ''}${overCap.length ? ` · left out: over the cap: ${overCap.join('; ')}` : ''}`,
      });
    }
    return session.instructions.file;
  },

  // #43: the workspace's own instruction files (its AGENTS.md is the Oracle's), left out of a CLI that loads
  // the folders above its own. The CLI takes one settings flag: the workflow's own keeps its place, and the
  // log warns when nothing else keeps the files out (not isolated).
  workspaceExcludes(session, { providerType, isolated, ownArgs }) {
    const flag = registry.byType(providerType)?.settingsFlag;
    if (!flag || this.machine.simulated) return [];
    if (!ownArgs.some((a) => String(a).split('=')[0] === flag)) return instructionsExcludes(path.dirname(path.dirname(this.runDir)));
    const key = `${session.agent}|${flag}`;
    if (!isolated && !this.capsLogged.has(key)) {
      this.capsLogged.add(key);
      this.emitEvent('log', {
        level: 'warn', kind: 'instructions', agent: session.agent, session_id: session.id,
        message: `[${session.agent}] the workflow's own arguments have ${flag}: the workspace's AGENTS.md may load (add it to claudeMdExcludes there)`,
      });
    }
    return [];
  },

  // #427: what the PRs and commits of this run's agents say about who made them ({ pr, commit }), for a CLI whose
  // settings flag carries an attribution (Claude Code's `attribution`); none in a simulation, nor when the workflow's
  // own arguments hold that flag (the CLI takes one, #43)
  sessionAttribution({ providerType, ownArgs }) {
    const flag = registry.byType(providerType)?.settingsFlag;
    if (!flag || this.machine.simulated || ownArgs.some((a) => String(a).split('=')[0] === flag)) return null;
    return {
      pr: `🤖 Opened by Craftorio (run ${this.runId}) · built with Claude Code`,
      commit: `Generated-by: Craftorio (run ${this.runId}) with Claude Code`,
    };
  },

  // opts.attachments: images for this turn ([{ name, path }] in the run folder, #129); a provider that
  // cannot open images still gets their paths, with one warning per step and agent.
  async agentTurn(agentName, prompt, turnOpts = {}) {
    // continued: { after, cuts } when this turn continues a visit whose previous turn was cut by its budget (#302)
    const { stepId, skills: stepSkills = [], capabilities: stepCaps, retry = false, guarded = false, attachments = [], continued = null } = turnOpts;
    let { hint } = turnOpts;
    const def = this.wf.agents[agentName];
    if (!def) throw new Error(`Unknown agent: ${agentName}`);
    const agent = { ...(this.wf.defaults || {}), ...def };
    const strictRetrospective = !!this.retrospectiveTrigger;
    const providerType = this.wf.providers?.[agent.provider]?.type;
    const mode = agent.session || 'persistent';
    const persistent = mode === 'persistent';
    // agent skills go in the system prompt (1st turn); step skills, in the step prompt
    const agentSkills = this.loadSkills(this.skillNames(agent.skills || []));
    // #302: the turn's request budget (an empty templated value: none)
    const budget = this.turnRequestBudget(agent, agentName, providerType);

    // the conversation grew above max_context in its last turn: continue in a fresh one
    if (persistent && !retry && this.rotate.has(agentName)) {
      this.rotate.delete(agentName);
      const old = this.sessions.get(this.agentSessions.get(agentName));
      if (old) this.closeSession(old, 'success');
      this.agentSessions.delete(agentName);
    }
    // #247 `fresh_after_idle` (e.g. 55m, the prompt cache's lifetime): a persistent agent idle longer
    // than that (a long gate wait) continues in a fresh session from its handoff note; resuming would
    // rewrite its whole context at the cache-write price (the lesson of #244)
    const idleMax = persistent && !retry && agent.fresh_after_idle !== undefined ? parseDuration(agent.fresh_after_idle, null) : null;
    const warm = idleMax ? this.sessions.get(this.agentSessions.get(agentName)) : null;
    if (warm?.lastTurnAt && Date.now() - warm.lastTurnAt > idleMax && this.handoffNotes.has(agentName)) {
      this.closeSession(warm, 'success');
      this.agentSessions.delete(agentName);
      this.emitEvent('log', {
        level: 'info', kind: 'idle_rotation', agent: agentName, step_id: stepId,
        message: `[${agentName}] idle for ${Math.round((Date.now() - warm.lastTurnAt) / 60e3)} min (fresh_after_idle ${agent.fresh_after_idle}): this turn starts a fresh session from its handoff note`,
      });
    }
    this.leaveOutSession(agentName, agent); // #912
    // the provider this turn starts, chosen by the run's machine adapter (#353): the simulated one
    // gives every agent the mock provider, its session records the agent's own as `simulates`
    const provider = this.machine.provider(agent, this.wf.providers);
    const simulated = this.machine.simulated;
    let session = persistent ? this.sessions.get(this.agentSessions.get(agentName)) : null;
    if (!session) {
      // #262: the first session after a fallback records what it fell back from
      const fallback = this.fallbackAt.get(agentName);
      // #312: the provider account it runs on (packages/engine/engine/run/accounts.js), the same in a simulation
      const account = await this.turnAccount(agentName, agent, stepId, def);
      // #912: no account of its provider can take the work and the agent moved to its fallback: the turn starts again there
      if (account?.fellBack) return this.agentTurn(agentName, prompt, turnOpts);
      session = this.openSession({
        agent: agentName, provider: simulated ? 'mock' : agent.provider, model: agent.model, effort: agent.effort || null,
        parentId: this.orchestrator.id, stepId, mode, simulates: simulated ? agent.provider : null, fallbackFrom: fallback?.pending || null, account,
      });
      if (fallback) fallback.pending = null;
      if (persistent) this.keepAgentSession(agentName, agent, session);
      this.resumeSession(agentName, session, persistent);
    }
    // #651: turnOpts.cutTurn, what the agent's turn a stop or a crash cut left (resume.js lostTurnNote): this
    // first turn after it goes on in its conversation when the provider kept it
    this.continueCutConversation(session, turnOpts.cutTurn);

    const turn = ++session.turns;
    const wantNote = mode !== 'ephemeral' && !retry;
    // a fresh session of an agent that already worked in this run (or the run it resumes) starts from its note
    const note = turn === 1 ? this.handoffNotes.get(agentName) : null;
    const parts = [];
    const caps = capabilities.merge(agent.capabilities, stepCaps);
    // agents with commands: the folders they may write to, and how to run commands unattended
    const runDirs = capabilities.runDirs(caps, this.runDir);
    this.prepareRunDirs(runDirs);
    // #200: the shared Cargo target; no sccache in a sandbox without network (it talks to its server)
    const { RUSTC_WRAPPER, ...buildEnv } = this.buildEnv || {};
    const noNetwork = !!caps && !!registry.byType(providerType)?.sandboxNoNetwork;
    const agentEnv = { ...capabilities.agentEnv(this.scratchWorkspace(), this.workers, { scripts: this.ignoreInstallScripts === false }), ...buildEnv, ...(RUSTC_WRAPPER && !noNetwork ? { RUSTC_WRAPPER } : {}) };
    if (strictRetrospective) agentEnv.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(capabilities.RETROSPECTIVE_OUTPUT_TOKENS);
    const shotsDir = hint?.visit ? evidence.roundDir(this.runDir, stepId, hint.visit) : null;
    const commands = capabilities.commandGuide(caps, this.runDir, agentEnv, shotsDir);
    const commandsGuide = commands && [commands, this.depsGuide()].filter(Boolean).join('\n');
    // #353: on Windows every agent, read-only too, is told to read files as UTF-8 in PowerShell
    const guide = [commandsGuide, capabilities.encodingGuide()].filter(Boolean).join('\n');
    // node_modules linked from the shared cache (#198): Claude refuses `npm ci` and deleting it
    const depsLinked = !!this.deps?.worktree?.entry;
    // a skill both the agent and the step name goes in once, with the step prompt (#720)
    const stepSkillNames = new Set(stepSkills.map((sk) => sk.name));
    const systemSkills = agentSkills.filter((sk) => !stepSkillNames.has(sk.name));
    if (turn === 1 && (agent.system_prompt || systemSkills.length || guide)) {
      const system = [render(agent.system_prompt, this.ctx).trim(), guide, ...systemSkills.map((sk) => skillPrompt(sk, agentName))].filter(Boolean).join('\n\n');
      parts.push(`<system>\n${system}\n</system>`);
    }
    if (note && continued) {
      parts.push(`<handoff_note>\n${note.text}\n</handoff_note>\nThis step continues in a fresh session: continued after ${continued.after} requests; your note is above`
        + ` (your turn reached its request budget). The code is in git: re-read only the files you need.`);
    } else if (note) {
      parts.push(`<handoff_note>\n${note.text}\n</handoff_note>\nThis is a fresh session. The note above is what you wrote at the end of your previous turn in this run`
        + ` (step ${note.step}, visit ${note.visit}). The code is in git: re-read only the files you need.`);
    }
    // #276: what the memory guard stopped during this agent's previous turn, so it is not rerun unchanged
    const stops = this.memoryNotes.get(agentName);
    if (stops?.length) {
      this.memoryNotes.delete(agentName);
      parts.push(stops.map((s) => `The orchestrator stopped \`${s.commandLine}\` at ${gib(s.bytes)} GB for passing the memory limit`
        + ` (${gib(s.limitBytes)} GB per process). Do not run it again unchanged: find why it grows (e.g. a failing assertion that formats a huge object) or run a smaller part of it.`).join('\n'));
    }
    // #327: the agents and issues languages, read at each turn (a change applies from the next one)
    const language = this.languageSetting();
    parts.push(...languagePart(prompt, Language.languageLine({ language })));
    parts.push(wantNote ? `${prompt}\n\n---\n${handoffInstructions(Language.agentsLanguage({ language }))}` : prompt);
    const fullPrompt = parts.join('\n\n');

    // capabilities + isolation → this CLI's flags (see capabilities.js); cli_args still apply on top
    const isolated = agent.isolation !== false;
    const denyEdits = guarded ? this.wf.tests_paths || testPaths.TESTS_PATHS : [];
    const denyCommands = depsLinked ? capabilities.DEPS_DENIED_COMMANDS : [];
    // cli_args may be keyed by provider when the provider is picked at run time
    const cliArgs = Array.isArray(agent.cli_args) ? agent.cli_args : agent.cli_args?.[agent.provider] || [];
    const own = { providerType, isolated, ownArgs: [...cliArgs, ...(provider?.args || [])] };
    const instructionsFile = this.sessionInstructions(session, agent, own);
    const instructionsExcludes = this.workspaceExcludes(session, own);
    const attribution = this.sessionAttribution(own);
    // #116: a linked worktree's git metadata lives outside its folder; a sandboxed writer must reach it to commit
    // #200 (#89): and the shared Cargo target, outside the worktree, to build
    const wt = this.worktree;
    const cargo = buildEnv.CARGO_TARGET_DIR;
    const writableRoots = [...new Set([...gitWritableRoots(wt), ...(cargo && !(wt?.dir && isUnder(wt.dir, cargo)) ? [cargo] : [])])];
    const capOptions = { caps, isolated, mcpServers: this.wf.mcp_servers || {}, denyEdits, denyCommands, runDir: runDirs.length ? this.runDir : null, env: agentEnv, instructionsFile, instructionsExcludes, writableRoots, attribution };
    const { args: capArgs, notes } = strictRetrospective
      ? capabilities.bareClaudeArgs(capOptions)
      : capabilities.providerArgs(providerType, capOptions);
    // #302: only a CLI with a request limit per turn can stop a turn after n requests (claude --max-turns)
    const enforced = budget && !!registry.byType(providerType)?.requestLimit;
    if (budget && providerType && !enforced) notes.push(`max_requests (${budget}) not enforceable: ${providerType} has no request limit per turn`);
    const capsKey = `${agentName}|${capabilities.describe(caps)}|${guarded}`;
    if (!this.capsLogged.has(capsKey)) {
      this.capsLogged.add(capsKey);
      this.emitEvent('log', {
        level: 'info', kind: 'capabilities', agent: agentName,
        message: `capabilities: ${agentName} (${providerType || agent.provider}, ${isolated ? 'isolated' : 'not isolated'}): ${capabilities.describe(caps, providerType || agent.provider)}${guarded ? ' · test files: not editable' : ''}${notes.length ? ` · not enforced: ${notes.join('; ')}` : ''}`,
      });
    }
    // The provider's `skill_args` grants read access to each skill's folder, which lives
    // outside the working_dir (e.g. claude --add-dir <folder>), and to the folders it `reads` (#300). Every turn.
    const skillDirs = [...new Set([...agentSkills, ...stepSkills].flatMap((sk) => [sk.path, ...(sk.reads || []).map((r) => r.path)]).concat(readDirsOf(agent, this.ctx)))];
    const skillArgs = skillDirs.flatMap((dir) => (provider?.skill_args || []).map((a) => render(a, { skill_dir: dir })));
    const baseArgs = capabilities.dedupeFlags([...capArgs, ...cliArgs, ...skillArgs], provider?.args || []);
    // a --max-turns of the provider or cli_args wins over the budget
    const ownLimit = [...baseArgs, ...(provider?.args || [])].includes('--max-turns');
    if (strictRetrospective && ownLimit) throw new Error('Automatic retrospective cannot override its model request limit.');
    const limitArgs = (n) => (enforced && !ownLimit ? ['--max-turns', String(n)] : []);
    const extraArgs = [...baseArgs, ...limitArgs(budget)];

    const visit = this.ctx.steps[String(stepId).split(':')[0]]?.visits || 0;
    // the agent's own provider (not `mock`): the simulation's usage_limits match it (#262)
    // maxRequests: the enforced budget (the simulation's request_budget ends a turn on it)
    // account: the session's account name (#312: the simulation's "<provider>@<account>" usage_limits)
    hint = { ...(hint || { stepId, visit }), handoff: wantNote, provider: agent.provider, providerType, account: session.account, maxRequests: enforced && !ownLimit ? budget : null };
    // simulation: which answer of this step this is (mockSequences.invalid_answers: { step: n } makes the first n invalid)
    if (simulated) { this.mockCalls ??= {}; hint.call = this.mockCalls[hint.stepId] = (this.mockCalls[hint.stepId] || 0) + 1; }

    const imagesKey = `${stepId}|${agentName}`;
    // the configured provider's type, so a simulation warns like the real run would
    if (attachments.length && !imageInput(providerType || provider?.type) && !this.imagesWarned.has(imagesKey)) {
      this.imagesWarned.add(imagesKey);
      this.emitEvent('log', {
        level: 'warn', kind: 'attachments_unsupported', step_id: stepId, agent: agentName, provider: providerType || agent.provider,
        message: `[${agentName}] ${stepId}: ${providerType || agent.provider} cannot open attached images; it only gets their paths (${attachments.map((f) => f.name).join(', ')})`,
      });
    }
    // accountEnv: the CLI process's config-folder variable of the session's account (#312), not agentEnv
    // envPlatforms / envPassthrough (#470): which platform tokens and declared variables reach the CLI
    const call = {
      session, agentName, agent, provider, extraArgs, agentEnv, accountEnv: this.sessionAccountEnv(session, providerType), stepId, hint, attachments,
      envPlatforms: capabilities.platformsOf(caps), envPassthrough: this.envPassthrough(),
    };
    let res;
    try {
      res = await this.workingTurn(call, turn, fullPrompt); // #644: work, even while the run waits for its PR
    } catch (e) {
      // #312 / #262: out of credits / past its usage limit: the next account of the provider, else the
      // fallback chain, else a wait for credits, each in a fresh session (packages/engine/engine/run/accounts.js);
      // #912: the same at the account's own limits with Accounts v2 on
      return this.recoverTurn(e, { session, persistent, agentName, agent, def, providerType, stepId, prompt, turnOpts });
    }

    // metrics: context at the start and peak of the turn, tokens, and whether they were wasted
    const rec = {
      agent: agentName, step: stepId, visit, session: session.id, mode, fresh: turn === 1,
      context_start: res.context.start, context_peak: res.context.peak,
      tokens: totalTokens(res.usage), cost_usd: (res.costUsd || 0) + (res.stoppedCostUsd || 0), subagent_calls: res.tools.subagents || 0,
      waste: res.tools.ran === 0 && res.tools.denials > 0 ? 'refused' : null,
    };
    this.turnLog.push(rec);
    res.turnRec = rec;
    session.lastTurnAt = Date.now();
    if (res.cut) return this.continueAfterCut({ call: { ...call, extraArgs: [...baseArgs, ...limitArgs(WRAP_UP_REQUESTS)] }, rec, res, budget, prompt, turnOpts });
    const max = persistent && !retry ? parseTokens(render(String(agent.max_context ?? ''), this.ctx)) : null;
    if (max && res.context.peak > max) {
      this.rotate.add(agentName);
      this.emitEvent('log', {
        level: 'info', kind: 'context_rotation', agent: agentName, step_id: stepId, context: res.context.peak, max_context: max,
        message: `[${agentName}] context reached ${kTokens(res.context.peak)} (max_context ${kTokens(max)}): its next turn starts a fresh session from its handoff note`,
      });
    }
    if (wantNote) {
      const needed = mode === 'handoff' || this.rotate.has(agentName);
      let text = res.handoff;
      if (!text && needed) text = await this.requestHandoffNote(call, rec);
      let fallback = false;
      if (!text && needed) {
        fallback = true;
        text = `- (No handoff note: the agent did not write one.)\n- Its last answer (step ${stepId}), shortened:\n\n${String(res.text || '').slice(0, 1500)}`;
      }
      if (text) this.saveHandoff({ agentName, stepId, visit, session, text, fallback });
    }
    if (!persistent) this.closeSession(session, 'success');
    // #320: the snapshot after the whole turn (its note saved, its last request done)
    else this.emitEvent('session.updated', { session_id: session.id, session: this.snapshot(session) });
    return res;
  },

  // a persistent agent's new session: its next turns go on in it
  keepAgentSession(agentName, agent, session) {
    this.agentSessions.set(agentName, session.id);
    // #320: shown in the session's cache state (a fresh session from the note past this idle time)
    if (agent.fresh_after_idle !== undefined) session.freshAfterIdleMs = parseDuration(agent.fresh_after_idle, null);
  },

  // A turn that ended without its note, when the next one needs it: one cheap follow-up in the
  // same provider conversation asking only for the note.
  async requestHandoffNote(call, rec, ask = HANDOFF_ONLY) {
    const { session } = call;
    if (!session.providerSessionId) return null;
    try {
      const res = await this.workingTurn({ ...call, hint: { ...call.hint, handoffOnly: true }, attempts: 1, attachments: [] }, ++session.turns, ask);
      rec.tokens += totalTokens(res.usage);
      rec.cost_usd += (res.costUsd || 0) + (res.stoppedCostUsd || 0);
      const plain = String(res.text || '').trim();
      return res.handoff || (plain && !plain.includes('```') ? plain.slice(0, 4000) : null);
    } catch (e) {
      session.status = 'idle';
      this.emitEvent('log', { level: 'warn', message: `[${call.agentName}] could not get a handoff note: ${e.message}` });
      return null;
    }
  },

  turnRequestBudget(agent, agentName, providerType) {
    const budgetText = agent.max_requests === undefined ? '' : render(String(agent.max_requests), this.ctx).trim();
    const budget = budgetText ? parseRequests(budgetText) : null;
    if (budgetText && !budget) throw new Error(`Agent "${agentName}": max_requests must be a whole number of model requests such as 40 (got "${budgetText}").`);
    if (this.retrospectiveTrigger && (budget !== 1 || !registry.byType(providerType)?.requestLimit)) {
      throw new Error('Automatic retrospective requires a provider configured to enforce one model request.');
    }
    return budget;
  },

  // #302: a turn that ended on its request budget (max_requests) produces no output: one wrap-up
  // request in the same conversation (commit, then the note; its cost is the cut turn's), then the
  // same step visit continues in a fresh session from that note. Not an attempt, a retry or a stall;
  // the MAX_CUTS-th cut of a visit fails the step.
  async continueAfterCut({ call, rec, res, budget, prompt, turnOpts }) {
    if (this.retrospectiveTrigger) throw new Error('Automatic retrospective exhausted its one model request.');
    const { session, agentName, stepId } = call;
    const cuts = (turnOpts.continued?.cuts || 0) + 1;
    Object.assign(rec, { cut: true, requests: res.requests });
    this.emitEvent('log', {
      level: 'info', kind: 'context_budget', agent: agentName, step_id: stepId, requests: res.requests, max_requests: budget, context_peak: res.context.peak ?? 0,
      message: `[${agentName}] ${stepId}: the turn reached its request budget (${res.requests} requests, context ${kTokens(res.context.peak ?? 0)}): it wraps up and the step continues in a fresh session (cut ${cuts}/${MAX_CUTS})`,
    });
    const note = await this.requestHandoffNote(call, rec, WRAP_UP);
    // Stop pressed during the wrap-up: no continuation
    if (this.abort.signal.aborted) { this.closeSession(session, 'failed'); throw new Error('Cancelled'); }
    const text = note || `- (No handoff note: the turn was cut after ${res.requests} requests and its wrap-up wrote none.)\n- Re-read \`git status\` and \`git log\` to see where it stopped.`;
    this.saveHandoff({ agentName, stepId, visit: rec.visit, session, text, fallback: !note });
    this.closeSession(session, 'success');
    if (this.agentSessions.get(agentName) === session.id) this.agentSessions.delete(agentName);
    this.rotate.delete(agentName);
    if (cuts >= MAX_CUTS) throw new Error(`[${agentName}] ${stepId}: the budget was reached ${MAX_CUTS} times in one visit (max_requests ${budget}): the step stops.`);
    // #368: paused: no continuation turn; Resume starts the agent's fresh session from this note
    if (this.pausing) throw pausedError();
    const next = await this.agentTurn(agentName, prompt, { ...turnOpts, continued: { after: res.requests, cuts } });
    next.cutRecs = [rec, ...(next.cutRecs || [])];
    return next;
  },

  // runs/<id>/handoffs/<step>-v<visit>-<agent>.md, one per turn (a second turn of the same visit,
  // e.g. a delegation, gets -2, -3...). The latest one per agent starts its next fresh session.
  saveHandoff({ agentName, stepId, visit, session, text, fallback }) {
    const dir = path.join(this.runDir, 'handoffs');
    const base = `${String(stepId).replace(/[^A-Za-z0-9_.-]+/g, '-')}-v${visit}-${agentName}`;
    let file = path.join(dir, `${base}.md`);
    for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${base}-${n}.md`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, `# Handoff note: ${agentName}\n\n_Step ${stepId}, visit ${visit}, session ${session.id}, ${new Date().toISOString()}_\n\n${text.trim()}\n`);
    this.handoffNotes.set(agentName, { text: text.trim(), step: stepId, visit, path: file });
    this.emitEvent('handoff.saved', { agent: agentName, step_id: stepId, visit, session_id: session.id, path: file, note: text.trim(), fallback: fallback || undefined });
  },
};


// #259 `read_dirs` of an agent: folders it reads besides its working_dir (templates; an empty one is dropped),
// e.g. the product repository for a writer working in a separate documents repository; read like a skill's folder
function readDirsOf(agent, ctx) {
  return [].concat(agent.read_dirs || []).map((d) => render(String(d), ctx).trim()).filter(Boolean);
}

module.exports = {
  BUNDLED_SKILLS,
  gitWritableRoots,
  methods,
  OUTPUT_LANGUAGE,
};
