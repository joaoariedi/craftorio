// Agents screen: the list of agents (the built-in supervisor and Product Owner first) and the editor:
// the robot's look (colors, eyes, emblem) with a live preview, the prompt (what the agent is for) and
// its skills; for the Product Owner, its model and effort instead, and its Planning section (#189): the
// Speed ↔ Quality slider (window.PoCalibration, po-calibration.js) and the Economy ↔ Generous Cost slider
// (#205, PoCalibration.cost), each control with a "What this changes" line.
// The workflows' own agents follow, one section per workflow (#68): read-only ("Customize look" opens
// their prompt, skills, model, capabilities and steps; only the look is saved), "Open in workflow" and
// "Duplicate as my agent". Their saved looks are shared through window.AgentLooks. An agent whose
// look was never customised is drawn as the run draws it (#297): its provider's robot painted in its
// role colour (window.AgentColors, agent-colors.js).
// #409: a search field (name, description, key, workflow) and origin filters (All / System / Mine /
// Workflows, aria-pressed) above the list; only #agents-list redraws, so the search keeps its focus.
// System and my agents are cards whose buttons are the actions (Edit; my agent's rare actions, Move
// to trash, in the shared ⋯ menu, window.Menu); each workflow is an ARIA table (role=table, a
// `.agent-card` role=row per agent) with "Customize look", "Duplicate as mine" and "Edit" (opens it in
// its workflow). The metadata (effort, session, tools, web, MCP) is worded through t().
// Registers itself with registerView (view-registry.js), with the agent editor dialog.
// Storage and validation are in packages/engine/domains/agents/agents.js. Uses app.js globals ($, esc, state, openModal,
// closeModal, confirmDialog, errMsg, dateOf, showToast, showWorkflowDefinition) and window.Robots (robots.js).
// load: after robots.js (the agents' robots; the Product Owner's slider, packages/shared/po-calibration.js, loads first)
/* global api, Robots, PoCalibration */
(() => {
  const SUPERVISOR = 'supervisor';
  const PRODUCT_OWNER = 'product-owner';
  const ORACLE = 'oracle';
  // Must match DEFAULT_APPEARANCE in packages/engine/domains/agents/agents.js (the supervisor's own look).
  const DEFAULT_LOOK = { body: '#7C5CFF', shell: '#F4F4F6', visor: '#15161A', glow: '#C9B8FF', eyes: 'dots', emblem: 'none' };
  // Must match PRODUCT_OWNER_APPEARANCE and ORACLE_APPEARANCE in packages/engine/domains/agents/agents.js.
  const BUILT_IN_LOOKS = {
    [PRODUCT_OWNER]: { body: '#0F9F8F', shell: '#F4F4F6', visor: '#15161A', glow: '#9FF5E6', eyes: 'arcs', emblem: 'clipboard' },
    [ORACLE]: { body: '#1E3A8A', shell: '#F4F4F6', visor: '#15161A', glow: '#FCD34D', eyes: 'slits', emblem: 'eye' },
  };
  const defaultLook = () => BUILT_IN_LOOKS[ed.agent?.id] || DEFAULT_LOOK;
  // where each built-in agent's look shows (the editor's note)
  // #519: catalog keys (agents.shown_in_*, agents.can_change_*)
  const SHOWN_IN = {
    [SUPERVISOR]: 'agents.shown_in_supervisor',
    [PRODUCT_OWNER]: 'agents.shown_in_product_owner',
    [ORACLE]: 'agents.shown_in_oracle',
  };
  // what each built-in agent's owner may change (the editor's note) and what its model and effort change (#189)
  const CAN_CHANGE = {
    [PRODUCT_OWNER]: 'agents.can_change_product_owner',
    [ORACLE]: 'agents.can_change_oracle',
  };
  // #519: the editor's texts are catalog keys, read in the interface language when drawn
  const MODEL_HINT = { [PRODUCT_OWNER]: 'agents.model_hint_product_owner', [ORACLE]: 'agents.model_hint_oracle' };
  const EFFORT_HINT = 'agents.effort_hint';
  const COLORS = [
    { key: 'body', swatches: ['#7C5CFF', '#3D7BF7', '#0EA5E9', '#14B8A6', '#10B981', '#84CC16', '#F59E0B', '#F97316', '#EF4444', '#EC4899', '#64748B', '#18181B'] },
    { key: 'shell', swatches: ['#F4F4F6', '#FFFFFF', '#E2E8F0', '#FDF6E3', '#FCE7F3', '#DCFCE7', '#DBEAFE', '#52525B', '#27272A'] },
    { key: 'visor', swatches: ['#15161A', '#000000', '#0F1E45', '#1E1B4B', '#052E16', '#3B0764', '#2B2A27', '#450A0A'] },
    { key: 'glow', swatches: ['#C9B8FF', '#6EE7FF', '#4ADE80', '#FACC15', '#FB923C', '#FF6B6B', '#F472B6', '#FFFFFF'] },
  ];
  const colorLabel = (c) => t(`agents.color_${c.key}`);
  const colorHint = (c) => t(`agents.color_${c.key}_hint`);
  const EYES = ['dots', 'bars', 'arcs', 'slits'];
  const eyeLabel = (k) => (EYES.includes(k) ? t(`agents.eyes_${k}`) : k);
  const EMBLEMS = ['none', 'bolt', 'clipboard', 'heart', 'shield', 'leaf', 'gear', 'code', 'rocket', 'eye', 'crown', 'flask', 'star5'];
  const emblemLabel = (k) => (EMBLEMS.includes(k) ? t(`agents.emblem_${k}`) : k);
  const PREVIEW_STATES = ['idle', 'thinking', 'writing', 'done', 'waiting', 'error'];
  // a built-in agent's description or prompt (packages/engine/domains/agents/agents.js, English) in the interface
  // language while it is still the catalog's English (agents.system_<id>_<field>)
  const systemText = (a, field) => (a?.system && window.I18n?.keyed ? window.I18n.keyed(`agents.system_${String(a.id).replace(/[^a-z0-9]+/gi, '_')}_${field}`, a[field]) : a?.[field]);

  const $a = (sel) => document.querySelector(sel);
  // `custom`: a workflow agent's look was customised (else it draws its provider's robot)
  // `hexErrors`: per colour row, the message of an invalid hex typed in its field (#309)
  const ed = { agent: null, look: { ...DEFAULT_LOOK }, custom: true, skills: new Set(), state: 'idle', filter: '', hexErrors: {} };
  // #409: the list's search, origin filter and open ⋯ menu (its handle and the button that opened it)
  const listView = { q: '', origin: 'all', menu: null, anchor: null };
  let agents = [];
  let workflowLooks = {};

  // A workflow's agent whose look was never customised draws its provider's robot.
  const providerVariant = (a) => Robots.variantFor(a.providerType || a.provider, a.model || '');
  const variantOf = (a, name) => (a.workflow && !a.appearance ? providerVariant(a) : Robots.fromAppearance(a.appearance || a, name ?? a.name));
  // A workflow agent's role colour (#227): what the run chat and the 3D view paint its provider's
  // robot in, from the workflow's `agents[key]` (its own `color:` first).
  const roleColor = (a) => (a?.workflow && window.AgentColors
    ? window.AgentColors.hexFor(a.key, window.AgentColors.defIn(state.workflows, a.workflow.file, a.key)) : '');
  // an uncustomised workflow agent's card: the provider's robot in the role colour, as the run shows it
  const cardPaint = (a) => (a.workflow && !a.appearance ? roleColor(a) : '');
  // "Open in workflow" needs the Workflows screen, which a composition may not ship (#579, actions.js)
  const canOpenWorkflow = (workflow) => !!workflow && window.Actions.has('showWorkflowDefinition');
  const isSystem = () => !!ed.agent?.system;
  const isWorkflow = () => !!ed.agent?.workflow;
  const isReadOnly = () => isSystem() || isWorkflow();
  // the built-in agents whose model and effort are picked here
  const isTunable = () => [PRODUCT_OWNER, ORACLE].includes(ed.agent?.id);

  // The built-in agents' saved looks replace their default robots everywhere (Write & Review, the
  // Backlog's Product Owner). The Product Owner's model and effort are read by backlog-po.js.
  // The workflow agents' saved looks are found by workflow (file name without .yaml, or its
  // metadata name) and agent: window.AgentLooks.forWorkflow (run chat, run progress, Write & Review).
  function applySupervisorLook() {
    if (!window.Robots) return;
    for (const a of agents.filter((x) => x.system)) Robots.define(a.id, a.appearance, a.name);
    window.productOwnerAgent = agents.find((a) => a.id === PRODUCT_OWNER) || null;
    const looks = {};
    for (const a of agents.filter((x) => x.workflow && x.key && x.appearance)) {
      const v = Robots.fromAppearance(a.appearance, a.name);
      looks[`${a.workflow.file.replace(/\.ya?ml$/i, '')}/${a.key}`] = v;
      looks[`${a.workflow.name}/${a.key}`] = v;
    }
    if (JSON.stringify(looks) === JSON.stringify(workflowLooks)) return;
    workflowLooks = looks;
    document.dispatchEvent(new CustomEvent('robots:changed', { detail: { name: 'workflow-agents' } }));
  }
  window.AgentLooks = { forWorkflow: (workflow, agent) => (workflow && agent ? workflowLooks[`${workflow}/${agent}`] || null : null) };

  // A workflow agent's model line: provider · model · effort, "picked at start" when the user picks
  // them when starting a run (the value shown is then the workflow's default).
  // #409: worded through t(), never the raw "effort medium"
  function modelLine(a) {
    const parts = [a.provider, a.model, a.effort && t('agents.effort_value', { effort: effortText(a.effort) })].filter(Boolean).join(' · ') || t('agents.no_model_set');
    return a.pickedAtStart?.length ? `${parts} ${t('agents.picked_at_start')}` : parts;
  }
  const EFFORTS = ['high', 'low', 'max', 'medium', 'xhigh'];
  const effortText = (e) => (EFFORTS.includes(e) ? t(`agents.effort_${e}`) : e);
  const SESSIONS = { ephemeral: 'agents.session_ephemeral', handoff: 'agents.session_handoff', persistent: 'agents.session_persistent' };
  const sessionText = (s) => (SESSIONS[s] ? t(SESSIONS[s]) : s || '');
  // #409: the engine's capabilities line ("tools: … · web: on|off · mcp: …|none", capabilities.js describe)
  // worded part by part; a part the screen does not know stays as it is
  function capabilitiesText(line) {
    return String(line || '').split(' · ').filter(Boolean).map((part) => {
      const m = /^(tools|web|mcp): (.*)$/.exec(part);
      if (!m) return part;
      const [, kind, value] = m;
      if (kind === 'web') return { on: t('agents.web_on'), off: t('agents.web_off') }[value] || part;
      if (value === 'none') return t(`agents.${kind}_none`);
      return kind === 'tools' ? t('agents.tools_list', { tools: value }) : t('agents.mcp_list', { servers: value });
    }).join(' · ');
  }
  const factsLine = (a) => [modelLine(a), sessionText(a.session)].filter(Boolean).join(' · ');

  const robotOf = (a, paint) => Robots.svg(variantOf(a), 'idle', { bubble: false, plaque: '', ...(paint ? { color: paint } : {}) });
  const robotAttrs = (paint) => `data-testid="agent-card-robot"${paint ? ` data-color="${esc(paint)}"` : ''} aria-hidden="true"`;
  function skillChips(a, skillIds) {
    const fixed = a.system || a.workflow;
    return `${(a.skills || []).slice(0, 4).map((s) =>
      `<span class="agent-skill mono${fixed || skillIds.has(s) ? '' : ' missing'}" title="${fixed || skillIds.has(s) ? t('agents.skill') : t('agents.this_skill_is_not_in_the')}">${esc(s)}</span>`).join('')}${
      a.skills?.length > 4 ? `<span class="muted small">+${a.skills.length - 4}</span>` : ''}`;
  }
  // #409: my agent's ⋯ button (its rare actions, the shared menu)
  const moreButton = (a) => `<button type="button" class="btn sm ghost" data-act="menu" data-testid="agent-menu-button" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t('agents.more_actions_for', { name: a.name }))}" title="${esc(t('agents.more_actions_for', { name: a.name }))}">${window.Icons.icon('more')}</button>`;

  // One agent card: avatar, name, description and skills. Shared with the builder's agent picker
  // (window.AgentCards), where the card itself is the control (tabindex, role=button). `actions`: the
  // Agents screen's buttons (Customize or Edit, my agent's ⋯ menu); a workflow's agent is then a row of
  // its workflow's table (workflowRow); `selected` marks the current pick.
  function agentCard(a, { skillIds = new Set((state.skills || []).map((s) => s.id)), actions = false, selected = false } = {}) {
    if (actions && a.workflow) return workflowRow(a, skillIds);
    const paint = cardPaint(a);
    return `
      <div class="card clickable agent-card${selected ? ' selected' : ''}" data-id="${esc(a.id)}" data-testid="agent-card">
        <div class="agent-card-body">
          <span class="agent-avatar" ${robotAttrs(paint)}>${robotOf(a, paint)}</span>
          <div class="agent-card-text">
            <div class="card-head">
              <button type="button" class="link-btn card-title" data-testid="agent-name">${esc(a.name)}</button>
              ${a.system ? `<span class="badge">${t('agents.system')}</span>` : ''}${a.workflow ? `<span class="badge" title="${t('agents.defined_in_the_name_workflow_read', { name: esc(a.workflow.name) })}">${t('agents.workflow')}</span>` : ''}${selected ? `<span class="badge">${t('agents.selected')}</span>` : ''}
            </div>
            ${a.workflow ? `<p class="muted agent-facts mono">${esc(factsLine(a))}</p>
            <p class="muted agent-facts" title="${t('agents.capabilities')}">${esc(capabilitiesText(a.capabilities))}</p>`
              : `<p class="muted small clamp">${esc(a.error ? t('agents.error_error', { error: a.error }) : systemText(a, 'description') || (a.prompt ? systemText(a, 'prompt').slice(0, 160) : t('agents.no_description')))}</p>`}
            <div class="agent-skills">${skillChips(a, skillIds)}</div>
          </div>
        </div>
        ${actions ? `<div class="card-actions">
          <span class="muted small">${a.system ? (a.calibration ? t('agents.look_model_and_planning_model', { model: esc(a.model) }) : a.model ? t('agents.look_and_model_model', { model: esc(a.model) }) : t('agents.look_only')) : a.updatedAt ? esc(t('agents.updated_date', { date: dateOf(a.updatedAt) })) : ''}</span>
          ${a.calibration ? `<span class="badge" title="${esc(PoCalibration.tooltip(a.calibration))}">${esc(PoCalibration.nameOf(a.calibration))}</span> <span class="badge" title="${esc(PoCalibration.cost.tooltip(a.cost))}">${esc(PoCalibration.cost.nameOf(a.cost))}</span>` : ''}
          <span class="spacer"></span>
          <button type="button" class="btn sm ghost" data-act="edit">${a.system ? t('agents.customize') : t('agents.edit')}</button>
          ${a.system ? '' : moreButton(a)}
        </div>` : ''}
      </div>`;
  }

  // #409: a workflow's agent as a row of its workflow's table (role=row: a <div class="agent-card">,
  // as every card, which the cards' tests read): robot and name, the worded facts, the skills, then its
  // named buttons. "Edit" opens it in its workflow, only where the Workflows screen ships (#579).
  function workflowRow(a, skillIds) {
    const paint = cardPaint(a);
    return `
      <div class="agent-card agents-row" role="row" data-id="${esc(a.id)}" data-testid="agent-card">
        <div class="agents-cell-name" role="cell">
          <span class="agent-avatar sm" ${robotAttrs(paint)}>${robotOf(a, paint)}</span>
          <b class="ellipsis" data-testid="agent-name" title="${esc(a.name)}">${esc(a.name)}</b>
        </div>
        <div class="agents-cell-facts" role="cell">
          <span class="mono small ellipsis" title="${esc(factsLine(a))}">${esc(factsLine(a))}</span>
          <span class="muted small ellipsis" title="${esc(a.capabilities || '')}">${esc(capabilitiesText(a.capabilities))}</span>
        </div>
        <div class="agent-skills" role="cell">${skillChips(a, skillIds)}</div>
        <div class="agents-cell-actions" role="cell">
          <button type="button" class="btn sm ghost" data-act="edit">${t('agents.customize_look')}</button>
          <button type="button" class="btn sm ghost" data-act="duplicate">${t('agents.duplicate_as_mine')}</button>
          ${canOpenWorkflow(a.workflow) ? `<button type="button" class="btn sm" data-act="open-workflow" title="${esc(t('agents.edit_in_workflow'))}">${t('agents.edit')}</button>` : ''}
        </div>
      </div>`;
  }
  // #409: the list screens' shared parts (the Agents screen's, and the Skills screen's through
  // window.AgentCards): the origin filters an agent falls under, the toolbar (search field and origin
  // filters, aria-pressed, a count each; .list-toolbar in style.css), the filters' repaint, the ⋯ menu.
  const ORIGINS = ['all', 'system', 'mine', 'workflows'];
  const originOf = (a) => (a.system ? 'system' : a.workflow ? 'workflows' : 'mine');
  // marks the current origin and writes each filter's count (countOf(origin))
  function paintOrigins(group, current, countOf) {
    for (const b of group.querySelectorAll('[data-origin]')) {
      const on = b.dataset.origin === current;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
      const n = b.querySelector('[data-count]');
      if (n) n.textContent = String(countOf(b.dataset.origin));
    }
  }
  // the shared menu (packages/ui-kit/menu.js) under its ⋯ button; `holder` keeps the open menu and
  // its button ({ menu, anchor }); `label`, `testid`: the menu's
  function openListMenu(holder, { host, anchor, entries, label, testid, onPick }) {
    closeListMenu(holder, host);
    host.innerHTML = window.Menu.menuHtml(entries, { label, testid });
    const menu = host.querySelector('.ui-menu');
    anchor.setAttribute('aria-expanded', 'true');
    holder.anchor = anchor;
    window.Menu.place(menu, anchor);
    holder.menu = window.Menu.bindLater(menu, {
      anchor,
      onPick: (id) => { closeListMenu(holder, host); onPick(id); },
      onClose: (why) => { closeListMenu(holder, host); if (why === 'escape') anchor.focus({ preventScroll: true }); },
    }, (opened) => holder.menu === opened);
  }
  function closeListMenu(holder, host) {
    holder.menu?.close();
    holder.menu = null;
    holder.anchor?.setAttribute('aria-expanded', 'false');
    holder.anchor = null;
    if (host) host.innerHTML = '';
  }
  function listToolbar(prefix) {
    return `<div class="list-toolbar" role="search">
          <input type="search" id="${prefix}-search" class="list-search" data-testid="${prefix}-search" autocomplete="off" aria-label="${esc(t(`${prefix}.search`))}" placeholder="${esc(t(`${prefix}.search_placeholder`))}" />
          <div id="${prefix}-origin-filter" class="seg sm" role="group" data-testid="${prefix}-origin-filter" aria-label="${esc(t(`${prefix}.origin_filter`))}">${ORIGINS.map((o) =>
            `<button type="button" data-origin="${o}" class="${o === 'all' ? 'active' : ''}" aria-pressed="${o === 'all'}" aria-label="${esc(t(`agents.origin_${o}`))}">${t(`agents.origin_${o}`)} <span class="mono small muted" data-count></span></button>`).join('')}</div>
        </div>`;
  }
  window.AgentCards = {
    card: agentCard,
    closeListMenu,
    listToolbar,
    openListMenu,
    originOf,
    paintOrigins,
  };
  window.Actions.register('agentCard', (a, opts) => agentCard(a, opts)); // the Workflow builder's picker asks for it (actions.js)

  // The workflows' agents, one heading and one table (#409) per workflow file; a file that doesn't
  // load shows its error once, in its heading.
  function workflowSections(rows, skillIds) {
    const files = [...new Set(rows.map((a) => a.workflow.file))];
    return files.map((file) => {
      const of = rows.filter((a) => a.workflow.file === file);
      const broken = of.find((a) => a.workflowError);
      const ok = of.filter((a) => !a.workflowError);
      return `<div class="agents-group"><h3>${esc(of[0].workflow.name)}</h3><span class="muted small mono">${esc(file)}</span>${
        broken ? `<p class="error small">${t('agents.could_not_load_this_workflow')} ${esc(broken.error)}</p>` : ''}</div>${ok.length ? `
        <div class="agents-table" role="table" aria-label="${esc(of[0].workflow.name)}">
          <div class="agents-row agents-head" role="row">
            <span role="columnheader">${t('agents.col_agent')}</span><span role="columnheader">${t('agents.col_facts')}</span>
            <span role="columnheader">${t('agents.col_skills')}</span><span role="columnheader" class="agents-cell-actions">${t('agents.col_actions')}</span>
          </div>
          ${ok.map((a) => agentCard(a, { skillIds, actions: true })).join('')}
        </div>` : ''}`;
    }).join('');
  }

  // #409: whether an agent matches the search
  function matchesSearch(a) {
    const q = listView.q.trim().toLowerCase();
    return !q || [a.name, a.description, a.key, a.workflow?.name].some((v) => String(v || '').toLowerCase().includes(q));
  }

  async function refreshAgents() {
    const box = $a('#agents-list');
    try {
      [agents, state.skills] = await Promise.all([api.listAgents(), api.listSkills()]);
    } catch (e) {
      box.innerHTML = `<div class="empty-state"><b>${t('agents.could_not_load_the_agents')}</b><p class="muted">${esc(errMsg(e))}</p></div>`;
      return;
    }
    applySupervisorLook();
    renderAgentList();
  }

  // #409: the list under the search and the filters (only it redraws: the search keeps its focus)
  function renderAgentList() {
    const box = $a('#agents-list');
    closeAgentMenu();
    const skillIds = new Set((state.skills || []).map((s) => s.id));
    const found = agents.filter(matchesSearch);
    paintOrigins($a('#agents-origin-filter'), listView.origin, (o) => (o === 'all' ? found.length : found.filter((a) => originOf(a) === o).length));
    const shown = found.filter((a) => listView.origin === 'all' || originOf(a) === listView.origin);
    const own = shown.filter((a) => !a.workflow);
    // the "create your first agent" card while there is none, unless a search or another origin hides "Mine"
    const invite = !listView.q.trim() && ['all', 'mine'].includes(listView.origin) && !agents.some((a) => !a.workflow && !a.system);
    box.innerHTML = !shown.length && !invite ? `<div class="empty-state" data-testid="agents-no-match"><b>${t('agents.no_agent_matches')}</b></div>`
      : own.map((a) => agentCard(a, { skillIds, actions: true })).join('') + (invite ? `
      <div class="card agent-empty">
        <b>${t('agents.create_your_first_agent')}</b>
        <p class="muted small">${t('agents.give_it_a_look_a_prompt')}</p>
        <div><button class="btn primary sm" id="empty-new-agent" type="button">${t('agents.new_agent')}</button></div>
      </div>` : '') + workflowSections(shown.filter((a) => a.workflow), skillIds);
    $a('#empty-new-agent')?.addEventListener('click', () => openAgentModal(null));
    box.querySelectorAll('.agent-card').forEach((c) => (c.onclick = async (e) => {
      const a = agents.find((x) => x.id === c.dataset.id);
      const btn = e.target.closest('[data-act]');
      const act = btn?.dataset.act;
      if (act === 'menu') return listView.anchor === btn ? closeAgentMenu() : openAgentMenu(a, btn);
      if (act === 'open-workflow') return window.Actions.call('showWorkflowDefinition', a.workflow.file);
      if (act === 'duplicate') return duplicateAgent(a);
      openAgentModal(a);
    }));
  }

  // #409: my agent's ⋯ menu (packages/ui-kit/menu.js), opened under its button, Move to trash inside
  function openAgentMenu(a, anchor) {
    openListMenu(listView, {
      host: $a('#agents-menu-host'),
      anchor,
      entries: [{ id: 'trash', label: t('agents.move_to_trash'), danger: true, testid: 'agent-menu-trash' }],
      label: t('agents.menu_label'),
      testid: 'agent-menu',
      onPick: (id) => { if (id === 'trash') removeAgent(a); },
    });
  }
  const closeAgentMenu = () => closeListMenu(listView, $a('#agents-menu-host'));

  // "Duplicate as my agent": a user agent (editable) from a workflow's agent: its name, prompt,
  // skills (families) and look; then opens it in the editor.
  async function duplicateAgent(a) {
    try {
      const created = await api.createAgent({
        name: a.name,
        description: `From the ${a.workflow.name} workflow (${a.key}).`,
        prompt: a.prompt || a.description,
        skills: a.skills,
        appearance: a.appearance || undefined,
      });
      closeModal('#agent-modal');
      await refreshAgents();
      openAgentModal(agents.find((x) => x.id === created.id) || created);
    } catch (e) {
      if (!$a('#agent-modal').classList.contains('hidden')) $a('#ag-error').textContent = errMsg(e);
      else showToast(t('agents.could_not_duplicate_the_agent'), errMsg(e));
    }
  }

  async function removeAgent(a) {
    if (!(await confirmDialog(t('agents.remove_agent'), t('agents.move_the_agent_name_to_the', { name: a.name }), t('agents.move_to_trash')))) return false;
    try { await api.removeAgent(a.id); } catch (e) {
      // from the editor its error line, from the list's ⋯ menu a toast (#409)
      if (!$a('#agent-modal').classList.contains('hidden')) $a('#ag-error').textContent = errMsg(e);
      else showToast(t('agents.remove_agent'), errMsg(e));
      return false;
    }
    refreshAgents();
    return true;
  }

  // ---- editor ---------------------------------------------------------------------------
  function openAgentModal(a) {
    ed.agent = a;
    ed.look = { ...defaultLook(), ...(a?.appearance || {}) };
    ed.custom = !a?.workflow || !!a.appearance;
    // #309: the colours as #RRGGBB (what the hex fields show and Save stores)
    for (const c of COLORS) ed.look[c.key] = window.AgentColors.normalizeHex(ed.look[c.key]) || defaultLook()[c.key];
    ed.hexErrors = {};
    ed.skills = new Set(a?.skills || []);
    ed.state = 'idle';
    ed.filter = '';
    ed.effort = a?.effort || 'high';
    ed.calibration = a?.calibration || null;
    ed.cost = a?.calibration ? a.cost || PoCalibration.cost.DEFAULT : null;
    const system = isReadOnly();
    const workflow = isWorkflow();
    $a('#agent-modal-title').textContent = a ? (workflow ? `${a.name} · ${a.workflow.name}` : isSystem() ? t('agents.customize_the_value', { value: a.id === SUPERVISOR ? 'supervisor' : a.name }) : t('agents.edit_name', { name: a.name })) : t('agents.new_agent');
    $a('#ag-system-note').classList.toggle('hidden', !isSystem());
    $a('#ag-system-where').textContent = SHOWN_IN[a?.id] ? t(SHOWN_IN[a.id]) : '';
    $a('#ag-system-can').textContent = CAN_CHANGE[a?.id] ? t(CAN_CHANGE[a.id]) : t('agents.how_it_looks');
    $a('#ag-model-hint').textContent = MODEL_HINT[a?.id] ? t(MODEL_HINT[a.id]) : '';
    $a('#ag-effort-hint').textContent = t(EFFORT_HINT);
    // #189: the Product Owner's Planning section
    $a('#ag-planning').classList.toggle('hidden', !ed.calibration);
    $a('#ag-calibration-box').innerHTML = ed.calibration ? PoCalibration.sliderHtml({ id: 'ag-calibration', value: ed.calibration }) : '';
    $a('#ag-cost-box').innerHTML = ed.cost ? PoCalibration.cost.sliderHtml({ id: 'ag-cost', value: ed.cost }) : '';
    $a('#ag-workflow-note').classList.toggle('hidden', !workflow);
    $a('#ag-workflow-name').textContent = workflow ? a.workflow.name : '';
    $a('#ag-workflow-facts').classList.toggle('hidden', !workflow);
    $a('#ag-workflow-facts').innerHTML = workflow ? [
      ['Workflow', `${a.workflow.name} (${a.workflow.file}) · agent ${a.key}`],
      ['Provider', a.provider || 'none'],
      ['Model', a.model || 'CLI default'],
      ['Effort', a.effort || 'default'],
      ...(a.pickedAtStart?.length ? [['Picked at start', `${a.pickedAtStart.join(', ')}: the values above are the workflow's defaults`]] : []),
      ['Session', a.session],
      ['Capabilities', a.capabilities],
      ['Used in steps', a.steps?.join(', ') || 'none'],
    ].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('') : '';
    $a('#btn-ag-open-workflow').classList.toggle('hidden', !canOpenWorkflow(workflow));
    $a('#btn-ag-duplicate').classList.toggle('hidden', !workflow);
    $a('#ag-model-row').classList.toggle('hidden', !isTunable());
    $a('#ag-model').value = a?.model || '';
    $a('#ag-model-list').innerHTML = (window.ChatModels?.models?.('claude') || []).map((m) => `<option value="${esc(m)}"></option>`).join('');
    renderEffort();
    $a('#ag-name').value = a?.name || '';
    $a('#ag-description').value = systemText(a, 'description') || ''; // a built-in agent's is read-only, never saved
    $a('#ag-prompt').value = systemText(a, 'prompt') || '';
    for (const sel of ['#ag-name', '#ag-description', '#ag-prompt']) $a(sel).readOnly = system;
    for (const sel of ['#ag-name-req', '#ag-prompt-req']) $a(sel).classList.toggle('hidden', system);
    $a('#ag-skill-search').value = '';
    $a('#ag-skill-search').classList.toggle('hidden', system);
    $a('#btn-ag-remove').classList.toggle('hidden', !a || system);
    $a('#ag-error').textContent = '';
    renderStates();
    renderLookControls();
    renderSkills();
    renderPreview();
    openModal('#agent-modal');
    $a('.ag-form').scrollTop = 0;
    if (system) document.activeElement?.blur(); else $a('#ag-name').focus({ preventScroll: true });
  }

  function renderPreview() {
    const name = $a('#ag-name').value.trim() || (isReadOnly() ? ed.agent.name : 'New agent');
    // not customised: the provider's robot in the role colour, as the card and the run show it
    const paint = ed.custom ? '' : roleColor(ed.agent);
    $a('#ag-robot').innerHTML = Robots.svg(ed.custom ? variantOf(ed.look, name) : providerVariant(ed.agent), ed.state, paint ? { color: paint } : {});
  }

  function renderEffort() {
    $a('#ag-effort').innerHTML = ['default', ...(window.ChatModels?.EFFORTS || ['low', 'medium', 'high', 'xhigh'])]
      .map((e) => `<button type="button" data-effort="${e}" class="${e === ed.effort ? 'active' : ''}">${effortText(e)}</button>`).join('');
  }

  function renderStates() {
    $a('#ag-states').innerHTML = PREVIEW_STATES.map((k) =>
      `<button type="button" class="chip${k === ed.state ? ' active' : ''}" data-state="${k}">${esc(t(`agents.state_${k}`))}</button>`).join('');
  }

  // #309: a row's colour that is none of its presets is a custom colour: its own selected swatch, and
  // the hex field shows it. The hex field's error is kept per row so a re-render keeps it.
  const isPreset = (c, hex) => c.swatches.some((h) => h.toUpperCase() === String(hex).toUpperCase());
  function renderLookControls() {
    $a('#ag-colors').innerHTML = COLORS.map((c) => {
      const hex = String(ed.look[c.key] || '').toUpperCase();
      const custom = !isPreset(c, hex);
      const error = ed.hexErrors?.[c.key] || '';
      return `
      <div class="ag-color" data-color="${c.key}" data-testid="agent-color-row">
        <div class="ag-color-head" data-testid="agent-color-row-head"><b>${esc(colorLabel(c))}</b> <span class="muted">${esc(colorHint(c))}</span></div>
        <div class="ag-swatches">
          ${c.swatches.map((h) => `<button type="button" class="ag-swatch${h.toUpperCase() === hex ? ' active' : ''}" data-hex="${h}" style="background:${h}" title="${h}" aria-label="${esc(colorLabel(c))} ${h}"></button>`).join('')}
          <label class="ag-custom${custom ? ' active' : ''}" title="${custom ? t('agents.custom_color_hex', { hex }) : t('agents.any_color')}"><input type="color" value="${hex.toLowerCase()}" aria-label="${t('agents.label_any_color', { label: colorLabel(c) })}" /><span class="ag-custom-swatch${custom ? ' active' : ''}" data-testid="agent-color-custom" aria-pressed="${custom ? 'true' : 'false'}" style="${custom ? `background:${hex}` : ''}">${custom ? '' : '+'}</span></label>
          <input type="text" class="ag-hex mono" data-testid="agent-color-hex" value="${hex}" maxlength="7" spellcheck="false" aria-label="${t('agents.label_hex', { label: colorLabel(c) })}" aria-invalid="${error ? 'true' : 'false'}" placeholder="${t('agents.rrggbb')}" />
        </div>
        <div class="ag-hex-error small" data-testid="agent-color-hex-error" role="alert">${esc(error)}</div>
      </div>`;
    }).join('');
    $a('#ag-eyes').innerHTML = Robots.EYE_STYLES.map((k) =>
      `<button type="button" data-eyes="${k}" class="${k === ed.look.eyes ? 'active' : ''}">${esc(eyeLabel(k))}</button>`).join('');
    $a('#ag-emblems').innerHTML = Robots.EMBLEMS.map((k) =>
      `<button type="button" class="ag-emblem${k === ed.look.emblem ? ' active' : ''}" data-emblem="${k}" title="${esc(emblemLabel(k))}" aria-label="${esc(emblemLabel(k))}">${
        k !== 'none' ? Robots.emblem(k) : '<span class="ag-none" aria-hidden="true"></span>'}</button>`).join('');
  }

  function setLook(patch) {
    Object.assign(ed.look, patch);
    for (const key of Object.keys(patch)) delete ed.hexErrors[key];
    ed.custom = true;
    renderLookControls();
    renderPreview();
  }

  // #309: what the owner typed in a row's hex field: a valid colour selects it (the swatch, the "+",
  // the preview); an invalid one is not stored, the row says so and keeps its colour.
  function typeHex(key, text) {
    const hex = window.AgentColors?.normalizeHex ? window.AgentColors.normalizeHex(text) : null;
    if (hex) { setLook({ [key]: hex }); return; }
    ed.hexErrors[key] = String(text).trim() ? `Not a color: "${String(text).trim()}". Type a hex like #1A2B3C.` : 'Type a hex like #1A2B3C.';
    renderLookControls();
  }

  function shuffleLook() {
    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
    const [body, shell, visor, glow] = COLORS.map((c) => pick(c.swatches));
    setLook({ body, shell, visor, glow, eyes: pick(Robots.EYE_STYLES), emblem: pick(Robots.EMBLEMS) });
  }

  function renderSkills() {
    const box = $a('#ag-skills');
    const all = state.skills || [];
    const known = new Set(all.map((s) => s.id));
    $a('#ag-skill-count').textContent = String(ed.skills.size);
    if (isReadOnly()) {
      const from = isWorkflow() ? 'from the workflow' : 'built in';
      box.innerHTML = [...ed.skills].map((s) => `<div class="ag-skill fixed"><span class="mono">${esc(s)}</span><span class="muted small">${from}</span></div>`).join('')
        || `<p class="muted small">${t('agents.no_skills')}</p>`;
      return;
    }
    const q = ed.filter.trim().toLowerCase();
    // selected skills that are no longer in the workspace stay listed so they can be unchecked
    const missing = [...ed.skills].filter((s) => !known.has(s)).map((id) => ({ id, name: id, missing: true }));
    const rows = [...missing, ...all].filter((s) => !q || `${s.name} ${s.description || ''}`.toLowerCase().includes(q));
    // selected first, then by name
    rows.sort((a, b) => ed.skills.has(b.id) - ed.skills.has(a.id) || String(a.name).localeCompare(String(b.name)));
    box.innerHTML = rows.length ? rows.map((s) => `
      <label class="ag-skill${ed.skills.has(s.id) ? ' on' : ''}">
        <input type="checkbox" data-skill="${esc(s.id)}"${ed.skills.has(s.id) ? ' checked' : ''} />
        <span class="ag-skill-text"><span class="ag-skill-name"><b class="mono">${esc(s.name)}</b>${s.missing ? `<span class="badge warn">${t('agents.missing')}</span>` : ''}</span>
          <span class="muted small">${esc(s.missing ? t('agents.not_in_the_workspace_anymore') : s.description || '')}</span></span>
      </label>`).join('') : `<p class="muted small">${all.length ? t('agents.no_skill_matches_the_filter') : t('agents.no_skills_in_the_workspace_yet')}</p>`;
  }

  async function saveAgent(e) {
    e.preventDefault();
    const data = isTunable()
      ? { appearance: ed.look, model: $a('#ag-model').value.trim(), effort: ed.effort, ...(ed.calibration ? { calibration: ed.calibration, cost: ed.cost } : {}) }
      : isWorkflow()
      // only the look; null = back to the provider's robot
      ? { appearance: ed.custom ? ed.look : null }
      : isSystem()
      ? { appearance: ed.look }
      : { name: $a('#ag-name').value, description: $a('#ag-description').value, prompt: $a('#ag-prompt').value, skills: [...ed.skills], appearance: ed.look };
    const btn = $a('#btn-ag-save');
    btn.disabled = true;
    try {
      if (ed.agent) await api.saveAgent(ed.agent.id, data);
      else await api.createAgent(data);
      closeModal('#agent-modal');
      refreshAgents();
    } catch (err) {
      $a('#ag-error').textContent = errMsg(err);
    } finally {
      btn.disabled = false;
    }
  }

  function init() {
    if (!$a('#view-agents')) return;
    $a('#btn-new-agent').onclick = () => openAgentModal(null);
    $a('#agent-form').onsubmit = saveAgent;
    $a('#btn-ag-cancel').onclick = () => closeModal('#agent-modal');
    $a('#btn-ag-remove').onclick = async () => {
      if (ed.agent && (await removeAgent(ed.agent))) closeModal('#agent-modal');
    };
    $a('#btn-ag-open-workflow').onclick = () => {
      const file = ed.agent?.workflow?.file;
      if (!file) return;
      closeModal('#agent-modal');
      window.Actions.call('showWorkflowDefinition', file);
    };
    $a('#btn-ag-duplicate').onclick = () => { if (ed.agent?.workflow) duplicateAgent(ed.agent); };
    $a('#btn-ag-shuffle').onclick = shuffleLook;
    // a workflow's agent goes back to its provider's robot
    $a('#btn-ag-reset').onclick = () => {
      setLook({ ...defaultLook() });
      if (isWorkflow()) { ed.custom = false; renderPreview(); }
    };
    $a('#ag-effort').onclick = (e) => { const b = e.target.closest('[data-effort]'); if (b) { ed.effort = b.dataset.effort; renderEffort(); } };
    // saved with the form's Save, like the model and the effort
    PoCalibration.bindSlider($a('#ag-calibration-box'), (v) => { ed.calibration = v; });
    PoCalibration.cost.bindSlider($a('#ag-cost-box'), (v) => { ed.cost = v; });
    $a('#ag-name').addEventListener('input', renderPreview);
    $a('#ag-states').onclick = (e) => {
      const b = e.target.closest('[data-state]');
      if (!b) return;
      ed.state = b.dataset.state;
      renderStates();
      renderPreview();
    };
    $a('#ag-colors').addEventListener('click', (e) => {
      const b = e.target.closest('[data-hex]');
      if (b) setLook({ [b.closest('[data-color]').dataset.color]: b.dataset.hex });
    });
    // the native picker fires `input` while dragging: update the preview only, re-render on `change`
    $a('#ag-colors').addEventListener('input', (e) => {
      if (e.target.type !== 'color') return;
      ed.look[e.target.closest('[data-color]').dataset.color] = e.target.value.toUpperCase();
      ed.custom = true;
      renderPreview();
    });
    $a('#ag-colors').addEventListener('change', (e) => {
      if (e.target.type === 'color') { delete ed.hexErrors[e.target.closest('[data-color]').dataset.color]; renderLookControls(); }
      else if (e.target.classList.contains('ag-hex')) typeHex(e.target.closest('[data-color]').dataset.color, e.target.value);
    });
    // Enter in a hex field commits it like leaving it, without submitting the form
    $a('#ag-colors').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.classList?.contains('ag-hex')) { e.preventDefault(); typeHex(e.target.closest('[data-color]').dataset.color, e.target.value); }
    });
    $a('#ag-eyes').onclick = (e) => { const b = e.target.closest('[data-eyes]'); if (b) setLook({ eyes: b.dataset.eyes }); };
    $a('#ag-emblems').onclick = (e) => { const b = e.target.closest('[data-emblem]'); if (b) setLook({ emblem: b.dataset.emblem }); };
    $a('#ag-skill-search').oninput = (e) => { ed.filter = e.target.value; renderSkills(); };
    $a('#ag-skills').addEventListener('change', (e) => {
      const id = e.target.dataset?.skill;
      if (!id) return;
      if (e.target.checked) ed.skills.add(id); else ed.skills.delete(id);
      // no re-render: the rows would jump (selected ones are sorted first)
      e.target.closest('.ag-skill').classList.toggle('on', e.target.checked);
      $a('#ag-skill-count').textContent = String(ed.skills.size);
    });
    // #409: the search and the origin filters redraw the list only
    $a('#agents-search').value = listView.q; // a redrawn screen (language change) keeps its search
    $a('#agents-search').oninput = (e) => { listView.q = e.target.value; renderAgentList(); };
    $a('#agents-origin-filter').onclick = (e) => {
      const b = e.target.closest('[data-origin]');
      if (b) { listView.origin = b.dataset.origin; renderAgentList(); }
    };
    // the built-in agents' customized looks, for the screens that show them
    api.listAgents().then((list) => { agents = list; applySupervisorLook(); }).catch(() => {});
  }

  registerView({
    id: 'agents',
    nav: { label: 'Agents', area: 'automation', icon: window.Icons.icon('bot') },
    markup: () => `
      <section id="view-agents" class="view hidden">
        <div class="page-head">
          <div>
            <h1>${t('agents.agents')}</h1>
            <p class="muted small">${t('agents.reusable_agents_a_look_a_prompt')} <span id="agents-dir" class="mono"></span></p>
          </div>
          <div class="row">
            <button id="btn-new-agent" class="btn primary nowrap">${t('agents.new_agent')}</button>
          </div>
        </div>
        ${listToolbar('agents')}
        <div id="agents-list" class="card-grid agents-grid"></div>
        <div id="agents-menu-host"></div>
      </section>`,
    modals: () => `
  <div id="agent-modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="agent-modal-title">
    <form id="agent-form" class="modal-card agent-editor">
      <aside class="ag-preview">
        <div id="ag-robot" class="ag-robot" data-testid="agent-editor-robot"></div>
        <div id="ag-states" class="ag-states" role="group" aria-label="${t('agents.preview_state')}"></div>
        <div class="ag-look-actions">
          <button type="button" id="btn-ag-shuffle" class="btn ghost sm" title="${t('agents.pick_random_colors_eyes_and_emblem')}">${t('agents.shuffle_look')}</button>
          <button type="button" id="btn-ag-reset" class="btn ghost sm" title="${t('agents.back_to_the_default_look')}">${t('agents.reset_look')}</button>
        </div>
      </aside>
      <div class="ag-form">
        <h3 id="agent-modal-title">${t('agents.new_agent')}</h3>
        <p id="ag-system-note" class="ag-note hidden">${t('agents.built_into_the_platform_its_prompt')} <span id="ag-system-can">${t('agents.how_it_looks')}</span>${t('agents.the_new_look_shows_wherever')} <span id="ag-system-where">${t('agents.the_supervisor_appears_e_g_write')}</span>.</p>
        <p id="ag-workflow-note" class="ag-note hidden">${t('agents.defined_in_the')} <b id="ag-workflow-name"></b> ${t('agents.workflow_its_prompt_skills_model_and')}</p>
        <div class="field">
          <label for="ag-name">${t('agents.name')} <span class="req" id="ag-name-req">*</span></label>
          <input type="text" id="ag-name" maxlength="60" placeholder="${t('agents.e_g_security_reviewer')}" />
        </div>
        <div class="field">
          <label for="ag-description">${t('agents.description')} <span class="muted">${t('agents.one_line_shown_on_the_card')}</span></label>
          <input type="text" id="ag-description" maxlength="200" placeholder="${t('agents.e_g_reviews_diffs_for_injection')}" />
        </div>
        <!-- the Product Owner only (#189): how it trades speed for quality when it plans (first: its main setting) -->
        <div id="ag-planning" class="hidden">
          <h4 class="ag-section">${t('agents.planning')}</h4>
          <div class="field">
            <label for="ag-calibration">${t('agents.speed_quality')}</label>
            <div id="ag-calibration-box"></div>
            <p class="hint">${t('agents.what_this_changes_how_many_runs')}</p>
          </div>
          <div class="field">
            <label for="ag-cost">${t('agents.cost_economy_generous')}</label>
            <div id="ag-cost-box"></div>
            <p class="hint">${t('agents.what_this_changes_how_many_issues')}</p>
          </div>
        </div>

        <h4 class="ag-section">${t('agents.look')}</h4>
        <div id="ag-colors" class="ag-colors"></div>
        <div class="field">
          <label>${t('agents.eyes')}</label>
          <div id="ag-eyes" class="seg ag-eyes" role="group" aria-label="${t('agents.eyes')}"></div>
        </div>
        <div class="field">
          <label>${t('agents.emblem')}</label>
          <div id="ag-emblems" class="ag-emblems" role="group" aria-label="${t('agents.emblem')}"></div>
        </div>

        <h4 class="ag-section">${t('agents.behavior')}</h4>
        <div class="field">
          <label for="ag-prompt">${t('agents.prompt')} <span class="req" id="ag-prompt-req">*</span> <span class="muted">${t('agents.the_agent_s_context_what_it')}</span></label>
          <textarea id="ag-prompt" rows="9" placeholder="${t('agents.you_are_a_security_reviewer_you')}"></textarea>
        </div>
        <div class="field">
          <label>${t('agents.skills')} <span class="muted">(<span id="ag-skill-count">0</span> ${t('agents.selected_always_given_to_this_agent')}</span></label>
          <input type="text" id="ag-skill-search" placeholder="${t('agents.filter_skills')}" />
          <div id="ag-skills" class="ag-skills"></div>
        </div>
        <!-- the Product Owner only (#105): its model and effort (Claude Code) -->
        <div id="ag-model-row" class="row hidden">
          <div class="field">
            <label for="ag-model">${t('agents.model')} <span class="muted">${t('agents.claude_code')}</span></label>
            <input type="text" id="ag-model" list="ag-model-list" maxlength="80" placeholder="${t('agents.claude_opus_5_5')}" />
            <datalist id="ag-model-list"></datalist>
            <p id="ag-model-hint" class="hint"></p>
          </div>
          <div class="field">
            <label>${t('agents.effort')}</label>
            <div id="ag-effort" class="seg sm" role="group" aria-label="${t('agents.effort')}"></div>
            <p id="ag-effort-hint" class="hint"></p>
          </div>
        </div>
        <!-- a workflow's agent only (#68): what the workflow's YAML says, read-only -->
        <dl id="ag-workflow-facts" class="ag-facts hidden"></dl>

        <p id="ag-error" class="error small"></p>
        <div class="modal-actions">
          <button type="button" id="btn-ag-remove" class="btn ghost danger hidden">${t('common.remove')}</button>
          <button type="button" id="btn-ag-open-workflow" class="btn ghost hidden">${t('agents.open_in_workflow')}</button>
          <button type="button" id="btn-ag-duplicate" class="btn ghost hidden">${t('agents.duplicate_as_my_agent')}</button>
          <span class="spacer"></span>
          <button type="button" id="btn-ag-cancel" class="btn ghost">${t('common.cancel')}</button>
          <button type="submit" id="btn-ag-save" class="btn primary">${t('common.save')}</button>
        </div>
      </div>
    </form>
  </div>`,
    mount: init,
    show: refreshAgents,
  });
})();
