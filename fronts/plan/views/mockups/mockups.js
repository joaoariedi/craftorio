/* global api */
// Mockups screen (#625, Plan & Design › Mockups, D1): the header's project's mockup screens, kept in
// <workspace>/mockups/<projectId>/ (the mockups: channels, packages/engine/fronts/plan/channels/mockups.js). What leads:
// the screens by title (the gallery, one card each, Open → the editor window, mockups:open-editor; the
// editor is fronts/plan/views/mockups/mockup-editor.js). Before the visual kit and the first screen, the
// empty state says what to do next: Build the project's UI kit (#345: an icon, the build's moments card
// mockups-kit-moments with the elapsed time and the usual duration, a secondary "Draw a draft without a
// kit" that opens New mockup; the deterministic machine step, then the
// ui-kit-map workflow when real) with its D15 estimate shown first (mockups:estimate, build-kit:
// $1.50–$4.00). New mockup is a dialog (Title, Prompt, Create) with the generate-screen estimate; the
// simulated designer (CRAFTORIO_SIMULATION_ONLY) writes the screen at once, a real one starts a
// mockup-generate run. A Discovery card's "Mock this card" calls MockupsActions.fromCard.
// #835: once the kit exists, a tablist Gallery | Kit; Export .zip (mockups:export, base64 → a Blob download).
// #191: the Kit tab is a Storybook-like component catalogue (mockups-kit.js: the tree, fitted samples, a
// component's stage and inspector, Foundations); its source viewer is the mockups-source-dialog here.
// #836: Recreate from the running app opens the same dialog in recreate mode (Title, an optional app page,
// the recreate-screen estimate first) → mockups:recreate (refused without Run App / Local preview). In
// the main window, the editor's handoff (AgentsWindow.onNavigate): 'mockups:start-run' opens the Start
// panel (openDrawer) with the `mockup` input filled, never a run; 'mockups:prepare-issues' opens the #258
// commit dialog (DiscoveryCommit.open) of the Discovery card the mockup is attached to, with the crops.
// #837: Export to the repository opens a dialog (a checkbox per screen, "Make the kit the official design
// system", Q-2) whose Export opens the Start panel on workflows/mockups-export.yaml with the chosen slugs
// (`slugs` and `screens`) and `kit_official`; never a run (the owner starts it, the run opens the PR).
// Test ids: mockups-view, mockups-empty, mockups-build-kit, mockups-new, mockups-gallery, mockups-card,
// mockups-open, mockups-new-dialog, mockups-kit, mockups-gallery-tab, mockups-kit-tab, mockups-kit-panel,
// mockups-kit-token, mockups-kit-component, mockups-kit-preview, mockups-export, mockup-recreate-from-app,
// mockups-export-repo, mockups-export-repo-dialog, mockups-export-repo-screen, mockups-export-repo-official,
// mockups-export-repo-submit, mockups-source-dialog (#191; the Kit tab's own ids are in mockups-kit.js),
// mockups-kit-badge, mockups-kit-loader, mockups-kit-open-run, mockups-kit-warning, mockups-kit-retry (#189),
// mockup-card-drawing, mockup-card-failed, mockup-card-retry, mockup-card-delete (#192),
// mockup-editor-page, mockup-editor-close (#195).
// #195: where mockups:open-editor answers { opened: false, reason: 'no-host' } (a browser on the engine's
// server: no window to open), Open shows the editor inside the page (openInPage: full screen over the shell,
// MockupEditor.mount, Close back to the gallery); 'refused' is an error line.
// #189: while the project's ui-kit-map run maps the kit's components (runs:active, or mockups:kit's mapRun)
// the badge reads "Mapping components" and a large loader (elapsed time, Open run) replaces the empty
// gallery and the Kit tab; its end (workflow.finished, or the few-second poll) refreshes the screen; a
// failed or stopped run leaves "Tokens only" with a warning and Retry (Build again). New mockup stays usable.
// #192: a screen the designer is drawing (mockups:list `designer`) shows "Drawing…" in its card; a failed
// one "Failed" with Try again (mockups:retry-screen) and Delete (asked first, mockups:delete-screen); the
// editor's 'mockups:open-run' handoff opens the run here.
// #194: the dialog (both modes) chooses the designer: a provider select (every agent CLI of
// window.ChatModels; one not installed or not signed in is disabled with SetupModel's reason) and a model
// select (Claude + Fable 5.2 by default, marked "Recommended for mockups", with a hint); the estimate
// follows the model; Create / Recreate pass provider and model and remember them per project
// (localStorage craftorio.mockups.designer). Test ids: mockups-new-provider, mockups-new-model,
// mockups-new-model-hint, mockups-new-estimate.
// #356: Create refused by the concurrent run limit names the run in the way in the interface language
// (runs:active; "The spec of X is being written") with a link to Settings › Execution. Test ids:
// mockups-run-limit, mockups-run-limit-settings.
// Registers itself with registerView (view-registry.js); uses app.js globals ($, esc, api, errMsg,
// openModal, closeModal, showToast, showView), MockupModel (packages/shared/mockup-model.js), CurrentProject.
(() => {
  // projectId: the header's; screens: mockups:list's rows; kit: mockups:kit (null before it is built)
  // tab: 'gallery' or 'kit' (#835); dialog: what the New mockup dialog does, 'new' or 'recreate' (#836)
  // #189 active: runs:active's rows (the project's live ui-kit-map run); kitRunIds: the ui-kit-map runs seen;
  // mapEnded: { runId, status, error } of one that finished here (workflow.finished); ticks: the loader's timer
  const mk = { projectId: null, screens: [], kit: null, seq: 0, busy: false, tab: 'gallery', dialog: 'new', active: [], kitRunIds: new Set(), mapEnded: null, ticks: 0, designer: null, env: [], estimateSeq: 0, kitBuild: null };
  // a run's status: stopped without success (RunProgress, packages/shared/run-progress-model.js)
  const runFailed = (status) => !!window.RunProgress?.runFailed?.(status);
  const ICON = window.Icons.icon('desktop');

  const currentProjectId = async () => (await (window.CurrentProject?.resolve?.() ?? window.CurrentProject?.get?.())) || null;
  const errorLine = (msg) => { const p = $('#mockups-error'); if (p) p.textContent = msg || ''; };
  const money = (n) => (window.I18n?.formatCost ? window.I18n.formatCost(n) : (Number(n) || 0).toFixed(2));

  // D15: the estimate of an action from the service (the page's MockupModel when it has none);
  // #194 for the chosen designer { provider, model } when given
  async function estimate(action, choice = {}) {
    const { provider = null, model = null } = choice;
    let e = null;
    try { e = await api.estimateMockupCost?.(action, provider, model); } catch { e = null; }
    return e || window.MockupModel?.estimateCost?.(action, { provider, model }) || { model: null, min: 0, max: 0 };
  }
  const estimateText = (e) => window.MockupsKitDrawer.estimateText(e, money);

  // ---- #194 the designer's provider and model (window.ChatModels, the provider registry) ---------
  const DESIGNER_LS = 'craftorio.mockups.designer';
  const recommendedModel = () => window.MockupModel?.DEFAULT_DESIGNER_MODEL || 'claude-fable-5-2';
  const defaultChoice = () => ({ provider: 'claude', model: recommendedModel() });
  // a model's readable name (Robots.plaqueFor: claude-fable-5-2 → Fable 5.2)
  const modelName = (m) => window.Robots?.plaqueFor?.(m) || m;
  const designerProviders = () => Object.values(window.ChatModels?.PROVIDERS || {});
  const savedChoices = () => { try { return JSON.parse(localStorage.getItem(DESIGNER_LS) || '{}') || {}; } catch { return {}; } };
  // the project's last choice, else Claude + Fable (a CLI no longer listed falls back to the default)
  function designerChoice(projectId) {
    const c = savedChoices()[projectId];
    return c && designerProviders().some((p) => p.key === c.provider) && c.model ? { provider: c.provider, model: c.model } : defaultChoice();
  }
  function rememberChoice(projectId, choice) {
    if (!projectId) return;
    try { localStorage.setItem(DESIGNER_LS, JSON.stringify({ ...savedChoices(), [projectId]: choice })); } catch { /* ignore */ }
  }
  // a CLI's model when none was chosen (MockupModel.defaultDesignerModel, the channel's rule too)
  const defaultModelFor = (key) => window.MockupModel?.defaultDesignerModel?.(key, window.ChatModels?.models?.(key) || []) || recommendedModel();
  // the CLIs' states the app already holds (start-drawer.js state.cliTools, from env:details at boot and Settings)
  const knownCliTools = () => (typeof state !== 'undefined' && Array.isArray(state?.cliTools) ? state.cliTools : []);
  // SetupModel's badge of a CLI not ready (not installed or not signed in), else null
  function cliOff(key) {
    const tool = mk.env.find((x) => x?.id === key);
    const badge = tool && window.SetupModel?.statusBadge ? window.SetupModel.statusBadge(tool) : null;
    return badge && (badge.state === 'missing' || badge.state === 'signed-out') ? badge : null;
  }
  // a chosen CLI that is not ready gives way to the first ready one, with its default model
  function readyChoice(c) {
    if (!cliOff(c.provider)) return c;
    const ready = designerProviders().find((p) => !cliOff(p.key));
    return ready ? { provider: ready.key, model: defaultModelFor(ready.key) } : c;
  }
  // the dialog's two selects: every agent CLI (a CLI not installed or not signed in is disabled with
  // SetupModel's reason), the chosen CLI's models with Fable marked "Recommended for mockups"
  function renderDesigner() {
    mk.designer = readyChoice(mk.designer);
    const c = mk.designer;
    const provider = $('#mockups-new-provider');
    provider.innerHTML = designerProviders().map((p) => {
      const badge = cliOff(p.key);
      const off = !!badge;
      const reason = off ? ` disabled title="${esc(badge.label)}"` : '';
      return `<option value="${esc(p.key)}"${p.key === c.provider ? ' selected' : ''}${reason}>${esc(p.label)}${off ? ` (${esc(badge.label)})` : ''}</option>`;
    }).join('');
    provider.value = c.provider;
    const model = $('#mockups-new-model');
    const rec = recommendedModel();
    model.innerHTML = (window.ChatModels?.modelsWith?.(c.provider, c.model) || [c.model]).map((m) => {
      const mark = m === rec ? ` · ${esc(t('mockups.recommended_for_mockups'))}` : '';
      return `<option value="${esc(m)}"${m === c.model ? ' selected' : ''}>${esc(modelName(m))}${mark}</option>`;
    }).join('');
    model.value = c.model;
  }
  // the estimate of the dialog's action for the chosen model (the latest answer wins)
  async function renderNewEstimate() {
    const seq = ++mk.estimateSeq;
    const e = await estimate(mk.dialog === 'recreate' ? 'recreate-screen' : 'generate-screen', mk.designer);
    if (seq === mk.estimateSeq) $('#mockups-new-estimate').textContent = estimateText(e);
  }
  async function onProviderChange() {
    const key = $('#mockups-new-provider').value;
    mk.designer = { provider: key, model: defaultModelFor(key) };
    renderDesigner();
    await renderNewEstimate();
  }
  async function onModelChange() {
    mk.designer = { ...mk.designer, model: $('#mockups-new-model').value };
    renderDesigner();
    await renderNewEstimate();
  }

  // ---- the page ---------------------------------------------------------------------------------
  // poll (the few-second watch): the screen is drawn again only when what it shows changed (the screens'
  // designers, the kit's components, its mapping run), so focus, scroll and an action's error stay
  async function refresh({ poll = false } = {}) {
    const seq = ++mk.seq;
    const before = poll ? signature() : null;
    const projectId = await currentProjectId();
    let screens = [];
    let kit = null;
    let active = [];
    let error = '';
    if (projectId) {
      // #189 the live runs: a ui-kit-map run of the project means its components are being mapped
      const activeRuns = (async () => { try { return (await api.listActiveRuns?.()) || []; } catch { return []; } })();
      try {
        [screens, kit, active] = await Promise.all([api.listMockups(projectId), api.readMockupKit?.(projectId) ?? null, activeRuns]);
        mk.projectName = ((await api.listProjects?.()) || []).find((p) => p?.id === projectId)?.name || projectId;
      } catch (e) { error = errMsg(e); }
    }
    const kitEstimate = await estimate('build-kit');
    if (seq !== mk.seq) return; // a newer refresh answers
    if (projectId !== mk.projectId) mk.mapEnded = null;
    Object.assign(mk, { projectId, screens: Array.isArray(screens) ? screens : [], kit: kit || null, active: Array.isArray(active) ? active : [] });
    mk.kitEstimate = kitEstimate;
    if (poll && before === signature()) return;
    if (!poll || error) errorLine(error);
    render(kitEstimate);
  }
  function signature() {
    const screens = mk.screens.map((s) => [s.slug, s.title, s.designer?.runId || '', !!s.designer?.failed, !!s.designer]);
    const m = mappingRun();
    return JSON.stringify([mk.projectId, screens, componentCount(), mk.kit?.kit?.tokens?.length ?? 0, m?.runId || '', mapFailure()?.status || '']);
  }

  // #345 (design frame Ci) the next step Build the project's UI kit, a secondary Draw a draft without a kit (the New
  // mockup dialog: the kit is required to freeze, not to draw); while the kit builds, its moments (mockups-kit-drawer.js)
  function emptyHtml(kitEstimate) {
    if (mk.kitBuild) return `<div class="mockups-empty" data-testid="mockups-empty">${window.MockupsKitDrawer.buildingHtml(mk.kitBuild)}</div>`;
    const icon = (name) => window.Icons.icon(name);
    return `
      <div class="mockups-empty" data-testid="mockups-empty">
        ${icon('kit')}
        <h2>${t('mockups.kit_empty_title')}</h2>
        <p class="muted">${t('mockups.kit_empty_help')}</p>
        <p class="mockups-estimate small"><span class="badge neutral">${esc(estimateText(kitEstimate))}</span> <span class="muted">${t('mockups.free_when_simulated')}</span></p>
        <button type="button" class="btn primary btn-icon" data-testid="mockups-build-kit" data-mockups-build-kit>${icon('kit')}<span>${t('mockups.generate_kit')}</span></button>
        <p class="row mockups-kit-sketch-line">
          <button type="button" class="btn sm btn-icon" data-testid="mockups-kit-sketch" data-mockups-kit-sketch aria-describedby="mockups-sketch-hint">${icon('pointer')}<span>${t('mockups.kit_sketch')}</span></button>
          <span id="mockups-sketch-hint" class="muted small">${t('mockups.kit_sketch_hint')}</span>
        </p>
      </div>`;
  }

  // #191 when the kit was last built or mapped: "mapped today at 12:54", else the date
  function mappedText(iso) {
    const at = iso ? new Date(iso) : null;
    if (!at || Number.isNaN(at.getTime())) return '';
    const locale = typeof uiLocale === 'function' ? uiLocale() : undefined;
    const timeZone = typeof TimeZone !== 'undefined' ? TimeZone.current() : undefined;
    const day = (d) => d.toLocaleDateString('en-CA', { timeZone });
    if (day(at) === day(new Date())) return t('mockups.kit_mapped_today', { time: at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone }) });
    return t('mockups.kit_mapped_on', { date: at.toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone }) });
  }

  // the kit's line under the tabs (#191, as the approved proposal): "Kit ready", its components and tokens,
  // when it was mapped, then Map again (its estimate asked first) and the exports; without a kit, Build
  const componentCount = () => (Array.isArray(mk.kit?.kit?.components) ? mk.kit.kit.components.filter((c) => c?.name).length : 0);
  const sameProject = (r) => r?.projectId === mk.projectId || r?.inputs?.project_id === mk.projectId;
  // #189 the project's ui-kit-map run mapping the kit's components ({ runId, startedAt }): the kit has its
  // tokens, no component yet, and the run is live (runs:active, or mockups:kit's mapRun of another machine)
  function mappingRun() {
    if (!mk.kit || componentCount() > 0) return null;
    const live = mk.active.find((a) => a?.workflow === 'ui-kit-map' && sameProject(a));
    const recorded = mk.kit.mapRun?.status === 'running' && mk.mapEnded?.runId !== mk.kit.mapRun.runId ? mk.kit.mapRun : null;
    const run = live || recorded;
    if (run?.runId) mk.kitRunIds.add(run.runId);
    return run ? { runId: run.runId, startedAt: run.startedAt } : null;
  }
  // #189 the mapping failed or was stopped: the kit keeps its tokens only. A failed run older than the kit
  // (built again since, e.g. simulated) does not count
  function mapFailure() {
    if (!mk.kit || componentCount() > 0 || mappingRun()) return null;
    if (mk.mapEnded && runFailed(mk.mapEnded.status)) return mk.mapEnded;
    const r = mk.kit.mapRun;
    const builtAt = Date.parse(mk.kit.kit?.builtAt || '');
    const stale = !Number.isNaN(builtAt) && Date.parse(r?.startedAt || '') < builtAt - 60000;
    return r && runFailed(r.status) && !stale ? r : null;
  }
  const elapsedText = (iso) => window.MockupsKitDrawer.elapsedText(iso);
  const elapsedHtml = (iso) => (Number.isNaN(Date.parse(iso || '')) ? '' : `<span class="mono" data-mockups-elapsed="${esc(iso)}">${esc(elapsedText(iso))}</span>`);
  // #189 the large loader in place of the empty gallery / the components list while they are mapped
  function kitLoaderHtml(run) {
    return `
      <div class="mockups-loader" role="status" data-testid="mockups-kit-loader">
        <span class="spinner" aria-hidden="true"></span>
        <h2>${t('mockups.kit_loading')}</h2>
        <p class="muted small">${t('mockups.kit_loading_help')}</p>
        <p class="muted small">${t('mockups.running_for', { time: elapsedHtml(run.startedAt) || '—' })}</p>
        <button type="button" class="btn sm" data-testid="mockups-kit-open-run" data-mockups-open-run="${esc(run.runId)}">${t('mockups.open_run')}</button>
      </div>`;
  }

  function kitHtml(kitEstimate) {
    const tokens = mk.kit?.kit?.tokens?.length ?? 0;
    const components = componentCount();
    const when = mappedText(mk.kit?.kit?.mappedAt || mk.kit?.kit?.builtAt);
    const facts = [t('mockups.kit_components', { count: components }), t('mockups.kit_tokens', { count: tokens }), when].filter(Boolean).join(' · ');
    const mapping = mappingRun();
    const failure = mapping ? null : mapFailure();
    const badge = (tone, label) => `<span class="badge ${tone}" data-testid="mockups-kit-badge">${label}</span>`;
    let body;
    if (!mk.kit) {
      body = `${badge('neutral', t('mockups.no_kit'))} <span class="muted small">${esc(estimateText(kitEstimate))}</span>
         <button type="button" class="btn sm btn-icon" data-testid="mockups-build-kit" data-mockups-build-kit>${window.Icons.icon('kit')}<span>${t('mockups.generate_kit')}</span></button>`;
    } else if (mapping) {
      body = `${badge('neutral', t('mockups.kit_mapping'))} <span class="muted small">${esc(t('mockups.kit_tokens', { count: tokens }))}</span>`;
    } else if (failure) {
      body = `${badge('warn', t('mockups.kit_tokens_only'))} <span class="muted small">${esc(t('mockups.kit_tokens', { count: tokens }))}</span>
         <span class="mockups-kit-warning small" role="alert" data-testid="mockups-kit-warning" title="${esc(failure.error || failure.status || '')}">${t('mockups.kit_map_failed')}
         <button type="button" class="btn sm" data-testid="mockups-kit-retry" data-mockups-build-kit>${t('mockups.kit_retry')}</button></span>`;
    } else if (!components) {
      // tokens and no component (a mapping that answered none, or none run): not "Kit ready" (#189)
      body = `${badge('neutral', t('mockups.kit_tokens_only'))} <span class="muted small">${esc([t('mockups.kit_tokens', { count: tokens }), when].filter(Boolean).join(' · '))}</span>`;
    } else {
      body = `${badge('success', t('mockups.kit_ready'))} <span class="muted small">${esc(facts)}</span>`;
    }
    const exports = mk.screens.length ? `<button type="button" class="btn sm ghost" data-testid="mockups-export" data-mockups-export>${t('mockups.export_zip')}</button>
        <button type="button" class="btn sm ghost" data-testid="mockups-export-repo" data-mockups-export-repo>${t('mockups.export_repo')}</button>` : '';
    const again = mk.kit ? `<button type="button" class="btn sm ghost" data-testid="mockups-map-again" data-mockups-map-again title="${esc(estimateText(kitEstimate || { min: 0, max: 0 }))}">${t('mockups.kit_map_again')}</button>` : '';
    return `<div class="mockups-kit row" data-testid="mockups-kit">${body}${mk.kit || exports ? `<span class="mockups-kit-actions">${exports}${again}</span>` : ''}</div>`;
  }

  // #192 a screen whose first version the designer is drawing shows "Drawing…" and its elapsed time in
  // place of its initial; one whose run failed shows "Failed" with Try again and Delete
  function cardHtml(s) {
    const title = String(s.title || s.slug);
    const initial = esc(title.trim().charAt(0).toUpperCase() || '?');
    const d = s.designer || null;
    let thumb = `<div class="mockups-thumb" aria-hidden="true">${initial}</div>`;
    let extra = '';
    const open = `<button type="button" class="btn sm" data-testid="mockups-open" data-mockups-open="${esc(s.slug)}" aria-label="${esc(t('mockups.open_named', { title }))}">${t('mockups.open')}</button>`;
    if (d && !d.failed) {
      thumb = `<div class="mockups-thumb mockups-thumb-drawing"><span class="mockups-card-drawing" role="status" data-testid="mockup-card-drawing"><span class="spinner" aria-hidden="true"></span><span>${t('mockups.card_drawing')}</span>${elapsedHtml(d.startedAt)}</span></div>`;
    } else if (d?.failed) {
      thumb = `<div class="mockups-thumb mockups-thumb-failed"><span class="badge failed" data-testid="mockup-card-failed" title="${esc(d.error || '')}">${t('mockups.card_failed')}</span></div>`;
      extra = `<button type="button" class="btn sm" data-testid="mockup-card-retry" data-mockups-retry="${esc(s.slug)}">${t('mockups.try_again')}</button>
        <button type="button" class="btn sm ghost" data-testid="mockup-card-delete" data-mockups-delete="${esc(s.slug)}">${t('mockups.delete_screen')}</button>`;
    }
    return `
      <article class="mockups-card" data-testid="mockups-card" data-slug="${esc(s.slug)}">
        ${thumb}
        <div class="mockups-card-body">
          <h3 class="mockups-card-title" title="${esc(title)}">${esc(title)}</h3>
          <p class="muted small mono" title="${esc(s.slug)}">${esc(s.slug)}</p>
        </div>
        ${extra ? `<div class="mockups-card-actions">${extra}${open}</div>` : open}
      </article>`;
  }

  // #191 the Kit tab is a component catalogue: views/mockups/mockups-kit.js (MockupsKit)
  function tabsHtml() {
    // #191 underlined tabs with their counts (screens, components), as the approved proposal
    const tab = (id, label, n) => `<button type="button" role="tab" id="mockups-tab-${id}" class="tab${mk.tab === id ? ' active' : ''}" aria-selected="${mk.tab === id}" aria-controls="mockups-${id}-panel" data-mockups-tab="${id}"${id === 'kit' ? ' data-testid="mockups-kit-tab"' : ' data-testid="mockups-gallery-tab"'}>${label}<span class="mockups-tab-count" aria-hidden="true">${n}</span></button>`;
    const components = Array.isArray(mk.kit?.kit?.components) ? mk.kit.kit.components.filter((c) => c?.name).length : 0;
    return `<div class="tabs page-tabs mockups-tabs" role="tablist" aria-label="${t('mockups.mockups')}">${tab('gallery', t('mockups.gallery_tab'), mk.screens.length)}${tab('kit', t('mockups.kit_tab'), components)}</div>`;
  }

  function render(kitEstimate) {
    const body = $('#mockups-body');
    if (!body) return;
    if (!mk.projectId) { body.innerHTML = `<p class="muted">${t('mockups.choose_a_project')}</p>`; return; }
    if (!mk.kit && !mk.screens.length) { body.innerHTML = emptyHtml(kitEstimate); return; }
    // #189 while the components are mapped: the loader in place of the empty gallery and the Kit tab
    const mapping = mappingRun();
    const gallery = mk.screens.length
      ? `<div class="mockups-gallery" data-testid="mockups-gallery">${mk.screens.map(cardHtml).join('')}</div>`
      : mapping ? kitLoaderHtml(mapping) : `<p class="muted">${t('mockups.no_screens_yet')}</p>`;
    let panel = `<div role="tabpanel" id="mockups-gallery-panel" aria-labelledby="mockups-tab-gallery">${gallery}</div>`;
    if (mk.tab === 'kit' && mk.kit && mapping) panel = `<div role="tabpanel" id="mockups-kit-panel" aria-labelledby="mockups-tab-kit" data-testid="mockups-kit-panel">${kitLoaderHtml(mapping)}</div>`;
    else if (mk.tab === 'kit' && mk.kit && window.MockupsKit) panel = window.MockupsKit.html(mk);
    const project = $('#mockups-project');
    if (project) { project.textContent = mk.projectName || mk.projectId; project.classList.remove('hidden'); }
    body.innerHTML = `${mk.kit ? tabsHtml() : ''}${mk.kitBuild ? window.MockupsKitDrawer.buildingHtml(mk.kitBuild) : kitHtml(kitEstimate)}
      ${panel}`;
    if (mk.tab === 'kit' && mk.kit && !mapping) window.MockupsKit?.mounted?.();
    watch();
  }

  // #189/#192 while a kit's components are mapped or a screen is drawn: the elapsed times tick every
  // second and the screen asks again every few seconds (a run of another machine sends no event here)
  const waiting = () => !!mk.kitBuild || !!mappingRun() || mk.screens.some((s) => s.designer && !s.designer.failed);
  function watch() {
    if (mk.timer || !waiting()) return;
    mk.timer = setInterval(() => {
      const shown = !$('#view-mockups')?.classList.contains('hidden');
      if (!waiting()) { clearInterval(mk.timer); mk.timer = null; return; }
      if (!shown) return;
      document.querySelectorAll('[data-mockups-elapsed]').forEach((el) => { el.textContent = elapsedText(el.dataset.mockupsElapsed); });
      mk.ticks += 1;
      if (mk.ticks % 4 === 0) refresh({ poll: true });
    }, 1000);
  }

  // #189/#192 a ui-kit-map run of the kit or a screen's designer run ended: the screen follows it
  function onRunEvent(ev) {
    if (ev?.type !== 'workflow.finished' || !ev.run_id) return;
    const kitRun = mk.kitRunIds.has(ev.run_id);
    if (kitRun) mk.mapEnded = { runId: ev.run_id, status: ev.status || 'failed', error: ev.error || null };
    if (kitRun || mk.screens.some((s) => s.designer?.runId === ev.run_id)) refresh();
  }

  // #835 the static .zip export (screens, kit, flows), saved as a file by the page (#343: the editor's More
  // menu too, MockupsActions.exportZip, with its own error line)
  async function exportZip(projectId = mk.projectId, onError = errorLine) {
    try {
      const b64 = await api.exportMockupsZip(projectId);
      const bytes = Uint8Array.from(atob(String(b64 || '')), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: `mockups-${projectId}.zip` });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(t('mockups.exported'), `mockups-${projectId}.zip`);
    } catch (e) { onError(errMsg(e)); }
  }

  // ---- actions ----------------------------------------------------------------------------------
  async function buildKit() {
    if (mk.busy || !mk.projectId) return;
    mk.busy = true;
    mk.mapEnded = null;
    // #345 the building card's moments, the engine's mockups:kit-progress moving them (onKitProgress)
    mk.kitBuild = { startedAt: new Date().toISOString(), moment: 'reading-code' };
    render(mk.kitEstimate);
    try {
      const out = await api.buildMockupKit(mk.projectId);
      mk.kitBuild = null;
      showToast(t('mockups.kit_built'), t('mockups.kit_tokens', { count: out?.tokens ?? 0 }));
      await refresh();
    } catch (e) { errorLine(errMsg(e)); } finally {
      mk.busy = false;
      if (mk.kitBuild) { mk.kitBuild = null; render(mk.kitEstimate); }
    }
  }
  function onKitProgress(p) {
    if (!mk.kitBuild || p?.projectId !== mk.projectId) return;
    mk.kitBuild = { startedAt: p.startedAt || mk.kitBuild.startedAt, moment: p.moment || mk.kitBuild.moment };
    render(mk.kitEstimate);
  }

  // #191 Map again: the kit is built again (machine step, then ui-kit-map when real) once its estimate is confirmed
  async function mapAgain() {
    const e = mk.kitEstimate || await estimate('build-kit');
    const ok = typeof confirmDialog === 'function'
      ? await confirmDialog(t('mockups.kit_map_again'), t('mockups.kit_map_again_confirm', { estimate: estimateText(e) }), t('mockups.kit_map_again'), { tone: 'primary' })
      : true;
    if (ok) await buildKit();
  }

  // #192 Try again: a new designer run for a screen whose first version failed; Delete asks first (no undo)
  async function retryScreen(slug) {
    if (mk.busy) return; // one paid run per click
    mk.busy = true;
    try {
      await api.retryMockupScreen(mk.projectId, slug);
      showToast(t('mockups.designer_retried'), slug);
      await refresh();
    } catch (e) { errorLine(errMsg(e)); } finally { mk.busy = false; }
  }
  async function deleteScreen(slug) {
    const title = mk.screens.find((s) => s.slug === slug)?.title || slug;
    const ok = typeof confirmDialog === 'function'
      ? await confirmDialog(t('mockups.delete_screen'), t('mockups.delete_screen_confirm', { title }), t('mockups.delete_screen'))
      : true;
    if (!ok) return;
    try {
      await api.deleteMockupScreen(mk.projectId, slug);
      showToast(t('mockups.deleted_screen', { title }), slug);
      await refresh();
    } catch (e) { errorLine(errMsg(e)); }
  }

  // #195 Open: the editor window (the desktop app, local or remote engine); where the engine has no window
  // to open (a browser on the server), the editor inside this page; a refusal is an error
  async function openEditor(slug) {
    try {
      const out = await api.openMockupEditor(mk.projectId, slug);
      if (out?.opened !== false) return;
      if (out.reason === 'refused') errorLine(t('mockups.editor_refused'));
      else openInPage(slug);
    } catch (e) { errorLine(errMsg(e)); }
  }

  // #195 the in-page editor: a full screen view over the shell (body.mockup-editor-open), the same editor
  // (MockupEditor.mount) and Close back to the gallery; its handoffs (start a run, prepare issues, open a run)
  // close it and run here (AgentsWindow.navigated: no main window to ask)
  function openInPage(slug) {
    closeInPage();
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div id="mockup-editor-page" class="mockup-editor-page" data-testid="mockup-editor-page" role="dialog" aria-modal="true" aria-label="${esc(t('mockups.editor_page'))}">
        <div class="mockup-editor-page-bar">
          <span class="muted small">${esc(t('mockups.editor_page'))}</span>
          <button type="button" class="btn sm ghost" data-testid="mockup-editor-close" data-mockup-editor-close>${esc(t('common.close'))}</button>
        </div>
        <div id="mockup-editor-page-body" class="mockup-editor-page-body"></div>
      </div>`;
    document.body.appendChild(wrap);
    mk.editorWrap = wrap;
    const pageEl = document.getElementById('mockup-editor-page');
    const host = document.getElementById('mockup-editor-page-body');
    pageEl.onclick = (e) => { if (e.target?.closest?.('[data-mockup-editor-close]')) closeInPage(); };
    document.body.classList.add('mockup-editor-open');
    window.MockupEditor?.mount(host, {
      projectId: mk.projectId,
      slug,
      navigate: (m) => { closeInPage(); window.AgentsWindow?.navigated?.(m); },
      close: () => { closeInPage(); refresh(); },
    });
    pageEl.querySelector('[data-mockup-editor-close]')?.focus?.({ preventScroll: true });
  }

  function closeInPage() {
    if (!mk.editorWrap) return;
    window.MockupEditor?.unmount?.();
    document.getElementById('mockup-editor-page')?.remove();
    mk.editorWrap.remove();
    mk.editorWrap = null;
    document.body.classList.remove('mockup-editor-open');
  }

  // the New mockup dialog, or (#836) its recreate mode: a page of the running app, an optional url
  async function openNew(mode = 'new') {
    const recreate = mode === 'recreate';
    mk.dialog = recreate ? 'recreate' : 'new';
    $('#mockups-new-heading').textContent = recreate ? t('mockups.recreate_from_app') : t('mockups.new_mockup');
    $('#mockups-new-prompt-field').classList.toggle('hidden', recreate);
    $('#mockups-new-url-field').classList.toggle('hidden', !recreate);
    $('#mockups-new-title').value = '';
    $('#mockups-new-prompt').value = '';
    $('#mockups-new-url').value = '';
    $('#mockups-new-error').textContent = '';
    // #194 the project's last designer (else Claude + Fable), the CLIs' states, the estimate for it
    mk.designer = designerChoice(mk.projectId || await currentProjectId());
    $('#mockups-new-model-hint').textContent = t('mockups.recommended_hint', { model: modelName(recommendedModel()) });
    // the CLIs' states the app already holds: the dialog opens at once; a fresh env:details in the
    // background draws the selects again while the dialog is still open
    mk.env = knownCliTools();
    renderDesigner();
    const estimated = renderNewEstimate();
    openModal('#mockups-new-dialog');
    $('#mockups-new-title').focus({ preventScroll: true });
    if (typeof loadCliStatus === 'function') {
      Promise.resolve(loadCliStatus()).then((tools) => {
        if (!Array.isArray(tools) || $('#mockups-new-dialog')?.classList.contains('hidden')) return;
        const before = JSON.stringify(mk.designer);
        mk.env = tools;
        renderDesigner();
        if (JSON.stringify(mk.designer) !== before) renderNewEstimate();
      }).catch(() => { /* the selects keep the known states */ });
    }
    await estimated;
  }

  // #194 the designer is the given { provider, model }, else the project's remembered one
  async function create({ projectId, title, prompt, source = null, designer = null }) {
    const d = designer || designerChoice(projectId);
    const out = await api.createMockupScreen(projectId, title, prompt, source, d.provider, d.model);
    showToast(t('mockups.created', { title }), out?.runId ? t('mockups.designer_started') : '');
    return out;
  }

  async function submitNew(e) {
    e.preventDefault();
    if (mk.busy) return;
    const title = $('#mockups-new-title').value.trim();
    const prompt = $('#mockups-new-prompt').value.trim();
    if (!title) { $('#mockups-new-error').textContent = t('mockups.give_a_title'); return; }
    mk.busy = true;
    try {
      const projectId = mk.projectId || await currentProjectId();
      const designer = { ...(mk.designer || designerChoice(projectId)) };
      if (mk.dialog === 'recreate') {
        const out = await api.recreateMockupFromApp(projectId, title, $('#mockups-new-url').value.trim(), designer.provider, designer.model);
        showToast(t('mockups.created', { title }), out?.runId ? t('mockups.designer_started') : '');
      } else await create({ projectId, title, prompt, designer });
      rememberChoice(projectId, designer);
      closeModal('#mockups-new-dialog');
      await refresh();
    } catch (x) { await showNewError(x); } finally { mk.busy = false; }
  }

  // #356: the concurrent run limit's refusal (packages/engine/service/areas/runs.js slotProblem, in English)
  // says in the interface language which run is in the way (runs:active) and links to Settings › Execution.
  // 'off': one workflow at a time; 'max': the limit is reached; null: another error, shown as it is.
  const runLimitKind = (msg) => {
    if (!/Settings › Execution/.test(msg)) return null;
    if (/\balready running\b/.test(msg)) return 'off';
    return /\bruns (of this project )?in progress\b/.test(msg) ? 'max' : null;
  };
  function runInTheWay(run) {
    const workflow = String(run?.workflow || '');
    const title = String(run?.inputs?.title || run?.title || run?.inputs?.item || '').trim();
    const doc = run?.inputs?.document;
    if (workflow === 'write-doc' && title && ['intent', 'spec', 'plan'].includes(doc)) return t(`mockups.run_limit_${doc}`, { title });
    if (!workflow) return t('mockups.run_limit_other');
    return title && title !== workflow ? t('mockups.run_limit_workflow_titled', { workflow, title }) : t('mockups.run_limit_workflow', { workflow });
  }
  async function showNewError(x) {
    const msg = errMsg(x);
    const box = $('#mockups-new-error');
    const kind = runLimitKind(msg);
    if (!kind) { box.textContent = msg; return; }
    let runs = [];
    try { runs = (await api.listActiveRuns?.()) || []; } catch { runs = []; }
    const real = runs.filter((r) => !r.mock);
    const inTheWay = (real.length ? real : runs).map(runInTheWay);
    const who = inTheWay.length ? inTheWay.join(' · ') : t('mockups.run_limit_other');
    box.innerHTML = `<span data-testid="mockups-run-limit">${esc(who)}. ${esc(t(`mockups.run_limit_hint_${kind}`))} <a href="#" id="mockups-run-limit-settings" data-testid="mockups-run-limit-settings">${esc(t('mockups.run_limit_settings'))}</a>.</span>`;
    const link = $('#mockups-run-limit-settings');
    if (link) {
      link.onclick = (ev) => {
        ev?.preventDefault?.();
        closeModal('#mockups-new-dialog');
        showView('settings', { tab: 'execution' });
      };
    }
  }

  // ---- #837 Export to the repository: the chosen screens and the kit, by a mockups-export.yaml PR run ----
  function openExportRepo() {
    // #192 a screen the designer is drawing has no version to export yet
    $('#mockups-export-repo-list').innerHTML = mk.screens.filter((s) => !s.designer).map((s) => {
      const title = String(s.title || s.slug);
      return `<label class="row mockups-export-repo-screen"><input type="checkbox" data-testid="mockups-export-repo-screen" value="${esc(s.slug)}" checked />`
        + ` <span title="${esc(title)}">${esc(title)}</span> <span class="muted small mono" title="${esc(s.slug)}">${esc(s.slug)}</span></label>`;
    }).join('');
    $('#mockups-export-repo-official').checked = false;
    $('#mockups-export-repo-error').textContent = '';
    openModal('#mockups-export-repo-dialog');
    $('#mockups-export-repo-list input')?.focus({ preventScroll: true });
  }

  function submitExportRepo(e) {
    e.preventDefault();
    const slugs = [...document.querySelectorAll('#mockups-export-repo-list input:checked')].map((i) => i.value);
    if (!slugs.length) { $('#mockups-export-repo-error').textContent = t('mockups.export_repo_choose'); return; }
    const kitOfficial = $('#mockups-export-repo-official').checked;
    closeModal('#mockups-export-repo-dialog');
    window.openDrawer?.({
      project: mk.projectId,
      workflow: 'mockups-export.yaml',
      inputs: { slugs: slugs.join(','), screens: slugs.join(','), kit_official: kitOfficial },
    });
    showToast(t('mockups.export_repo_opened'), slugs.join(', '));
  }

  function onBodyClick(e) {
    if (e.target.closest('[data-mockups-build-kit]')) return buildKit();
    if (e.target.closest('[data-mockups-kit-sketch]')) return openNew('new');
    if (e.target.closest('[data-mockups-map-again]')) return mapAgain();
    if (e.target.closest('[data-mockups-export-repo]')) return openExportRepo();
    if (e.target.closest('[data-mockups-export]')) return exportZip();
    const run = e.target.closest('[data-mockups-open-run]');
    if (run) return showRun(run.dataset.mockupsOpenRun);
    const retry = e.target.closest('[data-mockups-retry]');
    if (retry) return retryScreen(retry.dataset.mockupsRetry);
    const del = e.target.closest('[data-mockups-delete]');
    if (del) return deleteScreen(del.dataset.mockupsDelete);
    const tab = e.target.closest('[data-mockups-tab]');
    if (tab) { mk.tab = tab.dataset.mockupsTab; render(null); $(`#mockups-tab-${mk.tab}`)?.focus({ preventScroll: true }); return undefined; }
    if (mk.tab === 'kit' && e.target.closest('#mockups-kit-panel') && window.MockupsKit?.onClick?.(e, mk, () => render(null))) return undefined;
    const open = e.target.closest('[data-mockups-open]');
    if (open) return openEditor(open.dataset.mockupsOpen);
    return undefined;
  }

  // ---- #836 the editor window's handoff, run in the main window ------------------------------------
  // Start a development run: the Start panel (openDrawer, read at call time) with the project and the
  // `mockup` input filled; it never starts a run
  // with the remembered workflow when it declares `mockup`, else feature.yaml (the drawer drops an input
  // its workflow does not declare)
  async function openStartRun(target) {
    let workflow = 'feature.yaml';
    try {
      const [settings, workflows] = await Promise.all([api.getSettings(), api.listWorkflows()]);
      const last = (workflows || []).find((w) => w?.file === settings?.lastWorkflow);
      if (last?.inputs?.mockup) workflow = last.file;
    } catch { /* the default */ }
    window.openDrawer?.({ project: target?.projectId || null, workflow, inputs: target?.inputs || {} });
  }

  // Prepare issues: the #258 commit dialog of the Discovery card the mockup is attached to, with the crops
  async function openPrepareIssues(target) {
    const { projectId, slug, commit, crops = [] } = target || {};
    try {
      const cards = await api.listDiscoveryCards(projectId);
      const attachedTo = (c, exact) => (exact && !commit ? false : window.MockupModel.attachedTo(c, slug, exact ? String(commit) : null));
      const attached = (cards || []).filter((c) => attachedTo(c, false));
      if (!attached.length) { showToast(t('mockups.prepare_needs_card'), slug || ''); return; }
      // only a Ready card can be committed (#258): the exact version first
      const ready = attached.filter((c) => c.column === 'ready');
      const card = ready.find((c) => attachedTo(c, true)) || ready[0];
      if (!card) { showToast(t('mockups.prepare_needs_ready'), attached[0].title || slug || ''); return; }
      showView('discovery');
      // #215, #388: Discovery hidden as a lab screen shows its lab panel, without the commit dialog
      if (typeof labScreenBlocked === 'function' && labScreenBlocked('discovery')) return;
      window.DiscoveryCommit?.open?.({ projectId, card, crops, done: (out, problems) => window.DiscoveryActions?.committed?.(out, problems) });
    } catch (e) { showToast(errMsg(e), slug || ''); }
  }

  // D5: a Discovery card's "Mock this card" (views/discovery/discovery.js): a screen from its title and text
  window.MockupsActions = {
    exportZip: (projectId, onError) => exportZip(projectId, onError),
    fromCard: async ({ projectId, cardId, title, text = '' }) => {
      const out = await create({ projectId, title, prompt: text, source: { kind: 'discovery', card: cardId || null } });
      if (projectId && window.CurrentProject?.get?.() !== projectId) window.CurrentProject?.set?.(projectId, { redraw: false });
      showView('mockups');
      return out;
    },
  };

  registerView({
    id: 'mockups',
    nav: { label: 'Mockups', area: 'plan', title: 'Draw high-fidelity screens of the project and edit them with the designer', icon: ICON },
    markup: () => `
      <section id="view-mockups" class="view hidden" data-testid="mockups-view">
        <div class="page-head">
          <div>
            <div class="row mockups-title"><h1>${t('mockups.mockups')}</h1><span id="mockups-project" class="mockups-project mono hidden" data-testid="mockups-project"></span></div>
          </div>
          <div class="row">
            <button type="button" id="btn-mockups-recreate" class="btn" data-testid="mockup-recreate-from-app">${t('mockups.recreate_from_app')}</button>
            <button type="button" id="btn-mockups-new" class="btn primary" data-testid="mockups-new">${t('mockups.new_mockup')}</button>
          </div>
        </div>
        <p id="mockups-error" class="error small" role="alert"></p>
        <div id="mockups-body" class="mockups-body"></div>
        <div id="mockups-new-dialog" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="mockups-new-heading" data-testid="mockups-new-dialog">
          <form id="mockups-new-form" class="modal-card mockups-new-form">
            <h3 id="mockups-new-heading">${t('mockups.new_mockup')}</h3>
            <label for="mockups-new-title">${t('mockups.title')}</label>
            <input id="mockups-new-title" type="text" maxlength="200" autocomplete="off" />
            <div id="mockups-new-prompt-field" class="mockups-new-field">
              <label for="mockups-new-prompt">${t('mockups.prompt')}</label>
              <textarea id="mockups-new-prompt" rows="5" maxlength="20000" placeholder="${t('mockups.prompt_placeholder')}"></textarea>
            </div>
            <div id="mockups-new-url-field" class="mockups-new-field hidden">
              <label for="mockups-new-url">${t('mockups.app_page')}</label>
              <input id="mockups-new-url" type="text" maxlength="2000" autocomplete="off" placeholder="${t('mockups.app_page_placeholder')}" />
              <p class="muted small">${t('mockups.recreate_needs_preview')}</p>
            </div>
            <div class="mockups-new-designer">
              <div class="mockups-new-field">
                <label for="mockups-new-provider">${t('mockups.designer_cli')}</label>
                ${window.Select.markup('id="mockups-new-provider" data-testid="mockups-new-provider"')}
              </div>
              <div class="mockups-new-field">
                <label for="mockups-new-model">${t('mockups.designer_model')}</label>
                ${window.Select.markup('id="mockups-new-model" data-testid="mockups-new-model"')}
              </div>
            </div>
            <p id="mockups-new-model-hint" class="muted small" data-testid="mockups-new-model-hint">${esc(t('mockups.recommended_hint', { model: modelName(recommendedModel()) }))}</p>
            <p id="mockups-new-estimate" class="muted small" data-testid="mockups-new-estimate"></p>
            <p id="mockups-new-error" class="error small" role="alert"></p>
            <div class="modal-actions">
              <button type="button" id="btn-mockups-new-cancel" class="btn ghost">${t('common.cancel')}</button>
              <button type="submit" class="btn primary">${t('mockups.create')}</button>
            </div>
          </form>
        </div>
        <div id="mockups-source-dialog" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="mockups-source-heading" data-testid="mockups-source-dialog">
          <div class="modal-card mk-source-card">
            <div class="row mk-source-head"><h3 id="mockups-source-heading">${t('mockups.kit_source')}</h3><span class="grow"></span><button type="button" id="btn-mockups-source-close" class="btn sm ghost">${t('common.close')}</button></div>
            <p id="mockups-source-meta" class="muted small mono"></p>
            <pre id="mockups-source-lines" class="mk-source-lines" tabindex="0"></pre>
          </div>
        </div>
        <div id="mockups-export-repo-dialog" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="mockups-export-repo-heading" data-testid="mockups-export-repo-dialog">
          <form id="mockups-export-repo-form" class="modal-card mockups-new-form">
            <h3 id="mockups-export-repo-heading">${t('mockups.export_repo')}</h3>
            <p class="muted small">${t('mockups.export_repo_help')}</p>
            <fieldset class="mockups-new-field">
              <legend>${t('mockups.export_repo_screens')}</legend>
              <div id="mockups-export-repo-list"></div>
            </fieldset>
            <label class="row"><input id="mockups-export-repo-official" type="checkbox" data-testid="mockups-export-repo-official" /> ${t('mockups.export_repo_kit_official')}</label>
            <p class="muted small">${t('mockups.export_repo_kit_official_help')}</p>
            <p id="mockups-export-repo-error" class="error small" role="alert"></p>
            <div class="modal-actions">
              <button type="button" id="btn-mockups-export-repo-cancel" class="btn ghost">${t('common.cancel')}</button>
              <button type="submit" class="btn primary" data-testid="mockups-export-repo-submit">${t('mockups.export_repo_submit')}</button>
            </div>
          </form>
        </div>
      </section>`,
    mount() {
      $('#btn-mockups-new').onclick = () => openNew('new');
      $('#btn-mockups-recreate').onclick = () => openNew('recreate');
      window.AgentsWindow?.onNavigate?.('mockups:start-run', openStartRun);
      window.AgentsWindow?.onNavigate?.('mockups:prepare-issues', openPrepareIssues);
      // #346 the editor's "Linked to" line: the document in Documents, at its Screens and mockups section
      window.AgentsWindow?.onNavigate?.('mockups:open-document', (target) => { if (target?.item) window.DocsActions?.openDoc(target.item, target.doc || 'spec', { section: /^(screens and mockups|telas e mockups)$/i, projectId: target.projectId || null }); });
      // #192 the editor's loader opens the designer's run here
      window.AgentsWindow?.onNavigate?.('mockups:open-run', (target) => { if (target?.runId) showRun(target.runId); });
      api.onEvent?.(onRunEvent);
      api.onMockupKitProgress?.(onKitProgress);
      $('#mockups-body').onclick = onBodyClick;
      $('#mockups-new-form').onsubmit = submitNew;
      $('#mockups-new-provider').onchange = onProviderChange;
      $('#mockups-new-model').onchange = onModelChange;
      $('#btn-mockups-new-cancel').onclick = () => closeModal('#mockups-new-dialog');
      $('#mockups-export-repo-form').onsubmit = submitExportRepo;
      $('#btn-mockups-export-repo-cancel').onclick = () => closeModal('#mockups-export-repo-dialog');
      $('#btn-mockups-source-close').onclick = () => closeModal('#mockups-source-dialog');
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (!$('#mockups-new-dialog').classList.contains('hidden')) closeModal('#mockups-new-dialog');
        if (!$('#mockups-export-repo-dialog').classList.contains('hidden')) closeModal('#mockups-export-repo-dialog');
        if (!$('#mockups-source-dialog').classList.contains('hidden')) closeModal('#mockups-source-dialog');
      });
    },
    // the header's project changed: CurrentProject shows this screen again, so it follows
    show: () => refresh(),
  });
})();
