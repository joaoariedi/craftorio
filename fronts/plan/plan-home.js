// The Design & Plan front's Home card (phase 3 of docs/reorganisation-study-2026-10.md, decision 5;
// the kit's home-cards.js): the flow strip's Inbox, Discovery and Ready stages with their counts, and
// the "What needs you" rows of the discovery cards whose thread ends with a question (e.g. a grill-me
// question), each with Answer, which opens the Inbox on the card (a card still in the Inbox) or the
// Discovery board; #566: the documents whose write-doc run waits at a gate, each by its title, opening the
// document's editor (window.DocsActions, views/docs/docs.js) in place of the run's gate row; #568: a plan whose issues
// were created off the Roadmap (DocModel.itemState plan-accepted), opening the plan on its Roadmap step. A composition without this front shows none of it. Uses the globals of app.js
// (showView, viewRegistry) at call time and the Inbox's window.InboxActions (views/inbox/inbox.js).
(function () {
  // the cards whose question waits: a card that left the Inbox needs the Discovery board (#261) to be answered;
  // #215: neither while it is a lab screen hidden by Developer mode (view-registry.js viewAvailable; Home
  // leaves out the stages of such a screen too)
  const canAnswer = (c) => viewAvailable(c.column === 'inbox' ? 'inbox' : 'discovery');
  // the button of a waiting document, by the document its run writes
  const DOC_OPEN = { intent: 'docs.open_intent', plan: 'docs.open_plan', spec: 'docs.open_spec' };
  const inColumns = (own, columns) => (own.cards || []).filter((c) => columns.includes(c.column));

  window.HomeCards.register({
    id: 'plan',
    order: 10,
    async read({ projectId, api, list, read }) {
      const [inbox, cards, waiting, docsOf] = await Promise.all([
        read(() => projectId && api.listDiscoveryCards(projectId, 'inbox')),
        read(() => projectId && viewAvailable('discovery') && api.listDiscoveryCards(projectId)),
        read(() => projectId && api.listDiscoveryWaiting(projectId)),
        read(() => projectId && viewAvailable('docs') && api.listDocItems(projectId)),
      ]);
      return { inbox: list(inbox), cards: list(cards), waiting: list(waiting), docs: list(docsOf) };
    },
    stages: [
      { id: 'inbox', order: 10, view: 'inbox', entries: (own) => own.inbox || [] },
      { id: 'discovery', order: 20, view: 'discovery', entries: (own) => inColumns(own, ['triage', 'shape', 'define']) },
      { id: 'ready', order: 30, view: 'discovery', entries: (own) => inColumns(own, ['ready']) },
    ].map((stage) => ({ ...stage, count: (own) => stage.entries(own).length })),
    needs(own, d, shell) {
      // #566 one way back: a document whose write-doc run waits at a gate of this app is listed by its title and
      // opens the document's editor; its run's generic gate row ("Open run") gives way to it (replacesGate)
      const gates = new Set(shell?.gates || []);
      const docs = (own.docs || []).filter((it) => it.runId && it.runDoc && gates.has(it.runId)).map((it) => ({
        kind: 'gate', order: 10, since: null, replacesGate: it.runId,
        title: it.title || it.item, detail: t('docs.open_to_validate'),
        button: { label: DOC_OPEN[it.runDoc] ? t(DOC_OPEN[it.runDoc]) : t('dashboard.open_document'), attr: 'data-home-doc', value: it.runId, primary: true },
      }));
      // #568 a plan whose issues were created but are off the Roadmap (its run ended): its Roadmap step waits for me
      const toPlace = (own.docs || []).filter((it) => !gates.has(it.runId) && window.DocModel?.itemState(it).state === 'plan-accepted').map((it) => ({
        kind: 'gate', order: 10, since: null,
        title: it.title || it.item, detail: t('docs.badge_plan_accepted'),
        button: { label: t('docs.open_plan'), attr: 'data-home-plan', value: it.item, primary: true },
      }));
      return docs.concat(toPlace, (own.waiting || []).filter(canAnswer).map((c) => ({
        kind: 'card', order: 30, since: c.question?.ts || null,
        title: c.title || t('dashboard.discovery_card'), detail: [c.question?.author, c.question?.text].filter(Boolean).join(': '),
        button: { label: t('dashboard.answer'), attr: 'data-home-card', value: c.id, primary: true },
      })));
    },
    runDestination(own, runId) {
      const doc = (own.docs || []).find((it) => it.runId === runId && it.item && it.runDoc);
      if (doc && window.DocsActions) return { attr: 'data-home-doc', value: runId, label: t('dashboard.open_document') };
    },
    actions: {
      // #566: the document's editor, not the run screen
      'data-home-doc': (runId, own) => {
        const it = (own.docs || []).find((x) => x.runId === runId);
        return it ? window.DocsActions?.openDoc(it.item, it.runDoc, { runId }) : showView('docs');
      },
      // #568: the plan's editor, on its Roadmap step
      'data-home-plan': (item) => window.DocsActions?.openDoc(item, 'plan'),
      // Answer: the Inbox with the card open, else the Discovery board
      'data-home-card': (id, own) => {
        const card = (own.waiting || []).find((c) => c.id === id);
        return card?.column === 'inbox' ? window.InboxActions?.openCard(id) : showView('discovery');
      },
    },
  });
})();
