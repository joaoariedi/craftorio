// The app's project (#254): one project for every screen, chosen in the header's selector
// (#header-project) or above the navigation (#622, #project-selector and its
// listbox), and remembered. The Backlog, the Roadmap, Analytics and the Product Owner read
// it (window.CurrentProject.get()); choosing another opens the current screen again for it. The
// default is the last one chosen, else the last a run used (settings.lastProject), else the first
// with a repository. "New project…" opens the project import (#741: openProjectWizard, project-import.js).
// Uses app.js globals at call time (esc, state, showView).
// Browser: window.CurrentProject; Node: module.exports (pickDefault, for a test).
(function (root) {
  const t = (...a) => (typeof module === 'object' && module.exports ? require('@craftorio/shared/i18n') : root.I18n)?.t(...a) ?? a[0];
  const KEY = 'craftorio.currentProject';
  const NEW = '__new__';

  /** The project to show: `lastId` when it still exists, else the first with a repository, else the first; null with no project. */
  function pickDefault(projects, lastId) {
    if (projects.some((p) => p.id === lastId)) return lastId;
    return (projects.find((p) => p.repo) || projects[0])?.id || null;
  }
  if (typeof module === 'object' && module.exports) { module.exports = { pickDefault }; return; }

  const select = () => document.querySelector('#header-project');
  let projects = [];
  let current = null;
  try { current = localStorage.getItem(KEY) || null; } catch { /* storage unavailable */ }

  function render() {
    const sel = select();
    sel.innerHTML = `${projects.length
      ? projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')
      : `<option value="">${t('current_project.no_project')}</option>`}<option value="${NEW}">${t('current_project.new_project')}</option>`;
    sel.value = current || '';
    renderPicker();
  }

  // #622 the same choice above all areas: a button naming the project
  // ("Project: <name>. Change project") that opens a listbox of the projects
  const picker = () => document.querySelector('#project-selector');
  const listbox = () => document.querySelector('#project-listbox');
  function renderPicker() {
    const btn = picker();
    const name = projects.find((p) => p.id === current)?.name || t('current_project.no_project');
    btn.setAttribute('aria-label', t('nav.project_selector', { name }));
    btn.setAttribute('title', name);
    const label = btn.querySelector('.project-selector-name');
    if (label) label.textContent = name;
    const focused = listbox().contains(document.activeElement);
    const focusedId = focused && document.activeElement.dataset.project;
    listbox().innerHTML = projects.map((p) => {
      const chosen = p.id === current;
      return `<div class="project-option" role="option" tabindex="${chosen ? 0 : -1}"
        data-project="${esc(p.id)}" aria-selected="${chosen}" title="${esc(p.name)}">
        ${root.Icons.icon('folder')}<span>${esc(p.name)}</span>${chosen ? root.Icons.icon('check') : ''}</div>`;
    }).join('');
    if (focused) focusProject(focusedId);
  }
  const panel = document.querySelector('#nav-project-panel');
  const add = document.querySelector('#nav-project-add');
  const close = document.querySelector('#nav-project-close');
  const all = document.querySelector('#nav-projects-link');
  function focusProject(id) {
    const options = [...listbox().querySelectorAll('[role="option"]')];
    const target = options.find(option => option.dataset.project === id)
      || options.find(option => option.getAttribute('aria-selected') === 'true') || options[0];
    for (const option of options) option.tabIndex = option === target ? 0 : -1;
    (target || (!add.hidden ? add : close)).focus({ preventScroll: true });
  }
  function openPicker(open) {
    picker().setAttribute('aria-expanded', String(open));
    panel.classList.toggle('hidden', !open);
    if (!open) return;
    add.hidden = !root.Actions?.has('openProjectWizard');
    all.hidden = !viewAvailable('projects');
    focusProject(current);
  }
  function dismiss() {
    openPicker(false);
    picker().focus({ preventScroll: true });
  }
  picker().onclick = () => openPicker(panel.classList.contains('hidden'));
  close.onclick = dismiss;
  all.onclick = () => {
    dismiss();
    showView('projects');
  };
  add.onclick = () => {
    dismiss();
    root.Actions.call('openProjectWizard');
  };
  listbox().onclick = (e) => {
    const option = e.target.closest('[data-project]');
    if (!option) return;
    dismiss();
    set(option.dataset.project);
  };
  listbox().onkeydown = (e) => {
    const options = [...listbox().querySelectorAll('[role="option"]')];
    const at = options.indexOf(document.activeElement);
    if (at < 0) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      options[at].click();
      return;
    }
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: options.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    focusProject(options[(next + options.length) % options.length].dataset.project);
  };
  panel.onkeydown = (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    dismiss();
  };
  function closeOutside(e) {
    if (!panel.classList.contains('hidden') && !panel.parentElement?.contains(e.target)) openPicker(false);
  }
  document.addEventListener('click', closeOutside, true);
  document.addEventListener('focusin', closeOutside);

  // The projects changed (the app started, one was created or removed): the choice stays while it exists.
  // `recalled` (#657): the last window's list, shown until the engine's arrives: no count is read for it, as a
  // project may have changed since (its repository, so its platform's words)
  let listed = false;
  function refresh(list = state.projects, { recalled = false } = {}) {
    const before = current;
    const known = listed && projects.length > 0;
    projects = list || [];
    current = pickDefault(projects, projects.some((p) => p.id === current) ? current : state.settings?.lastProject);
    render();
    if (recalled) return current;
    listed = true;
    // #794: the sidebar's count follows the project: the first list (the app's start, a screen
    // opened before it) and a choice moved by a project created or removed
    if (current !== before || !known) {
      window.refreshWorkflowsAcceptance?.();
      window.PullsView?.refreshCount?.(); // #812: the PRs entry's count follows the project too
      window.paintProjectNav?.(); // #985: and Security's and Reports' (a removed project's counts go)
    }
    return current;
  }

  // redraw: false when the caller opens a screen right after (a notification's click)
  function set(id, { redraw = true } = {}) {
    if (!id || id === current) return;
    current = id;
    try { localStorage.setItem(KEY, id); } catch { /* storage unavailable */ }
    render();
    window.refreshWorkflowsAcceptance?.(); // #794: the sidebar's count follows the project
    window.PullsView?.refreshCount?.(); // #812: the PRs entry's count too
    if (redraw) showView(state.view);
  }

  select().onchange = (e) => {
    if (e.target.value !== NEW) { set(e.target.value); return; }
    // the selector keeps the current project; the new one is chosen once it is created
    render();
    window.Actions.call('openProjectWizard'); // #741: creating a project is the import only
  };

  // #671 the header's project, also before the app's start has listed the projects (a screen opened
  // first, a seeded screenshot): the list read once, then the same choice as refresh()
  async function resolve() {
    if (current && projects.length) return current;
    try {
      const list = await api.listProjects();
      if (!state.projects?.length) state.projects = list;
      return refresh(list);
    } catch { return current; }
  }

  root.CurrentProject = { get: () => current, refresh, resolve, set };
})(typeof window !== 'undefined' ? window : globalThis);
