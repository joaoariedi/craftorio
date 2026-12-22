/* global api */
// Notification center (#76): the workspace's run and system notices, opened from the Oracle's Updates.
// The count follows notifications:changed. Opening a notice marks it read and opens its destination.
// The desktop notification click shares the same destination handler. Uses app.js globals.
// #417: one item per run (the engine updates it with the run's final state); each item shows its issue's key as
// the Backlog does (L-1, notification-issue-key) and where a click leads (notification-destination).
// #776: a notice with its catalog keys (target.text) is said in the interface language (noticeText).

const notificationCenter = { open: false, unread: 0, trigger: null };

// kept for the screens that call it (Inbox, Discovery): the rule is app.js's fmtRelative
const ncAgo = (iso) => fmtRelative(iso);

function renderNotificationCount(unread) {
  notificationCenter.unread = unread || 0;
  const badge = $('#nav-notifications-count');
  badge.textContent = notificationCenter.unread > 99 ? '99+' : String(notificationCenter.unread);
  badge.classList.toggle('hidden', !notificationCenter.unread);
  $('#nav-notifications').title = notificationCenter.unread ? t('notification_center.unread_notifications', { count: notificationCenter.unread }) : t('notification_center.notifications');
  window.dispatchEvent(new CustomEvent('nav-oracle-refresh'));
}

// #776: a notice that carries its catalog keys (target.text, notifications.js) is said in the interface language of now,
// whatever the engine's language was when it was written; another one as it was written
function noticeText(n, part) {
  const k = n?.target?.text?.[part];
  if (!k?.key) return n?.[part] || '';
  const said = t(k.key, k.params || {});
  return said === k.key ? n[part] || '' : said;
}

async function renderNotificationPanel() {
  const list = $('#nc-list');
  try {
    const { items, unread } = await api.listNotifications(100);
    renderNotificationCount(unread);
    list.innerHTML = items.length ? items.map((n) => `
      <button type="button" class="nc-item${n.readAt ? '' : ' unread'}" data-id="${n.id}" data-testid="notification-item">
        <span class="nc-dot" aria-hidden="true"></span>
        <span class="nc-text">
          <b>${esc(noticeText(n, 'title'))}</b>
          ${n.body ? `<span class="nc-body">${esc(noticeText(n, 'body'))}</span>` : ''}
          <span class="nc-meta muted small">${n.issue ? `<span class="nc-key" data-testid="notification-issue-key">${esc(n.issue)}</span> · ` : ''}${esc(ncAgo(n.createdAt))}${notificationDestination(n.target) ? ` · <span class="nc-dest" data-testid="notification-destination">${esc(notificationDestination(n.target))}</span>` : ''}</span>
        </span>
      </button>`).join('') : `<p class="muted small nc-empty">${t('notification_center.no_notifications_yet')}</p>`;
    const byId = new Map(items.map((n) => [String(n.id), n]));
    list.querySelectorAll('.nc-item').forEach((b) => (b.onclick = () => openNotification(byId.get(b.dataset.id))));
  } catch (e) {
    list.innerHTML = `<p class="error small nc-empty">${esc(e?.message || String(e))}</p>`;
  }
}

// Where a notification leads (desktop click, wired by app.js's initNotifications, or this center): its
// terminal, the project's Backlog (a push conflict; with the Product Owner's drawer open for its answer,
// #149), or its run; an Oracle's action under Night watch (#123) opens the Oracle. Moved from app.js (#443).
function openNotificationTarget(t) {
  if (t.terminalId) { window.SessionsView?.focusTerminal(t.terminalId); return; }
  if (t.openOracle) { window.OracleChat?.open(); return; }
  // a Night watch's morning summary (#172)
  if (t.view === 'nightwatch') { showView('nightwatch'); return; }
  // (a roadmap's notice opens the Roadmap screen, #254)
  if (t.view === 'backlog' || t.view === 'roadmap') {
    window.BacklogActions?.focusProject(t.projectId);
    showView(t.view);
    if (t.openPO) window.BacklogPO?.open();
    return;
  }
  // #741 a document's reminder opens the document on the Documents screen, not its run
  if (t.view === 'docs' && window.DocsActions) return window.DocsActions.openDoc(t.item, t.document, { runId: t.runId, projectId: t.projectId || null });
  if (t.runId) showRun(t.runId, { workflow: t.workflow });
}

// #417: where a notification leads, in words ("Open run", "Open Roadmap"), shown on its item: the same
// rules, in the same order, as openNotificationTarget; '' when it leads nowhere
function notificationDestination(target) {
  const tg = target || {};
  if (tg.terminalId) return t('notification_center.open_session');
  if (tg.openOracle) return t('notification_center.open_oracle');
  if (tg.view === 'nightwatch') return t('notification_center.open_night_watch');
  if (tg.view === 'roadmap') return t('notification_center.open_roadmap');
  if (tg.view === 'backlog') return t(tg.openPO ? 'notification_center.open_product_owner' : 'notification_center.open_backlog');
  if (tg.view === 'docs') return t('notification_center.open_document');
  if (tg.runId) return t('notification_center.open_run');
  return '';
}

async function openNotification(n) {
  if (!n) return;
  toggleNotificationCenter(false);
  window.OracleChat?.close();
  if (!n.readAt) api.markNotificationsRead([n.id]).then((r) => renderNotificationCount(r.unread)).catch(() => {});
  openNotificationTarget(n.target || {});
}

function toggleNotificationCenter(open = !notificationCenter.open) {
  notificationCenter.open = open;
  $('#notification-center').classList.toggle('hidden', !open);
  $('#nav-notifications').setAttribute('aria-expanded', String(open));
  notificationCenter.trigger?.setAttribute('aria-expanded', String(open));
  if (open) renderNotificationPanel();
}

function openOracleNotifications(trigger, host) {
  if (notificationCenter.open && notificationCenter.trigger === trigger) return toggleNotificationCenter(false);
  notificationCenter.trigger?.setAttribute('aria-expanded', 'false');
  notificationCenter.trigger = trigger;
  host.append($('#notification-center'));
  toggleNotificationCenter(true);
}

function initNotificationCenter() {
  $('#nav-notifications').onclick = (e) => { e.stopPropagation(); toggleNotificationCenter(); };
  $('#nc-read-all').onclick = async () => {
    const r = await api.markNotificationsRead([]);
    renderNotificationCount(r.unread);
    if (notificationCenter.open) renderNotificationPanel();
  };
  $('#nc-close').onclick = () => {
    toggleNotificationCenter(false);
    notificationCenter.trigger?.focus({ preventScroll: true });
  };
  document.addEventListener('click', (e) => {
    if (notificationCenter.open && !e.target.closest('#notification-center, [data-oracle-notifications]')) toggleNotificationCenter(false);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && notificationCenter.open) toggleNotificationCenter(false); });
  api.onNotificationsChange?.(({ unread }) => {
    renderNotificationCount(unread);
    if (notificationCenter.open) renderNotificationPanel();
  });
  // a desktop notification's click opens its run (app.js) and marks its row read here
  api.onNotificationClick?.((target) => {
    if (target?.notificationId) api.markNotificationsRead([target.notificationId]).then((r) => renderNotificationCount(r.unread)).catch(() => {});
  });
  api.listNotifications(1).then((r) => renderNotificationCount(r.unread)).catch(() => {});
}

initNotificationCenter();
document.querySelector('.header-right')?.insertAdjacentHTML('beforeend',
  `<span class="profile-placeholder" aria-hidden="true">${window.Icons.icon('user')}</span>`);
// #389: the shared dialog (dialog.js, a lower layer) closes this panel when a dialog opens
Actions.register('toggleNotificationCenter', toggleNotificationCenter);
Actions.register('openOracleNotifications', openOracleNotifications);


function mountSidebarOracle() {
  const sidebar = document.querySelector('nav.sidebar');
  const foot = document.querySelector('.nav-rail-foot');
  if (!sidebar || !foot || !window.OracleChat || !window.Robots) return;
  const mark = window.Robots.svg('oracle', 'idle', { visor: true });
  const node = document.createElement('div');
  node.className = 'nav-oracle-hub';
  node.innerHTML = `<button id="nav-oracle" type="button" class="nav-oracle-trigger" data-testid="sidebar-oracle">
    <span class="nav-oracle-avatar" aria-hidden="true">${mark}</span>
    <span data-i18n="nav.oracle_label">${t('nav.oracle_label')}</span>
    <span class="nav-oracle-total" id="nav-oracle-count"></span>${window.Icons.icon('chevron-right')}
  </button>`;
  sidebar.appendChild(node);
  const rail = document.createElement('button');
  rail.type = 'button';
  rail.className = 'rail-btn rail-oracle';
  rail.dataset.testid = 'rail-oracle';
  rail.innerHTML = `${mark}<strong></strong><span class="rail-label" data-i18n="nav.oracle_label">${t('nav.oracle_label')}</span>`;
  foot.insertBefore(rail, foot.querySelector('#rail-terminals, #rail-slot-terminals, #rail-settings, #rail-slot-settings'));
  const trigger = node.querySelector('button');
  trigger.onclick = rail.onclick = (e) => window.OracleChat.toggle(e.currentTarget);
  function paint() {
    const { count: oracleUnread, open } = window.OracleChat.indicator();
    const count = oracleUnread + notificationCenter.unread;
    for (const el of [trigger, rail]) {
      el.setAttribute('aria-expanded', String(open));
      el.querySelector('strong, .nav-oracle-total').textContent = count ? String(count) : '';
    }
  }
  window.addEventListener('nav-oracle-refresh', paint);
  window.addEventListener('navigation-view-shown', paint);
  paint();
}
document.addEventListener('DOMContentLoaded', mountSidebarOracle, { once: true });
