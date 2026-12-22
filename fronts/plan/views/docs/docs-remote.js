// @ts-check
/* global api, $, esc, t */
// #652 Documents screen (views/docs/docs.js): the documents live on the remote. create({ docs, reload, refresh }) gives
// the screen sync() (docs:sync before anything is shown or changed; never throws: no network keeps the computer's
// copy, its acts marked Not published), news() (what arrived, one line each in #docs-remote-news and over the open
// document), renderRemote() (the open document's #docs-remote-box: what arrived and, while one of its acts waits,
// Not published with the reason; and, while a sync or an act said `stuck`, that this copy did not move to what is
// published, #docs-copy-behind; on another branch than the documents branch, #docs-copy-off-branch naming both),
// published() (an act's `publish`: what arrived said, a conflict shown; #799 an act with publishing off counts one
// more on this computer only), notPushed(n) (#799 docs:location's `ahead`: "N changes saved on this computer only"
// in #docs-remote-news, docs-not-pushed, while n > 0, its link to Project Settings › Documents handled by click(e)),
// syncConflicts() (a sync that found the same section changed on both sides over the open document: its conflict
// screen, docs-conflict.js; another document's waits for it, said by its card's badge) and startTimer() (the sync
// every few minutes while the screen is shown; one fetch at a time: the channel shares one in flight).
// `docs` is the screen's state ({ projectId, open, news, timer }). Browser: window.DocsRemote.
(() => {
  const g = /** @type {Record<string, any>} */ (/** @type {unknown} */ (globalThis)); // the page's window
  const SYNC_MS = 3 * 60e3;

  /** @param {{ docs: Record<string, any>, reload: () => any, refresh: () => any }} screen */
  function create({ docs, reload, refresh }) {
    const showConflict = () => g.DocsConflict.show(docs.projectId, docs.open.item, docs.open.doc, { done: () => reload() });

    async function sync() {
      if (!docs.projectId || !api.syncDocs) return null;
      const out = await Promise.resolve(api.syncDocs(docs.projectId)).catch(() => null);
      if (out) behind(out.stuck ? out.error : '', out.offBranch);
      if (out?.arrived?.length) news(out.arrived);
      return out;
    }

    // published, but this copy could not move to it (a change not committed in the way): said until a sync moves it.
    // On another branch than the documents branch nothing is published: said with the branch, not as a copy behind
    /** @param {string} reason @param {{ branch: string|null, base: string }|null} [off] */
    function behind(reason, off = null) {
      const key = off ? `${off.branch}|${off.base}` : '';
      if ((docs.behind || '') === (reason || '') && (docs.offBranch || '') === key) return;
      docs.behind = reason || '';
      docs.offBranch = key;
      docs.offBranchAt = off;
      news(docs.news);
    }
    const behindHtml = () => {
      const off = docs.offBranch ? docs.offBranchAt : null;
      if (off) {
        const text = off.branch ? t('docs.copy_off_branch', { branch: off.branch, base: off.base }) : t('docs.copy_detached', { base: off.base });
        return `<p class="warn small" role="status" data-testid="docs-copy-off-branch">${esc(text)}</p>`;
      }
      return docs.behind
        ? `<p class="warn small" role="status" data-testid="docs-copy-behind" title="${esc(docs.behind)}">${esc(t('docs.copy_behind'))}</p>`
        : '';
    };

    async function syncConflicts(out) {
      const o = docs.open;
      if (!o || !(out?.conflicts || []).some((c) => c.item === o.item && c.doc === o.doc)) return;
      await showConflict();
    }

    // #799 publishing off on a separate documents repository with a remote: how many document commits are on this
    // computer only (docs:location's `ahead`), with the way to Project Settings › Documents; nothing at 0
    const aheadHtml = () => {
      const n = Number(docs.ahead) || 0;
      if (n <= 0) return '';
      const text = n === 1 ? t('docs.not_pushed_one') : t('docs.not_pushed', { count: n });
      return `<p class="warn small" role="status" data-testid="docs-not-pushed">${esc(text)} <a href="#" data-docs-push-settings data-testid="docs-not-pushed-settings">${esc(t('docs.not_pushed_settings'))}</a></p>`;
    };
    /** @param {number|undefined|null} n docs:location's `ahead` (absent: no line) */
    function notPushed(n) {
      docs.ahead = typeof n === 'number' ? n : null;
      news(docs.news);
    }

    function news(arrived) {
      docs.news = arrived || [];
      const line = $('#docs-remote-news');
      if (line) {
        line.innerHTML = g.DocsList.newsHtml(docs.news) + behindHtml() + aheadHtml();
        line.hidden = !docs.news.length && !docs.behind && !docs.offBranch && !(Number(docs.ahead) > 0);
      }
      renderRemote();
    }
    // the line's link: Project Settings › Documents of the screen's project
    /** @param {Event} e @returns {boolean} whether the click was the link's */
    function click(e) {
      const link = /** @type {HTMLElement|null} */ (e.target)?.closest?.('[data-docs-push-settings]');
      if (!link) return false;
      e.preventDefault();
      g.showView?.('project', { tab: 'settings', section: 'documents' });
      return true;
    }

    function renderRemote() {
      const box = $('#docs-remote-box');
      if (box && docs.open) box.innerHTML = g.DocsList.newsHtml(docs.news) + behindHtml() + g.DocsList.unpublishedHtml(docs.open.data?.unpublished);
    }

    async function published(publish) {
      if (!publish) return;
      // #799 one more act on this computer only, without asking the engine again
      if (publish.status === 'off' && typeof docs.ahead === 'number') notPushed(docs.ahead + 1);
      if (publish.status === 'pushed') behind(publish.stuck ? publish.reason : '');
      if (publish.offBranch) behind('', publish.offBranch);
      if (publish.arrived?.length) news(publish.arrived);
      if (publish.status === 'conflict' && docs.open) await showConflict();
    }

    function startTimer() {
      if (docs.timer) return;
      docs.timer = setInterval(() => {
        if ($('#view-docs')?.classList.contains('hidden')) { clearInterval(docs.timer); docs.timer = null; return; }
        if (docs.open) sync().then(async (out) => { await reload(); await syncConflicts(out); }); else refresh();
      }, SYNC_MS);
    }

    return { click, news, notPushed, published, renderRemote, startTimer, sync, syncConflicts };
  }

  g.DocsRemote = { SYNC_MS, create };
})();
