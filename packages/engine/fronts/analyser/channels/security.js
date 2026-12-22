// @ts-check
// The Security tab of a project's page (#153, phase 1 #154): security tools run on the project's folder, free
// and deterministic (no agent, no model), and their results kept as findings that become issues.
// - security:tools: a row per tool (packages/engine/domains/security/security-tools.js): whether it applies and
//   what suggested it, whether its CLI is installed (with its install command, domains/machine/install-commands.js),
//   its state (soon, paused: temporarily disabled, not_installed, never, ok, stale: commits since its run, running,
//   failed), its last run.
//   #169: stale counts the commits on origin/<default branch> after its run too (`remoteCommitsSince`: seed-runs.js commitsSince on the remote ref, no fetch).
//   #196: a missing OSV-Scanner or gitleaks with no package manager command (Linux, macOS without Homebrew) has
//   `installDownload`, and `installError` after a failed download (kept in memory until it installs).
// - security:installTool (#196): that download (domains/machine/tool-download.js: the latest GitHub release of the
//   machine's platform and architecture, checked against its published SHA-256, into Craftorio's tools folder, no
//   sudo) → { ok, path } or { ok: false, reason, error }. Never a download in a simulation: the E2E hooks
//   CRAFTORIO_E2E_PLATFORM (the platform the install methods answer for) and CRAFTORIO_E2E_TOOL_DOWNLOAD_ERROR (the
//   simulated download fails with it), else the CLI is found from then on (simulated-clis.js markInstalled).
// - security:run: the tools asked for (default: every one that applies and is installed), one after the other
//   (domains/security/security-run.js), merged into the project's findings (security-findings.js: the same
//   vulnerability from two tools is one finding). #169: the default branch is brought up to its remote first
//   (domains/project/default-branch-update.js, #137's rules); the result's `update` says what it did and names the
//   commit the tools read (null for a folder that is not a repository). One run per project at a time. In a simulation
//   (CRAFTORIO_SIMULATION_ONLY) nothing is started: the recorded outputs of security-demo.js are read.
// - security:findings: the findings with their state (new, known, fixed, accepted) and counts; a filed finding
//   carries where its issue is (ctx.filedPlace of channels/architecture.js: stage, issue and PR state) and is
//   fixed once its issue closed or its PR merged.
// - security:createIssue: a finding filed as an issue with its suggested fix (security-issue.js), with every open
//   finding the same fix closes (one issue for them); `prioritize` also plans it on the Security workflow
//   (#159, workflows/security.yaml: ctx.fileSecurityIssue / ctx.planSecurityIssue of channels/refactor.js), the
//   group's data as the run's inputs (security-workflow.js runInputsOf) and its findings on the item. Never a gate crossed.
//   The item's inputs add the group's advisory ids (`ids`), which the run's final check matches with the package.
//   #161: by default `prioritize` queues the issue for the Product Owner instead (ctx.prioritizeSecurityIssue,
//   `filed.queued`); ctx.securityPlanOf gives the item's plan when the Product Owner's plan is applied.
// - security:packages (#170): the packages of the open findings (security-packages.js suggestPackages: the non-major
//   upgrades of an ecosystem together, each major upgrade, code by rule or folder, each secret, a malicious package
//   first); a prioritized package (its findings filed as one issue) carries `filed`, its place, and an id of its
//   own (`<suggested id>#<issue>`, the suggested id in `suggestedId`): a suggested package of the same rule (a
//   finding left out of it, or found after its run started) shows beside it with the suggested id.
//   #208: a prioritized package whose findings a later scan no longer reports (another change fixed them on the
//   base) stays with `state: 'fixed'` (the others `open`) until its issue is concluded, and its planned roadmap item
//   is skipped as already fixed (ctx.finishFixedSecurityItem of channels/refactor.js), after a security:run, here,
//   and before the roadmap is read or dispatched (ctx.finishFixedSecurityPackages, areas/roadmap.js).
// - security:createPackageIssue (#170): the findings asked (a suggested package's, some maybe unselected, or a
//   package made by hand) filed as ONE issue (where #158 says) and planned as ONE item on the Security workflow with
//   all of them; no Product Owner call (#161), no issue per finding. A package holds one kind of finding (one run's
//   branch, security-workflow.js kindOf): a malicious package and a secret always alone. Findings asked that are
//   filed already as one issue with no item (its planning failed) get that issue planned. The record keeps the
//   suggested `packageId`: a new open finding first seen after it that fits the same package joins its issue (a
//   local issue's text is written again; a platform's issue keeps its text, no edit command) and item (ctx.joinSecurityItem of channels/refactor.js: only while it is planned and never started), after
//   a security:run and on security:packages.
//   #158: a finding of a public repository is never a public issue. The repository's visibility is read first
//   (host.repoVisibility, else the platform's CLI through run-pr.js readRepoVisibility; cached with the project,
//   an hour), unknown counting as public: public/unknown → a local issue (ctx.fileSecurityLocalIssue, never pushed),
//   private/internal → the platform's issue as before. `advisory` (GitHub): a private security advisory draft
//   instead (host.fileSecurityAdvisory, else gh api), a client error when the account lacks the permission. The
//   finding's `filed` says where (`where`: local, advisory, platform) and why (`visibility`); a local issue the
//   sync renumbered is read at its current number (local-backlog.js renumberedFrom).
// - security:acceptRisk / security:reopen: the owner's accepted risk, with a reason and a number of days.
//   A finished Security run whose owner accepted the risk at major_gate (outputs.accepted_risk) marks its
//   findings accepted the same way, for 90 days (#159, run:event listener).
// - security:addReviewFinding (#203): a run's non-blocking code review security note (review-gate.js notes) filed
//   as a code finding "from the review" (security-findings.js applyReview), private unless the repository is
//   known to be private (#158); a blocking one is refused.
// - #169: a real Security run that ended in success with its PR merged (ctx.runPrStateNow of channels/architecture.js:
//   its events' merge, or the PR read now) runs again the tools of the findings in its inputs, once per run, on the default branch updated first:
//   free tools, no question. A run already in progress on the project is waited for. #208: a run that ended at
//   confirm_finding as already fixed (security-workflow.js alreadyFixedOf) runs them again the same way and closes
//   its local issue with the base's commit (local-backlog.js closeMergedLocalIssues); a platform issue stays open.
// A secret's value never reaches a finding: gitleaks redacts its report and the platform's secret alerts are
// read without their `secret` field. Stored under <workspace>/security/<project id>/.

const path = require('path');
const backlog = require('@craftorio/engine/domains/backlog/backlog');
const localBacklog = require('@craftorio/engine/domains/backlog/local-backlog');
const security = require('@craftorio/engine/domains/security');
const installs = require('@craftorio/engine/domains/machine/install-commands');
const { probePython } = require('@craftorio/engine/domains/machine/python-probe');
const simulatedClis = require('@craftorio/engine/domains/machine/simulated-clis');
const toolDownload = require('@craftorio/engine/domains/machine/tool-download');
const { defaultBranch } = require('@craftorio/engine/domains/project/architecture-facts');
const { updateDefaultBranch } = require('@craftorio/engine/domains/project/default-branch-update');
const projects = require('@craftorio/engine/domains/project/projects');
const runPr = require('@craftorio/engine/domains/run/run-pr');
const { securityRoot } = require('@craftorio/engine/domains/security-store/security-store');
const {
  knownVisibility,
  projectPlatform,
} = require('@craftorio/shared/platforms');
const RoadmapModel = require('@craftorio/shared/roadmap-model');
const seedRuns = require('@craftorio/engine/service/seed-runs');
const simulation = require('@craftorio/engine/engine/simulation');
const { clientError } = require('@craftorio/engine/service/common');
const schemas = require('@craftorio/engine/service/schemas');

const { args, listOf, nullable, shape } = schemas;
const { BOOL, DEFAULT_BRANCH_UPDATE, FLAG, INT, NUMBER, OBJECT, PROJECT_ID, STRING } = schemas;

const DAY = 864e5;
// #159: how long a risk the owner accepted at a Security run's major_gate stays accepted
const RUN_ACCEPTED_DAYS = 90;
const MAX_DAYS = 365;
const ALERTS_STALE_MS = DAY;
// #158: how long a repository's visibility read stays good (a private repository made public must not keep filing publicly)
const VISIBILITY_TTL_MS = 36e5;
// #169: how long the scan after a merged run waits for a Security run already in progress on the project
const RESCAN_WAIT_MS = 10 * 60e3;
const RESCAN_POLL_MS = 1000;
const FINDING_ID = { type: 'string', pattern: '^[a-f0-9]{16}$', title: 'finding id', description: 'A finding of the Security tab (security:findings).' };
// #203: a security finding of the code review (its output schema's `security_findings` item)
const REVIEW_FINDING = shape({
  cwe: { ...STRING, maxLength: 40 },
  severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
  confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
  exploit: { ...STRING, maxLength: 2000 },
  file: { ...STRING, maxLength: 500 },
  line: nullable(INT),
  fix: { ...STRING, maxLength: 2000 },
}, ['cwe', 'severity', 'file']);
const TOOL_ID = { type: 'string', enum: security.TOOLS.map((t) => t.id), description: 'A security tool (security:tools).' };
const TOOL = shape({
  id: STRING, name: STRING, category: STRING, phase: INT, soon: BOOL, paused: BOOL, applies: BOOL, suggestedBy: nullable(STRING), cli: nullable(STRING),
  installed: nullable(BOOL), installCommand: nullable(STRING), installText: nullable(STRING), installTextKey: nullable(STRING), installDownload: BOOL, installError: nullable(STRING),
  state: { type: 'string', enum: ['soon', 'paused', 'not_applicable', 'not_installed', 'never', 'ok', 'stale', 'running', 'queued', 'failed'] },
  lastRun: nullable(STRING), durationMs: nullable(NUMBER), count: nullable(INT), commitsSince: nullable(INT), remoteCommitsSince: nullable(INT), error: nullable(STRING),
  simulated: BOOL, skipped: listOf(STRING),
}, ['id', 'name', 'category', 'phase', 'soon', 'applies', 'state']);
const COUNTS = shape({
  open: INT, new: INT, filed: INT, accepted: INT, fixed: INT, fixedRecently: INT, severity: OBJECT, worst: nullable(STRING),
}, ['open', 'new', 'filed', 'accepted', 'fixed', 'fixedRecently', 'severity', 'worst']);
// #170: a package of findings (security-packages.js), `filed` once it is prioritized; #208: `state` fixed once a
// later scan no longer reports any of its findings
const PACKAGE = shape({
  id: STRING, kind: STRING, title: STRING, findingIds: listOf(STRING), count: INT, tools: listOf(STRING), ecosystem: STRING, packages: listOf(STRING), suggestedId: nullable(STRING), filed: nullable(OBJECT),
  state: { type: 'string', enum: ['open', 'fixed'] },
},['id', 'kind', 'title', 'findingIds', 'count', 'tools', 'filed']);
// #170: the most findings one package files
const MAX_PACKAGE = 500;
const FINDING = shape({
  id: STRING, kind: STRING, severity: STRING, cvss: nullable(NUMBER), title: STRING, package: STRING, version: STRING, ids: listOf(STRING),
  rule: STRING, file: STRING, line: INT, endLine: INT, commit: STRING, fixedIn: nullable(STRING), major: nullable(BOOL), path: listOf(STRING),
  urls: listOf(STRING), tools: listOf(STRING), state: STRING, group: STRING, filed: nullable(OBJECT), accepted: OBJECT,
  // #203: a finding filed from a run's code review (source 'review'), private for a public repository (#158)
  source: STRING, runId: nullable(STRING), private: BOOL,
}, ['id', 'kind', 'severity', 'state', 'group', 'tools']);
const VIEW = shape({ findings: listOf(FINDING), counts: COUNTS, lastRun: nullable(STRING), ran: BOOL, advisory: BOOL }, ['findings', 'counts', 'ran']);

module.exports = (ctx) => {
  const root = () => securityRoot(ctx.ws.root);
  const projectOf = (projectId) => seedRuns.projectOf(ctx, projectId);
  const simulated = () => simulation.simulationOnly();
  // the runs in progress: project id → { queue: tool ids left, current: tool id }
  const running = new Map();

  // whether a tool's CLI is on this machine; in a simulation every CLI is, but the ones the E2E hook hides (#196:
  // until a simulated install)
  async function installedOf(cli) {
    if (!cli) return true;
    if (simulated()) return simulatedClis.simulatedState(cli) !== 'missing';
    return !!(await security.findCli(cli));
  }

  // #196: the last failed download of a project's tool (project id + cli → its error), until it installs
  const installErrors = new Map();
  const errorKey = (p, cli) => `${p.id}\n${cli}`;
  // how a missing CLI installs here: its command, else Craftorio's download, else the prose
  function installOf(p, cli) {
    const platform = simulation.e2ePlatform();
    return {
      command: installs.installCommand(cli, platform),
      text: installs.installHint(cli, platform),
      textKey: installs.installHintKey(cli, platform),
      download: installs.installDownload(cli, platform),
      error: installErrors.get(errorKey(p, cli)) || null,
    };
  }

  // #196 Install of a tool that installs with Craftorio's download (OSV-Scanner, gitleaks on Linux and macOS without
  // Homebrew): the verified release binary into the tools folder the lookup searches (tool-download.js); a
  // simulation never downloads (the E2E hook's error, else the CLI found from now on)
  async function install({ projectId, toolId }) {
    const p = projectOf(projectId);
    const detected = security.detect(p);
    const tool = security.toolsFor(detected).find((t) => t.id === toolId);
    if (!tool || tool.soon || tool.paused || !tool.applies) throw clientError(`The security tool ${toolId} does not apply to this project.`);
    const cli = security.cliOf(tool.id, detected);
    if (!cli || !installs.installDownload(cli, simulation.e2ePlatform())) throw clientError(`${tool.name} does not install with Craftorio's download on this machine.`);
    let out;
    if (simulated()) {
      const error = simulation.e2eDownloadError();
      if (error) out = { ok: false, reason: 'download_failed', error };
      else {
        simulatedClis.markInstalled(cli);
        out = { ok: true, path: `simulated/${cli}` };
      }
    } else {
      out = await toolDownload.installTool(cli, { platform: process.platform, arch: process.arch, fetch: globalThis.fetch });
    }
    if (out.ok) installErrors.delete(errorKey(p, cli));
    else installErrors.set(errorKey(p, cli), out.error);
    return out;
  }

  // #169: stale also counts the commits on origin/<default branch> (as last fetched) after the tool's head
  async function staleOf(p, tool, saved, remoteRef) {
    if (!saved?.lastRun) return { commitsSince: null, stale: false };
    if (tool.id === 'platform-alerts') return { commitsSince: null, stale: Date.now() - Date.parse(saved.lastRun) > ALERTS_STALE_MS };
    const commitsSince = await seedRuns.commitsSince(p, saved.head);
    const remote = await seedRuns.commitsSince(p, saved.head, remoteRef);
    return { commitsSince, remoteCommitsSince: remote, stale: (commitsSince || 0) > 0 || (remote || 0) > 0 };
  }

  // #169: the remote ref of the project's default branch (refs/remotes/origin/<branch>), or null
  async function remoteRefOf(p) {
    const target = await defaultBranch(p.folder).catch(() => null);
    return target?.branch ? `refs/remotes/origin/${target.branch}` : null;
  }

  // what the service knows of a tool that runs here (security-tools.js rowOf draws its state from it)
  async function toolRow(p, detected, tool, state, remoteRef) {
    if (tool.soon || tool.paused || !tool.applies) return security.rowOf(tool);
    const saved = state.tools[tool.id] || null;
    const cli = security.cliOf(tool.id, detected);
    const run = running.get(p.id);
    const job = run?.current === tool.id ? 'running' : run?.queue.includes(tool.id) ? 'queued' : null;
    if (job) return security.rowOf(tool, { cli, saved, job });
    if (!(await installedOf(cli))) {
      // #155: Semgrep's and zizmor's command depends on this machine's Python and pipx (python-probe.js)
      if (!simulated() && installs.PIP_TOOLS.includes(cli)) await probePython().catch(() => null);
      return security.rowOf(tool, { cli, saved, installed: false, install: installOf(p, cli) });
    }
    return security.rowOf(tool, { cli, saved, ...(await staleOf(p, tool, saved, remoteRef)) });
  }

  async function list({ projectId }) {
    const p = projectOf(projectId);
    const detected = security.detect(p);
    const state = security.readState(root(), p.id);
    const remoteRef = await remoteRefOf(p);
    const rows = await Promise.all(security.toolsFor(detected).map((tool) => toolRow(p, detected, tool, state, remoteRef)));
    return { tools: rows, running: running.has(p.id), lastRun: lastRunOf(state) };
  }

  // when a tool last ran (the store's `lastRun` is the run's stamp, shared by the tools of a Run all)
  const lastRunOf = (state) => Object.values(state.tools).map((x) => x.lastRun).filter(Boolean).sort().pop() || null;

  /** @param {{ projectId: string, toolIds?: string[] | null }} opts */
  async function run({ projectId, toolIds = null }) {
    const p = projectOf(projectId);
    const store = root(); // #600: this workspace's, even when another one is opened while the tools run
    if (running.has(p.id)) throw clientError('The security tools of this project are already running.');
    const detected = security.detect(p);
    // a temporarily disabled tool (security-tools.js PAUSED) never runs, even when asked by name
    const rows = security.toolsFor(detected).filter((t) => !t.soon && !t.paused && t.applies);
    const asked = Array.isArray(toolIds) && toolIds.length ? rows.filter((t) => toolIds.includes(t.id)) : rows;
    if (!asked.length) throw clientError('No security tool applies to this project.');
    /** @type {{ queue: string[], current: string | null }} */
    const job = { queue: asked.map((t) => t.id), current: null };
    running.set(p.id, job);
    const runStamp = new Date().toISOString();
    const ran = [];
    let update = null;
    try {
      // #169: the default branch brought up to its remote first (#137's rules); the tools read the checkout as it then is
      // (a folder that is not a repository has no branch to update and nothing to say)
      update = await updateDefaultBranch(p.folder);
      const head = await seedRuns.git(p.folder, ['rev-parse', 'HEAD']);
      update = update.reason === 'not-git' ? null : { ...update, commit: head };
      for (const tool of asked) {
        job.current = tool.id;
        job.queue = job.queue.filter((id) => id !== tool.id);
        const started = Date.now();
        const meta = () => ({ head, durationMs: Date.now() - started });
        // the store is read again for each tool: an accepted risk or a filed issue saved meanwhile stays
        try {
          const out = await security.runTool(tool.id, { project: p, detected, simulated: simulated() });
          const state = security.applyRun(security.readState(store, p.id), { toolId: tool.id, raws: out.raws, runStamp, meta: { ...meta(), ...out.meta } });
          security.writeState(store, p.id, state);
          ran.push({ id: tool.id, status: 'ok', count: out.raws.length, error: null });
        } catch (e) {
          if (e.code === 'not_installed') { ran.push({ id: tool.id, status: 'not_installed', count: null, error: null }); continue; }
          const state = security.applyFailure(security.readState(store, p.id), { toolId: tool.id, error: e.message, meta: meta() });
          security.writeState(store, p.id, state);
          ran.push({ id: tool.id, status: 'failed', count: null, error: String(e.message || e).slice(0, 500) });
        }
      }
    } finally {
      running.delete(p.id);
    }
    const counts = () => security.view(security.readState(store, p.id)).counts;
    if (root() !== store) return { ran, counts: counts(), update }; // the packages and the roadmap are the open workspace's
    // #170: a new finding that fits a prioritized package not started joins it; #208: a package fixed on the base
    // has its planned item skipped
    try { await joinPackages(p); } catch (e) { console.error('Security packages:', e.message); }
    try { finishFixedPackages(p, placedView(p, security.readState(store, p.id)).findings); } catch (e) { console.error('Security packages:', e.message); }
    return { ran, counts: counts(), update };
  }

  const isOpen = (f) => f.state === 'new' || f.state === 'known';
  // a filed finding's issue closed, or its PR merged
  const done = (place) => place?.issueState === 'closed' || place?.prState === 'merged';

  // #158: a local issue the sync renumbered (local-backlog.js renumberLocalIssues) stays its finding's: a filed
  // record's number → the issue's current one (service/areas/backlog.js does the same for runs and cards)
  function currentNumber(p) {
    const moved = localBacklog.renumberedFrom(backlog.readBacklog(ctx.ws.backlog, p.id)?.issues);
    return (filed) => (filed?.where === 'local' && !filed.issueUrl && moved.has(Number(filed.issue)) ? { ...filed, issue: moved.get(Number(filed.issue)) } : filed);
  }
  // the place of a project's filed records (ctx.filedPlace), each read at its issue's current number
  function placeOf(p) {
    const place = ctx.filedPlace?.(p.id) || ((x) => x);
    const current = currentNumber(p);
    return (filed) => place(current(filed));
  }

  // the store's view with each filed finding's place (its stage, issue and PR state)
  function placedView(p, state) {
    const filedOf = Object.values(state.findings).some((f) => f.filed) ? placeOf(p) : (x) => x;
    if (security.noteDone(state, (filed) => done(filedOf(filed)))) security.writeState(root(), p.id, state);
    return security.view(state, { filedOf: (filed) => ({ ...placed(filedOf, filed), at: filed.at, doneAt: filed.doneAt || null }) });
  }

  function read({ projectId }) {
    const p = projectOf(projectId);
    const state = security.readState(root(), p.id);
    const { findings: list, counts } = placedView(p, state);
    return { findings: list, counts, lastRun: lastRunOf(state), ran: Object.keys(state.tools).length > 0, advisory: onGitHub(p) };
  }

  // #158: a filed record with its place (issue, stage, PR) when it has an issue, its where / visibility / advisory kept
  const placed = (place, filed) => ({ ...filed, ...(place(filed) || {}) });
  // the platforms whose adapter can draft a private security advisory (GitHub today)
  const onGitHub = (p) => typeof projectPlatform(p)?.advisoryCreateCommand === 'function';

  // #158: the repository's visibility, 'public' | 'private' | 'internal' | 'unknown' (unknown counts as public):
  // host.repoVisibility (tests, UI checks), else the platform's CLI (never in a simulation); cached with the project
  const visibilities = new Map(); // project id → { value, repo, at }: an unknown read too, so the CLI is not asked on every click
  const fresh = (v, p) => v && v.repo === (p.repo || null) && Date.now() - Date.parse(v.at) < VISIBILITY_TTL_MS;
  async function visibilityOf(p) {
    const cached = [visibilities.get(p.id), p.repoVisibility].find((v) => fresh(v, p));
    if (cached) return cached.value;
    let value = null;
    try {
      if (ctx.host?.repoVisibility) value = await ctx.host.repoVisibility(p);
      else if (!simulated()) value = await runPr.readRepoVisibility(p);
    } catch { value = null; }
    const known = knownVisibility(value);
    const record = { value: known || 'unknown', repo: p.repo || null, at: new Date().toISOString() };
    visibilities.set(p.id, record);
    if (known) {
      try { projects.updateProject(ctx.ws.projects, p.id, { repoVisibility: record }); } catch (e) { console.error('Security: the repository visibility was not saved:', e.message); }
    }
    return record.value;
  }

  // #158: a private security advisory draft of `group` → { advisoryUrl }; a client error when it cannot be made
  async function fileAdvisory(p, group) {
    if (!onGitHub(p)) throw clientError('Private security advisories are a GitHub feature: this repository is not on GitHub.');
    const draft = security.advisoryOf(group);
    let out;
    try {
      if (ctx.host?.fileSecurityAdvisory) out = await ctx.host.fileSecurityAdvisory(draft);
      else if (simulated()) throw new Error('a simulation creates no advisory');
      else out = await runPr.createAdvisory(p, draft, { file: path.join(root(), path.basename(p.id), 'advisory-draft.json') });
    } catch (e) {
      throw clientError(`The security advisory could not be created (${String(e.message || e).slice(0, 300)}): it needs the repository's admin or security manager role. Create a local issue instead.`);
    }
    return { advisoryUrl: out?.url || null };
  }

  // #158: where a group's issue goes → the filed record ({ issue, issueUrl, where, visibility, advisoryUrl? }).
  // The platform's issue goes to the synced backlog's repository (refactor-issues.js issueDraft): one that is not
  // the project's (the repository changed, no sync since) has an unread visibility, so the issue stays local
  async function fileGroup(p, asked, group, advisory) {
    const read = await visibilityOf(p);
    const synced = backlog.readBacklog(ctx.ws.backlog, p.id)?.repo || null;
    const visibility = synced && synced !== p.repo ? 'unknown' : read;
    if (advisory) return { issue: null, issueUrl: null, where: 'advisory', visibility: read, ...(await fileAdvisory(p, group)) };
    const issue = security.issueOf(group);
    if (!security.keptLocal(visibility)) {
      const out = await ctx.fileSecurityIssue(p.id, { id: asked.id, ...issue });
      return { issue: out.issue, issueUrl: out.issueUrl, where: 'platform', visibility };
    }
    const out = await ctx.fileSecurityLocalIssue(p.id, issue);
    return { issue: out.issue, issueUrl: null, where: 'local', visibility };
  }

  const filing = new Set(); // the projects with an issue being filed: two clicks never file a finding twice
  async function createIssue({ projectId, findingId, prioritize = false, advisory = false }) {
    const p = projectOf(projectId);
    if (filing.has(p.id)) throw clientError('An issue of this project is being filed: try again in a moment.');
    filing.add(p.id);
    try {
      const state = security.readState(root(), p.id);
      const list = security.view(state).findings;
      const asked = list.find((f) => f.id === findingId);
      if (!asked) throw clientError(`Unknown finding: ${findingId}`);
      let filed = asked.filed;
      let ids = [asked.id];
      if (!filed) {
        // one issue for every open finding the same fix closes
        const group = list.filter((f) => f.group === asked.group && !f.filed && (f.state === 'new' || f.state === 'known' || f.id === asked.id));
        filed = await fileGroup(p, asked, group, advisory);
        ids = group.map((f) => f.id);
        const now = security.readState(root(), p.id);
        security.setFiled(now, ids.filter((id) => now.findings[id]), filed);
        security.writeState(root(), p.id, now);
      }
      const raw = filed;
      filed = currentNumber(p)(filed);
      const place = ctx.filedPlace?.(p.id) || ((x) => x);
      // an advisory has no issue to plan; #159: the run fixes every finding of the group (the filed ones too);
      // #170: and every finding filed as the same issue (a package whose item was not planned)
      // #161: queued for the Product Owner (Settings › prioritizeMode, refactor.js prioritizeSecurityIssue)
      let queued = false;
      if (prioritize && filed.issue && !place(filed)?.stage) {
        const group = list.filter((f) => (f.group === asked.group || sameIssue(f.filed, raw)) && (f.id === asked.id || isOpen(f)));
        const reason = security.issueTitle([asked]);
        const out = await ctx.prioritizeSecurityIssue(p.id, planOf([filed.issue], group, reason, filed), { title: reason, group: group.map((f) => f.id) });
        queued = !!out?.queued;
      }
      const shown = placed(ctx.filedPlace?.(p.id) || ((x) => x), filed);
      return { filed: queued ? { ...shown, queued: true } : shown, ids };
    } finally {
      filing.delete(p.id);
    }
  }

  // #159: what the Security workflow's item runs: the issues, the findings' files, the run's inputs and the findings' labels;
  // #207: `filed` (the issue's filed record) where: 'local' plans the local issue, never the platform's with its number
  const planOf = (numbers, group, reason, filed = /** @type {{ where?: string, issueUrl?: string } | null} */ (null)) => ({
    numbers,
    local: !!filed && RoadmapModel.isLocalRef(RoadmapModel.filedRef(filed)),
    files: security.issueOf(group).files,
    reason,
    inputs: { ...security.runInputsOf(group), ids: security.advisoryIdsOf(group) },
    findings: group.map((f) => ({ id: f.id, label: security.findingLabel(f) })),
  });
  // #600: the onboarding's deep analysis runs every free tool of the project (areas/project-onboarding.js)
  ctx.securityRunAll = (projectId) => run({ projectId });
  // #161: the plan of a queued Security issue when the Product Owner's plan is applied: its findings read again by id
  ctx.securityPlanOf = (projectId, numbers, ids, reason) => {
    const wanted = new Set(ids);
    const group = security.view(security.readState(root(), projectOf(projectId).id)).findings.filter((f) => wanted.has(f.id));
    return planOf(numbers, group, reason);
  };

  const unique = (list) => [...new Set(list.filter(Boolean))];
  // #170: two filed records of the same issue (a package's findings)
  const sameIssue = (a, b) => !!a && !!b && a.issue != null && a.issue === b.issue && (a.where || '') === (b.where || '');

  // #170: the findings asked are filed already as one issue that has no roadmap item (its planning failed): that
  // issue planned with every open finding filed as it → the createPackageIssue answer, or null
  async function planFiledPackage(p, list, asked) {
    const filedAsked = asked.filter((f) => isOpen(f) && f.filed?.issue != null);
    const raw = filedAsked[0]?.filed;
    if (!raw || !filedAsked.every((f) => sameIssue(f.filed, raw))) return null;
    const current = currentNumber(p)(raw);
    if ((ctx.filedPlace?.(p.id) || ((x) => x))(current)?.stage) return null;
    const all = list.filter((f) => isOpen(f) && sameIssue(f.filed, raw));
    await ctx.planSecurityIssue(p.id, planOf([current.issue], all, security.issueTitle(all), current));
    return { ids: all.map((f) => f.id), filed: placed(ctx.filedPlace?.(p.id) || ((x) => x), current) };
  }

  // #170 Create issue and prioritize the package: the findings asked (a suggested package's, some maybe unselected,
  // or a package made by hand: no packageId) filed as ONE issue where #158 says and planned as ONE item on the
  // Security workflow with all of them as its inputs; no Product Owner, no issue per finding
  async function createPackageIssue({ projectId, findingIds, packageId = null }) {
    const p = projectOf(projectId);
    if (filing.has(p.id)) throw clientError('An issue of this project is being filed: try again in a moment.');
    filing.add(p.id);
    try {
      const list = security.view(security.readState(root(), p.id)).findings;
      const byId = new Map(list.map((f) => [f.id, f]));
      const asked = unique((findingIds || []).map(String));
      const unknown = asked.find((id) => !byId.has(id));
      if (unknown) throw clientError(`Unknown finding: ${unknown}`);
      const group = asked.map((id) => byId.get(id)).filter((f) => isOpen(f) && !f.filed);
      if (!group.length) {
        const planned = await planFiledPackage(p, list, asked.map((id) => byId.get(id)));
        if (planned) return planned;
        throw clientError('No finding left to file: the findings asked are filed, fixed or accepted already.');
      }
      // one run's branch per package: a malicious package always alone (it is removed, not upgraded)
      const problem = security.packageProblem(group);
      if (problem) throw clientError(problem);
      const filed = await fileGroup(p, group[0], group, false);
      const ids = group.map((f) => f.id);
      const now = security.readState(root(), p.id);
      security.setFiled(now, ids.filter((id) => now.findings[id]), { ...filed, packageId: packageId || null });
      security.writeState(root(), p.id, now);
      const current = currentNumber(p)(filed);
      if (current.issue) await ctx.planSecurityIssue(p.id, planOf([current.issue], group, security.issueTitle(group), current));
      return { ids, filed: placed(ctx.filedPlace?.(p.id) || ((x) => x), current) };
    } finally {
      filing.delete(p.id);
    }
  }

  // #170: an open finding filed nowhere yet, first seen after a prioritized package was filed and fitting its rule
  // (the same suggested package id), joins that package's issue and item while its run has not started
  async function joinPackages(p) {
    const state = security.readState(root(), p.id);
    const open = placedView(p, state).findings.filter(isOpen);
    const byId = new Map(open.map((f) => [f.id, f]));
    for (const pkg of security.suggestPackages(open)) {
      const members = pkg.findingIds.map((id) => byId.get(id));
      // several prioritized packages may share the suggested id (one per issue): the first whose run has not
      // started takes the new findings
      const leads = members.filter((f, i) => f.filed?.packageId === pkg.id && f.filed.issue && f.filed.stage
        && members.findIndex((g) => g.filed?.packageId === pkg.id && g.filed.issue === f.filed.issue && g.filed.where === f.filed.where) === i);
      for (const lead of leads) {
        const joining = members.filter((f) => !f.filed && String(f.firstSeen || '') >= String(lead.filed.at || ''));
        if (!joining.length) continue;
        const raw = state.findings[lead.id].filed;
        const filedTogether = open.filter((f) => f.filed?.packageId === pkg.id && f.filed.issue === lead.filed.issue && f.filed.where === lead.filed.where);
        const all = [...filedTogether, ...joining];
        const plan = planOf([lead.filed.issue], all, '', lead.filed);
        if (!ctx.joinSecurityItem?.(p.id, { number: lead.filed.issue, inputs: plan.inputs, findings: plan.findings, local: plan.local })) continue;
        const now = security.readState(root(), p.id);
        security.setFiled(now, joining.map((f) => f.id).filter((id) => now.findings[id]), { ...raw });
        security.writeState(root(), p.id, now);
        // a platform's issue has no edit command here: only its roadmap item takes the new finding
        if (raw.where === 'local') {
          const issue = security.issueOf(all);
          try { localBacklog.updateLocalIssue(ctx.ws.backlog, p.id, lead.filed.issue, { title: issue.title, body: issue.text }); } catch (e) { console.error('Security package issue:', e.message); }
        }
        break;
      }
    }
  }

  // #170: the key of a prioritized package (its findings filed as one issue, or one advisory)
  const keyOf = (filed) => (filed.issue ? `${filed.packageId || ''}#${filed.where || ''}#${filed.issue}` : filed.advisoryUrl || '');
  // the findings of `list` filed with a package key, by key
  const filedGroupsOf = (list) => {
    const groups = new Map();
    for (const f of list.filter((x) => x.filed && keyOf(x.filed))) groups.set(keyOf(f.filed), [...(groups.get(keyOf(f.filed)) || []), f]);
    return groups;
  };
  // #208: the prioritized packages whose findings a later scan no longer reports, every one of them (fixed by a scan,
  // fixedAt, its issue not concluded: another change fixed them on the base) → their members, one list per package
  const fixedPackagesOf = (list) => [...filedGroupsOf(list).values()]
    .filter((members) => members.every((f) => f.state === 'fixed') && members.some((f) => f.fixedAt) && !members[0].filed.doneAt);

  // #208: the planned roadmap item of each package fixed on the base is skipped instead of starting (only while
  // planned and never started: ctx.finishFixedSecurityItem of channels/refactor.js)
  function finishFixedPackages(p, list) {
    for (const members of fixedPackagesOf(list)) {
      const filed = members[0].filed;
      if (filed.issue) ctx.finishFixedSecurityItem?.(p.id, { number: filed.issue, local: RoadmapModel.isLocalRef(RoadmapModel.filedRef(filed)) });
    }
  }
  // #208: the same from the project's store, before its roadmap is read or dispatched (areas/roadmap.js): a later
  // scan's fixed package has its item skipped before its stage starts, the Security tab opened or not
  ctx.finishFixedSecurityPackages = (projectId) => {
    const p = projectOf(projectId);
    const state = security.readState(root(), p.id);
    if (!Object.values(state.findings).some((f) => f.filed && f.fixedAt)) return;
    finishFixedPackages(p, placedView(p, state).findings);
  };

  // #170: the packages of the open findings: a prioritized package (its findings filed as one issue) as it was
  // filed, with its place (`filed`); the others as security-packages.js suggests them; a malicious package first.
  // #208: a prioritized package whose findings are all fixed on the base stays, `state: 'fixed'` (its item skipped)
  async function packagesOf({ projectId }) {
    const p = projectOf(projectId);
    // a join that fails leaves the packages as they are: they are still read
    try { await joinPackages(p); } catch (e) { console.error('Security packages:', e.message); }
    const all = placedView(p, security.readState(root(), p.id)).findings;
    const open = all.filter(isOpen);
    const fixed = fixedPackagesOf(all);
    try { finishFixedPackages(p, all); } catch (e) { console.error('Security packages:', e.message); }
    const packageOf = (members, state) => {
      const filed = members[0].filed;
      const [one, ...more] = security.suggestPackages(members);
      const alike = one && !more.length ? one : null;
      const kind = filed.packageId ? String(filed.packageId).split(':')[0] : alike?.kind || 'manual';
      return {
        ...(alike || {}),
        // its own id (the suggested one stays in suggestedId): a suggested package of the same rule may show beside it
        id: `${filed.packageId || 'issue'}#${filed.issue || filed.advisoryUrl}`,
        suggestedId: filed.packageId || null,
        kind,
        title: alike?.title || `${members.length} findings`,
        findingIds: members.map((f) => f.id),
        count: members.length,
        tools: unique(members.flatMap((f) => f.tools || [])),
        filed,
        state,
      };
    };
    const prioritized = [...[...filedGroupsOf(open).values()].map((m) => packageOf(m, 'open')), ...fixed.map((m) => packageOf(m, 'fixed'))];
    const suggested = security.suggestPackages(open.filter((f) => !f.filed || !keyOf(f.filed))).map((x) => ({ ...x, filed: null }));
    const order = (kind) => { const i = security.KIND_ORDER.indexOf(kind); return i < 0 ? security.KIND_ORDER.length : i; };
    return { packages: [...prioritized, ...suggested].sort((a, b) => order(a.kind) - order(b.kind)) };
  }

  // a change to one finding of the store → what the tab reads again
  function change(projectId, fn) {
    const p = projectOf(projectId);
    const state = security.readState(root(), p.id);
    try { fn(state); } catch (e) { throw clientError(e.message); }
    security.writeState(root(), p.id, state);
    return read({ projectId: p.id });
  }

  // #203: a non-blocking security note of a run's code review, filed in the tab "from the review"; private
  // unless the repository is known to be private (#158). A blocking finding is refused: it went back to develop.
  async function addReviewFinding({ projectId, runId = null, finding }) {
    const p = projectOf(projectId);
    const visibility = await visibilityOf(p);
    return change(p.id, (state) => {
      if (!security.notes([finding]).length) throw new Error('A blocking security finding goes back to the developer, not to the Security tab.');
      security.applyReview(state, { findings: [finding], runId, visibility });
    });
  }

  // #159: a Security run whose owner accepted the risk at major_gate marks its findings accepted with the reason
  // (for RUN_ACCEPTED_DAYS; the tab's "Reopen" or the term ends it), like the tab's own "Accept the risk"
  function onRunFinished(ev) {
    const summary = ev?.type === 'workflow.finished' ? ev.summary : null;
    if (!summary || summary.mock || !summary.project_id || !ctx.ws) return;
    if (security.alreadyFixedOf(summary)) finishAlreadyFixed(summary).catch((e) => console.error('Security run already fixed:', e.message));
    else rescanAfterMerge(summary).catch((e) => console.error('Security scan after a merged run:', e.message));
    const accepted = security.acceptedRiskOf(summary);
    if (!accepted) return;
    try {
      const p = projectOf(summary.project_id);
      const state = security.readState(root(), p.id);
      const until = new Date(Date.now() + RUN_ACCEPTED_DAYS * DAY);
      const known = accepted.ids.filter((id) => state.findings[id]);
      for (const id of known) security.acceptRisk(state, id, { reason: accepted.reason, until });
      if (known.length) security.writeState(root(), p.id, state);
    } catch (e) {
      console.error('Security accepted risk:', e.message);
    }
  }
  // #169: a merged Security run (its PR as the Architecture report reads it: ctx.runPrStateNow of channels/architecture.js) → its findings' tools run again (once per run) on the default branch updated
  // first (run() does it), after a run already in progress on the project
  const rescanned = new Set(); // run ids
  async function rescanAfterMerge(summary) {
    if (summary.workflow !== 'security' || summary.status !== 'success' || !summary.run_id || rescanned.has(summary.run_id)) return;
    rescanned.add(summary.run_id);
    if ((await ctx.runPrStateNow?.(summary.run_id, false)) !== 'merged') return;
    await rescanFindingsOf(projectOf(summary.project_id), summary);
  }
  // the run's findings' tools run again on the default branch (after a run in progress) → run()'s answer, or null
  async function rescanFindingsOf(p, summary) {
    const ids = security.listOf(summary.inputs?.findings);
    const saved = security.readState(root(), p.id).findings;
    const toolIds = [...new Set(ids.flatMap((id) => saved[id]?.tools || []))];
    if (!toolIds.length) return null;
    for (const end = Date.now() + RESCAN_WAIT_MS; running.has(p.id);) {
      if (Date.now() > end) throw new Error(`the tools of ${p.id} were still running`);
      await new Promise((r) => setTimeout(r, RESCAN_POLL_MS));
    }
    const applying = new Set(security.toolsFor(security.detect(p)).filter((t) => !t.soon && !t.paused && t.applies).map((t) => t.id));
    const asked = toolIds.filter((id) => applying.has(id));
    return asked.length ? run({ projectId: p.id, toolIds: asked }) : null;
  }
  // #208: a run that ended at confirm_finding as already fixed (once per run): its findings' tools run again (the tab
  // shows them fixed) and its local issue closes with the base's commit the scan read (closedBy, as #73's local
  // merge). A platform issue stays open: the app closes no platform issue (decisions.md, #208).
  async function finishAlreadyFixed(summary) {
    if (!summary.run_id || rescanned.has(summary.run_id)) return;
    rescanned.add(summary.run_id);
    const p = projectOf(summary.project_id);
    // a scan that fails still closes the issue (the run proved the finding gone)
    const scanned = await rescanFindingsOf(p, summary).catch((e) => { console.error('Security scan after an already fixed run:', e.message); return null; });
    const commit = scanned?.update?.commit || await seedRuns.git(p.folder, ['rev-parse', 'HEAD']) || null;
    const closed = localBacklog.closeMergedLocalIssues(ctx.ws.backlog, p.id, summary.issues || [], { runId: summary.run_id, commit });
    if (closed.length) ctx.events?.emit?.('backlog:changed', { projectId: p.id, file: 'local-issues', watching: !!ctx.backlogWatching?.() });
  }

  ctx.events?.on?.('run:event', onRunFinished);

  const ON_PROJECT = args({ projectId: PROJECT_ID }, ['projectId']);
  const ON_FINDING = (more = {}, required = []) => args({ projectId: PROJECT_ID, findingId: FINDING_ID, ...more }, ['projectId', 'findingId', ...required]);
  return [
    {
      channel: 'security:tools',
      method: 'securityTools',
      params: ['...opts'],
      schema: { params: ON_PROJECT, result: shape({ tools: listOf(TOOL), running: BOOL, lastRun: nullable(STRING) }, ['tools', 'running']) },
      fn: list,
    },
    {
      channel: 'security:installTool',
      method: 'installSecurityTool',
      params: ['...opts'],
      schema: {
        params: args({ projectId: PROJECT_ID, toolId: TOOL_ID }, ['projectId', 'toolId']),
        result: shape({ ok: BOOL, path: STRING, reason: STRING, error: STRING }, ['ok']),
      },
      fn: install,
    },
    {
      channel: 'security:run',
      method: 'runSecurityTools',
      params: ['...opts'],
      schema: {
        params: args({ projectId: PROJECT_ID, toolIds: nullable(listOf(TOOL_ID)) }, ['projectId']),
        result: shape({ ran: listOf(shape({ id: STRING, status: STRING, count: nullable(INT), error: nullable(STRING) }, ['id', 'status'])), counts: COUNTS, update: nullable(DEFAULT_BRANCH_UPDATE) }, ['ran', 'counts']),
      },
      fn: run,
    },
    {
      channel: 'security:findings',
      method: 'securityFindings',
      params: ['...opts'],
      schema: { params: ON_PROJECT, result: VIEW },
      fn: async (opts) => read(opts),
    },
    {
      channel: 'security:createIssue',
      method: 'createSecurityIssue',
      params: ['...opts'],
      schema: { params: ON_FINDING({ prioritize: FLAG, advisory: FLAG }), result: shape({ filed: OBJECT, ids: listOf(STRING) }, ['filed', 'ids']) },
      fn: createIssue,
    },
    {
      channel: 'security:packages',
      method: 'securityPackages',
      params: ['...opts'],
      schema: { params: ON_PROJECT, result: shape({ packages: listOf(PACKAGE) }, ['packages']) },
      fn: packagesOf,
    },
    {
      channel: 'security:createPackageIssue',
      method: 'createSecurityPackageIssue',
      params: ['...opts'],
      schema: {
        params: args({ projectId: PROJECT_ID, findingIds: { ...listOf(FINDING_ID), minItems: 1, maxItems: MAX_PACKAGE }, packageId: nullable({ ...STRING, maxLength: 200 }) }, ['projectId', 'findingIds']),
        result: shape({ filed: OBJECT, ids: listOf(STRING) }, ['filed', 'ids']),
      },
      fn: createPackageIssue,
    },
    {
      channel: 'security:acceptRisk',
      method: 'acceptSecurityRisk',
      params: ['...opts'],
      schema: {
        params: ON_FINDING({ reason: { type: 'string', minLength: 1, maxLength: 500, description: 'Why the risk is accepted.' }, days: { type: 'integer', minimum: 1, maximum: MAX_DAYS, description: 'For how many days.' } }, ['reason', 'days']),
        result: VIEW,
      },
      fn: async ({ projectId, findingId, reason, days }) => change(projectId, (state) => security.acceptRisk(state, findingId, { reason, until: new Date(Date.now() + Number(days) * DAY) })),
    },
    {
      channel: 'security:reopen',
      method: 'reopenSecurityFinding',
      params: ['...opts'],
      schema: { params: ON_FINDING(), result: VIEW },
      fn: async ({ projectId, findingId }) => change(projectId, (state) => security.reopen(state, findingId)),
    },
    {
      channel: 'security:addReviewFinding',
      method: 'addSecurityReviewFinding',
      params: ['...opts'],
      schema: { params: args({ projectId: PROJECT_ID, runId: nullable({ ...STRING, maxLength: 200 }), finding: REVIEW_FINDING }, ['projectId', 'finding']), result: VIEW },
      fn: addReviewFinding,
    },
  ];
};
