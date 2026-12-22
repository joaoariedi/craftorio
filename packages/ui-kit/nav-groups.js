// The menu's areas (#622, replacing the folding groups of #254/#634): a thin bar of areas (Home, Plan, Build,
// Understand, Projects, Automation; Terminals and Settings at its foot) and, beside it, the menu of the chosen
// area, its screens in order. This list is the only place that says each area, its screens and their order;
// a view's `nav` entry names its area (`area: 'build'`), its label, icon and tooltip, nothing else.
// An area: `id`, `label` (an i18n key), `icon` (a kit icon, icons.js), `foot` (at the bar's foot), `project`
// (its menu shows the project selector: Plan, Build and Understand share the one of current-project.js),
// `groups` (a group's title key; `lab`: its title shows in Developer mode only), `also` (views of the area
// with no item: Analytics is a tab of Home) and `items`. An item opens `view` (on `tab`, a Settings or
// project-settings `section`); `icon` (a kit icon, always: #657 the menu is drawn whole from this list, before the
// screens load); `label` (an i18n key) for a place of its own in the view (a project's tab, a Settings section), else
// the catalog's `nav.<view>` (`nav.<view>.<tab>`); `lab`: a screen not finished yet (#215), as its nav entry says;
// `group` puts it under a group's title; `lights`: the view's other tabs that light this item (the Workflows
// screen's Builder and Pipelines) or, on an item with a `section`, the view's other sections that do (#985: the
// project settings' Workflows, Workflow parameters and Documents light How it works).
// Not here, reached another way: the run, its Artifacts and chat, the first-run Setup, the Oracle (its own
// button at the bar's foot), the Supervisor (a drawer), Write & Review and AI Arena (from Documents).
// What matters (Understand) joins when its screen lands.
// No DOM here: view-registry.js draws the bar and the menus; areaOf finds the area of a view.
// load: early (view-registry.js reads the areas when the views register)
// Browser: window.NavGroups; Node: module.exports.
(function (root) {
  // Settings' sections, by group: the submenu, and the compact select settings.js draws from it (#984)
  const SETTINGS = [
    ['app', 'general', 'settings'],
    ['app', 'interface', 'desktop'],
    ['app', 'notifications', 'bell'],
    ['factory', 'agents', 'bot'],
    ['factory', 'execution', 'circle-play'],
    ['factory', 'backlog', 'list'],
    ['factory', 'budget', 'gauge'],
    ['factory', 'oracle', 'eye'],
    ['system', 'data', 'folder'],
    ['system', 'advanced', 'terminal'],
    ['system', 'about', 'info'],
  ];

  const AREAS = [
    { id: 'home', label: 'nav.area.home', icon: 'house', also: ['analytics'], items: [{ view: 'dashboard', icon: 'gauge' }] },
    {
      id: 'plan', label: 'nav.area.plan', icon: 'pencil', project: true,
      items: [
        { view: 'inbox', icon: 'inbox', lab: true },
        { view: 'discovery', icon: 'kanban', lab: true },
        { view: 'docs', icon: 'document' },
        { view: 'mockups', icon: 'desktop' },
      ],
    },
    {
      id: 'build', label: 'nav.area.build', icon: 'code', project: true,
      items: [
        { view: 'backlog', icon: 'list-checks' },
        { view: 'roadmap', icon: 'map' },
        { view: 'pulls', label: 'pulls_preview.list_label', icon: 'pull-request' },
        { view: 'releases', icon: 'tag' },
      ],
    },
    {
      // the project's screens (project.js PV_TABS), which its page has no tabs for (#985); Tests opens Quality until
      // it has its own; Code map and Conflict map are the two views of the Code screen, each always its own
      id: 'understand', label: 'nav.area.understand', icon: 'eye', project: true,
      items: [
        { view: 'project', tab: 'summary', label: 'project.tab_summary', icon: 'info' },
        { view: 'project', tab: 'security', label: 'project.tab_security', icon: 'lock' },
        { view: 'project', tab: 'quality', label: 'project.tab_quality', icon: 'gauge' },
        { view: 'project', tab: 'quality', label: 'nav.item.tests', icon: 'circle-check' },
        { view: 'project', tab: 'probe', label: 'nav.item.probe', icon: 'comet' },
        { view: 'project', tab: 'runs', label: 'nav.item.activity', icon: 'history' },
        { view: 'project', tab: 'city', label: 'nav.item.code_map', icon: 'layers' },
        { view: 'project', tab: 'conflicts', label: 'project.conflict_map', icon: 'git-merge' },
        { view: 'project', tab: 'reports', label: 'project.tab_reports', icon: 'file-stack' },
      ],
    },
    {
      // All projects, then the chosen one's settings (project-settings.js SECTIONS)
      id: 'projects', label: 'nav.area.projects', icon: 'folder',
      items: [
        { view: 'projects', label: 'nav.item.all_projects', icon: 'folder' },
        { view: 'project', tab: 'settings', section: 'how', label: 'nav.item.how_it_works', icon: 'flow', lights: ['workflows', 'params', 'documents'] },
        { view: 'project', tab: 'settings', section: 'general', label: 'settings.tabs.general', icon: 'settings' },
        { view: 'project', tab: 'settings', section: 'advanced', label: 'settings.tabs.advanced', icon: 'sliders' },
      ],
    },
    {
      id: 'automation', label: 'nav.area.automation', icon: 'flow',
      groups: { developer: { label: 'nav.group.developer', lab: true } },
      items: [
        { view: 'workflows', tab: 'runs', icon: 'circle-play' },
        { view: 'workflows', tab: 'definitions', label: 'workflows.workflows', icon: 'flow', lights: ['builder', 'pipelines'] },
        { view: 'agents', icon: 'bot' },
        { view: 'skills', icon: 'zap' },
        { view: 'nightwatch', icon: 'moon' },
        { view: 'usage', icon: 'gauge' },
        { view: 'errors', icon: 'alert', group: 'developer', lab: true },
      ],
    },
    { id: 'terminals', label: 'nav.area.terminals', icon: 'terminal', foot: true, items: [{ view: 'sessions', icon: 'terminal' }] },
    {
      id: 'settings', label: 'nav.area.settings', icon: 'settings', foot: true,
      groups: Object.fromEntries(['app', 'factory', 'system'].map((g) => [g, { label: `settings.nav.${g}` }])),
      items: SETTINGS.map(([group, tab, icon]) => ({ view: 'settings', tab, group, label: `settings.tabs.${tab}`, icon })),
    },
  ];

  /** The id of the area that holds `view` (an item of it, or one of its `also`), else null: a screen with no place. */
  function areaOf(view) {
    const area = AREAS.find((a) => a.items.some((i) => i.view === view) || (a.also || []).includes(view));
    return area ? area.id : null;
  }

  // #919: with Accounts v2 on, Settings' Agents & CLIs is called Agents and accounts
  const AGENTS = AREAS.find((a) => a.id === 'settings').items.find((i) => i.tab === 'agents');

  /** Names Settings' agents item after the flag; the catalog key of its name. */
  function followAccountsV2(on) {
    AGENTS.label = on ? 'settings.tabs.agents_accounts' : 'settings.tabs.agents';
    return AGENTS.label;
  }

  const api = { AREAS, areaOf, followAccountsV2 };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NavGroups = api;
})(typeof window !== 'undefined' ? window : globalThis);
