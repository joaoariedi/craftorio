// @ts-check
// Settings › Agents and accounts (#928): the banner of exclusive use, at the top of the Accounts and the Distribution tabs, and
// its end. It says the account, the end in the workspace's time zone ("no end" without one) and the strategy suspended
// meanwhile, and offers Return to distribution; the row of the account offers End (settings-accounts-v2.js). Both end it on
// the list on screen (accounts:endExclusiveUse) and give the same result.
// - One end at a time: a second click while the first is saved sends nothing. The list is read again after any answer, and
//   a refusal (stale-revision too) is said in the banner, which stays.
// - The end comes from the service only: when `until` passes the page reads accounts:list again and draws what it says; it
//   never ends exclusive use from its own clock. Another window's start or end arrives with accounts:changed.
// - The reason of the lock has an id per tab (reasonId): Distribution's controls point at it with aria-describedby.
// window.SettingsAccountsExclusiveBanner:
//   html(list, where)        the banner of the tab `where` (accounts | distribution), '' without exclusive use
//   reasonId(where)          the id of the banner's reason in that tab
//   onClick(testid)          a click on Return to distribution or on a row's End
//   paint(list)              the page was drawn: arms the read of the list at the end
// data-testid: accounts-v2-exclusive-banner with -end (Return to distribution) and -refusal; accounts-v2-row-end-exclusive
// (with data-account-id) is drawn by settings-accounts-v2.js.
(function () {
  /** @typedef {{ accountId: string, since: string, until: string | null }} Exclusive */
  /** @typedef {{ revision: number, exclusiveUse: Exclusive | null, distribution?: { strategy: string, strategyInForce: string }, accounts: { id: string, name: string }[] }} List */

  const MAX_DELAY = 2 ** 31 - 1; // a timer longer than this runs at once
  const AFTER_END_MS = 1000; // the service's clock may be a little behind

  const text = (/** @type {string} */ key, /** @type {Record<string, any>} */ params = {}) => t(`settings.accounts_v2.${key}`, params);
  const say = (/** @type {string} */ key, /** @type {Record<string, any>} */ params = {}) => esc(text(key, params));
  const page = () => window.SettingsAccountsV2;

  let busy = false;
  let refusal = '';
  let refusalRoot = /** @type {unknown} */ (null);
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  let armedFor = ''; // the end the timer waits for

  const reasonId = (/** @type {string} */ where) => `acv2-exclusive-reason-${where}`;

  // the strategy suspended meanwhile, named as the Distribution tab names it
  const strategyOf = (/** @type {List} */ list) => window.SettingsAccountsDistribution.strategyName(list);

  function html(/** @type {List | null} */ list, /** @type {string} */ where) {
    const exclusive = list?.exclusiveUse;
    if (!list || !exclusive) return '';
    if (refusal && refusalRoot !== state.ws?.root) refusal = '';
    const name = list.accounts.find((a) => a.id === exclusive.accountId)?.name ?? text('dist.next.removed');
    const strategy = strategyOf(list);
    const reason = exclusive.until
      ? say('exclusive.banner.until', { time: page().momentOf(exclusive.until), zone: TimeZone.current(), strategy })
      : say('exclusive.banner.no_end', { strategy });
    return `<div class="page-alerts"><div class="alert alert-info acv2-exclusive-banner" role="region" aria-labelledby="acv2-exclusive-title-${where}" data-testid="accounts-v2-exclusive-banner">
        <span class="alert-icon" aria-hidden="true">${window.Icons.icon('lock')}</span>
        <div class="alert-body">
          <b class="alert-title text-cut" id="acv2-exclusive-title-${where}" title="${esc(name)}">${say('exclusive.banner.title', { name })}</b>
          <span id="${reasonId(where)}">${reason}</span>
          ${refusal ? `<span class="error" role="alert" data-testid="accounts-v2-exclusive-banner-refusal">${esc(refusal)}</span>` : ''}
        </div>
        <div class="alert-actions"><button type="button" class="btn sm btn-icon" data-testid="accounts-v2-exclusive-banner-end"${busy ? ' aria-disabled="true"' : ''}>${window.Icons.icon('refresh')}${say('exclusive.banner.return')}</button></div>
      </div></div>`;
  }

  async function end() {
    /** @type {List | null} */
    const list = page().list();
    if (busy || !list?.exclusiveUse) return;
    busy = true;
    refusal = '';
    page().apply();
    let answer;
    try { answer = await api.endExclusiveUse(list.revision); } catch (e) { answer = { ok: false, message: errMsg(e) }; }
    await page().readList(); // a refusal too: an old list is the reason of `stale-revision`
    busy = false;
    if (!answer?.ok) {
      refusal = window.SettingsAccountsActions.whyNot({ reason: answer?.reason, reasons: answer?.reasons ?? [], message: answer?.message }).join(' ');
      refusalRoot = state.ws?.root;
    }
    page().apply();
  }

  function onClick(/** @type {string | undefined} */ testid) {
    if (testid === 'accounts-v2-exclusive-banner-end' || testid === 'accounts-v2-row-end-exclusive') end();
  }

  // When the end passes, the list is read again: what it says is drawn, whatever the clock says
  function paint(/** @type {List | null} */ list) {
    const until = list?.exclusiveUse?.until ?? '';
    if (!list?.exclusiveUse) refusal = '';
    if (until === armedFor) return;
    if (timer) clearTimeout(timer);
    timer = null;
    armedFor = until;
    if (!until) return;
    const delay = Math.min(MAX_DELAY, Math.max(0, Date.parse(until) - Date.now()) + AFTER_END_MS);
    timer = setTimeout(() => { timer = null; page().refresh(); }, delay);
  }

  window.SettingsAccountsExclusiveBanner = {
    html,
    onClick,
    paint,
    reasonId,
  };
})();
