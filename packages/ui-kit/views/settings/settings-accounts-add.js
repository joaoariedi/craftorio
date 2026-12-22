// @ts-check
// Settings › Agents and accounts (#920): the dialog that adds an account or confirms the type of one, and the sign-in in
// the terminal dock. settings-accounts-v2.js draws the buttons that open them and the page's regions for the notices.
// - No field takes a credential: the owner signs in at the provider, in the terminal. The terminal is asked for with the
//   account's id and its size only, and the engine chooses the command and the folder.
// - The dialog is outside the list, so a list drawn again never touches what is typed. Only another interface language
//   draws it again, with the same values.
// - The choices come from accounts:list `connectionTypes`; one the service does not offer is disabled, with the reason.
//   Confirm type offers both: it says what an existing account is.
// - An amount is in dollars, with a comma or a dot and at most two decimals, so "1,200" is refused and never read as 1.2.
// - After `stale-revision` the list is read again and the same form can be sent on the new one.
// - How a sign-in ended comes from the list (accounts:changed), never from the terminal's exit code.
// window.SettingsAccountsAdd:
//   open(button, account?)   the dialog: to add an account, or to confirm the type of `account`
//   close()                  closes it, with nothing sent
//   signIn({ id, name, revision? })   opens the account's sign-in terminal, or shows the one already open. `revision`:
//                            the list's that first has the account, when it was just added
//   amountOf(text), moneyHtml(attrs, value)   the dollars typed, null when they are not an amount, and their field in US$ (#923)
//   amountHtml(field, value, id?, testid?), checkLimits(billing, values)   the row of one limit, and the limits typed with what
//                            is wrong in them, for the limits dialog of Distribution (#924)
//   CAPS, LIMIT_OF           the fields of the three caps, and the key of `limits` of each field
//   giveFocus(testid, accountId)   focuses a control of the page, found again after a list drawn again, else Add account
//   paint()                  the page was drawn: follows the interface language
//   signingInHtml(), signInErrorHtml(list)   the notices of the page
// data-testid: accounts-v2-form with -provider, -type, -billing, -name, -min-balance, -daily, -weekly, -monthly, -refusal,
// -submit, -cancel and -close; accounts-v2-signing-in, accounts-v2-sign-in-error.
(function () {
  /** @typedef {{ id: string, name: string, provider: string }} Target */
  /** @typedef {{ provider: string, type: string, offered: boolean, reason: string | null }} Choice */
  /**
   * @typedef {{ el: HTMLElement, account: Target | null, opener: DOMStringMap, values: Record<string, string>, errors: Record<string, string>,
   *   refusal: { reason?: string, message?: string } | null, saving: boolean, language: string }} Form
   */

  const TYPES = ['subscription', 'api'];
  const BILLINGS = ['prepaid', 'postpaid'];
  /** @type {Record<string, string>} */
  const LIMIT_OF = { 'min-balance': 'minBalanceUsd', daily: 'dailyUsd', weekly: 'weeklyUsd', monthly: 'monthlyUsd' };
  const CAPS = ['daily', 'weekly', 'monthly'];
  // each field's test id, written whole: the check of the E2E steps' ids (engine/test-ids.js) searches this text for them
  /** @type {Record<string, string>} */
  const TEST_IDS = {
    billing: 'accounts-v2-form-billing',
    daily: 'accounts-v2-form-daily',
    'min-balance': 'accounts-v2-form-min-balance',
    monthly: 'accounts-v2-form-monthly',
    name: 'accounts-v2-form-name',
    provider: 'accounts-v2-form-provider',
    type: 'accounts-v2-form-type',
    weekly: 'accounts-v2-form-weekly',
  };
  const CURRENCY = 'US$'; // the same in every language
  const AMOUNT = /^\s*\d+(?:[.,]\d{1,2})?\s*$/;
  // the refusals said in the interface language; another one is shown as the service wrote it
  const REFUSALS = ['exclusive-use', 'invalid-limit', 'one-account-on-macos', 'one-account-only', 'stale-revision', 'unknown-account'];

  const text = (/** @type {string} */ key, /** @type {Record<string, any>} */ params = {}) => t(`settings.accounts_v2.${key}`, params);
  const say = (/** @type {string} */ key, /** @type {Record<string, any>} */ params = {}) => esc(text(key, params));
  const labelOf = (/** @type {string} */ provider) => Providers.byId(provider)?.label || provider;
  const page = () => window.SettingsAccountsV2;

  /** @type {Form | null} */
  let form = null;
  /** @type {Map<string, { name: string, root: unknown, tab: any }>} */
  const signIns = new Map(); // the sign-in terminals open now, by account
  /** @type {{ id: string, name: string, revision: number, root: unknown, message: string } | null} */
  let failed = null;

  // ---------- the choices ----------

  /** @returns {Choice[]} */
  const choices = () => page().list()?.connectionTypes || [];
  const providers = () => [...new Set(choices().map((c) => c.provider))];
  const isOffered = (/** @type {string} */ provider) => choices().some((c) => c.provider === provider && c.offered);

  /** @returns {Choice[]} */
  function typesNow(/** @type {Form} */ { account, values }) {
    if (account) return TYPES.map((type) => ({ provider: account.provider, type, offered: true, reason: null }));
    return choices().filter((c) => c.provider === values.provider);
  }

  const why = (/** @type {Choice | undefined} */ c) => (c?.reason ? text(`not_offered.${c.reason}`, { provider: labelOf(c.provider) }) : '');

  // ---------- the markup ----------

  const idOf = (/** @type {string} */ field) => `acv2-form-${field}`;
  const errorOf = (/** @type {string} */ id) => `<p id="${id}-error" class="small error hidden"></p>`;
  const attrsOf = (/** @type {string} */ field, id = idOf(field), testid = TEST_IDS[field]) => (
    `id="${id}" data-field="${field}" data-testid="${testid}" aria-describedby="${id}-error${field === 'name' ? '' : ` ${id}-hint`}"`);

  const choiceHtml = (/** @type {string} */ field, /** @type {[string, string][]} */ options, /** @type {string} */ value) => `<div class="field" data-part="${field}">
      <label for="${idOf(field)}">${say(`form.${field}`)}</label>
      ${window.Select.markup(attrsOf(field), options, value)}
      <div id="${idOf(field)}-hint" class="hint hidden"></div>
    </div>`;

  const moneyHtml = (/** @type {string} */ attrs, /** @type {string} */ value) => (
    `<div class="s-ctrl acv2-money"><span class="muted" aria-hidden="true">${CURRENCY}</span><input type="text" inputmode="decimal" autocomplete="off" maxlength="20" ${attrs} value="${esc(value)}"></div>`);

  const amountHtml = (/** @type {string} */ field, /** @type {string} */ value, id = idOf(field), testid = TEST_IDS[field]) => `<div class="s-row">
      <div class="s-label">
        <label for="${id}"><b>${say(`form.${field}`)}</b></label>
        <span id="${id}-hint">${say(`form.${field}_hint`)}</span>
        ${errorOf(id)}
      </div>
      ${moneyHtml(attrsOf(field, id, testid), value)}
    </div>`;

  const nameHtml = (/** @type {string} */ value) => `<div class="field">
      <label for="${idOf('name')}">${say('form.name')}</label>
      <input type="text" autocomplete="off" spellcheck="false" maxlength="200" ${attrsOf('name')} value="${esc(value)}">
      ${errorOf(idOf('name'))}
    </div>`;

  function markup(/** @type {Form} */ { account, values }) {
    const types = TYPES.map((type) => /** @type {[string, string]} */ ([type, text(`kind.${type}`)]));
    const billings = BILLINGS.map((billing) => /** @type {[string, string]} */ ([billing, text(`form.${billing}`)]));
    return `<form class="modal-card acv2-dialog" novalidate data-testid="accounts-v2-form" aria-labelledby="acv2-form-title">
      <header class="acv2-dialog-head">
        <span class="setup-logo acv2-logo" aria-hidden="true"></span>
        <h3 id="acv2-form-title" class="text-cut">${account ? say('form.title_confirm', { name: account.name }) : say('add')}</h3>
        <button type="button" class="icon-btn" data-close data-testid="accounts-v2-form-close" aria-label="${esc(t('common.close'))}">${window.Icons.icon('close')}</button>
      </header>
      <div class="acv2-dialog-body">
        ${account ? '' : choiceHtml('provider', providers().map((id) => [id, labelOf(id)]), values.provider)}
        ${choiceHtml('type', types, values.type)}
        ${account ? '' : nameHtml(values.name)}
        ${account ? '' : `<p class="acv2-note">${window.Icons.icon('terminal')}<span data-login-hint>${say('form.no_key')}</span></p>`}
        ${choiceHtml('billing', billings, values.billing)}
        <div class="acv2-limits" data-part="prepaid">
          ${amountHtml('min-balance', values['min-balance'])}
          <p class="acv2-line">${say('form.prepaid_help')}</p>
        </div>
        <details class="acv2-limits" data-part="postpaid" open>
          <summary><b>${say('form.caps')}</b><span class="acv2-caps-set"></span>${window.Icons.icon('chevron-down')}</summary>
          ${CAPS.map((field) => amountHtml(field, values[field])).join('')}
          <p class="acv2-line">${say('form.postpaid_help', { zone: TimeZone.current() })}</p>
        </details>
      </div>
      <footer class="acv2-dialog-foot">
        <div class="page-alerts hidden" data-part="refusal"><div class="alert alert-error" role="alert" data-testid="accounts-v2-form-refusal">
          <span class="alert-icon" aria-hidden="true">${window.Icons.icon('alert')}</span><div class="alert-body"></div>
        </div></div>
        <div class="modal-actions">
          <button type="button" class="btn ghost" data-close data-dialog-cancel data-testid="accounts-v2-form-cancel">${esc(t('common.cancel'))}</button>
          <button type="submit" class="btn primary" data-testid="accounts-v2-form-submit">${say(account ? 'confirm_type' : 'form.submit')}</button>
        </div>
      </footer>
    </form>`;
  }

  // ---------- drawing ----------

  const find = (/** @type {Form} */ { el }, /** @type {string} */ selector) => /** @type {HTMLElement | null} */ (el.querySelector(selector));
  const fieldOf = (/** @type {Form} */ f, /** @type {string} */ field) => /** @type {HTMLInputElement | null} */ (find(f, `[data-field="${field}"]`));
  const show = (/** @type {HTMLElement | null} */ el, /** @type {boolean} */ on) => { el?.classList.toggle('hidden', !on); };

  function fill(/** @type {HTMLElement | null} */ el, /** @type {string} */ words) {
    if (el && el.textContent !== words) el.textContent = words;
    show(el, !!words);
  }

  function refusalText(/** @type {NonNullable<Form['refusal']>} */ { reason, message }) {
    if (reason && REFUSALS.includes(reason)) return text(`refused.${reason}`);
    return message || text('no_answer');
  }

  // A type the provider cannot have gives way to its first one
  function syncChoices(/** @type {Form} */ f) {
    const { values } = f;
    const types = typesNow(f);
    if (!types.some((c) => c.type === values.type && c.offered)) values.type = types.find((c) => c.offered)?.type ?? values.type;
    const type = /** @type {HTMLSelectElement | null} */ (/** @type {unknown} */ (fieldOf(f, 'type')));
    for (const option of type?.options ?? []) option.disabled = !types.some((c) => c.type === option.value && c.offered);
    if (type) type.value = values.type;
    fill(find(f, `#${idOf('type')}-hint`), types.map(why).filter(Boolean).join(' '));
    if (!f.account) fill(find(f, '[data-login-hint]'), say(!!Providers.byId(values.provider)?.consoleApi && values.type === 'api' ? 'form.claude_console' : 'form.no_key'));
    const provider = /** @type {HTMLSelectElement | null} */ (/** @type {unknown} */ (fieldOf(f, 'provider')));
    for (const option of provider?.options ?? []) option.disabled = !isOffered(option.value);
    const full = providers().filter((id) => !isOffered(id));
    fill(find(f, `#${idOf('provider')}-hint`), full.map((id) => why(choices().find((c) => c.provider === id && c.type === 'subscription'))).join(' '));
  }

  // Everything that follows the values, in place: the field in use keeps its focus and its caret
  function sync(/** @type {Form} */ f) {
    const { el, values, errors, saving } = f;
    syncChoices(f);
    const api = values.type === 'api';
    show(find(f, '[data-part="billing"]'), api);
    for (const billing of BILLINGS) show(find(f, `[data-part="${billing}"]`), api && values.billing === billing);
    for (const field of ['name', ...Object.keys(LIMIT_OF)]) {
      const input = fieldOf(f, field);
      if (errors[field]) input?.setAttribute('aria-invalid', 'true'); else input?.removeAttribute('aria-invalid');
      fill(find(f, `#${idOf(field)}-error`), errors[field] ? text(`invalid.${errors[field]}`) : '');
    }
    fill(find(f, '.acv2-caps-set'), text('form.caps_set', { count: CAPS.filter((field) => values[field].trim()).length }));
    const provider = f.account?.provider ?? values.provider;
    const logo = find(f, '.acv2-logo');
    if (logo && logo.dataset.logo !== provider) {
      logo.dataset.logo = provider;
      logo.innerHTML = window.SetupRows?.LOGOS[provider] || window.Icons.icon('bot');
    }
    fill(find(f, '.alert-body'), f.refusal ? refusalText(f.refusal) : '');
    show(find(f, '[data-part="refusal"]'), !!f.refusal);
    for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (el.querySelectorAll('[data-close], [type="submit"]'))) button.disabled = saving;
  }

  function draw(/** @type {Form} */ f) {
    const held = /** @type {HTMLElement | null} */ (document.activeElement);
    const testid = held && f.el.contains(held) ? held.dataset.testid : null;
    f.language = I18n.getLanguage();
    f.el.innerHTML = markup(f);
    sync(f);
    if (testid) find(f, `[data-testid="${testid}"]`)?.focus({ preventScroll: true });
  }

  // ---------- opening and closing ----------

  function open(/** @type {HTMLElement} */ button, /** @type {Target | null} */ account = null) {
    close();
    const el = document.createElement('div');
    el.className = 'modal hidden';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'acv2-form-title');
    const provider = account?.provider ?? providers().find(isOffered) ?? '';
    form = {
      el,
      account,
      opener: { ...button.dataset },
      values: { provider, type: 'subscription', billing: 'prepaid', name: '', 'min-balance': '', daily: '', weekly: '', monthly: '' },
      errors: {},
      refusal: null,
      saving: false,
      language: '',
    };
    document.body.appendChild(el);
    draw(form);
    el.addEventListener('input', onInput);
    el.addEventListener('change', onInput);
    el.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    el.addEventListener('click', (e) => { if (/** @type {HTMLElement} */ (e.target).closest?.('[data-close]')) cancel(); });
    window.Dialog.open(el, { opener: button });
  }

  function close() {
    if (!form) return;
    const { el } = form;
    form = null;
    window.Dialog.close(el, { restore: false }); // the list may have been drawn again: the opener is looked for (giveFocus)
    el.remove();
  }

  function giveFocus(/** @type {string | undefined} */ testid, /** @type {string | undefined} */ accountId) {
    const all = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-testid^="accounts-v2-"]')]);
    const target = all.find((el) => el.dataset.testid === testid && el.dataset.accountId === accountId)
      || all.find((el) => el.dataset.testid === 'accounts-v2-add');
    target?.focus({ preventScroll: true });
  }

  function cancel() {
    if (!form || form.saving) return;
    const { testid, accountId } = form.opener;
    close();
    giveFocus(testid, accountId);
  }

  // ---------- the values ----------

  function onInput(/** @type {Event} */ e) {
    const input = /** @type {HTMLInputElement} */ (e.target);
    const field = input.dataset.field;
    if (!form || !field || form.values[field] === input.value) return;
    form.values[field] = input.value;
    delete form.errors[field];
    if (CAPS.includes(field)) for (const cap of CAPS) if (form.errors[cap] === 'no_cap') delete form.errors[cap];
    sync(form);
  }

  /** @returns {number | null} */
  const amountOf = (/** @type {string} */ typed) => (AMOUNT.test(typed) ? parseAmount(typed) : null);

  /** The limits typed and what is wrong, each reason a key of `invalid.` */
  function check(/** @type {Form} */ { account, values }) {
    /** @type {Record<string, string>} */
    const errors = {};
    if (!account && !values.name.trim()) errors.name = 'name';
    if (values.type !== 'api') return { errors };
    const typed = checkLimits(values.billing, values);
    return { errors: { ...errors, ...typed.errors }, limits: typed.limits };
  }

  /** The limits typed for an account charged this way and what is wrong, each reason a key of `invalid.` */
  function checkLimits(/** @type {string} */ billing, /** @type {Record<string, string>} */ values) {
    /** @type {Record<string, string>} */
    const errors = {};
    /** @type {Record<string, number>} */
    const limits = {};
    const prepaid = billing === 'prepaid';
    for (const field of prepaid ? ['min-balance'] : CAPS) {
      if (!prepaid && !values[field].trim()) continue;
      const usd = amountOf(values[field]) ?? NaN;
      if (prepaid ? usd >= 0 : usd > 0) limits[LIMIT_OF[field]] = usd;
      else errors[field] = prepaid ? 'minimum' : 'cap';
    }
    if (!prepaid && !CAPS.some((field) => values[field].trim())) errors.daily = 'no_cap';
    return { errors, limits };
  }

  function focusFirstError(/** @type {Form} */ f) {
    const first = ['name', ...Object.keys(LIMIT_OF)].find((field) => f.errors[field]);
    if (!first) return false;
    const input = fieldOf(f, first);
    const box = input?.closest('details');
    if (box) box.open = true;
    input?.focus({ preventScroll: true });
    /** @type {HTMLElement | null | undefined} */ (input?.closest('.s-row, .field'))?.scrollIntoView?.({ block: 'nearest' }); // inside the dialog, its reason too
    return true;
  }

  // ---------- saving ----------

  async function send(/** @type {Form} */ { account, values }, /** @type {Record<string, number> | undefined} */ limits) {
    const revision = page().list()?.revision;
    try {
      // no folder is sent: the service chooses it
      return await (account
        ? api.confirmAccountType(revision, account.id, values.type, limits)
        : api.addAccount(revision, values.name.trim(), values.provider, values.type, undefined, limits));
    } catch (e) { return { ok: false, message: errMsg(e) }; }
  }

  async function submit() {
    const f = form;
    if (!f || f.saving) return;
    const { errors, limits } = check(f);
    Object.assign(f, { errors, refusal: null });
    sync(f);
    if (focusFirstError(f)) return;
    f.saving = true;
    sync(f);
    const answer = await send(f, limits);
    if (answer?.ok) {
      saved(f, answer);
      return;
    }
    f.refusal = { reason: answer?.reason, message: answer?.message };
    if (answer?.reason === 'stale-revision') await page().refresh();
    f.saving = false;
    if (form !== f) return;
    sync(f);
    find(f, '[type="submit"]')?.focus({ preventScroll: true }); // a disabled button lost it
  }

  function saved(/** @type {Form} */ f, /** @type {{ accountId?: string, revision?: number }} */ { accountId, revision }) {
    const closed = form !== f; // the page was left meanwhile
    if (!closed) close();
    page().refresh();
    if (closed) return;
    if (f.account) giveFocus('accounts-v2-row', f.account.id);
    else if (accountId) signIn({ id: accountId, name: f.values.name.trim(), revision });
  }

  // ---------- the sign-in ----------

  function follow(/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ tab) {
    if (!tab || signIns.get(id)?.tab === tab) return;
    // closed before it had a process: nothing else would end it
    if (!tab.pane.isConnected) { api.termKill(tab.id).catch(() => {}); return; }
    const mine = { name, root: state.ws?.root, tab };
    signIns.set(id, mine);
    followTabEnd(tab, () => {
      if (signIns.get(id) === mine) signIns.delete(id);
      page().apply();
    });
  }

  async function signIn(/** @type {{ id: string, name: string, revision?: number }} */ { id, name, revision = 0 }) {
    failed = null;
    try {
      const tab = await window.Actions.call('openTerminal', {
        kind: 'account-sign-in',
        sessionId: id,
        label: name,
        open: (/** @type {number} */ cols, /** @type {number} */ rows) => api.termOpen({ kind: 'account-sign-in', accountId: id, cols, rows }),
      });
      follow(id, name, tab);
    } catch (e) { failed = { id, name, revision, root: state.ws?.root, message: errMsg(e) }; }
    page().apply();
    document.querySelector('[data-testid="accounts-v2-signing-in"], [data-testid="accounts-v2-sign-in-error"]')?.scrollIntoView({ block: 'nearest' });
  }

  function signingInHtml() {
    const names = [...signIns.values()].filter(({ root }) => root === state.ws?.root).map(({ name }) => name);
    if (!names.length) return '';
    return `<div class="page-alerts"><div class="alert alert-info" data-testid="accounts-v2-signing-in">
        <span class="alert-icon" aria-hidden="true">${window.Icons.icon('terminal')}</span>
        <div class="alert-body"><b class="alert-title">${say('signing_in', { names: names.join(', ') })}</b><span>${say('signing_in_help')}</span></div>
      </div></div>`;
  }

  // It goes away once the account is signed in or no longer in the list. A paused account may be signed out too, which its
  // state does not say: its error stays until the next sign-in or until it is resumed (#921). A list older than the account does not have it yet
  function signInErrorHtml(/** @type {{ revision: number, accounts: { id: string, state: string }[] } | null} */ list) {
    if (!failed || failed.root !== state.ws?.root) return '';
    const { id, name, revision, message } = failed;
    const account = list?.accounts.find((a) => a.id === id);
    if (account ? !['paused', 'session-expired'].includes(account.state) : list && list.revision >= revision) return '';
    return `<div class="page-alerts"><div class="alert alert-error" role="alert" data-testid="accounts-v2-sign-in-error">
        <span class="alert-icon" aria-hidden="true">${window.Icons.icon('alert')}</span>
        <div class="alert-body"><b class="alert-title">${say('sign_in_failed', { name })}</b><span>${esc(message)}</span></div>
      </div></div>`;
  }

  window.SettingsAccountsAdd = {
    CAPS,
    LIMIT_OF,
    amountHtml,
    amountOf,
    checkLimits,
    close,
    giveFocus,
    moneyHtml,
    open,
    paint: () => { if (form && form.language !== I18n.getLanguage()) draw(form); },
    signIn,
    signInErrorHtml,
    signingInHtml,
  };
})();
