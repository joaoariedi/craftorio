// #576: small projects whose screens are not .html / .jsx files, written to a temp folder by the
// tests of the detection, the light path and the screenshots. Exports functions and constants only.
//   project(t, files)   a temp folder holding { <relative path>: <text> }, removed after the test
//   PHP_SITE            pages at the root and in admin/, a library (lib/db.php), a script and a style
//   PHP_LIBRARY         a Composer package: PHP files that output no markup
//   JSP_APP             Maven, the pages in src/main/webapp/WEB-INF/views/
//   EJS_APP             Express, the pages in views/, the script they load served from public/
//   GLOBAL_SCRIPTS_SITE static pages at the root that all load js/cart.js
//   PAGES_FOLDER_SITE   static pages in pages/ that load ../js/shop.js, a tool no page loads
const fs = require('fs');
const os = require('os');
const path = require('path');

function project(t, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'screens-576-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  return dir;
}

const page = (title, head = '') => `<!doctype html>\n<html><head><title>${title}</title>${head}</head>\n<body><h1>${title}</h1></body></html>\n`;

// a PHP file that outputs nothing: its doc comments hold generics, which are not markup
const PHP_CLASS = `<?php
namespace App;

class Db
{
    /** @return array<string, int> */
    public function counts(): array
    {
        return ['users' => 1];
    }
}
`;

const PHP_SITE = {
  'index.php': `<?php require 'lib/db.php'; ?>\n${page('Shop', '<script src="/js/cart.js"></script>')}`,
  'admin/users.php': `<?php require '../lib/db.php'; ?>\n${page('Users', '<script src="/js/cart.js"></script>')}`,
  'lib/db.php': PHP_CLASS,
  'js/cart.js': 'window.cart = [];\n',
  'css/site.css': 'body { margin: 0 }\n',
};

const PHP_LIBRARY = {
  'composer.json': JSON.stringify({ name: 'acme/db', type: 'library', autoload: { 'psr-4': { 'App\\': 'src/' } } }),
  'src/Db.php': PHP_CLASS,
  'README.md': '# acme/db\n',
};

const JSP_APP = {
  'pom.xml': '<project><modelVersion>4.0.0</modelVersion><packaging>war</packaging></project>\n',
  'src/main/java/app/UserController.java': 'package app;\nclass UserController {}\n',
  'src/main/webapp/WEB-INF/views/users.jsp': `<%@ page contentType="text/html" %>\n${page('Users')}`,
};

const EJS_APP = {
  'package.json': JSON.stringify({ name: 'shop', main: 'server.js', dependencies: { ejs: '3.1.10', express: '4.21.0' } }),
  'server.js': "const app = require('express')();\napp.set('view engine', 'ejs');\napp.use(require('express').static('public'));\n",
  'lib/prices.js': 'module.exports = { total: () => 0 };\n',
  'views/cart.ejs': page('<%= title %>', '<script src="/js/app.js"></script>'),
  'public/js/app.js': 'window.app = {};\n',
};

const GLOBAL_SCRIPTS_SITE = {
  'index.html': page('Home', '<script src="js/cart.js"></script>'),
  'menu.html': page('Menu', '<script src="js/cart.js"></script>'),
  'js/cart.js': 'window.cart = [];\n',
  'css/site.css': 'body { margin: 0 }\n',
  'README.md': '# Shop\n',
};

const PAGES_FOLDER_SITE = {
  'pages/catalog.html': page('Catalog', '<script src="../js/shop.js"></script>'),
  'pages/basket.html': page('Basket', '<script src="../js/shop.js"></script>'),
  'pages/about.html': page('About'),
  'js/shop.js': 'window.shop = {};\n',
  'tools/seed.js': 'console.log("seed");\n',
};

module.exports = {
  EJS_APP,
  GLOBAL_SCRIPTS_SITE,
  JSP_APP,
  page,
  PAGES_FOLDER_SITE,
  PHP_LIBRARY,
  PHP_SITE,
  project,
};
