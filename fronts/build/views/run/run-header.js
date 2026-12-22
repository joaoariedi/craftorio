// @ts-check
// Run details: status and its actions, identity and controls, compact progress, then tabs.
// #785: under the failure banner, #run-retro-note: the quiet line on a finished run whose automatic retrospective
// did not finish (api.runRetrospectives), with a link to that retrospective.

// A failed check can still be polling. Keep the run's actual status separate from its visual tone.
const RUN_CHECK_ERRORS = new Set(['run.watcher_failed_log', 'run.watcher_failed_running', 'run.watcher_infra_again', 'run.watcher_queue_stuck']);
function runTone(status, wait) {
  if (status === 'failed' || status === 'interrupted' || (status === 'running' && RUN_CHECK_ERRORS.has(wait))) return 'error';
  if (status === 'waiting' || status === 'paused' || status === 'cancelled') return 'warning';
  return status === 'success' ? 'success' : 'info';
}

function runWaitLabel(step) {
  return step.draft ? `${runWaitText(step)} · ${t('run.pr_draft_testing')}` : runWaitText(step);
}

// The tab row's status banner and id (#412: they left the top bar), its Stop and Pause (run-controls.js).
// Redesign (2026-11-28): a live run at a human gate reads "Waiting for you" (data-status="waiting"), as the
// run chat and the Roadmap say it (StatusPill); a simulated run says so once, with the badge by its title.
// The minimap sits beside the tabs.
function renderRunTabRow() {
  const r = state.run;
  const v = selectedView();
  const pill = $('#run-screen-status');
  const st = r?.status || 'idle';
  const waiting = st === 'running' && !v?.past && v?.approvals?.size > 0;
  pill.dataset.status = waiting ? 'waiting' : st;
  // #184: a step that names its wait (ci polling a PR with no check yet) says it instead of "Running"
  const last = st === 'running' && !waiting && !v?.past ? v?.trail?.steps?.at(-1) : null;
  pill.className = 'run-status-banner';
  pill.dataset.tone = runTone(pill.dataset.status, last?.wait);
  pill.setAttribute('role', 'status');
  pill.textContent = last?.wait ? runWaitLabel(last) : StatusPill.statusLabel(st, { waiting });
  if (st === 'paused' && r.pause?.step) {
    const names = window.runStepNames?.(r) ?? r.stepNames;
    const route = [r.pause.step, r.pause.next].filter(Boolean).map((id) => agentLabel(id, names));
    pill.textContent += ' · ' + route.join(' → ');
  }
  pill.title = pill.textContent;
  $('#run-screen-id').textContent = r?.id || '';
  renderRunControls(r);
  const button = $('#btn-stop');
  if (!button.dataset.glyph) {
    button.innerHTML = runControlIcon('stop', t('run.stop'));
    button.dataset.glyph = 'stop';
  }
  renderRunProgressRow(v);
  // Gate cards and the failure notice render synchronously after this header.
  if (typeof queueMicrotask === 'function') queueMicrotask(renderRunOracle);
}

// Keep the gate's actual options, feedback and confirmation. Only the engine can recommend one.
function runOracleAdvice(advice, options) {
  if (advice?.state !== 'ready' || typeof advice.reason !== 'string' || !advice.reason.trim()) return null;
  if (options && !runAdvisedOption(options, advice)) return null;
  return advice;
}

// #767: the gate as its card shows it: the Oracle's ready advice naming one of its options is its one recommendation
// (the top block, the pre-selected radio, Confirm and data-recommend follow it); the gate as recorded otherwise. The
// engine sends the advice; nothing is guessed (#724).
function runGateAdvised(g, advice = g?.oracleAdvice) {
  const shape = gateShapeOf(g);
  const a = runOracleAdvice(advice, shape.options);
  const choice = runAdvisedOption(shape.options, a);
  if (!choice) return g;
  const base = g.shape && typeof g.shape === 'object' ? g.shape : { what: shape.what, details: shape.details, before: shape.before };
  return { ...g, shape: { ...base, recommend: { option: choice.id, reason: a.reason, by: 'oracle' }, no_recommendation: '' } };
}

// #767: the gate option the Oracle's advice names (by its key or its id), null when none
function runAdvisedOption(options, advice) {
  if (advice?.option == null) return null;
  return options.find((o) => o.key === advice.option || String(o.id) === String(advice.option)) || null;
}

function confirmRunChoice(card, b, answer) {
  const oracle = card._oracleRecommendation;
  const clicked = b.getAttribute('aria-label') || b.textContent;
  return oracle
    ? confirmDialog(clicked + '?', t('run.oracle_recommends', { answer: oracle.label, reason: oracle.reason, clicked }), clicked)
    : confirmGateAnswer(selectedView().approvals.get(card.dataset.approval), answer);
}

function keepGatePick(parent) {
  const field = parent.querySelector('.run-gate-feedback');
  return parent._manualPick || parent._feedbackState?.edited || field?.value || (field && document.activeElement === field);
}

// #767: the workflow paints the initial default. Advice may arrive later, after
// the person has picked an option or typed. Keep the live controls in place.
function syncRunGateAdvice(parent, shape, advice, gate = null) {
  const card = parent.closest('.run-gate');
  const choice = runAdvisedOption(shape.options, advice);
  const recommendation = choice ? { ...choice, reason: advice.reason } : null;
  const key = recommendation?.key ?? shape.recommend?.key;
  const previous = card._oracleRecommendation;
  card._oracleRecommendation = recommendation;
  if (!previous && !recommendation) return;
  if (key) card.dataset.recommend = key;
  else delete card.dataset.recommend;
  const preserve = keepGatePick(parent);
  let selected;
  for (const button of parent.querySelectorAll('.gate-option .gate-choice')) {
    const option = button.closest('.gate-option');
    const on = !!key && !button.dataset.intent && (button.dataset.choice ?? gateKeyOf(button.dataset.answer)) === key;
    option.classList.toggle('recommended', on);
    button.classList.toggle('primary', on);
    for (const el of [option, button]) {
      if (on) el.dataset.recommended = 'true';
      else delete el.dataset.recommended;
    }
    if (on) selected = button;
  }
  if (!key && !preserve) {
    const checked = parent.querySelector('.gate-option-radio:checked');
    gatePickedButton(parent)?.setAttribute('aria-checked', 'false');
    if (checked) checked.checked = false;
    const confirm = parent.querySelector('[data-gate-confirm]');
    if (confirm) { confirm.disabled = true; confirm.textContent = t('gate_panel.confirm'); }
  }
  const radio = selected?.closest('.gate-option').querySelector('.gate-option-radio');
  if (!preserve && radio && !radio.disabled && !radio.checked) {
    radio.checked = true;
    gatePickOption(parent, radio);
  }
  if (gate) repaintGateRecommendation(parent, gate, recommendation ? advice : null);
  return selected;
}

// #767: the card's top recommendation says the one recommendation (the Oracle's when it advised, runGateAdvised), and
// no option but the recommended one keeps the workflow's Recommended badge and its "Why" (the Oracle's option wears
// the Oracle's badge): never two recommendations that disagree
function repaintGateRecommendation(parent, gate, advice) {
  const html = gateRecommendationHtml(runGateAdvised(gate, advice));
  const top = parent.querySelector('[data-testid="gate-recommendation"]');
  if (top && html) top.outerHTML = html;
  else if (top) top.remove();
  else if (html) parent.querySelector('[data-testid="gate-what"]')?.insertAdjacentHTML('afterend', html);
  for (const mark of parent.querySelectorAll('.gate-recommended-badge, .gate-option-why')) {
    if (advice || !mark.closest('.gate-option')?.classList.contains('recommended')) mark.remove();
  }
}

// Suggest a draft only for the recommended text option. Keep user edits when
// advice arrives late, changes, or the person switches between options.
function bindRunOracleDraft(parent, column, advice, recommended) {
  const field = parent.querySelector('.run-gate-feedback');
  const feedback = parent.querySelector('[data-gate-feedback]');
  const confirm = parent.querySelector('[data-gate-confirm]');
  if (!confirm) return () => {};
  if (!field) return () => {};
  const draft = typeof advice.draft === 'string' ? advice.draft.trim() : '';
  const suggestion = document.createElement('aside');
  suggestion.className = 'run-oracle-draft';
  const heading = document.createElement('b');
  heading.textContent = t('gate_panel.recommended_badge');
  suggestion.append(heading, draft);
  const wasHidden = feedback?.classList.contains('hidden');
  const saved = parent._feedbackState ||= { edited: false, value: '', auto: false };
  function edit() {
    saved.edited = true;
    saved.auto = false;
    saved.value = field.value;
    suggestion.hidden = !draft || field.value === draft;
  }
  function sync() {
    const selected = gatePickedButton(parent);
    const needsText = !!selected?.dataset.needsText;
    const active = selected === recommended && (!feedback || needsText);
    if (feedback) {
      feedback.classList.toggle('hidden', !needsText);
      if (!needsText) {
        if (!saved.auto && field.value) saved.value = field.value;
        field.value = '';
        saved.auto = false;
      } else if (!field.value && saved.value) field.value = saved.value;
    }
    if (saved.auto && !active) {
      field.value = '';
      saved.auto = false;
    }
    if (active && draft && !saved.edited && !field.value) {
      field.value = draft;
      saved.auto = true;
    }
    suggestion.hidden = !draft || (active && field.value === draft);
  }
  if (draft) column.append(suggestion);
  if (field.value && !saved.auto) edit();
  field.addEventListener('input', edit);
  parent.addEventListener('change', sync);
  sync();
  return () => {
    field.removeEventListener('input', edit);
    parent.removeEventListener('change', sync);
    if (saved.auto) field.value = '';
    saved.auto = false;
    if (feedback) feedback.classList.toggle('hidden', wasHidden);
  };
}

// #729: the banner's advice (key banner) and the wait's (key wait) are kept apart: a run that waited for checks
// and then failed never shows the wait's "nothing to decide yet" on its failure banner. Checks still running is
// the normal wait (#739: no banner): its advice shows only once the wait passed its limit and names an option.
function runBannerAdvice(run, last) {
  if (run.status === 'failed') return run.bannerAdvice || run.oracleAdvice;
  if (run.status === 'paused') return run.pause?.oracleAdvice || run.oracleAdvice;
  if (run.status !== 'running') return null;
  if (last?.wait === 'run.watcher_failed_log') return last.oracleAdvice || run.waitAdvice || run.oracleAdvice;
  if (last?.wait === 'run.watcher_checks_running') {
    const advice = last.oracleAdvice || run.waitAdvice;
    return advice?.state === 'ready' && advice.option ? advice : null;
  }
  return null;
}


// #729: the banner's advice names the step to resume from by its id (the resume selector's), `resume_<step>` before
function runRecoveryStep(option, steps) {
  if (typeof option !== 'string' || !option) return null;
  return steps?.find(({ step }) => step && (option === step || option === 'resume_' + step))?.step || null;
}

function runRecoveryOptions(status, option, steps) {
  if (status === 'paused' && ['resume', 'stay_paused'].includes(option)) return ['resume', 'stay_paused'];
  if (status === 'failed' && runRecoveryStep(option, steps)) return [option, 'other'];
  return [];
}

// #729: the advice's reason in the interface language when the engine wrote it with a catalog key (a waiting
// state's "nothing to decide yet: …"); the model's own words otherwise
function runAdviceReason(advice) {
  const raw = typeof advice?.reason === 'string' ? advice.reason.replace(/\s+/g, ' ').trim() : '';
  const key = advice?.reason_key;
  if (typeof key !== 'string' || !key.startsWith('run.oracle_advice_wait_')) return raw;
  const params = advice.reason_params || {};
  const whatKey = typeof params.what_key === 'string' && params.what_key ? params.what_key : '';
  const what = whatKey && t(whatKey) !== whatKey ? t(whatKey) : raw.replace(/^nothing to decide yet: /, '');
  const said = key === 'run.oracle_advice_wait_limit' ? t('run.oracle_advice_wait_limit', { minutes: params.minutes ?? '', what }) : t('run.oracle_advice_wait_none', { what });
  return said && said !== key ? said : raw;
}

// #729: the Oracle's advice at a decision point, whatever its state (thinking, ready, none, failed): what it
// recommends leads (the option as the screen names it), then its one-sentence reason and what it checked.
// optionLabel: the recommended option's label, only when it is a real option the screen offers.
function runOracleAdviceBlock(advice, level, optionLabel) {
  const states = window.OracleAdviceContract?.STATES || [];
  const state = states.includes(advice?.state) ? advice.state : 'none';
  const box = document.createElement('section');
  box.className = 'run-oracle-advice';
  box.setAttribute('data-testid', 'oracle-advice');
  box.dataset.state = state;
  box.dataset.option = optionLabel && state === 'ready' ? String(advice.option) : '';
  box.dataset.confidence = advice?.confidence || '';
  box.dataset.level = Number.isInteger(level) ? String(level) : '';
  box.setAttribute('aria-label', t('run.oracle_advice_recommends'));
  const head = document.createElement('b');
  head.className = 'run-oracle-advice-head';
  head.textContent = t(state === 'ready' && optionLabel ? 'run.oracle_advice_recommends' : `run.oracle_advice_${state === 'ready' ? 'none' : state}`);
  box.append(head);
  if (state === 'ready' && optionLabel) {
    const option = document.createElement('span');
    option.className = 'run-oracle-advice-option';
    option.setAttribute('data-testid', 'oracle-advice-option');
    option.textContent = optionLabel;
    head.append(' ', option);
  }
  const reason = runAdviceReason(advice);
  if (reason) {
    const p = document.createElement('p');
    p.className = 'run-oracle-advice-reason';
    p.setAttribute('data-testid', 'oracle-advice-reason');
    p.textContent = reason;
    p.title = reason;
    box.append(p);
  }
  const evidence = (Array.isArray(advice?.evidence) ? advice.evidence : []).filter((e) => typeof e?.label === 'string' && e.label.trim());
  if (evidence.length) {
    const list = document.createElement('ul');
    list.className = 'run-oracle-advice-evidence';
    for (const item of evidence) {
      const li = document.createElement('li');
      li.setAttribute('data-testid', 'oracle-advice-evidence');
      li.textContent = item.label.trim();
      if (item.ref) li.title = String(item.ref);
      list.append(li);
    }
    box.append(list);
  }
  return box;
}

// #729: the advice block of a decision point's column: the ready advice (naming a real option) with the option's
// label as the screen shows it (the gate's radio, else the step to resume from), else the latest raw advice
function runAdviceColumnBlock({ view, run, gate, advice, raw, level, recommended }) {
  if (!advice) return raw ? runOracleAdviceBlock(raw, level, '') : null;
  let optionLabel = '';
  if (gate) optionLabel = recommended?.closest('.gate-option')?.querySelector('.gate-option-radio')?.getAttribute('aria-label') || '';
  else {
    const step = runRecoveryStep(advice.option, view.trail?.steps) || String(advice.option || '').replace(/^resume_/, '');
    optionLabel = step ? agentLabel(step, window.runStepNames?.(run) ?? run.stepNames) : '';
  }
  return runOracleAdviceBlock(advice, level, optionLabel);
}

// #729: a failed run's advice from the resume selector (a run opened from the list, or one that ended before the
// advice event reached the screen). An ended run's advice comes later (the Oracle's batch, then its session) and
// reaches only events.jsonl, so the read repeats while the advice is missing or thinking and the run is on screen.
// The reads stop after a fixed count: a run that never gets an advice (before #729, muted, outside the wake-ups'
// scope) is read 8 times (2 minutes), one whose advice stays thinking 40 times (10 minutes).
const RUN_ADVICE_REREAD_MS = 15000;
const RUN_ADVICE_READS = { none: 8, thinking: 40 };
const runFetchedAdvice = new Map();
function runAdviceSettled(advice) {
  return !!advice && advice.state !== 'thinking';
}
function runAdviceRereads(entry) {
  return !runAdviceSettled(entry.advice) && entry.reads < RUN_ADVICE_READS[entry.advice ? 'thinking' : 'none'];
}
function readRunFailedAdvice(runId) {
  const entry = runFetchedAdvice.get(runId);
  entry.timer = 'reading';
  entry.reads += 1;
  Promise.resolve(api.resumeOptions(runId)).then((o) => {
    if (o?.oracleAdvice) entry.advice = o.oracleAdvice;
    const onScreen = selectedView()?.run?.id === runId;
    if (o?.oracleAdvice && onScreen) renderRunOracle();
    if (runAdviceRereads(entry) && onScreen) entry.timer = setTimeout(() => readRunFailedAdvice(runId), RUN_ADVICE_REREAD_MS);
    else entry.timer = null;
  }).catch(() => { entry.timer = null; /* the banner keeps its own Resume and Supervisor */ });
}
function runFailedAdvice(run) {
  if (!run?.id || run.status !== 'failed') return null;
  let entry = runFetchedAdvice.get(run.id);
  if (!entry && typeof api?.resumeOptions === 'function') {
    runFetchedAdvice.set(run.id, entry = { advice: null, timer: null, reads: 0 });
    readRunFailedAdvice(run.id);
  } else if (entry && !entry.timer && runAdviceRereads(entry) && typeof api?.resumeOptions === 'function') {
    // back on a run whose re-read stopped when it left the screen
    entry.timer = setTimeout(() => readRunFailedAdvice(run.id), RUN_ADVICE_REREAD_MS);
  }
  return entry?.advice || null;
}

// Keep the original resume controls and their confirmation dialogs as the execution path.
function mountRecoveryChoices(parent, run, advice, steps, badge, added) {
  const choices = runRecoveryOptions(run.status, advice.option, steps);
  if (!choices.length) return;
  const paused = run.status === 'paused';
  const action = parent.querySelector(paused ? '[data-pause-act="resume"]' : '#btn-banner-resume');
  if (!action) return;
  const list = document.createElement('div');
  list.className = 'run-recovery-options';
  list.setAttribute('role', 'radiogroup');
  list.setAttribute('aria-label', action.textContent);
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'btn primary';
  const step = paused ? '' : runRecoveryStep(advice.option, steps);
  const labels = paused ? [t('run.resume'), t('run.stay_paused')]
    : [t('resume_dialog.resume_from_step') + ' · ' + agentLabel(step, window.runStepNames?.(run) ?? run.stepNames), t('run.other_step')];
  for (const [i, value] of choices.entries()) {
    const row = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'run-recovery';
    radio.value = value;
    radio.checked = value === advice.option;
    const select = () => {
      // the banner's own button keeps its name (Resume from step…): it opens the dialog on the advised step
      confirm.textContent = paused ? labels[i] : i ? labels[i] : t('run.resume_from_step');
      confirm.onclick = () => {
        if (action.disabled) return;
        if (value === 'stay_paused') {
          // Staying paused is local. Keep Resume available without calling the engine.
          list.hidden = confirm.hidden = true;
          action.focus({ preventScroll: true });
        } else if (paused || i) action.click();
        else openResumeDialog(run.id, { step });
      };
    };
    radio.onchange = select;
    row.append(radio, labels[i]);
    if (radio.checked) {
      row.append(badge);
      select();
    }
    list.append(row);
  }
  action.before(list, confirm);
  added.push(list, confirm);
}

function mountGateColumn(parent, box, hasAdvice, ask) {
  // Keep the same decision column whether advice is ready, pending or unavailable.
  const side = parent.nextElementSibling?.matches('.run-gate-side') ? parent.nextElementSibling : null;
  const actions = parent.querySelector('.run-gate-actions');
  // #729: the chat with the Oracle is secondary, its launcher always sits under the advice
  const launcher = actions?.querySelector('[data-gate-oracle]');
  if (launcher) box.append(launcher);
  if (side) box.append(side);
  parent.classList.toggle('run-workflow', !hasAdvice);
  parent.classList.toggle('run-validation-solo', parent.classList.contains('run-validation') && !ask && !hasAdvice);
  return () => {
    if (side) parent.after(side);
    if (launcher) actions.append(launcher);
    parent.classList.remove('run-workflow');
  };
}

function runQuestionHandler(parent, gate, advice, shape, run, id, view) {
  if (!advice.reason && parent.querySelector('[data-gate-oracle]')) return undefined;
  const options = shape?.options || [];
  const title = shape?.what || run.error || $('#run-screen-status').textContent;
  return typeof api.askOracleQuestion === 'function' && !run.mock ? async (question) => {
    const answer = await api.askOracleQuestion({
      screen: gate ? 'gate' : 'run', subject: { id, kind: gate ? 'gate' : 'run' },
      question, title, lang: window.I18n.getLanguage(),
      options: options.map(({ id, label }) => ({ id, label })),
      facts: { step: gate?.step_id || view.trail?.steps?.at(-1)?.step, recommendation: advice.reason },
    });
    return answer?.text || window.OracleReadyAnswers.plainAnswer('failed');
  } : undefined;
}

// #729: the decision point's level (1-5) next to the gate's head or the failure banner's text
function mountOracleLevel(parent, chat, level, added) {
  if (!Number.isInteger(level) || level < 1 || level > 5) return;
  const label = document.createElement('span');
  label.className = 'run-oracle-level';
  label.textContent = t('run.oracle_level', { level });
  const head = parent.querySelector('.run-gate-head, .fail-banner-text') || chat;
  // next to the title, before the run/step line: the step id stays the head's last text
  const meta = head.querySelector(':scope > .mono');
  if (meta) meta.before(label); else head.append(label);
  added.push(label);
}

// An advised gate is a radio group: only its explicit confirmation sends the answer, labelled with the pick.
function bindGateConfirm(parent) {
  const confirm = parent.querySelector('[data-gate-confirm]');
  const originalLabel = confirm?.getAttribute('aria-label');
  function sync() {
    const picked = parent.querySelector('.gate-option-radio:checked')?.getAttribute('aria-label');
    if (!confirm || !picked || confirm.disabled) return;
    confirm.textContent = picked;
    confirm.setAttribute('aria-label', originalLabel || picked);
  }
  function onPick(event) {
    if (!event.target.matches('.gate-option-radio')) return;
    parent._manualPick = true;
    queueMicrotask(sync);
  }
  function pickChoice(event) {
    const choice = event.target.closest('.gate-option .gate-choice');
    if (!choice || choice.disabled || !confirm) return;
    const radio = choice.closest('.gate-option').querySelector('.gate-option-radio');
    if (!radio || radio.disabled) return;
    event.stopPropagation();
    radio.click();
    sync();
  }
  if (confirm) {
    parent.addEventListener('click', pickChoice);
    sync();
    parent.addEventListener('change', onPick);
  }
  return {
    sync,
    release() {
      parent.removeEventListener('click', pickChoice);
      parent.removeEventListener('change', onPick);
      if (!confirm || !originalLabel) return;
      const picked = parent.querySelector('.gate-option-radio:checked')?.getAttribute('aria-label');
      confirm.setAttribute('aria-label', originalLabel);
      confirm.textContent = picked ? originalLabel + ': ' + picked : originalLabel;
    },
  };
}

function renderRunOracle() {
  /** @typedef {Element & { _oracle?: { destroy(): void } }} AdvisedPanel */
  const notice = /** @type {Element & { _advised?: Set<AdvisedPanel> }} */ (document.querySelector('#view-run .run-notice'));
  if (!notice || !window.Question?.mount) return;
  const view = selectedView();
  const run = view?.run;
  const gates = [...(view?.approvals?.values() || [])];
  // #729: a failed run opened from the list still shows where the Oracle would resume (its gates are closed)
  const enabled = run && (!view.past || run.status === 'failed');
  const targets = new Set();
  // advice: the ready advice naming a real option (pre-selected); raw: the latest advice, whatever its state
  function mount(parent, gate, advice, shape, raw) {
    if (!parent || (!gate && !advice && !raw)) return;
    const hasAdvice = !!advice;
    advice ||= {};
    const level = gate?.level ?? advice.level ?? raw?.level;
    const id = gate?.approval_id || run.id;
    const key = JSON.stringify([run.id, id, level, raw?.state, raw?.reason, advice.option, advice.reason, advice.draft, advice.evidence, window.I18n.getLanguage()]);
    targets.add(parent);
    if (parent._oracle?.key === key && parent.querySelector('.run-oracle-column') && parent._oracle.intact()) return;
    parent._oracle?.destroy();
    const chat = document.createElement('div');
    chat.className = 'run-oracle-chat';
    const ask = runQuestionHandler(parent, gate, advice, shape, run, id, view);
    const added = [];
    mountOracleLevel(parent, chat, level, added);
    const badge = document.createElement('span');
    badge.className = 'run-oracle-mark';
    badge.innerHTML = window.Robots.svg('oracle', 'idle', { visor: true }) + esc(t('gate_panel.recommended_badge'));
    const recommended = gate && syncRunGateAdvice(parent, shape, hasAdvice ? advice : null, gate);
    if (hasAdvice && recommended) {
      recommended.querySelector('.gate-choice-label')?.after(badge);
      added.push(badge);
    } else if (!gate) {
      mountRecoveryChoices(parent, run, advice, view.trail?.steps, badge, added);
    }
    const confirmation = bindGateConfirm(parent);
    parent.classList.add('run-advised');
    const box = document.createElement('div');
    box.className = 'run-oracle-column';
    box.style.setProperty('--oracle-rows', String(Math.max(1, parent.childElementCount)));
    // #729: the advice leads the column (the option as the screen names it), the chat comes under it
    const adviceBlock = runAdviceColumnBlock({ view, run, gate, advice: hasAdvice ? advice : null, raw, level, recommended });
    if (adviceBlock) box.append(adviceBlock);
    box.append(chat);
    parent.append(box);
    const restoreColumn = mountGateColumn(parent, box, hasAdvice, ask);
    const clearDraft = bindRunOracleDraft(parent, box, advice, recommended);
    confirmation.sync();
    const instance = window.Question.mount(chat, { keepHistory: true, askLabel: t('run.oracle_ask'), ask });
    parent._oracle = { key, intact: () => added.every((el) => parent.contains(el)), destroy() {
      clearDraft();
      confirmation.release();
      instance.destroy();
      restoreColumn();
      box.remove();
      for (const el of added) el.remove();
      parent.classList.remove('run-advised', 'run-validation-solo');
      delete parent._oracle;
    } };
  }
  if (enabled && gates.length && !view.past) {
    for (const card of notice.querySelectorAll('.run-gate[data-approval]')) {
      const gate = gates.find((g) => g.approval_id === card.getAttribute('data-approval'));
      if (!gate) continue;
      const shape = gateShapeOf(gate);
      mount(card.querySelector('.run-gate-main') || card, gate, runOracleAdvice(gate.oracleAdvice, shape.options), shape, gate.oracleAdvice);
    }
  } else if (enabled) {
    const last = view.trail?.steps?.at(-1);
    // a failed run's own advice still thinking (hydrated from events.jsonl) gives way to the resume selector's read
    const own = runBannerAdvice(run, last);
    const advice = run.status === 'failed' && !runAdviceSettled(own) ? runFailedAdvice(run) || own : own || runFailedAdvice(run);
    mount(run.status === 'failed' ? $('#run-fail-banner') : notice, null, runOracleAdvice(advice, null), null, advice);
  }
  for (const old of notice._advised || []) if (!targets.has(old)) old._oracle?.destroy();
  notice._advised = targets;
}



// #646: what a step waits for and, once the engine says it, since when ("the PR's checks are running, since 13:41";
// with the date when it began on another day)
function runWaitText({ wait, waitSince }) {
  const at = waitSince ? new Date(waitSince) : null;
  if (!at || Number.isNaN(at.getTime())) return t(wait);
  const day = (d) => d.toLocaleDateString(uiLocale(), { timeZone: TimeZone.current() });
  const time = at.toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit', timeZone: TimeZone.current() });
  return t('run.wait_since', { what: t(wait), time: day(at) === day(new Date()) ? time : `${day(at)} ${time}` });
}

// #423: a live run that only waits holds no run slot ("Waiting · out of the queue"): at an open human gate, or in its
// PR monitor (#809) between fix rounds (a requested round works, or waits for a slot, until it is fixed or failed)
function runOnlyWaits(r, v) {
  if (r?.status !== 'running' || !v) return false;
  return v.approvals?.size > 0 || (!!v.prMonitor && v.prFixes?.at(-1)?.status !== 'requested');
}

// The run's title (editable, #84), what resumed it (#384), its PR, its tests' pill, the workflow, Simulated and
// read-only (a past run opened from disk), on the tab row after the tabs. Not redrawn while the title is edited.
// #407: the title is the end of a breadcrumb "Runs › workflow · #ref › title" whose "Runs" opens the Runs list
// (Workflows › Runs); the workflow's version and the full run id on hover.
// The breadcrumb's "#ref" of a run: its first issue's number, else the end of its id (unique, like a short commit)
function runCrumbRef(r) {
  const n = (r?.issues || [])[0]?.number ?? r?.issue?.number; // runInfo (app.js) gives the run its issues
  return `#${n ?? String(r?.id || '').slice(-8)}`;
}
function renderRunTitle(r) {
  const box = $('#run-screen-title');
  if (!box || box.querySelector('.run-title-input') === document.activeElement) return;
  const view = selectedView();
  const past = view.past;
  const monitorWait = view.prMonitor && !view.approvals?.size && !view.prMerge?.merged && !window.PrCard?.ended(view.prMonitor.state);
  const sep = '<span class="run-breadcrumb-sep" aria-hidden="true">›</span>';
  const crumb = `<nav class="run-breadcrumb" data-testid="run-breadcrumb" aria-label="${t('run.breadcrumb')}"><button type="button" class="link-btn" data-crumb-runs>${t('workflows.runs')}</button>${sep}`
    + `<span class="muted run-screen-wf" title="${esc(`${r.workflow || ''}${r.version ? ` v${r.version}` : ''} · ${r.id}`)}">${esc(r.workflow || '')} · <span class="mono">${esc(runCrumbRef(r))}</span></span>${sep}<b class="run-screen-name">${runTitleHtml(r)}</b></nav>`;
  const html = `${crumb}${StatusPill.resumedLink(resumedOfRun.get(r.id)?.by)} ${prBadge(r)}`
    + `${r.mock ? ` <span class="badge p-mock">${t('run.simulated')}</span>` : ''}`
    // #288: a breaking run (its input or a breaking issue): migration notes and a human gate before it lands
    + `${r.breaking ? ` <span class="badge p-breaking" data-testid="run-breaking-badge" title="${esc(t('issue_types.breaking_meaning'))}">${esc(t('issue_types.breaking'))}</span>` : ''}`
    // #495: a Refactor run's contract kind (move or change: what its tests may do); keep shows nothing
    + `${r.contract === 'move' || r.contract === 'change' ? ` <span class="badge" data-testid="run-contract-badge" title="${esc(t('workflow_texts.refactor_contract_desc'))}">${esc(t(`workflow_texts.refactor_contract_opt_${r.contract}`))}</span>` : ''}`
    + `${!past && runOnlyWaits(r, selectedView()) ? ` <span class="badge" data-testid="run-queue-state" title="${esc(t('run_slots.hint'))}">${esc(t(monitorWait ? 'pr_card.title' : 'run_slots.queue_state'))}</span>` : ''}`
    + `${past ? ` <span class="small muted run-screen-readonly" title="${t('run.opened_from_its_recorded_events_nothing')}">${t('run.read_only')}</span>` : ''}`;
  if (box._html === html) return;
  box._html = html;
  box.innerHTML = html;
  box.querySelectorAll('[data-testid="run-resumed-link"]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); showRun(a.dataset.run); }));
  const runs = box.querySelector('[data-crumb-runs]');
  if (runs) runs.onclick = () => showView('workflows', { tab: 'runs' });
}

// Use stable workflow names for the pictograms, independent of the UI language.
const RUN_PHASE_ICONS = new Map([
  ['develop', 'code'], ['fix', 'code'], ['review', 'search'], ['code_review', 'search'],
  ['analysis', 'search'], ['analyze', 'search'], ['tests', 'list-checks'], ['test', 'list-checks'],
  ['validate', 'monitor-check'], ['verify', 'monitor-check'], ['build', 'package'],
  ['merge', 'git-merge'], ['open pr', 'pull-request'], ['pr_monitor', 'pull-request'],
  ['ci', 'cog'], ['draft', 'pencil'], ['edit', 'pencil'], ['design', 'layers'],
]);
const RUN_STATION_GLYPH = {
  waiting: 'user', failed: 'alert', stopped: 'pause', back: 'undo',
  gate: 'user', skipped: 'minus', na: 'minus',
};
function runStationProgress(v, status) {
  const progress = v.trail?.steps || [];
  const last = progress.at(-1);
  const ciEvent = last?.step === 'ci' && status === 'running' && !v.past &&
    v.events?.findLast(e => e.type === 'step.started' || (e.step_id === 'ci' && ['step.waiting', 'step.finished', 'step.probe'].includes(e.type)));
  const polling = ciEvent?.type === 'step.waiting' && ciEvent.step_id === 'ci';
  return polling ? [...progress.slice(0, -1), { ...last, status: 'running', wait: last.wait || 'run.timeline_ci_wait' }] : progress;
}

function runStations(v) {
  const r = v?.run;
  if (!r || typeof RunProgress?.pipeline !== 'function') return [];
  const wf = (state.workflows || []).find((w) => w.file === r.file || w.name === r.workflow) || null;
  // the workflow as installed, else the steps its workflow.started recorded, else (#209: a workflow the
  // workspace does not have, as the Roadmap lane draws it) the steps of its trail, with its recorded groups
  const recorded = [...(v.steps?.values() || [])].map((s) => ({ id: s.id, type: s.type }));
  const trailed = [...new Map((v.trail?.steps || []).map((e) => [e.step, { id: e.step, type: e.type }])).values()];
  const steps = wf?.steps?.length ? wf.steps : recorded.length ? recorded : trailed;
  if (!steps.length) return [];
  const groups = RunProgress.runGroups(v.groups, wf?.groups); // #1011: the names it ran with
  const mode = r.inputs?.validation ?? r.inputs?.mode ?? null;
  const status = r.status === 'running' || r.status === 'pending' ? 'running' : r.status;
  const visibleProgress = runStationProgress(v, status);
  const list = RunProgress.pipeline({ steps, groups, mode, values: r.inputs || null, start: RunProgress.startStep({ steps, inputs: wf?.inputs || {}, values: r.inputs || {} }), progress: visibleProgress, status, merged: r.mergedCommit || null });
  return v.approvals?.size && !v.past ? list.map((st) => (st.state === 'running' ? { ...st, state: 'waiting' } : st)) : list;
}
function runStationsHtml(v, list = runStations(v)) {
  if (!list.length) return '';
  const stepNames = window.runStepNames?.(v.run) ?? v.run?.stepNames;
  const at = list.findIndex(st => ['running', 'waiting', 'failed', 'stopped'].includes(st.state));
  const index = at >= 0 ? at : list.findLastIndex(st => st.state === 'done');
  const names = list.map(st => RunProgress.stationLabel(st, t, agentLabel, stepNames));
  const start = Math.max(0, Math.min(index - 3, list.length - 7));
  const end = start + 7;
  return list.map((st, i) => {
    const tone = runTone(st.state === 'stopped' && v.run.status === 'paused' ? 'paused' : st.state, st.wait);
    const round = st.round > 1 ? ' · ' + t('run.round') + ' ' + st.round : '';
    const live = st.state === 'running' && v.run.status === 'running' && !v.past;
    const detail = live && st.wait ? runWaitLabel(st) :
      st.state === 'na' ? t('run.station_na') : st.state === 'back' ? t('run.station_returned') :
      StatusPill.statusLabel(st.state === 'gate' ? 'todo' : st.state);
    const hint = names[i] + round + ' · ' + detail;
    const glyph = RUN_STATION_GLYPH[st.state] || (st.gate ? 'user' : RUN_PHASE_ICONS.get(String(st.name).toLowerCase()) || 'layers');
    const tip = `<span class="rp-card run-st-tip" role="tooltip"><span>${window.Icons.icon(glyph)}<b>${esc(names[i])}</b></span><span class="muted">${esc(detail + round)}</span></span>`;
    const active = i === index;
    const label = active ? `<span class="run-st-name" aria-hidden="true">${esc(names[i])}${st.round > 1 ? ' ×' + st.round : ''}</span>` : '';
    const visible = i >= start && i < end;
    return `<li data-tone="${tone}" class="run-station st-${esc(st.state)}${live ? ' run-st-live' : ''}${visible ? '' : ' sr-only'}"
      data-testid="run-station" data-step="${esc(st.name)}" data-state="${esc(st.state)}"${visible ? ' tabindex="0"' : ''}${active && at >= 0 ? ' aria-current="step"' : ''}><span class="run-st-glyph" aria-hidden="true">${glyph ? window.Icons.icon(glyph) : ''}</span>${visible ? tip : ''}<span class="sr-only">${esc(hint)}</span>${label}</li>`;
  }).join('');
}
// Move the original nodes once so that gate feedback, log buttons and keyboard focus survive live updates.
function mountRunHeader(row) {
  if (!row.parentElement || row.closest('.run-tab-row, .ro-metrics-map')) return;
  const header = row.parentElement.querySelector('.run-tab-row');
  if (!header) return;
  const notice = document.createElement('div');
  notice.className = 'run-notice';
  header.before(notice);
  notice.append($('#run-screen-status'), $('#run-fail-banner'), $('#run-pause-banner'), $('#run-gates'));
  const line = document.createElement('div');
  line.className = 'run-tabs-line';
  line.append(header.querySelector('.tabs'), row);
  header.append(line);
}

function renderRunProgressRow(v) {
  const row = $('#run-progress-row');
  const r = v?.run;
  mountRunHeader(row);
  const empty = $('#sessions > .empty');
  if (r && empty) empty.textContent = t('run_list.no_agent_sessions_in_this_run');
  const pipeline = r ? runStations(v) : [];
  const stations = r ? runStationsHtml(v, pipeline) : '';
  row._pipeline = pipeline;
  if (row._runId !== r?.id) {
    row._runId = r?.id;
    $('#run-step-details').open = false;
  }
  row.classList.toggle('hidden', !r);
  if (!r) return;
  const list = $('#run-stations');
  if (list._html !== stations) {
    const focused = list.querySelector(':focus')?.getAttribute('data-step');
    list._html = stations;
    list.innerHTML = stations;
    if (focused) Array.from(list.querySelectorAll('[tabindex]')).find(el => el.getAttribute('data-step') === focused)?.focus({ preventScroll: true });

  }
  list.classList.toggle('hidden', !stations);
  // its time (ticking while it runs) and its cost so far (#117: unknown, partial and approximate as everywhere)
  const ms = r.startedAt ? (r.finishedAt || Date.now()) - r.startedAt : 0;
  const sum = totals();
  const cost = r.mock ? (showsTokens() ? fmtTokCost(0) : fmtCost(0)) : runCostText({ usd: sum.cost, approx: sum.approx, unknown: sum.unknown, partial: sum.partial, tokens: sum.figure }, fmtCost); // #143: in tokens with Show costs in › Tokens
  $('#run-stats').textContent = [ms > 0 ? fmtDur(ms) : '', cost].filter(Boolean).join(' · ');
}

// The tab row's actions (redesign 2026-11-28): which of them show as buttons, the rest going to its ⋮ menu.
// One action leads by the run's state, at most one more beside it: a live run has none (its own Pause
// and Stop are the row's buttons), nor has a failed one (the fail banner carries Resume from step… and
// Ask the supervisor); a Write & Review run accepted from an issue leads with Save to issue; an ended
// run with changes leads with Review changes, then Resume from step…; one without leads with Resume
// from step…, then Ask the Oracle. ids: the actions the run has (their element ids), in their order.
// → { buttons: [id], primary: whether the first one is the accent button, menu: [id] (the others, in order) }
function runActionPlan(r, ids, { past = false, failBanner = false } = {}) {
  const has = (id) => ids.includes(id);
  const live = r?.status === 'running' && !past;
  let buttons = [];
  if (live || failBanner || (r?.status === 'paused' && r.pause && !past)) buttons = [];
  else if (has('btn-run-save-issue')) buttons = ['btn-run-save-issue', 'btn-run-diff'];
  else if (has('btn-run-diff')) buttons = ['btn-run-diff', 'btn-run-resume'];
  else if (has('btn-run-resume')) buttons = ['btn-run-resume', 'btn-run-oracle'];
  buttons = buttons.filter(has);
  return { buttons, primary: buttons.length > 0, menu: ids.filter((id) => !buttons.includes(id)) };
}

// Keep the Stop listener and the same visual and keyboard order when the actions change.
function setRunActions(row, html) {
  const stop = $('#btn-stop');
  row.innerHTML = html;
  const menu = row.querySelector('.run-actions-more');
  if (menu && !stop.classList.contains('hidden')) menu.before(stop);
  else row.before?.(stop);
}

// The kit's SVG is decorative. The label remains the button's accessible name.
function runControlIcon(glyph, label) {
  return `${window.Icons.icon(glyph)}<span class="sr-only">${esc(label)}</span>`;
}

// an action as a button of the row (the accent one when `primary`); the supervisor's keep their ◆ mark
function runActionButton(a, primary) {
  return `<button type="button" class="btn sm ${primary ? 'primary' : 'ghost'}${a.mark ? ' sup-btn' : ''}" id="${esc(a.id)}"${a.testid ? ` data-testid="${esc(a.testid)}"` : ''} title="${esc(a.title || '')}">${a.mark ? '<span class="sup-mark">◆</span> ' : ''}${esc(a.label)}</button>`;
}

// the row's ⋮ menu (Menu.menuHtml), closed: each entry keeps its action's id, so its handler is the same
function runActionsMenuHtml(list) {
  const items = list.map((a) => ({ id: a.id, label: a.label, title: a.title, icon: a.mark ? '◆' : '', testid: a.testid || '', attrs: `id="${esc(a.id)}"` }));
  return `<div class="run-actions-more"><button type="button" class="btn sm ghost run-actions-toggle" data-run-more aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t('run.more_actions'))}" title="${esc(t('run.more_actions'))}" data-testid="run-actions-more">${window.Icons.icon('more')}</button>`
    + `<div class="run-actions-pop hidden" data-run-more-pop>${Menu.menuHtml(items, { label: t('run.more_actions'), testid: 'run-actions-menu' })}</div></div>`;
}

// the ⋮ button opens and closes its menu (arrows, Esc and a click outside: Menu.bindMenu); a pick runs the
// entry's own handler (mountRunActions), then the menu closes
let runActionsMenu = null;
function onRunActionsMoreClick(e) {
  const pop = $('#run-actions [data-run-more-pop]');
  const btn = $('#run-actions [data-run-more]');
  if (!pop || !btn) return;
  const close = () => { runActionsMenu?.close(); runActionsMenu = null; pop.classList.add('hidden'); btn.setAttribute('aria-expanded', 'false'); };
  if (e.target.closest('[data-run-more]')) {
    if (!pop.classList.contains('hidden')) { close(); return; }
    pop.classList.remove('hidden');
    btn.setAttribute('aria-expanded', 'true');
    const menu = pop.querySelector('[role="menu"]');
    Menu.place(menu, btn);
    runActionsMenu = Menu.bindMenu(menu, { anchor: btn, onClose: (why) => { close(); if (why === 'escape') btn.focus({ preventScroll: true }); } });
    menu.querySelector(Menu.ENTRY)?.focus({ preventScroll: true });
    return;
  }
  if (e.target.closest(`[data-run-more-pop] ${Menu.ENTRY}`)) close();
}

// The tab row's actions as markup: "+ When it finishes…" first while a live run goes without a chain (#410), then the
// buttons runActionPlan picks and the ⋮ menu with the rest. saveIssue: the issue an accepted Write & Review run saves to.
function runTerminalFolder(run) {
  const view = selectedView();
  if (view?.past || view?.run?.id !== run.id) return '';
  const dirs = new Set();
  for (const gate of view.approvals?.values() || []) {
    if (gate.step_id === 'developer_check' && !gate.closed && !gate.resolved && gate.work_dir) dirs.add(gate.work_dir);
  }
  return dirs.size === 1 ? [...dirs][0] : '';
}

// #785: never on an automatic retrospective (one model turn Night watch started: nothing for the owner to ask about)
function canAskRunOracle(run) {
  return !!run && !run.mock && !run.automaticRetrospective && run.status !== 'loading' && typeof api.askOracleQuestion === 'function' && !!window.Question?.mount;
}

function openRunOracle() {
  const id = state.runId;
  const dialog = $('#run-session-dialog');
  if (dialog && window.Dialog?.isOpen(dialog)) window.Dialog.close(dialog, { restore: false });
  switchTab('events');
  requestAnimationFrame(() => {
    if (state.view !== 'run' || state.runId !== id || state.tab !== 'events') return;
    $('#run-diagnostics .run-oracle-chat .question-ask-input')?.focus({ preventScroll: true });
  });
}

function runActionsHtml(r, saveIssue) {
  const workDir = runTerminalFolder(r);
  // #410: the run's actions sit on the tab row, on the right; "+ When it finishes…" first while it goes without a chain.
  // The redesign (2026-11-28): at most two of them show as buttons, the one the run's state calls for first
  // (runActionPlan); every other one is an entry of the row's ⋮ menu (Menu, ui-patterns.md), with the same id
  // and handler, so nothing the row offered before is gone.
  const chainLink = r.status === 'running' && !r.chain?.then && !selectedView().past
    ? `<button type="button" class="btn ghost sm" data-chain="edit" aria-label="${esc(t('run.when_it_finishes'))}" title="${esc(t('run.when_it_finishes_2'))} · ${esc(t('run.start_a_workflow_when_this_run'))}">${window.Icons.icon('flow')}</button>` : '';
  const actions = [
    canAskRunOracle(r) && { id: 'btn-run-oracle', label: t('run.oracle_ask'), title: t('run.oracle_ask') },
    r.status === 'running' && { id: 'btn-run-watch', label: t('run.watch'), title: WATCH_TITLE, mark: true },
    canResume(r) && { id: 'btn-run-resume', label: t('run.resume_from_step'), title: t('run.start_a_new_run_from_a') },
    workDir && { id: 'btn-run-worktree-terminal', testid: 'run-worktree-terminal', label: t('run.terminal_worktree'), title: t('gate_panel.a_terminal_in_dir', { dir: workDir }) },
    hasChanges(r.id) && { id: 'btn-run-diff', label: t('run.review_changes'), title: t('run.the_files_this_run_changed_on') },
    saveIssue && { id: 'btn-run-save-issue', label: t('run.save_to_issue_number', { number: saveIssue.number }), title: t('run.save_the_accepted_document_to_its') },
    { id: 'btn-run-analytics', label: t('run.open_in_analytics'), title: t('run.its_timeline_cost_and_tokens_per') },
    replayMap(r), releaseMap(r),
  ].filter(Boolean);
  const plan = runActionPlan(r, actions.map((a) => a.id), { past: selectedView().past, failBanner: r.status === 'failed' });
  const shownActions = plan.buttons.map((id, i) => runActionButton(actions.find((a) => a.id === id), i === 0 && plan.primary));
  const menuActions = actions.filter((a) => plan.menu.includes(a.id));
  return `${chainLink}${shownActions.join('')}${menuActions.length ? runActionsMenuHtml(menuActions) : ''}`;
}

// Replay on the map (#374): a finished run of a project plays its agents' files over the city
function replayMap(run) {
  if (!run.projectId || run.status === 'running' || !window.ProjectCityAgents) return null;
  return { id: 'btn-run-replay-map', testid: 'run-replay-map', label: t('run.replay_on_the_map'), title: t('run.play_the_files_this_run_s') };
}

// #376: a shipped release run (workflows/release.yaml) shows its release on the city, the previous tag in grey
function releaseMap(run) {
  const shipped = run.projectId && run.status === 'success' && run.inputs?.version && /(^|[\\/])release\.yaml$/.test(String(run.file || ''));
  if (!shipped || !window.ProjectCityRelease) return null;
  return { id: 'btn-run-release-map', testid: 'run-release-map', label: t('run.show_on_the_map'), title: t('run.the_project_city_at_the_previous', { version: run.inputs.version }) };
}

// The failure notice at the top of the screen, while the run shown has failed.
// #785: a finished run's automatic retrospectives (api.runRetrospectives), read once a minute at most per run:
// runId → { at, list }
const runRetros = new Map();
const RETRO_NOTE_MS = 60e3;
const retroFailed = (x) => !!x.retrospectiveRunId && ['failed', 'interrupted', 'cancelled'].includes(x.status);

// #785: the note on the run an automatic retrospective analysed when that retrospective did not finish: one quiet line
// with a link to it, never the red banner (it is not this run's failure)
function renderRetroNote() {
  const r = state.run;
  let box = $('#run-retro-note');
  const banner = $('#run-fail-banner');
  if (!box && banner) {
    box = document.createElement('div');
    box.id = 'run-retro-note';
    box.className = 'run-retro-note muted small hidden';
    box.dataset.testid = 'run-retro-note';
    box.setAttribute('role', 'status');
    banner.after(box);
  }
  if (!box) return;
  const finished = r && !r.automaticRetrospective && !['running', 'pending', 'waiting', 'loading'].includes(r.status);
  const known = finished ? runRetros.get(r.id) : null;
  if (finished && api.runRetrospectives && (!known || Date.now() - known.at > RETRO_NOTE_MS)) {
    runRetros.set(r.id, { at: Date.now(), list: known?.list || [] });
    api.runRetrospectives(r.id).then((list) => { runRetros.set(r.id, { at: Date.now(), list }); scheduleRender(); }).catch(() => {});
  }
  const failed = (known?.list || []).find(retroFailed);
  box.classList.toggle('hidden', !failed);
  const key = failed ? `${r.id}:${failed.retrospectiveRunId}` : '';
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.innerHTML = failed ? `${window.Icons.icon('info')} ${esc(t('run.retro_note', { step: failed.step }))}
    <button type="button" class="link-btn small" data-testid="run-retro-note-open">${esc(t('run.retro_note_open'))}</button>` : '';
  if (failed) box.querySelector('button').onclick = () => window.showRun?.(failed.retrospectiveRunId);
}

function renderRunBanner() {
  renderRetroNote();
  const r = state.run;
  const box = $('#run-fail-banner');
  const show = r?.status === 'failed';
  box.classList.toggle('hidden', !show);
  if (!show) return;
  // The failure banner shows the failed step and the resume action.
  const at = selectedView().trail?.steps?.at(-1)?.step || '';
  const resume = canResume(r);
  const quiet = !!r.automaticRetrospective;
  const key = `${r.id}:${issueRefs(r)}:${r.error || ''}:${at}:${resume}:${quiet}`;
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.classList.toggle('fail-banner-quiet', quiet);
  // #785: an automatic retrospective that did not finish is a small note, not a factory failure: nothing to resume
  if (quiet) {
    box.innerHTML = `<span class="fail-banner-icon">${window.Icons.icon('info')}</span>
      <div class="fail-banner-text" role="status"><span data-testid="run-quiet-note">${esc(t('run.automatic_retrospective_failed', { run: r.inputs?.run_id || '' }))}</span>${r.error ? `<span class="mono small muted" title="${esc(r.error)}">${esc(r.error)}</span>` : ''}</div>`;
    return;
  }
  const where = at ? t('run.stopped_at_step', { step: agentLabel(at, window.runStepNames?.(r) ?? r.stepNames) }) : `${t('run.the_workflow_failed')} ${runLabel(r)}`;
  box.innerHTML = `<span class="fail-banner-icon">${window.Icons.icon('circle-alert')}</span>
    <div class="fail-banner-text" role="alert"><b data-testid="run-fail-where">${esc(where)}</b>${r.error ? `<span class="mono small" title="${esc(r.error)}">${esc(r.error)}</span>` : ''}</div>
    ${resume ? `<button type="button" class="btn sm primary" id="btn-banner-resume" data-testid="run-fail-resume" title="${t('run.start_a_new_run_from_a')}">${t('run.resume_from_step')}</button>` : ''}`;
  if (resume) $('#btn-banner-resume').onclick = () => openResumeDialog(r.id);
}

// #368: the run's pause line, while it pauses after the current turn (who or what it waits for, and
// Cancel pause) and once it paused (where, whose turn comes next, when, and Resume, which continues
// there). RunProgress.pauseLabel says it; `r.pause` comes from runs:active and the run's events.
function renderPauseBanner() {
  const r = selectedView().run;
  const box = $('#run-pause-banner');
  const p = r && ((r.status === 'running' && r.pause?.state === 'pausing') || (r.status === 'paused' && r.pause)) ? r.pause : null;
  box.classList.toggle('hidden', !p);
  const key = JSON.stringify([r?.id, p]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  if (!p) { box.innerHTML = ''; return; }
  const action = p.state === 'pausing'
    ? `<button type="button" class="btn sm ghost" data-pause-act="cancel" data-testid="run-cancel-pause" title="${t('run.take_the_pause_back_the_run')}">${t('run.cancel_pause')}</button>`
    : `<button type="button" class="btn sm primary" data-pause-act="resume" data-testid="run-resume" title="${t('run.continue_this_run_where_it_paused')}">${t('run.resume')}</button>`;
  box.innerHTML = `<div class="run-pause-state" data-testid="run-pause-state" data-state="${esc(p.state)}"><span class="run-pause-text">${esc(RunProgress.pauseLabel(p))}</span>${action}</div>`;
}
