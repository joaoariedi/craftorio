// @ts-check
// Compatibility entry for the workspace's settings: they live in ../workspace-files/settings.js (#908), below the
// modules that read them, so the accounts stay out of the engine's module cycle.
module.exports = require('../workspace-files/settings');
