// The former Chat is now Activity in the same Run screen. Drive the renderer
// through its real DOM entry point, with only the event projection stubbed.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { createDom, textOf } = require('@craftorio/ui-kit/test/mini-dom');
const { withI18n } = require('@craftorio/shared/test/i18n-sandbox');
const { agentLabel, esc } = require('@craftorio/ui-kit/test/page-pieces');


const AgentColors = require('@craftorio/ui-kit/agent-colors');
const RunChatModel = require('../../views/runchat/run-chat-model');
const workflow = require('js-yaml').load(fs.readFileSync(require.resolve('../../../../workflows/feature.yaml'), 'utf8'));
const src = name => fs.readFileSync(require.resolve('../../views/' + name), 'utf8');

function mount(overrides = {}, { saved = null, past = false, extra = [] } = {}) {
  const { document, window, errors } = createDom();
  const $ = s => document.querySelector(s);
  document.body.innerHTML = '<div id="run-activity"></div>';
  const panel = $('#run-activity');
  Object.defineProperties(panel, { scrollHeight: { value: 1000 }, clientHeight: { value: 200, writable: true } });
  const state = { workflows: [{ file: 'feature.yaml', agents: workflow.agents }], runs: new Map() };
  const robots = [];
  const row = { id: 'one', agent: 'developer', calls: [], model: 'claude-opus-5-5', provider: 'claude', kind: 'agent', sessionId: 'A', ...overrides };
  const view = { run: { id: 'r1', workflow: 'feature.yaml' }, rows: [row, ...extra], past };
  const resize = {};
  class ResizeObserver { constructor(cb) { resize.trigger = cb; } observe() {} disconnect() {} }
  Object.assign(window, { RunChatModel, AgentColors,
    RunActivityModel: { build: () => view.rows },
    AgentLooks: { forWorkflow: (file, agent) => file === 'feature.yaml' && agent === row.agent ? saved : null },
    Robots: { variantFor: cli => cli, svg(variant, st, options) {
      robots.push({ variant, st, ...options });
      return '<svg></svg>';
    } },
  });
  const sb = withI18n({ $, document, window, esc, agentLabel, state, ResizeObserver,
    fmtNum: String, timeOf: String, fmtUsd: String, StatusPill: require('@craftorio/ui-kit/status-pill') });
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(require.resolve('@craftorio/ui-kit/dialog.js'), 'utf8'), sb);
  vm.runInContext(src('run/run-activity.js'), sb);
  window.RunActivity.render(view);
  assert.deepEqual(errors, []);
  return { $, panel, robots, sb, resize, view, render: () => window.RunActivity.render(view) };
}

test('Agents face the conversation from their own side, including a first turn without a prior message', () => {
  const { robots, $ } = mount({}, { extra: [{ kind: 'agent', id: 'two', agent: 'reviewer', calls: [] }] });
  assert.equal(robots[0].mirror, true);
  assert.equal(robots[1].mirror, false);
  assert.ok($('.ra-right[data-agent="reviewer"]'));
});

test('The supervisor keeps its own avatar, colour and direction', () => {
  for (const agent of ['supervisor', '_supervisor']) {
    const { robots } = mount({}, { extra: [{ kind: 'agent', id: 'two', agent, calls: [] }] });
    assert.equal(robots[1].variant, 'supervisor');
    assert.equal(robots[1].mirror, true);
    assert.equal(robots[1].color, undefined);
  }
});

test('A saved look wins over role colour and provider only for that workflow agent', () => {
  const { robots } = mount({ agent: 'test_writer' }, { saved: 'studio', extra: [
    { id: 'two', agent: 'reviewer', kind: 'agent', provider: 'codex', model: 'gpt-6-luna', calls: [] }] });
  assert.equal(robots[0].variant, 'studio');
  assert.equal(robots[0].color, undefined);
  assert.equal(robots[1].variant, 'codex-cli');
});

test('#227 The CLI robot uses the workflow role colour and displays the role chip by the name', () => {
  for (const [agent, color] of [['developer', '#4C7DFF'], ['test_writer', '#FF8A3D']]) {
    const { robots, $ } = mount({ agent });
    assert.equal(robots[0].variant, 'claude-code');
    assert.equal(robots[0].color.toUpperCase(), color);
    assert.equal(textOf($('.ra-by .agent-chip')), agent.replace('_', ' '));
  }
});

test('The author and session detail retain model, provider, effort, mode and turn', () => {
  const { $ } = mount({ mode: 'persistent', turn: 3, effort: 'high' });
  assert.match(textOf($('.ra-by')), /Claude · claude-opus-5-5/);
  $('.ra-message').click();
  assert.match(textOf($('.ra-sheet header')), /high effort · Keeps its session · Turn 3/);
});

test('Missing effort, mode and turn are omitted and simulated models are marked', () => {
  const { $ } = mount({ provider: 'mock', simulates: 'claude' });
  assert.match(textOf($('.ra-by')), /Claude · claude-opus-5-5 · Simulated/);
  $('.ra-message').click();
  assert.doesNotMatch(textOf($('.ra-sheet header')), /effort|session|Turn|undefined/);
});

test('#160 Tool and sub-agent metadata never expose raw arguments. Failed calls are marked.', () => {
  const { $ } = mount({ calls: [
    { name: 'Bash', status: 'unknown', input: 'private command' },
    { name: 'Task', status: 'failed', subagent: { type: 'Explore', description: 'Map the login flow' } },
  ] });
  $('.ra-message').click();
  const log = textOf($('.ra-log'));
  assert.match(log, /Bash/);
  assert.match(log, /Explore Map the login flow/);
  assert.doesNotMatch(log, /private command/);
  assert.match(textOf($('.ra-log .ra-error')), /failed/i);
});

test('#330 Tool and sub-agent totals follow the UI language', t => {
  const I18n = require('@craftorio/shared/i18n.js');
  t.after(() => I18n.setLanguage('en'));
  for (const [language, label] of [['en', /2 .*? · 2 sub-agents/], ['pt-BR', /2 .*? · 2 subagentes/]]) {
    I18n.setLanguage(language);
    const { $ } = mount({ calls: ['Map it', 'Read it'].map(description => ({ name: 'Task', status: 'unknown', subagent: { type: 'Explore', description } })) });
    $('.ra-message').click();
    assert.match(textOf($('.ra-body')), label);
  }
});

test('#80 A past or live run opens at the latest message, follows a resize, and respects a reader scrolling up', () => {
  for (const past of [false, true]) {
    const { $, panel, resize, render } = mount({}, { past });
    const jump = $('[data-activity-latest]');
    assert.equal(panel.scrollTop, 1000);
    panel.scrollTop = 800;
    panel.clientHeight = 100;
    resize.trigger();
    assert.equal(panel.scrollTop, 1000);
    panel.scrollTop = 500;
    panel.onscroll();
    assert.equal(jump.hidden, false);
    render();
    resize.trigger();
    assert.equal(panel.scrollTop, 500);
    jump.click();
    assert.equal(panel.scrollTop, 1000);
    assert.equal(jump.hidden, true);
  }
});

test('#80 A saved Chat preference opens Activity for both a current and a past run', () => {
  const { sb } = mount();
  const calls = [];
  sb.showView = id => calls.push(id);
  sb.switchTab = tab => calls.push(tab);
  sb.window.openPastRun = id => calls.push(id);
  sb.state.runs.set('active', {});
  vm.runInContext(src('runchat/runchat.js'), sb);
  for (const runId of ['active', 'previous']) sb.window.openRunChat({ runId });
  assert.deepEqual(calls, ['run', 'activity', 'previous', 'activity']);
});

test('#181, #438 Activity points to one shared gate, with recommendations and feedback preserved', () => {
  const run = src('run/run.js');
  assert.match(run, /<div class="row gate-choices run-gate-actions">/);
  assert.match(run, /gateOptionsHtml\(g, rows/);
  assert.match(run, /c\.feedback_required \? ' data-needs-text="1"'/);
  assert.doesNotMatch(src('run/run-activity.js'), /data-testid="run-gate-choice"/);
});
