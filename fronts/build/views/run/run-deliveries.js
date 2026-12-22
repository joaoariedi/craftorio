// @ts-check
// Deliveries uses the same read-only diff, screenshot viewer and artifact list as the rest of the app.
// Only a summary is fetched here. The full patch is read on an explicit request in DiffViewer.
window.RunDeliveries = (() => {
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const note = label => `<p class="muted small">${esc(label)}</p>`;
  const filesOf = array => Array.isArray(array) ? array.filter(file => typeof file === 'string' && file.trim()) : [];
  let current;

  function facts(view) {
    let summary = '', pr = '';
    const checks = new Map();
    const tests = new Set();
    const reported = window.DiffViewerModel.reportedFiles(view.events);
    let version = 0, commit = view.run.mergedCommit;
    for (const event of view.events || []) {
      if (event.type === 'worktree.merged' && event.commit) commit = event.commit;
      if (event.type !== 'step.finished') continue;
      version++;
      const out = event.output || {};
      if (event.step_id === 'develop' && typeof out.summary === 'string') summary = out.summary.trim();
      if (event.step_id === 'ci' && out.pr_url) pr = out.pr_url;
      if (event.step_id === 'pr_monitor' && out.commit) commit = out.commit;
      for (const file of [...filesOf(out.tests_added), ...filesOf(out.e2e_files)]) tests.add(file);
      if (['suite', 'e2e', 'red_check', 'whole_suite', 'ci'].includes(event.step_id) || out.kind === 'suite' || out.ci_status) {
        checks.set(event.step_id, event);
      }
    }
    const issues = view.run.issues?.length ? view.run.issues : view.run.issue ? [view.run.issue] : [];
    return { issues, checks: [...checks.values()], tests: [...tests], reported, commit, version, summary, pr };
  }

  // #822: a CI result as a status pill id, the one map (Recent activity and Diagnostics read it too)
  const CI_STATE = { success: 'success', failed: 'failed', pending: 'waiting_ci', untested: 'not_run' };
  const ciState = output => CI_STATE[output?.ci_status];

  function checkState(event) {
    const out = event.output || {};
    if (event.error) return 'failed';
    if (out.ci_status) return ciState(out);
    if (!out.status) return null;
    const result = window.RunChatModel.machineOutcome(event);
    return result === 'passed' ? 'success' : result;
  }

  function validation(data, run) {
    const names = window.runStepNames?.(run) ?? run.stepNames;
    const checks = data.checks.map(event => {
      const name = agentLabel(event.step_id, names);
      const state = checkState(event);
      const round = event.output?.round;
      const attempt = Number.isInteger(round) && round > 1 ? `<small class="muted">${t('run.delivery_attempt', { round })}</small>` : '';
      const pill = state ? StatusPill.statusPill(state) : '—';
      return `<li><span>${esc(name)}</span>${attempt}${pill}</li>`;
    });
    return `<section><h3>${t('run.delivery_checks')}</h3>
      ${checks.length ? `<ul>${checks.join('')}</ul>` : note(t('run.delivery_none'))}</section>
      <section><h3>${t('run.delivery_tests')} <small>${data.tests.length}</small></h3>
      ${data.tests.length ? `<ul>${data.tests.map(file => `<li class="text-prose">${esc(file)}</li>`).join('')}</ul>` : note(t('run.delivery_no_tests'))}</section>`;
  }

  function counts(files) {
    if (!files.length || files.some(f => !Number.isInteger(f.added) || !Number.isInteger(f.deleted))) return '';
    const total = key => files.reduce((sum, f) => sum + f[key], 0);
    return `<span class="rd-count"><span>+${total('added')}</span><span>−${total('deleted')}</span></span>`;
  }

  const ref = (url, label) => typeof url === 'string' && /^https?:\/\/[^\s]+$/i.test(url)
      ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : `<span>${esc(label)}</span>`;

  function receipt(view, data) {
    const parts = [];
    if (data.commit) parts.push(`<span class="rd-merged" title="${esc(String(data.commit))}">${esc(t('run.overview_commit', { sha: String(data.commit).slice(0, 9) }))}</span>`);
    // The live PR monitor above the tab already links to the request.
    if (data.pr && !view.prMonitor?.url) {
      const number = String(data.pr).match(/\/(?:pull|merge_requests)\/(\d+)(?:[/?#]|$)/)?.[1];
      const kind = window.PrCard.kindOf(data.pr);
      parts.push(ref(data.pr, number ? kind + ' #' + number : kind));
    }
    const { issues } = data;
    for (const issue of issues) {
      if (issue?.number != null) parts.push(ref(issue.url, t('run.delivery_issue', { number: issue.number })));
    }
    const summary = data.summary || issues.find(issue => issue?.title)?.title;
    if (summary) parts.push(`<p class="text-prose">${esc(summary)}</p>`);
    return parts.join('');
  }

  function byArea(files) {
    const areas = new Map();
    for (const { folder, files: items } of window.DiffViewerModel.groupByFolder(files)) {
      const [area] = folder.split('/');
      if (!areas.has(area)) areas.set(area, []);
      areas.get(area).push(...items);
    }
    return [...areas].map(([area, files]) => ({ area, files })).sort((a, b) =>
      b.files.length - a.files.length || a.area.localeCompare(b.area));
  }

  function changes(data, entry) {
    const diff = entry.diff;
    const fallback = !diff || diff.unavailable || diff.simulated;
    const files = diff?.files?.length || !fallback ? diff.files : data.reported.map(file => ({ file }));
    const title = fallback && files.length ? t('run.delivery_reported') : t('run.delivery_changed');
    const groups = byArea(files);
    const rows = groups.map(group => {
      const lines = group.files.map(item => `<button type="button" data-rd-file="${esc(item.file)}" title="${esc(item.file)}">
        <span class="text-prose">${esc(item.file)}</span>${counts([item])}</button>`);
      return `<details><summary><span class="text-prose">${esc(group.area || t('run.delivery_area_other'))}</span> <small>${lines.length}</small>${counts(group.files)}</summary>${lines.join('')}</details>`;
    });
    const info = entry.loading ? note(t('run.delivery_loading')) : entry.error || diff?.unavailable
      ? note(t('run.delivery_unavailable')) + `<button type="button" data-rd-retry class="btn sm ghost">${t('run.delivery_retry')}</button>`
      : files.length ? '' : note(t('run.delivery_no_changes'));
    return `<div class="rd-file-head"><h3>${title} <small>${files.length}</small></h3>
      ${files.length ? `<button type="button" class="btn ghost sm" data-rd-file="">${t('run.review_changes')}</button>` : ''}${counts(files)}</div>
      ${info}${rows.join('')}`;
  }

  function updateFiles(entry) {
    const box = entry.box.querySelector('.rd-files');
    const html = changes(entry.facts, entry);
    if (box._markup === html) return;
    const opened = new Set([...box.querySelectorAll('details[open]')].map(d => d.querySelector('summary span').textContent));
    const focus = box.contains(document.activeElement) ? document.activeElement : null;
    box._markup = html;
    box.innerHTML = html;
    for (const item of box.querySelectorAll('details')) item.open = opened.has(item.querySelector('summary span').textContent);
    if (!focus) return;
    const target = [...box.querySelectorAll('summary,button')].find(el => focus.tagName === el.tagName &&
      (el.tagName === 'SUMMARY' ? el.querySelector('span').textContent === focus.querySelector('span')?.textContent : el.getAttribute('data-rd-file') === focus.getAttribute('data-rd-file')));
    target?.focus({ preventScroll: true });
  }

  async function load(entry, version) {
    entry.version = version;
    entry.loading = true;
    entry.error = false;
    try {
      const diff = await api.runDiff(entry.run.id, null, null, true);
      if (entry !== current || entry.version !== version) return;
      entry.diff = diff;
      entry.error = !diff;
    } catch {
      if (entry !== current || entry.version !== version) return;
      entry.diff = null;
      entry.error = true;
    }
    entry.loading = false;
    updateFiles(entry);
  }

  function typeOptions() {
    const types = window.ArtifactsPanel;
    const options = (group, entries) => entries.map(([id, label]) =>
      `<option value="${group}:${id}">${esc(label)}</option>`).join('');
    return window.Select.markup(`aria-label="${esc(t('artifacts_panel.filter_by_kind'))}" data-testid="run-delivery-type"`,`
      <option value="">${t('run.delivery_all_types')}</option>
      <optgroup label="${esc(t('artifacts_panel.filter_by_kind'))}">${options('kind', [...(types?.KINDS || []), ['other', t('run.delivery_other')]])}</optgroup>
      <optgroup label="${esc(t('artifacts_panel.filter_by_category'))}">${options('category', (types?.CATEGORIES || []).filter(([id]) => id !== 'process'))}</optgroup>
    `);
  }

  function refreshSearch() {
    if (!current) return;
    const { box, panel, run } = current;
    if (!panel || panel.runId !== run.id) return;
    box.querySelector('.rd-total').textContent = panel.files ? String(panel.files.length) : '';
    const term = normalize(box.querySelector('input').value.trim());
    const list = box.querySelector('.rd-matches');
    list.hidden = !term;
    if (!term) return;
    const matches = panel.files?.filter(f => f.category !== 'internal' &&
      (!panel.filter?.kind || window.ArtifactsPanel.chipKindOf(f) === panel.filter.kind) &&
      (!panel.filter?.category || window.ArtifactsPanel.categoryOf(f) === panel.filter.category) &&
      normalize([f.name, f.rel, f.path].join(' ')).includes(term));
    if (!matches) { list.innerHTML = note(t('run.delivery_waiting')); return; }
    list.innerHTML = matches.map(f => `<button type="button" data-rd-art="${esc(f.path)}" class="text-prose">${esc(f.rel || f.name || f.path)}</button>`).join('')
      || note(t('run.delivery_no_matches'));
  }

  function mount(box, panel, run) {
    box.innerHTML = `<div class="rd-heading"></div><div class="rd-checks"></div><section class="rd-files"></section>
      <section class="rd-search"><h3>${t('run.artifacts')} <small class="rd-total"></small></h3>
        <div class="rd-tools"><input type="search" aria-label="${esc(t('run.delivery_search'))}" placeholder="${esc(t('run.delivery_search'))}">${typeOptions()}</div>
        <div class="rd-matches" hidden></div></section>`;
    const input = box.querySelector('input');
    const select = box.querySelector('select');
    select.onchange = () => {
      if (!panel || panel.runId !== run.id) return;
      const [group, id] = select.value.split(':');
      panel.filter.kind = group === 'kind' ? id : null;
      panel.filter.category = group === 'category' ? id : null;
      panel.sel = null;
      panel.render();
      refreshSearch();
    };
    input.oninput = refreshSearch;
    input.onkeydown = e => {
      if (e.key !== 'Escape' || !input.value) return;
      e.stopPropagation();
      input.value = '';
      refreshSearch();
    };
    box.onclick = e => {
      const button = e.target.closest('button');
      if (!button || current.run.id !== run.id) return;
      if (button.hasAttribute('data-rd-retry')) load(current, current.version);
      if (button.hasAttribute('data-rd-file')) window.DiffViewer.open({ runId: run.id, file: button.dataset.rdFile || null, title: run.title || run.workflow || '' });
      if (button.hasAttribute('data-rd-art') && panel?.runId === run.id) {
        input.value = '';
        refreshSearch();
        panel.select({ path: button.dataset.rdArt });
        const back = panel.root.querySelector('[data-ap-back]');
        back?.focus({ preventScroll: true });
        back?.scrollIntoView?.({ block: 'nearest' });
      }
    };
    return { box, panel, run, version: null };
  }

  function render(view, panel) {
    const box = $('#run-deliveries');
    if (!box || !view?.run) return;
    const run = view.run;
    if (!current || current.run.id !== run.id || current.box !== box) current = mount(box, panel, run);
    if (panel?.files) box.querySelector('.rd-total').textContent = String(panel.files.length);
    const data = facts(view);
    current.facts = data;
    const version = [data.version, run.status, data.commit].join(':');
    if (version !== current.version) load(current, version);
    const heading = box.querySelector('.rd-heading');
    const html = receipt(view, data);
    if (heading._markup !== html) { heading._markup = html; heading.innerHTML = html; }
    const checks = box.querySelector('.rd-checks');
    const body = validation(data, run);
    if (checks._markup !== body) { checks._markup = body; checks.innerHTML = body; }
    updateFiles(current);
  }

  let files;
  function filesFor(runId) {
    if (!files && window.ArtifactsPanel) {
      files = window.ArtifactsPanel.mount($('#run-artifact-files'), {
        galleryRoot: $('#run-delivery-gallery'),
        onCount(n) {
          const badge = $('#tab-artifacts-count');
          badge.textContent = String(n);
          badge.classList.toggle('hidden', !n);
          refreshSearch();
        },
      });
    }
    files?.setRun(runId);
    return files;
  }
  return { render, refreshSearch, filesFor, facts, ref, ciState };
})();
