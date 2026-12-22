// @ts-check
// Settings › Advanced › Experimental features (#931): the switches of the features still being tried, all off by default
// (packages/engine/domains/workspace-files/settings.js): Accounts v2 (settings.accountsV2: Agents & CLIs becomes
// Agents and accounts, settings-accounts-v2.js), and the two strategies it offers in Distribution, Alternating
// (accountsAlternating) and Smart (accountsSmart), each with a Beta badge.
// - Alternating and Smart are disabled while Accounts v2 is off, with the reason written; turning Accounts v2 off keeps
//   their saved values.
// - During exclusive use (accounts:list's exclusiveUse, read when the flag is on, again on accounts:changed) Accounts v2
//   is disabled with the reason written. The service refuses the change too (settings:set, channels/app.js): a window
//   that did not hear of the exclusive use shows the refusal under the switch and puts it back on. Nothing turns it off
//   when the exclusive use ends; when its end time passes, accounts:list is read again (no event says it).
// - A press saves at once, through settings:set with only that flag: meanwhile the switch is busy, the others wait, and
//   none takes a press; a refusal shows the service's message and puts back the saved value. An answer older than a
//   settings:changed heard meanwhile is not drawn. Agents & CLIs follows the flag at once (SettingsAccountsV2.apply), and
//   another window through settings:changed.
// - The strategy switches come from SettingsAccountsDistribution.strategyFlags(), the list that offers them.
// - The note: runs in progress keep the value they started with (engine/run/accounts.js reads the flag once).
// The heading and the container are settings-markup.js's (inside data-spage="advanced"); this file draws the rest.
// window.SettingsExperimental:
//   render()   settings.js drew the page: draws the group and reads the exclusive use again (on settings:changed only
//              the group is drawn, and the exclusive use read again only when Accounts v2 turned on or off)
// data-testid: settings-experimental (the group, settings-markup.js), settings-experimental-accounts-v2, -alternating,
// -smart (the switches' inputs), settings-experimental-beta, settings-experimental-reason-<id> (shown while its switch is
// disabled), settings-experimental-error (a refused change), settings-experimental-note.
(function () {
  /** @typedef {{ id: string, key: string, label: string, help: string, beta: boolean }} Feature */
  const MAIN = 'accountsV2';
  const MAX_DELAY = 2 ** 31 - 1; // a timer longer than this runs at once
  const AFTER_END_MS = 1000; // the service's clock may be a little behind (as settings-accounts-exclusive-banner.js)

  // Accounts v2, then a switch per strategy a flag offers: the strategy→flag mapping is Distribution's, so the switch
  // that saves a flag and the list that offers its strategy always agree
  /** @returns {Feature[]} */
  const features = () => [
    { id: 'accounts-v2', key: MAIN, label: 'settings.experimental.accounts_v2', help: 'settings.experimental.accounts_v2_help', beta: false },
    ...(window.SettingsAccountsDistribution?.strategyFlags() ?? []).map(({ value, flag }) => ({
      id: value, key: flag, label: `settings.accounts_v2.dist.${value}`, help: `settings.accounts_v2.dist.${value}_help`, beta: true,
    })),
  ];

  const settings = () => (typeof state === 'object' && state.settings) || {};
  const v2On = () => window.SettingsAccountsV2?.enabled() === true;
  const body = () => /** @type {HTMLElement | null} */ (document.querySelector('#set-experimental-body'));

  /** @type {{ key: string, value: boolean } | null} the change being saved, drawn meanwhile */
  let pending = null;
  /** @type {{ key: string, message: string } | null} the last change the service refused */
  let refused = null;
  /** @type {{ until?: string | null } | null} the exclusive use accounts:list last told of */
  let exclusive = null;
  let asked = 0;
  let changes = 0; // settings:changed heard: a save's answer older than one of them is not drawn
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  let armedFor = '';
  let readWithV2 = false; // whether Accounts v2 was on at the last read of the exclusive use

  const valueOf = (/** @type {Feature} */ f) => (pending?.key === f.key ? pending.value : settings()[f.key] === true);

  // Why a switch cannot be pressed now (a catalog key), or null
  function reasonOf(/** @type {Feature} */ f) {
    const on = v2On();
    if (f.key === MAIN) return on && exclusive ? 'settings.experimental.locked_exclusive' : null;
    return on ? null : 'settings.experimental.needs_v2';
  }

  function rowHtml(/** @type {Feature} */ f) {
    const reason = reasonOf(f);
    const busy = pending?.key === f.key;
    const disabled = !!reason || !!pending; // one change at a time: the other switches wait for the answer
    const beta = f.beta ? `<span class="badge set-exp-beta" data-testid="settings-experimental-beta">${t('settings.accounts_v2.dist.beta')}</span>` : '';
    const why = reason ? `<span class="set-exp-reason${f.key === MAIN ? ' warn' : ''}" data-testid="settings-experimental-reason-${f.id}">${t(reason)}</span>` : '';
    const error = refused?.key === f.key ? `<span class="error set-exp-error" role="alert" data-testid="settings-experimental-error">${esc(refused.message)}</span>` : '';
    return `
      <label class="s-row" data-exp-row="${f.id}"${busy ? ' aria-busy="true"' : ''}>
        <span class="s-label"><span class="set-exp-name"><b>${t(f.label)}</b>${beta}</span><span>${t(f.help)}</span>${why}${error}</span>
        <span class="switch"><input type="checkbox" data-exp-key="${f.key}" data-testid="settings-experimental-${f.id}" aria-label="${esc(t(f.label))}"${valueOf(f) ? ' checked' : ''}${disabled ? ' disabled' : ''} /><span></span></span>
      </label>`;
  }

  function paint() {
    const el = body();
    if (!el) return;
    const focused = /** @type {HTMLElement | null} */ (document.activeElement);
    const refocus = focused && el.contains(focused) ? focused.dataset?.testid : null;
    const list = features();
    el.innerHTML = `<div class="s-group">${list.map(rowHtml).join('')}</div>
      <p class="muted small set-exp-note" data-testid="settings-experimental-note">${t('settings.experimental.note')}</p>`;
    el.querySelectorAll('input[data-exp-key]').forEach((input) => {
      const f = list.find((x) => x.key === /** @type {HTMLElement} */ (input).dataset.expKey);
      if (f) input.addEventListener('change', () => save(f, /** @type {HTMLInputElement} */ (input).checked));
    });
    if (refocus) /** @type {HTMLElement | null} */ (el.querySelector(`[data-testid="${refocus}"]`))?.focus({ preventScroll: true });
  }

  async function save(/** @type {Feature} */ f, /** @type {boolean} */ value) {
    if (pending) { paint(); return; } // one change at a time: the press is undone
    pending = { key: f.key, value };
    refused = null;
    const heard = changes;
    paint();
    try {
      const next = await api.setSettings({ [f.key]: value });
      // a settings:changed heard meanwhile is newer than this answer, or the same: state.settings already holds it
      if (next && typeof next === 'object' && heard === changes) state.settings = next;
    } catch (e) {
      refused = { key: f.key, message: errMsg(e) };
    }
    pending = null;
    paint();
    window.SettingsAccountsV2?.apply(); // Agents & CLIs follows the flag in this window, with no restart
    readExclusive();
  }

  // When the exclusive use's end passes, accounts:list is read again (the service sends no accounts:changed then)
  function arm() {
    const until = exclusive?.until ?? '';
    if (until === armedFor) return;
    if (timer) clearTimeout(timer);
    timer = null;
    armedFor = until;
    if (!until) return;
    const delay = Math.min(MAX_DELAY, Math.max(0, Date.parse(until) - Date.now()) + AFTER_END_MS);
    timer = setTimeout(() => { timer = null; armedFor = ''; readExclusive(); }, delay);
  }

  /** @param {{ until?: string | null } | null} now */
  function setExclusive(now) {
    const was = !!exclusive;
    exclusive = now;
    arm();
    if (was !== !!now) paint();
  }

  // Exclusive use, from accounts:list: only asked with Accounts v2 on (off, no accounts channel is called)
  async function readExclusive() {
    readWithV2 = v2On();
    if (!readWithV2) {
      asked++;
      setExclusive(null);
      return;
    }
    const mine = ++asked;
    /** @type {any} */
    let answer = null;
    try { answer = await api.listAccounts(); } catch { return; }
    if (mine !== asked || !answer?.ok) return;
    setExclusive(answer.exclusiveUse || null);
  }

  function render() {
    paint();
    readExclusive();
  }

  // Settings changed: the group is drawn again, but accounts:list is read again only when Accounts v2 itself turned on
  // or off (another setting, a strategy flag or the cost unit, says nothing new about the exclusive use, #925)
  function settingsChanged() {
    changes++;
    paint();
    if (v2On() !== readWithV2) readExclusive();
  }

  function start() {
    // interface-language.js has put the new settings in state.settings
    api.onSettingsChanged?.(settingsChanged);
    api.onAccountsChanged?.(() => readExclusive());
    render();
  }

  window.SettingsExperimental = { render };
  // Settings' markup is also drawn without the frame, which then starts nothing
  window.PageBoot?.register('runs', start, { layer: 4, name: 'settings experimental' });
})();
