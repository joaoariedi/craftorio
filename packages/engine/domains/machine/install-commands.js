// Install commands suggested for the CLIs the app calls (#147): the Usage screen's provider cards,
// Settings › Agents & CLIs and Settings › General › Voice input show them next to a play button that
// runs them in a terminal (the 'command' terminal kind, packages/engine/service/areas/terminals.js, which refuses
// any command that is not suggested here or by packages/engine/domains/usage/actions-usage.js). Per platform; a tool without a
// one-line installer has no command, only the prose of INSTALL_TEXT. Linux has no single package
// manager (#316): gh, git, glab and gitleaks (#49) get prose that names the distro package instead of a command.
// macOS (#398): the brew commands only when `brew` resolves; without Homebrew, git installs with
// Apple's Command Line Tools and gh, glab and whisper-cli get the prose of MAC_NO_BREW_TEXT.
// #196: OSV-Scanner and gitleaks on Linux and on macOS without Homebrew install with Craftorio's own verified
// download instead (installDownload; tool-download.js, never a shell command: installCommands is unchanged),
// their prose INSTALL_TEXT (with the releases link) kept for when the download fails.
// #155: the Security tab's phase-2 tools: Semgrep and zizmor like lizard below (#202: pipx, else pip, else the
// platform's Python first; Homebrew's formula on macOS), Electronegativity with
// npm, Trivy and actionlint with winget / Homebrew, else the verified download like OSV-Scanner.
// A utility (#401): it never requires the engine. Whether Homebrew is installed comes from the
// callers that resolve commands (`{ brew }`); without it, from the lookup packages/engine/engine/providers.js
// registers when it loads (`setBrewLookup`), else no Homebrew.
// #202: lizard (the complexity tool of the languages the app does not measure itself) installs with pipx when
// pipx is there, else with `<python> -m pip install --user lizard` (a Python >= 3.8 with pip found), else the
// platform's Python first (winget Python.Python.3.12 for this user, Homebrew's python with pipx, Linux's package
// manager's python3 and pipx; else prose naming the distribution's package). Whether Python and pipx are there comes from `{ python, pipx }` (python: the
// command that runs it, or true), else from the last probe of python-probe.js (`setPythonLookup`), else neither.
// lizardInstallCommands: all the variants, for terminals.js's allow list.
// #773: what an imported project other than Node needs before its tests run: projectSetupOf (the language runtimes and
// the setup command, `composer install`), read by domains/project/import-readings.js missingTools (a Node project's
// install is engine/deps-cache.js dependencyInstallCommand).

let brewLookup = () => false;
// #401: how a call without `brew` learns whether Homebrew is installed
function setBrewLookup(fn) {
  brewLookup = typeof fn === 'function' ? fn : () => false;
}

const NO_PYTHON = () => ({ python: null, pipx: false });
let pythonLookup = NO_PYTHON;
// #202: how a call without `python` / `pipx` learns them: () => { python: command | null, pipx: boolean, pkg:
// Linux's package manager (one of LINUX_PACKAGE_MANAGERS, or null) }. Synchronous and cheap: python-probe.js
// registers the last answer of its probe, never a probe itself.
function setPythonLookup(fn) {
  pythonLookup = typeof fn === 'function' ? fn : NO_PYTHON;
}
// #202: the commands that run a Python, in the order python-probe.js tries them
const PYTHON_COMMANDS = { win32: ['python', 'py -3'], other: ['python3', 'python'] };
const pythonCommandsOf = (platform) => PYTHON_COMMANDS[platform === 'win32' ? 'win32' : 'other'];

// #202: per-user Python of winget's Python.Python.3.12 (--scope user), run by its path: the PATH of the
// terminal that installed it is not updated yet
const WIN_USER_PYTHON = '"%LOCALAPPDATA%\\Programs\\Python\\Python312\\python.exe"';
// #202: Linux without a Python that has pip: the distribution's Python and pipx (the lookup's `pkg`, the package
// manager found), the password asked in the terminal
const LINUX_PIPX = {
  'apt-get': 'sudo apt-get install -y python3 pipx',
  dnf: 'sudo dnf install -y python3 pipx',
  pacman: 'sudo pacman -S --needed --noconfirm python python-pipx',
  zypper: 'sudo zypper install -y python3 python3-pipx',
};
// #202: the package managers python-probe.js looks for on Linux (LINUX_PIPX's)
const LINUX_PACKAGE_MANAGERS = Object.keys(LINUX_PIPX);

// #202: the install command of a CLI published on PyPI (`name`: lizard; #155: semgrep, zizmor), or null (Linux
// without Python: the prose of INSTALL_TEXT)
function pipCommand(name, platform, withBrew, { python, pipx, pkg }) {
  const found = python === undefined || pipx === undefined ? pythonLookup() || {} : {};
  const hasPython = python ?? found.python;
  const manager = pkg ?? found.pkg;
  if (pipx ?? found.pipx) return `pipx install ${name}`;
  const win = platform === 'win32';
  if (hasPython) {
    const exe = typeof hasPython === 'string' ? hasPython : win ? 'python' : 'python3';
    // a Python managed by the system (PEP 668: Homebrew's, Debian's) refuses --user without the flag
    return win ? `${exe} -m pip install --user ${name}` : `${exe} -m pip install --user ${name} || ${exe} -m pip install --user --break-system-packages ${name}`;
  }
  if (win) return `winget install -e --id Python.Python.3.12 --scope user && ${WIN_USER_PYTHON} -m pip install --user ${name}`;
  if (platform === 'darwin' && withBrew) return `brew install python pipx && pipx install ${name}`;
  if (platform === 'linux' && LINUX_PIPX[manager]) return `${LINUX_PIPX[manager]} && pipx install ${name}`;
  return null;
}

// #155: the PyPI CLIs pipCommand installs (Python and pipx are looked up for them)
const PIP_TOOLS = [
  'lizard',
  'semgrep',
  'zizmor',
];

// #202: every install command of `name` this platform may suggest, whatever its Python, pipx, Homebrew and package
// manager (terminals.js accepts them all: the command the facts gave stays valid after Python is installed)
function pipVariants(name, platform) {
  const probes = [
    { python: false, pipx: true },
    { python: true, pipx: false },
    ...pythonCommandsOf(platform).map((python) => ({ python, pipx: false })),
    ...[null, ...LINUX_PACKAGE_MANAGERS].map((pkg) => ({ python: false, pipx: false, pkg })),
  ];
  return [true, false].flatMap((withBrew) => probes.map((p) => pipCommand(name, platform, platform === 'darwin' && withBrew, p)));
}
const lizardInstallCommands = (platform = process.platform) => [...new Set(pipVariants('lizard', platform).filter(Boolean))];
// #155: the variants of every PyPI CLI (lizard, semgrep, zizmor), with semgrep's and zizmor's last resort
function pipInstallCommands(platform = process.platform) {
  const all = PIP_TOOLS.flatMap((name) => [...pipVariants(name, platform), name === 'lizard' ? null : `pipx install ${name}`]);
  return [...new Set(all.filter(Boolean))];
}

// #155: Semgrep and zizmor: Homebrew's formula on macOS, else pipCommand; with nothing known of Python (no probe
// yet, no package manager found), `pipx install`, the tools' own documented install
const pypiTool = (name, platform, withBrew, facts) => (withBrew ? `brew install ${name}` : pipCommand(name, platform, withBrew, facts) || `pipx install ${name}`);

// `brew`: whether Homebrew is installed (macOS only); looked up when not given. #202: `python`, `pipx` (lizard;
// #155: semgrep and zizmor too).
function installCommands(platform = process.platform, { brew, python, pipx } = {}) {
  const win = platform === 'win32';
  const mac = platform === 'darwin';
  const withBrew = mac && (brew ?? !!brewLookup());
  const brewOr = (cmd, fallback = null) => (withBrew ? cmd : fallback);
  return {
    claude: win ? 'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"' : 'curl -fsSL https://claude.ai/install.sh | bash',
    codex: 'npm install -g @openai/codex',
    gh: win ? 'winget install --id GitHub.cli -e' : mac ? brewOr('brew install gh') : null,
    git: win ? 'winget install --id Git.Git -e' : mac ? brewOr('brew install git', 'xcode-select --install') : null,
    glab: win ? 'winget install --id GLab.GLab -e' : mac ? brewOr('brew install glab') : null,
    gitleaks: win ? 'winget install --id Gitleaks.Gitleaks -e' : mac ? brewOr('brew install gitleaks') : null,
    'osv-scanner': win ? 'winget install --id Google.OSVScanner -e' : mac ? brewOr('brew install osv-scanner') : null,
    // #155: the Security tab's phase-2 tools (Trivy and actionlint download on Linux, see DOWNLOADED)
    actionlint: win ? 'winget install --id rhysd.actionlint -e' : mac ? brewOr('brew install actionlint') : null,
    electronegativity: 'npm install -g @doyensec/electronegativity',
    semgrep: pypiTool('semgrep', platform, withBrew, { python, pipx }),
    trivy: win ? 'winget install --id AquaSecurity.Trivy -e' : mac ? brewOr('brew install trivy') : null,
    zizmor: pypiTool('zizmor', platform, withBrew, { python, pipx }),
    grok: null,
    lizard: pipCommand('lizard', platform, withBrew, { python, pipx }),
    'whisper-cli': mac ? brewOr('brew install whisper-cpp') : null,
  };
}

const INSTALL_TEXT = {
  gh: 'install the GitHub CLI with your distribution\'s package manager (e.g. sudo apt install gh, sudo dnf install gh); see https://cli.github.com',
  git: 'install git with your distribution\'s package manager (e.g. sudo apt install git, sudo dnf install git)',
  gitleaks: 'install gitleaks with your distribution\'s package manager or from https://github.com/gitleaks/gitleaks/releases',
  glab: 'install the GitLab CLI with your distribution\'s package manager or from https://gitlab.com/gitlab-org/cli/-/releases',
  grok: 'install Grok Build from x.ai (it lands in ~/.grok/bin, which must be on the PATH)',
  lizard: 'install Python 3 and pip with your distribution\'s package manager (e.g. sudo apt install python3-pip pipx, sudo dnf install python3-pip pipx), then: pipx install lizard (or python3 -m pip install --user lizard)',
  'osv-scanner': 'install OSV-Scanner from https://github.com/google/osv-scanner/releases (or: go install github.com/google/osv-scanner/v2/cmd/osv-scanner@latest)',
  actionlint: 'install actionlint from https://github.com/rhysd/actionlint/releases (or: go install github.com/rhysd/actionlint/cmd/actionlint@latest)',
  trivy: 'install Trivy with your distribution\'s package manager or from https://github.com/aquasecurity/trivy/releases',
};

// #398: macOS without Homebrew: what the one-click install needs, and the official alternative (#196: not for
// the tools of DOWNLOADED, which install without Homebrew).
const MAC_NO_BREW_TEXT = {
  gh: 'the one-click install needs Homebrew (https://brew.sh); without it, install the GitHub CLI with the macOS installer from https://cli.github.com',
  glab: 'the one-click install needs Homebrew (https://brew.sh); without it, download the GitLab CLI for macOS from https://gitlab.com/gitlab-org/cli/-/releases',
  lizard: 'lizard needs Python 3: install it from https://www.python.org/downloads/ (or install Homebrew, https://brew.sh), then come back here for the one-click install',
  'whisper-cli': 'whisper-cli installs with Homebrew: install Homebrew (https://brew.sh), then come back here for the one-click install',
};

// The options for one tool: Homebrew is only looked up for a tool that installs with it (not for
// claude, codex and grok, whose commands packages/engine/domains/usage/usage.js reads when it loads).
// #202: Python and pipx are only looked up for the PyPI CLIs (PIP_TOOLS).
const needsBrew = (id) => /\bbrew\b/.test(installCommands('darwin', { brew: true, python: false, pipx: false })[id] || '');
const optsFor = (id, opts) => {
  const probes = PIP_TOOLS.includes(id) ? opts : { python: false, pipx: false, ...opts };
  return opts.brew === undefined && !needsBrew(id) ? { ...probes, brew: false } : probes;
};

// The command that installs a tool on this platform, or null when there is none.
/**
 * @param {string} id
 * @param {string} [platform]
 * @param {{ brew?: boolean, python?: string | false | null, pipx?: boolean, [k: string]: any }} [opts]
 * @returns {string | null}
 */
function installCommand(id, platform = process.platform, opts = {}) {
  return installCommands(platform, optsFor(id, opts))[id] || null;
}

// #196: the tools tool-download.js installs from their verified GitHub release
const DOWNLOADED = [
  'actionlint',
  'gitleaks',
  'osv-scanner',
  'trivy',
];

// #196: whether `id` installs with Craftorio's download on this platform: Linux, or macOS without Homebrew
function installDownload(id, platform = process.platform, opts = {}) {
  if (!DOWNLOADED.includes(id)) return false;
  if (platform === 'linux') return true;
  return platform === 'darwin' && !installCommand(id, platform, opts);
}

// What to show for a tool that is missing: its install command, else the prose.
/**
 * @param {string} id
 * @param {string} [platform]
 * @param {{ brew?: boolean, python?: string | false | null, pipx?: boolean, [k: string]: any }} [opts]
 * @returns {string | null}
 */
function installHint(id, platform = process.platform, opts = {}) {
  return installCommand(id, platform, opts) || (platform === 'darwin' && MAC_NO_BREW_TEXT[id]) || INSTALL_TEXT[id] || null;
}

// #110: the catalog key of installHint's prose (setup.install_text.<id> / setup.install_text_mac.<id>, in
// packages/shared/i18n), so a screen shows it in the interface language; null for a command (shown as it is).
function installHintKey(id, platform = process.platform, opts = {}) {
  if (installCommand(id, platform, opts)) return null;
  if (platform === 'darwin' && MAC_NO_BREW_TEXT[id]) return `setup.install_text_mac.${id}`;
  return INSTALL_TEXT[id] ? `setup.install_text.${id}` : null;
}

// The sign-in command of each CLI with an account (#319: the first-run Setup's ▶ Sign in, run in a
// command terminal like the install commands). Claude Code opens its interactive /login; the same
// on every platform.
function signInCommands() {
  return {
    claude: 'claude /login',
    codex: 'codex login',
    gh: 'gh auth login',
    glab: 'glab auth login',
    grok: 'grok login',
  };
}

// #773: the language runtimes a project needs before its tests can run, and its own setup command (the one that
// fetches its dependencies), by the file that marks the language at the project's root; first match wins. A
// runtime: { name (said to the person), tools (the commands any of which is enough) }; `deps`: the folder its
// dependencies' executables are installed in (vendor/bin/phpunit is the setup's, not a tool to put on the PATH).
const RUNTIME = {
  cargo: { name: 'Rust', tools: ['cargo'] },
  composer: { name: 'Composer', tools: ['composer'] },
  go: { name: 'Go', tools: ['go'] },
  gradle: { name: 'Gradle', tools: ['gradle'] },
  java: { name: 'Java', tools: ['java'] },
  mvn: { name: 'Maven', tools: ['mvn'] },
  php: { name: 'PHP', tools: ['php'] },
  python: { name: 'Python', tools: ['python3', 'python', 'py'] },
};
const PROJECT_SETUPS = [
  { files: ['composer.json'], runtimes: ['php', 'composer'], command: 'composer install', deps: 'vendor' },
  { files: ['go.mod'], runtimes: ['go'], command: 'go mod download' },
  { files: ['Cargo.toml'], runtimes: ['cargo'], command: 'cargo fetch' },
  { files: ['mvnw'], runtimes: ['java'], command: './mvnw dependency:resolve' },
  { files: ['pom.xml'], runtimes: ['java', 'mvn'], command: 'mvn dependency:resolve' },
  { files: ['gradlew'], runtimes: ['java'], command: './gradlew dependencies' },
  { files: ['build.gradle', 'build.gradle.kts'], runtimes: ['java', 'gradle'], command: 'gradle dependencies' },
  { files: ['uv.lock'], runtimes: ['python'], command: 'uv sync', deps: '.venv' },
  { files: ['poetry.lock'], runtimes: ['python'], command: 'poetry install', deps: '.venv' },
  { files: ['requirements.txt'], runtimes: ['python'], command: 'python -m pip install -r requirements.txt', deps: '.venv' },
  { files: ['pyproject.toml'], runtimes: ['python'], command: 'python -m pip install -e .', deps: '.venv' },
];

/**
 * #773: the setup of the project whose root has the files `has` says: { command, deps?, runtimes: [{ id, name,
 * tools }] }, else null (a Node project's is deps-cache.js dependencyInstallCommand's).
 * @param {(file: string) => boolean} has
 */
function projectSetupOf(has) {
  const setup = PROJECT_SETUPS.find(({ files }) => files.some(has));
  if (!setup) return null;
  return { command: setup.command, ...(setup.deps ? { deps: setup.deps } : {}), runtimes: setup.runtimes.map((id) => ({ id, ...RUNTIME[id] })) };
}

module.exports = {
  installCommand,
  installCommands,
  installDownload,
  installHint,
  installHintKey,
  LINUX_PACKAGE_MANAGERS,
  lizardInstallCommands,
  PIP_TOOLS,
  pipInstallCommands,
  projectSetupOf,
  pythonCommandsOf,
  setBrewLookup,
  setPythonLookup,
  signInCommands,
};
