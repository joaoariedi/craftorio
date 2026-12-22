// #581: the import's test repositories, made again by script, always the same (fixed authors, dates and
// messages): how a team works (alone, GitHub Flow, Git Flow, squash merges, a fork, a release train, GitLab,
// a monorepo...), with the answers the import must give for each.
//
// CASES: [{ name, about, build(g), expected }], build(g) makes the repository with the helper of makeRepo;
// makeCase(name, dir) builds one case into `dir` (an empty folder) and returns its case.
// As on the platforms, a pull request's topic branch is deleted once merged (g.pr), and a CI file is written whole in
// its commit (always valid YAML).
//
// expected (only the keys given are checked, see service-projects/workflow-interview-team-581.test.js):
// - mode: the Ways of working profile's mode ('local' | 'remote' | 'fork'), null when not known;
//   modeNot: a mode the profile must not give (a team read in doubt is never 'local')
// - baseBranch: profile.baseBranch, the branch work starts from and enters (null: not known / asked)
// - releaseBranch: profile.releaseBranch, the branch a version goes to (production)
// - fixedBranches: evidence.branches.fixed, the long-lived branches listed when more than two (any order)
// - authors: evidence.team.numbers.authors, people (robots left out, one person with two names once)
// - testCommand: profile.testCommand
// - tests: profile.tests
// - flow: analyzeReleaseProcess(folder).flow (#605: Git Flow tags its versions by hand when develop goes up to
//   main, so a deploy of main is not each change: manual)
// - schedule / releaseCandidates: analyzeReleaseProcess(folder).pieces.schedule / .releaseCandidates
// - publishes: [{ file, line }] each found in analyzeReleaseProcess(folder).publishes (what "goes to the
//   clients" on the production branch, with the file, relative with '/', and the 1-based line as the reason)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ANA = ['Ana Souza', 'ana@example.com'];
const ANA_SHORT = ['ana', 'ana@example.com'];
const ANA_WORK = ['Ana Souza', 'ana.souza@work.example'];
const BRUNO = ['Bruno Lima', 'bruno@example.net'];
const CARLA = ['Carla Dias', 'carla@example.org'];
const DIEGO = ['Diego Alves', 'diego@example.io'];
const GITHUB = ['GitHub', 'noreply@github.com'];
const DEPENDABOT = ['dependabot[bot]', '49699333+dependabot[bot]@users.noreply.github.com'];
const ACTIONS_BOT = ['github-actions[bot]', '41898282+github-actions[bot]@users.noreply.github.com'];
const SEMREL_BOT = ['semantic-release-bot', 'semantic-release-bot@martynus.net'];
const PLEASE_BOT = ['release-please[bot]', '55107282+release-please[bot]@users.noreply.github.com'];

const START = Date.UTC(2026, 0, 5, 9, 0, 0);
const HOUR = 3600 * 1000;

/** A git repository in `dir` built step by step, every commit at a fixed date. */
function makeRepo(dir, { cfgDir } = {}) {
  if (!cfgDir) throw new Error('makeRepo needs cfgDir: a folder outside the repository for its empty git config');
  const cfg = path.join(cfgDir, '.team-repos-gitconfig');
  fs.writeFileSync(cfg, '');
  const base = { ...process.env, GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: '1' };
  let tick = 0;
  let n = 0;
  const run = (args, author = ANA, committer = author) => {
    tick += 1;
    const date = new Date(START + tick * HOUR).toISOString();
    const env = {
      ...base,
      GIT_AUTHOR_NAME: author[0], GIT_AUTHOR_EMAIL: author[1], GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: committer[0], GIT_COMMITTER_EMAIL: committer[1], GIT_COMMITTER_DATE: date,
    };
    return execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  };
  const write = (rel, text) => {
    const file = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const g = {
    dir,
    write,
    /** a commit by `who` (committed by `committer`) changing `rel` (or writing `text` into it) */
    commit(who, message, { rel = 'src/app.js', text = null, committer = who } = {}) {
      n += 1;
      if (text != null) write(rel, text);
      else {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.appendFileSync(path.join(dir, rel), `// change ${n}\n`);
      }
      run(['add', '-A'], who, committer);
      run(['commit', '-q', '-m', message], who, committer);
    },
    branch(name, from = null) { run(['checkout', '-q', '-b', name, ...(from ? [from] : [])]); },
    checkout(name) { run(['checkout', '-q', name]); },
    /** renames the current branch */
    rename(name) { run(['branch', '-m', name]); },
    /** a merge commit of `branch` into the current branch, by `who` */
    merge(branch, who, message) { run(['merge', '-q', '--no-ff', branch, '-m', message], who); },
    tag(name) { run(['tag', name]); },
    remote(name, url) { run(['remote', 'add', name, url]); },
    /** a fast-forward of the current branch up to `branch` (no merge commit) */
    fastForward(branch) { run(['merge', '-q', '--ff-only', branch]); },
    /**
     * a pull request: commits on a topic branch off `into`, merged with a merge commit by `merger`; the topic branch
     * is deleted afterwards, as the platforms do (`keep: true` leaves it)
     */
    pr(number, into, merger, commits, { prefix = 'feature/', keep = false } = {}) {
      const topic = `${prefix}pr-${number}`;
      g.checkout(into);
      g.branch(topic);
      for (const [who, msg, rel] of commits) g.commit(who, msg, { rel });
      g.checkout(into);
      g.merge(topic, merger, `Merge pull request #${number} from acme/${topic}`);
      if (!keep) run(['branch', '-q', '-d', topic]);
    },
    /**
     * a squash merge as the platform makes it: one commit on `into`, by the author, committed by the platform;
     * `text` writes the file whole (a CI file stays valid YAML) instead of appending a line to it
     */
    squash(number, who, title, rel = 'src/app.js', text = null) {
      g.commit(who, `${title} (#${number})`, { rel, text, committer: GITHUB });
    },
  };
  run(['init', '-q']);
  return g;
}

const lines = (...l) => `${l.join('\n')}\n`;

const PACKAGE = (name, extra = {}) => `${JSON.stringify({ name, version: '0.1.0', scripts: { test: 'node --test' }, ...extra }, null, 2)}\n`;

// .github/workflows/publish.yml: npm publish on push to main (line 12)
const NPM_PUBLISH_ON_MAIN = lines(
  'name: publish',
  'on:',
  '  push:',
  '    branches: [main]',
  'jobs:',
  '  publish:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - uses: actions/checkout@v4',
  '      - run: npm ci',
  '      - run: npm test',
  '      - run: npm publish',
);

// .github/workflows/test.yml: tests on pull requests and on the work branch, publishes nothing
const TESTS_ON = (branch) => lines(
  'name: test',
  'on:',
  '  pull_request:',
  '  push:',
  `    branches: [${branch}]`,
  'jobs:',
  '  test:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - uses: actions/checkout@v4',
  '      - run: npm ci',
  '      - run: npm test',
);

// .github/workflows/deploy.yml: an image pushed on push to `branch` (docker push at line 11)
const DOCKER_PUSH_ON = (branch) => lines(
  'name: deploy',
  'on:',
  '  push:',
  `    branches: [${branch}]`,
  'jobs:',
  '  image:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - uses: actions/checkout@v4',
  '      - run: docker build -t ghcr.io/acme/shop:latest .',
  '      - run: docker push ghcr.io/acme/shop:latest',
);

// .github/workflows/ship.yml: files copied to a server on push to `branch` (rsync at line 10)
const RSYNC_ON = (branch) => lines(
  'name: ship',
  'on:',
  '  push:',
  `    branches: [${branch}]`,
  'jobs:',
  '  ship:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - uses: actions/checkout@v4',
  '      - run: rsync -az --delete dist/ deploy@shop.example.com:/srv/shop',
);

// Git Flow's history: features into `work`, releases from `work` into `prod` (tagged), an urgent fix into both
function gitFlow(g, work, prod, ciFile, ciText) {
  g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# shop\n' });
  if (prod !== 'main') g.rename(prod);
  g.commit(ANA, 'Add the package', { rel: 'package.json', text: PACKAGE('shop') });
  g.commit(ANA, 'Add the CI', { rel: '.github/workflows/test.yml', text: TESTS_ON(work) });
  g.commit(ANA, 'Add the deploy', { rel: ciFile, text: ciText });
  g.branch(work);
  g.pr(1, work, ANA, [[BRUNO, 'Add the cart', 'src/cart.js'], [BRUNO, 'Test the cart', 'test/cart.test.js']]);
  g.pr(2, work, ANA, [[CARLA, 'Add the payment', 'src/pay.js']]);
  g.checkout(work);
  g.branch('release/1.0');
  g.commit(ANA, 'Bump version to 1.0.0', { rel: 'package.json', text: PACKAGE('shop', { version: '1.0.0' }) });
  g.checkout(prod);
  g.merge('release/1.0', ANA, "Merge branch 'release/1.0'");
  g.tag('v1.0.0');
  g.checkout(work);
  g.merge('release/1.0', ANA, `Merge branch 'release/1.0' into ${work}`);
  g.checkout(prod);
  g.branch('hotfix/1.0.1');
  g.commit(BRUNO, 'Fix the total of an empty cart', { rel: 'src/cart.js' });
  g.checkout(prod);
  g.merge('hotfix/1.0.1', ANA, "Merge branch 'hotfix/1.0.1'");
  g.tag('v1.0.1');
  g.checkout(work);
  g.merge('hotfix/1.0.1', ANA, `Merge branch 'hotfix/1.0.1' into ${work}`);
  g.pr(3, work, ANA, [[CARLA, 'Add the search', 'src/search.js']]);
  g.pr(4, work, ANA, [[BRUNO, 'Add the coupons', 'src/coupon.js']]);
  g.checkout(work);
  g.branch('release/1.1');
  g.commit(ANA, 'Bump version to 1.1.0', { rel: 'package.json', text: PACKAGE('shop', { version: '1.1.0' }) });
  g.checkout(prod);
  g.merge('release/1.1', ANA, "Merge branch 'release/1.1'");
  g.tag('v1.1.0');
  g.checkout(work);
  g.merge('release/1.1', ANA, `Merge branch 'release/1.1' into ${work}`);
  g.pr(5, work, ANA, [[CARLA, 'Add the wish list', 'src/wish.js']]);
  // a clone opens on the production branch: the base must come from the merges, not from HEAD
  g.checkout(prod);
}

// a release by fast-forward: pull requests into `work`, main moved up to it with `git merge --ff-only` (no merge
// commit on main), then one more pull request into `work`
function fastForwardFlow(g, work) {
  g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# shop\n' });
  g.commit(ANA, 'Add the package', { rel: 'package.json', text: PACKAGE('shop') });
  g.commit(ANA, 'Add the CI', { rel: '.github/workflows/test.yml', text: TESTS_ON(work) });
  g.branch(work);
  g.pr(1, work, ANA, [[BRUNO, 'Add the cart', 'src/cart.js']]);
  g.pr(2, work, ANA, [[CARLA, 'Add the payment', 'src/pay.js']]);
  g.checkout('main');
  g.fastForward(work);
  g.tag('v1.0.0');
  g.pr(3, work, ANA, [[BRUNO, 'Add the search', 'src/search.js']]);
  g.checkout('main');
}

// GitHub Flow's history: pull requests by several people merged into main
function githubFlow(g, { authors = [BRUNO, CARLA], merger = ANA, prs = 4, start = 10, files = ['src/a.js', 'src/b.js', 'src/c.js', 'src/d.js'] } = {}) {
  for (let i = 0; i < prs; i += 1) {
    const who = authors[i % authors.length];
    g.pr(start + i, 'main', merger, [[who, `Change ${i + 1}`, files[i % files.length]], [who, `Test change ${i + 1}`, `test/t${i}.test.js`]]);
  }
}

const CASES = [
  {
    name: 'alone',
    about: 'one person pushing straight to main',
    build(g) {
      g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# notes\n' });
      g.commit(ANA, 'Add the package', { rel: 'package.json', text: PACKAGE('notes') });
      for (let i = 0; i < 6; i += 1) g.commit(ANA, `Work ${i}`, { rel: i % 2 ? 'src/app.js' : 'test/app.test.js' });
    },
    expected: { mode: 'local', baseBranch: 'main', authors: 1, testCommand: 'npm test' },
  },
  {
    name: 'alone-tagged',
    about: 'one person, versions tagged by hand, the CI releases on a tag',
    build(g) {
      g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# cli\n' });
      g.commit(ANA, 'Add the package', { rel: 'package.json', text: PACKAGE('cli') });
      g.commit(ANA, 'Release on tags', {
        rel: '.github/workflows/release.yml',
        text: lines('name: release', 'on:', '  push:', "    tags: ['v*']", 'jobs:', '  release:', '    runs-on: ubuntu-latest', '    steps:', '      - uses: actions/checkout@v4', '      - run: gh release create "$GITHUB_REF_NAME"'),
      });
      g.commit(ANA, 'Work 1');
      g.tag('v1.0.0');
      g.commit(ANA, 'Work 2');
      g.tag('v1.1.0');
    },
    expected: { mode: 'local', baseBranch: 'main', authors: 1, flow: 'milestone' },
  },
  {
    name: 'github-flow',
    about: 'pull requests by several people merged into main with merge commits',
    build(g) {
      g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# shop\n' });
      g.commit(ANA, 'Add the package', { rel: 'package.json', text: PACKAGE('shop') });
      g.commit(ANA, 'Add the CI', { rel: '.github/workflows/test.yml', text: TESTS_ON('main') });
      githubFlow(g);
    },
    expected: { mode: 'remote', baseBranch: 'main', authors: 3 },
  },
  {
    name: 'squash-publish',
    about: 'squash merges by several people, each push to main publishes the package',
    build(g) {
      g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# lib\n' });
      g.commit(ANA, 'Add the package', { rel: 'package.json', text: PACKAGE('@acme/lib') });
      g.squash(1, ANA, 'ci: test on main', '.github/workflows/publish.yml', TESTS_ON('main'));
      g.squash(2, ANA, 'ci: publish the package on every push to main', '.github/workflows/publish.yml', NPM_PUBLISH_ON_MAIN);
      g.squash(3, BRUNO, 'feat: parse dates', 'src/date.js');
      g.squash(4, CARLA, 'fix: empty input', 'src/parse.js');
      g.squash(5, BRUNO, 'feat: format numbers', 'src/number.js');
      g.squash(6, DIEGO, 'docs: usage', 'README.md');
      g.squash(7, CARLA, 'test: dates', 'test/date.test.js');
    },
    expected: { mode: 'remote', baseBranch: 'main', authors: 4, flow: 'per-merge', publishes: [{ file: '.github/workflows/publish.yml', line: 12 }] },
  },
  {
    name: 'squash-solo',
    about: 'one person landing every change by a squashed pull request (the number in the subject)',
    build(g) {
      g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# tool\n' });
      g.commit(ANA, 'Add the package', { rel: 'package.json', text: PACKAGE('tool') });
      for (let i = 1; i <= 6; i += 1) g.squash(i, ANA, `feat: step ${i}`, i % 2 ? 'src/tool.js' : 'test/tool.test.js');
    },
    expected: { mode: 'remote', baseBranch: 'main', authors: 1 },
  },
  {
    name: 'fork',
    about: 'a fork of another repository: an upstream remote, the original\'s pull requests in the history',
    build(g) {
      g.commit(BRUNO, 'Initial commit', { rel: 'README.md', text: '# lib\n' });
      g.commit(BRUNO, 'Add the package', { rel: 'package.json', text: PACKAGE('lib') });
      githubFlow(g, { authors: [CARLA, DIEGO], merger: BRUNO });
      g.remote('origin', 'https://github.com/ana-souza/lib.git');
      g.remote('upstream', 'https://github.com/acme/lib.git');
    },
    expected: { mode: 'fork', baseBranch: 'main' },
  },
  {
    name: 'fork-squash',
    about: 'a fork whose original squashes its pull requests',
    build(g) {
      g.commit(BRUNO, 'Initial commit', { rel: 'README.md', text: '# lib\n' });
      g.commit(BRUNO, 'Add the package', { rel: 'package.json', text: PACKAGE('lib') });
      g.squash(1, CARLA, 'feat: a', 'src/a.js');
      g.squash(2, DIEGO, 'feat: b', 'src/b.js');
      g.squash(3, CARLA, 'test: a', 'test/a.test.js');
      g.remote('origin', 'https://github.com/ana-souza/lib.git');
      g.remote('upstream', 'https://github.com/acme/lib.git');
    },
    expected: { mode: 'fork', baseBranch: 'main' },
  },
  {
    name: 'git-flow',
    about: 'develop and main, release/x branches, an urgent fix merged into both, main pushes an image',
    build(g) { gitFlow(g, 'develop', 'main', '.github/workflows/deploy.yml', DOCKER_PUSH_ON('main')); },
    expected: { mode: 'remote', baseBranch: 'develop', releaseBranch: 'main', authors: 3, flow: 'manual', publishes: [{ file: '.github/workflows/deploy.yml', line: 11 }] },
  },
  {
    name: 'git-flow-other-names',
    about: 'Git Flow with branches of other names: told apart by what they do (integration takes work, prod receives it)',
    build(g) { gitFlow(g, 'integration', 'prod', '.github/workflows/ship.yml', RSYNC_ON('prod')); },
    expected: { mode: 'remote', baseBranch: 'integration', releaseBranch: 'prod', flow: 'manual', publishes: [{ file: '.github/workflows/ship.yml', line: 10 }] },
  },
  {
    name: 'three-fixed-branches',
    about: 'dev, staging and main: listed, the person says which is which',
    build(g) {
      g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# app\n' });
      g.commit(ANA, 'Add the package', { rel: 'package.json', text: PACKAGE('app') });
      g.branch('staging');
      g.branch('dev');
      g.pr(1, 'dev', ANA, [[BRUNO, 'Add login', 'src/login.js']]);
      g.pr(2, 'dev', ANA, [[CARLA, 'Add logout', 'src/logout.js']]);
      g.checkout('staging');
      g.merge('dev', ANA, "Merge branch 'dev' into staging");
      g.checkout('main');
      g.merge('staging', ANA, "Merge branch 'staging'");
      g.pr(3, 'dev', ANA, [[BRUNO, 'Add profile', 'src/profile.js']]);
      g.checkout('staging');
      g.merge('dev', ANA, "Merge branch 'dev' into staging");
      g.checkout('main');
      g.merge('staging', ANA, "Merge branch 'staging'");
    },
    expected: { mode: 'remote', baseBranch: null, fixedBranches: ['dev', 'main', 'staging'] },
  },
  {
    name: 'fast-forward-release',
    about: 'develop moved into main by fast-forward (no merge commit on main), then more work on develop',
    build(g) { fastForwardFlow(g, 'develop'); },
    expected: { mode: 'remote', baseBranch: 'develop', releaseBranch: 'main' },
  },
  {
    name: 'fast-forward-other-name',
    about: 'a fast-forward release from a work branch with a name not known (next)',
    build(g) { fastForwardFlow(g, 'next'); },
    expected: { mode: 'remote', baseBranch: 'next', releaseBranch: 'main' },
  },
  {
    name: 'release-train',
    about: 'a weekly scheduled release with -rc.N candidates before each version',
    build(g) {
      g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# sdk\n' });
      g.commit(ANA, 'Add the package', { rel: 'package.json', text: PACKAGE('sdk') });
      g.commit(ANA, 'Release every Monday', {
        rel: '.github/workflows/train.yml',
        text: lines('name: train', 'on:', '  schedule:', "    - cron: '0 9 * * 1'", '  workflow_dispatch:', 'jobs:', '  release:', '    runs-on: ubuntu-latest', '    steps:', '      - uses: actions/checkout@v4', '      - run: npm ci', '      - run: npm publish --tag next'),
      });
      githubFlow(g, { prs: 2 });
      g.tag('v2.0.0-rc.1');
      g.tag('v2.0.0-rc.2');
      g.tag('v2.0.0');
      githubFlow(g, { prs: 2, start: 20, files: ['src/e.js', 'src/f.js'] });
      g.tag('v2.1.0-rc.1');
    },
    expected: { mode: 'remote', baseBranch: 'main', flow: 'train', schedule: true, releaseCandidates: true },
  },
  {
    name: 'gitlab',
    about: 'GitLab merge requests, main copied to the server by the pipeline',
    build(g) {
      g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# site\n' });
      g.commit(ANA, 'Add the package', { rel: 'package.json', text: PACKAGE('site') });
      g.commit(ANA, 'Add the pipeline', {
        rel: '.gitlab-ci.yml',
        text: lines('stages: [test, deploy]', 'test:', '  stage: test', '  script:', '    - npm ci', '    - npm test', 'deploy:', '  stage: deploy', '  rules:', '    - if: $CI_COMMIT_BRANCH == "main"', '  script:', '    - rsync -az public/ deploy@site.example.com:/srv/site'),
      });
      for (const [i, who] of [[1, BRUNO], [2, CARLA], [3, BRUNO]]) {
        g.branch(`feat-${i}`);
        g.commit(who, `Page ${i}`, { rel: `src/page${i}.js` });
        g.checkout('main');
        g.merge(`feat-${i}`, ANA, `Merge branch 'feat-${i}' into 'main'\n\nSee merge request acme/site!${i}`);
      }
      g.remote('origin', 'https://gitlab.com/acme/site.git');
    },
    expected: { mode: 'remote', baseBranch: 'main', authors: 3, flow: 'per-merge', publishes: [{ file: '.gitlab-ci.yml', line: 12 }] },
  },
  {
    name: 'bots-and-aliases',
    about: 'release and dependency robots, and one person under two names and two addresses',
    build(g) {
      g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# app\n' });
      g.write('.mailmap', `${ANA[0]} <${ANA[1]}> <${ANA_WORK[1]}>\n`);
      g.commit(ANA_SHORT, 'Add the package', { rel: 'package.json', text: PACKAGE('app') });
      g.pr(1, 'main', ANA, [[BRUNO, 'Add search', 'src/search.js']]);
      g.pr(2, 'main', ANA, [[DEPENDABOT, 'Bump lodash from 4.17.20 to 4.17.21', 'package.json']], { prefix: 'dependabot/npm/' });
      g.pr(3, 'main', ANA_WORK, [[BRUNO, 'Add sort', 'src/sort.js']]);
      g.pr(4, 'main', ANA, [[PLEASE_BOT, 'chore(main): release 1.1.0', 'CHANGELOG.md']], { prefix: 'release-please--' });
      g.commit(SEMREL_BOT, 'chore(release): 1.2.0 [skip ci]', { rel: 'CHANGELOG.md' });
      g.commit(ACTIONS_BOT, 'Update the generated docs', { rel: 'docs/api.md' });
    },
    expected: { mode: 'remote', authors: 2 },
  },
  {
    name: 'monorepo',
    about: 'npm workspaces with several packages, pull requests into main',
    build(g) {
      g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# mono\n' });
      g.commit(ANA, 'Add the workspaces', { rel: 'package.json', text: PACKAGE('mono', { private: true, workspaces: ['packages/*'] }) });
      g.commit(ANA, 'Add the web package', { rel: 'packages/web/package.json', text: PACKAGE('web') });
      g.commit(ANA, 'Add the api package', { rel: 'packages/api/package.json', text: PACKAGE('api') });
      githubFlow(g, { authors: [BRUNO, CARLA, DIEGO], files: ['packages/web/src/a.js', 'packages/api/src/b.js', 'packages/web/src/c.js', 'packages/api/src/d.js'] });
    },
    expected: { mode: 'remote', baseBranch: 'main', authors: 4 },
  },
  {
    name: 'team-in-doubt',
    about: 'several people pushing straight, no merge and no pull request number: local mode',
    build(g) {
      g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# api\n' });
      g.commit(BRUNO, 'Add the server', { rel: 'src/server.js' });
      g.commit(CARLA, 'Add the routes', { rel: 'src/routes.js' });
      g.commit(BRUNO, 'Add the store', { rel: 'src/store.js' });
      g.commit(CARLA, 'Add the auth', { rel: 'src/auth.js' });
    },
    expected: { mode: 'local', authors: 3 },
  },
  {
    name: 'no-repo-no-test',
    about: 'a folder with Python files, no repository and no test',
    noGit: true,
    build(g) {
      g.write('requirements.txt', 'flask==3.0.0\n');
      g.write('app.py', 'print("hello")\n');
    },
    expected: { mode: null, testCommand: null, tests: 'none' },
  },
];

/** Builds the case `name` into `dir` (an empty folder) → the case. */
function makeCase(name, dir, { cfgDir } = {}) {
  const c = CASES.find((x) => x.name === name);
  if (!c) throw new Error(`No team repository named ${name}`);
  if (c.noGit) {
    const write = (rel, text) => {
      const file = path.join(dir, ...rel.split('/'));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    c.build({ dir, write });
  } else {
    c.build(makeRepo(dir, { cfgDir }));
  }
  return c;
}

module.exports = { CASES, makeCase, makeRepo };
