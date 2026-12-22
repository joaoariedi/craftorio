// @ts-check
// The workspace module's public entry (#178): what other modules may use of packages/engine/domains/workspace/.
// Each export is read from its file when it is first used; its types are the implementation's (typeof
// import), the module's contract, hashed by `npm run contract` and checked by test/workspace/contract.test.js.
// Other modules still require its files directly: those deep imports are counted in scripts/deep-imports.json
// and may only go down (scripts/layers.js).

module.exports = {
  /**
   * The app's folder (the source tree, or the packaged app.asar).
   * @returns {typeof import('./app-root').appRoot}
   */
  get appRoot() { return require('./app-root').appRoot; },
  /**
   * A folder of the bundled defaults (workflows, skills…) in the app's folder.
   * @returns {typeof import('./app-root').bundledDir}
   */
  get bundledDir() { return require('./app-root').bundledDir; },
  /**
   * The deep analysis's analyses, in the order they run and are listed (#600).
   * @returns {typeof import('./notifications').DEEP_ANALYSES}
   */
  get DEEP_ANALYSES() { return require('./notifications').DEEP_ANALYSES; },
  /**
   * The notice of a deep analysis that ended, kept until seen (#600).
   * @returns {typeof import('./notifications').deepAnalysisNotice}
   */
  get deepAnalysisNotice() { return require('./notifications').deepAnalysisNotice; },
  /**
   * The notice of a served engine that answered nothing for a while (#975).
   * @returns {typeof import('./notifications').engineStallNotice}
   */
  get engineStallNotice() { return require('./notifications').engineStallNotice; },
  /**
   * The memory guard's events an older version left in the runs' logs, imported into the index once (#1033).
   * @returns {typeof import('./guard-history').importGuardEvents}
   */
  get importGuardEvents() { return require('./guard-history').importGuardEvents; },
  /**
   * The workspace's folders and files.
   * @returns {typeof import('./workspace').layout}
   */
  get layout() { return require('./workspace').layout; },
  /**
   * The workspace's settings, with their defaults.
   * @returns {typeof import('./workspace').readSettings}
   */
  get readSettings() { return require('./workspace').readSettings; },
  /**
   * The workspace's SQLite index.
   * @returns {typeof import('./store').storeFor}
   */
  get storeFor() { return require('./store').storeFor; },
  /**
   * Validates a value against a JSON schema.
   * @returns {typeof import('./json-schema').validateSchema}
   */
  get validateSchema() { return require('./json-schema').validateSchema; },
  /**
   * Writes a JSON file atomically.
   * @returns {typeof import('./state-file').writeJsonSafe}
   */
  get writeJsonSafe() { return require('./state-file').writeJsonSafe; },
};
