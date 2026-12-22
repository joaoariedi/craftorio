// Backlog › Roadmap kept live without redrawing it (#491) and the base check's card (#465), used by
// backlog-roadmap.js (re-exported as BacklogRoadmap.patch / mergeState) and backlog.js's liveReload.
// patch: the list drawn again with its item rows kept in place; mergeState: the light backlog:state
// (packages/engine/domains/backlog/backlog.js backlogState) merged into the Backlog shown, or null when only the full read can
// tell; readLight: that state read with its key and mark; baseCheckHtml / baseCheckTerm: the "Base check since HH:MM · <commit>" line in the
// roadmap header's activity band (#750) and its read-only log terminal ("View terminal", term-dock.js termAction);
// statsHtml: the header's numbers band (#750) from RoadmapSummary.stats; activityHtml: its activity band (the base check, the
// pause note, the known base failures, a done roadmap's disabled stages left out); testedHtml: an item's "no tests" badge (#71);
// proposalButtonHtml / proposalDrawerHtml: the header's "Ask the Product Owner for a proposal" and its drawer (#405).
// Uses app.js globals (esc, t).
(() => {
  // the list drawn again with its item rows kept: when the same items are in the same stages and
  // order, each row ([data-item]) keeps its element and only its attributes and content change, so a
  // live refresh never replaces the row under the owner's pointer and scroll; an item or a stage added,
  // removed or moved draws the whole list. Answers whether the rows were kept.
  function patch(list, markup) {
    const tpl = document.createElement('template');
    tpl.innerHTML = markup;
    if (!tpl.content?.querySelectorAll || !list?.querySelectorAll) {
      list.innerHTML = markup;
      return false;
    }
    const rows = (root) => [...root.querySelectorAll('.rm-item[data-item]')];
    const order = (els) => els.map((el) => `${el.dataset.stage}:${el.dataset.item}`).join('|');
    const before = rows(list);
    const after = rows(tpl.content);
    const stages = (root) => root.querySelectorAll('.rm-stage').length;
    if (!before.length || order(before) !== order(after) || stages(list) !== stages(tpl.content)
      || new Set(after.map((el) => el.dataset.item)).size !== after.length) {
      list.innerHTML = markup;
      return false;
    }
    after.forEach((fresh, k) => {
      const row = before[k];
      setAttributes(row, fresh);
      if (row.innerHTML !== fresh.innerHTML) row.innerHTML = fresh.innerHTML;
    });
    // the rest of the list is reconciled down from it (#481): a stage (or the bar) drawn the same keeps its
    // element, and so does every part around it, so a stage's header and its ⋮ button are not replaced
    // under the owner's pointer and keyboard by a refresh that changed only the bar or another stage (the
    // list's one child, div.rm, holds them all)
    reconcile(list, tpl.content);
    // a row inside a part drawn again: its own element goes back in place of the fresh one
    after.forEach((fresh, k) => { if (list.contains(fresh)) fresh.replaceWith(before[k]); });
    return true;
  }

  function setAttributes(el, fresh) {
    for (const a of [...el.attributes]) if (!fresh.hasAttribute(a.name)) el.removeAttribute(a.name);
    for (const a of [...fresh.attributes]) if (el.getAttribute(a.name) !== a.value) el.setAttribute(a.name, a.value);
  }

  // `parent`'s children made like `freshParent`'s, keeping each element that has the same tag (its
  // attributes set, its children reconciled in turn) and never taking a kept one out of the page: an
  // element taken out loses the keyboard focus, even when put back. A form field that changed is replaced
  // (its value is a property); a different number of children replaces them all.
  const FIELD = /^(INPUT|TEXTAREA|SELECT)$/;
  function reconcile(parent, freshParent) {
    const olds = [...parent.childNodes];
    const news = [...freshParent.childNodes];
    if (olds.length !== news.length) {
      parent.replaceChildren(...news);
      return;
    }
    olds.forEach((old, k) => {
      const fresh = news[k];
      if (old.isEqualNode(fresh)) return;
      if (old.nodeType === 1 && old.nodeName === fresh.nodeName && !FIELD.test(old.nodeName)) {
        setAttributes(old, fresh);
        reconcile(old, fresh);
      } else old.replaceWith(fresh);
    });
  }

  // each item's status, runs and live run, the stages' pauses, the roadmap's state, the
  // refresh banner and the base check. Null when only the whole Backlog can tell: the stages were
  // edited (`shape`), a stage or an item the screen does not know, an item that ended (its error, PR
  // and costs come with the full read), an item on another run (its workflow, steps and agents come
  // with the full read) or the roadmap's state changed.
  const shape = (stages) => (stages || []).map((s) => `${s.id}:${(s.items || []).map((x) => x.id).join(',')}`).join('|');
  function mergeState(data, light) {
    const r = data?.roadmap;
    const lr = light?.roadmap;
    if (!r || !lr || (r.shape && lr.shape !== r.shape) || lr.state !== r.state) return null;
    if (shape(r.stages) !== shape(lr.stages)) return null;
    const live = window.RoadmapModel?.LIVE_ITEM_STATES;
    if (!live) return null;
    const items = new Map(lr.stages.flatMap((s) => s.items.map((x) => [x.id, x])));
    const stale = r.stages.some((s) => s.items.some((x) => {
      const l = items.get(x.id);
      return l.runId !== (x.runId || null) || (l.status !== (x.status || null) && !live.has(l.status));
    }));
    if (stale) return null;
    const pauses = new Map(lr.stages.map((s) => [s.id, s.pause]));
    return {
      ...data,
      refresh: light.refresh ? { ...data.refresh, ...light.refresh } : data.refresh,
      baseCheck: light.baseCheck ?? null,
      roadmap: {
        ...r,
        updatedAt: lr.updatedAt,
        scope: lr.scope,
        pausedBy: lr.pausedBy,
        error: lr.error,
        memoryHold: lr.memoryHold, // #128
        stages: r.stages.map((s) => {
          const merged = s.items.map((x) => {
            const { run, status, runId, runs, waiting, actualUsd, actualApprox, pr, tested } = items.get(x.id);
            return { ...x, status, runId, runs, waiting, ...(actualUsd != null ? { actualUsd, actualApprox } : {}), ...(run ? { run: { ...x.run, ...run } } : {}), ...(pr ? { pr } : {}), ...(tested ? { tested } : {}) };
          });
          // #615: a live run's new cost moves the stage's total (its items' actualUsd summed)
          const actualUsd = window.RoadmapModel.stageActualUsd(merged) ?? s.actualUsd;
          return { ...s, pause: pauses.get(s.id) || undefined, items: merged, ...(actualUsd != null ? { actualUsd, actualApprox: window.RoadmapModel.stageActualApprox(merged) } : {}) };
        }),
      },
    };
  }

  // backlog.js's live reload: the light state, its key without the timers that move every second
  // (`elapsed`), and its `mark`, the roadmap's stages and `updatedAt` (whether a full read is needed)
  async function readLight(api, id) {
    const light = await api.getBacklogState(id).catch(() => null);
    const lr = light?.roadmap;
    return {
      key: `${id}:${JSON.stringify(light, (k, v) => (k === 'elapsed' ? undefined : v))}`,
      light,
      mark: lr ? `${id}:${lr.shape}:${lr.updatedAt}` : null,
    };
  }

  // the base check (#405) after a local merge: "running since HH:MM on <commit>" while its suite runs,
  // then green or red with the count; its log follows live in a read-only terminal either way.
  // `clock`: the roadmap's HH:MM in the owner's time zone. The terminal's inline message is kept per
  // check (`termMsg`), since the bar is drawn again on every live reload
  // #750: a line of the header's activity band: a spinner while it runs (or waits), its name, "since HH:MM · <commit>"
  // (the commit in mono), then "View terminal" (the dock's read-only tab: what "Live terminal" did, termAction)
  let termMsg = null;
  // #645: a wait for the machine's suite slot ({ holder, place, ahead }): the place in the line and who is ahead
  function slotWaitText({ holder, place, ahead }) {
    if (!place) return t('backlog_roadmap.base_check_waiting');
    const names = (ahead || []).join(', ');
    return t(1 < place ? 'backlog_roadmap.suite_slot_place' : 'backlog_roadmap.suite_slot_next', { holder: holder || '?', place, ahead: names });
  }
  function baseCheckHtml(c, clock) {
    if (!c?.status) return '';
    const commit = String(c.commit || '').slice(0, 8);
    const busy = c.status === 'running' || c.status === 'waiting';
    const text = c.status === 'running' ? `${esc(t('backlog_roadmap.base_check_since', { time: clock(c.startedAt) }))}<code>${esc(commit)}</code>`
      // #527: another run's whole suite holds the machine's suite slot
      : esc(c.status === 'waiting' ? slotWaitText(c)
        : c.status === 'green' ? t('backlog_roadmap.base_check_green', { commit })
          : c.status === 'red' ? t('backlog_roadmap.base_check_red', { count: c.failures ?? 0, commit })
            : c.status === 'no_tests' ? t('backlog_roadmap.base_check_no_tests', { commit }) // #71
              : t('backlog_roadmap.base_check_failed', { error: c.error || '' }));
    const msg = termMsg?.key === `${c.commit}:${c.startedAt}` ? termMsg : null;
    return `<div class="rm-base-check rm-head-line small" data-testid="base-check-card" data-status="${esc(c.status)}"><span class="${busy ? 'rm-spin' : 'rm-head-mark'}" aria-hidden="true"></span><b>${t('backlog_roadmap.base_check')}</b> <span class="muted" title="${esc(c.commit || '')}">${text}</span><span class="spacer"></span><span class="muted${msg?.error ? ' error' : ''}" data-term-msg data-check="${esc(`${c.commit}:${c.startedAt}`)}">${esc(msg?.text || '')}</span><button class="btn sm ghost" type="button" data-term="base-check" title="${esc(t('backlog_roadmap.follow_the_base_check_log'))}">${t('backlog_roadmap.view_terminal')}</button></div>`;
  }
  // #71: an item whose run tested nothing because the project has no tests (#81: or no test runner)
  const TESTED_TEXTS = {
    'no test command': () => [t('backlog_roadmap.item_no_test_command'), t('backlog_roadmap.item_no_test_command_tip')],
    'no tests': () => [t('backlog_roadmap.item_no_tests'), t('backlog_roadmap.item_no_tests_tip')],
  };
  const testedHtml = (x) => {
    const [label, tip] = TESTED_TEXTS[x.tested]?.() || [];
    return label ? `<span class="badge" data-testid="roadmap-item-tested" title="${esc(tip)}">${esc(label)}</span>` : '';
  };
  // #750: the header's numbers band (rm-head-stats) from RoadmapSummary.stats, each column a muted label, the value and a muted
  // detail, the column always there. #405: Planned (what is left) and Done, each "in N stages" (nothing said for none), Forecast
  // ("No planned items" with nothing left, "—" while no item left has an estimate) and Spent, always with its unit. `minutes`: the
  // view's time format; `money`: the view's money format (the interface's locale, I18n.formatCost)
  function statsHtml(roadmap, { minutes, money }) {
    const s = window.RoadmapSummary?.stats(roadmap);
    if (!s) return '';
    const I = window.I18n;
    // #143 Show costs in › Tokens: the forecast and the spent in tokens (input + output, RoadmapSummary.stats: forecastTokens,
    // spent.tokens); local figures, the stats object and the view's `money` stay as they are
    const inTokens = !!I?.costsInTokens(typeof state !== 'undefined' ? state?.settings : null);
    const forecast = inTokens ? s.forecastTokens && { minutes: s.forecastTokens.minutes, amount: s.forecastTokens.tokens } : s.forecast && { minutes: s.forecast.minutes, amount: s.forecast.usd };
    const spent = s.spent && (inTokens ? { since: s.spent.since, approx: false, amount: s.spent.tokens } : { since: s.spent.since, approx: s.spent.approx, amount: s.spent.usd });
    const cost = inTokens ? (n) => I.formatTokenCost(n || 0) : money;
    const missingItems = inTokens && s.forecastTokens ? s.forecastTokens.withoutTokenItems || [] : s.withoutEstimate;
    const none = missingItems.length ? t('backlog_roadmap.summary_without_estimate', { count: missingItems.length }) : '';
    const noneTip = none ? t('backlog_roadmap.summary_without_estimate_tip', { items: missingItems.map((x) => x.title).join(', ') }) : '';
    const col = (label, value, detail, tip = '') => `<div class="rm-head-stat" data-testid="roadmap-stat"${tip ? ` title="${esc(tip)}"` : ''}><small class="muted" data-testid="roadmap-stat-label">${esc(label)}</small><strong data-testid="roadmap-stat-value">${esc(value)}</strong><small class="muted" data-testid="roadmap-stat-detail">${esc(detail || '')}</small></div>`;
    const inStages = (n) => (n ? t('backlog_roadmap.stat_in_stages', { count: n }) : '');
    const { done } = s;
    return `<div class="rm-head-stats" data-testid="roadmap-stats">${[
      col(t('backlog_roadmap.stat_planned'), t('backlog_roadmap.items_count', { count: s.left.items }), inStages(s.left.stages)),
      col(t('backlog_roadmap.stat_done'), I?.formatNumber(done.items) ?? String(done.items), inStages(done.stages)),
      col(t('backlog_roadmap.stat_forecast'), forecast ? `≈ ${minutes(forecast.minutes)}` : s.left.items ? '—' : t('backlog_roadmap.stat_no_planned_items'), forecast ? `≈ ${cost(forecast.amount)}${none ? ` · ${none}` : ''}` : none, [t('backlog_roadmap.summary_tip'), noneTip].filter(Boolean).join('\n')),
      col(t('backlog_roadmap.stat_spent'), spent ? `${spent.approx ? '≈ ' : ''}${cost(spent.amount)}` : cost(0), t('backlog_roadmap.stat_so_far'), [spent?.since ? t('backlog_roadmap.summary_spent_tip', { date: String(spent.since).slice(0, 10) }) : '', spent?.approx ? t('run_list.cost_approx_tip') : ''].filter(Boolean).join('\n')),
    ].join('')}</div>`;
  }
  // #750: band 3 (rm-head-activity), only while a task runs or a warning shows ('' with nothing): the base check (a green one, or one with no tests, a
  // minute after it ended, since the engine keeps its last state; red or failed stays as a warning), then the amber lines: a pause
  // not from a failure (budget cap with its buttons, a stage run alone that ended, a release on hold; a failure is the error
  // alert, #270), the base's known failures (`failures`, the view's #405 list) and a done roadmap's open disabled stages (`offOpen`)
  const GREEN_CHECK_MS = 60 * 1000;
  function activityHtml(r, data, { clock, pausedByFailure, failures, offOpen }) {
    const bc = data?.baseCheck;
    const check = ['green', 'no_tests'].includes(bc?.status) && !(Date.now() - Date.parse(bc.endedAt || '') < GREEN_CHECK_MS) ? null : bc;
    const night = r.budget?.period === 'night';
    const note = r.error && !pausedByFailure ? `<div class="${r.state === 'paused' ? 'warn-text' : 'error'} small rm-head-line">${esc(r.error)}${r.state === 'paused' && r.budget ? `<span class="spacer"></span><button class="btn sm primary" type="button" data-rm="budget-raise" title="${esc(t(night ? 'backlog_roadmap.budget_raise_night_tip' : 'backlog_roadmap.budget_raise_day_tip'))}">${t(night ? 'backlog_roadmap.raise_for_tonight' : 'backlog_roadmap.raise_for_today')}</button> <button class="btn sm ghost" type="button" data-rm="budget-resume" title="${esc(t(night ? 'backlog_roadmap.budget_ignored_night_tip' : 'backlog_roadmap.budget_ignored_day_tip'))}">${t('backlog_roadmap.resume_anyway')}</button>` : ''}</div>` : '';
    const leftOut = r.state === 'done' && offOpen ? `<div class="small muted rm-head-line" data-testid="roadmap-left-out">${t('backlog_roadmap.done_disabled_stages_left_out', { count: offOpen })}</div>` : '';
    // #128: a real start the memory guard holds (the engine's text, with the floor and where to change it)
    const memory = r.memoryHold ? `<div class="warn-text small rm-head-line" data-testid="roadmap-memory-hold">${esc(r.memoryHold)}</div>` : '';
    const act = [baseCheckHtml(check, clock), note, memory, failures, leftOut].filter(Boolean).join('');
    return act ? `<div class="rm-head-activity" data-testid="roadmap-activity">${act}</div>` : '';
  }
  // #405: the Product Owner proposal, a button of the header's state band opening a drawer whose field has a visible label;
  // Replace the roadmap / Add to roadmap (data-rm="replace" / "propose") read #rm-proposal as before (backlog-roadmap.js proposeClicked)
  const proposalButtonHtml = () => `<button class="btn sm ghost" type="button" data-rm-proposal-open data-testid="rm-proposal-open">${esc(t('backlog_roadmap.ask_po_for_proposal'))}</button>`;
  function proposalDrawerHtml(open) {
    if (!open) return '';
    const title = t('backlog_roadmap.proposal_drawer_title');
    return `<div class="drawer-backdrop" data-rm-proposal-close></div><aside class="drawer open rm-proposal-drawer" data-testid="rm-proposal-drawer" aria-label="${esc(title)}">
      <div class="drawer-head"><h2 class="drawer-title">${esc(title)}</h2><button class="btn sm ghost" type="button" data-rm-proposal-close aria-label="${esc(t('common.close'))}">${window.Icons.icon('close')}</button></div>
      <div class="drawer-body"><p class="small muted">${esc(t('backlog_roadmap.paste_the_product_owner_s_build'))}</p>
        <label class="rm-proposal-label small" for="rm-proposal">${esc(t('backlog_roadmap.proposal_field_label'))}</label>
        <textarea id="rm-proposal" rows="12" class="mono small" spellcheck="false"></textarea></div>
      <div class="drawer-foot modal-actions"><button class="btn sm ghost" type="button" data-rm="replace">${esc(t('backlog_roadmap.replace_the_roadmap'))}</button><button class="btn sm primary" type="button" data-rm="propose">${esc(t('backlog_roadmap.add_to_roadmap'))}</button></div>
    </aside>`;
  }
  async function baseCheckTerm({ ctx, target }, btn) {
    const msg = await termAction(btn, { sessionId: ctx.projectId, runId: null, label: t('backlog_roadmap.base_check') });
    const line = target.closest('.rm-base-check')?.querySelector('[data-term-msg]');
    if (line) {
      termMsg = { key: line.dataset.check, text: msg.text, error: !!msg.error };
      line.textContent = msg.text;
      line.classList.toggle('error', !!msg.error);
    }
  }

  window.BacklogLive = {
    activityHtml,
    baseCheckHtml,
    baseCheckTerm,
    mergeState,
    patch,
    proposalButtonHtml,
    proposalDrawerHtml,
    readLight,
    slotWaitText,
    statsHtml,
    testedHtml,
  };
})();
