/* global api */
// @ts-check
// What a folder on this computer is (#98), read by the engine (api.inspectOnboardingFolder, onboarding:inspect-folder) once
// it is typed or chosen on the import's folder screen. window.ProjectImportFolder({ cur, render }) gives the import, over its
// state (`cur()`, `folderState: { url, state }`):
// - inspect(url): reads the folder's state, then renders (an answer for an older folder is dropped); #777: a `~/…` path
//   goes on as the folder the engine read (the home folder's), its URL the one imported;
// - state(): reading | repository | empty-repository | plain | missing | unreadable | file as read, or 'unknown';
//   stateKey(state) its sentence's key (a repository is cloned; a plain folder or one without a commit gets a new
//   repository from a copy of its files, the original never changed; a missing or unreadable one says so; #777: a file
//   says to choose its folder);
// - blocks(): the import cannot go on while reading and on a missing or unreadable folder, or a file;
// - fileUrl(path): a folder's path as the file:// URL the engine imports.
// Uses app.js's api.

(function () {
  // #777: a path that starts at the home folder
  const HOME = /^~(?=$|[\\/])/;

  /** @param {{ cur: () => any, render: () => void }} deps */
  window.ProjectImportFolder = function ({ cur, render }) {
    /** @type {Record<string, string>} */
    const STATE_KEYS = {
      'empty-repository': 'onboarding.folder_state_empty_repository',
      file: 'onboarding.folder_state_file',
      missing: 'onboarding.folder_state_missing',
      plain: 'onboarding.folder_state_plain',
      reading: 'onboarding.folder_state_reading',
      repository: 'onboarding.folder_state_repository',
      unreadable: 'onboarding.folder_state_unreadable',
    };

    /** the picked folder's state; 'unknown' when it was not read (or for another folder) */
    function state() {
      const w = cur();
      return w?.folderState && w.folderState.url === w.model.repository ? w.folderState.state : 'unknown';
    }

    /** @param {string} url the picked folder's file:// URL */
    function inspect(url) {
      const w = cur();
      if (!w) return;
      w.folderState = { url, state: 'reading', typed: url };
      Promise.resolve().then(() => api.inspectOnboardingFolder(url)).catch(() => null).then((answer) => {
        const now = cur();
        if (!now || now.folderState?.url !== url) return;
        const read = answer?.state && answer.state !== 'reading' && STATE_KEYS[answer.state] ? answer.state : 'unknown';
        // #777: `~/x` is the home folder's x: the import goes on with the folder the engine read
        const home = typeof answer?.folder === 'string' && HOME.test(decodeURI(url.replace(/^file:\/\/\/?/i, ''))) ? fileUrl(answer.folder) : url;
        if (home !== url && now.model.repository === url) now.model = { ...now.model, repository: home };
        now.folderState = { url: home, state: read, typed: url };
        render();
      });
    }

    const blocks = () => !cur()?.projectId && ['file', 'missing', 'reading', 'unreadable'].includes(state());

    /** a folder state's sentence key (the help line's for a state the engine did not name) @param {string} s */
    const stateKey = (s) => STATE_KEYS[s] || 'onboarding.folder_help';

    /** a folder's path as the file:// URL the engine imports @param {string} path */
    function fileUrl(path) {
      const slashed = String(path || '').trim().replace(/\\/g, '/');
      return `file://${slashed.startsWith('/') ? '' : '/'}${encodeURI(slashed)}`;
    }

    return { blocks, fileUrl, inspect, state, stateKey };
  };
})();
