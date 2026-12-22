// @ts-check
// #657 what a list showed last, so it is drawn at once and updated when the engine answers, never an empty space
// while it waits: LastState.save(name, value) as an answer arrives, LastState.read(name) before asking. Kept in the
// window's memory and, for the next window, in localStorage: only plain data (a Map or a function in it: memory only),
// at most MAX_CHARS of it, and of the workspace it was read from (another one's is never shown once the page knows its
// own). `{ disk: false }`: in memory only (a whole backlog). Only for drawing: an action asks the engine, never this.
// load: early (a screen may read its last state as it loads)
// Browser: window.LastState; Node: module.exports (createLastState, tested alone).
(/** @param {any} root */ function (root) {
  const PREFIX = 'craftorio.last.';
  const MAX_CHARS = 200000;

  // JSON keeps it as it is: no Map, Set, Date or function anywhere in it
  /** @param {any} v @returns {boolean} */
  const plain = (v) => (v === null || typeof v !== 'object'
    ? typeof v !== 'function'
    : Array.isArray(v) ? v.every(plain) : ['[object Object]'].includes(Object.prototype.toString.call(v)) && Object.values(v).every(plain));

  /** @param {{ storage: () => Storage | null, workspace: () => string | null }} deps */
  function createLastState({ storage, workspace }) {
    /** @type {Map<string, { ws: string | null, value: any }>} */
    const kept = new Map();

    /** @param {string} name */
    function stored(name) {
      try { return JSON.parse(storage()?.getItem(PREFIX + name) || 'null'); } catch { return null; }
    }
    /** The last state saved under `name`, else null. @param {string} name @returns {any} */
    function read(name) {
      const entry = kept.get(name) || stored(name);
      const ws = workspace();
      if (!entry || (ws && entry.ws && entry.ws !== ws)) return null;
      return entry.value ?? null;
    }
    /** @param {string} name @param {any} value @param {{ disk?: boolean }} [options] */
    function save(name, value, { disk = true } = {}) {
      const entry = { ws: workspace(), value };
      kept.set(name, entry);
      if (!disk) return;
      try {
        const text = plain(value) ? JSON.stringify(entry) : '';
        if (text && text.length <= MAX_CHARS) storage()?.setItem(PREFIX + name, text);
        else storage()?.removeItem(PREFIX + name); // an older one would be drawn as the last
      } catch { /* storage full or unavailable: in memory only */ }
    }
    return { read, save };
  }

  if (typeof module === 'object' && module.exports) { module.exports = { createLastState, MAX_CHARS }; return; }
  root.LastState = createLastState({
    storage: () => { try { return root.localStorage || null; } catch { return null; } },
    workspace: () => (typeof state === 'undefined' ? null : state.ws?.root || null),
  });
})(typeof window !== 'undefined' ? window : globalThis);
