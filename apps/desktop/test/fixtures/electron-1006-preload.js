// Preloaded (node --require) by test/host/main-events-1006.test.js: the desktop's main.js runs in plain Node with an
// `electron` that answers anything, so a failure while the app opens can be seen to its end, with no window.
// - ELECTRON_1006_FAIL=ready: the app is ready, then the first step before the workspace fails;
// - ELECTRON_1006_FAIL=<request>: main.js's own require of that module throws.
const Module = require('module');
const path = require('path');

const FAIL = process.env.ELECTRON_1006_FAIL;
const userData = process.env.CRAFTORIO_USER_DATA;

// any property is another one, any call answers one: what main.js does with it has no effect
const anything = (known = {}) => new Proxy(function () {}, {
  get: (_target, key) => {
    if (Object.hasOwn(known, key)) return known[key];
    return key === 'then' || typeof key === 'symbol' ? undefined : anything();
  },
  apply: () => anything(),
  construct: () => anything(),
});

const app = anything({
  isPackaged: false,
  exit: (code) => process.exit(code),
  getAppPath: () => path.join(__dirname, '..', '..', '..', '..'),
  getLocale: () => 'en',
  getName: () => 'craftorio',
  getPath: () => userData,
  getVersion: () => '0.0.0',
  quit: () => process.exit(0),
  requestSingleInstanceLock: () => true,
  whenReady: () => (FAIL === 'ready' ? Promise.resolve() : new Promise(() => {})),
});
const electron = anything({
  app,
  safeStorage: anything({ isAsyncEncryptionAvailable: () => Promise.reject(new Error('the keyring is locked 1006')) }),
});

const load = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'electron') return electron;
  if (request === FAIL && /host[\\/]main\.js$/.test(parent?.filename || '')) throw new Error('this module is broken 1006');
  return load.call(this, request, parent, ...rest);
};
