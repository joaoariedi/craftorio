// @ts-check
// #407: the Run screen's Events tab as a table. One row per event: its time, its type (a translated label, the raw
// code in mono), its step and a one-line summary; "View JSON" opens that event's JSON under its row (nothing raw
// until asked). Chips filter by family (Steps, Sessions, Logs, Actions), a search narrows by text, "showing N of M"
// counts. The filter, the search and the open rows live here, so a redraw on every event keeps them (and the search
// box keeps its focus: only the chips, the count and the rows redraw). run.js puts runEventsMarkup() in its markup,
// calls mountRunEvents() from its mount and renderEvents() from renderRunScreen while the tab shows; they use app.js
// globals ($, esc, state, t, timeOf, fmtNum), read when called.

const RUN_EVENT_FAMILIES = ['steps', 'sessions', 'logs', 'actions'];
const RUN_EVENTS_MAX_ROWS = 1000; // the latest matching events, so a long run stays light
/** @type {{ runId: string | null, family: string | null, query: string, open: Set<string> }} */
const runEventsView = { runId: null, family: null, query: '', open: new Set() };

/** @param {string} type */
function runEventFamily(type) {
  if (/^(step|workflow|run|worktree)\./.test(type)) return 'steps';
  if (/^session\./.test(type)) return 'sessions';
  if (type === 'log' || /^(decision|supervisor)\./.test(type)) return 'logs';
  return 'actions';
}
/** @type {Record<string, () => string>} */
const RUN_EVENT_FAMILY_LABELS = { steps: () => t('run.events_steps'), sessions: () => t('run.events_sessions'), logs: () => t('run.events_logs'), actions: () => t('run.events_actions') };

/** The label of a known type (the catalog's run.event_type_<type>), else the type in words. @param {string} type */
function runEventTypeLabel(type) {
  const key = `run.event_type_${String(type).replace(/\W/g, '_')}`;
  const text = t(key);
  if (text !== key) return text;
  const words = String(type).replace(/[._]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// one line per type saying what the event is about (the orchestrator log's texts, RUN_EVENT_REDUCERS in app.js, as a model)
/** @type {Record<string, (ev: any) => string>} */
const RUN_EVENT_SUMMARIES = {
  'workflow.started': (ev) => `${ev.workflow || ''}${ev.version ? ` v${ev.version}` : ''}${ev.inputs?.task ? ` · ${ev.inputs.task}` : ''}`,
  'step.transition': (ev) => `${ev.from} → ${ev.to}${ev.when ? ` [${ev.when}]` : ''}`,
  'action.executed': (ev) => `$ ${ev.command || ''}${!ev.skipped && ev.exit_code != null ? ` → ${ev.exit_code}` : ''}`,
  'session.stream': (ev) => { const it = ev.item || {}; return it.text || it.name || it.command || it.output || it.kind || ''; },
  'approval.resolved': (ev) => String(ev.choice ?? ev.approved ?? ''),
  'workflow.finished': (ev) => `${ev.status || ''}${ev.error ? ` · ${ev.error}` : ''}`,
  'session.opened': (ev) => { const s = ev.session || {}; return `${ev.session_id || ''}: ${s.agent || ''}${s.provider ? ` (${s.provider}${s.model ? ` · ${s.model}` : ''})` : ''}`; },
  'session.closed': (ev) => `${ev.session_id || ''}${ev.status ? ` (${ev.status})` : ''}`,
  'session.message_sent': (ev) => `→ ${ev.session_id || ''} · ${ev.turn ?? ''}${ev.prompt ? ` · ${ev.prompt}` : ''}`,
  'session.message_received': (ev) => `← ${ev.session_id || ''} · ${ev.turn ?? ''}${ev.duration_ms != null ? ` · ${fmtDur(ev.duration_ms)}` : ''}`,
  'file.saved': (ev) => `${ev.agent ? `${ev.agent}: ` : ''}${ev.path || ''}`,
};
const RUN_EVENT_SUMMARY_FIELDS = ['message', 'text', 'summary', 'status', 'reason', 'command', 'path', 'agent'];
/** Only a string or a number reads as a line (an object, e.g. workflow.finished's summary, never). @param {any} v */
function runEventScalar(v) {
  return (typeof v === 'string' && v.trim()) || (typeof v === 'number' && Number.isFinite(v)) ? String(v) : '';
}
/** @param {any} ev */
function runEventSummary(ev) {
  const own = RUN_EVENT_SUMMARIES[ev.type];
  const text = own ? own(ev) : (RUN_EVENT_SUMMARY_FIELDS.map((f) => runEventScalar(ev[f])).find(Boolean) || '');
  return String(text).replace(/\s+/g, ' ').trim();
}

/** @param {any} ev @param {number} i */
function runEventRow(ev, i) {
  const { seq, ts, type, run_id, ...rest } = ev;
  void run_id;
  const id = String(seq ?? `i${i}`);
  const open = runEventsView.open.has(id);
  const summary = runEventSummary(ev);
  const row = `<tr class="run-event" data-testid="run-event" data-seq="${esc(id)}">
    <td class="mono muted run-event-time" title="${esc(ts || '')}">${ts ? esc(timeOf(ts)) : ''}</td>
    <td class="run-event-type" data-testid="run-event-type"><span>${esc(runEventTypeLabel(type))}</span> <code>${esc(type)}</code></td>
    <td class="mono small run-event-step">${esc(ev.step_id || '')}</td>
    <td class="run-event-summary" title="${esc(summary)}">${esc(summary)}</td>
    <td class="run-event-json-cell"><button type="button" class="btn sm ghost" data-ev-json="${esc(id)}" aria-expanded="${open}">${open ? t('run.hide_json') : t('run.view_json')}</button></td></tr>`;
  return open ? `${row}<tr class="run-event-json"><td colspan="5"><pre>${esc(JSON.stringify(rest, null, 2))}</pre></td></tr>` : row;
}

/** @param {any} ev @param {string} q */
function runEventMatches(ev, q) {
  if (runEventsView.family && runEventFamily(ev.type) !== runEventsView.family) return false;
  return !q || [ev.type, runEventTypeLabel(ev.type), ev.step_id, runEventSummary(ev)].join(' ').toLowerCase().includes(q);
}

/** @param {Record<string, number>} counts */
function renderRunEventChips(counts) {
  const chips = $('#run-events-chips');
  const html = RUN_EVENT_FAMILIES.map((f) => `<button type="button" class="chip${runEventsView.family === f ? ' active' : ''}" data-testid="run-events-chip" data-ev-family="${f}" aria-pressed="${runEventsView.family === f}">${esc(RUN_EVENT_FAMILY_LABELS[f]())} <span class="muted">${fmtNum(counts[f])}</span></button>`).join('');
  if (chips._html !== html) { chips._html = html; chips.innerHTML = html; }
}

function renderEvents() {
  const box = $('#tab-events');
  const body = $('#run-events-body');
  if (!box || !body) return;
  if (runEventsView.runId !== state.runId) { // another run: its own rows, every family, no search
    Object.assign(runEventsView, { runId: state.runId, family: null, query: '', open: new Set() });
    const details = $('#run-event-details');
    if (details) details.open = false;
    box.scrollTop = 0;
    const search = $('#run-events-search');
    if (search) search.value = '';
  }
  /** @type {any[]} */
  const all = state.events;
  /** @type {Record<string, number>} */
  const counts = Object.fromEntries(RUN_EVENT_FAMILIES.map((f) => [f, 0]));
  for (const ev of all) counts[runEventFamily(ev.type)]++;
  const q = runEventsView.query.trim().toLowerCase();
  const shown = all.map((ev, i) => /** @type {[any, number]} */ ([ev, i])).filter(([ev]) => runEventMatches(ev, q)).slice(-RUN_EVENTS_MAX_ROWS);
  renderRunEventChips(counts);
  $('#run-events-count').textContent = t('run.events_showing', { shown: fmtNum(shown.length), total: fmtNum(all.length) });
  // rebuilt only when what it shows changes (an event, the filter, the search, a row's JSON, the language)
  const key = `${state.runId}|${all.length}|${runEventsView.family}|${q}|${[...runEventsView.open].join(',')}|${window.I18n?.getLanguage?.() || ''}`;
  if (body._key === key) return;
  body._key = key;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  body.innerHTML = shown.length
    ? shown.map(([ev, i]) => runEventRow(ev, i)).join('')
    : `<tr><td colspan="5" class="empty muted">${all.length ? t('run.events_none_match') : t('run.events_none_yet')}</td></tr>`;
  if (atBottom && $('#run-event-details')?.open) box.scrollTop = box.scrollHeight;
}

// clicks in the Events panel: a chip (again: every family), a row's View JSON
/** @param {any} e */
function onRunEventsClick(e) {
  const chip = e.target.closest('[data-ev-family]');
  if (chip) { runEventsView.family = runEventsView.family === chip.dataset.evFamily ? null : chip.dataset.evFamily; renderEvents(); return; }
  const json = e.target.closest('[data-ev-json]');
  if (!json) return;
  const id = json.dataset.evJson;
  if (runEventsView.open.has(id)) runEventsView.open.delete(id); else runEventsView.open.add(id);
  renderEvents();
}

/** The Events tabpanel (run.js's markup). */
function runEventsMarkup() {
  return `<div id="tab-events" class="tab-body run-events hidden" role="tabpanel" aria-labelledby="run-tab-events">
              <div id="run-diagnostics"></div>
              <details id="run-event-details"><summary>${t('run.diagnostics_events')}</summary>
              <div id="run-events-log" data-testid="run-events">
              <div class="run-events-bar">
                <div id="run-events-chips" class="run-events-chips" role="group" aria-label="${t('run.events_filter')}"></div>
                <input id="run-events-search" type="text" class="run-events-search" data-testid="run-events-search" placeholder="${t('run.events_search')}" aria-label="${t('run.events_search')}">
                <span id="run-events-count" class="muted small run-events-count" data-testid="run-events-count" aria-live="polite"></span>
              </div>
              <table class="run-events-table">
                <thead><tr><th>${t('run.events_time')}</th><th>${t('run.events_type')}</th><th>${t('run.events_step')}</th><th>${t('run.events_summary')}</th><th><span class="sr-only">${t('run.view_json')}</span></th></tr></thead>
                <tbody id="run-events-body"></tbody>
              </table>
              </div></details>
            </div>`;
}

// the chips and View JSON (delegated: they redraw), the search (its text kept across a redraw)
function mountRunEvents() {
  $('#tab-events').addEventListener('click', onRunEventsClick);
  const search = $('#run-events-search');
  search.value = runEventsView.query;
  search.addEventListener('input', () => { runEventsView.query = search.value; renderEvents(); });
}
