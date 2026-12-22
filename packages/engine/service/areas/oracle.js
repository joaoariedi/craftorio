// @ts-check
// The Oracle service (#122, packages/engine/domains/oracle/oracle.js), a kernel area since phase 4 of the
// reorganisation study (#590): the `oracle:*` channels live in the ai front
// (packages/engine/fronts/ai/channels/oracle.js) and read it through ctx (oracleService, oracleDelegate,
// oracleProposeOrRoute, oracleRequestAgent, oracleWake, oracleToolList); the kernel's run area, the
// seed runs, the Product Owner and the Night watch call it whatever fronts the engine serves.
// The Oracle: the app-wide master agent's persistent conversation, its memory,
// its state (busy, paused by budget, owning process) and its read-only tools (packages/engine/domains/oracle/oracle-tools.js,
// served over its own bridge). One Oracle per workspace root. `mock` (the drawer's Simulation mode)
// and CRAFTORIO_SIMULATION_ONLY answer from the simulated Oracle: no model call, no cost.
// Its spend counts in the monthly budgets with the runs' and the Product Owner's.
// Part 2 (#123):
// - wake-ups: the service's run events (packages/engine/domains/oracle/oracle-wake.js) wake it in batches; a run of this
//   workspace seen in progress in another app process wakes it too (checked every minute). A
//   simulated batch (every run in it simulated, or simulation only) gets the simulated Oracle, but in an
//   Oracle drill (#535, engine/simulation.js oracleDrill): the real one answers, all else stays simulated.
// - actions: its cards (packages/engine/domains/oracle/oracle-actions.js) run here with the app's own functions, only from
//   oracle:act (the owner's "Do it") or under the Night watch. Under CRAFTORIO_SIMULATION_ONLY the
//   actions that reach outside the workspace (issues, git commits, stopping processes) only preview.
//   Every backup is a copy in <oracle dir>/backups/ (Undo puts it back).
// - delegation: the Product Owner (a plan, an issue draft), the supervisor (a run diagnosis) and a
//   read-only analyzer (a run's tool calls and costs, no model); only the answer and its cost come
//   back, recorded in the chat. #184: the checker runs a test command on a scratch checkout of a
//   branch (packages/engine/domains/oracle/oracle-check.js, no model); a long one is a check.run card.
// - oracle:changed is pushed when a message is added (a wake-up, a card, a result).
// - inboxes (#240): ctx.performAction runs an action's code for the owners' inboxes (po:request,
//   supervisor:request); a request the Oracle sent gets a short line in its chat (requested()).
// - routing (#241): the Oracle changes nothing itself. Its request_agent tool (oracle:requestAgent)
//   sends a change to the owner's inbox (ctx.productOwnerRequest, ctx.supervisorRequest); a card it
//   proposes of a kind an owner holds (oracle-actions.js ownerOf) is routed there too. ctx.inboxRules
//   tells an inbox which requests wait for the owner's click (a paid run, the Night watch's
//   permissions, content the Oracle read) and logs the night's in the night log; ctx.checkAction and
//   ctx.restoreAction check a card before it waits and put back an action's backup (the owner's Undo).
// - #560: a finished code run's review reads its facts here (reviewFacts: the issues by gh/glab, the
//   commits and changed files by git), never by the model. #689: a project whose backlog was never synced reads
//   its issues from its own repository; an issue read nowhere carries its `error` (the review says so).
// - #602: oracleQuestion, the Oracle beside a question (domains/oracle/oracle-question.js: ready answers by text,
//   a typed one in a short turn with no tool), its cost and time in <oracle dir>/questions.jsonl.
// - #279: workflow.commit refuses a message that is not a Conventional Commit (engine/conventional-commits.js),
//   unless the project keeps its own convention (.craftorio/project.yaml commit_convention: free).

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { timedAs } = require('../../engine/blocking');
const { engineGitEnv, withSafeGit } = require('../../engine/engine-git');
const conventional = require('../../engine/conventional-commits');
const actions = require('../../domains/oracle/oracle-actions');
const agentInbox = require('../../domains/agents/agent-inbox');
const agents = require('../../domains/agents/agents');
const backlog = require('../../domains/backlog/backlog');
const merge = require('../../domains/roadmap/roadmap-merge');
const night = require('../../domains/night/night-watch');
const notifier = require('../../domains/workspace/notifications');
const oracle = require('../../domains/oracle/oracle');
const oracleCheck = require('../../domains/oracle/oracle-check');
const productOwner = require('../../domains/po/product-owner');
const projects = require('../../domains/project/projects');
const roadmaps = require('../../domains/roadmap/roadmap');
const runs = require('../../domains/run/runs');
const simulation = require('../../engine/simulation');
const supervisor = require('../../domains/supervisor/supervisor');
const {
  productOwnerWorkflows,
  runDefaultsNow,
} = require('../seed-runs');
const workspace = require('../../domains/workspace/workspace');
const { createBridge, mcpCommand } = require('../../domains/supervisor/supervisor-bridge');
const { createOracleQuestion } = require('../../domains/oracle/oracle-question');
const { createWake } = require('../../domains/oracle/oracle-wake');
const {
  latestSuite,
  openGateIndex,
  runBase,
  runWorktree,
  suiteEntries,
} = require('../../domains/oracle/oracle-gate-brief');
const {
  callTool,
  gateTools,
  oracleTools,
} = require('../../domains/oracle/oracle-tools');
const { machinePlatformCli } = require('./project-onboarding');
const { effectiveWorktreeBase } = require('../../engine/base-ref');
const {
  cdPrefix,
  filteredCommand,
} = require('../../engine/filtered-command');
const { resolveCommand } = require('../../engine/providers');
const { stopProcessesIn } = require('../../engine/processes');
const {
  prefixed,
  underFolder,
} = require('../../engine/suite-command-parts');
const { filesFor } = require('../../engine/suite-commands');
const { sameTest } = require('../../engine/suite-failures');
const { npmTestCommand } = require('../../engine/test-commands');
const {
  isLocalRef,
  issueKey,
} = require('@craftorio/shared/roadmap-model');
const {
  PLATFORMS,
  projectPlatform,
} = require('@craftorio/shared/platforms');


const ELSEWHERE_MS = 60e3;
const DELEGATE_TEXT = 8000;
const COMMIT_BRANCHES = ['main', 'master'];
const QUESTIONS_FILE = 'questions.jsonl';

/** #722: simulated import answers exercise local evidence without calling a model or platform CLI. */
async function simulatedQuestion(prompt, { tools }) {
  const question = prompt.split('\n').at(-1) || '';
  let answer = 'Simulated Oracle: no model was called.';
  if (tools.length && /\bwho works\b/i.test(question)) {
    const log = await callTool(tools, 'repo_git', { command: 'log', args: ['--all', '--format=%an'] });
    if (!log.isError && log.text.trim()) {
      const names = [...new Set(log.text.trim().split('\n'))];
      answer = 'Contributors in Git history: ' + names.join(', ') + '.';
    }
  } else if (tools.length && /\bhow.{0,30}\brun the tests\b/i.test(question)) {
    const pkg = await callTool(tools, 'repo_read', { path: 'package.json' });
    if (!pkg.isError) {
      try {
        const command = npmTestCommand(JSON.parse(pkg.text));
        if (command) answer = `Run ${command}.`;
      } catch { /* no readable test script */ }
    }
  }
  return { text: JSON.stringify({ answer, offer: null }), costUsd: 0 };
}

const git = (folder, args) => new Promise((resolve, reject) => {
  execFile('git', withSafeGit(['-C', folder, ...args]), { timeout: 30e3, windowsHide: true, env: { ...engineGitEnv(), GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve(String(stdout).trim())));
});
const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
const inside = (root, p) => { const r = path.relative(path.resolve(root), path.resolve(p)); return !r.startsWith('..') && !path.isAbsolute(r); };

module.exports = (ctx) => {
  const hooks = {};
  const tools = oracleTools(ctx, hooks);
  const bridge = createBridge({ tools: () => tools });
  // #714: the gate turn gets only evidence tools, with no action or delegate hooks. #1103: read-only tools scoped
  // to the gate's run and project (gateTools); one bridge whose scope each gate turn sets (the wake runs its gates
  // one at a time); each call goes to the turn's audit, a refusal to the run's events too.
  /** @type {{ runId?: string, approvalId?: string, tools?: any[] }} */
  let gateScope = {};
  const gateProject = (runId) => {
    try { return runs.firstEvent(path.join(ctx.runFolder(runId), 'events.jsonl'))?.project_id || null; } catch { return null; }
  };
  // a list field of the gate's project: related_projects (the owner's links), gate_opinions (the specialist steps
  // whose opinion a gate turn may read)
  const projectList = (projectId, field) => {
    try {
      const list = projectId && projects.readProject(ctx.ws.projects, pid(projectId))?.[field];
      return Array.isArray(list) ? list.map(String) : [];
    } catch { return []; }
  };
  // a run's Roadmap item and its stage, as stored: no status derivation and no write (the screen's roadmapView may
  // persist skipped items)
  const roadmapItem = (projectId, runId) => {
    const read = roadmaps.readRoadmap(ctx.ws.backlog, pid(projectId));
    const item = roadmaps.itemOfRun(read, String(runId || ''));
    const stage = item && (read.stages || []).find((s) => (s.items || []).includes(item));
    return item ? { stage: stage ? { id: stage.id, name: stage.name || null } : null, item } : null;
  };
  const gateToolsBridge = createBridge({ tools: () => {
    const { runId, approvalId } = gateScope;
    const projectId = runId ? gateProject(runId) : null;
    const calls = gateScope.tools;
    const scope = { runId, projectId, linkedProjects: projectList(projectId, 'related_projects'), opinions: projectList(projectId, 'gate_opinions'), roadmapItem };
    return gateTools(ctx, { ...scope, audit: (record) => {
      calls?.push(record);
      if (record.refused && runId) appendRunEvent(runId, { type: 'oracle.gate_tool', approval_id: approvalId, ...record });
    } });
  } });
  const gateBridge = (scope) => { gateScope = scope || {}; return gateToolsBridge; };
  const oracles = new Map(); // workspace root → its Oracle (the workspace can change)
  const dir = () => ctx.ws.oracle || path.join(ctx.ws.root, 'oracle');
  const simulated = (opts) => !!opts?.mock || simulation.simulationOnly();
  const pid = (projectId) => path.basename(String(projectId || ''));
  const runMock = (runId) => {
    const live = ctx.liveRun(runId);
    if (live) return !!live.mock;
    try { return !!runs.firstEvent(path.join(ctx.runFolder(runId), 'events.jsonl'))?.mock; } catch { return false; }
  };

  // ---- performing the actions (#123) ---------------------------------------------------------
  const backupDir = () => path.join(dir(), 'backups');
  const backupPath = (id, name) => { fs.mkdirSync(backupDir(), { recursive: true }); return path.join(backupDir(), `${id}-${name}`); };
  const synced = (projectId) => backlog.readBacklog(ctx.ws.backlog, pid(projectId))?.issues || [];
  const issueTarget = (projectId) => {
    const id = pid(projectId);
    const data = backlog.readBacklog(ctx.ws.backlog, id);
    if (!data) throw new Error('Sync the backlog first: the issue is written to the synced repository.');
    const p = projects.readProject(ctx.ws.projects, id);
    const platform = data.platform || workspace.readSettings(ctx.ws).backlogPlatform || backlog.DEFAULT_PLATFORM;
    return { id, data, platform, repo: data.repo || p?.repo };
  };
  // #689: where a run's issue is read for its review: the synced backlog's repository, else (a backlog never
  // synced: a new user's project) the project's own repository on its platform
  const reviewTarget = (projectId) => {
    const id = pid(projectId);
    if (backlog.readBacklog(ctx.ws.backlog, id)) {
      const t = issueTarget(projectId);
      if (!t.repo) throw new Error('the synced backlog names no repository');
      return t;
    }
    let p = null;
    try { p = projects.readProject(ctx.ws.projects, id); } catch { /* unknown project */ }
    if (!p) throw new Error(`unknown project ${id || '(none)'}`);
    const platform = projectPlatform(p)?.id;
    if (!p.repo || !platform) throw new Error('the project has no repository on GitHub or GitLab');
    return { id, platform, repo: p.repo };
  };
  const snapshotRoadmap = (a, projectId) => {
    const file = backupPath(a.id, 'roadmap.json');
    fs.writeFileSync(file, JSON.stringify(roadmaps.readRoadmap(ctx.ws.backlog, pid(projectId)), null, 2));
    return { text: 'A copy of the roadmap was taken first.', undo: { type: 'roadmap', projectId: pid(projectId), file } };
  };
  const preview = (what) => ({ ok: true, preview: true, text: `Simulation only: nothing was changed. The app would ${what}.` });

  // #184: a check on a scratch checkout of a project's branch (packages/engine/domains/oracle/oracle-check.js), in the Oracle's folder
  const check = ({ projectId, branch, command }, timeoutMs) => {
    const p = projects.readProject(ctx.ws.projects, pid(projectId));
    if (!p?.folder) throw new Error(`Unknown project: ${projectId}`);
    return oracleCheck.runCheck({ folder: p.folder, branch, command, checksDir: path.join(dir(), 'checks'), timeoutMs });
  };

  async function checkGateBase({ runId, files, failures, mock }) {
    if (mock || runMock(runId)) return { text: 'Simulated run: no base test was executed.' };
    const runDir = ctx.runFolder(runId);
    const events = await runs.runEventsAsync(runDir);
    const wt = runWorktree(runDir, events);
    const relativeFiles = files.map((file) => file.replaceAll('\\', '/').replace(/^\.\//, ''));
    const base = await runBase(runDir, events);
    if (!base || relativeFiles.some((file) =>
      !/^[\w./@+-]+$/.test(file) || path.posix.isAbsolute(file) || file.split('/').includes('..'))) {
      return { text: 'The checker needs a saved base and repository-relative test files.' };
    }
    const suite = latestSuite(runDir, events);
    const workDir = path.relative(wt.dir, wt.work_dir || wt.dir);
    /** @type {{ text: string, ok?: boolean, command?: string|null }[]} */
    const replies = [];
    const assigned = new Set();
    const byFile = new Map();
    for (const failure of failures.filter((item) => item.file && item.suiteLog)) {
      const file = failure.file.replaceAll('\\', '/').replace(/^\.\//, '');
      const logs = byFile.get(file) || new Set();
      logs.add(failure.suiteLog);
      byFile.set(file, logs);
    }
    const deadline = Date.now() + oracleCheck.QUICK_MS;
    // Prefer a specific folder for old outputs whose saved failures have no command provenance.
    const entries = suiteEntries(suite.output).flatMap((entry) => {
      const cd = cdPrefix(entry.command);
      const folder = cd ? path.posix.join(entry.folder, cd.dir) : entry.folder;
      if ([entry.folder, cd?.dir].some((part) => part &&
        (path.win32.isAbsolute(part) || part.split(/[\\/]/).includes('..')))) return [];
      return [{ ...entry, folder, command: cd?.rest || entry.command }];
    }).sort((a, b) => b.folder.length - a.folder.length);
    for (const entry of entries) {
      const recorded = relativeFiles.filter((file) => byFile.get(file)?.has(entry.log));
      const legacy = relativeFiles.filter((file) => !byFile.has(file) && !assigned.has(file));
      const own = [...underFolder(entry.folder, recorded), ...filesFor(entry, legacy)];
      if (!own.length) continue;
      for (const file of own) assigned.add(prefixed(entry.folder, file));
      const timeoutMs = deadline - Date.now();
      if (timeoutMs <= 0) { replies.push({ text: 'The base check reached its time limit.' }); break; }
      try {
        const result = await oracleCheck.runCheck({
          folder: wt.repo, branch: base.tip,
          scope: {
            folder: path.join(workDir, entry.folder),
            files: own,
            commandFor: (present, cwd) => filteredCommand(entry.command, present.map((file) => `./${file}`), cwd),
          },
          checksDir: path.join(dir(), 'checks'), timeoutMs,
        });
        const reproduced = failures.some((failure) => failure.file && (!failure.suiteLog || failure.suiteLog === entry.log) &&
          result.parsedFailures.some((other) => sameTest(
            failure, { ...other, file: prefixed(entry.folder, other.file) }, { exactFile: true },
          )));
        const ok = result.timedOut || result.noTests ? undefined : reproduced ? false
          : result.ok && !result.missingFiles.length ? true : undefined;
        replies.push({ ...result, ok });
      } catch (e) {
        replies.push({ text: String(e.message || e) });
      }
    }
    const unassigned = relativeFiles.filter((file) => !assigned.has(file));
    const ok = replies.some((reply) => reply.ok === false) ? false
      : replies.length && !unassigned.length && replies.every((reply) => reply.ok === true) ? true : undefined;
    const text = replies.map((reply) => reply.text);
    if (unassigned.length) text.push(`No recorded suite command for: ${unassigned.join(', ')}`);
    return { command: replies.map((reply) => reply.command).filter(Boolean).join('\n'), text: text.join('\n\n'), ok };
  }

  const gateOpen = (runId, approvalId) => openGateIndex(runs.runEvents(ctx.runFolder(runId)), approvalId) >= 0;

  function appendRunEvent(runId, event) {
    const live = ctx.liveRun(runId);
    if (live) live.emitEvent(event.type, event);
    else {
      const saved = { ts: new Date().toISOString(), run_id: runId, ...event };
      fs.appendFileSync(path.join(ctx.runFolder(runId), 'events.jsonl'), JSON.stringify(saved) + '\n');
    }
  }

  // the step a retry resumes from (throws when the run cannot be retried)
  const retryStep = ({ runId }) => {
    const o = ctx.resumeOptions({ runId });
    if (o.active) throw new Error('The run is still in progress.');
    if (!o.suggested) throw new Error('No step can be resumed without crossing a decided human gate.');
    return o.suggested;
  };

  const PERFORM = {
    'check.run': async (a) => {
      // the action is done when the check ran, whatever its result (the text says pass or fail)
      return { text: (await check(a.params, oracleCheck.LONG_MS)).text };
    },
    'dispatch.restart': async () => {
      await ctx.dispatchRoadmaps();
      return { text: 'The roadmaps were dispatched: the next planned items start when they can.' };
    },
    'issue.file': async (a, { sim }) => {
      const p = a.params;
      const t = issueTarget(p.projectId);
      const file = backupPath(a.id, 'issue.md');
      fs.writeFileSync(file, String(p.body));
      const cmd = backlog.issueCreateCommand({ platform: t.platform, repo: t.repo, title: p.title, labels: Array.isArray(p.labels) ? p.labels.map(String) : [], file, text: String(p.body) });
      if (sim) return preview(`run ${cmd.display}`);
      const out = await backlog.execCli(cmd.cli, cmd.args);
      return { text: `Filed: ${String(out).trim() || p.title}` };
    },
    'issue.update': async (a, { sim }) => {
      const p = a.params;
      const t = issueTarget(p.projectId);
      const mode = p.mode === 'comment' ? 'comment' : 'replace';
      const file = backupPath(a.id, 'issue.md');
      fs.writeFileSync(file, String(p.body));
      const cmd = backlog.issueSaveCommand({ platform: t.platform, repo: t.repo, number: p.number, mode, file, text: String(p.body) });
      if (sim) return preview(`run ${cmd.display}`);
      let backup = null;
      if (mode === 'replace') {
        const before = (await backlog.fetchIssue({ platform: t.platform, repo: t.repo, number: Number(p.number) })).body || '';
        const copy = backupPath(a.id, 'issue-before.md');
        fs.writeFileSync(copy, before);
        backup = { text: 'The previous description was saved first.', undo: { type: 'issue', projectId: t.id, number: Number(p.number), file: copy } };
      }
      await backlog.execCli(cmd.cli, cmd.args);
      return { text: mode === 'comment' ? `Commented on #${p.number}.` : `Updated the text of #${p.number}.`, backup };
    },
    'process.stop': async (a, { sim }) => {
      const folder = path.resolve(String(a.params.folder));
      const allowed = [ctx.ws.root, ...projects.listProjects(ctx.ws.projects).map((x) => x.folder)].filter(Boolean);
      if (!allowed.some((root) => inside(root, folder))) throw new Error(`${folder} is neither in the workspace nor in a project's folder.`);
      if (sim) return preview(`stop the processes started in ${folder}`);
      const found = await stopProcessesIn(folder);
      return { text: found.length ? `Stopped ${found.filter((x) => x.stopped).length} of ${found.length} process(es): ${found.map((x) => `${x.pid} ${path.basename(x.exe || '')}`).join(', ')}.` : 'No process held the folder.' };
    },
    'roadmap.item': async (a) => {
      const p = a.params;
      const id = pid(p.projectId);
      const item = roadmaps.findItem(roadmaps.readRoadmap(ctx.ws.backlog, id), String(p.itemId));
      if (!item) throw new Error('This roadmap item no longer exists.');
      if (p.action === 'retry' && !(item.runId && ctx.runAlive(item.runId))) {
        const issues = backlog.itemIssues(item);
        const kept = (item.runId && ctx.keptWorkOfRun(item.runId, issues)) || ctx.keptWorkForIssues(issues);
        // fresh (#172): from scratch over the kept work, as the Backlog's confirmed retry does
        if (kept && p.fresh) ctx.allowKeptWork(id, item.id);
        else if (kept) throw new Error(`${kept.error.text} Resume that run instead (run.resume), or retry with fresh: true to start from scratch.`);
      }
      const backup = snapshotRoadmap(a, id);
      roadmaps.itemAction(ctx.ws.backlog, id, String(p.itemId), p.action, { alive: ctx.runAlive });
      await ctx.dispatchRoadmaps();
      return { text: `Roadmap item ${p.itemId}: ${p.action === 'skip' ? 'skipped' : 'planned again'}.`, backup };
    },
    'roadmap.stages': async (a) => {
      const id = pid(a.params.projectId);
      // append (#164, #172): every item already planned keeps its stage and its order; only new items come in
      if (a.params.append) {
        const before = roadmaps.readRoadmap(ctx.ws.backlog, id).stages || [];
        const ids = (stages) => stages.map((s) => (s.items || []).map((x) => x.id));
        const kept = ids(a.params.stages).map((list, i) => list.filter((x) => (ids(before)[i] || []).includes(x)));
        if (ids(before).some((list, i) => JSON.stringify(list) !== JSON.stringify(kept[i] || []))) throw new Error('An append may only add items: a planned item moved or disappeared. Nothing was saved.');
      }
      // #284: `disabled` is the owner's switch: whatever the Oracle sends, the stored value is kept
      const sent = (a.params.stages || []).map((s) => { const { disabled, ...rest } = s || {}; return rest; });
      // #287 base: the roadmap's updatedAt the stages were built from (the Product Owner's move): a
      // roadmap written since gets only what this edit changed, or nothing with the reason
      const base = a.params.base || null;
      const edit = merge.onStored({ stored: roadmaps.readRoadmap(ctx.ws.backlog, id), stages: sent, base, read: base ? roadmaps.readRoadmapAt(ctx.ws.backlog, id, base) : null });
      if (!edit.ok) throw new Error(edit.reason);
      const backup = snapshotRoadmap(a, id);
      roadmaps.saveStages(ctx.ws.backlog, id, edit.stages, { issues: synced(id), alive: ctx.runAlive });
      await ctx.dispatchRoadmaps();
      return { text: `The roadmap of ${id} was saved (validated, ${a.params.stages.length} stage(s)).`, backup };
    },
    'run.resume': async (a, { mock }) => {
      ctx.refusePausedResume(a.params.runId);
      const out = await ctx.resumeRun({ runId: a.params.runId, step: a.params.step, instruction: a.params.instruction || null, mock });
      return { text: `Resumed from ${a.params.step}: run ${out.runId}.` };
    },
    'run.retry': async (a, { mock }) => {
      const step = retryStep(a.params);
      ctx.refusePausedResume(a.params.runId);
      const out = await ctx.resumeRun({ runId: a.params.runId, step, mock });
      return { text: `Retried from ${step}: run ${out.runId}.` };
    },
    'run.stop': async (a) => {
      const run = ctx.liveRun(a.params.runId);
      if (!run && ctx.runAlive(a.params.runId)) throw new Error(`Run ${a.params.runId} runs in another app window or a terminal: stop it there.`);
      if (!run) throw new Error(`Run ${a.params.runId} is not in progress.`);
      run.stop();
      return { text: `Run ${a.params.runId} was stopped.` };
    },
    'skill.restore': async (a) => {
      const id = path.basename(String(a.params.id));
      const copy = backupPath(a.id, `skill-${id}`);
      fs.cpSync(path.join(ctx.ws.skills, id), copy, { recursive: true });
      await ctx.restoreSkill(id);
      return { text: `Skill ${id} is the bundled default again (the edited copy is in the trash).`, backup: { text: 'A copy of the edited skill was kept.', undo: { type: 'dir', target: path.join(ctx.ws.skills, id), file: copy } } };
    },
    'workflow.commit': async (a, { sim }) => {
      const p = a.params;
      const project = projects.readProject(ctx.ws.projects, pid(p.projectId));
      if (!project?.folder || !fs.existsSync(project.folder)) throw new Error(`Unknown project, or its folder is missing: ${p.projectId}`);
      const branch = await git(project.folder, ['rev-parse', '--abbrev-ref', 'HEAD']);
      if (!COMMIT_BRANCHES.includes(branch)) throw new Error(`The repository is on ${branch}, not on its main branch: nothing was committed.`);
      const rels = p.files.map((f) => String(f.path).replace(/\\/g, '/'));
      const dirty = await git(project.folder, ['status', '--porcelain', '--', ...rels]);
      if (dirty) throw new Error(`These files have uncommitted changes: ${dirty.split('\n').join('; ')}. Nothing was committed.`);
      // #279: a Conventional Commit, unless the project keeps its own convention (commit_convention: free)
      const bad = conventional.checkCommitMessages([String(p.message)], { convention: conventional.commitConvention(project.folder) }).findings[0];
      if (bad) throw new Error(`${bad} Nothing was committed.`);
      if (sim) return preview(`write ${rels.join(', ')} and commit them on the local ${branch}`);
      for (const f of p.files) {
        const target = path.resolve(project.folder, String(f.path));
        if (!inside(project.folder, target)) throw new Error(`${f.path} is outside the repository.`);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, f.content);
      }
      await git(project.folder, ['add', '--', ...rels]);
      await git(project.folder, ['commit', '-m', String(p.message), '--', ...rels]);
      const sha = await git(project.folder, ['rev-parse', '--short', 'HEAD']);
      return { text: `Committed ${sha} on the local ${branch} (not pushed). git revert ${sha} undoes it.` };
    },
    'workflow.restore': async (a) => {
      const file = path.basename(String(a.params.file));
      const copy = backupPath(a.id, `workflow-${file}`);
      fs.copyFileSync(path.join(ctx.ws.workflows, file), copy);
      await ctx.restoreWorkflow(file);
      return { text: `Workflow ${file} is the bundled default again (the edited copy is in the trash).`, backup: { text: 'A copy of the edited workflow was kept.', undo: { type: 'file', target: path.join(ctx.ws.workflows, file), file: copy } } };
    },
  };

  async function perform(a, /** @type {{ mock?: boolean }} */ { mock } = {}) {
    const fn = PERFORM[a.kind];
    if (!fn) throw new Error(`Unknown action: ${a.kind}`);
    const out = await fn(a, { mock: !!mock, sim: simulation.simulationOnly() });
    return { ok: true, ...out };
  }
  // #240: the owners' inboxes (po:request, supervisor:request) run their mechanical kinds with these
  // same functions, checked like a card; the backups go to the Oracle's folder, as a card's do
  const performAction = (kind, params, /** @type {{ mock?: boolean }} */ { mock } = {}) => {
    actions.ACTIONS[kind]?.check?.(params);
    return perform({ id: `request-${Date.now().toString(36)}`, kind, params }, { mock });
  };
  // #241: what can be known before a request waits for the owner's click (it is refused at once otherwise)
  const PRECHECK = {
    'run.resume': ({ runId, step }) => {
      const o = ctx.resumeOptions({ runId });
      if (o.active) throw new Error('The run is still in progress.');
      if (!(o.steps || []).some((x) => x.id === step)) throw new Error(`Run ${runId} has no step ${step}.`);
    },
    'run.retry': (p) => { retryStep(p); },
  };
  const checkAction = (kind, params) => {
    actions.ACTIONS[kind]?.check?.(params);
    PRECHECK[kind]?.(params);
  };
  const restoreAction = (undo) => restore(null, undo);
  // How an owner's inbox takes a request now (agent-inbox.js handle's wait / check / after): a kind in
  // clickKinds, a request content asked for (byContent), a kind of confirmKinds the Oracle's model asked
  // for by day (byModel), a kind the Night watch does not allow, or one more watch action on an item that
  // already had LOOP_CAP tonight waits for the owner's click; under the watch, what the owner ran and
  // what waits are in the night log.
  // `owner`: 'product-owner' | 'supervisor'; `project`: the PO's project, added to the params it checks.
  const inboxRules = (owner, { clickKinds = [], confirmKinds = [], project = null, byContent = false, byModel = false } = {}) => {
    // the watch in force: the Night watch, or by day Self-healing's standing watch (#278)
    const watch = actions.watchState(dir(), workspace.readSettings(ctx.ws));
    const allowed = night.readPermissions(dir()).allowed;
    const withProject = (params) => (project ? { ...params, projectId: project } : params);
    // the watch actions the owners already ran alone on this item tonight (as nightDecision counts them)
    const actionsOn = (params) => {
      const { target } = night.targetOf(withProject(params));
      const since = actions.watchSince(watch);
      return night.readNightLog(dir()).filter((e) => e.type === 'oracle.action' && e.auto && e.target === target && (!since || e.ts >= since)).length;
    };
    // by day under Self-healing the owner's own requests (not the Oracle's model) keep the daytime rules
    const ruling = watch.selfHealing && !byModel ? { ...watch, active: false } : watch;
    const why = (kind, params) => {
      if (byContent) return { reason: 'content', text: 'Content the Oracle read asked for it: it waits for the owner\'s click.' };
      const text = agentInbox.waitReason(kind, params, { clickKinds, confirmKinds: byModel ? confirmKinds : [], watch: ruling, allowed });
      if (text) return { reason: 'permission', text };
      if (ruling.active && actionsOn(params) >= night.LOOP_CAP) return { reason: 'loop', text: `The item already had ${night.LOOP_CAP} watch actions ${watch.selfHealing ? 'today' : 'tonight'}: it waits for the owner's click.` };
      return null;
    };
    return {
      wait: (kind, params) => why(kind, params)?.text || null,
      check: (kind, params) => checkAction(kind, withProject(params)),
      after: (r) => {
        if (!watch.active) return;
        const where = night.targetOf(withProject(r.params));
        const permission = night.permissionOf(r.kind, r.params);
        if (r.pending) night.logNight(dir(), 'oracle.blocked', { actionId: r.ref, kind: r.kind, ...where, reason: why(r.kind, r.params)?.reason || 'permission', owner, requestedBy: r.from });
        else night.logNight(dir(), 'oracle.action', { actionId: r.ref, kind: r.kind, title: r.text, ...where, permission, auto: !!r.auto, ok: r.ok, result: r.text, owner, requestedBy: r.from });
      },
    };
  };

  // Undo: puts back the backup an action took.
  async function restore(a, undo) {
    if (!undo?.file || !fs.existsSync(undo.file)) throw new Error('The backup is no longer there.');
    switch (undo.type) {
      case 'roadmap':
        roadmaps.writeRoadmap(ctx.ws.backlog, undo.projectId, JSON.parse(fs.readFileSync(undo.file, 'utf8')));
        await ctx.dispatchRoadmaps();
        return { text: `The roadmap of ${undo.projectId} is back to its copy from before the action.` };
      case 'file':
        fs.copyFileSync(undo.file, undo.target);
        return { text: `${path.basename(undo.target)} is back to the edited copy.` };
      case 'dir':
        fs.rmSync(undo.target, { recursive: true, force: true });
        fs.cpSync(undo.file, undo.target, { recursive: true });
        return { text: `${path.basename(undo.target)} is back to the edited copy.` };
      case 'issue': {
        const t = issueTarget(undo.projectId);
        const cmd = backlog.issueSaveCommand({ platform: t.platform, repo: t.repo, number: undo.number, mode: 'replace', file: undo.file, text: fs.readFileSync(undo.file, 'utf8') });
        if (simulation.simulationOnly()) return { text: `Simulation only: the app would run ${cmd.display}.` };
        await backlog.execCli(cmd.cli, cmd.args);
        return { text: `The description of #${undo.number} is back.` };
      }
      default:
        throw new Error('This backup cannot be put back.');
    }
  }

  // ---- delegation (#123) -----------------------------------------------------------------------
  async function askProductOwner({ projectId, question, mode, sim }) {
    const id = pid(projectId);
    const p = projects.readProject(ctx.ws.projects, id);
    if (!p) throw new Error(`Unknown project: ${projectId}`);
    const data = ctx.withIssueRuns(backlog.readBacklog(ctx.ws.backlog, id));
    if (!data) throw new Error('Sync the backlog first: the Product Owner reads the synced issues.');
    const settings = workspace.readSettings(ctx.ws);
    const out = await productOwner.ask({
      backlogDir: ctx.ws.backlog, projectId: id, runsDir: ctx.ws.runs, question, data,
      activeRuns: ctx.activeRuns().filter((r) => r.projectId === id),
      runs: runs.runsForProject(runs.listRuns(ctx.ws.runs), p),
      ...productOwnerWorkflows(ctx, p), // #790, #791: the project's workflows, its default and its kinds
      folder: p.folder, agent: agents.readAgent(ctx.ws.agents, agents.PRODUCT_OWNER_ID),
      skillsDirs: [ctx.ws.skills, ctx.BUNDLED_SKILLS_DIR], resolveCommand,
      budget: sim ? null : () => ctx.monthBudget({ settings }),
      mock: sim, mode, timeZone: settings.timeZone,
      contextGuardRail: settings.contextGuardRail, // #309
      runDefaults: runDefaultsNow(ctx, p), // #785
      language: settings.language, // #327, #328
    });
    const m = out.message || {};
    const draft = m.issue?.draft;
    const text = [m.text, draft ? `Draft: ${draft.title}\n\n${draft.body || ''}` : ''].filter(Boolean).join('\n\n');
    return { text, costUsd: m.costUsd || 0, model: m.model || null, error: !!m.error, ref: `the Product Owner's conversation of ${id}` };
  }

  // A run's tool calls and costs, read from its files (no model): per step and agent, per tool.
  function analyzeRunUse(runId) {
    const runDir = ctx.runFolder(runId);
    const calls = new Map();
    const perStep = new Map();
    const where = new Map(); // session id → { agent, step } (session.opened), the step updated per turn
    let failed = 0;
    for (const e of runs.runEvents(runDir, { activity: true })) {
      if (e.type === 'session.opened') where.set(e.session_id, { agent: e.session?.agent, step: e.session?.step_id });
      if (e.type === 'session.message_sent' && where.has(e.session_id)) where.get(e.session_id).step = e.step_id || where.get(e.session_id).step;
      if (e.type !== 'session.stream') continue;
      // #321: only a result that failed (the activity view keeps the results with is_error)
      if (e.item?.kind === 'tool_result') { if (e.item.is_error) failed++; continue; }
      if (e.item?.kind !== 'tool_call') continue;
      calls.set(e.item.name, (calls.get(e.item.name) || 0) + 1);
      const s = where.get(e.session_id) || {};
      const key = `${s.step || '?'} (${s.agent || '?'})`;
      perStep.set(key, (perStep.get(key) || 0) + 1);
    }
    let sessions = [];
    try { sessions = JSON.parse(fs.readFileSync(path.join(runDir, 'summary.json'), 'utf8')).sessions || []; } catch { /* still running */ }
    const total = sessions.reduce((s, x) => s + (Number(x.cost_usd) || 0), 0);
    const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, n]) => `- ${k}: ${n}`).join('\n') || '- none';
    return {
      text: [
        `Run ${path.basename(runDir)}: ${[...calls.values()].reduce((s, n) => s + n, 0)} tool calls, ${failed} failed tool results, cost $${total.toFixed(2)}${sessions.length ? '' : ' (no summary yet: the run is in progress)'}.`,
        `Tool calls per tool:\n${top(calls)}`,
        `Tool calls per step (agent):\n${top(perStep)}`,
        `Cost per session:\n${sessions.map((x) => `- ${x.agent || x.name || x.id || '?'} (${x.model || x.provider || '?'}): $${(Number(x.cost_usd) || 0).toFixed(2)}, ${x.turns ?? '?'} turns`).join('\n') || '- none'}`,
      ].join('\n\n'),
      costUsd: 0, model: null, error: false, ref: `run ${path.basename(runDir)}`,
    };
  }

  async function delegate(/** @type {Record<string, any>} */ { to, question, projectId, runId, branch, command } = {}, /** @type {{ mock?: boolean }} */ { mock } = {}) {
    const sim = simulated({ mock });
    const q = String(question || '').trim();
    if (!q) throw new Error('Say what to ask.');
    let out;
    try {
      if (to === 'product-owner' || to === 'issue-draft') out = await askProductOwner({ projectId, question: q, mode: to === 'issue-draft' ? 'issue' : 'plan', sim });
      else if (to === 'supervisor') {
        if (!runId) throw new Error('Say which run (runId) the supervisor should look at.');
        if (sim && !runMock(runId)) throw new Error('Simulation only: the supervisor would analyze a real run with a model.');
        const res = await supervisor.analyzeRun({ runDir: ctx.runFolder(runId), question: q, workflowsDir: ctx.workflowDirs(), skillsDirs: [ctx.ws.skills, ctx.BUNDLED_SKILLS_DIR], resolveCommand, language: workspace.readSettings(ctx.ws).language });
        const a = res.analysis || {};
        out = {
          text: [a.summary, a.root_cause && `Root cause: ${a.root_cause}`, ...(a.recommendations || []).map((r) => `- ${r.title}${r.action && r.action !== 'none' ? ` (${r.action}${r.step ? ` from ${r.step}` : ''})` : ''}`)].filter(Boolean).join('\n\n'),
          costUsd: res.costUsd || 0, model: res.model || null, error: false, ref: path.relative(ctx.ws.root, res.artifactPath),
        };
      } else if (to === 'analyzer') {
        if (!runId) throw new Error('Say which run (runId) to analyze.');
        out = analyzeRunUse(runId);
      } else if (to === 'checker') {
        // #184: no model; a test command runs with CRAFTORIO_SIMULATION_ONLY=1, stopped after ~2 min
        const res = await check({ projectId, branch, command }, oracleCheck.QUICK_MS);
        out = { text: res.text, costUsd: 0, model: null, error: false, ref: `a check of ${branch}` };
      } else throw new Error(`Unknown agent: ${to}`);
    } catch (e) {
      out = { text: e.message || String(e), costUsd: 0, model: null, error: true, ref: null };
    }
    const text = cut(String(out.text || '(no answer)'), DELEGATE_TEXT);
    get().delegated({ to, question: q, text, costUsd: out.costUsd, model: out.model, error: out.error, ref: out.ref });
    return { to, text, costUsd: out.costUsd || 0, error: out.error, ref: out.ref };
  }

  // ---- routing to the owners (#241) -------------------------------------------------------------
  // request_agent: { to: 'po' | 'supervisor', kind, params, reason, projectId?, requestedBy?, mock } →
  // the owner's answer { ok, text, costUsd, error?, pending? }; the owner records it in its conversation
  // and the Oracle's chat gets a short line. An unknown `to` is refused here and recorded nowhere.
  async function requestAgent(/** @type {Record<string, any>} */ { to, kind, params, reason, projectId, requestedBy, mock } = {}) {
    const p = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
    // the Supervisor's inbox is the build front's (phase 4, #590): an engine that does not serve it says so
    const send = to === 'po' ? ctx.productOwnerRequest : to === 'supervisor' ? ctx.supervisorRequest : null;
    const ref = `oracle-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const refusal = !send && agentInbox.learningApprovalRefusal(kind);
    if (refusal) {
      get().requested({ to, ref, requestKind: kind, projectId, text: refusal, error: true });
      return { ok: false, text: refusal, costUsd: 0, error: refusal };
    }
    if (to === 'supervisor' && !send) {
      const error = 'The Supervisor is not served by this engine (the build front is not in its composition).';
      return { ok: false, text: error, costUsd: 0, error };
    }
    if (!send) {
      const error = `Unknown agent: ${to || '(none)'}. request_agent goes to po (the Product Owner: issues, roadmap, queue) or supervisor (the Supervisor: runs, workflows, skills).`;
      return { ok: false, text: error, costUsd: 0, error };
    }
    return send({
      ...(to === 'po' ? { projectId: projectId || p.projectId } : {}),
      kind, params: p, reason, from: 'oracle', ref, byContent: requestedBy === 'content', byModel: true, mock: simulated({ mock }),
    });
  }

  // A card of a kind an owner holds goes to that owner's inbox instead (the Oracle has no write path).
  // `fromOracle`: false only for the owner's own card (oracle:propose with requestedBy 'owner').
  async function proposeOrRoute(input = {}, { fromOracle = true } = {}) {
    const route = actions.ownerOf(input.kind, input.params);
    if (!route || !fromOracle) return get().propose(input, { mock: simulation.simulationOnly() });
    if (!route.kind) throw new Error(`${input.kind} (${input.params?.action || '?'}) is the owner's click on the Roadmap: no agent takes it. Tell the owner, or use request_agent (po: roadmap.skip, roadmap.regroup; supervisor: run.retry, run.resume).`);
    const out = await requestAgent({ to: route.to, kind: route.kind, params: route.params, reason: input.why, requestedBy: input.requestedBy });
    return { routed: true, to: route.to, kind: route.kind, ...out };
  }

  // #560: the facts of a finished run's review, by code: its issues read again from the platform (body
  // and state; the synced copy when the platform cannot be read; a local issue (#207) by its own key, from the
  // local backlog only), its own commits and changed files: from the base's tip right before its local merge
  // (worktree.merged base_commit, #289, as the diff viewer reads it: after a rebase, the worktree's start
  // commit lies below what other runs merged meanwhile), else the worktree's start commit, to its branch or
  // its local merge. `rangeRead: false` when no range could be read (a PR merged remotely, its branch gone).
  async function reviewFacts(runId, summary = {}) {
    const projectId = summary.project_id;
    const refs = (summary.issues || []).filter((i) => i && i.number != null);
    const copies = projectId ? synced(projectId) : [];
    const issues = [];
    for (const ref of refs) issues.push(await reviewIssue(ref, projectId, copies));
    return { issues, ...(await reviewRange(runId, summary)) };
  }

  // One issue of a run's review: read again from the platform, else its synced copy, else the run's own ref
  async function reviewIssue(ref, projectId, copies) {
    const local = isLocalRef(ref);
    const copy = copies.find((i) => issueKey(i) === issueKey(ref)) || null;
    let read = null;
    let error = null;
    try {
      const t = reviewTarget(projectId);
      if (!local) read = await backlog.fetchIssue({ platform: t.platform, repo: t.repo, number: Number(ref.number) });
    } catch (e) { error = String(e?.message || e).split('\n')[0]; /* the synced copy */ }
    const i = read || copy || ref;
    // #689: an issue neither read nor synced says why (the review says so, never "no task list")
    const unread = !local && !read && !copy?.body && error ? { error } : {};
    return { number: Number(ref.number), ...(local ? { local: true } : {}), title: i.title || ref.title || '', state: i.state || 'unknown', body: i.body || '', ...unread };
  }

  // A run's own commits and changed files for its review, by git (see reviewFacts)
  async function reviewRange(runId, summary) {
    const wt = summary.worktree || {};
    const tip = !wt.branch_deleted && wt.branch ? wt.branch : summary.local_merge?.commit;
    let events = [];
    try { events = supervisor.readEvents(ctx.runFolder(runId)); } catch { /* fall back to the summary */ }
    const merged = events.findLast((e) => e.type === 'worktree.merged' && e.base_commit);
    const ready = events.find((e) => e.type === 'worktree.ready');
    const from = merged?.base_commit || effectiveWorktreeBase(events, ready).commit || wt.commit;
    let commits = [];
    let changedFiles = [];
    let rangeRead = false;
    if (wt.repo && from && tip) {
      const range = `${from}..${tip}`;
      try {
        commits = (await git(wt.repo, ['log', '--no-merges', '--format=%h%x1f%s', range])).split('\n').filter(Boolean)
          .map((l) => { const [sha, subject = ''] = l.split('\x1f'); return { sha, subject }; });
        changedFiles = [...new Set((await git(wt.repo, ['log', '--no-merges', '--name-only', '--format=', range])).split('\n').map((f) => f.trim()).filter(Boolean))];
        rangeRead = true;
      } catch { /* the range could not be read */ }
    }
    return { commits, changedFiles, rangeRead };
  }

  // ---- the Oracle of the workspace -------------------------------------------------------------
  const get = () => {
    const root = ctx.ws.root;
    if (!oracles.has(root)) {
      oracles.set(root, oracle.createOracle({
        dir, tools: () => tools, bridge, mcpCommand: () => mcpCommand(!!ctx.host?.isPackaged, resolveCommand),
        createQuestionBridge: (questionTools) => createBridge({ tools: () => questionTools }),
        skillsDirs: () => [ctx.ws.skills, ctx.BUNDLED_SKILLS_DIR], resolveCommand, refuseReal: simulation.refuseRealOracle,
        agent: () => agents.readAgent(ctx.ws.agents, agents.ORACLE_ID),
        settings: () => workspace.readSettings(ctx.ws),
        // the runs' spend, the Oracle's own days, the Supervisor chat's (#280) and the Product Owner's calls this month
        budget: () => ctx.monthBudget(),
        perform, restore,
        notify: (n) => ctx.notify?.(notifier.oracleNotice(n)),
        onChange: (m) => ctx.events.emit('oracle:changed', { id: m.id, role: m.role, kind: m.kind || null }),
        // the morning summary (#172): packages/engine/service/channels/nightwatch.js
        onNightEnd: (w) => ctx.events.emit('nightwatch:ended', w),
        reviewFacts,
        appendRunEvent, gateBridge, gateChecker: checkGateBase, gateOpen,
        // #782: a question that names a run reads its record
        runFolder: (runId) => ctx.runFolder(runId),
      }));
    }
    return oracles.get(root);
  };
  // the Night watch screen's channel (#172) reads the Oracle's state and switches the watch through it
  const oracleService = get;

  // ---- wake-ups (#123) ---------------------------------------------------------------------------
  // whether a wake-up is answered by the simulated Oracle: simulation only, or every run in it simulated;
  // never in a drill (#535: simulated runs, the real Oracle)
  const simulatedWake = (allMock) => simulation.oracleSimulated() || (allMock && !simulation.oracleDrill());
  const wake = createWake({
    events: ctx.events,
    settings: () => workspace.readSettings(ctx.ws),
    file: () => path.join(dir(), 'wake.json'),
    runFolder: (runId) => ctx.runFolder(runId),
    // #729: the gate's advice the wake-ups write (thinking when it opens, none, failed), in the run's events
    onAdvice: (runId, approvalId, oracleAdvice) => appendRunEvent(runId, { type: 'oracle.advice', approval_id: approvalId, oracleAdvice }),
    onGateError: (runId, approvalId, error) => appendRunEvent(runId, {
      type: 'log', level: 'warn', kind: 'oracle_gate_brief', approval_id: approvalId,
      message: `Gate briefing failed for ${approvalId}: ${error.message || error}`,
    }),
    issuesOf: async (runId) => {
      const started = runs.firstEvent(path.join(ctx.runFolder(runId), 'events.jsonl'));
      const issues = started?.issues || (started?.issue ? [started.issue] : []);
      const copies = started?.project_id ? synced(started.project_id) : [];
      return Promise.all(issues.map((issue) => started?.issue_tasks?.[issueKey(issue)] || typeof issue.body === 'string'
        ? issue : reviewIssue(issue, started?.project_id, copies)));
    },
    // #1103: the CI runs of a gate's branch (the ci_runs tool's read, each with the SHA it tested) for the gate's
    // evidence pack; a simulated wake or a run without a project reads none (no platform CLI is called)
    ciOf: async (runId, branch) => {
      const projectId = gateProject(runId);
      if (!projectId || simulatedWake(runMock(runId))) return undefined;
      const out = await callTool(tools, 'ci_runs', { projectId, ref: branch });
      return out.isError ? null : JSON.parse(out.text);
    },
    // #729: the failure banner's decision (the resume selector's allowed steps), advised by the Oracle; a
    // simulated wake has none: resumeOptions gives a simulated run the simulated Oracle's advice itself
    bannerOf: (runId) => {
      if (simulatedWake(runMock(runId))) return null;
      const o = ctx.resumeOptions({ runId });
      if (o.active) return null;
      const options = o.allowedSteps.map((id) => ({ id, label: id }));
      const finished = runs.runEvents(ctx.runFolder(runId)).findLast((e) => e.type === 'workflow.finished');
      return { runId: o.runId, options, level: 2, stoppedAt: o.stoppedAt, failedStep: o.failedStep, suggested: o.suggested, error: finished?.error || '', mock: false };
    },
    projectOf: (runId) => ctx.liveRun(runId)?.projectId || null,
    projectRunning: (projectId) => roadmaps.readRoadmap(ctx.ws.backlog, projectId).state === 'running',
    // #560: the reviews' runs count in whether the batch is simulated
    onWake: ({ lines, runIds, notices, reviews = [], gates = [], banners = [] }) => (ctx.ws ? get().wake({
      lines, runIds, notices, reviews, banners,
      gates: gates.map((gate) => ({ ...gate, mock: simulatedWake(runMock(gate.runId)) })),
      mock: simulatedWake([...runIds, ...reviews.map((r) => r.runId)].every(runMock)),
    }) : { skipped: 'no-workspace' }),
    onChange: () => ctx.events.emit('oracle:changed', { kind: 'wake' }),
    nightWatch: () => !!ctx.ws && actions.watchState(dir(), workspace.readSettings(ctx.ws)).active,
  });
  // #278: Self-healing's findings (packages/engine/service/channels/nightwatch.js) wake the Oracle with their
  // evidence, as lines: one short turn, simulated when every run is → oracle.wake's result
  const oracleFindings = ({ lines, runIds = [] }) => get().wake({ findings: lines, runIds, mock: simulatedWake(runIds.length > 0 && runIds.every(runMock)) });
  // ... in the wake-ups' own scope (settings.oracle.wakeScope): every run but the muted ones, or the
  // runs and roadmaps the Oracle watches; never when wake-ups are off
  const oracleFindingsScope = (runId) => {
    const s = wake.state();
    if (s.wakeScope === 'off') return false;
    const project = ctx.liveRun(runId)?.projectId || null;
    const watched = (s.watching || []).some((w) => w.runId === runId || (!!w.projectId && w.projectId === project));
    return watched || (s.wakeScope === 'all' && !(s.muted || []).includes(runId));
  };
  // runs of this workspace in progress in another app process (#112): each wakes the Oracle once
  const seenElsewhere = new Set();
  const elsewhere = setInterval(timedAs('runs of other processes', async () => {
    try {
      const { ws } = ctx;
      if (!ws || wake.state().wakeScope === 'off') return;
      const list = await runs.listRunsAsync(ws.runs); // #975: never holds the thread
      if (ctx.ws !== ws) return;
      for (const r of list) {
        if (r.status !== 'running' || seenElsewhere.has(r.runId) || ctx.runIsLive(r.runId) || !ctx.runAlive(r.runId)) continue;
        seenElsewhere.add(r.runId);
        wake.take({ type: 'run.elsewhere', run_id: r.runId, ts: new Date().toISOString() });
      }
    } catch { /* checked again next minute */ }
  }), ELSEWHERE_MS);
  elsewhere.unref?.();

  // #602: the Oracle beside a question (domains/oracle/oracle-question.js): one per service, the limit of typed
  // questions per import counted from questions.jsonl too; simulated (no model, cost 0) under CRAFTORIO_SIMULATION_ONLY; each typed question's
  // cost and time go to <oracle dir>/questions.jsonl
  const oracleQuestion = createOracleQuestion({
    connected: () => simulation.simulationOnly() || !!resolveCommand('claude'),
    repositoryFor: ({ id }) => ctx.onboardingRepository?.(id) || null,
    execCli: async (cli, args) => {
      const adapter = PLATFORMS.find((platform) => platform.cli === cli);
      if (!adapter) throw new Error('Unknown platform CLI.');
      const result = await machinePlatformCli(adapter.id, args);
      if (!result.ok) throw new Error('The platform CLI could not read the imported repository.');
      return result.out;
    },
    turn: (prompt, opts) => (simulation.simulationOnly()
      ? simulatedQuestion(prompt, opts)
      : get().questionTurn(prompt, opts)),
    record: (entry) => {
      try {
        fs.mkdirSync(dir(), { recursive: true });
        fs.appendFileSync(path.join(dir(), QUESTIONS_FILE), `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`);
      } catch { /* a record that cannot be written does not stop the answer */ }
    },
    // the limit of each import survives a restart: the earlier records count
    recorded: () => {
      let text = '';
      try { text = fs.readFileSync(path.join(dir(), QUESTIONS_FILE), 'utf8'); } catch { return []; }
      return text.split('\n').flatMap((line) => {
        try { return line.trim() ? [JSON.parse(line)] : []; } catch { return []; }
      });
    },
  });

  hooks.propose = (input) => proposeOrRoute(input);
  hooks.delegate = (input) => delegate(input);
  hooks.requestAgent = (input) => requestAgent(input);
  hooks.watch = (input) => wake.watch(input || {});

  return {
    checkAction,
    inboxRules,
    oracleDelegate: delegate,
    oracleFindings,
    oracleFindingsScope,
    oracleProposeOrRoute: proposeOrRoute,
    oracleQuestion,
    oracleRequestAgent: requestAgent,
    oracleService,
    oracleToolList: () => tools.map(({ name, description }) => ({ name, description })),
    oracleWake: wake,
    performAction,
    restoreAction,
  };
};
