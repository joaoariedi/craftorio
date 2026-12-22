// #576: screens made on the server count as screens. Acceptance tests written before the code:
// - a project whose pages are PHP, JSP, EJS, ERB, Twig, Blade, Razor, Handlebars or Astro has a UI: its
//   run defaults keep the screenshots on and its UI folders cover the page;
// - a .php file or a template counts only when it outputs markup: a PHP library and a service whose
//   templates write configuration files stay back ends, without screenshots;
// - the folder of the pages covers the scripts and styles below it.
// Public seams: runDefaultsWith and the `ui_files` filter (evalExpr), as the workflows' `when:` use it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runDefaultsWith } = require('../../domains/project/project-run-defaults');
const { evalExpr } = require('../../engine/run/templates');
const {
  EJS_APP,
  GLOBAL_SCRIPTS_SITE,
  JSP_APP,
  page,
  PHP_LIBRARY,
  PHP_SITE,
  project,
} = require('../helpers/site-fixtures-576');

const defaultsOf = (folder) => runDefaultsWith({ project: { folder } });
const isUiChange = (file, folders) => Boolean(evalExpr('files | ui_files(folders) | length', { files: [file], folders }));

// ---- more kinds of screens ------------------------------------------------------------------------

const RAZOR = '@page "/users"\n<h1>Users</h1>\n<p>@Model.Count</p>\n';
const KINDS = [
  { kind: 'PHP', file: 'admin/users.php', files: PHP_SITE },
  { kind: 'JSP', file: 'src/main/webapp/WEB-INF/views/users.jsp', files: JSP_APP },
  { kind: 'EJS', file: 'views/cart.ejs', files: EJS_APP },
  { kind: 'ERB', file: 'app/views/users/index.html.erb', files: { Gemfile: "gem 'rails'\n", 'app/views/users/index.html.erb': '<h1>Users</h1>\n<%= @users.size %>\n' } },
  { kind: 'Twig', file: 'templates/users.html.twig', files: { 'composer.json': '{}', 'templates/users.html.twig': '{% block body %}<h1>Users</h1>{% endblock %}\n' } },
  { kind: 'Blade', file: 'resources/views/users.blade.php', files: { 'composer.json': '{}', 'resources/views/users.blade.php': "@extends('layout')\n<h1>{{ $title }}</h1>\n" } },
  { kind: 'Razor view (.cshtml)', file: 'Views/Home/Index.cshtml', files: { 'Shop.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>', 'Views/Home/Index.cshtml': RAZOR } },
  { kind: 'Razor component (.razor)', file: 'Components/Users.razor', files: { 'Shop.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>', 'Components/Users.razor': RAZOR } },
  { kind: 'Handlebars (.hbs)', file: 'views/home.hbs', files: { 'package.json': JSON.stringify({ dependencies: { express: '4.21.0', hbs: '4.2.0' } }), 'views/home.hbs': '<h1>{{title}}</h1>\n' } },
  { kind: 'Handlebars (.handlebars)', file: 'views/home.handlebars', files: { 'package.json': JSON.stringify({ dependencies: { express: '4.21.0' } }), 'views/home.handlebars': '<h1>{{title}}</h1>\n' } },
  { kind: 'Astro', file: 'src/pages/index.astro', files: { 'package.json': JSON.stringify({ dependencies: { astro: '5.0.0' } }), 'src/pages/index.astro': '---\nconst title = "Home";\n---\n<h1>{title}</h1>\n' } },
];

for (const { kind, file, files } of KINDS) {
  test(`#576 ${kind}: the project has a UI, its screenshots stay on and a change to its page is a UI change`, (t) => {
    const d = defaultsOf(project(t, files));
    assert.notEqual(d.kind, 'backend');
    assert.equal(d.screenshots, 'changed');
    assert.notDeepEqual(d.ui_folders, [], 'no UI folder found');
    assert.equal(isUiChange(file, d.ui_folders), true, `${file} is not under ${d.ui_folders.join(', ')}`);
  });
}

// ---- only what outputs markup; a back end stays one -----------------------------------------------

const NO_UI = { kind: 'backend', ui_folders: [], screenshots: 'off' };
const uiOf = (folder) => { const { kind, ui_folders, screenshots } = defaultsOf(folder); return { kind, ui_folders, screenshots }; };

test('#576 a PHP library (no file outputs markup) stays a back end without screenshots', (t) => {
  assert.deepEqual(uiOf(project(t, PHP_LIBRARY)), NO_UI);
});

test('#576 a service whose templates write configuration files stays a back end without screenshots', (t) => {
  assert.deepEqual(uiOf(project(t, {
    'package.json': JSON.stringify({ dependencies: { ejs: '3.1.10', express: '4.21.0' } }),
    'server.js': "require('express')();\n",
    'templates/service.yaml.ejs': 'name: <%= name %>\nport: <%= port %>\n',
    'templates/motd.txt.erb': 'Welcome to <%= host %>\n',
  })), NO_UI);
});

test('#576 an HTTP API without pages stays a back end without screenshots', (t) => {
  assert.deepEqual(uiOf(project(t, { 'go.mod': 'module api\n', 'main.go': 'package main\n', 'internal/users.go': 'package internal\n' })), NO_UI);
});

// ---- the folder of the pages ----------------------------------------------------------------------

test('#576 pages at the root: their folder covers the scripts and the styles below it', (t) => {
  const { ui_folders: folders } = defaultsOf(project(t, GLOBAL_SCRIPTS_SITE));
  assert.equal(isUiChange('js/cart.js', folders), true);
  assert.equal(isUiChange('css/site.css', folders), true);
});

test('#576 pages at the root: a document or the package manifest is still no UI change', (t) => {
  const { ui_folders: folders } = defaultsOf(project(t, GLOBAL_SCRIPTS_SITE));
  assert.equal(isUiChange('README.md', folders), false);
  assert.equal(isUiChange('package.json', folders), false);
});
