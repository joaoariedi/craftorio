/* global esc, t */
// @ts-check
// #607: the small drawings under a question's "How it works" in the project import (craftorio-docs
// assets/issues/project-import/mockup.html): two lines, the branches, and where a change goes; only what the sentences
// above them do not show, so each is decoration for a screen reader (aria-hidden).
// window.ProjectImportDiagrams = { draw(key, read) }: `key` is <question>_<option>, `read` project-import-answers.js's
// read() (the branches' names, the next version); '' for an option with no drawing. Colours: project-import.css (.pi-mini).
// Uses app.js globals (esc, t) and window.ImportRules (platformWords: the platform's own words, #776).

(function () {
  // #776: the platform of the drawing being made (draw's read.names.platform): GitLab's merge requests
  let platform = '';
  const say = (/** @type {string} */ name, /** @type {Record<string, any>} */ params = {}) => esc(window.ImportRules.platformWords(t(`project_import.diagram_${name}`, params), platform));
  const label = (/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ text, cls = '') => `<text x="${x}" y="${y}"${cls ? ` class="${cls}"` : ''}>${text}</text>`;
  const branch = (/** @type {number} */ y, /** @type {string} */ name) => `<path d="M84 ${y}H512" class="line"/>${label(0, y + 4, name)}`;
  const dot = (/** @type {number} */ x, /** @type {number} */ y, on = false) => `<circle cx="${x}" cy="${y}" r="3.5"${on ? ' class="on"' : ''}/>`;
  const dots = (/** @type {number[]} */ xs, /** @type {number} */ y, on = false) => xs.map((x) => dot(x, y, on)).join('');
  const path = (/** @type {string} */ d) => `<path d="${d}" class="way"/>`;
  const flag = (/** @type {number} */ x, /** @type {string} */ text) => `${path(`M${x} 30V15`)}${label(x + 5, 22, text, 'on')}`;
  const box = (/** @type {number} */ x, /** @type {string} */ text, on = false) => `<rect x="${x}" y="3" width="110" height="24" rx="6"${on ? ' class="on"' : ''}/><text x="${x + 55}" y="19" text-anchor="middle"${on ? ' class="on"' : ''}>${text}</text>`;
  const arrow = (/** @type {number} */ x) => `<path d="M${x} 15H${x + 28}M${x + 23} 11L${x + 28} 15L${x + 23} 19" class="line"/>`;
  const svg = (/** @type {number} */ height, /** @type {string} */ body) => `<svg class="pi-mini" width="520" height="${height}" viewBox="0 0 520 ${height}" aria-hidden="true" focusable="false">${body}</svg>`;

  /** @typedef {{ lands: string, main: string, next: string, test: string }} Names */
  const straight = (/** @type {Names} */ n) => svg(32, branch(18, n.lands) + dots([150, 230, 310, 390, 470], 18, true));
  const reviewed = (/** @type {Names} */ n) => svg(52, `${branch(42, n.lands)}${path('M150 42C170 42 170 16 190 16H340C360 16 360 42 380 42')}${dot(300, 16, true)}${dot(380, 42, true)}${label(196, 9, say('pull_request'))}${label(306, 9, say('approved'))}`);
  const promote = (/** @type {Names} */ n) => svg(64, `${branch(10, n.test)}${branch(54, n.main)}${dots([150, 200, 250], 10, true)}${path('M290 10C320 10 320 54 350 54')}${dot(350, 54, true)}${label(336, 28, say('promote'))}${label(362, 46, n.next, 'on')}${dots([440, 480], 10)}`);
  const fork = () => svg(56, `${branch(14, say('original'))}${branch(46, say('fork'))}${path('M190 46H290C320 46 320 14 350 14')}${dots([190, 240], 46, true)}${dot(350, 14, true)}${label(336, 36, say('pull_request'))}`);
  const decide = (/** @type {Names} */ n) => svg(40, `${branch(30, n.main)}${dots([130, 180, 230], 30)}${flag(300, say('request', { version: n.next }))}${dots([430, 480], 30)}`);
  const milestone = (/** @type {Names} */ n) => svg(40, `${branch(30, n.main)}${dots([120, 150, 180], 30)}${flag(215, n.next)}${dots([300, 330, 360, 390], 30)}${flag(425, say('next'))}`);
  const each = (/** @type {Names} */ n) => svg(40, branch(30, n.main) + [130, 250, 370].map((x, i) => dot(x, 30, true) + flag(x, i ? say('next') : n.next)).join(''));
  const date = (/** @type {Names} */ n) => svg(40, `${branch(30, n.main)}${dots([120, 150, 180, 290, 330], 30)}${flag(215, say('set_day', { version: n.next }))}${flag(385, say('next'))}${dot(490, 30)}`);
  const candidate = (/** @type {Names} */ n) => svg(40, `${branch(30, n.main)}${dots([130, 170], 30)}${flag(215, `${n.next}-rc.1`)}${flag(385, n.next)}`);
  const order = (/** @type {string} */ first, /** @type {string} */ then, /** @type {number} */ on) => svg(32, `${box(0, first, on === 0)}${arrow(118)}${box(154, then, on === 1)}${arrow(272)}${box(308, say('passed'))}`);

  /** @type {Record<string, (n: Names, read: any) => string>} */
  const DRAWINGS = {
    changes_fork: fork,
    changes_local: straight,
    changes_remote: reviewed,
    release_candidate_on: candidate,
    test_environment_branch: (n, read) => (read.facts.testBranch === 'yes' ? promote(n) : decide(n)),
    test_environment_local: (n, read) => (read.facts.testBranch === 'yes' ? promote(n) : decide(n)),
    test_environment_none: straight,
    test_environment_preview: reviewed,
    test_order_after: () => order(say('code'), say('tests'), 1),
    test_order_before: () => order(say('test'), say('code'), 0),
    when_release_date: date,
    when_release_decide: decide,
    when_release_each: (n, read) => (read.facts.testBranch === 'yes' ? promote(n) : each(n)),
    when_release_milestone: milestone,
  };

  // a branch's name fits the 84 px before its line; the whole name is in the sentences
  const short = (/** @type {any} */ name) => { const s = String(name ?? ''); return esc(s.length > 12 ? `${s.slice(0, 11)}…` : s); };

  /** @param {string} key @param {any} read */
  function draw(key, read) {
    const { main, next, test } = read.names;
    platform = read.names.platform || '';
    return DRAWINGS[key]?.({ lands: short(read.recs.work_branch.option), main: short(main), next: short(next), test: short(test) }, read) || '';
  }

  window.ProjectImportDiagrams = { draw };
})();
