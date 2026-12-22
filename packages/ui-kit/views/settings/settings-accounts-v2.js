// @ts-check
// Settings › Agents and accounts (#919): what Settings › Agents & CLIs becomes with Accounts v2 on
// (settings.accountsV2): tabs over the page's parts (settings-markup.js data-agents-part), the first one with
// every account of every provider in one list. With the flag off nothing here is drawn and no accounts channel is called.
// - The tabs: Accounts, open first at each visit, Distribution (#924, settings-accounts-distribution.js: the order and the
//   limits new work follows), Tools, Fallbacks and Model limits. The parts of the last three stay
//   settings.js's and settings-clis.js's; the block of today's accounts is hidden, and the Save row is shown with the two tabs it saves.
// - The list (accounts:list) is drawn by `position`, the order of registration, so no pause, use or priority moves a row.
//   A row: the name and logo, the provider and type, the state and what holds the account back in words, then its use
//   with the source of each figure. An unknown figure is said in words, never as zero, "no limit" or an empty bar.
//   Dollars known in part (#923, `complete: false`) say "at least" when spent and "at most" when left. A known balance is
//   always an estimate: the provider does not tell it, and the owner gave it some time ago.
// - The notice: the turns that wait for an account now (`waiting`) and the next queued run when no account can take
//   it (accounts:nextRun), each with its reason and its next attempt in the workspace's time zone.
// - The same answer is Distribution's forecast (#925), read with each list; one that failed is kept apart from an empty queue.
//   The list is also read again when a strategy's flag changes, as the strategy in force follows it.
// - Add account, Sign in (a subscription whose session expired) and Confirm type (an account with no type) open
//   settings-accounts-add.js (#920): its dialog, its sign-in terminal and the two notices about it above the list.
// - Pause or Resume on each row, its ⋯ menu (Rename, Remove) and the notice of an action refused are
//   settings-accounts-actions.js's (#921). Session expired keeps Sign in, with no Pause.
// - The expander of a row and its details are settings-accounts-usage.js's: the week and the 5 hours model by model (#922),
//   or the balance, the caps and today's use of an API account (#923).
// - Exclusive use (#927, #928): Use only this account is in the ⋯ menu (settings-accounts-exclusive.js); meanwhile the
//   banner of settings-accounts-exclusive-banner.js leads both tabs and the account's row offers End in place of Pause.
// - More (#929): a menu button at the end of the tab row with Tools, Fallbacks and Model limits, the current tab while one of
//   them is open. Only a narrow page shows it and hides those three (the 900 px container rule of settings-accounts-v2.css);
//   openTab and reveal open them the same way. ArrowDown, Enter and Space open it, Escape gives the focus back to it.
// - The interval saves settings.accountCooldownMinutes at once; another saved value is one more option.
// - A read that fails keeps the last list, with the error and Try again.
// window.SettingsAccountsV2:
//   apply()         settings.js drew the page or the settings changed: follows the flag, paints every text
//   list()          the last accounts:list answer, null before the first
//   refresh()       reads the accounts again
//   readList()      the same, done once the list is drawn: it does not wait for the next run's account
//   rowIds()        the accounts' ids in the order of the rows
//   enabled()       whether the flag is on
//   openTab(id)     accounts | distribution | tools | fallbacks | limits
//   reveal(el)      opens the tab that holds el (a search hit, an invalid field)
//   show()          the section was opened: reads the accounts again
//   visit()         a new visit of Settings starts at the first tab
//   atLeast(), atMost(), bar(), momentOf(), percentText(), source(), spentPercent()   how a row writes its figures, for
//                   its details (#922, #923)
//   errorHtml(), figuresOf(), logoHtml(), put(), retry(), standingOf(), waitWords()   the read error, a row's parts, why a run
//                   waits and the drawing of a region, for Distribution (#924, #925)
// data-testid: accounts-v2-tabs (the tablist) and beside it the menu button -tab-more (aria-current while it holds the
// open tab) with its menu -tab-more-menu (entries -tab-more-tools, -tab-more-fallbacks,
// -tab-more-limits), accounts-v2-exclusive-suspended (under the list during exclusive use), accounts-v2-row-end-exclusive (with data-account-id), accounts-v2-count, -list, -row (data-account-id) with -name and -state, -waiting,
// -interval, -loading, -empty, -error, -retry; #921's and the balance dialog's (#923) are in settings-accounts-actions.js,
// the details' (#922, #923) in settings-accounts-usage.js; the buttons -add, -empty-add, -sign-in and -confirm-type (the last two with
// data-account-id).
(function () {
  /**
   * @typedef {{ usedPercent: number | null, leftPercent: number | null, source: string, tokens: number | null, readAt: string | null, start: string | null,
   *   end: string | null, noLimit: boolean, models: { model: string, tokens: number, share: number }[] | null, complete: boolean, outdated: boolean }} WindowFigure
   */
  /** @typedef {{ period: 'day' | 'week' | 'month', usd: number | null, capUsd: number, leftUsd: number | null, resetsAt: string, source: string, complete?: boolean }} PeriodFigure */
  /** @typedef {{ model: string, usd: number, tokens: number, share: number, complete: boolean, estimated: boolean }} ModelSpending */
  /** @typedef {{ usd: number, tokens: { total: number }, complete: boolean, estimated: boolean, models?: ModelSpending[], tokensComplete?: boolean }} Today */
  /**
   * @typedef {{ id: string, name: string, provider: string, type: 'subscription' | 'api' | null, position: number, state: string, available: boolean,
   *   reasons: string[], limits: { threshold?: number, minBalanceUsd?: number, dailyUsd?: number, weeklyUsd?: number, monthlyUsd?: number }, today: Today, windows?: Record<string, WindowFigure>,
   *   unpricedModels?: string[], approvedModels?: string[], balance?: { usd: number | null, initialUsd?: number, minUsd: number | null, source: string, complete?: boolean }, periods?: PeriodFigure[] }} Account
   */
  /** @typedef {{ strategy: string, strategyInForce: string, threshold: number, reserve: boolean, policy: string, order: string[] }} Distribution */
  /** @typedef {{ revision: number, distribution: Distribution, connectionTypes?: { provider: string, type: string, offered: boolean, reason: string | null }[], accounts: Account[], recordedSince?: string | null, exclusiveUse: { accountId: string, since: string, until: string | null } | null, waiting: { title: string | null, agent: string, provider: string, reason: string | null, nextAttempt: string | null }[] }} List */

  const TABS = ['accounts', 'distribution', 'tools', 'fallbacks', 'limits'];
  const SAVED_TOGETHER = ['fallbacks', 'limits'];
  const MOVED = ['tools', 'fallbacks', 'limits']; // under More in a narrow page (#929)
  const MORE_STOP = 'more'; // More's place in the narrow tab row
  const INTERVALS = [30, 60, 120];
  const DEFAULT_INTERVAL = 60;
  const REFRESH_MS = 60000;
  const SOON_MS = 800;
  // the run events after which a run may wait, or wait no more
  const EVENTS = ['run.waiting_credits', 'session.status', 'workflow.finished', 'workflow.started'];
  const WAIT_REASONS = ['account-limit', 'no-accounts', 'none-eligible', 'out-of-credits', 'usage-limit'];
  const NOTED_REASONS = ['type-to-confirm', 'unknown-balance', 'no-limits', 'sign-in-again'];
  const EXPIRED = 'session-expired'; // its figures are of before: how to sign in takes their place

  const html = (/** @type {unknown} */ value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const say = (/** @type {string} */ key, /** @type {Record<string, any>} */ params = {}) => html(t(`settings.accounts_v2.${key}`, params));

  let tab = TABS[0];
  let labelled = ''; // the name the menu was last given, once the flag was on in this window
  /** @type {{ root: unknown, list: List | null, next: any, nextFailed: boolean, error: string | null, asked: number, answered: number, strategies: string }} */
  const data = { root: null, list: null, next: null, nextFailed: false, error: null, asked: 0, answered: 0, strategies: '' };
  let intervalError = '';

  const settings = () => state.settings || {};
  const enabled = () => settings().accountsV2 === true;
  const page = () => /** @type {HTMLElement | null} */ (document.querySelector('[data-spage="agents"]'));
  const byPart = (/** @type {string} */ part) => /** @type {HTMLElement | null} */ (page()?.querySelector(`[data-agents-part="${part}"]`) ?? null);
  const region = (/** @type {string} */ name) => /** @type {HTMLElement | null} */ (page()?.querySelector(`[data-acv2="${name}"]`) ?? null);
  const built = () => !!region('tabs');
  const panelOf = (/** @type {string} */ id) => ({ accounts: region('panel'), distribution: region('distribution') }[id] ?? byPart(id));
  const visible = () => enabled() && built() && state.view === 'settings' && !page()?.classList.contains('hidden');

  // ---------- figures in words ----------

  const percentText = (/** @type {number} */ percent) => I18n.formatPercent(percent / 100, undefined, { maximumFractionDigits: 0 });
  const source = (/** @type {string} */ name) => say(`source.${['official', 'estimate'].includes(name) ? name : 'unknown'}`);

  // Dollars, as text: known in part, what was spent can only be more and what is left can only be less (#923)
  const bounded = (/** @type {'at_least' | 'at_most'} */ bound) => (/** @type {number} */ usd, /** @type {boolean | undefined} */ complete) => (
    complete === false ? t(`settings.accounts_v2.api.${bound}`, { amount: I18n.formatCost(usd) }) : I18n.formatCost(usd));
  const atLeast = bounded('at_least');
  const atMost = bounded('at_most');

  // "today", or "Thu, 17", in the workspace's time zone
  function dayOf(/** @type {string} */ at) {
    const zone = TimeZone.current();
    if (TimeZone.dayKey(at, zone) === TimeZone.dayKey(Date.now(), zone)) return null;
    return `${TimeZone.formatLocale(at, { weekday: 'short' }, zone).replace('.', '')}, ${TimeZone.formatLocale(at, { day: 'numeric' }, zone)}`;
  }

  // `write` gives another form of the day, for a moment that can be weeks away
  function momentOf(/** @type {string} */ at, /** @type {(at: string) => string} */ write = (a) => String(dayOf(a))) {
    const day = dayOf(at) && write(at);
    const time = TimeZone.formatTime(at, TimeZone.current());
    return day ? `${day} · ${time}` : time;
  }

  function renewal(/** @type {string} */ window, /** @type {string | null} */ end) {
    if (!end) return '';
    if (window === 'weekly' && !dayOf(end)) return say('renews_today', { time: momentOf(end) });
    return say(dayOf(end) ? 'renews' : 'renews_at', { time: momentOf(end) });
  }

  // isFull: painted as a limit that was reached
  function bar(/** @type {number} */ percent, isFull = percent >= 100) {
    const full = isFull ? ' data-full' : '';
    const width = Math.max(0, Math.min(100, percent));
    return `<span class="acv2-bar" aria-hidden="true"${full}><i style="width:${width}%"></i></span>`;
  }

  // With a tick at `mark` percent
  const marked = (/** @type {string} */ drawnBar, /** @type {number | null} */ mark) => (
    mark === null ? drawnBar : `<span class="acv2-marked" style="--mark:${mark}%">${drawnBar}</span>`);

  /** One figure of a row: its name, its value and the lines under it; '' lines are left out. */
  const figure = (/** @type {string} */ label, /** @type {string} */ value, /** @type {string[]} */ lines, percent = /** @type {number | null} */ (null), kind = '', mark = /** @type {number | null} */ (null)) => `<div class="acv2-figure${kind}">
      <span class="acv2-figure-head"><span class="muted">${label}</span> <b>${value}</b></span>
      ${percent === null ? '' : marked(bar(percent), mark)}
      ${lines.filter(Boolean).map((line) => `<span class="acv2-line">${line}</span>`).join('')}
    </div>`;

  // An amount in dollars: the value under its name
  const amountFigure = (/** @type {string} */ label, /** @type {string} */ value, /** @type {string[]} */ lines, percent = /** @type {number | null} */ (null)) => (
    figure(label, value, lines, percent, ' acv2-amount'));

  // mark: the switching threshold, as a tick on the bar; the figure then says the percentage and the renewal only, and its
  // source when it is not the provider (#924)
  function windowFigure(/** @type {string} */ name, /** @type {WindowFigure} */ w, /** @type {number | null} */ mark = null) {
    const label = say(`window.${name}`);
    if (w.noLimit) return `<span class="acv2-line acv2-no-limit">${say(`no_limit.${name}`)}</span>`;
    const renews = renewal(name, w.end);
    if (w.usedPercent !== null && mark !== null) {
      return figure(label, html(percentText(w.usedPercent)), [w.source === 'official' ? '' : source(w.source), renews], w.usedPercent, '', mark);
    }
    if (w.usedPercent !== null) {
      return figure(label, say('used', { percent: percentText(w.usedPercent) }), [`${say('left', { left: percentText(w.leftPercent ?? 100 - w.usedPercent) })} · ${source(w.source)}`, renews], w.usedPercent);
    }
    if (w.tokens === null) return figure(label, source('unknown'), [renews]);
    return figure(label, say('tokens_used', { tokens: I18n.formatTokens(w.tokens) }), [say('capacity_unknown'), renews]);
  }

  // what is left decides which period holds the account first; one whose spending is not known goes last
  const tightest = (/** @type {PeriodFigure[]} */ periods) => [...periods].sort((a, b) => (a.leftUsd ?? Infinity) - (b.leftUsd ?? Infinity))[0];

  const spentPercent = (/** @type {number} */ usd, /** @type {number} */ capUsd) => (capUsd > 0 ? (usd / capUsd) * 100 : 100);

  function periodFigure(/** @type {PeriodFigure} */ p) {
    const label = say(`spent.${p.period}`);
    const cap = (/** @type {string[]} */ lines) => amountFigure(say(`cap.${p.period}`), I18n.formatCost(p.capUsd), lines);
    if (p.usd === null || p.leftUsd === null) return amountFigure(label, source('unknown'), []) + cap([]);
    return amountFigure(label, html(atLeast(p.usd, p.complete)), [], spentPercent(p.usd, p.capUsd)) + cap([`${say('left', { left: atMost(Math.max(0, p.leftUsd), p.complete) })} · ${source(p.source)}`]);
  }

  // The same period in short (#924): what is left of the cap in place of the cap
  function shortPeriod(/** @type {PeriodFigure} */ p) {
    const { period, usd, leftUsd, complete } = p;
    if (usd === null || leftUsd === null) return periodFigure(p);
    const free = leftUsd > 0 ? say('dist.free', { amount: atMost(leftUsd, complete) }) : say('dist.reached');
    return amountFigure(say(`spent.${period}`), html(atLeast(usd, complete)), [p.source === 'official' ? '' : source(p.source)]) + amountFigure(say(`cap.${period}`), free, []);
  }

  function balanceFigure(/** @type {NonNullable<Account['balance']>} */ { usd, initialUsd, minUsd, complete }) {
    const threshold = minUsd == null ? '' : `<span class="acv2-threshold">${say('minimum')} ${I18n.formatCost(minUsd)}</span>`;
    const available = usd === null ? source('unknown') : html(atMost(usd, complete));
    if (usd !== null && initialUsd != null && initialUsd > 0) {
      const percent = Math.min(100, spentPercent(Math.max(0, initialUsd - usd), initialUsd));
      return figure(say('balance'), say('used', { percent: percentText(percent) }), [
        available + ' · ' + source('estimate'), threshold,
      ], percent, ' acv2-prepaid');
    }
    return figure(say('balance'), available, [usd === null ? '' : source('estimate'), threshold], null, ' acv2-prepaid');
  }

  // The use of the day: for an API account in dollars, for a subscription in tokens when its limits do not say it
  function todayLine(/** @type {Account} */ { provider, type, today, periods = [], windows = {} }) {
    const isApi = type === 'api';
    if (isApi && tightest(periods)?.period === 'day') return ''; // the figure already says it
    if (!isApi && Object.values(windows).some((w) => w.usedPercent != null)) return '';
    const silent = Object.values(windows).some((w) => !w.noLimit && w.usedPercent === null);
    if (!today || !(isApi || silent || Providers.byId(provider)?.configDirEnv === null)) return '';
    const amount = isApi ? today.usd : today.tokens.total;
    if (!amount && (!today.complete || today.tokens.total)) return say('today_unknown');
    if (!amount) return isApi ? say('today_none') : '';
    const words = isApi ? I18n.formatCost(amount) : t('settings.accounts_v2.tokens', { tokens: I18n.formatTokens(amount) });
    return `${say(today.complete ? 'today' : 'today_at_least', { amount: words })}${isApi && today.estimated ? ` · ${source('estimate')}` : ''}`;
  }

  // ---------- a row ----------

  function kindOf(/** @type {Account} */ { type, balance, periods = [] }) {
    if (type === 'subscription') return 'subscription';
    if (type !== 'api') return 'unconfirmed';
    if (balance?.minUsd != null) return 'prepaid';
    return periods.length ? 'postpaid' : 'api';
  }

  // mark: in short, for a row of Distribution, with the account's switching threshold on the bars (#924)
  function figuresOf(/** @type {Account} */ account, /** @type {number | null} */ mark = null) {
    const { type, balance, periods = [], windows = {} } = account;
    // An expired API account keeps its figures.
    if (account.state === EXPIRED && type !== 'api') return [`<span class="acv2-line acv2-hint">${say('sign_in')}</span>`];
    if (type !== 'api') return ['five-hour', 'weekly'].filter((name) => {
      const w = windows[name];
      return w && !w.noLimit && (w.usedPercent != null || w.tokens != null || w.end);
    }).map((name) => windowFigure(name, windows[name], mark));
    if (mark !== null) {
      return [
        ...(balance && (balance.minUsd !== null || balance.usd !== null) ? [balanceFigure({ ...balance, minUsd: null }), `<span class="acv2-line acv2-no-limit">${say(`kind.${kindOf(account)}`)}</span>`] : []),
        periods.length ? shortPeriod(tightest(periods)) : '',
      ];
    }
    if (balance?.usd === null && balance.minUsd != null && !window.SettingsAccountsUsage.isOpen(account.id)) {
      return [
        figure(say('balance'), window.SettingsAccountsActions.updateHtml(account), [
          `<span class="acv2-threshold">${say('minimum')} ${I18n.formatCost(balance.minUsd)}</span>`,
        ], null, ' acv2-prepaid'),
        periods.length ? periodFigure(tightest(periods)) : '',
      ];
    }
    return [
      balance && (balance.minUsd !== null || balance.usd !== null) ? balanceFigure(balance) : '',
      periods.length ? periodFigure(tightest(periods)) : '',
    ];
  }

  // What the owner can do about the account, at the row's end
  function actionsOf(/** @type {Account} */ account, /** @type {string} */ nameId, /** @type {string} */ usageId) {
    const { id, type, state: own } = account;
    const actions = window.SettingsAccountsActions;
    const off = actions.isBusy(id) ? ' aria-disabled="true"' : '';
    const button = (/** @type {string} */ testid, /** @type {string} */ key) => (
      `<button type="button" class="btn sm" data-testid="accounts-v2-${testid}" data-account-id="${html(id)}"${off} aria-describedby="${nameId}">${say(key)}</button>`);
    // the account in exclusive use offers End beside Pause, which it keeps (#921, #928)
    const end = data.list?.exclusiveUse?.accountId === id ? button('row-end-exclusive', 'exclusive.end') : '';
    return `<div class="acv2-actions">${[
      type === null ? button('confirm-type', 'confirm_type') : '',
      window.SettingsAccountsUsage.toggleHtml(account, usageId),
      end,
      own === EXPIRED && (type !== 'api' || !!Providers.byId(account.provider)?.consoleApi) ? button('sign-in', 'sign_in_action') : actions.mainHtml(account, nameId),
      actions.moreHtml(account),
    ].join('')}</div>`;
  }

  const logoHtml = (/** @type {string} */ provider) => (
    `<span class="setup-logo acv2-logo" data-logo="${html(provider)}" aria-hidden="true">${window.SetupRows?.LOGOS[provider] || window.Icons.icon('bot')}</span>`);

  /** The state shown of an account, and what else holds it back, in words */
  function standingOf(/** @type {Account} */ { id, state: own, available, reasons }) {
    const exclusive = data.list?.exclusiveUse?.accountId === id;
    // in exclusive use is the state only of an account nothing else holds back
    const shown = exclusive && available ? 'exclusive-use' : own;
    const notes = NOTED_REASONS.filter((reason) => reasons.includes(reason) && !(own === EXPIRED && reason === 'sign-in-again')).map((reason) => say(`reason.${reason}`));
    if (exclusive && shown !== 'exclusive-use') notes.push(say('in_exclusive_use'));
    return { shown, notes };
  }

  function priceNotice(/** @type {Account} */ account) {
    if (account.type !== 'api') return '';
    const approved = (account.approvedModels ?? []).map((model) =>
      `<span class="acv2-line">${say('reason.call_approved', { model })}</span>`).join('');
    if (!account.unpricedModels?.length) return approved;
    const models = account.unpricedModels.map((model) =>
      `<button type="button" class="btn sm" data-testid="accounts-v2-approve-call" data-account-id="${html(account.id)}" data-model="${html(model)}">${say('reason.approve_call', { model })}</button>`).join(' ');
    return `${approved}<details class="acv2-line" data-testid="accounts-v2-unpriced"><summary>${say('reason.missing_price', { count: account.unpricedModels.length })}</summary><p>${say('reason.price_help')}</p>${models}</details>`;
  }

  function rowStatus(/** @type {Account} */ account) {
    const { shown, notes } = standingOf(account);
    if (!!Providers.byId(account.provider)?.consoleApi && account.type === 'api' && account.reasons.includes('unknown-balance')) {
      const i = notes.indexOf(say('reason.unknown-balance'));
      if (i >= 0) notes[i] = shown === EXPIRED ? say('balance_update.connect') : say('balance_update.claude');
    }
    const billingUrl = Providers.byId(account.provider)?.consoleApi?.billingUrl;
    const prepaidClaude = billingUrl && account.type === 'api' && account.balance?.minUsd != null;
    const empty = prepaidClaude && account.balance?.usd === 0;
    if (empty && shown === EXPIRED) notes.push(say('balance_update.empty'));
    const billing = prepaidClaude && (empty || account.balance?.usd == null) && shown !== EXPIRED
      ? `<a data-testid="accounts-v2-claude-billing" href="${html(billingUrl)}" target="_blank" rel="noopener noreferrer">${say(empty ? 'balance_update.empty' : 'balance_update.billing')}</a>` : '';
    return { shown, notes, billing };
  }

  function rowHtml(/** @type {Account} */ account, /** @type {number} */ n) {
    const { id, name, provider } = account;
    const { shown, notes, billing } = rowStatus(account);
    const today = account.balance?.minUsd != null && (account.balance.usd === null || (!account.today?.usd && !account.today?.tokens.total && account.today?.complete)) ? '' : todayLine(account);
    const part = (/** @type {string} */ what) => `acv2-${n}-${what}`;
    const exclusive = data.list?.exclusiveUse?.accountId === id ? ' data-exclusive' : ''; // its accent bar (#928)
    return `<li class="acv2-row" tabindex="0" data-testid="accounts-v2-row" data-account-id="${html(id)}" data-state="${html(shown)}"${exclusive}${window.SettingsAccountsUsage.isOpen(id) ? ' data-open' : ''}${window.SettingsAccountsActions.isBusy(id) ? ' aria-busy="true"' : ''} aria-labelledby="${['name', 'kind', 'state', 'use'].map(part).join(' ')}">
      ${logoHtml(provider)}
      <div class="acv2-who">
        <b id="${part('name')}" class="text-cut" data-testid="accounts-v2-name" title="${html(name)}">${html(name)}</b>
        <span id="${part('kind')}" class="acv2-line">${html(Providers.byId(provider)?.label || provider)} · ${say(`kind.${kindOf(account)}`)}</span>
      </div>
      <div id="${part('state')}" class="acv2-standing">
        <span class="acv2-state" data-state="${html(shown)}" data-testid="accounts-v2-state">${say(`state.${shown}`)}</span>
        ${notes.map((note) => `<span class="acv2-line">${note}</span>`).join('')}
        ${billing}${priceNotice(account)}${window.SettingsAccountsActions.checkingHtml(id)}
      </div>
      <div class="acv2-end">
        <div id="${part('use')}" class="acv2-use">${figuresOf(account).join('')}${today ? `<span class="acv2-line acv2-today">${today}</span>` : ''}</div>
        ${actionsOf(account, part('name'), part('usage'))}
      </div>
      ${window.SettingsAccountsUsage.detailsHtml(account, part('usage'), data.list?.recordedSince)}
    </li>`;
  }

  const sorted = (/** @type {Account[]} */ accounts) => [...accounts].sort((a, b) => a.position - b.position);

  // ---------- the notice ----------

  /** Why a run waits for an account, and its next attempt */
  const waitWords = (/** @type {string | null} */ reason, /** @type {string | null} */ nextAttempt) => [
    say(`wait.${reason && WAIT_REASONS.includes(reason) ? reason : 'other'}`),
    nextAttempt ? say('next_attempt', { time: momentOf(nextAttempt) }) : say('next_attempt_unknown'),
  ];

  const waitLine = (/** @type {string} */ work, /** @type {string | null} */ reason, /** @type {string | null} */ nextAttempt) => (
    `<li><b>${work}</b>: ${waitWords(reason, nextAttempt).join(' ')}</li>`);

  function waitingHtml() {
    const runs = (data.list?.waiting || []).map((w) => (
      waitLine(`${w.title ? html(w.title) : say('a_run')} (${html(w.agent)}, ${html(Providers.byId(w.provider)?.label || w.provider)})`, w.reason, w.nextAttempt)));
    const next = data.next?.wait
      ? [waitLine(say('next_in_queue', { title: data.next.run?.title || t('settings.accounts_v2.a_run') }), data.next.wait.reason, data.next.wait.nextAttempt)]
      : [];
    const lines = [...runs, ...next];
    if (!lines.length) return '';
    return `<div class="page-alerts"><div class="alert alert-warning" data-testid="accounts-v2-waiting">
        <span class="alert-icon" aria-hidden="true">${window.Icons.icon('alert')}</span>
        <div class="alert-body"><b class="alert-title">${say('waiting')}</b><ul class="acv2-waits">${lines.join('')}</ul></div>
      </div></div>`;
  }

  // ---------- the panel ----------

  function errorHtml({ testid = 'accounts-v2-error', retryId = 'accounts-v2-retry' } = {}) {
    if (!data.error) return '';
    return `<div class="page-alerts"><div class="alert alert-error" role="alert" data-testid="${testid}">
        <span class="alert-icon" aria-hidden="true">${window.Icons.icon('alert')}</span>
        <div class="alert-body"><b class="alert-title">${say(data.list ? 'error_stale' : 'error')}</b><span>${html(data.error)}</span></div>
        <div class="alert-actions"><button type="button" class="btn sm ghost" data-testid="${retryId}">${say('retry')}</button></div>
      </div></div>`;
  }

  // With a list that says what can be added
  const addButton = (/** @type {string} */ testid, /** @type {string} */ look) => (data.list?.connectionTypes?.some((c) => c.offered)
    ? `<button type="button" class="btn btn-icon ${look}" data-testid="accounts-v2-${testid}">${window.Icons.icon('plus')}${say('add')}</button>` : '');

  // During exclusive use (#928), under the list: the strategy suspended meanwhile, which opens Distribution
  function suspendedHtml() {
    const list = data.list;
    if (!list?.exclusiveUse || !list.distribution) return '';
    const { policy, threshold } = list.distribution;
    return `<button type="button" class="acv2-suspended" data-testid="accounts-v2-exclusive-suspended">
        ${window.Icons.icon('refresh')}<span>${say('exclusive.suspended')} · <b>${html(window.SettingsAccountsDistribution.strategyName(list))}</b></span>
        <span class="acv2-line acv2-suspended-end">${say(`dist.policy.${policy}`)} · ${html(percentText(threshold))}${window.Icons.icon('chevron-right')}</span>
      </button>`;
  }

  function bodyHtml() {
    if (!data.list) return data.error ? '' : window.ActivityLine.html({ state: 'running', text: t('settings.accounts_v2.loading'), testid: 'accounts-v2-loading' });
    const { accounts } = data.list;
    if (!accounts.length) return `<div class="empty-state" data-testid="accounts-v2-empty"><b>${say('empty')}</b><p class="muted">${say('empty_help')}</p>${addButton('empty-add', '')}</div>`;
    return `<ul class="acv2-list s-group" data-testid="accounts-v2-list" aria-label="${say('your_accounts')}">${sorted(accounts).map((a, n) => rowHtml(a, n)).join('')}</ul>
      ${suspendedHtml()}
      <p class="muted small acv2-times">${window.Icons.icon('info')}<span>${say('times', { zone: TimeZone.current() })}</span></p>`;
  }

  function headHtml() {
    const accounts = data.list?.accounts || [];
    // during exclusive use (#928) the count says so, as in the mockup: one account takes every run
    const words = data.list?.exclusiveUse ? say('available_exclusive', { total: accounts.length })
      : say('available', { available: accounts.filter((a) => a.available).length, total: accounts.length });
    const count = accounts.length ? `<span class="muted small" data-testid="accounts-v2-count">${words}</span>` : '';
    return `<div class="acv2-head-title"><h3>${say('your_accounts')}</h3>${count}</div>${addButton('add', 'primary')}`;
  }

  const intervalNow = () => Number(settings().accountCooldownMinutes) || DEFAULT_INTERVAL;
  const intervalText = (/** @type {number} */ minutes) => (
    minutes >= 60 && minutes % 60 === 0 ? t('settings.accounts_v2.hours', { count: minutes / 60 }) : t('settings.accounts_v2.minutes', { count: minutes }));

  function intervalHtml() {
    const now = intervalNow();
    const options = [...new Set([...INTERVALS, now])].sort((a, b) => a - b).map((m) => [m, intervalText(m)]);
    return `<div class="acv2-interval"><div class="s-row">
        <div class="s-label"><b>${say('interval')}</b><span>${say('interval_help')}</span>${intervalError ? `<p class="small error" role="alert">${html(intervalError)}</p>` : ''}</div>
        <div class="s-ctrl">${window.Select.markup(`data-testid="accounts-v2-interval" aria-label="${say('interval')}"`, options, now)}</div>
      </div></div>`;
  }

  // ---------- drawing ----------

  /** @type {WeakMap<HTMLElement, string>} */
  const drawn = new WeakMap();

  // What has the focus in a region, to give it back once the region is drawn again
  function focusedIn(/** @type {HTMLElement} */ el) {
    const active = /** @type {HTMLElement | null} */ (document.activeElement);
    if (!active || !el.contains(active)) return null;
    const { accountId, testid } = active.dataset;
    return () => {
      const again = [...el.querySelectorAll('[data-testid]')].find((o) => (
        /** @type {HTMLElement} */ (o).dataset.testid === testid && /** @type {HTMLElement} */ (o).dataset.accountId === accountId));
      /** @type {HTMLElement | undefined} */ (again || tabButton(tab))?.focus({ preventScroll: true });
    };
  }

  // Unchanged markup is left alone: nothing is announced again and a list that is open stays open
  function put(/** @type {string} */ name, /** @type {string} */ markup) {
    const el = region(name);
    if (!el || drawn.get(el) === markup) return;
    const refocus = focusedIn(el);
    el.innerHTML = markup;
    drawn.set(el, markup);
    refocus?.();
  }

  const tabButton = (/** @type {string} */ id) => /** @type {HTMLElement | null} */ (region('tabs')?.querySelector(`[data-acv2-tab="${id}"]`) ?? null);
  const moreButton = () => /** @type {HTMLElement | null} */ (region('tabs-row')?.querySelector('[data-testid="accounts-v2-tab-more"]') ?? null);

  function paintTabs() {
    for (const id of TABS) {
      const on = id === tab;
      const button = tabButton(id);
      button?.classList.toggle('active', on);
      button?.setAttribute('aria-selected', String(on));
      button?.setAttribute('tabindex', on ? '0' : '-1');
      if (button) button.textContent = t(`settings.accounts_v2.tab.${id}`);
      panelOf(id)?.classList.toggle('hidden', !on);
    }
    // #929: More, a menu button beside the tablist, holds the moved tabs in a narrow page and says it holds the open one
    const more = moreButton();
    const inMore = MOVED.includes(tab);
    more?.classList.toggle('active', inMore);
    if (inMore) more?.setAttribute('aria-current', 'true');
    else more?.removeAttribute('aria-current');
    // the chevron of the mockup says it opens a menu (its svg is aria-hidden: the name stays "More")
    if (more) more.innerHTML = `<span>${html(t('settings.accounts_v2.tab.more'))}</span>${window.Icons.icon('chevron-down')}`;
    region('tabs')?.setAttribute('aria-label', t('settings.tabs.agents_accounts'));
    byPart('save')?.classList.toggle('hidden', !SAVED_TOGETHER.includes(tab));
  }

  function paint() {
    if (!enabled() || !built()) return;
    paintTabs();
    put('lead', say('lead'));
    put('exclusive', window.SettingsAccountsExclusiveBanner.html(data.list, 'accounts'));
    window.SettingsAccountsExclusiveBanner.paint(data.list);
    put('head', headHtml());
    put('signing-in', window.SettingsAccountsAdd.signingInHtml());
    put('sign-in-error', window.SettingsAccountsAdd.signInErrorHtml(data.list));
    put('notice', window.SettingsAccountsActions.noticeHtml(data.list));
    put('waiting', waitingHtml());
    put('error', errorHtml());
    window.SettingsAccountsUsage.paint(data.list);
    put('body', bodyHtml());
    put('interval', intervalHtml());
    window.SettingsAccountsDistribution.paint(data.list, { next: data.next, failed: data.nextFailed });
    window.SettingsAccountsAdd.paint();
    window.SettingsAccountsActions.paint();
  }

  // The name of the section, in the app's menu, in Settings' compact select and search (#984, settings.js) and in the
  // page's title. The catalog's text is markup
  function paintLabels(/** @type {boolean} */ on) {
    if (!on && !labelled) return;
    const text = t(window.NavGroups.followAccountsV2(on));
    if (labelled !== text) {
      window.ViewRegistry.relabelNav();
      window.repaintSettingsNav?.();
    }
    labelled = text;
    const title = document.querySelector('#settings-clis-title');
    if (title) title.innerHTML = text;
  }

  // ---------- the page's parts under the tabs ----------

  function build(/** @type {HTMLElement} */ root) {
    const top = document.createElement('div');
    top.dataset.acv2 = 'top';
    top.innerHTML = `<p class="muted small" data-acv2="lead"></p>
      <div class="acv2-tabs-row" data-acv2="tabs-row">
        <div class="tabs page-tabs acv2-tabs" role="tablist" data-acv2="tabs" data-testid="accounts-v2-tabs">${TABS.map((id) => (
          `<button type="button" class="tab" role="tab" id="agents-tab-${id}" data-acv2-tab="${id}" aria-controls="agents-panel-${id}"></button>`)).join('')}</div>
        <button type="button" class="tab acv2-tab-more" data-testid="accounts-v2-tab-more" aria-haspopup="menu" aria-expanded="false"></button>
      </div>
      <div data-acv2="panel">
        <div data-acv2="exclusive"></div>
        <div class="acv2-head" data-acv2="head"></div>
        <div role="status" data-acv2="signing-in"></div>
        <div data-acv2="sign-in-error"></div>
        <div data-acv2="notice"></div>
        <div role="status" data-acv2="waiting"></div>
        <div data-acv2="error"></div>
        <div data-acv2="body"></div>
        <div data-acv2="interval"></div>
      </div>
      <div data-acv2="distribution">${window.SettingsAccountsDistribution.panelHtml()}</div>`;
    root.insertBefore(top, root.firstChild);
    const head = root.querySelector('.settings-clis-head');
    if (head) top.insertBefore(head, top.firstChild);
    root.classList.add('acv2-page');
    root.dataset.oracleBeside = ''; // #929: the Oracle opens beside the page, which narrows (its cards stack) instead of being covered
    for (const id of TABS) {
      const panel = panelOf(id);
      panel?.setAttribute('role', 'tabpanel');
      panel?.setAttribute('id', `agents-panel-${id}`);
      panel?.setAttribute('aria-labelledby', `agents-tab-${id}`);
    }
    byPart('accounts')?.classList.add('hidden');
    const tabs = region('tabs-row');
    tabs?.addEventListener('click', (e) => {
      const target = /** @type {HTMLElement} */ (e.target);
      if (target.closest?.('[data-testid="accounts-v2-tab-more"]')) { toggleMore(); return; }
      const id = target.closest?.('[data-acv2-tab]')?.getAttribute('data-acv2-tab');
      if (id) openTab(id);
    });
    tabs?.addEventListener('keydown', onTabKey);
    region('error')?.addEventListener('click', (e) => {
      if (/** @type {HTMLElement} */ (e.target).closest?.('[data-testid="accounts-v2-retry"]')) retry();
    });
    region('panel')?.addEventListener('click', onAction);
    region('body')?.addEventListener('change', (e) => { window.SettingsAccountsUsage.onChange(/** @type {HTMLInputElement} */ (e.target)); });
    window.SettingsAccountsDistribution.bind(region('distribution'));
    region('interval')?.addEventListener('change', (e) => { saveInterval(/** @type {HTMLSelectElement} */ (e.target)); });
  }

  function onAction(/** @type {Event} */ e) {
    const button = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest?.('button[data-testid]') ?? null);
    if (!button || button.getAttribute('aria-disabled') === 'true') return;
    const account = data.list?.accounts.find((a) => a.id === button.dataset.accountId);
    const what = button.dataset.testid;
    if (what === 'accounts-v2-add' || what === 'accounts-v2-empty-add') window.SettingsAccountsAdd.open(button);
    if (what === 'accounts-v2-confirm-type' && account) window.SettingsAccountsAdd.open(button, account);
    if (what === 'accounts-v2-sign-in' && account) window.SettingsAccountsAdd.signIn(account);
    window.SettingsAccountsActions.onClick(what, account, button.dataset.model);
    window.SettingsAccountsUsage.onClick(what, account);
    window.SettingsAccountsExclusiveBanner.onClick(what);
    if (what === 'accounts-v2-exclusive-suspended') { openTab('distribution'); tabButton('distribution')?.focus({ preventScroll: true }); }
  }

  // The flag was turned off with the page drawn: today's page again
  function restore(/** @type {HTMLElement} */ root) {
    closeMore();
    window.SettingsAccountsAdd.close();
    window.SettingsAccountsActions.close();
    window.SettingsAccountsDistribution.close();
    window.SettingsAccountsUsage.close();
    const tools = byPart('tools');
    const head = root.querySelector('.settings-clis-head');
    if (tools && head) tools.insertBefore(head, tools.firstChild);
    for (const id of TABS.slice(1)) {
      const part = byPart(id);
      for (const name of ['role', 'id', 'aria-labelledby']) part?.removeAttribute(name);
      part?.classList.remove('hidden');
    }
    tools?.setAttribute('aria-labelledby', 'settings-clis-title');
    for (const part of ['accounts', 'save']) byPart(part)?.classList.remove('hidden');
    root.classList.remove('acv2-page');
    delete root.dataset.oracleBeside;
    region('top')?.remove();
    const accounts = document.querySelector('#set-accounts');
    if (accounts) window.AccountsSettings.render(accounts, settings()); // not drawn while the flag was on
  }

  function apply() {
    const on = enabled();
    const root = page();
    if (on) follow();
    if (root && on && !built()) build(root);
    if (root && !on && built()) restore(root);
    paintLabels(on);
    paint();
    fold();
    if (visible() && (!data.asked || data.strategies !== strategiesNow())) refresh();
  }

  // #929 on a phone's window the app's submenu gives its width to this page while it is open (view-registry.js
  // foldMenu: the navigation folds it without the owner's saved choice, and gives it back when the page is left)
  function fold() { window.ViewRegistry?.foldMenu?.(visible()); }

  // ---------- the tabs ----------

  function openTab(/** @type {string} */ id) {
    tab = TABS.includes(id) ? id : TABS[0];
    if (!enabled() || !built()) return;
    paintTabs();
    const body = document.querySelector('.settings-body');
    if (body) body.scrollTop = 0;
  }

  function onTabKey(/** @type {KeyboardEvent} */ e) {
    if (e.key === 'ArrowDown' && /** @type {HTMLElement} */ (e.target) === moreButton()) {
      e.preventDefault();
      if (!more) toggleMore();
      return;
    }
    // #929: in a narrow page the row is Accounts, Distribution and More; the moved tabs are chosen in More's menu
    const narrow = !!moreButton()?.offsetParent;
    const stops = narrow ? [...TABS.filter((id) => !MOVED.includes(id)), MORE_STOP] : TABS;
    const here = narrow && (/** @type {HTMLElement} */ (e.target) === moreButton() || MOVED.includes(tab)) ? MORE_STOP : tab;
    const at = Math.max(0, stops.indexOf(here));
    const to = { ArrowRight: (at + 1) % stops.length, ArrowLeft: (at + stops.length - 1) % stops.length, Home: 0, End: stops.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    if (stops[to] === MORE_STOP) { moreButton()?.focus({ preventScroll: true }); return; }
    openTab(stops[to]);
    tabButton(tab)?.focus({ preventScroll: true });
  }

  // ---------- More (#929) ----------

  /** @type {{ el: HTMLElement, bound: { close: () => void } | null } | null} */
  let more = null;

  function closeMore() {
    if (!more) return;
    const { el, bound } = more;
    more = null;
    bound?.close();
    el.remove();
    moreButton()?.setAttribute('aria-expanded', 'false');
  }

  function toggleMore() {
    if (more) { closeMore(); return; }
    const button = moreButton();
    if (!button) return;
    const el = document.createElement('div');
    el.innerHTML = window.Menu.menuHtml(MOVED.map((id) => ({ id, label: t(`settings.accounts_v2.tab.${id}`), testid: `accounts-v2-tab-more-${id}` })),
      { label: t('settings.accounts_v2.tab.more'), testid: 'accounts-v2-tab-more-menu' });
    document.body.appendChild(el);
    const mine = { el, bound: /** @type {{ close: () => void } | null} */ (null) };
    more = mine;
    button.setAttribute('aria-expanded', 'true');
    window.Menu.place(el.firstElementChild, button);
    mine.bound = window.Menu.bindLater(el.firstElementChild, {
      anchor: moreButton,
      onPick: (/** @type {string} */ id) => {
        closeMore();
        openTab(id);
        moreButton()?.focus({ preventScroll: true });
      },
      onClose: (/** @type {string} */ why) => {
        closeMore();
        if (why !== 'outside') moreButton()?.focus({ preventScroll: true });
      },
    }, () => more === mine);
  }

  function reveal(/** @type {Element} */ el) {
    const id = el.closest('[role="tabpanel"]')?.getAttribute('id')?.replace('agents-panel-', '');
    if (id && enabled() && page()?.contains(el)) openTab(id);
  }

  // ---------- reading and saving ----------

  // The strategies the flags offer: the strategy in force of a list read under others may be old
  const strategiesNow = () => window.SettingsAccountsDistribution.offered().join();

  function take(/** @type {{ value?: any, error?: any }} */ { value, error }) {
    if (value?.ok) {
      data.list = value;
      data.error = null;
    } else data.error = error ? errMsg(error) : value?.message || t('settings.accounts_v2.no_answer');
  }

  /**
   * Reads the list and draws it. An answer older than one already drawn, or of a workspace no longer open, is left out.
   * With the page not on screen it reads nothing, unless `evenHidden`: a change still to be saved needs the new revision.
   * @returns {Promise<(() => Promise<void>) | null>} draws the rest, the next run's account, once it is known
   */
  async function readList({ evenHidden = false } = {}) {
    if (!evenHidden && !visible()) return null;
    const root = state.ws?.root;
    if (root !== data.root) Object.assign(data, { root, list: null, next: null, nextFailed: false, error: null });
    const asked = ++data.asked;
    data.strategies = strategiesNow();
    const read = async (/** @type {PageFunction} */ ask) => {
      try { return { value: await ask() }; } catch (error) { return { error }; }
    };
    const next = read(() => api.nextRunAccount());
    const list = await read(() => api.listAccounts());
    const current = () => asked >= data.answered && state.ws?.root === root;
    if (!current()) return null;
    data.answered = asked;
    take(list);
    paint();
    return async () => {
      const answer = await next;
      if (!current()) return;
      const value = 'value' in answer ? answer.value : null;
      data.nextFailed = !value?.ok;
      data.next = value?.ok ? value.next : null;
      paint();
    };
  }

  async function refresh() { await (await readList())?.(); }

  function retry() {
    if (!data.list) data.error = null; // nothing to keep on the page: it says it is loading
    paint();
    refresh();
  }

  async function saveInterval(/** @type {HTMLSelectElement} */ select) {
    const before = intervalNow();
    intervalError = '';
    try {
      state.settings = await api.setSettings({ accountCooldownMinutes: Number(select.value) });
    } catch (e) {
      select.value = String(before);
      intervalError = errMsg(e);
    }
    paint();
  }

  // ---------- following the engine ----------

  /** @type {ReturnType<typeof setTimeout> | null} */
  let soonTimer = null;
  function soon() {
    if (soonTimer || !visible()) return;
    soonTimer = setTimeout(() => { soonTimer = null; refresh(); }, SOON_MS);
  }

  // Once, the first time the flag is on: with it off this page listens to nothing but the settings
  let following = false;
  function follow() {
    if (following) return;
    following = true;
    api.onAccountsChanged?.(() => refresh());
    api.onEvent?.((/** @type {any} */ ev) => { if (EVENTS.includes(ev?.type)) soon(); });
    api.onRunQueueChanged?.(soon);
    setInterval(refresh, REFRESH_MS); // a figure of the day, a renewal and a next attempt change with the clock
  }

  function start() {
    api.onSettingsChanged?.(() => apply());
    window.addEventListener?.('navigation-view-shown', fold);
    apply();
  }

  window.SettingsAccountsV2 = {
    apply,
    atLeast,
    atMost,
    bar,
    dayOf,
    enabled,
    errorHtml,
    figuresOf,
    fold,
    list: () => data.list,
    logoHtml,
    momentOf,
    openTab,
    percentText,
    put,
    readList: async (/** @type {{ evenHidden?: boolean }} */ options) => { (await readList(options))?.(); },
    refresh,
    retry,
    reveal,
    rowIds: () => sorted(data.list?.accounts || []).map((a) => a.id),
    show: () => { paint(); fold(); refresh(); },
    source,
    spentPercent,
    standingOf,
    visit: () => { openTab(TABS[0]); apply(); refresh(); },
    waitWords,
  };
  // Settings' markup is also drawn without the frame, which then starts nothing
  window.PageBoot?.register('runs', start, { layer: 4, name: 'settings accounts v2' });
})();
