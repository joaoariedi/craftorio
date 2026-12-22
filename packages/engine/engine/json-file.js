// @ts-check
// The checks' JSON files (suite-step.js's test history and caches, flaky-tests.js's per-project list, #697):
// writeJson writes the whole file to a temp file then renames it, so another run reading it never sees half a file.

'use strict';

const fs = require('fs');
const path = require('path');

/** @param {string} file @param {any} data */
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

module.exports = {
  writeJson,
};
