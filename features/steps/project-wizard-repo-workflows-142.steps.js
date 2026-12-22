// The local repository of the project import's "workflows of its own" scenario (#142, what-i-understood.feature): a git
// repository under the scenario's scratch folder (file:// URL, as onboarding.steps.js's), its manifest
// (.craftorio/project.yaml) declaring only its own workflows by file, each a copy of the bundled feature.yaml under its name
// (as project-workflow-kinds.steps.js's #40 repository does), one commit, no `default`.

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { execFileSync } = require('child_process');
const { Given } = require('./fixtures');
const { fileOf } = require('../support/workflows');

const root = path.join(__dirname, '..', '..');

// a git repository with one commit holding `files` (fixed identity, no machine config)
function makeRepository(scratch, name, files) {
  const folder = path.join(scratch, 'folders', name);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
    fs.writeFileSync(path.join(folder, rel), text);
  }
  const config = path.join(scratch, 'empty.gitconfig');
  if (!fs.existsSync(config)) fs.writeFileSync(config, '');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config, GIT_AUTHOR_DATE: '2026-10-01T10:00:00Z', GIT_COMMITTER_DATE: '2026-10-01T10:00:00Z' };
  const git = (args) => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: folder, env, encoding: 'utf8' });
  git(['init', '-q', '-b', 'main']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'Declare the repository workflows']);
  return pathToFileURL(folder).href;
}

// the repository's own copy of the bundled feature.yaml under `own`
const ownCopy = (own) => fs.readFileSync(path.join(root, 'workflows', 'feature.yaml'), 'utf8').replace(/^(\s*name:\s*)feature\s*$/m, `$1${own}`);

Given('a local git repository whose manifest declares its own workflows {string} and {string} is ready to import', async ({ e2e }, a, b) => {
  if (!e2e.scratch) throw new Error('no scratch folder: open the app first');
  const stems = [a, b].map((n) => fileOf(n).replace(/\.yaml$/, ''));
  e2e.localRepo = makeRepository(e2e.scratch, 'repo-flows', {
    'README.md': '# repo-flows\n',
    'package.json': JSON.stringify({ name: 'repo-flows', private: true, scripts: { test: 'node -e ""' } }, null, 2),
    '.craftorio/project.yaml': [
      'version: 1',
      'workflows:',
      ...stems.flatMap((s) => [`  - name: ${s}`, `    file: workflows/${s}.yaml`, '    category: solo']),
      '',
    ].join('\n'),
    ...Object.fromEntries(stems.map((s) => [`.craftorio/workflows/${s}.yaml`, ownCopy(s)])),
  });
});
