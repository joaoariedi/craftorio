// #776: packages/ui-kit/notification-center.js says a notice that carries its catalog keys (target.text, the engine's
// notifications.js) in the interface language of now, whatever language the engine wrote it in ("Finished reading
// vue-sozinho" in a Portuguese interface, N46); a notice without keys stays as written. The helper is pulled out of the
// source and evaluated in a sandbox with the real catalogs, as renderer-notification-center.test.js does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const I18n = require('@craftorio/shared/i18n');

const ncSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'notification-center.js'), 'utf8');

function loadNoticeText(lang) {
  const fn = /function noticeText\(n, part\) \{[\s\S]*?\n\}/.exec(ncSrc)?.[0];
  assert.ok(fn, 'noticeText not found in notification-center.js: the source moved');
  const sandbox = { t: (key, params) => I18n.t(key, params, lang) };
  vm.createContext(sandbox);
  vm.runInContext(`${fn}\nthis.noticeText = noticeText;`, sandbox);
  return sandbox.noticeText;
}

const WRITTEN_IN_ENGLISH = {
  title: 'Finished reading vue-sozinho',
  body: '23 things deserve attention: open the project to see them.',
  target: { view: 'projects', projectId: 'vue-sozinho', text: { title: { key: 'notify.deep_ready', params: { project: 'vue-sozinho' } }, body: { key: 'notify.deep_ready_body', params: { count: 23 } } } },
};

test('#776 a notice written in English is said in Portuguese in a Portuguese interface', () => {
  const said = loadNoticeText('pt-BR');
  assert.equal(said(WRITTEN_IN_ENGLISH, 'title'), 'Terminei de ler vue-sozinho');
  assert.match(said(WRITTEN_IN_ENGLISH, 'body'), /^23 coisas pedem atenção/);
});

test('#776 a notice without keys, or with a key no catalog has, stays as written', () => {
  const said = loadNoticeText('pt-BR');
  assert.equal(said({ title: 'Run failed', target: { runId: 'r1' } }, 'title'), 'Run failed');
  assert.equal(said({ title: 'As written', target: { text: { title: { key: 'notify.no_such_key' } } } }, 'title'), 'As written');
});
