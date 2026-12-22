// @ts-check
// Settings › Agents and accounts (#927): the dialog of "Use only this account", opened from a row's ⋯ menu
// (settings-accounts-actions.js). The whole factory then runs on that account: the agents of the other providers wait.
// - It asks the service what a start would be (accounts:exclusiveOptions) and draws only that: the durations with their end
//   in the workspace's time zone (until turned off has none; one the service says is not available is refused, with its
//   reason), what would wait, and the reason a start would be refused (`blocked`, said as the service wrote it, with no
//   Start). It never works out an end or a permission itself.
// - Next 5 hours is chosen first. The runs in progress finish on their own account, which the dialog says.
// - An API account (`needsConfirmation`) has a box to accept its charges above Start, not ticked, with the minimum balance
//   and the caps that still apply (the account's `balance.minUsd` and `periods[].capUsd` in accounts:list). Start stays
//   aria-disabled until it is ticked, and only then is `confirmCharges` sent. When the minimum or a cap changes while it
//   is open (another window), the new figures are drawn and the box is unticked: it is asked again.
// - A refusal (`blocked`, or the answer of a start) is said in the interface language when its code is known, with the
//   account's own `reasons` (SettingsAccountsActions.whyNot), else as the service wrote it. The app's assistants that wait
//   (`run: null`: Oracle, Product Owner…) are named in the interface language too.
// - Start sends on the list on screen (accounts:startExclusiveUse) through SettingsAccountsActions.act: the list is read
//   again after any answer. A refusal (stale-revision too) is said in the dialog, which stays open; nothing is sent again by
//   itself. A start that works closes it, and the row then says Exclusive use (settings-accounts-v2.js standingOf).
// - The kit's Dialog holds the focus; Escape is Cancel. Closed, the focus goes back to the row's ⋯ button.
// window.SettingsAccountsExclusive:
//   open(account)   asks the options and opens the dialog
//   paint()         the page was drawn: closes it when its account left the list, follows the interface language
//   close()         closes it, with nothing sent
// data-testid: accounts-v2-exclusive-dialog with -duration-<id> (window-renewal, five-hours, midnight, until-turned-off),
// -waiting, -charges, -start, -refusal, -cancel, -close and -loading.
(function () {
  /** @typedef {{ id: string, name: string, provider: string, type: string | null, balance?: { minUsd: number | null }, periods?: { period: string, capUsd: number }[] }} Account */
  /** @typedef {{ id: string, available: boolean, until: string | null }} Duration */
  /** @typedef {{ agent: string, provider: string, run?: { id?: string, title?: string } | null }} Waiting */
  /** @typedef {{ ok: boolean, durations?: Duration[], blocked?: { reason?: string, reasons?: string[], message?: string } | null, needsConfirmation?: boolean, waiting?: Waiting[], message?: string }} Options */
  /**
   * @typedef {{ id: string, name: string, el: HTMLElement, options: Options | null, duration: string, accepted: boolean,
   *   refusal: string, saving: boolean, language: string, limits: string }} ExclusiveDialog
   */

  const DEFAULT = 'five-hours';
  const MORE = 'accounts-v2-more';

  const text = (/** @type {string} */ key, /** @type {Record<string, any>} */ params = {}) => t(`settings.accounts_v2.${key}`, params);
  const say = (/** @type {string} */ key, /** @type {Record<string, any>} */ params = {}) => esc(text(key, params));
  const page = () => window.SettingsAccountsV2;
  const actions = () => window.SettingsAccountsActions;
  const accountOf = (/** @type {string} */ id) => /** @type {Account | undefined} */ (page().list()?.accounts.find((/** @type {Account} */ a) => a.id === id));

  /** @type {ExclusiveDialog | null} */
  let dialog = null;

  // ---------- the markup ----------

  // When an option ends: "At midnight (00:00)", "Today at 17:00", or the day and time
  // (today or another day as the page's dayOf/momentOf say it, in the workspace's time zone)
  function endOf(/** @type {string} */ id, /** @type {string} */ until) {
    const time = page().momentOf(until);
    if (id === 'midnight') return say('exclusive.at_midnight', { time: TimeZone.formatTime(until, TimeZone.current()) });
    return say(page().dayOf(until) ? 'exclusive.ends' : 'exclusive.ends_today', { time });
  }

  function durationHtml(/** @type {Duration} */ { id, available, until }, /** @type {string} */ chosen) {
    const end = !available ? say('exclusive.unavailable') : until ? endOf(id, until) : say('exclusive.no_end');
    return `<label class="acv2-duration" data-testid="accounts-v2-exclusive-duration-${esc(id)}">
        <input type="radio" name="acv2-exclusive-duration" value="${esc(id)}" aria-describedby="acv2-exclusive-${esc(id)}-end"${id === chosen ? ' checked' : ''}${available ? '' : ' disabled'}>
        <span class="acv2-duration-text"><b>${say(`exclusive.duration.${id}`)}</b><span id="acv2-exclusive-${esc(id)}-end" class="acv2-line">${end}</span></span>
      </label>`;
  }

  // The app's own assistants work outside a run (`run: null`, the service names them in English): their name in the
  // interface language when the catalog has it, else as the service gave it; an agent of a workflow keeps its owner's name
  function agentName(/** @type {Waiting} */ { agent, run }) {
    return run ? agent : I18n.translated(`settings.accounts_v2.exclusive.assistant.${agent.toLowerCase().replace(/\s+/g, '-')}`, agent);
  }

  function waitingHtml(/** @type {Waiting[]} */ waiting) {
    if (!waiting.length) return `<p class="acv2-line" data-testid="accounts-v2-exclusive-waiting">${say('exclusive.waiting_none')}</p>`;
    const line = (/** @type {Waiting} */ w) => `<li><b>${esc(agentName(w))}</b> · ${esc(Providers.byId(w.provider)?.label || w.provider)}${w.run?.title ? ` · <span class="text-cut" title="${esc(w.run.title)}">${esc(w.run.title)}</span>` : ''}</li>`;
    return `<div data-testid="accounts-v2-exclusive-waiting"><p class="acv2-line">${say('exclusive.waiting')}</p><ul class="acv2-waits">${waiting.map(line).join('')}</ul></div>`;
  }

  // What still applies to an API account in exclusive use, from the list
  function chargesHtml(/** @type {Account | undefined} */ account, /** @type {boolean} */ accepted) {
    const minimum = account?.balance?.minUsd;
    const limits = [
      ...(minimum == null ? [] : [text('exclusive.charges_min', { amount: I18n.formatCost(minimum) })]),
      ...(account?.periods || []).map((p) => `${text(`cap.${p.period}`)}: ${I18n.formatCost(p.capUsd)}`),
    ];
    return `<label class="acv2-charges">
        <input type="checkbox" data-testid="accounts-v2-exclusive-charges" aria-describedby="acv2-exclusive-limits"${accepted ? ' checked' : ''}>
        <span><b>${say('exclusive.charges')}</b><span id="acv2-exclusive-limits" class="acv2-line">${limits.length ? esc(text('exclusive.charges_limits', { limits: limits.join(' · ') })) : say('exclusive.charges_none')}</span></span>
      </label>`;
  }

  function bodyHtml(/** @type {ExclusiveDialog} */ d) {
    const account = accountOf(d.id);
    const who = `<div class="acv2-exclusive-who">${page().logoHtml(account?.provider || '')}<div class="acv2-who"><b class="text-cut" title="${esc(d.name)}">${esc(d.name)}</b><span class="acv2-line">${esc(Providers.byId(account?.provider || '')?.label || account?.provider || '')}</span></div></div>`;
    const { options } = d;
    if (!options) return who + window.ActivityLine.html({ state: 'running', text: text('loading'), testid: 'accounts-v2-exclusive-loading' });
    if (!options.ok || options.blocked) return who;
    return `${who}
      <fieldset class="acv2-durations" role="radiogroup" aria-labelledby="acv2-exclusive-how-long">
        <legend id="acv2-exclusive-how-long"><b>${say('exclusive.how_long')}</b></legend>
        ${(options.durations || []).map((x) => durationHtml(x, d.duration)).join('')}
      </fieldset>
      <p class="acv2-note">${window.Icons.icon('info')}<span>${say('exclusive.zone', { zone: TimeZone.current() })}</span></p>
      <div class="acv2-exclusive-waits">${waitingHtml(options.waiting || [])}<p class="acv2-line">${say('exclusive.in_progress')}</p></div>
      ${options.needsConfirmation ? chargesHtml(account, d.accepted) : ''}`;
  }

  const dialogHtml = (/** @type {ExclusiveDialog} */ d) => actions().frameHtml({
    titleId: 'acv2-exclusive-title',
    title: say('exclusive.title'),
    body: bodyHtml(d),
    saveText: say('exclusive.start'),
    testids: { cancel: 'accounts-v2-exclusive-cancel', close: 'accounts-v2-exclusive-close', refusal: 'accounts-v2-exclusive-refusal', save: 'accounts-v2-exclusive-start' },
  });

  // ---------- following the state ----------

  const canStart = (/** @type {ExclusiveDialog} */ { options }) => !!options?.ok && !options.blocked;
  const startOf = (/** @type {ExclusiveDialog} */ { el }) => /** @type {HTMLButtonElement | null} */ (el.querySelector('[data-testid="accounts-v2-exclusive-start"]'));

  // The reason a start would be refused, in the interface language when its code is known (the service writes English)
  function blockedText(/** @type {ExclusiveDialog} */ { id, name }, /** @type {{ reason?: string, reasons?: string[], message?: string }} */ { reason, reasons, message }) {
    return actions().whyNot({ action: 'exclusive', id, name, root: null, reason, reasons: reasons ?? [], message }).join(' ');
  }

  // What the charges box was ticked for: a change of the minimum or of a cap asks for it again
  function limitsKey(/** @type {string} */ id) {
    const account = accountOf(id);
    return JSON.stringify([account?.balance?.minUsd ?? null, (account?.periods || []).map((p) => [p.period, p.capUsd])]);
  }

  function sync(/** @type {ExclusiveDialog} */ d) {
    const { options } = d;
    const blocked = options && (!options.ok ? options.message || text('no_answer') : options.blocked ? blockedText(d, options.blocked) : '');
    actions().syncFrame(d.el, d.refusal || blocked || '', d.saving);
    const start = startOf(d);
    if (!start) return;
    start.classList.toggle('hidden', !canStart(d)); // no start is possible: the reason is said, with no Start
    if (!canStart(d) || (options?.needsConfirmation && !d.accepted)) start.setAttribute('aria-disabled', 'true');
    else start.removeAttribute('aria-disabled');
  }

  function draw(/** @type {ExclusiveDialog} */ d) {
    d.language = I18n.getLanguage();
    d.limits = limitsKey(d.id);
    d.el.innerHTML = dialogHtml(d);
    if (!canStart(d)) startOf(d)?.remove();
    sync(d);
  }

  const checkedRadio = (/** @type {ExclusiveDialog} */ { el }) => /** @type {HTMLElement | null} */ (el.querySelector('input[type="radio"]:checked'));

  // ---------- opening and closing ----------

  async function open(/** @type {Account} */ account) {
    close();
    const { id, name } = account;
    const el = document.createElement('div');
    el.className = 'modal hidden';
    el.dataset.testid = 'accounts-v2-exclusive-dialog';
    for (const [key, value] of [['role', 'dialog'], ['aria-modal', 'true'], ['aria-labelledby', 'acv2-exclusive-title']]) el.setAttribute(key, value);
    /** @type {ExclusiveDialog} */
    const d = { id, name, el, options: null, duration: DEFAULT, accepted: false, refusal: '', saving: false, language: '', limits: '' };
    dialog = d;
    document.body.appendChild(el);
    draw(d);
    el.addEventListener('change', (e) => {
      const input = /** @type {HTMLInputElement} */ (e.target);
      if (input.name === 'acv2-exclusive-duration') d.duration = input.value;
      if (input.dataset.testid === 'accounts-v2-exclusive-charges') d.accepted = input.checked;
      sync(d);
    });
    el.addEventListener('submit', (e) => { e.preventDefault(); start(d); });
    el.addEventListener('click', (e) => { if (/** @type {HTMLElement} */ (e.target).closest?.('[data-close]')) leave(); });
    window.Dialog.open(el);
    let options;
    try { options = await api.exclusiveUseOptions(id); } catch (e) { options = { ok: false, message: errMsg(e) }; }
    if (dialog !== d) return;
    const answer = options ?? { ok: false };
    d.options = answer;
    const offered = (answer.durations || []).filter((x) => x.available).map((x) => x.id);
    if (!offered.includes(d.duration)) d.duration = offered[0] ?? d.duration;
    draw(d);
    (checkedRadio(d) || /** @type {HTMLElement | null} */ (el.querySelector('[data-dialog-cancel]')))?.focus({ preventScroll: true });
  }

  function close() {
    if (!dialog) return;
    const { el } = dialog;
    dialog = null;
    actions().closeFrame(el);
  }

  function leave() {
    if (!dialog || dialog.saving) return;
    const { id } = dialog;
    close();
    window.SettingsAccountsAdd.giveFocus(MORE, id);
  }

  async function start(/** @type {ExclusiveDialog} */ d) {
    if (d.saving || !canStart(d) || (d.options?.needsConfirmation && !d.accepted)) return;
    if (d.limits !== limitsKey(d.id)) { redraw(d); return; } // the charges were accepted for other limits
    const account = accountOf(d.id) ?? d;
    Object.assign(d, { saving: true, refusal: '' });
    sync(d);
    const { duration, accepted } = d;
    const refused = await actions().act('exclusive', account, (/** @type {number} */ revision) => (accepted
      ? api.startExclusiveUse(revision, d.id, duration, true)
      : api.startExclusiveUse(revision, d.id, duration)));
    d.saving = false;
    page().apply(); // the row was drawn busy while the list was read again
    if (dialog !== d) return;
    if (!refused) { leave(); return; }
    d.refusal = actions().whyNot(refused).join(' ');
    sync(d);
    if (!d.el.contains(document.activeElement)) (checkedRadio(d) || startOf(d))?.focus({ preventScroll: true });
  }

  function paint() {
    const d = dialog;
    if (!d) return;
    const list = page().list();
    if (list && !accountOf(d.id)) {
      const { id } = d;
      close();
      window.SettingsAccountsAdd.giveFocus(MORE, id);
    } else if (!d.saving && d.limits !== limitsKey(d.id)) {
      redraw(d);
    } else if (d.language !== I18n.getLanguage()) {
      draw(d);
    }
  }

  // The minimum or a cap changed (another window): the box is asked again, with the new figures
  function redraw(/** @type {ExclusiveDialog} */ d) {
    const inside = d.el.contains(document.activeElement);
    d.accepted = false;
    draw(d);
    if (inside) (/** @type {HTMLElement | null} */ (d.el.querySelector('[data-testid="accounts-v2-exclusive-charges"]')) || checkedRadio(d))?.focus({ preventScroll: true });
  }

  window.SettingsAccountsExclusive = {
    close,
    open,
    paint,
  };
})();
