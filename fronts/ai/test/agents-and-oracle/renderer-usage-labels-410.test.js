// #410 acceptance tests (written before the code): Usage never shows a token count under a cost label,
// its price table is a labelled form, and the GitHub Actions card says "GitHub CLI is not signed in"
// (with a way to Settings › Agents & CLIs) instead of gh's raw error.
// The whole page (agent-chat-page-harness.js), as renderer-usage-tokens-143.test.js loads it; the usage is
// the engine's own answer (usage.computeUsage over a recorded run) and the Actions card's error is what
// the engine's getActionsUsage returns when gh is not signed in (its exec throws gh's own message).
// Visible text and labels only.
//
// Contract assumed (the developer implements it):
// - tokens mode (settings.costUnit missing or 'tokens', #143): a provider card's stats say "Tokens this
//   month" and "Tokens today" and never "Month cost" / "Cost today" (pt-BR "Custo do mês" / "Custo hoje");
// - dollars mode: the month's cost keeps its cost label and reads through I18n.formatCost
//   ('$0.93' in English, 'US$ 0,93' in Portuguese);
// - every input of the price table (#usage-prices) has a <label> (a wrapping one or label[for]): the new
//   model's name "Model", a price "Input" / "Output" / "Cache read" (the text may add the model name);
//   no header cell is empty and the column names follow the interface language;
// - gh not signed in: the card says "Unavailable: GitHub CLI is not signed in", has a link or button named
//   with "Agents & CLIs" that opens Settings on that section, and gh's raw message only on demand (inside a
//   closed <details>, or an element's title).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { textOf } = require('@craftorio/ui-kit/test/mini-dom');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

const NOW = new Date('2026-11-25T12:00:00Z');
const RUN_ID = '20261125-070829-c0571432';
const tok = (input, output, cache_read = 0, cache_write = 0) => ({ input, output, cache_read, cache_write, reasoning: 0 });
const GH_NOT_SIGNED_IN = 'gh api user failed: To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.';
const RAW = 'To get started with GitHub CLI';
const clean = (s) => String(s ?? '').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();

// what usage:get answers: one recorded run of Claude (900k tokens, US$ 0.93) today, and a saved price
function usageOf(t) {
  const usage = require('@craftorio/engine/domains/usage/usage');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-labels-410-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = '2026-11-25T07:08:29.000Z';
  const sessions = [{ id: 'developer', agent: 'developer', provider: 'claude', model: 'claude-opus-5-5', turns: 1, status: 'success', cost_usd: 0.93, tokens: tok(700000, 200000, 3000000, 500000), provider_session_id: 'cli-developer' }];
  fs.mkdirSync(path.join(dir, RUN_ID));
  fs.writeFileSync(path.join(dir, RUN_ID, 'events.jsonl'), `${JSON.stringify({ seq: 1, run_id: RUN_ID, ts: at, type: 'workflow.started', workflow: 'w', file: 'w.yaml', mock: false, inputs: {} })}\n`);
  fs.writeFileSync(path.join(dir, RUN_ID, 'summary.json'), JSON.stringify({ run_id: RUN_ID, workflow: 'w', status: 'success', mock: false, inputs: {}, started_at: at, finished_at: at, duration_ms: 1000, cost_usd: 0.93, sessions }));
  const u = usage.computeUsage({ runsDir: dir, now: NOW, installed: { claude: true, codex: true } });
  return { ...u, prices: { ...(u.prices || {}), 'grok-4': { input: 3, output: 15, cache_read: 0.75 } } };
}

// what the engine's getActionsUsage answers when gh is not signed in
async function actionsNotSignedIn() {
  const { getActionsUsage } = require('@craftorio/engine/domains/usage/actions-usage');
  return getActionsUsage({ owner: 'not-signed-in-410', force: true, now: NOW, exec: async () => { throw new Error(GH_NOT_SIGNED_IN); } });
}

// the Usage screen drawn with these settings, language and Actions answer
async function usagePage(t, { settings = {}, language = null, actions = null } = {}) {
  const u = usageOf(t);
  const page = await loadPage({ api: { getUsage: async () => u, getSettings: async () => ({ ...settings }), getActionsUsage: async () => actions } });
  if (language) page.sandbox.I18n.setLanguage(language);
  page.sandbox.__u = u;
  page.sandbox.__a = actions;
  page.run("state.view = 'usage'; state.usageScope = 'orchestrator'; state.usage = __u; state.actionsUsage = __a; renderUsage();");
  await settle(20);
  return page;
}

const card = (page, id) => page.$(`#usage-cards [data-provider="${id}"]`);
// the stat labels of a provider card, and the text of the stat beside each label
function stats(page, id) {
  return [...card(page, id).querySelectorAll('.u-stat')].map((s) => ({ label: clean(textOf(s.querySelector('label'))), value: clean(textOf(s.querySelector('b'))) }));
}
// the text of an input's <label> (label[for=id] or the label around it), '' when it has none
function labelOf(page, input) {
  const id = input.getAttribute('id');
  const byFor = id ? page.document.querySelector(`label[for="${id}"]`) : null;
  const around = input.closest('label');
  return clean(textOf(byFor || around));
}
const priceInputs = (page) => [...page.$('#usage-prices').querySelectorAll('input')];

test('#410 tokens mode (default): the cards say "Tokens this month" and "Tokens today", never a cost label over a token count', async (t) => {
  const page = await usagePage(t);
  const labels = stats(page, 'claude').map((s) => s.label);
  assert.ok(labels.some((l) => /^Tokens this month$/i.test(l)), `labels: ${JSON.stringify(labels)}`);
  assert.ok(labels.some((l) => /^Tokens today$/i.test(l)), `labels: ${JSON.stringify(labels)}`);
  for (const l of labels) assert.doesNotMatch(l, /cost/i, `a cost label in tokens mode: ${JSON.stringify(labels)}`);
  // the figures are still token counts (input + output: 900k), with no US$
  const month = stats(page, 'claude').find((s) => /^Tokens this month$/i.test(s.label));
  assert.match(month.value, /900k/);
  assert.doesNotMatch(month.value, /\$/);
});

test('#410 tokens mode in pt-BR: no card says "Custo do mês" or "Custo hoje"', async (t) => {
  const page = await usagePage(t, { language: 'pt-BR' });
  const labels = stats(page, 'claude').map((s) => s.label);
  for (const l of labels) assert.doesNotMatch(l, /custo/i, `a cost label in tokens mode: ${JSON.stringify(labels)}`);
  assert.ok(labels.filter((l) => /tokens/i.test(l)).length >= 2, `labels: ${JSON.stringify(labels)}`);
});

test('#410 dollars mode: the month cost keeps its cost label and reads in US$ ($0.93)', async (t) => {
  const page = await usagePage(t, { settings: { costUnit: 'dollars' } });
  const month = stats(page, 'claude').find((s) => /^Month cost$/i.test(s.label));
  assert.equal(typeof month?.value, 'string', `no "Month cost" stat: ${JSON.stringify(stats(page, 'claude'))}`);
  assert.equal(month.value, '$0.93');
  assert.ok(stats(page, 'claude').some((s) => /^Cost today$/i.test(s.label)));
  for (const s of stats(page, 'claude')) assert.doesNotMatch(s.label, /^Tokens (this month|today)$/i);
});

test('#410 dollars mode in pt-BR: the amount goes through I18n.formatCost (US$ 0,93)', async (t) => {
  const page = await usagePage(t, { settings: { costUnit: 'dollars' }, language: 'pt-BR' });
  const month = stats(page, 'claude').find((s) => /^Custo do mês$/i.test(s.label));
  assert.equal(typeof month?.value, 'string', `no "Custo do mês" stat: ${JSON.stringify(stats(page, 'claude'))}`);
  assert.equal(month.value, 'US$ 0,93');
});

test('#410 price table: every input has a <label> (Model, Input, Output, Cache read)', async (t) => {
  const page = await usagePage(t);
  const inputs = priceInputs(page);
  assert.ok(inputs.length >= 7, `price inputs: ${inputs.length}`); // grok-4's 3 prices + the new row's name and 3 prices
  const labels = inputs.map((i) => labelOf(page, i));
  for (const [i, l] of labels.entries()) assert.notEqual(l, '', `price input #${i} (${inputs[i].getAttribute('data-k') || inputs[i].className}) has no label`);
  for (const word of ['Model', 'Input', 'Output', 'Cache read']) {
    assert.ok(labels.some((l) => new RegExp(`\\b${word}\\b`, 'i').test(l)), `no input labelled "${word}": ${JSON.stringify(labels)}`);
  }
  const byKey = (k) => inputs.filter((i) => i.getAttribute('data-k') === k).map((i) => labelOf(page, i));
  for (const [k, word] of [['input', 'Input'], ['output', 'Output'], ['cache_read', 'Cache read']]) {
    for (const l of byKey(k)) assert.match(l, new RegExp(word, 'i'), `a ${k} price labelled "${l}"`);
  }
});

test('#410 price table: no empty header cell', async (t) => {
  const page = await usagePage(t);
  const heads = [...page.$('#usage-prices').querySelectorAll('th')].map((th) => clean(textOf(th)) || clean(th.getAttribute('aria-label')));
  assert.ok(heads.length > 0, 'the price table has a header');
  assert.deepEqual(heads.filter((h) => !h), [], `header cells: ${JSON.stringify(heads)}`);
});

test('#410 price table in pt-BR: the column names and the labels are translated', async (t) => {
  const page = await usagePage(t, { language: 'pt-BR' });
  const heads = [...page.$('#usage-prices').querySelectorAll('th')].map((th) => clean(textOf(th)));
  for (const h of heads) assert.doesNotMatch(h, /^(input|output|cache read)$/i, `an English column: ${JSON.stringify(heads)}`);
  const labels = priceInputs(page).map((i) => labelOf(page, i));
  for (const l of labels) {
    assert.notEqual(l, '');
    assert.doesNotMatch(l, /\b(input|output|cache read)\b/i, `an English label: ${l}`);
  }
});

test('#410 GitHub card: gh not signed in reads "Unavailable: GitHub CLI is not signed in", gh\'s raw message only on demand', async (t) => {
  const actions = await actionsNotSignedIn();
  const page = await usagePage(t, { actions });
  const c = card(page, 'actions');
  assert.equal(c === null, false, 'no GitHub Actions card');
  assert.match(clean(textOf(c)), /Unavailable: GitHub CLI is not signed in/);
  // the raw message: in a closed <details> or a title, never in the card's visible text
  const details = [...c.querySelectorAll('details')];
  const inDetails = details.some((d) => textOf(d).includes(RAW));
  const inTitle = [...c.querySelectorAll('[title]')].some((e) => String(e.getAttribute('title')).includes(RAW));
  assert.ok(inDetails || inTitle, 'gh\'s raw message is not available on demand (a <details> or a title)');
  assert.equal(details.some((d) => d.hasAttribute('open')), false, 'the raw message is open by default');
  let visible = textOf(c);
  for (const d of details) visible = visible.replace(textOf(d), '');
  assert.equal(visible.includes(RAW), false, 'gh\'s raw message is shown in the card');
});

test('#410 dollars mode: today\'s cost reads in US$ too ($0.93, the run is today)', async (t) => {
  const page = await usagePage(t, { settings: { costUnit: 'dollars' } });
  const today = stats(page, 'claude').find((s) => /^Cost today$/i.test(s.label));
  assert.equal(today?.value, '$0.93');
});

// a saved model's row (the new-model row has a separate, older problem: its data-model="" wins over the
// typed name in savePrice, so it answers "Enter a model name"; reported as a follow-up, not #410's)
test('#410 price table: a labelled row still saves its prices', async (t) => {
  const saved = [];
  const u = usageOf(t);
  const page = await loadPage({ api: { getUsage: async () => u, getSettings: async () => ({}), setPrice: async (model, price) => { saved.push({ model, price: { ...price } }); return u; } } });
  page.sandbox.__u = u;
  page.run("state.view = 'usage'; state.usageScope = 'orchestrator'; state.usage = __u; renderUsage();");
  await settle(20);
  const row = [...page.$('#usage-prices').querySelectorAll('tbody tr')].find((r) => r.getAttribute('data-model') === 'grok-4');
  assert.equal(Boolean(row), true, 'no grok-4 row');
  row.querySelector('[data-k="input"]').value = '2';
  row.querySelector('[data-k="output"]').value = '8';
  row.querySelector('[data-k="cache_read"]').value = '0.5';
  row.querySelector('[data-save-price]').click();
  await settle(20);
  assert.equal(JSON.stringify(saved), JSON.stringify([{ model: 'grok-4', price: { input: 2, output: 8, cache_read: 0.5 } }]), `msg: ${clean(textOf(row.querySelector('.price-msg')))} errors: ${page.errors.map((e) => e.message).join('; ')}`);
});

test('#410 GitHub card: gh\'s "not logged into any GitHub hosts" also reads "GitHub CLI is not signed in"', async (t) => {
  const page = await usagePage(t, { actions: { error: 'You are not logged into any GitHub hosts. To log in, run: gh auth login', includedMinutes: 2000 } });
  assert.match(clean(textOf(card(page, 'actions'))), /Unavailable: GitHub CLI is not signed in/);
});

test('#410 GitHub card: another error keeps "Actions minutes unavailable" and no Agents & CLIs link', async (t) => {
  const page = await usagePage(t, { actions: { error: 'network error', includedMinutes: 2000 } });
  const c = card(page, 'actions');
  const text = clean(textOf(c));
  assert.match(text, /Actions minutes unavailable: network error/);
  assert.doesNotMatch(text, /not signed in/);
  assert.equal([...c.querySelectorAll('a, button')].some((e) => /Agents & CLIs/.test(clean(textOf(e)))), false);
});

test('#410 GitHub card: gh not signed in links to Settings › Agents & CLIs', async (t) => {
  const actions = await actionsNotSignedIn();
  const page = await usagePage(t, { actions });
  const c = card(page, 'actions');
  const link = [...c.querySelectorAll('a, button')].find((e) => /Agents & CLIs/.test(clean(textOf(e))));
  assert.equal(Boolean(link), true, 'no link to Settings › Agents & CLIs in the GitHub Actions card');
  link.click();
  await settle(20);
  assert.equal(page.run('state.view'), 'settings');
  const tab = page.$('#sidebar-menu .nav-item[data-view="settings"][data-tab="agents"]');
  assert.equal(Boolean(tab && tab.classList.contains('active')), true, 'Settings did not open on Agents & CLIs');
});
