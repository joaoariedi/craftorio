// @ts-check
// A model's tool call in words (#140, moved down from packages/ui-kit/live-turn.js so the engine words them too):
// - stepLabel({ name, input }): what the call does ("Reading packages/engine/domains/roadmap/roadmap.js", "Searching
//   the code for dispatchRoadmaps", "Reading the app's data (list runs)"): an MCP tool's raw id never shows;
// - commandLabel(command): a shell command as an activity (gh / glab and git read as what they do).
// The text comes from the catalog (live_turn.*) through t(), in the interface language of the moment; paths,
// patterns and commands stay verbatim. The live turn (packages/ui-kit/live-turn.js) labels its steps with it, the
// onboarding analysis log (packages/engine/service/areas/project-onboarding.js) its Oracle turns' tool calls.
// Browser: window.ToolLabels; Node: module.exports.
(function (root) {
  /** @type {(key: string, vars?: object) => string} */
  const t = (key, vars) => (typeof module === 'object' && module.exports ? require('./i18n') : root.I18n)?.t(key, vars) ?? key;

  const cut = (s, n) => { const x = String(s || '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };
  // a path's last segments: what the owner recognises (the whole path is the step's tooltip)
  const shortPath = (p) => String(p || '').split(/[\\/]+/).filter(Boolean).slice(-3).join('/');

  // A shell command as an activity: gh/glab and git read as what they do.
  function commandLabel(command) {
    const c = String(command || '').trim();
    const cli = c.match(/^(gh|glab)\s+(issue|pr|mr|api|repo|run)\b(?:\s+(\w+))?(?:\s+#?(\d+))?/);
    if (cli) {
      const [, tool, what, verb, n] = cli;
      if (what === 'api') return t('live_turn.calling_the_platform_api', { tool });
      if (n) return t(`live_turn.reading_one_${what}`, { n, tool });
      if (verb === 'list') return t(`live_turn.listing_${what}`, { tool });
      return t(`live_turn.reading_${what}`, { tool });
    }
    const git = c.match(/^git\s+(log|diff|show|status|blame|grep)\b/);
    if (git) return t(`live_turn.git_${git[1]}`);
    return t('live_turn.running_command', { command: cut(c, 60) });
  }

  /** What a tool call does, as the activity line says it. @param {{ name?: string, input?: any }} [call] */
  function stepLabel({ name = '', input = {} } = {}) {
    const i = input || {};
    const mcp = String(name).match(/^mcp__[^_]+(?:_[^_]+)*?__(.+)$/);
    if (mcp) return t('live_turn.reading_the_app_data', { what: mcp[1].replace(/_/g, ' ') });
    switch (name) {
      case 'Read': return t('live_turn.reading_what', { what: shortPath(i.file_path || i.path) || t('live_turn.a_file') });
      case 'Grep': return i.pattern ? t('live_turn.searching_the_code_for', { pattern: cut(i.pattern, 50) }) : t('live_turn.searching_the_code');
      case 'Glob': return i.pattern ? t('live_turn.listing_files_pattern', { pattern: cut(i.pattern, 50) }) : t('live_turn.listing_files');
      case 'LS': return t('live_turn.listing_what', { what: shortPath(i.path) || t('live_turn.a_folder') });
      case 'Bash': case 'shell': return commandLabel(i.command);
      case 'WebFetch': return t('live_turn.reading_what', { what: cut(i.url, 60) || t('live_turn.a_web_page') });
      case 'WebSearch': return i.query ? t('live_turn.searching_the_web_for', { query: cut(i.query, 50) }) : t('live_turn.searching_the_web');
      case 'Task': case 'Agent': return i.description ? t('live_turn.asking_a_sub_agent_about', { what: cut(i.description, 50) }) : t('live_turn.asking_a_sub_agent');
      case 'TodoWrite': return t('live_turn.updating_its_plan');
      default: return t('live_turn.using_tool', { tool: name || t('live_turn.a_tool') });
    }
  }

  // cut: a text on one line, at most n characters (oracle-advice-contract.js clips the advice's reason with it)
  const api = { commandLabel, cut, stepLabel };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ToolLabels = api;
})(typeof window !== 'undefined' ? window : globalThis);
