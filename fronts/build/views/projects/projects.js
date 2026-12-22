/* global api */
// Projects (#354: back in the menu, Code & Build before Backlog; it was a page of Settings since
// #254): the project cards with Open folder and New project in the header. A card is the way into its
// project (owner, 2026-12-03): a click, Enter or Space opens the project's page (views/project/), where Start
// workflow, Open folder, the Settings and Remove project live; the card holds no button of its own but the two
// that answer its state (Continue, Sync with the original). It shows the platform's mark (GitHub, GitLab, else
// git or a folder), the repository as owner/name, the description, and chips read once per project
// (api.projectInputHints: the kind the files say, the languages, the default branch; data-testid="project-chips"). #643, #607: New project (the header
// and the empty state, data-testid="projects-empty") opens the project import (window.ProjectImport,
// project-import.js). #741: one editor for a project: creating is the import only, editing is the project
// page's Settings (data-testid="project-settings", project-settings.js); the old New / Edit project dialog is
// gone. A card whose onboarding was closed before Finish reads "Onboarding not
// finished" (data-testid="project-onboarding-unfinished") with Continue (data-act="continue"): the import
// on that project's saved screen. #607: an active project that never went through the import's questions (none, or
// finished in the old dialog) offers them once (data-testid="project-questions"), filled in with what it has; left half way
// through them, the same button goes on at the question it was on. #742: Remove (project-remove.js) is asked from the project's Settings › Advanced. showProjects opens the screen, offered as an action (actions.js) to the kit and the
// other fronts; a card's click asks the openProject action (the project's page, when its front is shipped).
// #197: a fork's card says how far it is behind the original, with Sync with the original (upstreamLine).
// Registers itself with registerView (view-registry.js); uses app.js globals ($, esc, state, api, openDrawer).

const onboardingUnfinished = (p) => p.onboarding?.finished === false;
// #607: a project from before the import's questions: no onboarding on its record, or one finished in the old dialog
// (the engine's finish keeps its last step, `review`) or half way through the questions (saveWizard keeps `finished`,
// and its picks say `today`), the end included until Activate marks them `answered` (project-import-summary.js);
// a new import finished on the end (`summary`, not `today`) answered them
const questionsOffered = (p) => {
  const o = p.onboarding;
  if (p.error || p.exists === false || p.active === false) return false;
  if (!o) return true;
  return o.finished === true && !o.picks?.answered && (o.step !== 'summary' || o.picks?.today === true);
};

// #197: a fork's line (ForkSync.statusLine, packages/ui-kit/fork-sync.js), how far its base is behind (and ahead
// of) the original, from the upstream facts projects:list adds to a fork's record, with Sync with the original
// (data-act="sync-fork": the Start panel on sync-fork.yaml, with its mode), disabled with the reason when there
// is nothing to bring in or a run of the project is in progress. A project that is not a fork shows nothing.
const upstreamLine = (p) => window.ForkSync.statusLine(p, { button: 'data-act="sync-fork"' });

async function refreshProjects() {
  state.projects = await api.listProjects();
  window.LastState?.save('projects', state.projects);
  window.CurrentProject.refresh();
  renderProjects();
}

// the platform's mark, a git repository's or a folder's: kit icons (#503)
const MARKS = {
  folder: 'folder',
  git: 'branch',
  github: 'mark-github',
  gitlab: 'mark-gitlab',
};
const platformOf = (p) => {
  const found = window.Platforms?.projectPlatform?.(p) || null;
  if (found?.id && MARKS[found.id]) return { id: found.id, label: found.label || found.name || found.id };
  return p.repo || p.isGit ? { id: 'git', label: t('projects.git') } : { id: 'folder', label: t('projects.folder') };
};
// owner/name of the repository (its host too when it is neither GitHub's nor GitLab's), else the URL as written
const repoShort = (p) => {
  const at = window.Platforms?.parseRepoUrl?.(p.repo);
  if (!at?.path) return String(p.repo || '');
  return /(^|\.)(github|gitlab)\.com$/.test(at.host || '') ? at.path : `${at.host}/${at.path}`;
};

// what the folder says, read once per project and kept while the app is open: { kind, language, defaultBranch }
const facts = new Map();
const LANGUAGES = { js: 'JavaScript', ts: 'TypeScript', rust: 'Rust', go: 'Go', python: 'Python', java: 'Java', ruby: 'Ruby', php: 'PHP', csharp: 'C#', kotlin: 'Kotlin', swift: 'Swift' };
// "js,go" as "JavaScript, Go"
const languageNames = (codes) => String(codes || '').split(',').filter(Boolean).map((l) => LANGUAGES[l] || l).join(', ');
function chipsHtml(p) {
  const f = facts.get(p.id) || {};
  const kind = p.kind || f.kind;
  const kindKey = kind ? `onboarding.tile_kind_${String(kind).replace(/-/g, '_')}` : '';
  const kindText = kindKey && t(kindKey) !== kindKey ? t(kindKey) : '';
  const chips = [
    kindText ? `<span class="badge pj-chip" data-chip="kind">${esc(kindText)}</span>` : '',
    ...String(f.language || '').split(',').filter(Boolean).map((l) => `<span class="badge pj-chip" data-chip="language">${esc(LANGUAGES[l] || l)}</span>`),
    p.fork ? `<span class="badge pj-chip" data-chip="fork">${esc(t('projects.chip_fork'))}</span>` : '',
    f.defaultBranch ? `<span class="badge pj-chip mono" data-chip="branch" title="${esc(t('projects.chip_branch'))}">${esc(f.defaultBranch)}</span>` : '',
  ].filter(Boolean);
  return chips.join('');
}
async function readFacts() {
  if (typeof api.projectInputHints !== 'function') return;
  for (const p of state.projects.filter((x) => !facts.has(x.id) && x.exists)) {
    facts.set(p.id, {});
    try {
      const h = (await api.projectInputHints(p.id)) || {};
      facts.set(p.id, { kind: h.detectedKind || null, language: h.language || null, defaultBranch: h.defaultBranch || null });
    } catch { /* an unreadable folder has no chips */ }
    const box = [...document.querySelectorAll('[data-testid="project-chips"]')].find((el) => el.dataset.id === p.id);
    if (box) box.innerHTML = chipsHtml(p);
  }
}

// Draws the cards from state.projects; the import (project-import.js, project-import-tray.js) asks for it when it changes the
// list while the screen is open (a project it created, its onboarding closed or finished)
function renderProjects() {
  const box = $('#projects-list');
  if (!box) return;
  if (!state.projects.length) {
    box.innerHTML = `<div class="empty-state" data-testid="projects-empty"><b>${t('projects.no_projects_yet')}</b><p class="muted">${t('projects.create_a_project_that_points_to')}</p><button class="btn primary" id="empty-new-project">${t('projects.new_project')}</button></div>`;
    $('#empty-new-project').onclick = () => window.ProjectImport.open();
    return;
  }
  box.innerHTML = state.projects.map((p) => {
    const platform = platformOf(p);
    return `
    <div class="card clickable pj-card" role="link" tabindex="0" data-testid="project-card" data-id="${esc(p.id)}" title="${t('projects.open_this_project_its_runs_conflict')}">
      <div class="card-head">
        <span class="card-icon" title="${esc(platform.label)}" data-platform="${esc(platform.id)}">${window.Icons.icon(MARKS[platform.id])}</span>
        <div class="pj-card-id">
          <b class="card-title">${esc(p.name)}</b>
          <span class="pj-card-repo mono muted${p.repo ? '' : ' pj-card-local'}" title="${esc(p.repo || '')}">${p.repo ? esc(repoShort(p)) : t('projects.local_only')}</span>
        </div>
        ${p.error ? `<span class="badge warn">${t('projects.error')}</span>` : ''}
        <span class="pj-card-go" aria-hidden="true">${window.Icons.icon('chevron-right')}</span>
      </div>
      ${p.description ? `<p class="muted small clamp pj-card-desc">${esc(p.description)}</p>` : ''}
      ${onboardingUnfinished(p) ? `<div class="row"><span class="badge warn" data-testid="project-onboarding-unfinished">${t('projects.onboarding_not_finished')}</span><button class="btn sm" data-act="continue">${t('projects.continue_onboarding')}</button></div>` : ''}
      ${questionsOffered(p) ? `<div class="row"><button type="button" class="btn sm ghost" data-act="questions" data-testid="project-questions">${esc(t('project_import.questions_button'))}</button></div>` : ''}
      ${upstreamLine(p)}
      <div class="pj-card-foot">
        <div class="pj-card-chips" data-testid="project-chips" data-id="${esc(p.id)}">${chipsHtml(p)}</div>
        <div class="pj-card-folder mono small ${p.exists ? 'muted' : 'warn-text'}" title="${esc(p.folder || '')}"><bdi>${esc(p.folder || '—')}${p.exists ? '' : t('projects.not_found')}</bdi></div>
      </div>
    </div>`;
  }).join('');
  readFacts();
}

// One delegated listener for the cards (they are drawn again on each refresh): its buttons act, a
// click elsewhere on a card (or Enter / Space on it) opens the project's page
async function onProjectsClick(e) {
  const act = e.target.closest('[data-act]');
  const card = e.target.closest('[data-testid="project-card"]') || act?.closest('[data-testid="project-card"]');
  const p = card && state.projects.find((x) => x.id === card.dataset.id);
  if (!p) return;
  if (!act) {
    if (!e.target.closest('button, a, input')) window.Actions.call('openProject', p.id);
    return;
  }
  if (act.dataset.act === 'sync-fork' && !window.ForkSync.blockReason(p) && (await window.ForkSync.confirmRoadmap(p))) openDrawer({ project: p.id, workflow: 'sync-fork.yaml' });
  if (act.dataset.act === 'continue') window.ProjectImport.open({ projectId: p.id });
  // left on a question (a step that is not one of the old dialog's): the import goes on there, with its answers
  if (act.dataset.act === 'questions') window.ProjectImport.open({ projectId: p.id, questions: !p.onboarding || window.OnboardingModel.CLASSIC_STEPS.includes(p.onboarding.step) });
}
function onProjectsKey(e) {
  if ((e.key !== 'Enter' && e.key !== ' ') || e.target?.dataset?.testid !== 'project-card') return;
  e.preventDefault?.();
  window.Actions.call('openProject', e.target.dataset.id);
}

// The Projects screen: where the links to the projects lead (a project's page, a Run App copy)
function showProjects() {
  showView('projects');
}
window.Actions.register('showProjects', showProjects);
window.ProjectsView = {
  languageNames,
  refresh: refreshProjects,
  render: renderProjects,
};

registerView({
  id: 'projects',
  nav: { label: 'Projects', area: 'projects', title: 'Your projects: each one\'s runs, conflict map, architecture and refactors', icon: window.Icons.icon('folder') },
  markup: () => `
      <section id="view-projects" class="view hidden" data-testid="projects-screen">
        <div class="page-head">
          <div>
            <h1>${t('projects.projects')}</h1>
            <p class="muted small">${t('projects.each_project_points_to_a_local')} <span id="projects-dir" class="mono"></span></p>
          </div>
          <div class="row">
            <button id="btn-projects-folder" class="btn ghost nowrap" type="button">${t('projects.open_folder')}</button>
            <button id="btn-new-project" class="btn primary nowrap" type="button">${t('projects.new_project')}</button>
          </div>
        </div>
        <div id="projects-list" class="card-grid"></div>
      </section>`,
  mount() {
    $('#projects-list').onclick = onProjectsClick;
    $('#projects-list').onkeydown = onProjectsKey;
    $('#btn-new-project').onclick = () => window.ProjectImport.open();
    $('#btn-projects-folder').onclick = () => api.openPath(state.ws.projects);
    // #197: a background fetch of `upstream` moved a fork's counts: the open screen lists again
    api.onProjectsChanged?.(() => { if (!$('#view-projects')?.classList.contains('hidden')) refreshProjects(); });
  },
  show: refreshProjects,
});
