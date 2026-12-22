/* global api, esc, t, timeOf */
// The import's terminal (#140, #606): what git and the analyses say while the project is read, under the copy's progress.
// window.ProjectImportTerminal({ cur, jobOf, jobs, renderSoon }) gives the import, over its state (`cur()`: the onboarding with
// its logPath, cur().terminalOpen and cur().terminalText):
// - html(): import-terminal ("Hide terminal" / "View terminal", aria-expanded) and import-terminal-log: a read-only
//   role="log" (data-log-path, one line per log entry, no field to type in), `hidden` while collapsed. '' while the state
//   has no logPath;
// - follow(): reads the log's tail (api.onboardingLogTail, by the project: never a path) at each state change and every
//   second while a job runs and the terminal is drawn and open, writes it in place and scrolls to the last line; a read
//   never draws the screen again (the next draw uses cur().terminalText);
// - scroll(): the terminal to its last line, after each draw; stop(): the timer, when the screen leaves;
// - onClick(e), before the import's: the toggle (cur().terminalOpen, the screen drawn again); true when handled.
// Plain text lines, not xterm: the lines stay readable (innerText) and the last one is scrolled into view.
// Uses app.js globals (api, esc, t, timeOf: the owner's time zone).

(function () {
  const TICK_MS = 1000;
  const IDS = { log: 'import-terminal-log', toggle: 'import-terminal' };
  // the engine's line prefix: [ISO time], shown as the local clock time
  const STAMP = /^\[(\d{4}-\d\d-\d\dT[^\]]+)\]\s?/;

  window.ProjectImportTerminal = function ({ cur, jobOf, jobs, renderSoon }) {
    let timer = null;
    let reads = 0; // only the latest read applies

    const logPath = () => cur()?.onboarding?.logPath || '';
    const isOpen = () => cur()?.terminalOpen !== false;
    const running = () => ['clone', ...jobs].some((id) => jobOf(id).status === 'running');

    function lineHtml(line) {
      const [stamp, iso] = line.match(STAMP) || [];
      const at = iso ? new Date(iso) : null;
      // #273: in the owner's time zone, as every visible time (app.js timeOf)
      const clock = at && Number.isFinite(at.getTime()) ? timeOf(iso) : '';
      const rest = stamp ? line.slice(stamp.length) : line;
      return `<div class="pi-term-line">${clock ? `<span class="pi-term-clock">${esc(clock)}</span> ` : ''}${esc(rest)}</div>`;
    }

    function body() {
      const lines = String(cur()?.terminalText || '').split(/\r?\n/).filter((l) => l.trim());
      return lines.length ? lines.map(lineHtml).join('') : `<div class="pi-term-line muted">${esc(t('onboarding.terminal_empty'))}</div>`;
    }

    function html() {
      if (!logPath()) return '';
      const open = isOpen();
      return `<div class="pi-terminal-box">
          <button type="button" class="link-btn small" data-act="terminal-toggle" data-testid="${IDS.toggle}" aria-controls="${IDS.log}" aria-expanded="${open}">${esc(t(open ? 'onboarding.terminal_hide' : 'onboarding.terminal_show'))}</button>
          <div class="pi-terminal mono" id="${IDS.log}" role="log" aria-live="polite" tabindex="0" data-testid="${IDS.log}" data-log-path="${esc(logPath())}"${open ? '' : ' hidden'}>${body()}</div>
        </div>`;
    }

    const node = () => document.getElementById(IDS.log);
    // to the last line (after each draw of the step too)
    function scroll() {
      const el = node();
      if (!el || el.hidden) return;
      el.scrollTop = el.scrollHeight;
    }
    function paint() {
      const el = node();
      if (!el) return;
      el.innerHTML = body();
      scroll();
    }

    // the log's tail into cur().terminalText, painted in place when the terminal is drawn; never draws the step
    // again (a select, the focus and the scroll of another state stay as they are): the step's next draw uses it
    function read() {
      const c = cur();
      const projectId = c?.projectId;
      if (!projectId || !logPath() || !isOpen() || !api.onboardingLogTail) return;
      const n = ++reads;
      Promise.resolve().then(() => api.onboardingLogTail(projectId))
        .then((r) => {
          if (n !== reads || cur() !== c || typeof r?.text !== 'string' || r.text === c.terminalText) return;
          c.terminalText = r.text;
          if (isOpen()) paint(); // in place: the step's controls keep their focus
        })
        .catch(() => {}); // the lines stay as they are, the next read tells
    }

    // each second: the log while the terminal is on the screen
    const tick = () => follow({ shown: true });

    function stop() {
      clearInterval(timer);
      timer = null;
    }

    // at each state change (the terminal may be drawn by the step's coming draw), and each second (`shown`: only
    // when the terminal is drawn)
    function follow({ shown = false } = {}) {
      if (!cur() || !logPath()) { stop(); return; }
      if (!shown || node()) read();
      if (running()) timer ||= setInterval(tick, TICK_MS);
      else stop(); // the read above says how it ended
    }

    function onClick(e) {
      const c = cur();
      if (!c || e.target?.closest?.('[data-act]')?.dataset.act !== 'terminal-toggle') return false;
      c.terminalOpen = !isOpen();
      renderSoon();
      document.querySelector(`[data-testid="${IDS.toggle}"]`)?.focus?.();
      read(); // opened: the lines written while it was collapsed
      return true;
    }

    return {
      follow,
      html,
      onClick,
      scroll,
      stop,
    };
  };
}());
