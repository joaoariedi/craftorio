// @ts-check
// Settings › Agents and accounts (#922): what used up a subscription and when it comes back. The row of a subscription, or
// of an account whose type is not confirmed, expands on its week and can switch to its 5 hours; the row of an API account
// expands on what it spent (#923).
// settings-accounts-v2.js draws the row and passes the clicks and the control's changes on.
// - The quota left leads, with its source, then the window's start and end, the total tokens and the models in the order the
//   list gives (accounts:list, most used first). What is not known is said in words, with the reason, never as 0% or a bar.
// - The tokens are what the factory recorded, not the provider's quota: the note says so, and since when use is recorded
//   when the window started before that.
// - A window with no limit is left out, and the control with it.
// - An API account (#923) shows its balance and the minimum to keep, when it has one, then each cap that is set, then today's
//   dollars and tokens, by model. The limits are read-only; Update balance is settings-accounts-actions.js's.
//   Dollars known in part say "at least" when spent and "at most" when left, only where the list says `complete: false`.
// - The open rows and the window chosen in each live here, not in the markup, which every refresh replaces. A row closed
//   forgets its window, so it opens on the week again; an account that left the list and another workspace leave nothing open.
// window.SettingsAccountsUsage:
//   toggleHtml(account, usageId)           the row's expander, '' for an account with nothing to show
//   detailsHtml(account, usageId, since)   the details, '' while the row is closed; since: the list's recordedSince
//   isOpen(id)                             whether the row is open
//   onClick(testid, account)               a click on one of the row's buttons
//   onChange(target)                       a change of a control in the list
//   paint(list)                            before the list is drawn: forgets the rows that are no longer there
//   close()                                closes every row
// data-testid: accounts-v2-usage-toggle, accounts-v2-usage with -left, -total and -model (one per model), and the options
// of the control, -weekly and -five-hour; of an API account also -balance and -period (one per cap, with data-period); the expander and the options have data-account-id, to get the focus back.
(function () {
  /** @typedef {'weekly' | 'five-hour'} WindowName */
  /** @typedef {{ model: string, tokens: number, share: number }} ModelUse */
  /**
   * @typedef {{ usedPercent: number | null, leftPercent: number | null, source: string, tokens: number | null, readAt: string | null, start: string | null,
   *   end: string | null, noLimit: boolean, models: ModelUse[] | null, complete: boolean, outdated: boolean }} WindowFigure
   */
  /** @typedef {{ period: 'day' | 'week' | 'month', usd: number | null, capUsd: number, leftUsd: number | null, resetsAt: string, source: string, complete?: boolean }} PeriodFigure */
  /** @typedef {{ usd: number | null, minUsd: number | null, complete?: boolean }} Balance */
  /** @typedef {ModelUse & { usd: number, complete: boolean, estimated: boolean }} ModelSpending */
  /** @typedef {{ usd: number, tokens: { total: number }, complete: boolean, estimated: boolean, models?: ModelSpending[], tokensComplete?: boolean }} Today */
  /**
   * @typedef {{ id: string, name: string, type: string | null, windows?: Record<string, WindowFigure>, balance?: Balance,
   *   periods?: PeriodFigure[], today: Today }} Account
   */

  const TOGGLE = 'accounts-v2-usage-toggle';
  /** @type {WindowName[]} */
  const WINDOWS = ['weekly', 'five-hour']; // the order of the control; a row opens on the first

  const say = (/** @type {string} */ key, /** @type {Record<string, any>} */ params = {}) => esc(t(`settings.accounts_v2.${key}`, params));
  const sayUse = (/** @type {string} */ key, /** @type {Record<string, any>} */ params = {}) => esc(t(`settings.accounts_v2.usage.${key}`, params));
  const page = () => window.SettingsAccountsV2;
  const label = (/** @type {WindowName} */ name) => (name === 'weekly' ? sayUse('weekly') : say('window.five-hour'));
  const hasDetails = (/** @type {Account} */ { type, windows }) => type === 'api' || !!windows;

  /** @type {Map<string, WindowName>} */
  const open = new Map(); // the open rows, by account id, each with its window
  /** @type {unknown} */
  let root = null; // the workspace they are of

  const isOpen = (/** @type {string} */ id) => open.has(id);

  // ---------- in words ----------

  const dateOf = (/** @type {string} */ at) => TimeZone.formatLocale(at, { day: 'numeric', month: 'short' }, TimeZone.current()).replace('.', '');
  const momentOf = (/** @type {string} */ at) => page().momentOf(at, dateOf);

  // Both ends have their day, also the one that is today: "10 Dec · 09:00 to 09:00" would read as an empty window
  function spanText(/** @type {WindowFigure} */ { start, end }) {
    if (!start && !end) return sayUse('span_unknown');
    const zone = TimeZone.current();
    const isToday = [start, end].every((at) => at && TimeZone.dayKey(at, zone) === TimeZone.dayKey(Date.now(), zone));
    const write = (/** @type {string} */ at) => `${isToday ? '' : `${dateOf(at)} · `}${TimeZone.formatTime(at, zone)}`;
    const [from, to] = [start, end].map((at) => (at ? write(at) : t('settings.accounts_v2.source.unknown')));
    return sayUse(isToday ? 'span_today' : 'span', { start: from, end: to });
  }

  function totalText(/** @type {WindowFigure} */ { tokens, complete }) {
    if (tokens === null) return sayUse('total_unknown');
    return sayUse(complete ? 'total' : 'total_at_least', { tokens: I18n.formatTokens(tokens) });
  }

  // ---------- the row ----------

  function toggleHtml(/** @type {Account} */ account, /** @type {string} */ usageId) {
    if (!hasDetails(account)) return '';
    const { id, name } = account;
    return `<button type="button" class="icon-btn acv2-more acv2-toggle" data-testid="${TOGGLE}" data-account-id="${esc(id)}" aria-expanded="${isOpen(id)}" aria-controls="${usageId}" aria-label="${sayUse('toggle', { name })}">${window.Icons.icon(isOpen(id) ? 'chevron-down' : 'chevron-right')}</button>`;
  }

  // The control, or the window's name when the other one has no limit
  function windowHtml(/** @type {string} */ id, /** @type {string} */ usageId, /** @type {WindowName[]} */ names, /** @type {WindowName} */ chosen) {
    if (names.length === 1) return `<b class="acv2-usage-window">${label(chosen)}</b>`;
    return `<div class="seg sm" role="radiogroup" aria-label="${sayUse('window')}">${names.map((name) => (
      `<label><input type="radio" name="${usageId}-window" value="${name}" data-testid="accounts-v2-usage-${name}" data-account-id="${esc(id)}"${name === chosen ? ' checked' : ''} /><span>${label(name)}</span></label>`)).join('')}</div>`;
  }

  function leftHtml(/** @type {WindowFigure} */ w) {
    const known = w.usedPercent !== null;
    const left = known ? say('left', { left: page().percentText(w.leftPercent ?? 100 - Number(w.usedPercent)) }) : say('capacity_unknown');
    return `<p class="acv2-usage-quota"><b data-testid="accounts-v2-usage-left">${left}</b>${known ? ` <span class="acv2-line">${page().source(w.source)}</span>` : ''}</p>
        <p class="acv2-usage-span">${spanText(w)}</p>
        ${w.outdated && w.readAt ? `<p class="acv2-line">${sayUse('outdated', { time: momentOf(w.readAt) })}</p>` : ''}
        ${known ? '' : `<p class="acv2-line">${sayUse('percent_unknown')}</p>`}`;
  }

  // Its bar is a share of the tokens, so a full one is no warning. Tokens not known have no share either
  const modelHtml = (/** @type {ModelUse} */ { model, tokens, share }, { known = true, cost = '' } = {}) => `<li class="acv2-model" data-testid="accounts-v2-usage-model">
        <span class="acv2-model-name text-cut" title="${esc(model)}">${esc(model)}</span>
        ${known ? page().bar(share * 100, false) : '<span></span>'}
        <span>${known ? page().percentText(share * 100) : ''}</span>
        <span>${known ? say('tokens', { tokens: I18n.formatTokens(tokens) }) : say('api.tokens_unknown')}</span>${cost}
      </li>`;

  function modelsHtml(/** @type {WindowFigure} */ { models, complete }) {
    if (models?.length) return `<ul class="acv2-models">${models.map((m) => modelHtml(m)).join('')}</ul>`;
    return models && complete ? `<p class="acv2-line">${sayUse('none')}</p>` : '';
  }

  const infoHtml = (/** @type {string} */ words) => `<p class="acv2-note">${window.Icons.icon('info')}<span>${words}</span></p>`;

  function noteHtml(/** @type {WindowFigure} */ { start }, /** @type {string | null | undefined} */ since) {
    const isPartial = !!start && !!since && Date.parse(start) < Date.parse(since);
    const lines = [
      sayUse('own_use'),
      isPartial ? sayUse('since', { date: dateOf(since) }) : '',
      sayUse('zone', { zone: TimeZone.current() }),
    ];
    return infoHtml(lines.filter(Boolean).join(' '));
  }

  // ---------- an API account (#923) ----------

  function balanceHtml(/** @type {Account} */ account) {
    const { usd, minUsd, complete } = account.balance ?? { usd: null, minUsd: null };
    if (minUsd === null) return '';
    const known = usd !== null;
    return `<div class="acv2-usage-head">
        <div class="acv2-usage-lead" data-testid="accounts-v2-usage-balance">
          <p class="acv2-line">${say('balance')}</p>
          <p class="acv2-usage-quota"><b>${known ? esc(page().atMost(usd, complete)) : page().source('unknown')}</b>${known ? ` <span class="acv2-line">${page().source('estimate')}</span>` : ''}</p>
          <p class="acv2-usage-span">${say('minimum')} <b>${I18n.formatCost(minUsd)}</b></p>
        </div>
        <div class="acv2-usage-update">${window.SettingsAccountsActions.updateHtml(account)}${known ? '' : `<p class="acv2-line">${say('balance_update.unknown')}</p>`}</div>
      </div>`;
  }

  const PERIOD_LABEL = { day: 'form.daily', week: 'form.weekly', month: 'form.monthly' };

  function periodHtml(/** @type {PeriodFigure} */ { period, usd, capUsd, leftUsd, resetsAt, source, complete }) {
    const { atLeast, atMost, bar, spentPercent } = page();
    const cap = I18n.formatCost(capUsd);
    const figures = usd === null || leftUsd === null
      ? `<span><b>${page().source('unknown')}</b></span><span class="acv2-line">${say(`cap.${period}`)} ${cap}</span>`
      : `<span><b>${esc(atLeast(usd, complete))}</b> ${say('api.of_cap', { cap })}</span>
          ${bar(spentPercent(usd, capUsd))}
          <span class="acv2-line">${say('left', { left: atMost(leftUsd, complete) })} · ${page().source(source)}</span>`;
    return `<li class="acv2-period" data-testid="accounts-v2-usage-period" data-period="${period}">
          <span class="acv2-line">${say(PERIOD_LABEL[period])}</span>
          ${figures}
          <span class="acv2-line">${say('api.resets', { time: momentOf(resetsAt) })}</span>
        </li>`;
  }

  // Zero is what was spent only when every cost is known
  const costText = (/** @type {{ usd: number, complete: boolean }} */ { usd, complete }) => (
    !usd && complete === false ? say('api.cost_unknown') : esc(page().atLeast(usd, complete)));

  function todayText(/** @type {Today} */ today) {
    const { tokens: { total }, estimated, tokensComplete } = today;
    const words = t('settings.accounts_v2.tokens', { tokens: I18n.formatTokens(total) });
    const unknown = !total && tokensComplete === false;
    const tokens = tokensComplete === false ? say('api.at_least', { amount: words }) : esc(words);
    return `${costText(today)}${estimated ? ` (${page().source('estimate')})` : ''} · ${unknown ? say('api.tokens_unknown') : tokens}`;
  }

  const spendingHtml = (/** @type {ModelSpending} */ m, /** @type {boolean | undefined} */ tokensComplete) => modelHtml(m, {
    known: m.tokens > 0 || tokensComplete !== false,
    cost: `<span class="acv2-model-cost"><b>${costText(m)}</b>${m.estimated ? ` <span class="acv2-line">${page().source('estimate')}</span>` : ''}</span>`,
  });

  function todayHtml(/** @type {Today} */ today) {
    const { models = [], tokens, tokensComplete } = today;
    const isUnused = !models.length && !tokens.total && !today.usd && today.complete !== false && tokensComplete !== false;
    return `<p class="acv2-usage-total"><b>${sayUse('models')}</b> <span data-testid="accounts-v2-usage-total">${isUnused ? say('today_none') : todayText(today)}</span>${isUnused ? '' : ` <span class="acv2-usage-day">${say('api.today')}</span>`}</p>
      ${models.length ? `<ul class="acv2-models acv2-spending">${models.map((m) => spendingHtml(m, tokensComplete)).join('')}</ul>` : ''}`;
  }

  function spendingDetails(/** @type {Account} */ account) {
    const { periods = [], balance, today } = account;
    const hasLimits = periods.length > 0 || balance?.minUsd != null;
    return `${balanceHtml(account)}
      ${periods.length ? `<ul class="acv2-periods">${periods.map(periodHtml).join('')}</ul>` : ''}
      ${hasLimits ? '' : `<p class="acv2-usage-span">${say('reason.no-limits')}</p>`}
      ${todayHtml(today)}
      ${infoHtml(`${say('api.own_use')} ${sayUse('zone', { zone: TimeZone.current() })}`)}`;
  }

  // ---------- the details ----------

  function detailsHtml(/** @type {Account} */ account, /** @type {string} */ usageId, /** @type {string | null | undefined} */ since) {
    const { id, name, type, windows = {} } = account;
    const wanted = open.get(id);
    if (!wanted || !hasDetails(account)) return '';
    const box = (/** @type {string} */ inside) => (
      `<div class="acv2-usage" id="${usageId}" role="group" aria-label="${sayUse('toggle', { name })}" data-testid="accounts-v2-usage">${inside}</div>`);
    if (type === 'api') return box(spendingDetails(account));
    const available = WINDOWS.filter((w) => windows[w] && !windows[w].noLimit);
    const measured = available.filter((w) => windows[w].usedPercent != null || windows[w].tokens != null || windows[w].end);
    const names = measured.length ? measured : available;
    if (!names.length) return box(WINDOWS.map((w) => `<p class="acv2-line">${say(`no_limit.${w}`)}</p>`).join(''));
    const chosen = names.includes(wanted) ? wanted : names[0];
    const figure = windows[chosen];
    return box(`<div class="acv2-usage-head">
        <div class="acv2-usage-lead">${leftHtml(figure)}</div>
        ${windowHtml(id, usageId, names, chosen)}
      </div>
      <p class="acv2-usage-total"><b>${sayUse('models')}</b> <span data-testid="accounts-v2-usage-total">${totalText(figure)}</span></p>
      ${modelsHtml(figure)}
      ${noteHtml(figure, since)}`);
  }

  // ---------- what the owner does ----------

  function onClick(/** @type {string | undefined} */ testid, /** @type {Account | undefined} */ account) {
    if (testid !== TOGGLE || !account) return;
    if (!open.delete(account.id)) open.set(account.id, WINDOWS[0]);
    page().apply();
  }

  function onChange(/** @type {HTMLInputElement} */ target) {
    const id = target.dataset.accountId;
    const name = WINDOWS.find((w) => target.dataset.testid === `accounts-v2-usage-${w}`);
    if (!id || !name || !isOpen(id)) return;
    open.set(id, name);
    page().apply();
  }

  function paint(/** @type {{ accounts: Account[] } | null} */ list) {
    if (root !== state.ws?.root) open.clear();
    root = state.ws?.root;
    if (!list) return;
    for (const id of open.keys()) {
      if (!list.accounts.some((a) => a.id === id && hasDetails(a))) open.delete(id);
    }
  }

  window.SettingsAccountsUsage = {
    close: () => open.clear(),
    detailsHtml,
    isOpen,
    onChange,
    onClick,
    paint,
    toggleHtml,
  };
})();
