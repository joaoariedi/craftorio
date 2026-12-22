/* global api, costInTokens, esc, fmtTokCost, t */
// #74, #607: what the analyses that run once the project is active may cost, said on the import's end before the
// click. window.ProjectImportCosts({ cur, renderSoon }) gives the import, over its state (`cur()`: onboarding, model,
// estimate, estimateTokens, profileEstimate, estimatedFor):
// - readEstimates(): api.seedEstimate (the ways of working's) and api.architectureEstimate (the project map's, from the
//   other projects when this one has none), once per project; each on its own, a failed read is not known; a new project
//   reads none: nothing of it is analysed (project-import-summary.js activate);
// - html(): import-summary-cost: the total (OnboardingModel.costSummary) and each analysis's part; an estimate nobody has
//   is said as not known, never as $0; no analysis that calls a model: said as free. #582: the README's short AI turn
//   (an AI connected, a README read) is a part said as not known, left out of the total. #143: with Show costs in › Tokens,
//   the estimated tokens (input + output); #778: with their dollars next to them, and import-summary-spent says what the
//   import spent so far (the Oracle's answers, the README's turn, the analyses that told their cost).
// Uses app.js globals (api, esc, t), usage-widget.js's costInTokens and fmtTokCost, window.I18n and window.OnboardingModel.

(function () {
  // the analyses that may call a model
  const COSTED = ['profile', 'projectMap'];

  window.ProjectImportCosts = function ({ cur, renderSoon }) {
    const isNew = () => cur().model.source === 'new';
    const nearEmpty = () => cur().onboarding?.readings?.tests?.facts?.some((/** @type {any} */ f) => f.key === 'near_empty');
    const canAnalyze = () => !isNew() && !nearEmpty();
    const loading = () => cur().estimate === undefined || cur().profileEstimate === undefined;
    // an analysis that calls no model
    const isFree = (id) => id === 'profile' && cur().profileEstimate?.free === true;
    const usdOf = (id) => (id === 'profile' ? cur().profileEstimate?.usd ?? null : cur().estimate ?? null);
    const tokensOf = (id) => (id === 'profile' ? cur().profileEstimate?.tokens ?? null : cur().estimateTokens ?? null);

    // #582: the docs reading's one short AI turn on the README, paid on Activate: an AI connected, a README read, no turn yet.
    // Nobody estimates it: its part is said as not known and the total says it leaves it out.
    function readmeTurn() {
      const c = cur();
      const docs = c.onboarding?.readings?.docs;
      if (c.noAgent || docs?.status !== 'done' || docs.turn || !Array.isArray(docs.facts)) return false;
      const read = docs.facts.find((/** @type {any} */ f) => f?.key === 'docs_read');
      return docs.facts.some((/** @type {any} */ fact) => fact.key === 'readme') || (Array.isArray(read?.value) && read.value.some((/** @type {any} */ name) => /(^|\/)readme[^/]*$/i.test(String(name))));
    }

    // #778: what this import spent so far: the Oracle's answers (cur().spentUsd), the README's turn and the analyses
    // that told their cost; null while nothing told one
    function spentUsd() {
      const c = cur();
      const costs = [c.spentUsd, c.onboarding?.readings?.docs?.turn?.costUsd, ...Object.values(c.onboarding?.jobs || {}).map((/** @type {any} */ j) => j?.costUsd)]
        .map((n) => (n == null ? NaN : Number(n))).filter((n) => Number.isFinite(n) && n > 0);
      return costs.length ? costs.reduce((s, n) => s + n, 0) : null;
    }
    // said only once something was spent
    const spentLine = () => {
      const usd = spentUsd();
      return usd == null ? '' : `<p class="muted small" data-testid="import-summary-spent">${esc(t('project_import.cost_spent', { amount: window.I18n.formatCost(usd) }))}</p>`;
    };

    function html() {
      const note = (text, parts = '') => `<div class="pi-note pi-cost" data-testid="import-summary-cost" role="status"><p>${esc(text)}</p>${parts ? `<p class="muted small">${esc(parts)}</p>` : ''}${spentLine()}</div>`;
      if (nearEmpty()) return note(t('project_import.near_empty_missing'));
      if (isNew()) return note(t('project_import.cost_free'));
      if (loading()) return note(t('project_import.cost_reading'));
      const ids = COSTED.filter((id) => !isFree(id));
      const readme = readmeTurn() ? t('project_import.cost_part', { amount: t('onboarding.cost_not_known'), name: t('project_import.cost_readme') }) : '';
      if (!ids.length) return readme ? note(t('project_import.cost_unknown'), readme) : note(t('project_import.cost_free'));
      const inTokens = costInTokens() && ids.some((id) => tokensOf(id) != null);
      const sum = (/** @type {(id: string) => any} */ of) => window.OnboardingModel.costSummary(ids.map((id) => ({ checked: true, estimate: of(id), id }))).total;
      // #778: tokens with their dollars next to them (when known), never tokens alone
      const said = (/** @type {any} */ tokens, /** @type {any} */ usd) => {
        if (!inTokens) return usd == null ? t('onboarding.cost_not_known') : window.I18n.formatCost(usd);
        if (tokens == null) return usd == null ? t('onboarding.cost_not_known') : window.I18n.formatCost(usd);
        return usd == null ? fmtTokCost(tokens) : t('project_import.cost_with_usd', { tokens: fmtTokCost(tokens), usd: window.I18n.formatCost(usd) });
      };
      const total = inTokens ? sum(tokensOf) : sum(usdOf);
      const parts = [...ids.map((id) => t('project_import.cost_part', { amount: said(tokensOf(id), usdOf(id)), name: t(`onboarding.job_${id}`) })), readme].filter(Boolean).join(' · ');
      if (total == null) return note(t('project_import.cost_unknown'), parts);
      return note(`${t('project_import.cost_line', { total: said(inTokens ? total : null, sum(usdOf)) })}${readme ? ` ${t('onboarding.cost_partial')}` : ''}`, parts);
    }

    function readEstimates() {
      const c = cur();
      const pid = c?.projectId;
      if (!pid || !canAnalyze() || c.estimatedFor === pid) return;
      c.estimatedFor = pid;
      const read = (call, apply) => {
        const answer = (r) => {
          if (cur() !== c || c.projectId !== pid) return;
          apply(r);
          renderSoon();
        };
        Promise.resolve().then(call).then(answer, () => answer(null));
      };
      read(() => api.architectureEstimate?.(pid, { others: true }), (r) => {
        c.estimate = Number.isFinite(r?.estimate?.usd) ? r.estimate.usd : null;
        c.estimateTokens = Number.isFinite(r?.estimate?.tokens) ? r.estimate.tokens : null;
      });
      read(() => api.seedEstimate?.({ projectId: pid, seedId: 'ways-of-working' }), (r) => {
        c.profileEstimate = { free: r?.free === true, tokens: Number.isFinite(r?.tokens) ? r.tokens : null, usd: Number.isFinite(r?.costUsd) ? r.costUsd : null };
      });
    }

    return { canAnalyze, html, readEstimates };
  };
}());
