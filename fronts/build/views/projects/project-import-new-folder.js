/* global t */
// @ts-check
// A new empty project's folder (#99): its repository goes to <workspace>/repos/<name>, like an import's (its record stays in
// projects/). window.ProjectImportNewFolder({ cur }) gives the import, over its state (`cur()`: projectId, model, taken,
// takenFolders, refusedFolder):
// - name() / path(): the folder it really gets (#108: <slug>-2… when a project holds the slug; a project made keeps its
//   id), and its path as shown; a project made before shows its record's folder, never one rebuilt from the slug;
// - remember(list): the listed projects' ids and folders (api.listProjects at open), by id too (recordFolders);
// - taken() / takenText(): the folder already holds an imported project's clone (a listed project's folder
//   …/repos/<name>), or the engine refused it;
// - refused(message): true when a create error is the engine's refusal of that folder (it is remembered).
// Uses app.js's t and window.OnboardingModel.

(function () {
  /** @param {string} folder @param {string} name */
  const endsInRepos = (folder, name) => String(folder || '').replace(/\\/g, '/').toLowerCase().endsWith(`/repos/${name}`.toLowerCase());

  /** @param {{ cur: () => any }} deps */
  window.ProjectImportNewFolder = function ({ cur }) {
    const M = window.OnboardingModel;
    const name = () => cur().projectId || M.newProjectFolderName(cur().model.name, cur().taken);
    // a resumed project shows its record's folder (a pre-#99 one is in projects/), never one rebuilt from the slug
    const recorded = () => (cur().projectId && cur().recordFolders?.[cur().projectId]) || '';
    const path = () => recorded() || `<workspace>/repos/${name()}`; // i18n-ignore
    /** @param {Array<{ id: string, folder?: string }>} list */
    function remember(list) {
      cur().taken = list.map((p) => p.id);
      cur().takenFolders = list.map((p) => p.folder).filter(Boolean);
      cur().recordFolders = Object.fromEntries(list.filter((p) => p.folder).map((p) => [p.id, p.folder]));
    }
    function taken() {
      const c = cur();
      if (!c || c.projectId || c.model.source !== 'new' || !c.model.name.trim()) return false;
      return c.refusedFolder === name() || (c.takenFolders || []).some((/** @type {string} */ f) => endsInRepos(f, name()));
    }
    const takenText = () => (taken() ? t('onboarding.new_folder_taken', { folder: path() }) : '');
    /** @param {string} message */
    function refused(message) {
      if (!cur() || !endsInRepos(String(message).split(' is not empty')[0], name())) return false;
      cur().refusedFolder = name();
      return true;
    }
    return { name, path, refused, remember, taken, takenText };
  };
})();
