// #654 internals: the translation rules the check command took from #330 and #23 (scripts/i18n-catalogs.js
// untranslatedKeys, ptBrWords; scripts/i18n-screens.js checkI18nScreens) report what the suite's tests catch,
// one line each, and nothing on a root without the app's files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ptBrWords, untranslatedKeys } = require('../scripts/i18n-catalogs');
const { checkI18nScreens } = require('../scripts/i18n-screens');

test('#654 untranslatedKeys: the en.json keys a catalog lacks', () => {
  assert.deepEqual(untranslatedKeys({ 'a.b': 'A', 'a.c': 'C' }, { 'a.b': 'Á' }), ['a.c']);
});

test('#654 ptBrWords: "Inbox" in the onboarding, "Formas de trabalho" and "Oráculo" anywhere, each with what to write', () => {
  const lines = ptBrWords({
    'onboarding.open_inbox': 'Abrir a Inbox',
    'inbox.title': 'Inbox',
    'project.ways_of_working': { one: 'Formas de trabalho', other: 'Formas de trabalho' },
    'oracle.name': 'Oráculo',
  });
  assert.equal(lines.length, 3, lines.join('\n'));
  assert.match(lines[0], /^onboarding\.open_inbox says Inbox: .*Caixa de entrada/);
  assert.match(lines[1], /^project\.ways_of_working .*Jeito de trabalhar/);
  assert.match(lines[2], /^oracle\.name .*Oracle/);
});

test('#654 checkI18nScreens finds nothing on a root without pages or a renderer', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-screens-654-'));
  try {
    assert.deepEqual(checkI18nScreens(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('#654 checkI18nScreens finds nothing on this checkout (the same verdict as the #330 test)', () => {
  const found = checkI18nScreens().map((p) => p.message);
  assert.deepEqual(found, []);
});

test('#654 checkI18nScreens names a page script\'s visible text outside t() and what to do; i18n-ignore and t() are no finding', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-screens-654-'));
  try {
    const renderer = path.join(root, 'apps', 'desktop', 'renderer');
    fs.mkdirSync(renderer, { recursive: true });
    fs.writeFileSync(path.join(renderer, 'panel.js'), [
      "const a = `<button>${t('panel.run')}</button>`;",
      "const b = '<button>Start now</button>';",
      "const c = '<span>Craftorio Beta</span>'; // i18n-ignore",
      "const d = '<input placeholder=\"Search runs\">';",
      '',
    ].join('\n'));
    const found = checkI18nScreens(root).map((p) => p.message);
    assert.equal(found.length, 2, found.join('\n'));
    assert.match(found[0], /^apps\/desktop\/renderer\/panel\.js:2: >Start now<: visible text outside t\(\): .*en\.json/);
    assert.match(found[1], /^apps\/desktop\/renderer\/panel\.js:4: placeholder="Search runs": visible text outside t\(\)/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('#654 checkI18nScreens names a static page text without its data-i18n hook and what to do', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-screens-654-'));
  try {
    const renderer = path.join(root, 'apps', 'desktop', 'renderer');
    fs.mkdirSync(renderer, { recursive: true });
    fs.writeFileSync(path.join(renderer, 'index.html'), '<button id="x">Run</button>\n<button data-i18n="a.b">Run</button>\n');
    const found = checkI18nScreens(root).map((p) => p.message);
    assert.equal(found.length, 1, found.join('\n'));
    assert.match(found[0], /^apps\/desktop\/renderer\/index\.html:1: >Run<: .*data-i18n/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
