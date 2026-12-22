// @ts-check
// Settings › Agents and accounts (#921): what the owner does on a row: Pause or Resume, the ⋯ menu with Rename and
// Remove, and Update balance in the details of a prepaid account (#923). settings-accounts-v2.js draws the row and the
// page's regions, and passes the clicks on.
// - Pause is one click: Resume undoes it and the runs in progress finish. Resume waits for the engine's check of the
//   sign-in, the quota and the balance. Remove asks first; the account's folder and history stay.
// - The engine decides when the action is sent: nothing is disabled beforehand, and a refusal says why in the notice above
//   the list (a rename's or a balance's, in its dialog). After `stale-revision` the list is read again and nothing is sent by itself.
// - A row is busy from the click until the list is read again. Its buttons are then aria-disabled, never `disabled`: a
//   disabled button would lose the focus.
// - Rename and Update balance are one dialog with one field (DIALOGS says what differs). It keeps what was typed through a
//   refusal, a list read again and a change of language.
// - The menu and the dialogs are outside the list, so a list drawn again never closes them; they find their row's button by
//   account id. They close when their account is no longer in the list.
// window.SettingsAccountsActions:
//   isBusy(id)                an action on the account is being saved
//   mainHtml(account, nameId), moreHtml(account)   Pause or Resume, and the ⋯ button
//   updateHtml(account)       the button Update balance
//   checkingHtml(id)          the row's line while Resume checks the account
//   noticeHtml(list)          the last action refused or failed
//   onClick(testid, account)  a click on one of the buttons above
//   paint()                   the page was drawn: follows the list and the interface language
//   close()                   closes the menu and the dialogs, with nothing sent
//   frameHtml(frame), syncFrame(el, refusal, saving), closeFrame(el)   a dialog's head, refusal and buttons, what follows
//                             its state, and its end: for the limits dialog too (#924)
//   act(action, account, send), whyNot(refused)   sends one action and reads the list again, and a refusal in words: for
//                             the exclusive use's dialog and its end too (#927, #928)
// - The menu's first entry, Use only this account (#927), opens settings-accounts-exclusive.js's dialog. A paused or signed-out
//   account has it refused (aria-disabled), with the reason in its title.
// data-testid: accounts-v2-pause-resume, accounts-v2-more (both with data-account-id), accounts-v2-checking,
// accounts-v2-menu with -exclusive, -rename and -remove; accounts-v2-rename with -name, -refusal, -save, -cancel and -close;
// accounts-v2-balance-update (with data-account-id), accounts-v2-balance with -amount, -refusal, -save, -cancel and -close;
// accounts-v2-notice with -sign-in and -close. The removal's question is the app's confirm-modal.
// load: after views/settings/settings-accounts-exclusive.js
(function () {
  /** @typedef {{ id: string, name: string, provider: string, type: string | null, state: string, available?: boolean, reasons?: string[] }} Account */
  /** @typedef {'approve' | 'balance' | 'end' | 'exclusive' | 'pause' | 'remove' | 'rename' | 'resume'} Action */
  /** @typedef {{ action: Action, id: string, name: string, root: unknown, reason?: string, reasons: string[], message?: string }} Refused */
  /** @typedef {'balance' | 'rename'} DialogAction */
  /** @typedef {{ action: DialogAction, id: string, name: string, el: HTMLElement, value: string, invalid: boolean, refused: Refused | null, saving: boolean, language: string }} FieldDialog */

  const NAME_MAX = 200;
  const TITLE_MAX = 40; // a name in the title of the app's confirm dialog, which does not cut it
  const MAIN = 'accounts-v2-pause-resume'; // one id for both, so the focus stays on the button when it changes
  const MORE = 'accounts-v2-more';
  const UPDATE = 'accounts-v2-balance-update';
  // the reasons said in the interface language; another one is shown as the service wrote it
  const HOLDS = ['sign-in-again', 'unavailable', 'quota', 'min-balance', 'unknown-balance', 'daily-cap', 'weekly-cap', 'monthly-cap', 'no-limits'];
  const REFUSALS = ['exclusive-use', 'live-run', 'stale-revision'];
  const EXCLUSIVE_HOLDS = ['paused', 'type-to-confirm'];
  const EXCLUSIVE_REFUSALS = ['charges-not-confirmed', 'duration-not-available', 'policy-forbids-api'];

  const text = (/** @type {string} */ key, /** @type {Record<string, any>} */ params = {}) => t(`settings.accounts_v2.${key}`, params);
  const say = (/** @type {string} */ key, /** @type {Record<string, any>} */ params = {}) => esc(text(key, params));
  const page = () => window.SettingsAccountsV2;
  const icon = (/** @type {string} */ name) => window.Icons.icon(name);
  const isGone = (/** @type {string} */ id) => !!page().list() && !page().list().accounts.some((/** @type {Account} */ a) => a.id === id);
  const giveFocus = (/** @type {string} */ testid, /** @type {string} */ id) => window.SettingsAccountsAdd.giveFocus(testid, id);

  /** @type {Map<string, Action>} */
  const busy = new Map(); // the accounts an action is being saved on
  /** @type {Refused | null} */
  let notice = null;
  /** @type {{ id: string, el: HTMLElement, bound: { close: () => void } | null } | null} */
  let menu = null;
  /** @type {FieldDialog | null} */
  let dialog = null; // Rename or Update balance
  /** @type {{ id: string, decline: any } | null} */
  let asking = null; // the removal's question; `decline` answers it, while the modal is still ours

  // ---------- the row ----------

  const attrsOf = (/** @type {string} */ id) => `data-account-id="${esc(id)}"${busy.has(id) ? ' aria-disabled="true"' : ''}`;

  function mainHtml(/** @type {Account} */ { id, state: own }, /** @type {string} */ nameId) {
    const paused = own === 'paused';
    return `<button type="button" class="btn sm btn-icon" data-testid="accounts-v2-pause-resume" ${attrsOf(id)} aria-describedby="${nameId}">${icon(paused ? 'play' : 'pause')}${say(paused ? 'action.resume' : 'action.pause')}</button>`;
  }

  const moreHtml = (/** @type {Account} */ { id, name }) => (
    `<button type="button" class="icon-btn acv2-more" data-testid="accounts-v2-more" ${attrsOf(id)} aria-haspopup="menu" aria-expanded="false" aria-label="${say('action.more', { name })}">${icon('more')}</button>`);

  const updateHtml = (/** @type {Account} */ { id }) => (
    `<button type="button" class="btn sm" data-testid="accounts-v2-balance-update" ${attrsOf(id)} aria-haspopup="dialog">${say('balance_update.action')}</button>`);

  const checkingHtml = (/** @type {string} */ id) => (busy.get(id) === 'resume'
    ? window.ActivityLine.html({ state: 'running', text: text('action.checking'), testid: 'accounts-v2-checking' }) : '');

  // ---------- the notice ----------

  /** @returns {string[]} */
  function whyNot(/** @type {Refused} */ { reason, reasons, message }) {
    // a start of exclusive use (#927) also names the account's own reasons: paused or of a type to confirm
    const own = (/** @type {string} */ r) => (reason === 'cannot-start-exclusive' && EXCLUSIVE_HOLDS.includes(r) ? `exclusive.held.${r}` : null);
    const holds = reasons.filter((r) => HOLDS.includes(r) || own(r));
    if (holds.length) return holds.map((r) => text(own(r) || `held.${r}`));
    if (reason && REFUSALS.includes(reason)) return [text(`action_refused.${reason}`)];
    if (reason && EXCLUSIVE_REFUSALS.includes(reason)) return [text(`exclusive.refused.${reason}`)];
    if (reason === 'unknown-account') return [text('refused.unknown-account')];
    return [message || text('no_answer')];
  }

  // What was said of an account no longer holds once it left the list or, for Resume, once it is no longer paused
  function isOver(/** @type {Refused} */ { action, id, root, reason }, /** @type {{ accounts: Account[] } | null} */ list) {
    if (root !== state.ws?.root) return true;
    if (!list || reason === 'stale-revision' || reason === 'unknown-account') return false;
    const account = list.accounts.find((a) => a.id === id);
    return !account || (action === 'resume' && account.state !== 'paused');
  }

  function noticeHtml(/** @type {{ accounts: Account[] } | null} */ list) {
    if (notice && isOver(notice, list)) notice = null;
    if (!notice) return '';
    const { action, id, name, reason, reasons } = notice;
    const why = whyNot(notice).map(esc);
    const account = list?.accounts.find((a) => a.id === id);
    // Claude Console also supports interactive sign-in.
    const signIn = reasons.includes('sign-in-again') && account && (account.type !== 'api' || !!Providers.byId(account.provider)?.consoleApi)
      ? `<button type="button" class="btn sm" data-testid="accounts-v2-notice-sign-in" data-account-id="${esc(id)}">${say('sign_in_action')}</button>` : '';
    return `<div class="page-alerts"><div class="alert alert-${reason ? 'warning' : 'error'}" role="alert" data-testid="accounts-v2-notice">
        <span class="alert-icon" aria-hidden="true">${icon('alert')}</span>
        <div class="alert-body"><b class="alert-title">${say(`action_failed.${action}`, { name })}</b>${why.length > 1 ? `<ul class="acv2-waits">${why.map((w) => `<li>${w}</li>`).join('')}</ul>` : `<span>${why[0]}</span>`}</div>
        <div class="alert-actions">${signIn}<button type="button" class="icon-btn" data-testid="accounts-v2-notice-close" data-account-id="${esc(id)}" aria-label="${esc(t('common.close'))}">${icon('close')}</button></div>
      </div></div>`;
  }

  function dismiss() {
    if (!notice) return;
    const { action, id } = notice;
    notice = null;
    page().apply();
    giveFocus({ balance: UPDATE, pause: MAIN, remove: MORE, rename: MORE, resume: MAIN }[action], id);
  }

  function signIn(/** @type {Account} */ account) {
    notice = null; // the sign-in has its own notices
    giveFocus(MAIN, account.id);
    window.SettingsAccountsAdd.signIn(account);
  }

  // ---------- sending ----------

  /**
   * Sends one action on the list on screen and reads the list again; the row is busy until then.
   * @param {Action} action @param {Account} account @param {(revision: number) => Promise<any>} send
   * @returns {Promise<Refused | null>} why it was not done
   */
  async function act(action, { id, name }, send) {
    const root = state.ws?.root;
    busy.set(id, action);
    notice = null;
    page().apply();
    let answer;
    try { answer = await send(page().list()?.revision); } catch (e) { answer = { ok: false, message: errMsg(e) }; }
    // a refusal too: the check of a sign-in is kept, and an old list is the reason of `stale-revision`
    await page().readList();
    busy.delete(id);
    return answer?.ok ? null : { action, id, name, root, reason: answer?.reason, reasons: answer?.reasons ?? [], message: answer?.message };
  }

  function tell(/** @type {Refused | null} */ refused) {
    if (refused) notice = refused;
    page().apply();
    // it is above the list: the row may be far below it
    if (refused) document.querySelector('[data-testid="accounts-v2-notice"]')?.scrollIntoView?.({ block: 'nearest' });
  }

  async function pauseOrResume(/** @type {Account} */ account) {
    const { id } = account;
    tell(await (account.state === 'paused'
      ? act('resume', account, (revision) => api.resumeAccount(revision, id))
      : act('pause', account, (revision) => api.pauseAccount(revision, id))));
  }

  // ---------- the menu ----------

  const moreButton = (/** @type {string} */ id) => /** @type {HTMLElement | undefined} */ (
    [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(`[data-testid="${MORE}"]`))].find((el) => el.dataset.accountId === id));

  function closeMenu() {
    if (!menu) return;
    const { id, el, bound } = menu;
    menu = null;
    bound?.close();
    el.remove();
    moreButton(id)?.setAttribute('aria-expanded', 'false');
  }

  // Beside the ⋯ button, which may have been drawn again
  function placeMenu() {
    if (!menu) return;
    const button = moreButton(menu.id);
    button?.setAttribute('aria-expanded', 'true');
    window.Menu.place(menu.el.firstElementChild, button);
  }

  // Why the account cannot be the only one now, as the list says it (#927); the service decides the rest in the dialog
  function exclusiveRefusal(/** @type {Account} */ { state: own, reasons = [] }) {
    if (own === 'paused' || reasons.includes('paused')) return text('exclusive.held.paused');
    if (own === 'session-expired' || reasons.includes('sign-in-again')) return text('held.sign-in-again');
    if (reasons.includes('type-to-confirm')) return text('exclusive.held.type-to-confirm');
    return '';
  }

  function toggleMenu(/** @type {Account} */ account) {
    const { id, name } = account;
    const again = menu?.id === id;
    closeMenu();
    if (again) return;
    const el = document.createElement('div');
    el.innerHTML = window.Menu.menuHtml([
      { id: 'exclusive', iconHtml: icon('lock'), label: text('exclusive.menu'), disabledReason: exclusiveRefusal(account), testid: 'accounts-v2-menu-exclusive' },
      { divider: true },
      { id: 'rename', iconHtml: icon('pencil'), label: text('action.rename'), testid: 'accounts-v2-menu-rename' },
      { divider: true },
      { id: 'remove', iconHtml: icon('trash'), label: t('common.remove'), danger: true, testid: 'accounts-v2-menu-remove' },
    ], { label: text('action.more', { name }), testid: 'accounts-v2-menu' });
    document.body.appendChild(el);
    const mine = { id, el, bound: /** @type {{ close: () => void } | null} */ (null) };
    menu = mine;
    placeMenu();
    mine.bound = window.Menu.bindLater(el.firstElementChild, {
      anchor: () => moreButton(id),
      onPick: (/** @type {string} */ entry) => pick(entry, id),
      onClose: (/** @type {string} */ why) => {
        closeMenu();
        if (why !== 'outside') giveFocus(MORE, id);
      },
    }, () => menu === mine);
    // the kit focuses the first entry; a refused Use only this account (#927) hands it to the first one that works
    setTimeout(() => {
      if (menu !== mine) return;
      const first = el.querySelector('[role="menuitem"]');
      if (first?.getAttribute('aria-disabled') !== 'true' || document.activeElement !== first) return;
      /** @type {HTMLElement | null} */ (el.querySelector('[role="menuitem"]:not([aria-disabled="true"])'))?.focus({ preventScroll: true });
    }, 0);
  }

  function pick(/** @type {string} */ entry, /** @type {string} */ id) {
    closeMenu();
    giveFocus(MORE, id); // what the dialog gives the focus back to
    const account = page().list()?.accounts.find((/** @type {Account} */ a) => a.id === id); // its name now
    if (!account) return;
    if (entry === 'exclusive') window.SettingsAccountsExclusive.open(account);
    if (entry === 'rename') openDialog('rename', account);
    if (entry === 'remove') remove(account);
  }

  // ---------- rename and update balance ----------

  /**
   * What differs between the two. opener: the button that gets the focus back; first: the value the field opens with;
   * read: what is sent, null when the text typed is not valid.
   * @type {Record<DialogAction, { opener: string, title: string, first: (account: Account) => string, read: (typed: string) => string | number | null,
   *   send: (revision: number, id: string, value: any) => Promise<any>, fieldHtml: (value: string) => string }>}
   */
  const DIALOGS = {
    balance: {
      opener: UPDATE,
      title: 'balance_update.title',
      first: () => '',
      read: (typed) => window.SettingsAccountsAdd.amountOf(typed),
      send: (revision, id, usd) => api.updateAccountBalance(revision, id, usd),
      fieldHtml: (value) => `<div class="s-row">
        <div class="s-label">
          <label for="acv2-balance-field"><b>${say('balance_update.amount')}</b></label>
          <p id="acv2-balance-error" class="small error hidden">${say('balance_update.invalid')}</p>
        </div>
        ${window.SettingsAccountsAdd.moneyHtml('id="acv2-balance-field" data-testid="accounts-v2-balance-amount" aria-describedby="acv2-balance-error acv2-balance-help"', value)}
      </div>
      <p class="acv2-note">${icon('info')}<span id="acv2-balance-help">${say('balance_update.help')}</span></p>`,
    },
    rename: {
      opener: MORE,
      title: 'action.rename_title',
      first: ({ name }) => name,
      read: (typed) => typed.trim() || null,
      send: (revision, id, name) => api.renameAccount(revision, id, name),
      fieldHtml: (value) => `<div class="field">
        <label for="acv2-rename-field">${say('form.name')}</label>
        <input type="text" id="acv2-rename-field" autocomplete="off" spellcheck="false" maxlength="${NAME_MAX}" data-testid="accounts-v2-rename-name" aria-describedby="acv2-rename-error" value="${esc(value)}">
        <p id="acv2-rename-error" class="small error hidden">${say('invalid.name')}</p>
      </div>`,
    },
  };

  /**
   * A dialog of one account; every text and markup given is already escaped. testids: written whole by the caller.
   * @param {{ titleId: string, title: string, hover?: string, logo?: string, body: string, saveText: string, formAttrs?: string,
   *   testids: { cancel: string, close: string, refusal: string, save: string } }} frame
   */
  const frameHtml = ({ titleId, title, hover = '', logo = '', body, saveText, formAttrs = '', testids }) => `<form class="modal-card acv2-dialog" novalidate ${formAttrs}>
      <header class="acv2-dialog-head">${logo}
        <h3 id="${titleId}" class="text-cut" title="${hover}">${title}</h3>
        <button type="button" class="icon-btn" data-close data-testid="${testids.close}" aria-label="${esc(t('common.close'))}">${icon('close')}</button>
      </header>
      <div class="acv2-dialog-body">${body}</div>
      <footer class="acv2-dialog-foot">
        <div class="page-alerts hidden" data-part="refusal"><div class="alert alert-error" role="alert" data-testid="${testids.refusal}">
          <span class="alert-icon" aria-hidden="true">${icon('alert')}</span><div class="alert-body"></div>
        </div></div>
        <div class="modal-actions">
          <button type="button" class="btn ghost" data-close data-dialog-cancel data-testid="${testids.cancel}">${esc(t('common.cancel'))}</button>
          <button type="submit" class="btn primary" data-testid="${testids.save}">${saveText}</button>
        </div>
      </footer>
    </form>`;

  const dialogHtml = (/** @type {FieldDialog} */ { action, name, value }) => frameHtml({
    titleId: `acv2-${action}-title`,
    title: say(DIALOGS[action].title, { name }),
    hover: esc(name),
    body: DIALOGS[action].fieldHtml(value),
    saveText: esc(t('common.save')),
    testids: { cancel: `accounts-v2-${action}-cancel`, close: `accounts-v2-${action}-close`, refusal: `accounts-v2-${action}-refusal`, save: `accounts-v2-${action}-save` },
  });

  // refusal: its text, '' for none
  function syncFrame(/** @type {HTMLElement} */ el, /** @type {string} */ refusal, /** @type {boolean} */ saving) {
    const body = el.querySelector('.alert-body');
    if (body) body.textContent = refusal;
    el.querySelector('[data-part="refusal"]')?.classList.toggle('hidden', !refusal);
    for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (el.querySelectorAll('[data-close], [type="submit"]'))) button.disabled = saving;
  }

  function closeFrame(/** @type {HTMLElement} */ el) {
    window.Dialog.close(el, { restore: false }); // the row may have been drawn again: its button is looked for (giveFocus)
    el.remove();
  }

  const fieldOf = (/** @type {FieldDialog} */ { el }) => /** @type {HTMLInputElement | null} */ (el.querySelector('input'));

  // Everything that follows the state, in place: the field keeps its focus and its caret
  function syncDialog(/** @type {FieldDialog} */ d) {
    const { action, el, invalid, refused, saving } = d;
    const field = fieldOf(d);
    if (field) field.readOnly = saving;
    if (invalid) field?.setAttribute('aria-invalid', 'true'); else field?.removeAttribute('aria-invalid');
    el.querySelector(`#acv2-${action}-error`)?.classList.toggle('hidden', !invalid);
    syncFrame(el, refused ? whyNot(refused).join(' ') : '', saving);
  }

  function drawDialog(/** @type {FieldDialog} */ d) {
    const held = d.el.contains(document.activeElement);
    d.language = I18n.getLanguage();
    d.el.innerHTML = dialogHtml(d);
    syncDialog(d);
    if (held) fieldOf(d)?.focus({ preventScroll: true });
  }

  function openDialog(/** @type {DialogAction} */ action, /** @type {Account} */ account) {
    closeDialog();
    const { id, name } = account;
    const el = document.createElement('div');
    el.className = 'modal hidden';
    el.dataset.testid = `accounts-v2-${action}`;
    for (const [key, value] of [['role', 'dialog'], ['aria-modal', 'true'], ['aria-labelledby', `acv2-${action}-title`]]) el.setAttribute(key, value);
    const d = { action, id, name, el, value: DIALOGS[action].first(account), invalid: false, refused: null, saving: false, language: '' };
    dialog = d;
    document.body.appendChild(el);
    drawDialog(d);
    el.addEventListener('input', () => {
      Object.assign(d, { value: fieldOf(d)?.value ?? '', invalid: false });
      syncDialog(d);
    });
    el.addEventListener('submit', (e) => { e.preventDefault(); save(d); });
    el.addEventListener('click', (e) => { if (/** @type {HTMLElement} */ (e.target).closest?.('[data-close]')) leaveDialog(); });
    window.Dialog.open(el);
    fieldOf(d)?.select?.();
  }

  function closeDialog() {
    if (!dialog) return;
    const { el } = dialog;
    dialog = null;
    closeFrame(el);
  }

  function leaveDialog() {
    if (!dialog || dialog.saving) return;
    const { action, id } = dialog;
    closeDialog();
    giveFocus(DIALOGS[action].opener, id);
  }

  async function save(/** @type {FieldDialog} */ d) {
    if (d.saving) return;
    const { read, send } = DIALOGS[d.action];
    const value = read(d.value);
    Object.assign(d, { invalid: value === null, refused: null });
    syncDialog(d);
    if (value === null) { fieldOf(d)?.focus({ preventScroll: true }); return; }
    if (d.action === 'rename' && value === d.name.trim()) { leaveDialog(); return; }
    d.saving = true;
    syncDialog(d);
    const account = page().list()?.accounts.find((/** @type {Account} */ a) => a.id === d.id);
    const refused = await act(d.action, account ?? d, (revision) => send(revision, d.id, value));
    d.saving = false;
    if (dialog !== d) { tell(refused); return; } // the dialog was closed meanwhile
    tell(null);
    if (refused) {
      d.refused = refused;
      syncDialog(d);
      if (!d.el.contains(document.activeElement)) fieldOf(d)?.focus({ preventScroll: true }); // Save lost it while disabled
    } else leaveDialog();
  }

  // ---------- remove ----------

  // The row after it, else the one before
  function neighbourOf(/** @type {string} */ id) {
    const ids = page().rowIds();
    const at = ids.indexOf(id);
    return ids[at + 1] ?? ids[at - 1] ?? '';
  }

  async function remove(/** @type {Account} */ account) {
    const { id, name } = account;
    const answer = confirmDialog(text('action.remove_title', { name: window.ToolLabels.cut(name, TITLE_MAX) }), text('action.remove_help'), t('common.remove'));
    asking = { id, decline: document.getElementById('btn-confirm-no')?.onclick };
    const yes = await answer;
    asking = null;
    giveFocus(MORE, id); // the button that opened the question may have been drawn again
    if (!yes) return;
    const next = neighbourOf(id);
    const refused = await act('remove', account, (revision) => api.removeAccount(revision, id));
    tell(refused);
    // the row took the focus with it, unless the owner moved on
    const held = document.activeElement;
    if (!refused && (!held || held === document.body || held.matches('[data-acv2-tab]'))) giveFocus('accounts-v2-row', next);
  }

  // Answers No, unless another question took the app's confirm dialog
  function decline() {
    if (asking && asking.decline && document.getElementById('btn-confirm-no')?.onclick === asking.decline) asking.decline();
    asking = null;
  }

  // ---------- the page ----------

  async function approveCall(/** @type {Account} */ account, /** @type {string} */ model) {
    const { id, name } = account;
    const revision = page().list()?.revision;
    const root = state.ws?.root;
    const answer = confirmDialog(text('reason.approve_title', { model }), text('reason.approve_help', { name }), text('reason.approve_yes'));
    asking = { id, decline: document.getElementById('btn-confirm-no')?.onclick };
    const yes = await answer;
    asking = null;
    if (!yes || root !== state.ws?.root || isGone(id)) return;
    tell(await act('approve', account, () => api.approveAccountCall(revision, id, model, true)));
  }

  function onClick(/** @type {string | undefined} */ testid, /** @type {Account | undefined} */ account, model = '') {
    if (testid === 'accounts-v2-notice-close') dismiss();
    if (!account || busy.has(account.id)) return;
    if (testid === 'accounts-v2-approve-call' && model) approveCall(account, model);
    if (testid === MAIN) pauseOrResume(account);
    if (testid === MORE) toggleMenu(account);
    if (testid === UPDATE) openDialog('balance', account);
    if (testid === 'accounts-v2-notice-sign-in') signIn(account);
  }

  function paint() {
    if (asking && isGone(asking.id)) decline();
    if (dialog && isGone(dialog.id)) {
      const { action, id } = dialog;
      closeDialog();
      giveFocus(DIALOGS[action].opener, id);
    } else if (dialog && dialog.language !== I18n.getLanguage()) drawDialog(dialog);
    if (menu && isGone(menu.id)) {
      const { id } = menu;
      closeMenu();
      giveFocus(MORE, id);
    }
    placeMenu();
    window.SettingsAccountsExclusive.paint();
  }

  function close() {
    closeMenu();
    closeDialog();
    window.SettingsAccountsExclusive.close();
    decline();
    notice = null;
  }

  window.SettingsAccountsActions = {
    act,
    checkingHtml,
    close,
    closeFrame,
    frameHtml,
    isBusy: (/** @type {string} */ id) => busy.has(id),
    mainHtml,
    moreHtml,
    noticeHtml,
    onClick,
    paint,
    syncFrame,
    updateHtml,
    whyNot,
  };
})();
