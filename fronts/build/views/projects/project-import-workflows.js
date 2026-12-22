/* global state */
// @ts-check
// #291, #607: the workflow each kind of issue runs, as the import's end saves it.
// window.ProjectImportWorkflows({ cur, project }) gives the import, over its state (`cur()`: types, the person's picks
// { <issue type>: { name, inputs } }; manifest; repoWorkflows; onboarding):
// - rows(set) → DefaultWorkflow.typeRows with the choices over the project's set ({ workflows, defaultWorkflow }), one per
//   issue type; options(row) its select's [value, label]s: the installed workflows that take a task, then the row's own
//   and default names; pick(type, name, set): the person's choice (the default's or the analysis's own name drops it);
// - changed(set): the rows whose workflow is not the type's default (what the line says);
// - set({ ci, e2e, mode, order, release }) → { workflows, defaultWorkflow }: the project's workflows with these answers: the
//   repository's own when it has any (#142), its default the one of that way of working, else the app's feature, fix and
//   release with their variant, the manifest's default first (#790); a project of today keeps its set, its variants in
//   the new mode;
// - patch(project, set, mode): `workflowKinds` (and defaultWorkflow) to save over the record's: the analysis's adjustments
//   and the person's picks (DefaultWorkflow.kindsPatch for Feature and Fix, #791), and every entry's own mode following
//   the answer when the way of working changed; {} when nothing changes.
// Uses page-state.js's state, window.DefaultWorkflow and window.OnboardingModel.

(function () {
  /** @param {{ cur: () => any, project: () => any }} deps */
  window.ProjectImportWorkflows = function ({ cur, project }) {
    const DW = window.DefaultWorkflow;
    const M = window.OnboardingModel;
    const installed = () => ((typeof state !== 'undefined' && Array.isArray(state.workflows)) ? state.workflows : []).filter((/** @type {any} */ w) => !w.error);
    const files = () => DW.workflowFiles(installed());
    const own = () => cur().types || {};
    // the analysis's adjustments by type ({ name, inputs, reason })
    const adjustments = () => Object.fromEntries((cur().onboarding?.jobs?.profile?.profile?.typeAdjustments || [])
      .filter((/** @type {any} */ a) => a?.type && a.name).map((/** @type {any} */ a) => [a.type, a]));

    /** @returns {Record<string, { name: string, inputs: any }>} */
    function picked() {
      /** @type {Record<string, any>} */
      const out = {};
      for (const [type, a] of [...Object.entries(adjustments()), ...Object.entries(own())]) out[type] = { inputs: { ...(a.inputs || {}) }, name: a.name };
      return out;
    }
    const rowsOf = (/** @type {Record<string, any>} */ choices, /** @type {any} */ set) => {
      const kinds = Object.fromEntries(Object.entries(choices).map(([type, e]) => [DW.kindOfType(type), e]));
      return DW.typeRows({ ...(project() || {}), ...set, workflowKinds: { ...(project()?.workflowKinds || {}), ...kinds } }, cur().manifest, files());
    };
    const rows = (/** @type {any} */ set) => rowsOf(picked(), set);
    const options = (/** @type {any} */ row) => DW.typeChoices(row, installed()).map((/** @type {any} */ c) => [c.name, c.name]);
    const changed = (/** @type {any} */ set) => rows(set).filter((/** @type {any} */ r) => r.name !== r.defaultName);

    /** @param {string} type @param {string} name @param {any} set */
    function pick(type, name, set) {
      if (!Object.hasOwn(DW.TYPE_DEFAULTS, type)) return;
      const types = { ...own() };
      delete types[type];
      const { [type]: _mine, ...base } = picked();
      if (adjustments()[type]) base[type] = adjustments()[type];
      if (rowsOf(base, set).find((/** @type {any} */ r) => r.type === type)?.name !== name) types[type] = { inputs: {}, name };
      cur().types = types;
    }

    /** @param {{ ci: any, e2e: boolean, mode: string, order: string, release: string }} a */
    function set({ ci, e2e, mode, order, release }) {
      const manifest = cur().manifest?.errors?.length ? null : cur().manifest;
      const record = project() || {};
      const repo = M.repoWorkflowEntries(cur().repoWorkflows);
      if (repo.length) {
        return {
          defaultWorkflow: M.repoModeWorkflow(repo, mode) || manifest?.default || M.repoDefaultWorkflow(repo, mode),
          workflows: repo.map((/** @type {any} */ e) => ({ category: e.category || 'build', name: M.repoWorkflowName(e), origin: 'repository' })),
        };
      }
      if (cur().today && record.workflows?.length) {
        const moded = (/** @type {any} */ w) => {
          if (w.name === 'release' && w.variant) return { ...w, variant: release };
          return DW.modeOfVariant(w.variant) ? { ...w, variant: w.variant.replace(/^(local|remote|fork)/, mode) } : w;
        };
        return { defaultWorkflow: record.defaultWorkflow, workflows: record.workflows.map(moded) };
      }
      const categoryOf = (/** @type {string} */ name) => installed().find((/** @type {any} */ w) => M.repoWorkflowName(w) === name)?.category || 'build';
      /** @type {Record<string, string>} */
      const variants = { feature: `${mode}-${order === 'before' ? 'e2e' : 'code'}`, fix: `${mode}-${e2e ? 'e2e' : 'code'}`, release };
      const workflows = Object.entries(variants).map(([name, variant]) => ({
        category: categoryOf(name), name, origin: 'bundled', variant, ...(name === 'release' && M.PROFILE.ci.includes(ci) ? { ci } : {}),
      }));
      return { defaultWorkflow: manifest?.default || record.defaultWorkflow || 'feature', workflows };
    }

    /** @param {any} record @param {any} chosen set()'s @param {string} mode */
    function patch(record, chosen, mode) {
      const base = { ...record, ...chosen };
      const before = rowsOf({}, chosen);
      /** @type {Record<string, any>} */
      const tuned = {};
      /** @type {Record<string, any>} */
      const others = {};
      for (const [type, e] of Object.entries(picked())) {
        const kind = DW.typeKind(type);
        if (kind && own()[type]) tuned[kind] = e;
        // an adjustment to what the type already runs is not written
        else if (!kind && before.find((/** @type {any} */ r) => r.type === type)?.name !== e.name) others[DW.kindOfType(type) || type] = e;
      }
      const out = Object.keys(tuned).length ? DW.kindsPatch(base, cur().manifest, tuned) : {};
      /** @type {Record<string, any>} */
      const kinds = { ...(out.workflowKinds || record?.workflowKinds || {}), ...others };
      // the way of working answered is the one every kind runs with, whatever the record's entries said
      const moved = kinds.feature?.inputs?.mode && kinds.feature.inputs.mode !== mode;
      if (moved) for (const [kind, e] of Object.entries(kinds)) if (e.inputs?.mode) kinds[kind] = { ...e, inputs: { ...e.inputs, mode } };
      return moved || out.workflowKinds || Object.keys(others).length ? { ...out, workflowKinds: kinds } : {};
    }

    return { changed, options, patch, pick, rows, set };
  };
}());
