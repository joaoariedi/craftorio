// @ts-check
// #202: the Python (>= 3.8, with pip), pipx and (Linux) package manager of the engine's machine, for
// install-commands.js's lizard install: probePython() → { python: the command that runs it | null, pipx, pkg }.
// Off the main thread (#389: starting an executable the first time can block the starting thread for seconds on
// Windows): the folders read with resolveCommandAsync, `<python> -m pip --version` run in the tool worker
// (tool-worker.js). `-m pip --version` names pip's Python ("pip 24.0 from … (python 3.12)"); the Microsoft
// Store's python.exe stub prints none, so it does not count. Kept a minute; only who needs lizard's command
// probes (the facts read, architecture-facts.js; cli-setup.js's lizard job; #155: the Security tab's row of a
// missing Semgrep or zizmor, fronts/analyser/channels/security.js). The last answer is what
// install-commands.js's synchronous lookup returns (setPythonLookup), never a probe.

const path = require('path');
const providers = require('../../engine/providers');
const { execShim } = require('./shell');
const { workerClient } = require('./worker-client');
const {
  LINUX_PACKAGE_MANAGERS,
  pythonCommandsOf,
  setPythonLookup,
} = require('./install-commands');

const TTL_MS = 60e3;
const PIP_TIMEOUT_MS = 10e3;
const toolWorker = workerClient(path.join(__dirname, 'tool-worker.js'));

let last = null; // { at, value }
let probing = null;
setPythonLookup(() => (last ? last.value : null));

// `file args` in the tool worker (in this thread when the worker cannot start): { ok, out }
function run(file, args) {
  const opts = { windowsHide: true, timeout: PIP_TIMEOUT_MS };
  const here = () => new Promise((resolve) => {
    execShim(file, args, opts, (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout || ''}${stderr || ''}` }));
  });
  try { return toolWorker({ file, args, opts }).catch(here); } catch { return here(); }
}

const recentPython = (out) => {
  const m = /\(python (\d+)\.(\d+)/i.exec(String(out || ''));
  return !!m && (Number(m[1]) > 3 || (Number(m[1]) === 3 && Number(m[2]) >= 8));
};

async function probe() {
  let python = null;
  for (const command of pythonCommandsOf(process.platform)) {
    const [cmd, ...pre] = command.split(' ');
    const r = await providers.resolveCommandAsync(cmd);
    if (!r || r.shell) continue; // a real executable (python.exe, py.exe), never a .cmd shim
    const out = await run(r.file, [...pre, '-m', 'pip', '--version']);
    if (out.ok && recentPython(out.out)) {
      python = command;
      break;
    }
  }
  const managers = process.platform === 'linux' ? await Promise.all(LINUX_PACKAGE_MANAGERS.map((cmd) => providers.resolveCommandAsync(cmd))) : [];
  const pkg = LINUX_PACKAGE_MANAGERS[managers.findIndex(Boolean)] || null;
  return { python, pipx: !!(await providers.resolveCommandAsync('pipx')), pkg };
}

// This machine's { python, pipx, pkg }, probed at most once a minute (concurrent calls share one probe)
/** @returns {Promise<{ python: string | null, pipx: boolean, pkg: string | null }>} */
async function probePython() {
  if (last && Date.now() - last.at < TTL_MS) return last.value;
  if (!probing) {
    probing = probe().then((value) => {
      last = { at: Date.now(), value };
      return value;
    }).finally(() => { probing = null; });
  }
  return probing;
}

module.exports = {
  probePython,
};
