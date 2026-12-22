// @ts-check
// An issue's intent (#277): one `type:<t>` label per issue, chosen at creation (Backlog's New issue picker,
// fronts/build/views/backlog/backlog-issue-type.js) and at triage (the Product Owner's proposal,
// packages/engine/domains/po/po-issue-type.js), so a workflow can prove that kind of change (#276).
// - ISSUE_TYPES: the 11 conventional ids, in order; typeLabel(t): 'type:<t>' (null for an unknown type);
// - issueTypeOf(issue): a `type:<known t>` label (string or { name }, any case), else the platform's native
//   issue type (`issueType` / `type`, a string or { name }: Bug → fix, Feature → feat, Task → chore), else a
//   legacy label (bug → fix, enhancement → feat); null when none;
// - typeOfLabel(label): the known type a `type:<t>` label names (any case), null for any other label;
// - #278 labelTypeOf(issue): its explicit `type:<t>` label only: what picks a kind's workflow (po-kinds.js kindOf,
//   the Assign dialog, the item's fallback note), so an issue without one behaves as before #278;
// - suggestIssueType({ title, body }): a conventional prefix of the title (`perf: `, `docs(x): `, `fix!: `), else
//   crash / broken / error words (English or Portuguese: erro, falha, quebra, trava) → fix, else feat;
// - issueTypeName(t, lang) / issueTypeMeaning(t, lang): the catalogs' `issue_types.<t>.name` / `.meaning`;
// - labelOf(t): the label { name, color, description } a filing creates when the repository lacks it (null for
//   an unknown type; the Product Owner's po-draft-command.js, the discovery commit);
// - cardIssueType(card): a discovery card's type (the Inbox picker, discovery-commit.js): its `type:<t>` tag,
//   else fix for a bug / hotfix card, else suggestIssueType of its title and document;
// - withTypeTag(tags, t): the card's tags with `type:<t>` in place of any other type tag.
// - #580 usesTypeLabels(labels): a repository's labels hold a `type:<t>` one (a filing adds its type only then).
// - #288 a breaking change is a modifier of a type, not a type: BREAKING_LABEL ('breaking') is the label a filing
//   adds; isBreakingLabel(label): `breaking` / `breaking change` / `breaking-change` (any case, string or
//   { name }; release-version.js isBreaking delegates here); isBreakingIssue(issue): such a label or a title
//   with the `!` of a conventional prefix of a known type (`feat!:`, `refactor(api)!:`); breakingLabelOf(): the
//   label { name, color, description } a filing creates when the repository lacks it (po-draft-command.js).
// Pure. Browser: window.IssueTypes (after i18n.js); Node: module.exports.
(function (root) {
  const ISSUE_TYPES = ['feat', 'fix', 'perf', 'refactor', 'style', 'test', 'docs', 'build', 'ci', 'chore', 'revert'];
  const NATIVE = { bug: 'fix', feature: 'feat', task: 'chore' };
  const LEGACY = { bug: 'fix', enhancement: 'feat' };
  const TYPE_LABEL = /^type\s*:\s*(\S+)$/i;
  // a conventional prefix: type, scope, #288 the `!` of a breaking change
  const PREFIX = /^\s*(\w+)(\([^)]*\))?(!)?:/;
  const BREAKING_LABEL = 'breaking';
  // English and Portuguese words of a defect (the New issue request may be written in either)
  const FIX_WORDS = /(?<![\p{L}\d_])(crash\w*|broken|break[s]?|error\w*|bug\w*|fail\w*|erro[s]?|falha\p{L}*|quebr\p{L}*|trava\p{L}*|trav[aeo]u)(?![\p{L}\d_])/iu;
  /** @param {any} l */
  const labelName = (l) => String(l?.name ?? l ?? '').trim();
  /** @param {any} t @returns {string | null} */
  const known = (t) => (ISSUE_TYPES.includes(String(t || '').toLowerCase()) ? String(t).toLowerCase() : null);

  /** @param {any} t @returns {string | null} */
  const typeLabel = (t) => (ISSUE_TYPES.includes(t) ? `type:${t}` : null);

  /** The known type a label (string or { name }) names, `type:<t>` in any case; null for any other label.
   * @param {any} label @returns {string | null} */
  const typeOfLabel = (label) => known(TYPE_LABEL.exec(labelName(label))?.[1]);

  /** #278: the issue's explicit `type:<known t>` label only (no native type, no legacy label), or null.
   * @param {any} issue @returns {string | null} */
  const labelTypeOf = (issue) => (issue?.labels || []).map(typeOfLabel).find(Boolean) || null;

  /** @param {any} issue @returns {string | null} */
  function issueTypeOf(issue) {
    const names = (issue?.labels || []).map(labelName);
    for (const n of names) {
      const t = typeOfLabel(n);
      if (t) return t;
    }
    const native = issue?.issueType ?? issue?.type;
    const nativeName = labelName(native).toLowerCase();
    if (native && NATIVE[nativeName]) return NATIVE[nativeName];
    for (const n of names) if (LEGACY[n.toLowerCase()]) return LEGACY[n.toLowerCase()];
    return null;
  }

  /** @param {{ title?: string, body?: string } | null | undefined} draft @returns {string} */
  function suggestIssueType(draft) {
    const title = String(draft?.title || '');
    const prefixed = known(PREFIX.exec(title)?.[1]);
    if (prefixed) return prefixed;
    return FIX_WORDS.test(`${title}\n${draft?.body || ''}`) ? 'fix' : 'feat';
  }

  const i18n = () => (typeof module === 'object' && module.exports ? require('./i18n') : root.I18n);
  /** @param {string} t @param {string} [lang] */
  const issueTypeName = (t, lang) => i18n().t(`issue_types.${t}.name`, null, lang);
  /** @param {string} t @param {string} [lang] */
  const issueTypeMeaning = (t, lang) => i18n().t(`issue_types.${t}.meaning`, null, lang);

  /** @param {any} t */
  function labelOf(t) {
    const name = typeLabel(t);
    return name ? { name, color: 'ededed', description: `${issueTypeName(t, 'en')}: ${issueTypeMeaning(t, 'en')}` } : null;
  }

  /** @param {any} card @returns {string} */
  function cardIssueType(card) {
    const tagged = (card?.tags || []).map(typeOfLabel).find(Boolean);
    if (tagged) return tagged;
    if (['bug', 'hotfix'].includes(card?.type)) return 'fix';
    return suggestIssueType({ title: card?.title, body: card?.document });
  }

  /** #288: a `breaking` / `breaking change` / `breaking-change` label (any case, a name or { name }).
   * @param {any} label @returns {boolean} */
  const isBreakingLabel = (label) => /^breaking([ -]change)?$/.test(labelName(label).toLowerCase());

  /** #288: an issue labelled breaking, or titled `type(scope)!:` with a known type; false for none.
   * @param {any} issue @returns {boolean} */
  function isBreakingIssue(issue) {
    if ((issue?.labels || []).some(isBreakingLabel)) return true;
    const prefix = PREFIX.exec(String(issue?.title || ''));
    return Boolean(prefix?.[3] && known(prefix[1]));
  }

  /** #288: the `breaking` label a filing creates when the repository lacks it (the colour of issue.yaml's). */
  const breakingLabelOf = () => ({ name: BREAKING_LABEL, color: 'b60205', description: 'Breaking change: users must change something (migration notes)' });

  /** @param {any[] | null | undefined} tags @param {string} t @returns {string[]} */
  const withTypeTag = (tags, t) => [...(tags || []).map(labelName).filter((n) => !TYPE_LABEL.test(n)), ...(typeLabel(t) ? [`type:${t}`] : [])];

  /** #580: a repository's labels (names or { name }) hold a `type:<t>` label: the project already uses them.
   * @param {any[] | null | undefined} labels @returns {boolean} */
  const usesTypeLabels = (labels) => (labels || []).some((l) => TYPE_LABEL.test(labelName(l)));

  const api = {
    BREAKING_LABEL,
    breakingLabelOf,
    cardIssueType,
    isBreakingIssue,
    isBreakingLabel,
    ISSUE_TYPES,
    issueTypeMeaning,
    issueTypeName,
    issueTypeOf,
    labelOf,
    labelTypeOf,
    suggestIssueType,
    typeLabel,
    typeOfLabel,
    usesTypeLabels,
    withTypeTag,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.IssueTypes = api;
})(typeof window !== 'undefined' ? window : globalThis);
