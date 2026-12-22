// The simulated repositories whose import ends in different settings (#607): real local git repositories in the
// scenario's scratch folder, imported by their file:// URL, built commit by commit so the import's readings (#599,
// packages/engine/domains/project/import-readings.js) find in them what each name says.
// importRepository(scratch, kind) → { folder, name, url }; KINDS lists the names:
// - "one person with a develop branch": npm test; topics merged into develop, develop taken up to main; no CI;
// - "a team with a develop branch": the same by three people through pull requests, a GitHub origin, a CI that runs on
//   pull requests, and the branch "homolog", its last commit IDLE_DAYS ago;
// - "one person with no tests": straight commits on main, no test command, no test file.
// The dates are counted back from now, so "homolog" is always idle for months and the rest always recent.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const DAY = 86400000;
const IDLE_DAYS = 210;
const ANA = ['Ana Lima', 'ana@shop.dev'];
const TEAM = [ANA, ['Bruno Reis', 'bruno@shop.dev'], ['Carla Dias', 'carla@shop.dev']];

const TEST_FILE = "const test = require('node:test');\nconst { price } = require('../src/price');\ntest('price', () => { if (price(2) !== 4) throw new Error('price'); });\n";
const CI_ON_PULL_REQUESTS = 'name: ci\non:\n  pull_request:\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm test\n';

const KINDS = {
  'one person with a develop branch': { name: 'calendar-app', people: [ANA], develop: true, tests: true },
  'a team with a develop branch': { name: 'web-shop', people: TEAM, develop: true, tests: true, ci: true, idle: 'homolog', origin: 'https://github.com/e2e-owner/web-shop.git' },
  'one person with no tests': { name: 'my-site', people: [ANA] },
  'a Go project with tests': { name: 'go-app', people: [ANA], go: true },
  'a fork with tests': { name: 'forked-site', people: TEAM, tests: true, ci: true, origin: 'https://github.com/e2e-owner/forked-site.git', upstream: 'https://github.com/acme/site.git' },
  'a team with automatic merging turned off': { name: 'manifest-site', people: TEAM, tests: true, ci: true, manifest: 'auto_merge: { enabled: false }\nlanguage: invalid\n' },
  'a site published by an integration': { name: 'deployed-site', people: TEAM, tests: true, origin: 'https://github.com/e2e-owner/deployed-site.git' },
};

function importRepository(scratch, kind) {
  const spec = KINDS[kind];
  if (!spec) throw new Error(`unknown repository "${kind}": one of ${Object.keys(KINDS).join(', ')}`);
  const folder = path.join(scratch, 'folders', spec.name);
  fs.mkdirSync(folder, { recursive: true });
  const config = path.join(scratch, 'empty.gitconfig');
  if (!fs.existsSync(config)) fs.writeFileSync(config, '');

  const git = (args, { who = ANA, daysAgo = 0 } = {}) => {
    const date = new Date(Date.now() - daysAgo * DAY).toISOString();
    const env = {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: config,
      GIT_AUTHOR_NAME: who[0],
      GIT_AUTHOR_EMAIL: who[1],
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: who[0],
      GIT_COMMITTER_EMAIL: who[1],
      GIT_COMMITTER_DATE: date,
    };
    return execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: folder, env, encoding: 'utf8' });
  };
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
    fs.writeFileSync(path.join(folder, rel), text);
  };
  const commit = (message, at) => { git(['add', '-A']); git(['commit', '-q', '-m', message], at); };

  write('README.md', `# ${spec.name}\n`);
  if (spec.go) {
    write('go.mod', 'module example.test/go-app\n');
    write('price.go', 'package price\n\nfunc Total(n int) int { return n * 2 }\n');
    write('price_test.go', 'package price\n\nimport "testing"\n\nfunc TestTotal(t *testing.T) { if Total(2) != 4 { t.Fatal("total") } }\n');
  } else {
    write('package.json', JSON.stringify({ name: spec.name, private: true, scripts: spec.tests ? { test: 'node --test' } : { start: 'node src/price.js' } }, null, 2));
    write('src/price.js', 'module.exports = { price: (n) => n * 2 };\n');
  }
  if (spec.tests) write('test/price.test.js', TEST_FILE);
  if (spec.ci) write('.github/workflows/ci.yml', CI_ON_PULL_REQUESTS);
  if (spec.manifest) write('.craftorio/project.yaml', spec.manifest);
  git(['init', '-q', '-b', 'main']);
  commit('First commit', { daysAgo: IDLE_DAYS + 10 });

  if (spec.idle) {
    git(['checkout', '-q', '-b', spec.idle]);
    write('docs/homolog.md', 'An old test server.\n');
    commit('Try a test server', { daysAgo: IDLE_DAYS });
    git(['checkout', '-q', 'main']);
  }

  if (!spec.develop) {
    for (let n = 1; !spec.go && n <= 3; n++) {
      write(`src/change-${n}.js`, `module.exports = ${n};\n`);
      commit(`Change ${n}`, { who: spec.people[n % spec.people.length], daysAgo: 10 - n });
    }
  } else {
    git(['checkout', '-q', '-b', 'develop']);
    // topics merged into develop; after every third, develop taken up to main
    for (let n = 1; n <= 9; n++) {
      const daysAgo = 30 - n * 3;
      const who = spec.people[n % spec.people.length];
      git(['checkout', '-q', '-b', `change-${n}`]);
      write(`src/change-${n}.js`, `module.exports = ${n};\n`);
      commit(`Change ${n}`, { who, daysAgo });
      git(['checkout', '-q', 'develop']);
      const merge = spec.ci ? `Merge pull request #${n} from e2e-owner/change-${n}` : `Merge branch 'change-${n}' into develop`;
      git(['merge', '-q', '--no-ff', '-m', merge, `change-${n}`], { daysAgo });
      git(['branch', '-q', '-D', `change-${n}`]);
      if (n % 3 === 0 && n < 9) {
        git(['checkout', '-q', 'main']);
        git(['merge', '-q', '--no-ff', '-m', "Merge branch 'develop'", 'develop'], { daysAgo });
        git(['checkout', '-q', 'develop']);
      }
    }
    git(['checkout', '-q', 'main']);
  }
  if (spec.origin) git(['remote', 'add', 'origin', spec.origin]);
  if (spec.upstream) git(['remote', 'add', 'upstream', spec.upstream]);
  return { folder, name: spec.name, url: pathToFileURL(folder).href };
}

module.exports = { IDLE_DAYS, importRepository, KINDS };
