// @ts-check
// #267: the workflow tiles of the project's Settings › Workflows rows
// (fronts/analyser/views/project/project-settings.js; their look: workflow-tiles.css):
// - ICONS: the answers' icons (the kit's icon names, icons.js, #503), by question and value (mode, ci, release,
//   tests, kind);
// - iconOf(kind, value): a workflow row's tile icon name: what the variant tests first (feature, fix: its title says the
//   mode), else the value's own (release, CI, mode: #291's per-type mode tiles);
// - tile({ kind, value, label, pressed, act, testid, disabled }): one tile, a <button class="wizard-workflow-tile">:
//   the label's first part (before " · ") is its title, the rest its line, the whole label its tooltip; aria-pressed
//   when picked; data-act / data-kind / data-value for the caller's click handler (`act`: its attribute name and
//   value, e.g. 'data-act="workflow-pick"');
// - tiles({ kind, choices: [{ value, label }], value, label, act, testid, disabled }): a row's tiles in a
//   role="group" (aria-label `label`).
// Browser only: window.WorkflowTiles (loaded before the fronts' views; uses no app global but its own escaping).
(function () {
  // #503: the kit's icon names (icons.js)
  const ICONS = {
    mode: { local: 'desktop', remote: 'pull-request' },
    ci: { none: 'ban', release: 'package', 'pr+release': 'circle-check' },
    release: { milestone: 'tag', 'per-merge': 'git-merge', train: 'calendar', 'rc-stable': 'arrow-right-to-line' },
    tests: { e2e: 'monitor-check', code: 'code' },
    kind: { frontend: 'app-window', 'full-stack': 'layers', backend: 'server' },
  };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const iconOf = (kind, value) => (kind === 'release' || kind === 'ci' || kind === 'mode' ? ICONS[kind]?.[value] : ICONS.tests[String(value).endsWith('e2e') ? 'e2e' : 'code']) || '';

  function tile({ kind, value, label, pressed = false, act = '', testid = '', disabled = false }) {
    const text = String(label ?? '');
    const [title, ...rest] = text.split(' · ');
    return `<button type="button" class="wizard-workflow-tile" title="${esc(text)}" ${act} data-kind="${esc(kind)}" data-value="${esc(value)}"${testid ? ` data-testid="${esc(testid)}"` : ''} aria-pressed="${!!pressed}"${disabled ? ' disabled' : ''}>
      <span class="wizard-tile-icon" aria-hidden="true">${window.Icons.icon(iconOf(kind, value))}</span>
      <span class="wizard-tile-title">${esc(title)}</span>${rest.length ? `<span class="wizard-tile-text">${esc(rest.join(' · '))}</span>` : ''}</button>`;
  }

  const tiles = ({ kind, choices, value, label, act, testid, disabled }) => `<div class="wizard-workflow-tiles" role="group" aria-label="${esc(label)}" data-count="${choices.length}">${choices
    .map((c) => tile({ kind, value: c.value, label: c.label, pressed: c.value === value, act, testid, disabled })).join('')}</div>`;

  window.WorkflowTiles ={ ICONS, iconOf, tile, tiles };
})();
