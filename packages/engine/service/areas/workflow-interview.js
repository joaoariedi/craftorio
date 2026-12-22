// Service area (#487): the Ways of working interview of a project. workflowInterview runs the
// ways-of-working analysis seed (seeds/ways-of-working/seed.md, one read-only Oracle turn through
// packages/engine/service/seed-runs.js, the same run the Architecture tab's seeds:run makes: saved under
// <workspace>/architecture/, so seeds:estimate, seeds:list and seeds:history see it, and refused as
// busy while that seed already runs on the project) and answers its profile, the evidence behind each
// field and the questions the profile leaves open (packages/engine/domains/workflow/workflow-compose.js openQuestions).
// #640: the free profile is always read first from the project's git history (authors, merges) and files
// (test and check commands, languages); the model only fills the fields it leaves null (the release
// style), and the fields git settles keep git's value. Under CRAFTORIO_SIMULATION_ONLY, or with no
// field left open, no model is called (the seed's simulated run is saved) and the open fields stay open.
// workflowCompose builds the workflow set from the last profile and the owner's answers, its manifest
// merged into the repository's .craftorio/project.yaml; only with write: true are the files written to
// the project's .craftorio/ (never committed: the owner commits) and the project's set updated.
// #733: workflowInterviewLast reads the last saved run (the onboarding's profile job is the same
// interview) without running anything; workflowInterviewState is the running seed's state (seed-runs.js
// runState) the drawer's loader polls.
// #781: workflowInterviewState also says the interview's phases, what the wizard's activity lines read:
// phases: { git: { status, found: { commits, merges, tags, authors } }, files: { status, found: { languages,
// testCommand, ci } }, oracle: { status, since, reading } }; status: pending | running | done | failed | not-needed
// (oracle only: no model turn). Kept in this engine until the next interview; absent before the first one.
// #74: workflowInterview({ free: true }), the onboarding's read after the clone, never calls a model: with a field
// left open it saves no run and answers git's profile with needsOracle: true (or the project's last real answer,
// with its cost); workflowInterviewEstimate says what the interview may cost before it runs. Both say costUsd.
// #140: workflowInterview({ onItem }) gets the Oracle turn's items (the onboarding's analysis log).
// #844: the free profile tells the truth: authors are people (identities with one name or one e-mail merged),
// the mode is weighed by who merges (outside pull requests merged by an owner who pushes straight to main are a
// local flow), and a repository with no test command and no test file has tests 'none'.
// #581: how a team works: robots are not people; squashed pull requests (the number closing the subject, committed by
// the platform) count as merges; an `upstream` remote is a fork; several people with no merge and no pull request are
// a doubt (mode null, asked), never Local; profile.baseBranch / releaseBranch say where work enters and where a version
// goes, by what each branch does (domains/releases/branch-roles.js), more than two long-lived branches listed in
// evidence.branches.fixed; evidence.mode / baseBranch / releaseBranch carry their reason ({ seen, where }), null
// values too. The branch fields never call the model. A folder with no repository: mode null, its files listed by
// hand, no python -m pytest guessed (project-run-defaults.js testCommandOf).

const fs = require('fs');
const os = require('os');
const path = require('path');
const builder = require('../../domains/workflow/workflow-builder');
const compose = require('../../domains/workflow/workflow-compose');
const oracleSeeds = require('../../domains/oracle/oracle-seeds');
const projects = require('../../domains/project/projects');
const seedRuns = require('../seed-runs');
const seeds = require('../../domains/seed/seeds');
const simulation = require('../../engine/simulation');
const { checkCommand } = require('../../engine/check-step');
const { ciKindOf } = require('../../engine/ci-triggers');
const {
  detectLanguage,
  projectBaseBranch,
} = require('../../domains/project/project-inputs');
const {
  GIT_PROFILE: GIT_ONLY,
  projectFacts,
  testsKindOf,
  WAYS_OF_WORKING: SEED_ID,
} = require('../../domains/project/project-run-defaults');
const { firstBuild } = require('@craftorio/shared/default-workflow');
const { loadWorkflow } = require('../../engine/workflow');
const {
  MANIFEST_FILE,
  projectDirOf,
  readManifest,
} = require('../../domains/project/project-manifest');
const { inProjectDir } = require('@craftorio/shared/project-dir');
const { clientError } = require('../common');

// #581 / #844: what git tells of the people and of how changes land (#599: shared with the import's readings)
const {
  gitHistory,
  importReadings,
} = require('../../domains/project');

const { historyAnswersOf, shortlogOf, teamLandingOf } = gitHistory;

const count = (out) => (out == null ? 0 : out.split('\n').filter((l) => l.trim()).length);

// #630: what the project's CI checks: none (no CI files), release (main or tags only), pr+release
// (pull or merge requests too); #184: read from the triggers (engine/ci-triggers.js), not from words in the files;
// #579: for the branch the project works on (projectBaseBranch), whatever its name (develop, trunk); #581: with no
// saved one, the work branch the history says (`base`) before the default branch
const ciOf = async (project, base = null) => ciKindOf(project.folder, { base: str(project.runDefaults?.base_branch) || base || await projectBaseBranch(project) });

const str = (v) => (v == null ? '' : String(v).trim());

// #291: the formatter whose config the repository holds ('prettier': a .prettierrc*, a prettier.config.* or a
// `prettier` key in package.json), or null; what step 3's style adjustment reads (domains/project/project-onboarding.js)
const PRETTIER_FILE = /(^|\/)(\.prettierrc(\.\w+)?|prettier\.config\.\w+)$/m;
function formatterOf(folder, files) {
  if (PRETTIER_FILE.test(String(files || ''))) return 'prettier';
  try {
    return Object.hasOwn(JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')) || {}, 'prettier') ? 'prettier' : null;
  } catch { return null; } // no package.json, or not JSON
}

// The profile of a simulated analysis: what git and the project's files tell without a model; no release style.
// #781: onGit({ commits, merges, tags, authors }) once git answered, before the files are read
async function simulatedProfile(project, onGit = null) {
  const folder = project.folder;
  // #581: what the CI deploys from tells the production branch when the merges do not; a topic in checkout is no
  // default branch
  const branches = await importReadings.branchRolesOf(folder);
  // #581: how changes land is read where work enters (the base branch: develop after a fast-forward release), else HEAD
  const history = await historyAnswersOf(folder, branches.base, { fromFiles: project.fromFiles === true });
  const { authors, commits, tags, head, files } = history;
  // #581: robots left out before people are counted
  const { authorList, team, merges: nMerges, squashes, landing } = teamLandingOf({ ...history, repo: Number(commits) > 0 });
  const nAuthors = team.count;
  const shas = head && Number(commits) ? [head] : [];
  onGit?.({ commits: Number(commits) || 0, merges: nMerges, tags: count(tags), authors: nAuthors });
  // #581: a folder git cannot list is listed from its files; no python -m pytest guessed without a test file; #844: no
  // test command and no test file: no tests, never an invented unit style
  const { tests, testCommand, e2eCommand } = testsKindOf(folder, files);
  const formatter = formatterOf(folder, files);
  return {
    // #630: the ways of working the set is composed from (mode, ci, tests, e2eCommand); who works on it
    // and how it merged stay in the evidence (`team`, `merge`), as the seed says
    profile: {
      mode: landing.mode,
      // #581: where work starts and enters, and where a version goes (branch-roles.js); null: not known, asked
      baseBranch: branches.base,
      releaseBranch: branches.release,
      release: null,
      testCommand,
      checkCommand: checkCommand(folder),
      ci: await ciOf(project, branches.base),
      tests,
      e2eCommand,
      // #577: `other` (no marker file names a language) leaves the languages open, for the owner to answer
      languages: (detectLanguage(folder) || '').split(',').filter((l) => l && l !== 'other'),
      // #735: backend / frontend / full-stack, from the UI folders, web frameworks and servers found
      kind: projectFacts(folder).kind,
      // #291: only when one is found (step 3 adjusts style)
      ...(formatter ? { formatter } : {}),
    },
    evidence: {
      // #844: authors are people, their git identities apart
      // #581: robots apart (dependency and release bots)
      team: { numbers: { authors: nAuthors, identities: team.identities, robots: shortlogOf(authors).length - authorList.length, commits: Number(commits) || 0 }, commits: shas },
      merge: { numbers: { mergeCommits: nMerges, squashMerges: squashes }, commits: shas },
      mode: { numbers: { authors: nAuthors, mergeCommits: nMerges, squashMerges: squashes, ownerStraightCommits: landing.ownerStraightCommits }, commits: shas, reason: landing.reason },
      // #581: each branch answer with what was seen and where; `fixed`: the long-lived branches
      baseBranch: { reason: branches.reason },
      releaseBranch: { reason: branches.reason },
      branches: { fixed: branches.fixed, reason: branches.reason },
      release: { numbers: { tags: count(tags) }, commits: [] },
    },
    simulated: true,
  };
}

// #640: a field git could not settle (null, or no language found)
const open = (v) => v == null || (Array.isArray(v) && !v.length);
// #581: the branches only git answers (GIT_ONLY, project-run-defaults.js GIT_PROFILE): left open (not known), the
// person says them, never the model; kept in the saved run (`git`) for the run defaults (savedProfile)
// #74: whether a run completes this free profile: git left a field open, outside a simulation
const leftOpen = (free) => !simulation.simulationOnly() && Object.entries(free.profile).some(([k, v]) => !GIT_ONLY.includes(k) && open(v));

// #630: evidence only, never a profile field (an older seed's answer may still give them)
const EVIDENCE_ONLY = ['merge', 'team'];

// #640: the free profile with the model's answer only in the fields the free one leaves open
function mergeProfile(free, model) {
  const profile = { ...free.profile };
  const evidence = { ...free.evidence };
  for (const k of new Set([...Object.keys(free.profile), ...Object.keys(model.profile)])) {
    if (EVIDENCE_ONLY.includes(k) || GIT_ONLY.includes(k) || !open(free.profile[k]) || open(model.profile[k])) continue;
    profile[k] = model.profile[k];
    if (model.evidence?.[k]) evidence[k] = model.evidence[k];
  }
  return { profile, evidence, simulated: false };
}

module.exports = (ctx) => {
  const root = () => seedRuns.seedsRoot(ctx);
  const projectOf = (projectId) => seedRuns.projectOf(ctx, projectId);
  const phases = new Map(); // #781: project id → its last interview's phases

  // #781: a new interview's phases; one refused as busy leaves the running interview's alone
  function startPhases(p) {
    const at = { git: { status: 'running' }, files: { status: 'pending' }, oracle: { status: 'pending' } };
    if (!seedRuns.runState(ctx, p, SEED_ID).running) phases.set(p.id, at);
    return at;
  }

  // the last ways-of-working run's { profile, evidence } over the free profile (`free`: already read), or null
  async function lastProfile(p, free = null) {
    const last = oracleSeeds.listSeedRuns(root(), p.id, SEED_ID)[0];
    if (!last) return null;
    const saved = oracleSeeds.readSeedRun(root(), p.id, SEED_ID, last.date);
    const model = saved?.model || {};
    const found = model.profile && typeof model.profile === 'object'
      ? mergeProfile(free || await simulatedProfile(p), { profile: model.profile, evidence: model.evidence || {} })
      : model.simulated ? free || await simulatedProfile(p) : null;
    return found && withAnsweredBranches(found, saved?.git);
  }

  // #581: the branches git left open (not known) take the person's answer kept with the run (`git`, workflowCompose)
  function withAnsweredBranches(found, kept) {
    const answered = GIT_ONLY.filter((k) => open(found.profile[k]) && str(kept?.[k]));
    if (!answered.length) return found;
    return { ...found, profile: { ...found.profile, ...Object.fromEntries(answered.map((k) => [k, str(kept[k])])) } };
  }

  // #581: the branches the person answered, kept in the last run's `git` beside what git read: the run defaults
  // read them there (project-run-defaults.js savedProfile), so a run starts from the answered base branch; also
  // under `git.answered`, so a new analysis carries them over (gitOfRun)
  function keepAnsweredBranches(p, answers) {
    const answered = Object.fromEntries(GIT_ONLY.filter((k) => str(answers?.[k])).map((k) => [k, str(answers[k])]));
    const last = oracleSeeds.listSeedRuns(root(), p.id, SEED_ID)[0];
    if (!last || !Object.keys(answered).length) return;
    const saved = oracleSeeds.readSeedRun(root(), p.id, SEED_ID, last.date);
    const kept = saved?.git || {};
    oracleSeeds.annotateSeedRun(root(), p.id, SEED_ID, last.date, { git: { ...kept, ...answered, answered: { ...(kept.answered || {}), ...answered } } });
  }

  // #581: the `git` a new run keeps: the branches git read, a field git leaves open taking the person's earlier
  // answer (the previous run's `git.answered`), so a new analysis never drops it
  function gitOfRun(free, previous) {
    const answered = previous?.git?.answered || {};
    const git = Object.fromEntries(GIT_ONLY.map((k) => [k, free.profile[k] ?? (str(answered[k]) || null)]));
    return Object.keys(answered).length ? { ...git, answered } : git;
  }

  // #74: whether a run calls the model for this free profile: it is left open and no tool is recorded
  const needsOracle = (p, free) => leftOpen(free) && !seedRuns.toolOf(p, SEED_ID);

  // #74: the project's last real answer over the free profile, with what it cost, or null; a project imported
  // again under the same id does not take an earlier one's
  async function paidAnswer(p, free) {
    const last = oracleSeeds.listSeedRuns(root(), p.id, SEED_ID)[0];
    if (!last || last.simulated || !seedRuns.sinceCreated(p, last.at)) return null;
    const found = await lastProfile(p, free);
    return found && { ...found, costUsd: last.costUsd };
  }

  /**
   * Runs the analysis → { profile, evidence, questions, simulated, costUsd }, or { refused } (busy, or the Oracle's
   * budget). #74 `free`: no model is called; { ..., needsOracle: true } when the profile waits for one.
   */
  async function workflowInterview({ projectId, free: freeOnly = false, onItem = null }) {
    const p = projectOf(projectId);
    const seed = seeds.readSeed(ctx.ws.seeds, SEED_ID);
    if (!seed) throw clientError(`The analysis seed ${SEED_ID} is missing from the workspace.`);
    const at = startPhases(p);
    try {
      const free = await simulatedProfile(p, (found) => {
        at.git = { status: 'done', found };
        at.files = { status: 'running' };
      });
      const { languages, testCommand, ci } = free.profile;
      at.files = { status: 'done', found: { languages, testCommand, ci } };
      if (freeOnly && needsOracle(p, free)) {
        const paid = await paidAnswer(p, free);
        at.oracle = { status: paid ? 'done' : 'pending' };
        const found = paid || { ...free, simulated: false, needsOracle: true };
        return { ...found, questions: compose.openQuestions(found.profile, found.evidence) };
      }
      const ask = leftOpen(free);
      at.oracle = { status: ask ? 'running' : 'not-needed' };
      const before = oracleSeeds.listSeedRuns(root(), p.id, SEED_ID)[0];
      const previous = before ? oracleSeeds.readSeedRun(root(), p.id, SEED_ID, before.date) : null;
      const out = await seedRuns.runSeed(ctx, { project: p, seed, mock: !ask, onItem });
      if (out.refused) {
        at.oracle = { status: 'failed' };
        return { refused: out.refused };
      }
      // #581: the branches git read (and the person's earlier answers), kept with the run: the run defaults read them
      // (project-run-defaults.js savedProfile)
      oracleSeeds.annotateSeedRun(root(), p.id, SEED_ID, out.date, { git: gitOfRun(free, previous) });
      const found = await lastProfile(p, free);
      if (!found) throw new Error(`The ${SEED_ID} analysis answered no profile.`);
      if (ask) at.oracle = { status: 'done' };
      return { ...found, questions: compose.openQuestions(found.profile, found.evidence), costUsd: out.costUsd ?? null };
    } catch (e) {
      // the phase it stopped at: the first one not ended
      const stopped = ['git', 'files'].find((id) => at[id].status === 'running') || 'oracle';
      at[stopped] = { status: 'failed' };
      throw e;
    }
  }

  /**
   * #74: what the interview may cost, as estimateSeed (seed-runs.js) says it, the other projects' runs too; free also
   * when git settles every field or in a simulation. Runs nothing.
   */
  async function workflowInterviewEstimate({ projectId }) {
    const p = projectOf(projectId);
    const e2e = simulation.e2eOnboardingCosts()?.profile;
    if (Number.isFinite(e2e)) return { costUsd: e2e, free: false, basis: 1 };
    return seedRuns.estimateSeed(ctx, p, SEED_ID, { free: !needsOracle(p, await simulatedProfile(p)), others: true });
  }

  /** #733: the last saved run → { profile, evidence, questions, simulated, date, costUsd }, or null; runs nothing. */
  async function workflowInterviewLast({ projectId }) {
    const p = projectOf(projectId);
    const last = oracleSeeds.listSeedRuns(root(), p.id, SEED_ID)[0];
    if (!last) return null;
    const found = await lastProfile(p);
    if (!found) return null;
    return { ...found, questions: compose.openQuestions(found.profile, found.evidence), date: last.at || null, costUsd: last.costUsd ?? null };
  }

  /** #733: the interview in progress on the project → { running: { since, items, last } | null, error }; #781: and its phases, see the header. */
  async function workflowInterviewState({ projectId }) {
    const p = projectOf(projectId);
    const state = seedRuns.runState(ctx, p, SEED_ID);
    const at = phases.get(p.id);
    if (!at) return state;
    const { running } = state;
    const oracle = at.oracle.status === 'running' && running ? { status: 'running', since: running.since, reading: running.last, tool: running.tool || null } : at.oracle;
    return { ...state, phases: { ...at, oracle } };
  }

  // a composed workflow as the Builder edits it: { mode, spec } (checked by the engine's loader)
  function builderSpec(text) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wow-487-'));
    try {
      const file = path.join(dir, 'workflow.yaml');
      fs.writeFileSync(file, text);
      const doc = loadWorkflow(file);
      const drawn = builder.fromWorkflow(doc);
      return drawn.problems.length ? { mode: 'fixed', spec: builder.describeWorkflow(doc) } : { mode: 'full', spec: drawn.spec };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  /**
   * The workflow set of the project's last profile under the answers: { workflows: [{ name, category,
   * path, yaml, mode, spec }], manifest: { path, yaml }, written }. The manifest keeps the repository's
   * other entries, version and requires (a manifest with errors is refused: the owner fixes it first).
   * write: the files go to the project's folder (uncommitted) and into the project's workflow set.
   */
  async function workflowCompose({ projectId, answers, write = false }) {
    const p = projectOf(projectId);
    const found = await lastProfile(p);
    if (!found) throw clientError('Run the Ways of working analysis first.');
    const existing = readManifest(p.folder);
    if (existing.errors.length) throw clientError(`Fix ${MANIFEST_FILE} first: ${existing.errors.join(' ')}`);
    // #581: a mode left open takes its question's default (a team: never Local)
    const asked = Object.fromEntries(compose.openQuestions(found.profile, found.evidence).filter((q) => q.id === 'mode').map((q) => [q.id, q.default]));
    const set = compose.composeWorkflowSet({ profile: found.profile, answers: { ...asked, ...(answers || {}) }, existing });
    const workflows = set.workflows.map((w) => ({ ...w, ...builderSpec(w.yaml) }));
    if (!write) return { workflows, manifest: set.manifest, written: false };
    const dir = projectDirOf(p.folder);
    for (const f of [...set.workflows, set.manifest]) {
      const file = path.join(p.folder, ...inProjectDir(f.path, dir).split('/'));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, f.yaml);
    }
    keepAnsweredBranches(p, answers);
    // the project's set: the composed workflows replace the ones of the same name
    const names = new Set(set.workflows.map((w) => w.name));
    const next = [...(p.workflows || []).filter((w) => !names.has(w.name)), ...set.workflows.map((w) => ({ name: w.name, origin: 'manifest', category: w.category }))];
    const project = projects.updateProject(ctx.ws.projects, p.id, { workflows: next, ...(p.defaultWorkflow ? {} : { defaultWorkflow: firstBuild(next) }) });
    return { workflows, manifest: set.manifest, written: true, project };
  }

  return {
    workflowCompose,
    workflowInterview,
    workflowInterviewEstimate,
    workflowInterviewLast,
    workflowInterviewState,
  };
};
