/* global t, uiLocale */
// @ts-check
// The rules of the import's repository list (#848, #103): window.ProjectImportRepos({ pickedProvider, platformById, repoUrl })
// → { filterQuery, typedRepo, updatedAgo }:
// - filterQuery(text): the filter box's text as the part of owner/name to look for; a pasted address of the picked
//   provider looks for its repository, one of another host for none (null);
// - typedRepo(text): `owner/name` as the picked provider's https URL, any other address as typed;
// - updatedAgo(iso): "updated 2 days ago" in the interface's language (a branch's last commit too).
// Uses app.js globals (t, uiLocale) and window.Platforms (parseRepoUrl).

(function () {
  /**
   * @param {{ pickedProvider: () => string, platformById: (id: string) => any, repoUrl: (name: string) => string }} deps
   */
  window.ProjectImportRepos = function ({ pickedProvider, platformById, repoUrl }) {
    /** "updated 2 days ago" in the interface's language @param {string} iso */
    function updatedAgo(iso) {
      const s = (Date.parse(iso) - Date.now()) / 1000;
      if (!Number.isFinite(s)) return '';
      /** @type {[Intl.RelativeTimeFormatUnit, number][]} */
      const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
      const [unit, size] = units.find(([, n]) => Math.abs(s) >= n) || units[units.length - 1];
      try {
        const lang = typeof uiLocale === 'function' ? uiLocale() : undefined;
        return t('onboarding.repo_updated', { ago: new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(Math.round(s / size), unit) });
      } catch { return ''; }
    }

    /** the filter box's text as the part of owner/name to look for; null when it is a URL of another host @param {string} text */
    function filterQuery(text) {
      const url = window.Platforms?.parseRepoUrl?.(text);
      if (url) return url.host === platformById(pickedProvider())?.host ? String(url.path).toLowerCase() : null;
      return text.replace(/(\/[^/]+)\/+$/, '$1').toLowerCase(); // 'owner/name/' as 'owner/name'; 'owner/' stays the owner's
    }

    // the repository the import sends: the short form of the placeholder and of mock-2 (`acme/shop`, no scheme,
    // no `@` or `:`) is the picked provider's https URL; a URL or a local folder stays as typed
    const SHORT_REPO = /^[A-Za-z0-9_][\w.-]*(\/[\w.-]+)+$/;
    /** @param {string} text */
    const typedRepo = (text) => {
      const repo = String(text || '').trim();
      return SHORT_REPO.test(repo) ? repoUrl(repo.replace(/\.git$/, '')) : repo;
    };

    return { filterQuery, typedRepo, updatedAgo };
  };
})();
