/* global api */
// Skills screen: the skills' table and the New / Edit skill dialog (name, description, SKILL.md body).
// #409: a search field (name, description) and origin filters (window.AgentCards.listToolbar, agents.js)
// above the table; a skill's origin is the origin of the agents that use it (System, Mine, Workflows).
// Each row (skill-row) has its name, description, "Used by" (the agents whose skills name it) and the
// buttons Edit and ⋯: the shared menu (window.Menu) with Folder and Move to trash, whose confirmation
// names the agents that use the skill. Only #skills-list redraws, so the search keeps its focus.
// #785: above the learnings inbox (#728), Self-improvement (#skills-self): the automatic retrospectives' switch,
// caps, each project's "Retrospective after" and the retrospectives that ran (api.selfImprovement).
// #983: under the controls, one line says when the saved mode lets them run.
// Registers itself with registerView (view-registry.js); uses app.js globals ($, esc, state, api,
// errMsg, dateOf, openModal, closeModal, confirmDialog, showToast). Its table's styles: skills.css.
// load: after views/agents/agents.js (the toolbar, origins and ⋯ menu, window.AgentCards)

const skillList = { q: '', origin: 'all', agents: [], menu: null, anchor: null };

// a skill an agent's list names: by id or name; a workflow agent lists a family (the engine drops
// the template, ci-pipeline-{{ inputs.git_platform }} is ci-pipeline), which names its ci-pipeline-* skills
const namesSkill = (a, k, s) => k === s.id || k === s.name || (!!a.workflow && String(s.id).startsWith(`${k}-`));
// the agents whose skills name the skill
const skillUsers = (s) => skillList.agents.filter((a) => (a.skills || []).some((k) => namesSkill(a, k, s)));
const skillOrigins = (s) => new Set(skillUsers(s).map(window.AgentCards.originOf));
function skillMatches(s) {
  const q = skillList.q.trim().toLowerCase();
  return !q || [s.name, s.id, s.description].some((v) => String(v || '').toLowerCase().includes(q));
}

async function refreshSkills() {
  // a failed agents list only empties "Used by"
  [state.skills, skillList.agents] = await Promise.all([api.listSkills(), api.listAgents().catch(() => [])]);
  renderSkillList();
  await Promise.all([refreshLearnings(), refreshSelfImprovement()]);
}

// #785: the analysis of a retrospective cut twice by the output limit: read and dismissed, nothing to apply
function partialLearningHtml(item) {
  return `
      <article class="learning-card" data-testid="learning-partial" data-learning-id="${esc(item.id)}">
        <h3>${esc(t('skills.learning_partial'))}</h3>
        <p>${esc(item.trigger.focus)}</p>
        <div class="muted small mono">${esc(item.evidence.runId)}</div>
        <p class="muted small">${esc(t('skills.learning_partial_note'))}</p>
        <pre class="learning-diff small" tabindex="0" aria-label="${esc(t('skills.learning_partial'))}">${esc(item.text || '')}</pre>
        <div class="row">
          <button type="button" class="btn ghost" data-testid="learning-dismiss" data-learning-action="dismiss">${t('skills.learning_dismiss')}</button>
        </div>
        <p class="error small" role="status" hidden></p>
      </article>`;
}

// #785: why a proposal cannot be applied: its file changed (stale) or its diff never applied to it (invalid)
const learningProblem = (item) => (item.invalid ? t('skills.learning_invalid') : item.stale ? t('skills.learning_stale') : '');

async function refreshLearnings() {
  const box = $('#skills-learnings');
  if (!box || !api.listLearnings) return;
  const body = box.querySelector('.learnings-items');
  const count = box.querySelector('[data-testid="learnings-count"]');
  try {
    const items = (await api.listLearnings()).filter((item) => item.state === 'proposed' || item.state === 'partial');
    count.textContent = items.length;
    body.innerHTML = items.length ? items.map((item) => item.state === 'partial' ? partialLearningHtml(item) : `
      <article class="learning-card" data-testid="learning-item" data-learning-id="${esc(item.id)}">
        <h3 class="mono" title="${esc(item.file)}">${esc(item.file)}</h3>
        <p>${esc(item.trigger.focus)}</p>
        <div class="muted small mono">${esc(item.evidence.runId)}</div>
        <pre class="muted small">${esc(item.evidence.lines.join('\n'))}</pre>
        <pre class="learning-diff mono small" tabindex="0" aria-label="${esc(t('skills.learning_diff'))}">${esc(item.diff)}</pre>
        ${item.weakensChecks ? `<p class="badge">${esc(t('skills.learning_checks'))}</p>` : ''}
        <div class="row">
          <button type="button" class="btn primary" data-testid="learning-apply" data-learning-action="apply" ${item.weakensChecks || item.invalid ? 'disabled' : ''}>${t('skills.learning_apply')}</button>
          <button type="button" class="btn ghost" data-testid="learning-dismiss" data-learning-action="dismiss">${t('skills.learning_dismiss')}</button>
        </div>
        <p class="error small" role="status" ${learningProblem(item) ? '' : 'hidden'}>${esc(learningProblem(item))}</p>
      </article>`).join('') : `<p class="muted">${t('skills.learning_empty')}</p>`;
  } catch {
    count.textContent = '';
    body.innerHTML = `<p class="error" role="status">${t('skills.learning_load_error')}</p>`;
  }
}

// #785 Self-improvement (beside the learnings inbox): the automatic retrospectives' switch and caps (settings
// `retrospectives`, saved with settings:set), each project's "Retrospective after" (feature.yaml's `retrospective`
// input, moved here from Settings › Workflow parameters: RunInputs.SELF_IMPROVEMENT) and the retrospectives that ran:
// what triggered each, its run, its state, its cost and its proposals
const RETRO_MODES = ['on', 'night', 'off'];

function retroStateText(r) {
  if (r.pending && !r.status) return t('skills.self_state_queued');
  if (r.status === 'running' || r.status === 'waiting') return t('skills.self_state_running');
  if (r.status === 'success') return t('skills.self_state_done', { count: r.proposals });
  if (r.partial) return t('skills.self_state_partial');
  return t('skills.self_state_failed');
}

function retroRowHtml(r) {
  const when = new Date(r.queuedAt).toLocaleString(uiLocale());
  return `<tr data-testid="self-retro" data-run-id="${esc(r.runId)}">
      <td class="small">${esc(when)}</td>
      <td><button type="button" class="link-btn small mono" data-self-open="${esc(r.runId)}">${esc(r.runId)}</button></td>
      <td class="small">${esc(t(`skills.self_kind_${r.kind}`))} · <span class="mono">${esc(r.step)}</span>${r.focus ? `<div class="muted small">${esc(r.focus)}</div>` : ''}</td>
      <td class="small" data-testid="self-retro-state">${r.retrospectiveRunId ? `<button type="button" class="link-btn small" data-self-open="${esc(r.retrospectiveRunId)}">${esc(retroStateText(r))}</button>` : esc(retroStateText(r))}</td>
      <td class="small num">${esc(fmtCost(r.costUsd))}</td>
    </tr>`;
}

function selfProjectsHtml() {
  const projects = (state.projects || []).filter((p) => p.folder);
  if (!projects.length) return '';
  return `<fieldset class="self-projects"><legend class="small">${esc(t('skills.self_after_each_run'))}</legend>
      ${projects.map((p) => `<label class="small"><input type="checkbox" data-self-project="${esc(p.id)}" data-testid="self-after-${esc(p.id)}" ${p.workflowInputs?.feature?.retrospective === true ? 'checked' : ''}> ${esc(p.name || p.id)}</label>`).join('')}
      <p class="muted small">${esc(t('skills.self_after_each_run_help'))}</p></fieldset>`;
}

async function refreshSelfImprovement() {
  const box = $('#skills-self');
  if (!box || !api.selfImprovement) return;
  const body = box.querySelector('.self-body');
  try {
    const { settings, retrospectives } = await api.selfImprovement();
    body.innerHTML = `
      <div class="row self-controls">
        <label class="small">${esc(t('skills.self_mode'))}
          ${window.Select.markup('data-self-setting="mode" data-testid="self-mode"', RETRO_MODES.map((m) => [m, t(`skills.self_mode_${m}`)]), settings.mode)}</label>
        <label class="small">${esc(t('skills.self_per_day'))}
          <input type="number" min="0" max="100" step="1" data-self-setting="perDay" data-testid="self-per-day" value="${esc(settings.perDay)}"></label>
        <label class="small">${esc(t('skills.self_per_run'))}
          <input type="number" min="0" max="100" step="1" data-self-setting="perRun" data-testid="self-per-run" value="${esc(settings.perRun)}"></label>
      </div>
      <p class="muted small" data-testid="self-when">${esc(t(`skills.self_when_${settings.mode}`))}</p>
      ${selfProjectsHtml()}
      <p class="error small" role="status" hidden></p>
      ${retrospectives.length ? `<table class="self-retros">
        <thead><tr><th>${esc(t('skills.self_col_when'))}</th><th>${esc(t('skills.self_col_run'))}</th><th>${esc(t('skills.self_col_trigger'))}</th><th>${esc(t('skills.self_col_state'))}</th><th class="num">${esc(t('skills.self_col_cost'))}</th></tr></thead>
        <tbody>${retrospectives.map(retroRowHtml).join('')}</tbody></table>`
    : `<p class="muted small" data-testid="self-empty">${esc(t('skills.self_empty'))}</p>`}`;
  } catch {
    body.innerHTML = `<p class="error" role="status">${esc(t('skills.self_load_error'))}</p>`;
  }
}

async function changeSelfImprovement(event) {
  const box = $('#skills-self');
  const status = () => box.querySelector('[role="status"]');
  const input = event.target;
  try {
    if (input.dataset.selfSetting) {
      const value = input.dataset.selfSetting === 'mode' ? input.value : Number(input.value);
      state.settings = await api.setSettings({ retrospectives: { [input.dataset.selfSetting]: value } });
      if (input.dataset.selfSetting === 'mode') box.querySelector('[data-testid="self-when"]').textContent = t(`skills.self_when_${value}`);
    } else if (input.dataset.selfProject) {
      const p = (state.projects || []).find((x) => x.id === input.dataset.selfProject);
      if (!p) return;
      const workflowInputs = { ...(p.workflowInputs || {}), feature: { ...(p.workflowInputs?.feature || {}), retrospective: input.checked } };
      const saved = await api.updateProject(p.id, { workflowInputs });
      state.projects = state.projects.map((x) => (x.id === p.id ? { ...x, ...(saved && typeof saved === 'object' ? saved : { workflowInputs }) } : x));
    } else return;
    status().hidden = true;
  } catch (error) {
    // the controls go back to what is saved first: the redraw replaces the status line
    await refreshSelfImprovement();
    status().hidden = false;
    status().textContent = errMsg(error);
  }
}

async function actOnLearning(event) {
  const button = event.target.closest('[data-learning-action]');
  if (!button) return;
  const card = button.closest('[data-learning-id]');
  const id = card.dataset.learningId;
  const buttons = [...card.querySelectorAll('button:not(:disabled)')];
  buttons.forEach((control) => { control.disabled = true; });
  try {
    if (button.dataset.learningAction === 'apply') await api.applyLearning(id);
    else await api.dismissLearning(id);
    await refreshSkills();
    ($('#skills-learnings button:not(:disabled)') || $('#skills-learnings-title')).focus({ preventScroll: true });
  } catch (error) {
    const status = card.querySelector('[role="status"]');
    const message = errMsg(error);
    status.hidden = false;
    status.textContent = /Invalid learning: the diff/i.test(message) ? t('skills.learning_invalid')
      : /stale|no longer applies/i.test(message) ? t('skills.learning_stale') : message;
    buttons.forEach((control) => { control.disabled = false; });
    button.focus({ preventScroll: true });
  }
}

function renderSkillList() {
  const box = $('#skills-list');
  closeSkillMenu();
  if (!state.skills.length) {
    box.innerHTML = `<div class="empty-state"><b>${t('skills.no_skills_yet')}</b><p class="muted">${t('skills.skills_are_reusable_instructions_skill_md')}</p><button class="btn primary" id="empty-new-skill">${t('skills.new_skill')}</button></div>`;
    $('#empty-new-skill').onclick = () => openSkillModal(null);
    return;
  }
  const found = state.skills.filter(skillMatches);
  window.AgentCards.paintOrigins($('#skills-origin-filter'), skillList.origin, (o) => (o === 'all' ? found.length : found.filter((s) => skillOrigins(s).has(o)).length));
  const shown = found.filter((s) => skillList.origin === 'all' || skillOrigins(s).has(skillList.origin));
  if (!shown.length) {
    box.innerHTML = `<div class="empty-state" data-testid="skills-no-match"><b>${t('skills.no_skill_matches')}</b></div>`;
    return;
  }
  // #516: the table scrolls sideways in a box of its own (.table-wrap), never past the view's margin
  box.innerHTML = `<div class="table-wrap skills-table-wrap"><table class="u-table skills-table">
    <thead><tr><th>${t('skills.col_name')}</th><th>${t('skills.col_description')}</th><th>${t('skills.used_by')}</th><th class="skills-cell-actions"><span class="sr-only">${t('skills.col_actions')}</span></th></tr></thead>
    <tbody>${shown.map((s) => {
    const users = skillUsers(s).map((a) => a.name);
    const more = t('skills.more_actions_for', { name: s.name });
    const facts = [s.updatedAt ? t('skills.updated_date', { date: dateOf(s.updatedAt) }) : '', s.files?.length ? t('skills.files_count', { count: s.files.length }) : ''].filter(Boolean).join(' · ');
    return `<tr data-testid="skill-row" data-id="${esc(s.id)}">
      <td class="skills-cell-name"><b class="mono" data-testid="skill-name">${esc(s.name)}</b>${facts ? `<div class="muted small">${esc(facts)}</div>` : ''}</td>
      <td><span class="muted small clamp" title="${esc(s.description || '')}">${esc(s.error ? t('skills.error_error', { error: s.error }) : s.description || t('skills.no_description'))}</span></td>
      <td data-testid="skill-used-by">${users.length ? users.map((n) => `<span class="badge">${esc(n)}</span>`).join(' ') : `<span class="muted small">${t('skills.used_by_none')}</span>`}</td>
      <td class="skills-cell-actions">
        <button type="button" class="btn sm ghost" data-act="edit">${t('skills.edit')}</button>
        <button type="button" class="btn sm ghost" data-act="menu" data-testid="skill-menu" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(more)}" title="${esc(more)}">${window.Icons.icon('more')}</button>
      </td>
    </tr>`;
  }).join('')}</tbody></table></div>`;
  box.querySelectorAll('[data-testid="skill-row"]').forEach((row) => (row.onclick = (e) => {
    const s = state.skills.find((x) => x.id === row.dataset.id);
    const btn = e.target.closest('[data-act]');
    if (btn?.dataset.act === 'menu') return skillList.anchor === btn ? closeSkillMenu() : openSkillMenu(s, btn);
    if (btn?.dataset.act === 'edit') openSkillModal(s);
  }));
}

// #409: a skill's ⋯ menu (packages/ui-kit/menu.js): Folder, then Move to trash
function openSkillMenu(s, anchor) {
  window.AgentCards.openListMenu(skillList, {
    host: $('#skills-menu-host'),
    anchor,
    entries: [
      { id: 'folder', label: t('skills.folder'), testid: 'skill-menu-folder' },
      { divider: true },
      { id: 'trash', label: t('skills.move_to_trash'), danger: true, testid: 'skill-menu-trash' },
    ],
    label: t('skills.menu_label'),
    testid: 'skill-menu-list',
    onPick: (id) => { if (id === 'folder') api.openPath(s.path); if (id === 'trash') trashSkill(s); },
  });
}
const closeSkillMenu = () => window.AgentCards.closeListMenu(skillList, $('#skills-menu-host'));

// #409: Move to trash, its confirmation naming the agents that use the skill
async function trashSkill(s) {
  const users = skillUsers(s).map((a) => a.name);
  const message = [t('skills.move_the_skill_name_to_the', { name: s.name }), users.length ? t('skills.move_to_trash_used_by', { agents: users.join(', ') }) : ''].filter(Boolean).join(' ');
  if (!(await confirmDialog(t('skills.move_to_trash'), message, t('skills.move_to_trash')))) return;
  try { await api.removeSkill(s.id); } catch (e) { showToast(t('skills.remove_skill'), errMsg(e)); return; }
  refreshSkills();
}

let editingSkill = null;
function openSkillModal(s) {
  editingSkill = s;
  $('#skill-modal-title').textContent = s ? s.name : t('skills.new_skill');
  $('#sk-name-field').classList.toggle('hidden', !!s);
  $('#sk-name').value = '';
  $('#sk-description').value = s?.description || '';
  $('#sk-body').value = s?.body ?? '# Instructions\n\n- \n';
  $('#btn-sk-folder').classList.toggle('hidden', !s);
  $('#btn-sk-folder').onclick = () => s && api.openPath(s.path);
  $('#sk-error').textContent = '';
  openModal('#skill-modal');
  (s ? $('#sk-description') : $('#sk-name')).focus({ preventScroll: true });
}

async function saveSkill(e) {
  e.preventDefault();
  const data = { name: $('#sk-name').value, description: $('#sk-description').value, body: $('#sk-body').value };
  try {
    if (editingSkill) await api.saveSkill(editingSkill.id, data);
    else await api.createSkill(data);
    closeModal('#skill-modal');
    refreshSkills();
  } catch (err) {
    $('#sk-error').textContent = errMsg(err);
  }
}

registerView({
  id: 'skills',
  nav: { label: 'Skills', area: 'automation', icon: window.Icons.icon('zap') },
  markup: () => `
      <section id="view-skills" class="view hidden">
        <div class="page-head">
          <div>
            <h1>${t('skills.skills')}</h1>
            <p class="muted small">${t('skills.one_folder_per_skill_with_a')} <span class="mono">${t('skills.skill_md')}</span> ${t('skills.claude_code_format_in')} <span id="skills-dir" class="mono"></span></p>
          </div>
          <div class="row">
            <button id="btn-skills-folder" class="btn ghost">${t('skills.open_folder')}</button>
            <button id="btn-new-skill" class="btn primary">${t('skills.new_skill')}</button>
          </div>
        </div>
        <section id="skills-self" class="skills-self" aria-labelledby="skills-self-title" data-testid="self-improvement">
          <h2 id="skills-self-title">${t('skills.self_title')}</h2>
          <p class="muted small">${t('skills.self_lead')}</p>
          <div class="self-body"><p class="muted small">${t('skills.learning_loading')}</p></div>
        </section>
        <section id="skills-learnings" aria-labelledby="skills-learnings-title">
          <div class="row">
            <h2 id="skills-learnings-title" tabindex="-1">${t('skills.learning_title')}</h2>
            <span class="badge" data-testid="learnings-count" aria-live="polite"></span>
          </div>
          <div class="learnings-items" aria-live="polite"><p class="muted">${t('skills.learning_loading')}</p></div>
        </section>
        ${window.AgentCards.listToolbar('skills')}
        <div id="skills-list" class="skills-list"></div>
        <div id="skills-menu-host"></div>
      </section>`,
  modals: () => `
  <div id="skill-modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="skill-modal-title">
    <form id="skill-form" class="modal-card wide">
      <h3 id="skill-modal-title">${t('skills.new_skill')}</h3>
      <div class="field" id="sk-name-field">
        <label for="sk-name">${t('skills.name')} <span class="req">*</span></label>
        <input type="text" id="sk-name" name="name" placeholder="${t('skills.e_g_code_review_checklist')}" />
      </div>
      <div class="field">
        <label for="sk-description">${t('skills.description')} <span class="muted">${t('skills.when_the_agent_should_use_the')}</span></label>
        <input type="text" id="sk-description" name="description" />
      </div>
      <div class="field">
        <label for="sk-body">${t('skills.instructions_markdown')}</label>
        <textarea id="sk-body" name="body" rows="14" class="mono"></textarea>
      </div>
      <p id="sk-error" class="error small"></p>
      <div class="modal-actions">
        <button type="button" id="btn-sk-folder" class="btn ghost hidden">${t('skills.open_folder')}</button>
        <span class="spacer"></span>
        <button type="button" id="btn-sk-cancel" class="btn ghost">${t('common.cancel')}</button>
        <button type="submit" class="btn primary">${t('common.save')}</button>
      </div>
    </form>
  </div>`,
  mount() {
    $('#skills-learnings').onclick = actOnLearning;
    $('#skills-self').onchange = changeSelfImprovement;
    $('#skills-self').onclick = (e) => {
      const open = e.target.closest('[data-self-open]');
      if (open) window.showRun?.(open.dataset.selfOpen);
    };
    $('#btn-new-skill').onclick = () => openSkillModal(null);
    $('#btn-skills-folder').onclick = () => api.openPath(state.ws.skills);
    $('#skill-form').onsubmit = saveSkill;
    $('#btn-sk-cancel').onclick = () => closeModal('#skill-modal');
    // #409: the search and the origin filters redraw the table only
    $('#skills-search').value = skillList.q; // a redrawn screen (language change) keeps its search
    $('#skills-search').oninput = (e) => { skillList.q = e.target.value; renderSkillList(); };
    $('#skills-origin-filter').onclick = (e) => {
      const b = e.target.closest('[data-origin]');
      if (b) { skillList.origin = b.dataset.origin; renderSkillList(); }
    };
  },
  show: refreshSkills,
});
