// A test helper (not a test): gives a bare vm sandbox the kit's icon set (#503, packages/ui-kit/icons.js), which
// the page loads early, before the kit's other scripts and the views: `Icons` on the sandbox and on its `window`.
// #622: the menu's areas (packages/ui-kit/nav-groups.js) load early too, and Settings' markup draws its menu from
// them: `NavGroups` likewise.
// Usage: vm.createContext(withIcons(sandbox)) (with withI18n too: withIcons(withI18n(sandbox))).
const Icons = require('../icons.js');
const NavGroups = require('../nav-groups.js');

function withIcons(sandbox) {
  sandbox.Icons = Icons;
  sandbox.NavGroups = NavGroups;
  if (sandbox.window && typeof sandbox.window === 'object' && sandbox.window !== sandbox) {
    sandbox.window.Icons = Icons;
    sandbox.window.NavGroups = NavGroups;
  }
  return sandbox;
}

module.exports = {
  Icons,
  NavGroups,
  withIcons,
};
