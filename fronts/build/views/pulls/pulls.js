/* global api */
// PRs / MRs screen (#812; Code & Build › PRs, "MRs" on GitLab): the view's shell. #231: the screen itself is the
// GitHub-like experience of pulls-preview.js (window.PullsPreview: the inbox grouped by next step, a PR's Details and
// Review, Merge / Merge ignoring protection / Close with the stack rule of the engine's mergeOptions), for everyone:
// no tab bar, no sample data. This file registers the view (its head: the heading, the inbox's filters in
// #pulls-tools, Refresh), draws PullsPreview into #pulls-preview when the view opens, and keeps the menu entry: it
// counts the Need-you entries (data-testid pulls-menu-count, removed at 0), read at the app's start, when the project
// changes (current-project.js) and every READ_EVERY (a failed read sooner, RETRY_EVERY), never in a tight loop; that
// read also reads the open screen again. The menu's label follows the project's platform (PrCard's request word).
// Registers itself with registerView (view-registry.js); uses app.js globals ($, t, esc, state, api, errMsg) and
// window.CurrentProject, window.Platforms, window.PullsPreview.
// #230: on a GitLab project the screen says merge request / MR (platformText: a catalog key's `_mr` twin).
// Browser: window.PullsView = { emptyText, menuLabel, needYouCount, platformOf, platformText, refreshCount }.

(() => {
  const READ_EVERY = 3 * 60 * 1000;
  const RETRY_EVERY = 30 * 1000;
  // seq: the latest read (a slow answer of a previous project never overwrites the current one's)
  const pv = { seq: 0, timer: null, answer: null };

  const platformOf = (id) => window.Platforms?.findPlatform(id) || window.Platforms?.PLATFORMS?.[0];
  // #812: the menu's word for the platform's requests: PRs (GitHub) / MRs (GitLab), from the adapter's request.short
  const menuLabel = (platformId) => t(`pulls.menu_${String(platformOf(platformId)?.request?.short || 'PR').toLowerCase()}s`);
  // #230: a text in the platform's words: the catalog key's twin named after the adapter's request.short (`<key>_mr`
  // says merge request / MR / GitLab), the key itself when the catalog has no twin (GitHub's words)
  const platformText = (key, params, platformId) => {
    const twin = `${key}_${String(platformOf(platformId)?.request?.short || '').toLowerCase()}`;
    const text = t(twin, params);
    return text === twin ? t(key, params) : text;
  };
  // #231: why the screen lists no PR (the old list's empty states): no project in the header, pulls:list's reason
  // (no_remote, no_cli: the platform's CLI named) or none open
  const emptyText = (reason, platformId) => (reason === 'no_project' ? t('pulls.no_project')
    : reason === 'no_remote' ? platformText('pulls.empty_no_remote', null, platformId)
      : reason === 'no_cli' ? t('pulls.empty_no_cli', { cli: platformOf(platformId)?.cli || '?' })
        : platformText('pulls.empty_none', null, platformId));
  // #812: the menu's count: the Need-you entries of every listed project
  const needYouCount = (answer) => (answer?.projects || []).reduce((n, p) => n + (p?.groups?.needYou?.length || 0), 0);

  const currentPlatform = () => {
    const id = window.CurrentProject?.get();
    const project = (state.projects || []).find((p) => p.id === id);
    return project ? window.Platforms?.projectPlatform?.(project)?.id : null;
  };

  // the Build menu's entry (#622): its label (Pull requests / Merge requests) and its count, a badge removed at 0
  // (its name then has no digit)
  function paintMenu(count) {
    const btn = document.querySelector('nav.sidebar .nav-item[data-view="pulls"]');
    if (!btn) return;
    const label = btn.querySelector('span');
    if (label && !label.classList?.contains('nav-badge')) label.textContent = platformText('pulls_preview.list_label', null, currentPlatform());
    btn.querySelector('[data-testid="pulls-menu-count"]')?.remove();
    if (count > 0) btn.insertAdjacentHTML('beforeend', `<span class="nav-badge pulls-menu-count" data-testid="pulls-menu-count" title="${esc(platformText('pulls.count_title', null, currentPlatform()))}">${count}</span>`);
  }

  // the next read, one timer at a time; looked up at the time of use (setTimeout is the page's)
  function arm(ms) {
    if (pv.timer) clearTimeout(pv.timer);
    pv.timer = setTimeout(() => { pv.timer = null; read(); }, ms);
  }

  // reads the header's project: the menu's count, and (`screen`) the screen again when it is open
  async function read(screen = true) {
    const projectId = window.CurrentProject?.get();
    const mine = ++pv.seq;
    let answer = null;
    let failed = null;
    try {
      answer = projectId ? await api.listPullRequests(projectId) : { projects: [] };
    } catch (e) { failed = errMsg(e); }
    if (mine !== pv.seq) return;
    pv.answer = answer;
    if (answer) paintMenu(needYouCount(answer));
    if (screen && state.view === 'pulls') window.PullsPreview?.reload();
    arm(failed || (answer?.projects || []).some((p) => p.error) ? RETRY_EVERY : READ_EVERY);
  }

  // `screen` false: the menu's count only (the screen read itself, after a Merge / Close)
  const refreshCount = (screen = true) => { read(screen); };

  // #231: the new screen into its box, its filters into the head's tools → whether it started reading the list
  const drawScreen = () => window.PullsPreview?.render($('#pulls-preview'), $('#pulls-tools'));

  registerView({
    id: 'pulls',
    nav: { label: 'PRs', area: 'build', title: 'Every open pull request of the project, by what it needs from you', icon: window.Icons.icon('pull-request') },
    markup: () => `
      <section id="view-pulls" class="view hidden" data-testid="pulls-screen">
        <div class="page-head pulls-head">
          <h1 id="pulls-heading" title="${t('nav.pulls.title')}">${t('nav.pulls')}</h1>
          <div id="pulls-tools" class="pulls-tools"></div>
          <button type="button" id="pulls-refresh" class="btn sm ghost" data-testid="pulls-refresh">${t('pulls.refresh')}</button>
        </div>
        <div id="pulls-preview" class="pulls-pp-box" data-testid="pulls-preview"></div>
      </section>`,
    mount() {
      // a language change repaints the menu with nav.pulls ("PRs", view-registry.js relabelNav): MRs and the count
      // come back right after it (I18n.notify runs once the menu is relabelled); the open screen is drawn again
      window.I18n?.onChange?.(() => { paintMenu(needYouCount(pv.answer)); if (state.view === 'pulls') drawScreen(); });
      $('#pulls-refresh').addEventListener('click', () => read());
    },
    show() {
      // #230: the heading and its tooltip in the project's platform's words
      const platform = currentPlatform();
      const heading = $('#pulls-heading');
      if (heading) { heading.textContent = menuLabel(platform); heading.title = platformText('nav.pulls.title', null, platform); }
      // #231: a screen drawn from what it read before is read again (a merge made on the run's card since)
      if (!drawScreen()) window.PullsPreview?.reload();
      return read(false);
    },
  });

  window.PullsView = {
    emptyText,
    menuLabel,
    needYouCount,
    platformOf,
    platformText,
    refreshCount,
  };
})();
