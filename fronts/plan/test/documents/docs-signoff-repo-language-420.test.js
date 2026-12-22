// #420 review round 1: at plan sign-off the repository's language (.craftorio/project.yaml `language`, the project's
// manifest.language) sets the language without another choice. The shared
// helpers: Language.repositoryCode (packages/shared/language.js) and the manifest's refusal of unsupported tags.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const FILE = path.join(__dirname, '..', '..', 'views', 'docs', 'docs-signoff.js');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function load(lang) {
  const i18n = require('@craftorio/shared/i18n');
  i18n.setLanguage(lang);
  const sandbox = {
    esc,
    t: (...a) => i18n.t(...a),
    I18n: i18n,
    DocModel: require('@craftorio/shared/doc-model'),
    RoadmapModel: require('@craftorio/shared/roadmap-model'),
    console,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), sandbox, { filename: FILE });
  return sandbox.DocsSignoff;
}

test.afterEach(() => require('@craftorio/shared/i18n').setLanguage('en'));

const ISSUES = [{ titles: { en: 'Summary calculations', 'pt-BR': 'Contas do resumo' }, labels: ['enhancement'] }];
const base = (over) => ({ issues: ISSUES, language: 'en', epic: { isNew: true, title: 'x' }, stage: 'new', roadmap: { state: 'planned', stages: [] }, ...over });

test('#420 defaultLanguage: the repository language wins over the setting and the interface', () => {
  const S = load('pt-BR');
  const settings = { language: { issues: 'pt-BR' } };
  assert.equal(S.defaultLanguage('pt-BR', settings, 'en'), 'en');
  assert.equal(S.defaultLanguage('pt-BR', null, 'EN'), 'en');
  assert.equal(S.defaultLanguage('en', { language: { issues: 'en' } }, 'pt-BR'), 'pt-BR');
  assert.equal(S.defaultLanguage('en', null, 'pt'), 'pt-BR');
  // no repository language: #376's behaviour
  assert.equal(S.defaultLanguage('pt-BR', null, null), 'pt-BR');
  assert.equal(S.defaultLanguage('pt-BR', { language: { issues: 'en' } }, undefined), 'en');
});

test('#420 project language selects titles even when the interface and issue preference differ', () => {
  const S = load('en');
  assert.equal(S.preview(base({ repoLang: 'pt-BR' })).rows[0].title, 'Contas do resumo');
  assert.equal(S.preview(base({ repoLang: 'en', language: 'pt-BR' })).rows[0].title, 'Summary calculations');
  assert.equal(S.preview(base({ language: 'pt-BR' })).rows[0].title, 'Contas do resumo');
});

test('#420 unsupported project language uses the English source', () => {
  const S = load('pt-BR');
  assert.equal(S.defaultLanguage('pt-BR', { language: { issues: 'pt-BR' } }, 'es'), 'en');
  assert.equal(S.preview(base({ repoLang: 'es', language: 'pt-BR' })).rows[0].title, 'Summary calculations');
});

test('#420 Language.repositoryCode: by primary subtag, any case, null for a language Craftorio does not write in', () => {
  const Language = require('@craftorio/shared/language');
  assert.equal(Language.repositoryCode('en'), 'en');
  assert.equal(Language.repositoryCode('EN'), 'en');
  assert.equal(Language.repositoryCode('en-US'), 'en');
  assert.equal(Language.repositoryCode('pt-br'), 'pt-BR');
  assert.equal(Language.repositoryCode('pt-PT'), 'pt-BR');
  assert.equal(Language.repositoryCode('ru'), null);
  assert.equal(Language.repositoryCode(''), null);
});

test('#420 parseManifest: an upper-case tag is accepted, an unsupported language is an error', () => {
  const { parseManifest } = require('@craftorio/engine/domains/project/project-manifest');
  const upper = parseManifest('language: EN\n');
  assert.equal(upper.language, 'EN');
  assert.ok(!upper.errors.some((e) => /language/.test(e)));
  const ru = parseManifest('language: ru\n');
  assert.equal(ru.language, null);
  assert.ok(ru.errors.some((e) => /language ru/.test(e)));
});

test('#420 repositoryLanguage: ignores an unsupported language in the checkout', () => {
  const { repositoryLanguage } = require('@craftorio/engine/engine/repository-language');
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'repo-lang-420-'));
  try {
    fs.mkdirSync(path.join(dir, '.craftorio'));
    fs.writeFileSync(path.join(dir, '.craftorio', 'project.yaml'), 'language: ru\n');
    assert.equal(repositoryLanguage(dir), null);
    fs.writeFileSync(path.join(dir, '.craftorio', 'project.yaml'), 'language: PT-BR\n');
    assert.equal(repositoryLanguage(dir), 'PT-BR');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
