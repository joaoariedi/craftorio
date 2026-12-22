/* global api, $, esc, t, state, errMsg, showToast, runAppCommandHtml */
// #741: the one place to edit a project, on its page's Settings tab (project.js, #project-settings-box).
// #267: a page of six sections (data-testid="project-settings"), listed on the left (project-settings-menu, items
// project-settings-nav-<id> (e.g. project-settings-nav-advanced) with their summary project-settings-summary-<id>, the open one aria-current="page"; pills
// on top at a narrow width, project-settings.css) beside the open section (project-settings-content,
// project-settings-section-<id>), every section drawn, the others hidden:
// - How it works (#608, the first and the one shown when none is asked for): the import's choices, a row each, changed
//   with the import's cards (project-settings-how.js); it reads and writes this page's draft and fields, so a value
//   changed there or in another section is the same one;
// - Workflows (#291): the table per issue type first (project-settings-types.js: settings-type-table, its draft
//   cur.types saved with the page's Save as the kinds' workflowKinds entries), the Feature / Fix rows below inside the feat / fix rows' mode
//   cells, Release and CI under the table;
//   a row per kind (settings-workflow-row-<kind>: feature, fix, release, ci) with the new-project wizard's
//   tiles (WorkflowTiles, packages/ui-kit/workflow-tiles.js, over OnboardingModel.variantChoicesOf: settings-workflow-tile,
//   aria-pressed; #316 the wizard's label sets too, OnboardingModel.variantSetOf: no E2E suite known, "Tests first" /
//   "Code first" and one Fix tile per mode); a tile is a shortcut that fills workflow parameters
//   (settings-workflow-fills-<kind> says which: mode and test order, the CI parameter; release keeps its cadence in
//   the project's workflow picks); how the work is documented (#633) and the project's workflows (#486,
//   project-workflows.js, its #project-workflows box moved in);
// - Workflow parameters: one tab per kind (params-kind-<kind>), the inputs its workflow marks `project: true`, read
//   from the YAML (api.listWorkflows), grouped by `group` (data-param-group), enums as tiles
//   (param-tile-<input>-<value>), `show_if` held over the values being chosen (WorkflowInputs.evalCondition); each
//   value's origin (param-origin-<input>, data-origin workflow | repository | detected | project: RunInputs.
//   resolveProjectInputs over the repository's kinds, the detected run defaults and this project's
//   `workflowInputs` and run defaults) and, on this project's own value, "Reset to default" (param-reset-<input>);
//   typing in a text parameter redraws around its box, never the box itself (the focus stays);
// - Documents (#259: data-testid="project-docs", this repository or another project's, its folder project-docs-folder;
//   #290: for another project's repository, "Commit and push automatically" docs-push-switch and the public
//   repository's warning docs-push-warning, #799 on by default there with the line docs-push-default; #308:
//   docs-location-source "from the repository's manifest" when
//   docs:location says the location comes from .craftorio/project.yaml);
// - General: name, description, repository, folder (… picks one, api.pickFolder), base branch (the run default
//   base_branch, #735), what a roadmap does when its local base is behind origin (#805, base_behind);
// - Advanced: Local preview (install / command / URL, the command detected in the folder, #115:
//   api.suggestLocalPreview, "Use it"), the rule checks (#50: project-checks-on, project-checks, the run default
//   check_command, `off` when unchecked; project-check-commands lists what the folder gives), "Install without
//   scripts" (#472), "Prefer the repository's workflows" (#554), "Delete the branch after the merge" and, last,
//   Remove project (#742, project-remove: the confirm modal of fronts/build's project-remove.js).
// One save bar (project-settings-savebar, hidden without changes) lists each unsaved change (savebar-change):
// Discard (project-settings-discard) puts every value back, Save (project-settings-save) sends api.updateProject once
// (the name and the folder are required) with this project's workflow parameters of every kind; nothing saves while
// clicking or typing. The page redraws on run events: drawn again only when the project's saved fields changed,
// never while it has unsaved changes. window.ProjectSettings.show(project, box, { open }); #985: section() is the open
// section and onSection(cb) tells project.js when it changes (the sidebar's lit item). Uses app.js globals.

(function () {
  // { id, dirty (a field of the form), detected (the suggestion "Use it" took), sig, section, kind, saved / draft
  // (workflowInputs), picks (a row's pick that fills nothing: the fix's tests, the release cadence), types (#291: the
  // type table's draft) }
  let cur = null;
  let onSectionCb = null; // #985
  let loaded = null; // { id, workflows, hints }: read once per project, kept across redraws
  const SECTIONS = ['how', 'workflows', 'params', 'documents', 'general', 'advanced'];
  const KINDS = () => window.DefaultWorkflow.SETTINGS_KINDS;
  // the sections' icons (the kit's, packages/ui-kit/icons.js)
  const SECTION_ICON = {
    how: 'flow',
    workflows: 'branch',
    params: 'sliders',
    documents: 'document',
    general: 'settings',
    advanced: 'terminal',
  };
  const icon = (name) => window.Icons.icon(name);
  const clone = (v) => JSON.parse(JSON.stringify(v || {}));
  const same = (a, b) => String(a ?? '') === String(b ?? '');

  // a description's first sentence, the rest behind "more" (owner: short texts, details on demand)
  function helpHtml(text) {
    const full = String(text || '').trim();
    if (!full) return '';
    // a first sentence too long to be short is cut at a word, near 150 characters
    const m = /^(.{20,160}?[.;!?])\s+(.+)$/s.exec(full) || (full.length > 200 ? /^(.{90,150})\s+(.+)$/s.exec(full) : null);
    if (!m) return `<p class="muted small help-more">${esc(full)}</p>`;
    return `<details class="help-more"><summary class="muted small">${esc(m[1])} <span class="help-more-link">${esc(t('project.settings_more'))}</span></summary><p class="muted small">${esc(m[2])}</p></details>`;
  }

  // a setting's row, the parameters' pattern (owner, 2026-12-03): its name over its short description, the control on
  // the right; `tight` for a switch (the control takes its own width)
  const row = (id, label, control, { hint = '', optional = false, tight = false } = {}) => `<div class="ps-param ps-row${tight ? '' : ' ps-param-text'}">
      <div class="ps-param-info">
        <div class="ps-param-name"><label for="${id}"><b>${esc(label)}</b></label>${optional ? `<span class="muted small">${esc(t('projects.optional'))}</span>` : ''}</div>
        <div class="ps-param-desc">${helpHtml(hint)}</div>
      </div>
      <div class="ps-param-val">${control}</div>
    </div>`;
  const group = (label, rows, lead = '') => `<div class="ps-group">${label ? `<h4 class="ps-group-head">${esc(label)}</h4>` : ''}${lead}${rows}</div>`;

  const field = (id, label, value, opts = {}) => row(id, label,
    `${opts.row ? `<div class="ps-inline">` : ''}<input type="text" id="${id}"${opts.testid ? ` data-testid="${opts.testid}"` : ''} value="${esc(value || '')}"${opts.placeholder ? ` placeholder="${esc(opts.placeholder)}"` : ''} />${opts.row ? `${opts.row}</div>` : ''}`, opts);

  // an on / off setting: a checkbox drawn as a switch (project-settings.css), named by its label
  const check = (id, testid, label, hint, on) => row(id, label, `<input type="checkbox" class="ps-switch" id="${id}" data-testid="${testid}"${on ? ' checked' : ''} />`, { hint, tight: true });

  // #805: a fixed list, a short control
  const baseBehind = (saved) => row('ps-base-behind', t('project.settings_base_behind'),
    window.Select.markup('id="ps-base-behind" data-testid="project-base-behind"', ['', 'continue', 'update'].map((value) => [value, t(`project.settings_base_behind_${value || 'ask'}`)]), saved || ''),
    { hint: t('project.settings_base_behind_hint') });

  // #422: the run's auto-merge of its PR/MR (the owner's choice, else the repository's manifest `auto_merge`): a
  // switch, then the merge method (a short select) and the optional minimum review score, shown only while it is on
  const autoMergeOf = (p) => p.autoMerge || p.manifest?.auto_merge || { enabled: false, method: 'squash' };
  function autoMerge(p) {
    const am = autoMergeOf(p);
    const score = Number.isFinite(am.require_review_score) ? String(am.require_review_score) : '';
    return `${check('ps-auto-merge', 'project-auto-merge-toggle', t('projects.auto_merge'), t('projects.auto_merge_hint'), am.enabled === true)}
      <div id="ps-auto-merge-box"${am.enabled === true ? '' : ' class="hidden"'}>
        ${row('ps-auto-merge-method', t('projects.auto_merge_method'), window.Select.markup('id="ps-auto-merge-method" data-testid="project-auto-merge-method"', ['squash', 'merge', 'rebase'].map((m) => [m, t(`projects.auto_merge_method_${m}`)]), am.method || 'squash'), { hint: t('projects.auto_merge_method_hint') })}
        ${row('ps-auto-merge-score', t('projects.auto_merge_score'), `<input type="number" min="0" step="1" id="ps-auto-merge-score" data-testid="project-auto-merge-score" value="${esc(score)}" />`, { optional: true, hint: t('projects.auto_merge_score_hint') })}
      </div>`;
  }
  // the form's auto-merge (save's patch): only when it differs from what the form opened with, so an untouched
  // control never pins the manifest's value (later edits of .craftorio/project.yaml `auto_merge` still apply)
  const autoMergeKey = (am) => JSON.stringify([am?.enabled === true, am?.method || 'squash', Number.isFinite(am?.require_review_score) ? am.require_review_score : null]);
  function autoMergePatch(p, val) {
    const score = val('#ps-auto-merge-score');
    const next = { enabled: !!$('#ps-auto-merge')?.checked, method: val('#ps-auto-merge-method') || 'squash', ...(score !== '' && Number.isFinite(Number(score)) ? { require_review_score: Number(score) } : {}) };
    return autoMergeKey(next) === autoMergeKey(autoMergeOf(p)) ? {} : { autoMerge: next };
  }

  // #259 where the project's SDLC documents live: this repository (docs/work) or another project's repository
  // (a documents repository such as craftorio-docs) with its folder; the app commits there. #290: for another
  // project's repository, "Commit and push automatically" (docs-push-switch; #799 on by default for a separate
  // repository with a remote, with the line docs-push-default; off saves push:false, on saves nothing) lets sdlc-record push
  // its base after the merge, with a one-line warning (docs-push-warning) when that repository is public
  // (repoVisibility, #158); both follow the picked repository at once, before Save (docsPushShown)
  // #308 when the project has no docs setting, the repository's manifest (.craftorio/project.yaml `docs`) may
  // name the location (docs:location's source 'manifest'): a note says so, with that repository and folder, and the
  // push switch shows (off) for a separate documents repository; the owner's choice here still wins once saved
  // #652 the manifest's `docs.push: true` turns publishing on for everybody: the switch shows on, with a line saying
  // so (docs-push-team); unchecked, it saves push:false, off on this computer only
  const manifestDocs = (p) => (!p.docs && loaded?.id === p.id && loaded.docs?.source === 'manifest' ? loaded.docs : null);
  function manifestNote(p) {
    const loc = manifestDocs(p);
    if (!loc) return '';
    const where = [loc.missing ? loc.missingRepo : (state.projects || []).find((x) => x.id === loc.docsProjectId)?.name || loc.docsProjectId, loc.folder].filter(Boolean).join(' › ');
    return `<p class="muted small" data-testid="docs-location-source">${esc(t('project.settings_docs_from_manifest'))}${where ? `: <span class="mono" title="${esc(where)}">${esc(where)}</span>` : ''}</p>`;
  }

  // #308 with a manifest that declares the location, '' follows the manifest and '.' is the owner's explicit
  // "this repository" (saved, so it wins over the manifest); without one, '' is this repository as before
  const LOCAL_DOCS = '~local';
  const manifestDeclared = (p) => loaded?.id === p.id && (loaded.docs?.source === 'manifest' || loaded.docs?.manifest === true);
  function docsSelect(p) {
    const others = (state.projects || []).filter((x) => x.id !== p.id && x.folder).map((x) => [x.id, x.name || x.id]);
    const declared = manifestDeclared(p);
    // #304 "Local only" ('~local', not a project id): documents in the workspace, never in a repository
    const local = [LOCAL_DOCS, t('project.settings_docs_local')];
    const options = declared ? [['', t('project.settings_docs_manifest')], ['.', t('project.settings_docs_here')], local, ...others] : [['', t('project.settings_docs_here')], local, ...others];
    return window.Select.markup('id="ps-docs" data-testid="project-docs"', options, docsValue(p));
  }
  // the #ps-docs value of the saved setting
  const docsValue = (p) => (p.docs?.mode === 'repo' ? p.docs.project : p.docs?.mode === 'local' ? LOCAL_DOCS : manifestDeclared(p) && p.docs?.mode === 'project' ? '.' : '');
  // #290 the push switch for another project's repository; #652 also for the manifest's location (its own documents
  // folder included), under the team's rule, or once this repository's folder publishes; never for "Local only"
  function pushOffered(p, value) {
    if (value === LOCAL_DOCS) return false;
    if (value && value !== '.') return true;
    return teamRule(p) || (!value && !!manifestDocs(p)) || p.docs?.push === true;
  }
  // the repository id picked in #ps-docs ('' for this repository or the manifest's)
  const pickedRepo = () => { const v = $('#ps-docs')?.value || ''; return v === '.' || v === LOCAL_DOCS ? '' : v; };

  function documents(p) {
    const repo = p.docs?.mode === 'repo' ? p.docs.project : '';
    // #304 local documents have no folder to pick (docs/work in the workspace's folder): the field hides
    return `${row('ps-docs', t('project.settings_docs'), docsSelect(p), { hint: t('project.settings_docs_hint') })}
      <div id="ps-docs-source">${manifestNote(p)}</div>
      <div id="ps-docs-folder-box"${p.docs?.mode === 'local' ? ' class="hidden"' : ''}>${row('ps-docs-folder', t('project.settings_docs_folder'), `<input type="text" id="ps-docs-folder" data-testid="project-docs-folder" value="${esc(p.docs?.folder || '')}" placeholder="${esc(t('project.settings_docs_folder_placeholder'))}" />`, { hint: t('project.settings_docs_folder_hint') })}</div>
      <div id="ps-docs-push-box"${pushOffered(p, docsValue(p)) ? '' : ' class="hidden"'}>${pushControls(p, repo)}</div>`;
  }
  // the push switch, the team rule's line and the public repository's warning; drawn again once docs:location is read
  // (#652: the team rule comes with it, after the first draw). #799 `value`: the #ps-docs pick it is drawn for; the
  // person's saved choice only for the saved place, else what the rule says (the team's, or the default: on for a
  // separate repository), with the default's line
  function pushControls(p, repo, value = docsValue(p)) {
    const own = value === docsValue(p) && typeof p.docs?.push === 'boolean' ? p.docs.push : undefined;
    const on = own ?? ruleOn(p, value);
    const line = own !== undefined ? ''
      : teamRule(p) ? `<p class="muted small" data-testid="docs-push-team">${esc(t('project.settings_docs_push_team'))}</p>`
        : defaultOn(p, value) ? `<p class="muted small" data-testid="docs-push-default">${esc(t('project.settings_docs_push_default'))}</p>` : '';
    return `
        ${check('ps-docs-push', 'docs-push-switch', t('project.settings_docs_push'), t('project.settings_docs_push_hint'), on)}
        ${line}
        <p id="ps-docs-push-warning" class="muted small${publicRepo(repo) ? '' : ' hidden'}" data-testid="docs-push-warning">${esc(t('project.settings_docs_push_public'))}</p>
      `;
  }

  // #799 the default without the person's choice: on for a separate documents repository with a remote. The saved
  // place: docs:location's answer (its `pushSource` 'default'); a place picked and not saved yet: a workspace project
  // other than this one with a repository URL (the engine decides at runtime by its origin)
  function defaultOn(p, value) {
    if (value === LOCAL_DOCS || value === '.') return false;
    const manifest = manifestDocs(p);
    const id = value || (manifest?.mode === 'repo' ? manifest.docsProjectId : null);
    if (!id) return false;
    const loc = loaded?.id === p.id ? loaded.docs : null;
    if (loc?.mode === 'repo' && loc.docsProjectId === id && loc.pushSource === 'default') return loc.push === true;
    const other = (state.projects || []).find((x) => x.id === id);
    return !!other && other.folder !== p.folder && !!String(other.repo || '').trim();
  }
  // #799 what the rule says without the person's own choice: the manifest's team rule, else the default
  const ruleOn = (p, value) => teamRule(p) || defaultOn(p, value);

  // #290: the documents project's repository may be public: its record says neither private nor internal (an
  // unknown visibility counts as public, #158)
  const publicRepo = (id) => !!id && !['private', 'internal'].includes((state.projects || []).find((x) => x.id === id)?.repoVisibility?.value);

  // #652 the repository's manifest turns publishing on for everybody (docs:location's `team`)
  const teamRule = (p) => loaded?.id === p.id && loaded.docs?.team === true;

  // #290: the push switch and its warning follow the repository picked in #ps-docs; #652 every place but "Local only"
  function docsPushShown() {
    const repo = pickedRepo();
    const value = $('#ps-docs')?.value || '';
    // #799 another place picked: the switch drawn again for it (its rule, its default's line) until the person moves it
    const box = $('#ps-docs-push-box');
    if (box && cur?.p && !cur.pushTouched && cur.pushFor !== value) { box.innerHTML = pushControls(cur.p, repo, value); cur.pushFor = value; }
    box?.classList.toggle('hidden', !(cur?.p && pushOffered(cur.p, value)));
    $('#ps-docs-push-warning')?.classList.toggle('hidden', !publicRepo(repo));
    $('#ps-docs-folder-box')?.classList.toggle('hidden', $('#ps-docs')?.value === LOCAL_DOCS);
  }

  // the docs setting the form asks for: null is this repository's docs/work
  function docsOf(val) {
    const project = val('#ps-docs');
    const folder = val('#ps-docs-folder');
    // #652 the person's own choice only where it differs from the manifest's team rule: on (no rule) is push:true,
    // off over the rule is push:false (off on this computer); following the rule saves nothing. #799 the rule is
    // the team's or the default (on for a separate documents repository): leaving it on there saves nothing
    const rule = !!(cur?.p && ruleOn(cur.p, project || ''));
    const on = !!$('#ps-docs-push')?.checked;
    const push = on && !rule ? { push: true } : !on && rule ? { push: false } : {};
    // #308 "this repository" picked over a manifest: kept as the owner's choice, docs/work included (cleanDocs)
    if (project === '.') return { mode: 'project', folder: folder || 'docs/work', explicit: true, ...push };
    // #304 local only: the workspace's folder, docs/work in it, never pushed
    if (project === LOCAL_DOCS) return { mode: 'local' };
    if (project) return { mode: 'repo', project, folder: folder || 'docs/work', ...push };
    // #308 push turned on (or #652 off over the team's rule) for the manifest's location: saved as the owner's own setting
    const fromManifest = cur?.p ? manifestDocs(cur.p) : null;
    if (fromManifest && push.push !== undefined) {
      if (fromManifest.docsProjectId) return { mode: 'repo', project: fromManifest.docsProjectId, folder: folder || fromManifest.folder, ...push };
      if (fromManifest.mode === 'project') return { mode: 'project', folder: folder || fromManifest.folder || 'docs/work', explicit: true, ...push };
    }
    // #652 this repository's own documents folder published (cleanDocs keeps push:true for docs/work too)
    if (!fromManifest && push.push === true) return { mode: 'project', folder: folder || 'docs/work', ...push };
    return folder && folder !== 'docs/work' ? { mode: 'project', folder } : null;
  }

  const checksAreOff = (p) => window.WorkflowInputs.checksOf(p.runDefaults?.check_command).off;

  // #50: off, the box is not used
  function checks(p) {
    const off = checksAreOff(p);
    return `${check('ps-checks-on', 'project-checks-on', t('project.settings_checks_on'), t('project.settings_checks_on_hint'), !off)}
      ${row('ps-checks', t('project.settings_checks'), `<input type="text" id="ps-checks" data-testid="project-checks" value="${esc(off ? '' : p.runDefaults?.check_command || '')}"${off ? ' disabled' : ''} />
        <div id="ps-checks-found" class="muted small ps-under" data-testid="project-check-commands">${esc(t('project.settings_checks_looking'))}</div>`, { hint: t('project.settings_checks_hint') })}`;
  }

  // #50: what the folder gives (the saved analysis' command, else the script or the tools found in it)
  function showChecks(p, hints) {
    const box = $('#ps-checks-found');
    if (!box || cur?.id !== p.id) return;
    const defaults = hints?.runDefaults;
    if (!defaults) { box.textContent = t('project.settings_checks_unread'); return; }
    const given = p.runDefaults?.check_command ? '' : defaults.check_command;
    box.innerHTML = `${esc(t('project.settings_checks_found'))} ${window.WorkflowInputs.checksHtml(window.WorkflowInputs.checksOf(given, defaults))}`;
  }

  // the checks as the form opened with them
  const shownChecks = (p) => (checksAreOff(p) ? 'off' : String(p.runDefaults?.check_command || '').trim() || null);
  // #627: the run defaults in force now: a probe that ended, or its Undo, may have changed the commands since the form
  // was drawn, and updateProject replaces them whole
  async function defaultsNow(p) {
    const list = await Promise.resolve().then(() => api.listProjects()).catch(() => null);
    const now = (Array.isArray(list) && list.find((x) => x.id === p.id)) || (state.pv?.id === p.id && state.pv.project) || p;
    return now.runDefaults || {};
  }
  // the run default check_command the form asks for: off, the owner's commands, or null (what is found)
  function checkCommandOf(val) {
    return $('#ps-checks-on')?.checked === false ? 'off' : val('#ps-checks') || null;
  }

  // ---- #267: the workflow parameters of each kind ------------------------------------------------------------

  const kindLabel = (kind) => t(`project.settings_kind_${kind}`);
  const fileOf = (wf) => String(wf?.file || `${wf?.name || ''}.yaml`).replace(/^.*[\\/]/, '');
  // the kind's workflow entry (its name from the project, the manifest, the picks; release by its name; an old name
  // through its alias: DefaultWorkflow.installedFile), or null
  function workflowOf(p, kind) {
    const name = window.DefaultWorkflow.kindWorkflowName(p, p.manifest, kind);
    if (!name || !loaded?.workflows) return null;
    const usable = loaded.workflows.filter((w) => !w.error);
    const file = window.DefaultWorkflow.installedFile(name, usable.map(fileOf));
    return (file && usable.find((w) => fileOf(w) === file)) || null;
  }
  // #785: less the ones Skills › Self-improvement sets (RunInputs.SELF_IMPROVEMENT)
  const projectInputs = (wf) => Object.entries(wf?.inputs || {})
    .filter(([key, def]) => def?.project === true && !(window.RunInputs.SELF_IMPROVEMENT || []).includes(key));
  const labelOf = (key, def) => window.WorkflowInputs.label(key, def || {});
  const hasOwn = (kind, key) => Object.hasOwn(cur.draft[window.RunInputs.savedKind(kind, key)] || {}, key);

  // the values of a kind and their origins, with this project's draft (mine) or without it (the reset's value);
  // a detected value that is the workflow's own default says "workflow"
  function resolved(p, kind, mine = true) {
    const wf = workflowOf(p, kind);
    if (!wf) return { values: {}, origins: {} };
    const out = window.RunInputs.resolveProjectInputs({
      workflow: wf, kind, repository: p.manifest?.kinds || {}, detected: loaded?.hints?.runDefaults || {},
      project: mine ? { workflowInputs: cur.draft, runDefaults: p.runDefaults } : { runDefaults: p.runDefaults },
    });
    for (const [k, origin] of Object.entries(out.origins)) {
      if (origin === 'detected' && same(out.values[k], wf.inputs[k].default)) out.origins[k] = 'workflow';
    }
    return out;
  }

  const optionText = (def, v) => (Array.isArray(def?.enum) || def?.options ? window.WorkflowInputs.optionLabel(def, v) : String(v ?? ''));

  // #573: a project-wide parameter (the push after a local merge) is saved under Feature from any tab
  const savedKind = (kind, key) => window.RunInputs.savedKind(kind, key);
  function setDraft(tab, key, value) {
    const kind = savedKind(tab, key);
    cur.draft = { ...cur.draft, [kind]: { ...(cur.draft[kind] || {}), [key]: value } };
  }
  function resetDraft(tab, key) {
    const kind = savedKind(tab, key);
    const own = { ...(cur.draft[kind] || {}) };
    delete own[key];
    cur.draft = { ...cur.draft, [kind]: own };
    if (!Object.keys(own).length) delete cur.draft[kind];
  }

  // #608: what How it works reads and changes of this page (project-settings-how.js, its `host`)
  function howHost(p) {
    const value = (kind, key) => {
      const r = resolved(p, kind);
      return { value: r.values[key] ?? cur.draft[savedKind(kind, key)]?.[key], origin: r.origins[key] || 'workflow' };
    };
    const inForce = (kind, key) => (key === 'mode' ? modeOf(p, kind) : value(kind, key));
    return {
      p,
      autoMerge: () => ({ enabled: autoMergeOf(p).enabled === true }),
      autoMergeOrigin: () => (p.autoMerge ? 'project' : p.manifest?.auto_merge ? 'repository' : 'workflow'),
      changed: () => refresh(),
      // a value the project has without choosing it is no choice (nor an unsaved change)
      choose(kind, key, v) {
        const k = savedKind(kind, key);
        if (!Object.hasOwn(cur.saved[k] || {}, key)) resetDraft(kind, key);
        if (v === undefined) resetDraft(kind, key);
        else if (!same(inForce(kind, key).value, v)) setDraft(kind, key, v);
      },
      hints: () => loaded?.hints,
      mode: (kind) => modeOf(p, kind),
      ready: () => !!loaded?.workflows,
      release: () => rowOf(p, 'release').value,
      releaseChosen: () => !!(cur.picks.release || savedPick(p, 'release')),
      setRelease: (v) => { cur.picks = { ...cur.picks, release: v }; },
      value,
    };
  }

  const hasDefault = (def) => def.default !== undefined && def.default !== '';
  // beside a parameter's name, only the exception (owner, 2026-12-03): the origin badge is drawn for every value
  // (param-origin-<key>) and shown only off the workflow's default (project-settings.css); on this project's own
  // value, "Reset to default"; a text parameter off its default says the default (a choice marks it on its option)
  function originLine(kind, wf, key, def, origin, value) {
    const text = !Array.isArray(def.enum) && def.type !== 'boolean';
    const fallback = text && hasDefault(def) && !same(value, def.default) ? `<span class="muted small ps-default">${esc(t('project.settings_origin_default', { file: fileOf(wf), value: optionText(def, def.default) }))}</span>` : '';
    const reset = hasOwn(kind, key)
      ? `<button type="button" class="ps-reset" data-ps-act="reset" data-kind="${esc(kind)}" data-key="${esc(key)}" data-testid="param-reset-${esc(key)}">${esc(t('project.settings_reset'))}</button>` : '';
    return `<span class="badge ps-origin" data-origin="${origin}" data-testid="param-origin-${esc(key)}">${esc(t(`project.settings_origin_${origin}`))}</span>${reset}${fallback}`;
  }

  // a mode tile's icon: WorkflowTiles.ICONS names the kit icon
  const tileIcon = (name) => (name ? icon(name) : '');
  // the mark of the workflow's default, on its option and in the legend
  const defaultDot = () => `<span class="ps-default-dot" title="${esc(t('project.settings_default_mark'))}"></span><span class="sr-only"> (${esc(t('project.settings_default_mark'))})</span>`;
  // a group's name in the interface language (the YAML's English one when there is no key for it)
  const groupLabel = (g) => {
    const key = `project.settings_group_${String(g).toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    const text = t(key);
    return text && text !== key ? text : g;
  };
  const shownWith = (def, values) => !def.show_if || window.WorkflowInputs.evalCondition(def.show_if, values);

  function paramHtml(p, kind, wf, key, def, { values, origins }) {
    const value = values[key];
    const origin = origins[key] || 'workflow';
    const shown = shownWith(def, values);
    const label = labelOf(key, def);
    const choices = Array.isArray(def.enum) ? def.enum : def.type === 'boolean' ? [true, false] : null;
    const control = choices && !def.multiple
      ? `<div class="ps-tiles" role="group" aria-label="${esc(label)}">${choices.map((v) => `<button type="button" class="ps-tile" data-ps-act="param" data-kind="${esc(kind)}" data-key="${esc(key)}" data-value="${esc(v)}" data-testid="param-tile-${esc(key)}-${esc(v)}" aria-pressed="${same(v, value)}">${key === 'mode' ? tileIcon(window.WorkflowTiles?.ICONS?.mode?.[v]) : ''}${esc(def.type === 'boolean' && !def.options ? t(v ? 'project.settings_yes' : 'project.settings_no') : optionText(def, v))}${hasDefault(def) && same(v, def.default) ? defaultDot() : ''}</button>`).join('')}</div>`
      : `<input type="text" id="ps-param-${esc(kind)}-${esc(key)}" data-ps-input="${esc(key)}" data-kind="${esc(kind)}" aria-label="${esc(label)}" value="${esc(Array.isArray(value) ? value.join(', ') : value ?? '')}" />`;
    return `<div class="ps-param${choices && !def.multiple ? '' : ' ps-param-text'}" data-testid="workflow-param-${esc(key)}" data-key="${esc(key)}"${shown ? '' : ' hidden'}>
        <div class="ps-param-info">
          <div class="ps-param-name"><b>${esc(label)}</b><span class="ps-origin-line">${originLine(kind, wf, key, def, origin, value)}</span></div>
          <div class="ps-param-desc">${helpHtml(def.description)}</div>
        </div>
        <div class="ps-param-val">${control}</div>
      </div>`;
  }

  // how many of the kind's shown parameters are off the workflow's default
  function diffText(p, kind, wf) {
    const { values, origins } = resolved(p, kind);
    const shown = projectInputs(wf).filter(([, def]) => shownWith(def, values));
    const count = shown.filter(([key]) => (origins[key] || 'workflow') !== 'workflow').length;
    return count ? t('project.settings_params_diff', { count, total: shown.length, file: fileOf(wf) }) : t('project.settings_params_diff_none', { file: fileOf(wf) });
  }

  // after typing in a text parameter: its box stays (the focus, the cursor); the tabs' dots, each parameter's origin
  // line and show_if follow the draft
  function refreshParamsInPlace(p) {
    const kind = cur.kind;
    const wf = workflowOf(p, kind);
    const tabs = $('#ps-params .ps-kind-tabs');
    if (!wf || !tabs) return;
    tabs.innerHTML = kindTabs(p);
    const { values, origins } = resolved(p, kind);
    for (const [key, def] of projectInputs(wf)) {
      const row = $(`#ps-params [data-testid="workflow-param-${key}"]`);
      if (!row) continue;
      row.hidden = !shownWith(def, values);
      const line = row.querySelector('.ps-origin-line');
      if (line) line.innerHTML = originLine(kind, wf, key, def, origins[key] || 'workflow', values[key]);
    }
    const diff = $('#ps-params .ps-diff');
    if (diff) diff.textContent = diffText(p, kind, wf);
  }

  function paramsBody(p) {
    const kind = cur.kind;
    if (!loaded?.workflows) return `<p class="muted small">${esc(t('project.settings_params_loading'))}</p>`;
    if (kind === 'ci') return `<p class="muted small ps-empty">${esc(t('project.settings_params_ci'))}</p>`;
    const wf = workflowOf(p, kind);
    if (!wf) return `<p class="muted small ps-empty">${esc(t('project.settings_params_missing'))}</p>`;
    const inputs = projectInputs(wf);
    if (!inputs.length) return `<p class="muted small ps-empty">${esc(t('project.settings_params_none', { file: fileOf(wf) }))}</p>`;
    const res = resolved(p, kind);
    const groups = [...new Set(inputs.map(([, def]) => def.group || ''))];
    return groups.map((g) => `<div class="ps-group" data-param-group="${esc(g)}">${g ? `<h4 class="ps-group-head">${esc(groupLabel(g))}</h4>` : ''}
        ${inputs.filter(([, def]) => (def.group || '') === g).map(([key, def]) => paramHtml(p, kind, wf, key, def, res)).join('')}</div>`).join('');
  }

  const kindTabs = (p) => KINDS().map((kind) => {
    const wf = workflowOf(p, kind);
    return `<button type="button" class="ps-kind-tab${cur.kind === kind ? ' active' : ''}" role="tab" aria-selected="${cur.kind === kind}" aria-label="${esc(kindLabel(kind))}" data-ps-act="kind" data-kind="${kind}" data-testid="params-kind-${kind}"${wf ? ` title="${esc(fileOf(wf))}"` : ''}>${esc(kindLabel(kind))}${wf ? ` <span class="mono muted">${esc(fileOf(wf))}</span>` : ''}${changedKinds().includes(kind) ? '<span class="ps-dot" aria-hidden="true"></span>' : ''}</button>`;
  }).join('');

  function paramsSection(p) {
    const wf = cur.kind === 'ci' || !loaded?.workflows ? null : workflowOf(p, cur.kind);
    const has = !!wf && projectInputs(wf).length > 0;
    // one line over the parameters: how many are off the default, the default's mark, the precedence on demand
    const bar = `<div class="ps-params-bar">
        <span class="ps-diff muted small" data-testid="params-diff">${has ? esc(diffText(p, cur.kind, wf)) : ''}</span>
        ${has ? `<span class="ps-legend muted small">${defaultDot()}${esc(t('project.settings_default_mark'))}</span>` : ''}
        <details class="ps-chain-box"><summary class="small">${esc(t('project.settings_chain'))}</summary>
          <div class="ps-chain-pop"><p class="muted small">${esc(t('project.settings_chain_lead'))}</p>
          <ol class="ps-chain" aria-label="${esc(t('project.settings_chain'))}">${['workflow', 'repository', 'project', 'run'].map((o) => `<li>${esc(t(`project.settings_chain_${o}`))}</li>`).join('')}</ol></div>
        </details>
      </div>`;
    return `<div class="ps-kind-tabs" role="tablist" aria-label="${esc(t('project.settings_param_kinds'))}">${kindTabs(p)}</div>
      ${bar}
      <div class="ps-params" role="tabpanel">${paramsBody(p)}</div>`;
  }

  // ---- #267: the Workflows rows: the wizard's tiles, a shortcut to the parameters ------------------------------

  const M = () => window.OnboardingModel;
  const valueOf = (p, kind, key) => resolved(p, kind).values[key];
  const savedPick = (p, kind) => {
    const name = kind === 'ci' ? null : window.DefaultWorkflow.kindWorkflowName(p, p.manifest, kind);
    return (p.workflows || []).find((w) => w?.name === name)?.variant || null;
  };
  // the row's choices (fork variants only for a fork) and the picked one, from the values being chosen
  // #844 (the wizard's rule): a project with no test command known has the fix's no-tests labels
  const noTests = (p) => !!loaded?.hints && !p.runDefaults?.test_command && !loaded.hints.runDefaults?.test_command;
  // #316: an E2E suite the runs use (an E2E command, E2E not turned off; the project's run defaults over the detected
  // ones): without one the rows have the no-E2E labels
  const hasE2e = (p) => {
    const rd = { ...loaded?.hints?.runDefaults, ...p.runDefaults };
    return !!rd.e2e_command && rd.e2e_tests !== 'off';
  };
  // #316: a pick's label as its row shows it, else the value itself
  const pickLabel = (p, kind, v) => t(rowOf(p, kind).choices.find((c) => c.value === v)?.label || '') || v;
  // #291: an old workflowKinds entry's mode (a Fix kept as Remote PR) wins over the workflow's default, never over this project's parameter
  function modeOf(p, kind) {
    const r = resolved(p, kind);
    const own = r.origins.mode === 'project' ? null : p.workflowKinds?.[kind]?.inputs?.mode;
    return { value: own || r.values.mode || window.DefaultWorkflow.kindEntry(p, p.manifest, kind).inputs.mode || 'local', origin: own ? 'project' : r.origins.mode || 'workflow' };
  }
  function rowOf(p, kind) {
    const C = M().CHOICES;
    const entries = (choices) => Object.entries(choices).map(([value, label]) => ({ value, label }));
    if (kind === 'release') return { choices: entries(C.release), value: cur.picks.release || savedPick(p, 'release') || 'milestone' };
    if (kind === 'ci') return { choices: entries(C.ci), value: valueOf(p, 'feature', 'ci') || valueOf(p, 'fix', 'ci') || null };
    const mode = modeOf(p, kind).value;
    const order = kind === 'feature' ? valueOf(p, 'feature', 'test_order') : null;
    const tests = order ? (order === 'code_first' ? 'code' : 'e2e') : String(cur.picks[kind] || savedPick(p, kind) || 'e2e').replace(/^.*-/, '');
    const choices = M().variantChoicesOf(M().variantSetOf(kind, { e2e: hasE2e(p), none: noTests(p) }), p.fork?.url ? 'fork' : mode);
    // #316: a Fix without an E2E suite has one tile per mode (its *-e2e variant runs as the *-code one)
    const value = choices.some((c) => c.value === `${mode}-${tests}`) ? `${mode}-${tests}` : `${mode}-code`;
    return { choices, value };
  }
  // what a pick fills: [kind, key, value] of the parameters it sets
  function fillsOf(p, kind, value) {
    const has = (k, key) => !!workflowOf(p, k)?.inputs?.[key];
    if (kind === 'ci') return ['feature', 'fix'].filter((k) => has(k, 'ci')).map((k) => [k, 'ci', value]);
    if (kind === 'release') return [];
    const out = [];
    const mode = window.DefaultWorkflow.modeOfVariant(value);
    if (mode && has(kind, 'mode')) out.push([kind, 'mode', mode]);
    const order = window.DefaultWorkflow.variantTestOrder(value);
    if (order && has(kind, 'test_order')) out.push([kind, 'test_order', order]);
    return out;
  }
  function fillsText(p, kind, value) {
    const wf = workflowOf(p, kind === 'ci' ? 'feature' : kind);
    const items = fillsOf(p, kind, value).filter(([k], i, all) => all.findIndex(([, key]) => key === all[i][1]) === i)
      .map(([k, key, v]) => { const def = workflowOf(p, k).inputs[key]; return `<b>${esc(labelOf(key, def))}: ${esc(optionText(def, v))}</b>`; });
    const target = wf ? ` → <span class="mono">${esc(fileOf(wf))}</span>` : '';
    if (kind === 'release') return `${esc(t('project.settings_fills_release', { value: t(M().CHOICES.release[value] || '') }))}${target}`;
    return items.length ? `${esc(t('project.settings_fills'))} ${items.join(' · ')}${target}` : `${esc(t('project.settings_fills_nothing'))}${target}`;
  }
  function workflowRow(p, kind) {
    const { choices, value } = rowOf(p, kind);
    const tiles = window.WorkflowTiles.tiles({
      kind, value, label: kindLabel(kind), act: 'data-ps-act="pick"', testid: 'settings-workflow-tile',
      choices: choices.map((c) => ({ value: c.value, label: t(c.label) })),
    });
    return `<div class="ps-kind" data-testid="settings-workflow-row-${kind}">
        <h4>${esc(kindLabel(kind))}</h4>
        <div class="ps-kind-body">
          ${tiles}
          <p class="muted small ps-fills" data-testid="settings-workflow-fills-${kind}">${fillsText(p, kind, value)}</p>
        </div>
      </div>`;
  }
  function workflowsBody(p) {
    if (!loaded?.workflows) return `<p class="muted small">${esc(t('project.settings_params_loading'))}</p>`;
    // #291: the table per issue type (the Feature / Fix tiles in their rows), Release and CI below
    const table = window.ProjectSettingsTypes.tableHtml({ p, draft: cur.types, workflows: loaded.workflows, modeOf: (kind) => workflowRow(p, kind) });
    return `${table}<h4 class="ps-group-head">${esc(t('project.settings_types_process'))}</h4>${['release', 'ci'].map((kind) => workflowRow(p, kind)).join('')}`;
  }
  // #633: how the work is documented; Standard and Full are not ready yet (the wizard's rule): Light only
  const workModel = (p) => `<div class="ps-block ps-workmodel"><h4 class="ps-group-head">${esc(t('onboarding.work_model_title'))}</h4>
      <div class="wizard-workflow-tiles" role="group" aria-label="${esc(t('onboarding.work_model_title'))}">${M().WORK_MODELS.map((m) => `<button type="button" class="wizard-workflow-tile" aria-pressed="${(p.workModel || M().DEFAULT_WORK_MODEL) === m}"${m === 'light' ? '' : ' disabled'}>
        <span class="wizard-tile-title">${esc(t(`onboarding.work_model_${m}`))}${m === 'light' ? '' : ` <span class="badge">${esc(t('onboarding.coming_soon'))}</span>`}</span><span class="wizard-tile-text">${esc(t(`onboarding.work_model_${m}_text`))}</span></button>`).join('')}</div></div>`;

  // ---- the unsaved changes and the summaries --------------------------------------------------------------------

  function changes(p) {
    const out = [];
    for (const kind of KINDS()) {
      const wf = workflowOf(p, kind);
      const a = cur.saved[kind] || {};
      const b = cur.draft[kind] || {};
      for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])]) {
        if (same(a[key], b[key]) && Object.hasOwn(a, key) === Object.hasOwn(b, key)) continue;
        const def = wf?.inputs?.[key] || {};
        const was = Object.hasOwn(a, key) ? optionText(def, a[key]) : t('project.settings_origin_default_short');
        const now = Object.hasOwn(b, key) ? optionText(def, b[key]) : t('project.settings_origin_default_short');
        out.push({ kind, text: `${kindLabel(kind)} · ${labelOf(key, def)}: ${was} → ${now}` });
      }
    }
    for (const [kind, v] of Object.entries(cur.picks)) {
      if (v && v !== (savedPick(p, kind) || (kind === 'release' ? 'milestone' : null))) out.push({ kind, text: `${kindLabel(kind)} · ${pickLabel(p, kind, v)}` });
    }
    if (loaded?.workflows) out.push(...window.ProjectSettingsTypes.changes(p, cur.types, loaded.workflows));
    // #588: the production branch, named in the save bar by its label and the real names
    const prod = $('#ps-production-branch');
    if (prod && String(prod.value || '').trim() !== String(p.productionBranch || '')) {
      out.push({ kind: null, text: `${t('project.settings_production_branch')}: ${p.productionBranch || '—'} → ${String(prod.value || '').trim() || '—'}` });
    }
    out.push(...cur.how.changes()); // #608
    if (cur.dirty) out.push({ kind: null, text: t('project.settings_change_fields') });
    return out;
  }
  const changedKinds = () => (cur && loaded ? changes(cur.p).map((c) => c.kind).filter(Boolean) : []);

  function summaryOf(p, id) {
    if (id === 'how') return cur.how.summary();
    if (id === 'workflows') {
      const f = loaded?.workflows ? rowOf(p, 'feature') : null;
      const feature = f ? pickLabel(p, 'feature', f.value) : '…';
      return t('project.settings_summary_workflows', { feature, model: t(`onboarding.work_model_${p.workModel || M().DEFAULT_WORK_MODEL}`) });
    }
    if (id === 'params') {
      const wf = workflowOf(p, 'feature');
      if (!wf) return t('project.settings_params_loading');
      const count = KINDS().reduce((n, kind) => n + Object.values(resolved(p, kind).origins).filter((o) => o !== 'workflow').length, 0);
      return count ? t('project.settings_summary_params', { count }) : t('project.settings_summary_params_none');
    }
    if (id === 'documents') {
      if (p.docs?.mode === 'local') return t('project.settings_docs_local');
      const folder = p.docs?.folder || 'docs/work';
      const other = p.docs?.mode === 'repo' ? (state.projects || []).find((x) => x.id === p.docs.project) : null;
      if (!other) return t('project.settings_summary_docs_here', { folder });
      // #799 the effective value: the person's own, else the rule's (the team's, or on by default)
      const pushes = typeof p.docs.push === 'boolean' ? p.docs.push : ruleOn(p, p.docs.project);
      return `${other.name || other.id} · ${folder}${pushes ? ` · ${t('project.settings_summary_docs_push')}` : ''}`;
    }
    if (id === 'general') {
      const where = String(p.repo || p.folder || '').replace(/^(https?:\/\/[^/]+\/|git@[^:]+:)/, '').replace(/\.git$/, '');
      return `${where} · ${p.runDefaults?.base_branch || t('project.settings_summary_default_branch')}`;
    }
    const onOff = (on) => t(on ? 'project.settings_on' : 'project.settings_off');
    return t('project.settings_summary_advanced', { preview: onOff(!!p.localPreview?.command), checks: onOff(!checksAreOff(p)) });
  }

  const menu = (p) => SECTIONS.map((id) => `<button type="button" class="sec-nav-item${cur.section === id ? ' active' : ''}" data-ps-act="section" data-section="${id}" data-testid="project-settings-nav-${id}"${cur.section === id ? ' aria-current="page"' : ''}>
      <span class="sec-nav-icon">${icon(SECTION_ICON[id])}</span><b>${esc(t(`project.settings_section_${id}`))}</b>
      <span class="sec-nav-summary muted small" data-testid="project-settings-summary-${id}">${esc(summaryOf(p, id))}</span></button>`).join('');

  const section = (id, body) => `<section class="ps-sec${cur.section === id ? '' : ' hidden'}" id="ps-sec-${id}" data-testid="project-settings-section-${id}" aria-labelledby="ps-h-${id}">
      <div class="sec-head"><h3 id="ps-h-${id}">${esc(t(`project.settings_section_${id}`))}</h3><p class="muted small">${esc(t(`project.settings_lead_${id}`))}</p></div>
      ${body}
    </section>`;

  function markup(p) {
    const lp = p.localPreview || {};
    return `<div class="ps-page panel" data-testid="project-settings" aria-label="${esc(t('project.settings'))}">
      <form id="ps-form" class="ps-layout" novalidate>
        <nav id="ps-menu" class="ps-menu" data-testid="project-settings-menu" aria-label="${esc(t('project.settings_sections'))}">${menu(p)}</nav>
        <div class="ps-content" data-testid="project-settings-content">
          ${section('how', '<div id="ps-how" class="ps-how"></div>')}
          ${section('workflows', `<div id="ps-workflows">${workflowsBody(p)}</div>${workModel(p)}<div class="ps-block"><h4 class="ps-group-head">${esc(t('project.settings_workflow_files'))}</h4><div id="ps-project-workflows"></div></div>`)}
          ${section('params', `<div id="ps-params">${paramsSection(p)}</div>`)}
          ${section('documents', group('', documents(p)))}
          ${section('general', `${group(t('project.settings_group_identity'), `
              ${field('ps-name', t('projects.name'), p.name)}
              ${field('ps-description', t('projects.description'), p.description, { optional: true })}`)}
            ${group(t('project.settings_group_source'), `
              ${field('ps-repo', t('projects.git_repository'), p.repo, { optional: true, placeholder: t('projects.https_github_com_owner_repo_git') })}
              ${field('ps-folder', t('projects.folder_2'), p.folder, { row: `<button type="button" id="ps-pick" class="btn sm" aria-label="${esc(t('project.settings_pick_folder'))}">${window.Icons.icon('folder')}</button>` })}`)}
            ${group(t('project.settings_group_branch'), `
              ${field('ps-base', t('project.settings_base_branch'), p.runDefaults?.base_branch, { optional: true, testid: 'ps-base-branch', hint: t('project.settings_base_branch_hint') })}
              ${field('ps-production-branch', t('project.settings_production_branch'), p.productionBranch, { optional: true, testid: 'ps-production-branch', hint: t('project.settings_production_branch_hint') })}
              ${baseBehind(p.runDefaults?.base_behind)}`)}`)}
          ${section('advanced', `${group(t('projects.local_preview'), `
              ${field('ps-lp-install', t('project.settings_lp_install'), lp.install, { optional: true, placeholder: 'npm ci' })}
              ${field('ps-lp-command', t('project.settings_lp_command'), lp.command, { optional: true, placeholder: 'npm start' })}
              ${field('ps-lp-url', t('project.settings_lp_url'), lp.url, { optional: true, placeholder: 'http://localhost:5173' })}`,
              `<div class="ps-group-lead">${helpHtml(t('projects.how_to_run_a_run_s'))}</div><div id="ps-lp-detected" class="muted small pj-lp-detected hidden"></div>`)}
            ${group(t('project.settings_group_checks'), checks(p))}
            ${group(t('project.settings_group_runs'), `
              ${check('ps-ignore-scripts', 'project-ignore-scripts', t('projects.install_without_scripts'), t('projects.install_without_scripts_hint'), p.ignoreInstallScripts !== false)}
              ${check('ps-prefer-repo-workflows', 'project-prefer-repository-workflows', t('projects.prefer_repository_workflows'), t('projects.prefer_repository_workflows_hint'), p.preferRepositoryWorkflows)}
              ${check('ps-delete-branch', 'project-delete-branch-after-merge', t('projects.delete_branch_after_merge'), t('projects.delete_branch_after_merge_hint'), p.deleteBranchAfterMerge)}
              ${autoMerge(p)}`)}
            <div id="ps-ways-of-working" class="ps-block"></div>
            ${group(t('project.settings_group_danger'), row('ps-remove', t('project.settings_remove'),
              `<button type="button" id="ps-remove" class="btn sm ghost danger" data-testid="project-remove">${esc(t('project.settings_remove'))}</button>`, { hint: t('project.settings_remove_hint'), tight: true }))}`)}
        </div>
        <div id="ps-savebar" class="ps-savebar hidden" role="region" aria-label="${esc(t('project.settings_unsaved_region'))}" data-testid="project-settings-savebar">
          <b id="ps-savebar-count"></b>
          <ul id="ps-savebar-list" class="ps-changes"></ul>
          <p id="ps-error" class="error small" role="alert"></p>
          <div class="ps-savebar-actions">
            <button type="button" id="ps-discard" class="btn ghost" data-testid="project-settings-discard">${esc(t('project.settings_discard'))}</button>
            <button type="submit" id="ps-save" class="btn primary" data-testid="project-settings-save">${esc(t('common.save'))}</button>
          </div>
        </div>
      </form>
    </div>`;
  }

  // the parts that follow a change: the menu's summaries, the rows, the parameters and the save bar; `typing` (a
  // text parameter being typed) keeps the parameters' boxes and redraws only around them
  function refresh({ typing = false } = {}) {
    const p = cur.p;
    cur.how.refreshed();
    cur.how.paint();
    const set = (sel, html) => { const el = $(sel); if (el) el.innerHTML = html; };
    set('#ps-menu', menu(p));
    set('#ps-workflows', workflowsBody(p));
    if (typing) refreshParamsInPlace(p);
    else set('#ps-params', paramsSection(p));
    const list = changes(p);
    set('#ps-savebar-list', list.map((c) => `<li class="ps-change" data-testid="savebar-change">${esc(c.text)}</li>`).join(''));
    const count = $('#ps-savebar-count');
    if (count) count.textContent = t('project.settings_unsaved', { count: list.length });
    $('#ps-savebar')?.classList.toggle('hidden', !list.length);
  }

  function openSection(id) {
    cur.section = id;
    cur.how.close(); // #608: a question left open is left unanswered
    for (const s of SECTIONS) $(`#ps-sec-${s}`)?.classList.toggle('hidden', s !== id);
    refresh();
    onSectionCb?.();
  }

  function onClick(e) {
    const el = e.target?.closest?.('[data-ps-act]');
    if (!el || !cur) return;
    const { psAct: act, kind, key, value } = el.dataset;
    if (act === 'section') openSection(el.dataset.section);
    else if (act.startsWith('how-')) cur.how.click(act, el);
    else if (act === 'kind') { cur.kind = kind; refresh(); }
    else if (act === 'param') {
      const def = workflowOf(cur.p, kind)?.inputs?.[key] || {};
      setDraft(kind, key, def.type === 'boolean' ? value === 'true' : value);
      refresh();
    } else if (act === 'reset') { resetDraft(kind, key); refresh(); } else if (act === 'pick') {
      for (const [k, input, v] of fillsOf(cur.p, kind, value)) setDraft(k, input, v);
      if (kind === 'fix' || kind === 'release') cur.picks = { ...cur.picks, [kind]: value };
      refresh();
    } else if (act === 'type-filter') { cur.types.filter = el.dataset.filter; refresh(); } else if (act === 'type-restore') {
      cur.types = { ...cur.types, types: {}, restored: true };
      refresh();
    } else if (act === 'type-mode' && loaded?.workflows) {
      cur.types.types = window.ProjectSettingsTypes.setMode(cur.p, cur.types, loaded.workflows, el.dataset.type, value);
      refresh();
    }
  }

  // a parameter typed in a text box (not an enum); every other field of the form is a fields change, but the
  // project's workflows list (#ps-project-workflows: its selects save on their own, its search finds a workflow) and the
  // open question of How it works (#608: asking the Oracle, filtering the branches)
  function onFieldChange(e) {
    const el = e.target;
    if (!cur || el?.closest?.('#ps-project-workflows, #ps-how')) return;
    if (el?.dataset?.psInput) {
      const { kind, psInput: key } = el.dataset;
      const def = workflowOf(cur.p, kind)?.inputs?.[key] || {};
      const v = String(el.value || '').trim();
      if (!v) { if (hasOwn(kind, key)) resetDraft(kind, key); } else setDraft(kind, key, def.multiple ? v.split(',').map((s) => s.trim()).filter(Boolean) : v);
      refresh({ typing: true });
      return;
    }
    // #291: a type's workflow picked: the project's choice, in the draft until Save
    if (el?.dataset?.psType) {
      if (loaded?.workflows) cur.types.types = window.ProjectSettingsTypes.pick(cur.p, cur.types, loaded.workflows, el.dataset.psType, String(el.value || ''));
      refresh();
      $(`[data-testid="settings-type-workflow-${el.dataset.psType}"]`)?.focus?.(); // the redraw replaced the select
      return;
    }
    if (el?.id === 'ps-docs-push') cur.pushTouched = true; // #799 the person's own choice: never drawn over
    if (el?.id === 'ps-docs') docsPushShown();
    if (el?.id === 'ps-auto-merge') $('#ps-auto-merge-box')?.classList.toggle('hidden', !el.checked); // #422
    cur.dirty = true;
    refresh();
  }

  // What the folder declares or is detected to run with (#115): "Use it" fills Local preview
  async function detect(p) {
    const box = $('#ps-lp-detected');
    const folder = $('#ps-folder')?.value.trim();
    if (!box || !folder || p.localPreview?.command || typeof api.suggestLocalPreview !== 'function') return;
    let s = null;
    try { s = await api.suggestLocalPreview(folder); } catch { /* an unreadable folder suggests nothing */ }
    if (!s?.command || !cur || cur.id !== p.id) return;
    box.innerHTML = `${esc(t('project.settings_detected'))} ${runAppCommandHtml(s)}${s.url ? ` · ${esc(s.url)}` : ''} <span class="muted">${t('projects.from_value', { value: esc(s.from || 'the folder') })}</span>
      <button type="button" class="btn sm ghost" id="ps-lp-use">${esc(t('projects.use_it'))}</button>`;
    box.classList.remove('hidden');
    $('#ps-lp-use').onclick = () => {
      $('#ps-lp-install').value = s.install || '';
      $('#ps-lp-command').value = s.command;
      $('#ps-lp-url').value = s.url || '';
      cur.detected = s;
      cur.dirty = true;
      box.classList.add('hidden');
      refresh();
    };
  }

  // the project's workflow picks with the rows' new picks (the variant a fix or a release runs with)
  function picksPatch(p) {
    const picks = Object.entries(cur.picks).filter(([kind, v]) => v && v !== savedPick(p, kind));
    if (!picks.length) return {};
    const list = clone(p.workflows || []);
    const listed = Array.isArray(list) ? list : [];
    for (const [kind, variant] of picks) {
      const name = window.DefaultWorkflow.kindWorkflowName(p, p.manifest, kind);
      const at = listed.find((w) => w?.name === name);
      if (at) at.variant = variant;
      else listed.push({ name, variant });
    }
    return { workflows: listed };
  }

  async function save(e, p, box) {
    e?.preventDefault?.();
    const val = (id) => String($(id)?.value || '').trim();
    const command = val('#ps-lp-command');
    // the fields show install / command / URL; a monorepo app's folder and the env are kept
    const kept = cur.detected?.command === command ? cur.detected : p.localPreview || {};
    const base = val('#ps-base');
    const checks = checkCommandOf(val);
    const patch = {
      name: val('#ps-name'), description: val('#ps-description'), repo: val('#ps-repo'), folder: val('#ps-folder'),
      localPreview: { cwd: kept.cwd, env: kept.env, install: val('#ps-lp-install'), command, url: val('#ps-lp-url') },
      ignoreInstallScripts: !!$('#ps-ignore-scripts')?.checked,
      preferRepositoryWorkflows: !!$('#ps-prefer-repo-workflows')?.checked,
      deleteBranchAfterMerge: !!$('#ps-delete-branch')?.checked,
      productionBranch: val('#ps-production-branch') || null,
      ...autoMergePatch(p, val),
      docs: docsOf(val),
      runDefaults: { base_branch: base || null, base_behind: val('#ps-base-behind') || null, ...(checks === shownChecks(p) ? {} : { check_command: checks }), ...cur.how.runDefaults() },
      // #267: this project's workflow parameters of every kind (the engine keeps the workflow's project: true ones)
      workflowInputs: clone(cur.draft),
      ...picksPatch(p),
      ...cur.how.patch(), // #608: the answers with no setting of their own, the sensitive paths
      // #291: the workflow of each issue type (and the Feature / Fix entries they carry)
      ...(loaded?.workflows ? window.ProjectSettingsTypes.patch(p, cur.types, loaded.workflows) : {}),
    };
    $('#ps-error').textContent = '';
    if (!patch.name) { $('#ps-error').textContent = t('project.settings_name_required'); return; }
    // an empty folder would resolve to the engine's own folder: the project keeps one
    if (!patch.folder) { $('#ps-error').textContent = t('project.settings_folder_required'); return; }
    const btn = $('#ps-save');
    btn.disabled = true;
    try {
      patch.runDefaults = { ...await defaultsNow(p), ...patch.runDefaults };
      const saved = await api.updateProject(p.id, patch);
      const record = saved && typeof saved === 'object' ? saved : { ...p, ...patch };
      state.projects = (state.projects || []).map((x) => (x.id === p.id ? { ...x, ...record } : x));
      if (state.pv?.id === p.id) state.pv.project = { ...(state.pv.project || {}), ...record };
      window.CurrentProject?.refresh?.();
      window.WorkflowInputs.forgetHints(p.id); // #50: the Start panel reads the saved defaults
      cur.dirty = false;
      loaded = null; // the detected values and the kinds' workflows are read again
      window.ProjectSettingsHow.forget();
      showToast(t('project.settings_saved', { name: record.name || patch.name }));
      show({ ...p, ...record }, box, { force: true });
    } catch (err) {
      $('#ps-error').textContent = errMsg(err);
    } finally {
      btn.disabled = false;
    }
  }

  // the workflows and the detected values, once per project; a redraw once they are read
  async function load(p) {
    if (loaded?.id === p.id) return;
    loaded = { id: p.id, workflows: null, hints: null, docs: null };
    const [workflows, hints, docs] = await Promise.all([
      Promise.resolve().then(() => api.listWorkflows?.({ projectId: p.id })).catch(() => []),
      Promise.resolve().then(() => api.projectInputHints?.(p.id)).catch(() => null),
      Promise.resolve().then(() => api.docsLocation?.(p.id)).catch(() => null), // #308
    ]);
    if (loaded.id !== p.id) return;
    const localize = (w) => window.WorkflowInputs.localized?.(w) || w;
    loaded = { id: p.id, workflows: (Array.isArray(workflows) ? workflows : []).map(localize), hints, docs: docs || null };
    if (cur?.id === p.id) {
      refresh();
      showChecks(p, hints);
      // #308 the manifest's note and the push switch follow docs:location, the section's fields left as they are
      const box = $('#ps-docs-source');
      if (box) box.innerHTML = manifestNote(cur.p);
      const select = $('#ps-docs');
      if (select && manifestDeclared(cur.p)) {
        const picked = select.value;
        select.outerHTML = docsSelect(cur.p);
        const next = $('#ps-docs');
        if (picked && next && Array.from(next.options || []).some((o) => o.value === picked)) next.value = picked;
      }
      // #652 the switch follows the manifest's team rule (#799 and the default), unless the person moved it
      const push = $('#ps-docs-push-box');
      const value = $('#ps-docs')?.value || '';
      if (push && !cur.pushTouched) { push.innerHTML = pushControls(cur.p, pickedRepo(), value); cur.pushFor = value; }
      docsPushShown();
    }
  }

  // #486: the project's workflows (project-workflows.js) live in the Workflows section: the box moves in, and back
  // out before a redraw replaces the section
  // the Ways of working interview (#487, project.js's card) lives in the Advanced section the same way (owner,
  // 2026-12-03: no card left under the settings page)
  function moveWorkflowsList(box, into) {
    for (const [sel, slotSel] of [['#project-workflows', '#ps-project-workflows'], ['.pv-wow', '#ps-ways-of-working']]) {
      const el = $(sel);
      const slot = into ? $(slotSel) : box;
      try {
        if (!el || !slot || el.parentNode === slot) continue;
        if (into) slot.appendChild(el);
        else box.after?.(el);
      } catch { /* a page without it */ }
    }
  }

  // the fields the page shows: the page redraws on run events, the form only when these change
  const signature = (p) => JSON.stringify([p.name, p.description, p.repo, p.folder, p.localPreview, p.runDefaults?.base_branch, p.runDefaults?.base_behind, p.runDefaults?.check_command, p.runDefaults?.test_command, p.productionBranch || null,
    p.ignoreInstallScripts !== false, !!p.preferRepositoryWorkflows, !!p.deleteBranchAfterMerge, autoMergeOf(p), p.sensitivePaths || null, p.onboarding || null, p.runDefaults?.mode, p.runDefaults?.tests_where, p.docs || null, p.workflowInputs || null, p.workflowKinds || null, p.workflows || null, p.workModel || null]);

  const hasChanges = () => !!cur && (cur.dirty || (loaded ? changes(cur.p).length > 0 : false));

  // section (#622): the menu's item (How it works, General, Advanced) opens the form on that section
  function show(p, box, { open = false, force = false, section = null } = {}) {
    if (!p || !box) return;
    const asked = SECTIONS.includes(section) ? section : null;
    // unsaved changes of this project, or the same saved values, stay as they are (the focus too)
    const sig = signature(p);
    if (!force && cur?.id === p.id && (hasChanges() || cur.sig === sig) && box.querySelector?.('#ps-form')) {
      if (asked && asked !== cur.section) openSection(asked);
      if (open) box.scrollIntoView?.({ block: 'start' });
      return;
    }
    // another project keeps the open section (#622: the header's project changed on General stays on General)
    const keep = cur?.id === p.id ? { section: cur.section, kind: cur.kind } : { section: cur?.section || 'how', kind: 'feature' };
    if (asked) keep.section = asked;
    // saved fields changed (a kind's workflow picked in the list, a save): the workflows and hints are read again
    if (cur?.id === p.id && cur.sig !== sig && loaded?.id === p.id) { loaded = null; window.ProjectSettingsHow.forget(); }
    cur?.how.destroy();
    cur = { id: p.id, p, dirty: false, detected: null, sig, ...keep, saved: clone(p.workflowInputs), draft: clone(p.workflowInputs), picks: {}, pushTouched: false, pushFor: docsValue(p),
      types: { types: {}, restored: false, filter: cur?.id === p.id ? cur.types?.filter || 'all' : 'all' } };
    cur.how = window.ProjectSettingsHow.create(howHost(p));
    moveWorkflowsList(box, false);
    box.innerHTML = markup(p);
    moveWorkflowsList(box, true);
    const form = $('#ps-form');
    form.oninput = onFieldChange;
    form.onchange = onFieldChange;
    form.onclick = onClick;
    // Enter in the workflows list's search finds a workflow, it never saves the page
    form.onsubmit = (e) => {
      if (document.activeElement?.closest?.('#ps-project-workflows')) { e?.preventDefault?.(); return; }
      save(e, p, box);
    };
    $('#ps-save').onclick = (e) => { e?.preventDefault?.(); save(e, p, box); };
    $('#ps-discard').onclick = () => show(p, box, { force: true });
    $('#ps-checks-on').onchange = (e) => { $('#ps-checks').disabled = !$('#ps-checks-on').checked; onFieldChange(e); };
    // #742: Remove asks in the confirm modal (project-remove.js); a removed project leaves its page for Projects
    $('#ps-remove').onclick = async () => { if (await window.ProjectRemove?.remove(p)) window.Actions?.call('showProjects'); };
    $('#ps-pick').onclick = async () => {
      const d = await api.pickFolder();
      if (!d) return;
      $('#ps-folder').value = d;
      cur.dirty = true;
      refresh();
      detect({ ...p, localPreview: null });
    };
    if (open) box.scrollIntoView?.({ block: 'start' });
    refresh();
    detect(p);
    if (loaded?.id === p.id) showChecks(p, loaded.hints);
    load(p);
    window.ProjectSettingsHow.load(p, () => { if (cur?.id === p.id) refresh(); }); // #608: on its own, the other sections do not wait
  }

  window.ProjectSettings = {
    onSection: (cb) => { onSectionCb = cb; },
    section: () => cur?.section || 'how',
    show,
  };
})();
