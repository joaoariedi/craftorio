// #576 internals: what outputs markup (packages/shared/ui-files.js outputsMarkup), the UI folder of a page made on
// the server, what a page loads and a page's address (packages/engine/engine/project-pages.js), and the screens
// step's entries when a page has no address or the project has its own screenshot command.
const test = require('node:test');
const assert = require('node:assert/strict');
const { outputsMarkup, uiFiles } = require('@craftorio/shared/ui-files');
const { changedPages, changedUiFiles, findUiFolders, pageRoute } = require('../../engine/project-pages');
const { screenEntries } = require('../../engine/screenshot-step');
const { lightPath } = require('../../engine/light-path');
const { EJS_APP, page, PAGES_FOLDER_SITE, PHP_SITE, project } = require('../helpers/site-fixtures-576');

const PREVIEW = { '.craftorio/local-preview.yaml': 'command: node serve.js\nurl: http://localhost:4173\n' };

test('#576 outputsMarkup: a .php file by what it outputs, not by its comments or returned strings', () => {
  const php = (text) => outputsMarkup('a.php', text);
  assert.equal(php("<?php\necho '<h1>Hi</h1>';\n"), true);
  assert.equal(php('<?php foreach ($u as $x): ?><li<?= $c ?>>a</li><?php endforeach;'), true);
  assert.equal(php('<?php\n/** <p>Counts</p> */\n// echo "<b>"; <div>\nreturn 1;\n'), false);
  assert.equal(php("<?php\nclass Html { function p($t) { return '<p>' . $t . '</p>'; } }\n"), false);
});

test('#576 outputsMarkup: a template by its tags, generics and other XML are not a page', () => {
  assert.equal(outputsMarkup('a.jsp', '<% List<P> l = new ArrayList<P>(); %>\n'), false);
  assert.equal(outputsMarkup('pom.xml.hbs', '<project><version>{{v}}</version></project>'), false);
  assert.equal(outputsMarkup('a.blade.php', '<x-app-layout>{{ $slot }}</x-app-layout>'), true);
  assert.equal(outputsMarkup('App.razor', '<Router AppAssembly="typeof(App).Assembly" />'), true);
});

test('#576 uiFiles: scripts under the root folder, its tests and tooling aside; a .php that is code never', () => {
  assert.deepEqual(uiFiles(['js/cart.js', 'test/cart.test.js', '.github/x.js', 'README.md'], ['./']), ['js/cart.js']);
  const code = () => false;
  assert.deepEqual(uiFiles(['admin/save.php', 'admin/menu.blade.php', 'admin/a.js'], ['admin/'], code), ['admin/menu.blade.php', 'admin/a.js']);
});

test('#576 findUiFolders: a page made on the server gives its views folder, not the whole source', (t) => {
  assert.deepEqual(findUiFolders(project(t, {
    'src/main/webapp/WEB-INF/views/users.jsp': page('Users'),
    'app/views/users/index.html.erb': page('Users'),
    'admin/users.php': page('Users'),
    'src/App.jsx': '',
  })), ['admin/', 'app/views/', 'src/', 'src/main/webapp/']);
});

test('#576 changedUiFiles: a deleted page counts by its name; another site\'s script does not', (t) => {
  const dir = project(t, { ...PAGES_FOLDER_SITE, 'pages/cdn.html': page('Cdn', '<script src="https://cdn.test/tools/seed.js"></script>') });
  assert.deepEqual(changedUiFiles(dir, ['pages/gone.html', 'tools/seed.js', 'js/shop.js'], ['pages/']), ['pages/gone.html', 'js/shop.js']);
  assert.deepEqual(changedUiFiles(project(t, PHP_SITE), ['gone.php', 'lib/db.php'], ['./']), ['gone.php']);
});

test('#576 changedUiFiles: a module imported by a script a page loads counts, a cycle ends', (t) => {
  const dir = project(t, {
    'pages/index.html': page('Home', '<script type="module" src="../js/main.js"></script>'),
    'js/main.js': "import './lib/cart.js';\n",
    'js/lib/cart.js': "import '../main.js';\n",
    'js/other.js': '',
  });
  assert.deepEqual(changedUiFiles(dir, ['js/lib/cart.js', 'js/other.js'], ['pages/']), ['js/lib/cart.js']);
});

test('#576 changedUiFiles: a file over 512 KB is not read, so what it names is not followed', (t) => {
  const site = (filler) => project(t, {
    'pages/index.html': page('Home', '<script src="../js/bundle.js"></script>'),
    'js/bundle.js': `import './cart.js';\n${'x'.repeat(filler)}`,
    'js/cart.js': '',
  });
  const changed = ['js/bundle.js', 'js/cart.js'];
  assert.deepEqual(changedUiFiles(site(1024), changed, ['pages/']), changed);
  assert.deepEqual(changedUiFiles(site(512 * 1024), changed, ['pages/']), ['js/bundle.js']);
});

test('#576 changedPages: a path a template writes through a helper matches by its end', (t) => {
  const dir = project(t, { 'templates/a.html.twig': `<h1>A</h1><script src="{{ asset('js/a.js') }}"></script>`, 'templates/b.html.twig': '<h1>B</h1>', 'web/js/a.js': '' });
  assert.deepEqual(changedPages(dir, ['web/js/a.js'], ['templates/']), { pages: ['templates/a.html.twig'], every: false });
});

test('#576 pageRoute: the address without the served folder; none for a page a controller renders', () => {
  assert.equal(pageRoute('pages/menu.html'), '/pages/menu.html');
  assert.equal(pageRoute('public/index.php'), '/index.php');
  assert.equal(pageRoute('site/pages/menu.html', './site'), '/pages/menu.html');
  for (const p of ['views/cart.ejs', 'src/main/webapp/WEB-INF/views/users.jsp', 'resources/views/a.blade.php', 'templates/a.html']) assert.equal(pageRoute(p), null, p);
});

const entriesOf = (dir, from) => screenEntries({ id: 'shots' }, from, findUiFolders(dir), { worktree_dir: dir, inputs: { e2e_tests: 'off', e2e_command: '' } });

test('#576 screenEntries: a page with no address is said, not captured', (t) => {
  const { entries, logs } = entriesOf(project(t, { ...EJS_APP, ...PREVIEW }), { screenshots: [], files_changed: ['public/js/app.js'] });
  assert.deepEqual(entries, []);
  assert.match(logs.join('\n'), /no address known.*views\/cart\.ejs/);
});

test('#576 screenEntries: nothing derived with a screenshot command of the project, a reason or an E2E suite', (t) => {
  const changed = { screenshots: [], files_changed: ['pages/about.html'] };
  const own = project(t, { ...PAGES_FOLDER_SITE, ...PREVIEW, 'package.json': '{"scripts":{"screenshot":"node shot.js"}}' });
  assert.deepEqual(entriesOf(own, changed).entries, []);
  const site = project(t, { ...PAGES_FOLDER_SITE, ...PREVIEW });
  assert.deepEqual(entriesOf(site, changed).entries.map((e) => e.args), [['--path', '/pages/about.html']]);
  assert.deepEqual(entriesOf(site, { ...changed, no_screens_reason: 'a test id' }).entries, []);
  assert.deepEqual(screenEntries({ id: 'shots' }, changed, ['pages/'], { worktree_dir: site, inputs: { e2e_tests: 'write_and_run', e2e_command: 'npm run e2e' } }).entries, []);
});

test('#576 lightPath: a script of Expected files that a page loads is read in the project\'s folder', (t) => {
  const inputs = { complexity: 1, ui_folders: ['pages/'], task: '## Expected files\n\n- `js/shop.js`\n' };
  assert.equal(lightPath({ ...inputs, repo_path: project(t, PAGES_FOLDER_SITE) }).light, false);
  assert.equal(lightPath(inputs).light, true);
});
