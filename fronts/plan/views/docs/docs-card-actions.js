// #319 a Documents card's action (data-action, the actions DocModel.itemState names): the documents' open in the
// editor (a gate's answer focused there: the owner confirms it, never the card), the build's on their own screens
// (VIEW_OF), a run's on the run screen. docs.js (the Documents screen) calls DocsCardActions.run with its own
// steps (openDoc). Uses app.js's showView and DocsList (docs-list.js).
// #369 a card never runs a document's step (create the issues, write the spec or the plan, send for review):
// open-intent, open-spec, open-plan and edit open the document, whose next step (the plan's sign-off, #331) is in
// front there.
(() => {
  const VIEW_OF = { merge: 'pulls', 'view-pr': 'pulls', 'open-roadmap': 'roadmap', 'view-issues': 'backlog', 'create-release': 'releases' };
  const GATE_OF = { accept: 'accept', signoff: 'accept', back: 'revise', 'back-to-edit': 'revise' };
  const RUN_ACTIONS = ['open-run', 'answer', 'retry', 'view-error'];

  // id: the action; it: the listed item; steps { openDoc(item, doc, runId), openStep(id, { item }) }
  // #568 a plan's issues off the Roadmap (`roadmap`): the editor at the plan's Roadmap step, as the editor's own step
  function run(id, it, steps) {
    if (!it) return undefined;
    const { item } = it;
    if (id === 'roadmap' && steps.openStep) return steps.openStep('roadmap', { item });
    if (VIEW_OF[id]) return showView(VIEW_OF[id]);
    if (id === 'open-site') return it.release?.url ? window.open(it.release.url, '_blank', 'noopener') : undefined;
    const runId = RUN_ACTIONS.includes(id) ? it.build?.runId : id === 'resume' ? it.runId : null;
    if (runId) return window.showRun(runId);
    // the rest opens the document the item's run writes, else its latest one (at its gate when it has one)
    const doc = DocsList.actionDoc(it);
    return steps.openDoc(item, doc, DocsList.runOf(it, doc)).then(() => GATE_OF[id] && document.querySelector(`[data-docs-gate="${GATE_OF[id]}"]`)?.focus?.());
  }

  window.DocsCardActions = {
    run,
  };
})();
