// #1100: a file a page loads is a runtime dependency of the UI, not a visual change. visualImpact (engine/project-pages.js)
// gives each changed file `visual`, `non-visual` or `uncertain` with a reason, read from the change's diff against the
// base in a git checkout, with no model. The projects are generic (test/fixtures/visual-impact/), none in Craftorio's
// layout: plain HTML+JS at the root, configured non-standard UI folders, a component/SSR project, a pure backend.
// Each test copies one to a temp repository on `main`, changes it on `feat`, and classifies the change. Also: the
// `visual_impact` filter, and result.md's "Screen not reviewed" for a non-visual change.
require('../../domains/run').useRunComposition(); // the template filters and the run's methods
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { changedPages, changedUiFiles, findUiFolders, visualImpact } = require('../../engine/project-pages');
const { classifyScript, lineEffect, scriptOutline, usesReach } = require('@craftorio/shared/ui-files');
const { WorkflowRun, render } = require('../../engine/workflow');
const { renderResultSummary } = require('../../domains/evidence/result-summary');

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'visual-impact');

/**
 * A temp git repository holding the fixture `name` on `main`, then `change` committed on `feat` (HEAD).
 * change: { <path>: (text) => newText | string | null } (null deletes the file).
 */
function repo(t, name, change = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-impact-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  fs.cpSync(path.join(FIXTURES, name), dir, { recursive: true });
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: dir, windowsHide: true, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'feat');
  for (const [rel, to] of Object.entries(change)) {
    const file = path.join(dir, rel);
    if (to === null) { fs.rmSync(file); continue; }
    const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof to === 'function' ? to(before) : to);
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'change', '--allow-empty');
  return dir;
}
const edit = (from, to) => (text) => {
  assert.ok(text.includes(from), `the fixture holds ${from}`);
  return text.replace(from, to);
};
// file → verdict, and the reasons by file
const verdicts = (list) => Object.fromEntries(list.map((v) => [v.file, v.verdict]));
const one = (dir, file, folders) => visualImpact(dir, 'main', [file], folders)[0];

// ---- plain HTML+JS at the root: one script both pages load ---------------------------------------------

const ROOT = ['./'];
const INTERNAL = { 'js/log.js': edit("queue.push({ message: String(error), where: where });", "queue.push({ message: String(error), where: where, stack: error && error.stack, at: Date.now() });") };
const SHOWN = { 'js/log.js': edit("return count + ' items';", "return count + ' items in the cart';") };

test('#1100 plain HTML+JS: a script both pages load, changed in its error recording only, is non-visual', (t) => {
  const dir = repo(t, 'plain-root', INTERNAL);
  assert.deepEqual(findUiFolders(dir), ['./']);
  assert.deepEqual(changedUiFiles(dir, ['js/log.js'], ROOT), ['js/log.js'], 'still a runtime dependency of the UI');
  assert.equal(changedPages(dir, ['js/log.js'], ROOT).pages.length, 2, 'the pages to capture are unchanged');
  const v = one(dir, 'js/log.js', ROOT);
  assert.equal(v.verdict, 'non-visual');
  assert.match(v.reason, /only logic changes \(`recordFailure`, `queue`\)/);
});

test('#1100 plain HTML+JS: the same script with a change to the text a page shows is visual', (t) => {
  const v = one(repo(t, 'plain-root', SHOWN), 'js/log.js', ROOT);
  assert.equal(v.verdict, 'visual');
  assert.match(v.reason, /`statusText` is used where js\/log\.js renders/);
});

test('#1100 plain HTML+JS: a changed line that writes the DOM, a class or a style is visual', (t) => {
  for (const [from, to, what] of [
    ['el.textContent = statusText(count);', 'el.innerHTML = `<b>${statusText(count)}</b>`;', /changes (?:markup|the DOM)/],
    ['el.textContent = statusText(count);', "el.textContent = statusText(count);\n  el.classList.add('done');", /changes the DOM/],
    ["return count + ' items';", "return { text: count + ' items', tone: '#c00' };", /changes a style value/],
    ["return count + ' items';", "return { text: count + ' items', style: 'bold' };", /changes a class or a style/],
  ]) {
    const v = one(repo(t, 'plain-root', { 'js/log.js': edit(from, to) }), 'js/log.js', ROOT);
    assert.equal(v.verdict, 'visual', to);
    assert.match(v.reason, what);
  }
});

test('#1100 plain HTML+JS: a mixed diff (internal logic and shown text) is visual', (t) => {
  const v = one(repo(t, 'plain-root', { 'js/log.js': (text) => SHOWN['js/log.js'](INTERNAL['js/log.js'](text)) }), 'js/log.js', ROOT);
  assert.equal(v.verdict, 'visual');
});

test('#1100 plain HTML+JS: a page and a stylesheet are visual, whatever their change', (t) => {
  const dir = repo(t, 'plain-root', { 'index.html': edit('<h1>Shop</h1>', '<h1>The shop</h1>'), 'css/site.css': edit('#555', '#333') });
  assert.deepEqual(verdicts(visualImpact(dir, 'main', ['index.html', 'css/site.css'], ROOT)), { 'index.html': 'visual', 'css/site.css': 'visual' });
});

test('#1100 plain HTML+JS: a comment-only change is non-visual', (t) => {
  const v = one(repo(t, 'plain-root', { 'js/log.js': edit('// The site', '// The whole site') }), 'js/log.js', ROOT);
  assert.equal(v.verdict, 'non-visual');
  assert.match(v.reason, /only comments/);
});

test('#1100 a helper that writes its arguments: a call that drops its result still changes what the caller renders', (t) => {
  const sorted = one(repo(t, 'plain-root', { 'js/order.js': edit('return a.at - b.at;', 'return b.at - a.at;') }), 'js/order.js', ROOT);
  assert.equal(sorted.verdict, 'visual', sorted.reason);
  assert.match(sorted.reason, /`sortByDate` \(it writes its arguments\) is used by `renderList` in js\/list\.js, which renders/);
  const names = one(repo(t, 'plain-root', { 'js/order.js': edit('item.name.trim()', 'item.name.trim().toLowerCase()') }), 'js/order.js', ROOT);
  assert.equal(names.verdict, 'non-visual', 'a dropped result of a helper that writes no argument carries nothing on');
  // in one file, and through a helper that passes its argument on to one that writes it
  const text = [
    'function sortByDate(list) {',
    '  list.sort((a, b) => a.at - b.at);',
    '}',
    'function prepare(list) {',
    '  sortByDate(list);',
    '}',
    'function render(list) {',
    '  prepare(list);',
    "  el.innerHTML = list.map((x) => x.name).join('');",
    '}',
    'function log(list) {',
    '  console.log(list.length);',
    '}',
  ].join('\n');
  const o = scriptOutline(text, 'view.js');
  assert.equal(usesReach(o, ['sortByDate'], 'view.js').verdict, 'visual');
  assert.equal(usesReach(o, ['log'], 'view.js').verdict, null);
});

// #444: the base is resolved as the run's worktree started from it: a local run (worktree.remote false) reads its
// change from the local base, a remote one from origin/<base>
test('#1100 the base of the change: the local base for a local run, origin/<base> for a remote one', (t) => {
  const dir = repo(t, 'plain-root');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', ...args], { cwd: dir, windowsHide: true, stdio: 'pipe' });
  git('update-ref', 'refs/remotes/origin/main', 'main');
  git('checkout', '-q', 'main');
  fs.writeFileSync(path.join(dir, 'js/log.js'), SHOWN['js/log.js'](fs.readFileSync(path.join(dir, 'js/log.js'), 'utf8')));
  git('commit', '-q', '-am', 'local main, not on origin');
  git('checkout', '-q', '-b', 'run');
  fs.writeFileSync(path.join(dir, 'js/log.js'), INTERNAL['js/log.js'](fs.readFileSync(path.join(dir, 'js/log.js'), 'utf8')));
  git('commit', '-q', '-am', 'the run\'s change');
  assert.equal(visualImpact(dir, 'main', ['js/log.js'], ROOT, { remote: false })[0].verdict, 'non-visual', 'from the local main');
  assert.equal(visualImpact(dir, 'main', ['js/log.js'], ROOT)[0].verdict, 'visual', 'from origin/main');
  const filter = (remote) => JSON.parse(render(`{{ ['js/log.js'] | visual_impact(inputs.ui_folders, inputs.base_branch, ${remote}) | to_json }}`, { worktree_dir: dir, inputs: { ui_folders: ROOT, base_branch: 'main' } })).due;
  assert.deepEqual([filter(false), filter(true)], [false, true]);
});

// ---- configured non-standard UI folders ----------------------------------------------------------------

const SCREENS = ['client-side/screens/'];

test('#1100 configured UI folders: a shared module whose changed export a screen renders is visual', (t) => {
  const dir = repo(t, 'custom-folders', { 'lib/format.js': edit("+ ' EUR'", "+ ' €'") });
  assert.deepEqual(changedUiFiles(dir, ['lib/format.js'], SCREENS), ['lib/format.js'], 'loaded through the screen\'s import');
  const v = one(dir, 'lib/format.js', SCREENS);
  assert.equal(v.verdict, 'visual');
  assert.match(v.reason, /`price` is used where client-side\/screens\/home\.js renders/);
});

test('#1100 configured UI folders: an export only logic uses, followed through the importing screen, is non-visual', (t) => {
  const dir = repo(t, 'custom-folders', { 'lib/format.js': edit(".replace(/\\s+/g, '-')", ".trim().replace(/\\s+/g, '-')") });
  assert.equal(one(dir, 'lib/format.js', SCREENS).verdict, 'non-visual');
  const screen = repo(t, 'custom-folders', { 'client-side/screens/home.js': edit('seen.set(keyOf(name), value);', 'seen.set(keyOf(name), { value, at: Date.now() });') });
  assert.equal(one(screen, 'client-side/screens/home.js', SCREENS).verdict, 'non-visual', 'a script in a UI folder is read like any other');
});

// ---- a component / SSR project, its UI folders found by auto-detection ---------------------------------

test('#1100 components and SSR: the UI folders are detected; components and server pages are visual', (t) => {
  const dir = repo(t, 'components-ssr', { 'src/components/Card.jsx': edit('className="card"', 'className="card wide"'), 'views/list.ejs': edit('class="items"', 'class="items compact"') });
  const folders = findUiFolders(dir);
  assert.deepEqual(folders, ['src/', 'views/']);
  assert.deepEqual(verdicts(visualImpact(dir, 'main', ['src/components/Card.jsx', 'views/list.ejs'], folders)), { 'src/components/Card.jsx': 'visual', 'views/list.ejs': 'visual' });
});

test('#1100 components: a helper a component renders is visual, a cache only the data layer uses is not', (t) => {
  const money = repo(t, 'components-ssr', { 'src/lib/money.js': edit("'$' +", "'US$ ' +") });
  const shown = one(money, 'src/lib/money.js', findUiFolders(money));
  assert.equal(shown.verdict, 'visual');
  assert.match(shown.reason, /`formatMoney` is used where src\/components\/Card\.jsx renders/);
  const cache = repo(t, 'components-ssr', { 'src/lib/cache.js': edit('return entries.get(key);', 'return entries.has(key) ? entries.get(key) : null;') });
  const logic = one(cache, 'src/lib/cache.js', findUiFolders(cache));
  assert.equal(logic.verdict, 'non-visual', logic.reason);
});

// ---- a pure backend ---------------------------------------------------------------------------------------

test('#1100 a pure backend: no UI folder, no page, every file non-visual and no UI file', (t) => {
  const dir = repo(t, 'backend', { 'server/db.js': edit('pool.push(sql);', 'pool.push({ sql, at: Date.now() });') });
  assert.deepEqual(findUiFolders(dir), []);
  const [v] = visualImpact(dir, 'main', ['server/db.js'], []);
  assert.deepEqual({ verdict: v.verdict, ui: v.ui }, { verdict: 'non-visual', ui: false });
  assert.match(v.reason, /not a UI file/);
});

// ---- what cannot be read is uncertain (counted as visual) -------------------------------------------------

test('#1100 uncertain: a dynamic import, a minified line, a binary or too large diff', (t) => {
  const lazy = repo(t, 'plain-root', { 'js/log.js': edit("  if (!queue.length) return;", "  if (!queue.length) return;\n  import('./extra.js').then((m) => m.more(queue));") });
  assert.deepEqual([one(lazy, 'js/log.js', ROOT).verdict, one(lazy, 'js/log.js', ROOT).reason], ['uncertain', 'line 11: a dynamic import']);
  const minified = repo(t, 'plain-root', { 'js/log.js': (text) => `${text}var a=${'1+'.repeat(300)}1;\n` });
  assert.match(one(minified, 'js/log.js', ROOT).reason, /a minified or generated line/);
  assert.equal(classifyScript({ file: 'x.js', diff: 'diff --git a/x.js b/x.js\nBinary files a/x.js and b/x.js differ\n' }).verdict, 'uncertain');
  const big = `@@ -1,0 +1,2500 @@\n${Array.from({ length: 2500 }, (_, i) => `+var v${i} = ${i};`).join('\n')}`;
  assert.match(classifyScript({ file: 'x.js', diff: big }).reason, /too large to read/);
});

test('#1100 uncertain: no base, no checkout, a deleted script, a file that is not a script', (t) => {
  const dir = repo(t, 'plain-root', INTERNAL);
  assert.deepEqual([one(dir, 'js/log.js', ROOT).verdict], ['non-visual']);
  assert.equal(visualImpact(dir, 'no-such-branch', ['js/log.js'], ROOT)[0].verdict, 'uncertain');
  assert.deepEqual(verdicts(visualImpact(null, 'main', ['js/log.js', 'index.html', 'server/x.go'], ROOT)), { 'js/log.js': 'uncertain', 'index.html': 'visual', 'server/x.go': 'non-visual' });
  const gone = repo(t, 'plain-root', { 'js/log.js': null });
  assert.equal(one(gone, 'js/log.js', ROOT).verdict, 'uncertain');
  const data = repo(t, 'custom-folders', { 'client-side/screens/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n' });
  assert.equal(one(data, 'client-side/screens/logo.svg', SCREENS).verdict, 'uncertain');
});

test('#1100 the classifier never throws: odd input gives a list, an error uncertain', () => {
  assert.deepEqual(visualImpact(undefined, undefined, undefined, undefined), []);
  assert.deepEqual(visualImpact('/no/such/folder', 'main', [42], ROOT).map((v) => v.file), ['42']);
  assert.equal(lineEffect('x'.repeat(500))?.kind, 'uncertain');
  assert.equal(lineEffect('const total = a + b;'), null);
});

// ---- the workflow's filter and result.md ------------------------------------------------------------------

test('#1100 the visual_impact filter: due on a visual or uncertain UI file, the reasons per UI file', (t) => {
  const quiet = repo(t, 'plain-root', INTERNAL);
  const ctx = (worktree_dir) => ({ worktree_dir, inputs: { ui_folders: ROOT, base_branch: 'main' } });
  const read = (dir, files) => JSON.parse(render(`{{ ${JSON.stringify(files)} | visual_impact(inputs.ui_folders, inputs.base_branch) | to_json }}`, ctx(dir)));
  const skipped = read(quiet, ['js/log.js', 'server/x.go']);
  assert.equal(skipped.due, false);
  assert.deepEqual(skipped.files.map((v) => v.file), ['js/log.js'], 'only the UI files');
  assert.match(skipped.reasons, /^js\/log\.js: non-visual, only logic changes/);
  assert.equal(read(repo(t, 'plain-root', SHOWN), ['js/log.js']).due, true);
  assert.equal(read(quiet, ['index.html']).due, true);
});

test('#1100 result.md: a non-visual change claims no unreviewed screen; a visual one still does', (t) => {
  const finished = (dir, screenshots = []) => {
    const run = Object.create(WorkflowRun.prototype);
    run.inputs = { screenshots: 'changed', ui_folders: ROOT, base_branch: 'main' };
    run.ctx = { inputs: run.inputs, worktree_dir: dir, vars: {}, steps: { develop: { output: { committed: true, files_changed: ['js/log.js'], screenshots } } } };
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-impact-result-'));
    t.after(() => fs.rmSync(out, { recursive: true, force: true }));
    return renderResultSummary(out, { workflow: 'feature', status: 'success', run_id: 'r-1100', inputs: run.inputs, steps: run.ctx.steps, ui_files: run.developUiFiles() });
  };
  const quiet = repo(t, 'plain-root', INTERNAL);
  assert.doesNotMatch(finished(quiet), /Screen not reviewed/);
  assert.match(finished(quiet, [{ name: 'home', caption: 'Home', args: [] }]), /Screen not reviewed: no screenshots were taken/, 'screens develop listed stay protected');
  assert.match(finished(repo(t, 'plain-root', SHOWN)), /Screen not reviewed: no screenshots were taken/);
});
