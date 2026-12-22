// @ts-check
// Suite outcome shared by run steps and Oracle evidence (#1103).
(function (root) {
  /** @param {unknown} status */
  function suiteDidNotRun(status) {
    return status === 'blocked' || status === 'not_run';
  }

  const api = { suiteDidNotRun };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else Object.assign(root, { SuiteResult: api });
})(globalThis);
