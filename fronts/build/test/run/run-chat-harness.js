// Exercise the real activity projection and DOM with the same events as the run screen.
const fs = require('node:fs');
const vm = require('node:vm');
const { createDom, textOf } = require('@craftorio/ui-kit/test/mini-dom');
const { withI18n } = require('@craftorio/shared/test/i18n-sandbox');
const { agentLabel, esc } = require('@craftorio/ui-kit/test/page-pieces');
const I18n = require('@craftorio/shared/i18n');

function activity(events, lang = 'en', actions = {}) {
  I18n.setLanguage(lang);
  const { document, window, errors } = createDom();
  const $ = s => document.querySelector(s);
  document.body.innerHTML = '<div id="run-activity"></div>';
  const sandbox = withI18n({
    $, window, document, esc, agentLabel, timeOf: String, fmtUsd: n => I18n.formatCost(n), fmtNum: String,
    RunMetrics: { duration: ms => ms + 'ms' },
    StatusPill: require('@craftorio/ui-kit/status-pill'),
  });
  window.RunChatModel = require('../../views/runchat/run-chat-model');
  window.Providers = require('@craftorio/shared/providers');
  window.SessionCost = require('@craftorio/shared/session-cost');
  const context = vm.createContext(sandbox);
  for (const script of ['@craftorio/ui-kit/dialog.js', '../../views/run/run-activity-model.js', '../../views/run/run-activity.js']) {
    vm.runInContext(fs.readFileSync(require.resolve(script), 'utf8'), context);
  }
  const view = { events: [...events], run: { id: events[0]?.run_id || 'r', status: 'running' }, approvals: new Map() };
  const emit = (...more) => {
    view.events.push(...more);
    window.RunActivity.render(view, actions);
    if (errors.length) throw errors[0];
  };
  emit();
  return { $, document, view, emit, box: $('#run-activity'), textOf };
}

module.exports = { activity };
