// #776: the deep analysis's notice carries its catalog keys (target.text), so the notification center says it in the
// interface language of when it is read, even when the engine wrote it in English ("Finished reading …" in a Portuguese
// interface, N46).
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const { deepAnalysisNotice } = require('../../domains/workspace/notifications');

const PROJECT = { id: 'vue-sozinho', name: 'vue-sozinho' };
const ready = (attention) => ({ status: 'ready', attention });

test('#776 the deep analysis\'s notice carries the keys of its title and body, with their params', () => {
  const n = deepAnalysisNotice({ project: PROJECT, analyses: { security: ready(20), quality: ready(3), map: ready(0) } });
  assert.deepEqual(n.target.text, {
    title: { key: 'notify.deep_ready', params: { project: 'vue-sozinho' } },
    body: { key: 'notify.deep_ready_body', params: { count: 23 } },
  });
});

test('#776 written in English, the notice\'s keys say it in Portuguese', () => {
  const was = I18n.getLanguage();
  try {
    I18n.setLanguage('en');
    const n = deepAnalysisNotice({ project: PROJECT, analyses: { security: ready(20), quality: ready(3), map: ready(0) } });
    assert.match(n.title, /^Finished reading/);
    const { title, body } = n.target.text;
    assert.equal(I18n.t(title.key, title.params, 'pt-BR'), 'Terminei de ler vue-sozinho');
    assert.match(I18n.t(body.key, body.params, 'pt-BR'), /^23 coisas/);
  } finally {
    I18n.setLanguage(was);
  }
});
