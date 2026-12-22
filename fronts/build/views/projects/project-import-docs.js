// @ts-check
// #304 where the documents live, saved by the import's end (project-import-summary.js).
// window.ProjectImportDocs({ cur, project }) gives the import, over its state (`cur()`: docs { where, project? }, manifest,
// model, projectId, workspaceProjects, today):
// - where(): the answer (local | project | repo), else what a project of today has, else the default: #475 "Local only" on
//   an import (never commit into a repository that is not Craftorio's unless asked), "This repository" for a project
//   Craftorio creates (model.source 'new');
// - declared(): the repository manifest's `docs` ({ repo, folder }) while the line is unanswered, else null: then nothing
//   is saved (the engine follows the manifest, docs-location.js);
// - candidates(): the workspace's other projects with a folder, never this one (id, repository, name), for another
//   repository; a repository Craftorio would have to create is not offered (it creates none, projects.js refuseNewDocsRepo);
// - patch(): the project's `docs` when it is activated ({ mode: 'local' } | { mode: 'repo', project } | the project's own,
//   explicit), null when nothing is to be saved (cleanDocs, packages/engine/domains/project/projects.js).

(function () {
  /** @param {unknown} u */
  const bare = (u) => String(u || '').trim().replace(/\.git$/, '').toLowerCase();

  /** @param {{ cur: () => any, project: () => any }} deps */
  window.ProjectImportDocs = function ({ cur, project }) {
    const saved = () => (cur().today ? project()?.docs?.mode || 'project' : null);
    // #475 the answer, else the default by where the project comes from (the saved choice always wins)
    const where = () => (cur().docs || {}).where || saved() || (cur().model.source === 'new' ? 'project' : 'local');
    // #308: only an explicit choice wins over the repository's manifest
    const declared = () => (!(cur().docs || {}).where && cur().manifest?.docs) || null;

    function candidates() {
      const c = cur();
      const repo = bare(c.model.repository);
      const name = String(c.model.name || '').trim().toLowerCase();
      return (c.workspaceProjects || []).filter((/** @type {any} */ p) => p.folder && p.id !== c.projectId
        && !(repo && bare(p.repo) === repo) && !(name && String(p.name || '').trim().toLowerCase() === name));
    }

    function patch() {
      const d = cur().docs || {};
      const w = where();
      if (declared() || (!d.where && saved())) return null;
      if (w === 'local') return { mode: 'local' };
      // clicked, not the creation's default: saved so it wins over a manifest that declares docs (#308, #475)
      // (explicit: cleanDocs keeps the default folder only with it, as project-settings.js saves it)
      if (d.where === 'project') return { mode: 'project', folder: 'docs/work', explicit: true };
      if (w === 'repo' && d.project) return { mode: 'repo', project: d.project };
      return null;
    }

    return { candidates, declared, patch, where };
  };
})();
