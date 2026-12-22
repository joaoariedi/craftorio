// How fast the engine answers the menu's and the lists' channels with runs at work (#657).
//   npm run engine:load                       seven simulated runs on a clone of this repository, 20 s of questions
//   npm run engine:load -- --busy 20          the same beside 20 processes that only use CPU, as the runs' suites do
//   npm run engine:load -- --runs 3 --seconds 10 --repo <folder> [--json]
// A scratch workspace, simulated runs only (no model call). Each run builds its project's code → tests map
// (`test_map`), the heaviest thing a turn does on the engine. Every ASK_MS each channel is asked; its time counts from
// the moment the question was due, so the time it waited for a held engine is in it. Prints each channel's p50, p95 and
// longest answer, the times the engine was held and by what, and its synchronous calls (the channel engine:load,
// packages/engine/service/areas/engine-load.js). Exits 1 when a channel's p95 is over TARGET_MS.

require('@craftorio/engine/domains/workspace/legacy-env'); // MULTIAGENT_* → CRAFTORIO_* for scripts and shells written before the rename (T2b)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const TARGET_MS = 500;
const ASK_MS = 250;

const WORKFLOW = `apiVersion: craftorio/v1
kind: Workflow
metadata:
  name: engine-load
inputs:
  repo_path: { type: string, required: true }
agents:
  a: { provider: claude, model: m, session: ephemeral, working_dir: "{{ inputs.repo_path }}" }
steps:
${Array.from({ length: 12 }, (_, i) => `  - id: turn_${i + 1}\n    agent: a\n    test_map: true\n    prompt: "Turn ${i + 1}. The map: {{ test_map }}. The commits: {{ inputs.repo_path | git_commits('HEAD~5') }}"`).join('\n')}
`;

const percentile = (list, share) => [...list].sort((a, b) => a - b)[Math.max(0, Math.ceil(share * list.length) - 1)] ?? 0;

/** Asks `channels` ({ name: () => Promise }) every `everyMs` for `ms` → { name: [answer times] }, from the moment each was due. */
async function askAll(channels, { ms, everyMs = ASK_MS }) {
  const times = Object.fromEntries(Object.keys(channels).map((name) => [name, []]));
  const pending = [];
  const start = performance.now();
  for (let due = start; due < start + ms; due += everyMs) {
    const wait = due - performance.now();
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, wait)));
    for (const [name, ask] of Object.entries(channels)) {
      pending.push(Promise.resolve().then(ask).then(() => times[name].push(performance.now() - due)));
    }
  }
  await Promise.all(pending);
  return times;
}

/** → { channels: [{ channel, count, p50, p95, max }], late, sync, over: the channels past TARGET_MS } */
async function measure({ runs = 7, seconds = 20, busy = 0, repo = path.join(__dirname, '..') } = {}) {
  process.env.CRAFTORIO_SIMULATION_ONLY = '1';
  process.env.CRAFTORIO_MOCK_DELAY_SCALE ??= '1';
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-load-')));
  const folder = path.join(root, 'project');
  execFileSync('git', ['clone', '-q', '--local', '--', path.resolve(repo), folder], { stdio: ['ignore', 'ignore', 'inherit'] });
  const {
    setupWorkspace,
    writeSettings,
  } = require('@craftorio/engine/domains/workspace/workspace');
  const { createService } = require('@craftorio/engine/service');
  const service = createService({ host: { trashItem: async () => {}, appVersion: '0.0.0', isPackaged: false, cliHome: path.join(root, 'home') } });
  const ws = setupWorkspace(path.join(root, 'workspace'), { persist: false });
  service.setWorkspace(ws);
  const burners = [];
  try {
    writeSettings(ws, { concurrentRuns: { enabled: true, max: runs, countSimulations: false } });
    fs.writeFileSync(path.join(ws.workflows, 'engine-load.yaml'), WORKFLOW);
    const { api } = service;
    const project = await api['projects:create']({ name: 'load', folder });
    const projectId = project.id;
    const item = (i) => ({ workflow: 'engine-load.yaml', inputs: { repo_path: folder }, mock: true, title: `Planned ${i}`, issues: [{ number: i, title: `Planned ${i}` }] });
    await api['roadmap:save']({ projectId, stages: [{ name: 'Next', note: '', items: [item(1), item(2), item(3)] }], label: 'load' });
    for (let i = 0; i < runs; i++) await api['run:start']({ file: 'engine-load.yaml', inputs: { repo_path: folder }, projectId, mock: true });
    for (let i = 0; i < busy; i++) burners.push(spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(), 6e5); (function burn() { for (let i = 0; i < 1e7; i++); setImmediate(burn); })()'], { stdio: 'ignore' }));
    const times = await askAll({
      'projects:list': () => api['projects:list'](),
      'roadmap:get': () => api['roadmap:get']({ projectId }),
      'runs:active': () => api['runs:active'](),
      'runs:list': () => api['runs:list']({ offset: 0, limit: 50 }),
      'runs:overview': () => api['runs:overview'](),
      'runs:queue': () => api['runs:queue']({}),
      'settings:get': () => api['settings:get'](),
      'workflows:list': () => api['workflows:list']({ projectId }),
    }, { ms: seconds * 1000 });
    const live = api['runs:active']().length;
    const channels = Object.entries(times).map(([channel, t]) => ({
      channel, count: t.length, p50: Math.round(percentile(t, 0.5)), p95: Math.round(percentile(t, 0.95)), max: Math.round(Math.max(...t)),
    })).sort((a, b) => b.p95 - a.p95);
    const { late, sync } = api['engine:load']();
    return { runs, live, channels, late, sync: sync.slice(0, 15), over: channels.filter((c) => c.p95 >= TARGET_MS).map((c) => c.channel) };
  } finally {
    for (const b of burners) b.kill('SIGKILL');
    for (const r of service.api['runs:active']()) { try { service.api['run:stop']({ runId: r.runId }); } catch { /* ended */ } }
    for (let i = 0; i < 100 && service.api['runs:active']().length; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    service.shutdown();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

function print(r) {
  const row = (cells, widths) => cells.map((c, i) => (i ? String(c).padStart(widths[i]) : String(c).padEnd(widths[i]))).join('  ');
  const w = [34, 7, 8, 8, 8];
  console.log(`${r.runs} simulated run(s) started, ${r.live} still at work at the end. Times in ms.\n`);
  console.log(row(['channel', 'asked', 'p50', 'p95', 'longest'], w));
  for (const c of r.channels) console.log(row([c.channel, c.count, c.p50, c.p95, c.max], w));
  console.log(`\nThe engine was held ${r.late.count} time(s), ${r.late.max} ms at the longest:`);
  for (const h of r.late.worst.slice(0, 8)) console.log(`  ${h.ms} ms: ${h.by.map((b) => `${b.what} ${b.ms} ms`).join(', ') || 'work that is not timed'}`);
  console.log(`\n${row(['synchronous work', 'calls', 'total', 'longest', ''], w)}`);
  for (const s of r.sync) console.log(row([s.what, s.count, s.total, s.max, ''], w));
  console.log(r.over.length ? `\nOver the target of ${TARGET_MS} ms for 95 answers in 100: ${r.over.join(', ')}` : `\nEvery channel gives 95 answers in 100 in under ${TARGET_MS} ms.`);
}

if (require.main === module) {
  const value = (name) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
  measure({ runs: Number(value('runs')) || undefined, seconds: Number(value('seconds')) || undefined, busy: Number(value('busy')) || undefined, repo: value('repo') }).then((r) => {
    if (process.argv.includes('--json')) console.log(JSON.stringify(r, null, 2));
    else print(r);
    process.exit(r.over.length ? 1 : 0);
  }).catch((e) => { console.error(e); process.exit(1); });
}

module.exports = {
  askAll,
  measure,
  percentile,
  TARGET_MS,
};
