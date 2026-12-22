// A repository's workflows manifest (#485): `.craftorio/project.yaml`, committed by the project's
// owner next to `.craftorio/local-preview.yaml` (packages/engine/domains/local/local-preview.js). It lists the workflows the
// project is worked on with: `{ name }` for a bundled or workspace workflow, `{ name, file:
// workflows/<x>.yaml }` for the repository's own copy under `.craftorio/workflows/`, each with an
// optional `category` (intake, solo, team, release, or a bundled one), `description` and its catalog key
// `description_key` (#41); `version`
// and `requires` (the app versions it needs, e.g. `>=1.2`). Pure: parsing and checks only. What the
// repository's files may do (accepted per commit, capped) is packages/engine/engine/run/load.js's
// loadRepositoryWorkflow; the listing and the acceptance are packages/engine/service/areas/workflows.js's.
// #790: an optional `default: <name>`, the project's default development workflow (a clone takes it);
// #791: an optional `kinds` map, the workflow and inputs of each kind of work (`feature: { name }`,
// `fix: { name: fix, mode: remote }`: every key but `name` is an input; #278: any kind of
// DefaultWorkflow.KIND_ENTRIES, one per issue type, `docs: { name: write-doc }`). Both must name one of the manifest's `workflows`, an entry with a
// `file` named after that file, or (#775) a workflow built into Craftorio (DefaultWorkflow.BUILTIN_WORKFLOWS: feature,
// fix, write-doc…) the manifest does not list: another name is an error naming it, and that value is ignored
// (`default` null, the kind left out), as the other manifest problems are. Any error voids the whole
// manifest: no workflows, so no default and no kinds either.
// #568: an optional `triggers:` list, the platform events that start one of the manifest's workflows
// (packages/engine/domains/triggers/triggers.js validateTriggers). A refused rule is a `triggerErrors`
// entry (and a `refusedTriggers` one, for the project screen) and is ignored: it never voids the manifest
// and never enters `errors`; a manifest voided by its errors has no triggers.
// #46: an optional `products:` list, what the repository releases apart from each other: `{ id, folder,
// tag_prefix, version_command, paths? }` (folder: where its package.json or pyproject.toml is; tag_prefix:
// its tag is the prefix and the version; version_command: writes its version and changelog, commits
// nothing; paths: its other folders; #224 changelog: the files its release notes go to, the English source
// first and its translations after, default `<folder>/CHANGELOG.md`). A problem of a product is in `errors` like any other and in
// `productErrors`: the release run stops on it, never releasing the repository as one without products.
// The other errors do not void the products: they say nothing about the workflows.
// #279: an optional `commit_convention: free`, the project keeps a commit convention of its own: the run's
// commit_check step lets every message through. Absent (or anything else): Conventional Commits. Read by
// packages/engine/engine/conventional-commits.js (commitConvention), not by this parser.
// #308: an optional `docs: { repo?, folder }`, where the project's SDLC documents live: `repo` another
// repository (<owner>/<name> or a git URL, kept as written), none for this one; `folder` relative to it
// (docs/work by default). Read by domains/project/docs-location.js when the project's Settings have no `docs`.
// A refused value is an error naming docs (and `docs` null), like the other keys' problems.
// #285: an optional `release_flow: milestone | per-merge | train | rc-stable`, the release flow the repository's
// pipeline runs (the ci workflow's release-flow templates write it). Present only when set: `release_flow`; another
// value is an error naming it. A clone takes it as its release workflow's variant (projects.js, flowOf).
// #422: an optional `auto_merge: { enabled, method: squash | merge | rebase, require_review_score? }`: the run's
// PR monitor merges the PR/MR itself once every required check passes (engine/run/pr-auto-merge.js). Off by
// default; normalised by parseAutoMerge (also the Project Settings' value), never an error.
// #421: an optional `pr_review: { enabled, threshold, budget_usd }`: Craftorio reviews the PRs people open
// (service/areas/pr-review.js) and approves at or above the threshold. Off by default; normalised by parsePrReview
// (also a project's own `prReview`, which wins: projectPrReview; no Project Settings control sets it yet, only the
// project patch), never an error.
// #425: an optional `merge_method: squash | merge | rebase`, how the project's PRs/MRs are merged (null when
// absent or unknown, never an error); auto_merge without a `method:` of its own follows it.
// #427: an optional `pr_footer`: the Craftorio footer of the PRs/MRs a run opens (fragments/pr-pipeline.yaml). On by
// default; `false` or `{ enabled: false }` turns it off, `{ text }` adds the project's own line to it. Normalised by
// parsePrFooter, never an error.
// #667: an optional `resolve_conflicts: false`: the run's PR monitor no longer brings the base into its own PR/MR when
// it falls into a conflict (engine/run/pr-conflict.js). On by default; only `false` turns it off, never an error.
// #420: an optional `language: <BCP-47>` (en, pt-BR): the language Craftorio writes into the repository in
// (issues, PR/MR titles and bodies, commit messages, branch names, the documents' source file), whatever the
// person's interface language. Absent: null, the person's choice as before; not a language tag (any case), or a
// language Craftorio does not write in (shared/language.js LANGUAGES, by primary subtag): null and an error
// naming language. repositoryLanguage(folder) reads it for the runs and the channels (settings.language.repository);
// #612 without one, the language the repository's README and recent commits are written in (null when nothing says).
// #612: `pr_footer: { cost: true }` tells the run's cost in the PR/MR body (off by default).
// #613: an optional `close_issues_at: merge | release`: an issue delivered into a work branch that is not the
// repository's default is closed by Craftorio at the feature's merge (the default), or kept open until the version
// goes up (`release`); read by service/seed-runs.js overlayParams into the run's settings (runSettings.close_issues_at).
// #616: an optional `pr_evidence: on | text | off` (true / false too): the run's evidence in its PR/MR body
// (engine/run/pr-evidence.js), its screens and commands (on), only the commands (text) or nothing (off). Absent or
// unknown: null, on in a private repository and text only in a public one. parsePrEvidence, never an error.
// #588: an optional `branches: { work, production }`, the project's two fixed branches (any names, never inferred):
// the work branch the runs land on and the production branch a version goes up to (parseBranches; read by
// project-branches.js projectBranches when the project record sets no production branch).

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { FLOW_OF } = require('../releases/release-overview');
const { validBranchName } = require('../../engine/base-ref');
const { compareSemver } = require('../releases/semver');
const { WORKFLOW_CATEGORIES } = require('../workflow/workflow-categories');
const {
  DOCS_FOLDER,
  DOCS_TRANSLATION,
} = require('../../engine/work-item');
const {
  isGitUrl,
  isRepoSlug,
} = require('@craftorio/shared/onboarding-model');
const {
  LEGACY_PROJECT_DIR,
  projectDirName,
  projectFiles,
} = require('@craftorio/shared/project-dir');

const MANIFEST_FILE = '.craftorio/project.yaml';
// T2c: a repository set up before the rename to Craftorio keeps its manifest here
const LEGACY_MANIFEST_FILE = `${LEGACY_PROJECT_DIR}/project.yaml`;
// the project's folder of Craftorio files on disk: .craftorio, or .multiagent when only that one exists
const projectDirOf = (folder) => projectDirName((name) => fs.existsSync(path.join(String(folder), name)));

// The Workflows screen's sections a repository files its workflows under
// (#630: feature and fix, the composed set's)
const CATEGORIES = ['intake', 'solo', 'team', 'feature', 'fix', 'release'];
// the bundled workflows' own metadata.category values
const BUNDLED_CATEGORIES = WORKFLOW_CATEGORIES;

// a repository's own workflow: one YAML file right under .craftorio/workflows/
const REPO_FILE = /^workflows\/[^/\\]+\.ya?ml$/i;

// '1.2' -> '1.2.0' (the parts a range leaves out are 0), a leading `v` and a pre-release dropped
const fullVersion = (v) => {
  const parts = String(v).trim().replace(/^v/i, '').split(/[-+]/)[0].split('.');
  while (parts.length < 3) parts.push('0');
  return parts.slice(0, 3).map((p) => String(Number(p) || 0)).join('.');
};

// Whether the app version satisfies a range of space-separated comparators (`>=1.2 <2`, `1.4.0`);
// null when the range cannot be read.
function satisfies(appVersion, range) {
  const comparators = String(range).trim().split(/\s+/).filter(Boolean);
  if (!comparators.length) return null;
  const app = fullVersion(appVersion);
  for (const c of comparators) {
    const m = /^(>=|<=|>|<|=)?\s*v?(\d+(?:\.\d+){0,2})$/.exec(c);
    if (!m) return null;
    const d = compareSemver(app, fullVersion(m[2]));
    const ok = { '>=': d >= 0, '<=': d <= 0, '>': d > 0, '<': d < 0, '=': d === 0 }[m[1] || '='];
    if (!ok) return false;
  }
  return true;
}

const str = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());

// One manifest entry -> { name, file, category, description } or the reasons it is refused
function parseEntry(entry, i) {
  const at = `workflows[${i}]`;
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return { errors: [`${at}: an entry is { name, file?, category?, description? }.`] };
  const errors = [];
  const name = str(entry.name);
  if (!name) errors.push(`${at}: an entry needs a name.`);
  const file = str(entry.file)?.replace(/\\/g, '/') ?? null;
  if (file != null && (!REPO_FILE.test(file) || file.split('/').includes('..'))) {
    errors.push(`${at}: file "${entry.file}" must be a .yaml file right under .craftorio/workflows/ (workflows/<name>.yaml).`);
  }
  const category = str(entry.category);
  if (category && !CATEGORIES.includes(category) && !BUNDLED_CATEGORIES.includes(category)) {
    errors.push(`${at}: unknown category "${category}" (one of ${[...CATEGORIES, ...BUNDLED_CATEGORIES].join(', ')}).`);
  }
  // #41: `description_key`, the description's catalog key (the screens show it in the interface language)
  const descriptionKey = str(entry.description_key);
  return { errors, workflow: { name, file, category, description: str(entry.description), ...(descriptionKey ? { description_key: descriptionKey } : {}) } };
}

/**
 * Why a `requires` range shuts this app out (the manifest's, or an imported workflow's, #488);
 * null when it is absent or satisfied.
 */
function requiresProblem(appVersion, range) {
  if (!range) return null;
  const ok = satisfies(appVersion, range);
  if (ok === null) return `requires "${range}" is not a version range (e.g. >=1.2).`;
  return ok ? null : `requires app version ${range}, this app is ${appVersion}.`;
}

// #791: the kinds a manifest may map (packages/shared/default-workflow.js KIND_ENTRIES; #278: one per issue type)
const { BUILTIN_WORKFLOWS, KIND_ENTRIES, label } = require('@craftorio/shared/default-workflow');
// #775: a workflow `default` and `kinds` may name: one the manifest lists, or one built into Craftorio (feature, fix…)
const workflowNamed = (list, name) => list.some((w) => w.name === name) || BUILTIN_WORKFLOWS.includes(name);
const { PROFILE } = require('@craftorio/shared/onboarding-model');
const CLOSE_ISSUES_AT = ['merge', 'release'];
const EMPTY = () => ({ version: null, requires: null, workflows: [], default: null, kinds: {}, docs: null, errors: [], preferenceErrors: [], problems: [], products: [], productErrors: [], triggers: [], triggerErrors: [], refusedTriggers: [], auto_merge: parseAutoMerge(null), pr_review: parsePrReview(null), pr_footer: parsePrFooter(null), pr_evidence: null, language: null, resolve_conflicts: true });

// #422: the merge methods of auto_merge (the first is the default)
const AUTO_MERGE_METHODS = ['squash', 'merge', 'rebase'];
const MODES = PROFILE.mode;

/** Validate an explicit import preference before applying the default used by callers of parseAutoMerge. */
function validateAutoMerge(value, errors) {
  if (value == null) return false;
  if (typeof value !== 'object' || Array.isArray(value)) {
    errors.push(`${MANIFEST_FILE}: auto_merge must be a mapping with enabled: true or false and optional method: ${AUTO_MERGE_METHODS.join(', ')}.`);
    return false;
  }
  const before = errors.length;
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') errors.push(`${MANIFEST_FILE}: auto_merge.enabled must be true or false.`);
  if (value.method !== undefined && !AUTO_MERGE_METHODS.includes(value.method)) errors.push(`${MANIFEST_FILE}: auto_merge.method must be one of ${AUTO_MERGE_METHODS.join(', ')}.`);
  return errors.length === before && typeof value.enabled === 'boolean';
}

function importPreferences(doc, errors) {
  const autoMergeDeclared = validateAutoMerge(doc.auto_merge, errors);
  const mode = MODES.includes(doc.mode) ? doc.mode : null;
  if (doc.mode != null && !mode) errors.push(`${MANIFEST_FILE}: mode must be one of ${MODES.join(', ')}.`);
  return { ...(mode ? { mode } : {}), ...(autoMergeDeclared ? { autoMergeDeclared } : {}) };
}
/**
 * #422: an auto_merge value (the manifest's or the Project Settings') → { enabled, method, require_review_score? }:
 * off unless `enabled: true`, an unknown method a squash, a score only when it is a number. Never an error.
 * @param {*} v
 * @returns {{ enabled: boolean, method: string, require_review_score?: number }}
 */
function parseAutoMerge(v, mergeMethod = null) {
  const given = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  const score = given.require_review_score;
  const fallback = parseMergeMethod(mergeMethod) || AUTO_MERGE_METHODS[0];
  return {
    enabled: given.enabled === true,
    method: AUTO_MERGE_METHODS.includes(given.method) ? given.method : fallback,
    ...(typeof score === 'number' && Number.isFinite(score) ? { require_review_score: score } : {}),
  };
}

// #421: the PR review's defaults (engine/pr-review.js): approve at a score of 80, at most $2 per review
const { PR_REVIEW_DEFAULTS } = require('../../engine/pr-review');
/**
 * #421: a pr_review value (the manifest's or the Project Settings') → { enabled, threshold, budget_usd }: off unless
 * `enabled: true`, the threshold and the budget only when they are numbers (else the defaults). Never an error.
 * @param {*} v
 * @returns {{ enabled: boolean, threshold: number, budget_usd: number }}
 */
function parsePrReview(v) {
  const given = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  const num = (x, d) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : d);
  return {
    enabled: given.enabled === true,
    threshold: num(given.threshold, PR_REVIEW_DEFAULTS.threshold),
    budget_usd: num(given.budget_usd, PR_REVIEW_DEFAULTS.budget_usd),
  };
}
// #427: a pr_footer value → { enabled, text? } (engine/run/pr-footer.js, where the run reads it too)
// #616: a pr_evidence value → on | text | off | null (engine/run/pr-footer.js, where the run reads it too)
const { parsePrEvidence, parsePrFooter } = require('../../engine/run/pr-footer');
/**
 * #425: the manifest's `merge_method` (how the PR/MR is merged: squash | merge | rebase), null when absent
 * or unknown. auto_merge without a method of its own follows it.
 * @param {*} v
 * @returns {string|null}
 */
function parseMergeMethod(v) {
  return AUTO_MERGE_METHODS.includes(v) ? v : null;
}

// #420: the content language's tag check and reader live in the engine layer (a run reads its worktree's); #612
// contentLanguage: the saved one, else the one the README and recent commits are written in
const {
  contentLanguage,
  languageTag,
  supportedLanguage,
} = require('../../engine/repository-language');
/**
 * #612: a repository's content language: its manifest's `language`, else the language of its README and recent
 * commits, else null.
 * @param {string|null|undefined} folder
 * @returns {string|null}
 */
const repositoryLanguage = (folder) => contentLanguage(folder);
const Language = require('@craftorio/shared/language');
/**
 * #420: the manifest's `language`, the repository's content language as written; null when absent, or
 * refused with an error naming language: not a string language tag, or a language Craftorio does not write in.
 * @param {object} doc
 * @param {string[]} errors
 * @returns {string|null}
 */
function parseLanguage(doc, errors) {
  if (doc.language == null) return null;
  const given = languageTag(doc.language);
  if (!given) {
    errors.push(`${MANIFEST_FILE}: language must be a BCP-47 language tag (e.g. en, pt-BR).`);
    return null;
  }
  if (supportedLanguage(given)) return given;
  errors.push(`${MANIFEST_FILE}: language ${given} is not one Craftorio writes in (${Language.LANGUAGES.map((l) => l.code).join(', ')}).`);
  return null;
}
const { validateTriggers } = require('../triggers');

// #46: a folder of the repository as a relative path with /, or null when it is outside it
function repoFolder(v) {
  const given = str(v)?.replace(/\\/g, '/');
  if (!given || given.startsWith('/') || /^[a-z]:/i.test(given)) return null;
  const folder = path.posix.normalize(given).replace(/\/$/, '');
  return folder.split('/').includes('..') ? null : folder;
}

// #308: a documents repository as written: a GitHub <owner>/<name>, a git URL or a file:// URL, without
// spaces nor shell characters; null when refused
const SHELL_CHARS = /[\s;|&$`<>'"\\(){}*?!]/;
function docsRepo(v) {
  const given = str(v);
  if (!given || SHELL_CHARS.test(given)) return null;
  if (isRepoSlug(given) || isGitUrl(given) || /^file:\/\/\/?\S+$/i.test(given)) return given;
  return null;
}

// #259 a documents folder: relative, `/`, no `..`, no `.git`, not absolute (Project Settings' and the manifest's)
function cleanDocsFolder(v) {
  const folder = String(v || '').trim().replace(/\\/g, '/').replace(/^\.\/+|\/+$/g, '');
  if (!folder || folder.startsWith('/') || /^[A-Za-z]:/.test(folder)) return null;
  const parts = folder.split('/');
  return parts.some((p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git') ? null : folder;
}

// #308: the optional `docs: { repo?, folder?, push? }`, where the project's documents live -> { repo, folder, push }
// or null (absent, or refused with an error naming docs). #652 `push: true`: the team's rule, every act of the
// Documents screen published at once for everybody (a person can still turn it off on their computer).
function parseDocs(doc, errors) {
  const d = doc.docs;
  if (d == null) return null;
  const shape = `${MANIFEST_FILE}: docs is { repo?: <owner>/<name> or a git URL, folder: <folder of that repository>, push?: true | false }`;
  if (typeof d !== 'object' || Array.isArray(d)) { errors.push(`${shape}.`); return null; }
  const folder = d.folder == null ? DOCS_FOLDER : cleanDocsFolder(repoFolder(d.folder));
  if (!folder) { errors.push(`${shape}: folder "${d.folder}" must be a relative folder inside the repository.`); return null; }
  const repo = d.repo == null ? null : docsRepo(d.repo);
  if (d.repo != null && !repo) { errors.push(`${shape}: repo "${d.repo}" is neither <owner>/<name> nor a git URL.`); return null; }
  if (d.push != null && typeof d.push !== 'boolean') errors.push(`${shape}: push "${d.push}" is neither true nor false.`);
  const push = d.push === true;
  // #580 `translation`: the language tag of the copy each document keeps (work-item.js docsTranslation); none by
  // default; a tag the documents flow does not keep a copy in is refused like any other value
  if (d.translation == null) return { repo, folder, push };
  const translation = languageTag(d.translation);
  if (!translation || Language.repositoryCode(translation) !== DOCS_TRANSLATION) {
    errors.push(`${MANIFEST_FILE}: docs.translation "${d.translation}" is not a language the documents keep a copy in (${DOCS_TRANSLATION}).`);
    return { repo, folder, push };
  }
  return { repo, folder, push, translation: DOCS_TRANSLATION };
}

// #46: one product -> { id, folder, tag_prefix, version_command, paths } or the reasons it is refused
function parseProduct(entry, i) {
  const at = `products[${i}]`;
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return { errors: [`${at}: a product is { id, folder, tag_prefix, version_command, paths?, changelog? }.`] };
  const errors = [];
  const id = str(entry.id);
  if (!id) errors.push(`${at}: a product needs an id.`);
  const folder = repoFolder(entry.folder ?? '.');
  if (!folder) errors.push(`${at}: the product's folder "${entry.folder}" must be a folder of the repository (a relative path).`);
  const command = str(entry.version_command);
  if (!command) errors.push(`${at}: a product needs a version_command (it writes the product's version and changelog).`);
  const prefix = str(entry.tag_prefix) ?? '';
  if (!/^[\w./@-]*$/.test(prefix) || /^[-./]|\.\.|\/\/|@\{/.test(prefix)) errors.push(`${at}: the product's tag_prefix "${prefix}" cannot start a git tag.`);
  const paths = entry.paths == null ? [] : [].concat(entry.paths).map(repoFolder);
  if (paths.includes(null)) errors.push(`${at}: the product's paths must be folders of the repository (relative paths).`);
  // #224: the files its release notes go to, the source first (default: its folder's CHANGELOG.md)
  const changelog = entry.changelog == null ? [path.posix.join(folder || '.', 'CHANGELOG.md')] : [].concat(entry.changelog).map(repoFolder);
  if (!changelog.length || changelog.includes(null)) errors.push(`${at}: the product's changelog must be files of the repository (relative paths, the source first).`);
  return { errors, product: { id, folder, tag_prefix: prefix, version_command: command, paths, changelog } };
}

// #46: the manifest's products, none when one of them has a problem (added to `errors`)
function parseProducts(doc, errors) {
  if (doc.products == null) return [];
  if (!Array.isArray(doc.products)) {
    errors.push('products must be a list of { id, folder, tag_prefix, version_command, paths?, changelog? }.');
    return [];
  }
  const list = [];
  for (const [i, entry] of doc.products.entries()) {
    const { errors: refused, product } = parseProduct(entry, i);
    errors.push(...refused);
    if (!product) continue;
    if (product.id && list.some((p) => p.id === product.id)) errors.push(`product "${product.id}" is declared twice.`);
    const same = list.find((p) => p.tag_prefix === product.tag_prefix);
    if (same) errors.push(`products "${same.id}" and "${product.id}" have the same tag_prefix "${product.tag_prefix}": their tags would be the same.`);
    list.push(product);
  }
  return errors.length ? [] : list;
}

// #568: the manifest's triggers, checked against its own workflows' names
function parseTriggers(doc, list) {
  const { triggers, problems, refused } = validateTriggers(doc.triggers, { workflows: list.map((w) => w.name).filter(Boolean) });
  return { triggers, triggerErrors: problems.map((p) => `${MANIFEST_FILE}: ${p}`), refusedTriggers: refused };
}

// #790, #791: the file of a listed workflow whose file has another name than the entry, or null: the
// listing and the default's resolution go by the file's name, so a default or a kind naming that entry
// would fall back to another workflow without a word
function otherFile(name, list) {
  const file = list.find((w) => w.name === name)?.file;
  return file && label(path.posix.basename(file)) !== label(name) ? file : null;
}
const otherFileError = (what, name, file) => `${MANIFEST_FILE}: ${what} names "${name}", whose file is ${file}: name the entry after its file.`;

// #790: the manifest's `default`, one of its workflows (`list`), else null with the error
function parseDefault(doc, list, errors) {
  const name = str(doc.default);
  if (doc.default == null) return null;
  if (name == null || !workflowNamed(list, name)) {
    const names = [...new Set([...list.map((w) => w.name).filter(Boolean), ...BUILTIN_WORKFLOWS])];
    const accepted = names.join(', ');
    errors.push(`${MANIFEST_FILE}: default "${String(doc.default)}" must be one of: ${accepted}.`);
    return null;
  }
  const file = otherFile(name, list);
  if (!file) return name;
  errors.push(otherFileError('default', name, file));
  return null;
}

// #791: the manifest's `kinds` → { <kind>: { name, inputs } }, an entry it cannot use left out with its error
function parseKinds(doc, list, errors, preferences) {
  const out = {};
  const kinds = doc.kinds;
  if (kinds == null) return out;
  if (typeof kinds !== 'object' || Array.isArray(kinds)) {
    errors.push(`${MANIFEST_FILE}: kinds must be a mapping of ${KIND_ENTRIES.join(' / ')} to { name, <inputs> }.`);
    return out;
  }
  for (const key of Object.keys(kinds).filter((k) => !KIND_ENTRIES.includes(k))) {
    errors.push(`${MANIFEST_FILE}: kinds.${key} is not a kind of the map (${KIND_ENTRIES.join(' / ')}).`);
  }
  for (const kind of KIND_ENTRIES) {
    const v = kinds[kind];
    if (v == null) continue;
    const given = typeof v === 'string' ? { name: v } : v;
    const name = given && typeof given === 'object' && !Array.isArray(given) ? str(given.name) : null;
    if (!name) { errors.push(`${MANIFEST_FILE}: kinds.${kind} needs a name (one of the manifest's workflows or a built-in one).`); continue; }
    if (!workflowNamed(list, name)) { errors.push(`${MANIFEST_FILE}: kinds.${kind} names "${name}", neither one of the manifest's workflows nor a built-in one.`); continue; }
    const file = otherFile(name, list);
    if (file) { errors.push(otherFileError(`kinds.${kind}`, name, file)); continue; }
    const { name: _n, ...inputs } = given;
    if (inputs.mode != null && !MODES.includes(inputs.mode)) {
      preferences.push(`${MANIFEST_FILE}: kinds.${kind}.mode must be one of ${MODES.join(', ')}.`);
      delete inputs.mode;
    }
    out[kind] = { name, inputs };
  }
  return out;
}

/** Import answers can survive an error that prevents workflow installation. */
function importInputsOf(kinds) {
  const inputs = [kinds.feature?.inputs, kinds.fix?.inputs];
  const mode = inputs.map((i) => i?.mode).find((v) => ['local', 'remote', 'fork'].includes(v));
  const test_order = inputs.map((i) => i?.test_order).find((v) => ['code_first', 'e2e_first'].includes(v));
  return { ...(mode ? { mode } : {}), ...(test_order ? { test_order } : {}) };
}

function workflowEntries(doc, errors) {
  const list = [];
  const seen = new Set();
  for (const [i, entry] of (doc.workflows || []).entries()) {
    const { errors: problems, workflow } = parseEntry(entry, i);
    errors.push(...problems.map((e) => `${MANIFEST_FILE}: ${e}`));
    if (!workflow) continue;
    if (workflow.name && seen.has(workflow.name)) errors.push(`${MANIFEST_FILE}: workflow "${workflow.name}" is declared twice.`);
    if (workflow.name) seen.add(workflow.name);
    list.push(workflow);
  }
  return list;
}

/**
 * #588: the manifest's `branches: { work, production }`, the project's two fixed branches (any names); null when
 * absent. A name git would not accept is left out with an error naming it; production alone is not a pair.
 * @param {object} doc
 * @param {string[]} errors
 * @returns {{ work: string, production: string }|null}
 */
function parseBranches(doc, errors) {
  const v = doc.branches;
  if (v == null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) {
    errors.push(`${MANIFEST_FILE}: branches must be a mapping { work, production }.`);
    return null;
  }
  const out = {};
  for (const key of ['work', 'production']) {
    const name = str(v[key]);
    if (!name) continue;
    if (validBranchName(name)) out[key] = name;
    else errors.push(`${MANIFEST_FILE}: branches.${key} "${name}" is not a branch name.`);
  }
  return out.work || out.production ? { work: out.work || null, production: out.production || null } : null;
}

// #775: a value the manifest gives that Craftorio does not take, said field by field so the import names it in the
// person's language: `<field> must be one of A, B`, `default "x" must be one of: A, B`, `kinds.<kind> names "x"…`
const ONE_OF = /^[^:]+: ([\w.]+)(?: "[^"]*")? must be one of:? (.+)\.$/;
const KIND_NAME = /^[^:]+: kinds\.(\w+) names "/;
const valueAt = (doc, field) => field.split('.').reduce((v, key) => (v && typeof v === 'object' ? v[key] : undefined), doc);
/**
 * #775: each problem of the manifest (`errors`, then `preferenceErrors`) → { text, field?, value?, allowed? }: field the
 * key it is about (`mode`, `kinds.feature.mode`, `default`, `kinds.fix`), value what the manifest says, allowed what
 * Craftorio takes there; a problem of another shape has its text only.
 * @param {any} doc @param {string[]} texts @param {string[]} workflows the names the manifest lists
 */
function problemsOf(doc, texts, workflows) {
  return texts.map((text) => {
    const oneOf = ONE_OF.exec(text);
    if (oneOf) return { text, field: oneOf[1], value: valueAt(doc, oneOf[1]) ?? null, allowed: oneOf[2].split(/,\s*/) };
    const kind = KIND_NAME.exec(text)?.[1];
    if (!kind) return { text };
    const given = doc?.kinds?.[kind];
    return { text, field: `kinds.${kind}`, value: typeof given === 'string' ? given : given?.name ?? null, allowed: [...new Set([...workflows, ...BUILTIN_WORKFLOWS])] };
  });
}

/**
 * Parses a manifest's text. A manifest with errors declares no workflows, default or kinds: the
 * project runs on the workspace's workflows as without one. Invalid import preferences are reported separately.
 * @returns {{ version: *, requires: string|null, workflows: object[], default: string|null, kinds: object, docs: { repo: string|null, folder: string, push?: boolean }|null, errors: string[], preferenceErrors: string[], problems: { text: string, field?: string, value?: any, allowed?: string[] }[], products: object[], productErrors: string[], auto_merge: object, autoMergeDeclared?: boolean, mode?: string, importInputs?: { mode?: string, test_order?: string }, pr_review: object, pr_footer: object, pr_evidence: 'on'|'text'|'off'|null, language: string|null, resolve_conflicts: boolean, branches?: { work: string|null, production: string|null } }}
 */
function parseManifest(text, opts = {}) {
  const out = parseManifestText(text, opts);
  // the problems found before the workflows were read (not YAML, not a mapping) are told by their text
  const texts = [...out.errors, ...out.preferenceErrors];
  return out.problems.length === texts.length ? out : { ...out, problems: texts.map((t) => out.problems.find((p) => p.text === t) || { text: t }) };
}

function parseManifestText(text, { appVersion } = {}) {
  const out = EMPTY();
  let doc;
  try { doc = yaml.load(String(text ?? '')); } catch (e) {
    out.errors.push(`${MANIFEST_FILE}: not valid YAML (${e.reason || e.message}).`);
    // #46: what it declares cannot be read: a release run stops rather than take it as no products
    if (/^products\s*:/m.test(String(text))) out.productErrors.push(...out.errors);
    return out;
  }
  if (doc == null) return out;
  if (typeof doc !== 'object' || Array.isArray(doc)) {
    out.errors.push(`${MANIFEST_FILE}: expected a mapping with version, requires and workflows.`);
    return out;
  }
  out.version = doc.version ?? null;
  out.requires = str(doc.requires);
  const problem = appVersion ? requiresProblem(appVersion, out.requires) : null;
  if (problem) out.errors.push(`${MANIFEST_FILE}: ${problem}`);
  out.products = parseProducts(doc, out.productErrors);
  out.productErrors = out.productErrors.map((e) => `${MANIFEST_FILE}: ${e}`);
  out.errors.push(...out.productErrors);
  out.docs = parseDocs(doc, out.errors);
  out.merge_method = parseMergeMethod(doc.merge_method);
  out.auto_merge = parseAutoMerge(doc.auto_merge, out.merge_method);
  Object.assign(out, importPreferences(doc, out.preferenceErrors));
  out.pr_review = parsePrReview(doc.pr_review);
  out.pr_footer = parsePrFooter(doc.pr_footer);
  out.pr_evidence = parsePrEvidence(doc.pr_evidence);
  out.language = parseLanguage(doc, out.errors);
  out.resolve_conflicts = doc.resolve_conflicts !== false; // #667: only `false` turns it off
  // #588: only when declared (a manifest without `branches:` reads as before)
  const branches = parseBranches(doc, out.errors);
  if (branches) out.branches = branches;
  // #613: only when declared
  if (doc.close_issues_at != null) {
    if (CLOSE_ISSUES_AT.includes(String(doc.close_issues_at))) out.close_issues_at = String(doc.close_issues_at);
    else out.errors.push(`${MANIFEST_FILE}: close_issues_at must be one of ${CLOSE_ISSUES_AT.join(', ')}.`);
  }
  if (doc.release_flow != null) {
    if (Object.hasOwn(FLOW_OF, String(doc.release_flow))) out.release_flow = String(doc.release_flow);
    else out.errors.push(`${MANIFEST_FILE}: release_flow must be one of ${Object.keys(FLOW_OF).join(', ')}.`);
  }
  if (doc.workflows != null && !Array.isArray(doc.workflows)) {
    out.errors.push(`${MANIFEST_FILE}: workflows must be a list of { name, file?, category? }.`);
    return { ...out, workflows: [] };
  }
  const list = workflowEntries(doc, out.errors);
  // #723: an invalid default leaves the workflows available so the owner can choose one on import.
  out.default = parseDefault(doc, list, out.preferenceErrors);
  out.kinds = parseKinds(doc, list, out.errors, out.preferenceErrors);
  const inputs = importInputsOf(out.kinds);
  if (Object.keys(inputs).length) out.importInputs = inputs;
  out.problems = problemsOf(doc, [...out.errors, ...out.preferenceErrors], list.map((w) => w.name).filter(Boolean));
  return out.errors.length ? { ...out, workflows: [], default: null, kinds: {} } : { ...out, workflows: list, ...parseTriggers(doc, list) };
}

/**
 * The manifest of a project's folder; none: no workflows, no default, no kinds and no error.
 * @param {string} projectDir
 * @param {{ appVersion?: string }} [opts]
 * @returns {ReturnType<typeof parseManifest>}
 */
function readManifest(projectDir, opts = {}) {
  let text;
  let from;
  for (const rel of projectFiles('project.yaml')) {
    try { text = fs.readFileSync(path.join(projectDir, ...rel.split('/')), 'utf8'); from = rel; break; } catch { /* the next one */ }
  }
  if (text == null) return EMPTY();
  const out = parseManifest(text, opts);
  if (from === MANIFEST_FILE) return out;
  // T2c: the old folder's file, named as it is in the messages
  const named = (list) => (list || []).map((e) => (e.startsWith(MANIFEST_FILE) ? from + e.slice(MANIFEST_FILE.length) : e));
  return { ...out, errors: named(out.errors), preferenceErrors: named(out.preferenceErrors), problems: out.problems.map((p) => ({ ...p, text: named([p.text])[0] })), productErrors: named(out.productErrors), ...(out.triggerErrors ? { triggerErrors: named(out.triggerErrors) } : {}) };
}

/**
 * #422: a project's auto_merge: its Project Settings' value (`autoMerge`, the owner's choice) when it has one,
 * else its repository manifest's; off when neither says.
 * @param {{ autoMerge?: object, folder?: string }|null|undefined} project
 */
function projectAutoMerge(project) {
  if (project?.autoMerge) return parseAutoMerge(project.autoMerge);
  return project?.folder ? readManifest(project.folder).auto_merge : parseAutoMerge(null);
}

/**
 * #421: a project's pr_review: its Project Settings' value (`prReview`, the owner's choice) when it has one, else its
 * repository manifest's; off when neither says.
 * @param {{ prReview?: object, folder?: string }|null|undefined} project
 */
function projectPrReview(project) {
  if (project?.prReview) return parsePrReview(project.prReview);
  return project?.folder ? readManifest(project.folder).pr_review : parsePrReview(null);
}

/**
 * #427: a project's pr_footer, from its repository manifest; on when it says nothing.
 * @param {{ folder?: string }|null|undefined} project
 */
function projectPrFooter(project) {
  return project?.folder ? readManifest(project.folder).pr_footer : parsePrFooter(null);
}

/**
 * #667: whether a project's runs bring the base into their own PR/MR in conflict: its Project Settings' value
 * (`resolveConflicts`, once #436's section sets it) when it has one, else its repository manifest's; on when neither says.
 * @param {{ resolveConflicts?: boolean, folder?: string }|null|undefined} project
 */
function projectResolveConflicts(project) {
  if (typeof project?.resolveConflicts === 'boolean') return project.resolveConflicts;
  return project?.folder ? readManifest(project.folder).resolve_conflicts !== false : true;
}

/**
 * #616: a project's pr_evidence, from its repository manifest; null when it says nothing (the default by visibility).
 * @param {{ folder?: string }|null|undefined} project
 */
function projectPrEvidence(project) {
  return project?.folder ? readManifest(project.folder).pr_evidence : null;
}

/**
 * #420: the settings with the repository's language as `language.repository` (what Language.issuesLanguage
 * and languageLine follow); the same settings when the repository sets none.
 * @param {object|null|undefined} settings
 * @param {string|null|undefined} folder
 * @returns {Record<string, any>|null|undefined}
 */
function withRepositoryLanguage(settings, folder) {
  const repository = repositoryLanguage(folder);
  return repository ? { ...(settings || {}), language: { ...(settings?.language || {}), repository } } : settings;
}

module.exports = {
  BUNDLED_CATEGORIES,
  CATEGORIES,
  cleanDocsFolder,
  LEGACY_MANIFEST_FILE,
  MANIFEST_FILE,
  parseAutoMerge,
  parseManifest,
  parsePrFooter,
  parsePrReview,
  PR_REVIEW_DEFAULTS,
  projectAutoMerge,
  projectDirOf,
  projectPrEvidence,
  projectPrFooter,
  projectPrReview,
  projectResolveConflicts,
  readManifest,
  repositoryLanguage,
  requiresProblem,
  satisfies,
  withRepositoryLanguage,
};
