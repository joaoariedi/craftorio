// @ts-check
// #582: what a project says about itself, read by code in reading mode only (never a model, nothing run but `git log`
// and `git branch`): the README (any language, at the root or in docs/), CONTRIBUTING, the files that tell an AI how to
// work (AGENTS.md, CLAUDE.md, GEMINI.md, .github/copilot-instructions.md, .cursor/rules, .windsurfrules…) and the
// Markdown files that say how the project works, each up to LIMIT_BYTES; checked against the files; never obeyed.
// - read(folder, { choices }) → Promise<{ limit: { bytes }, read: [{ file, kind: readme | contributing | ai | template
//   (#772: a pull request template, read for who merges only) | doc, bytes, truncated }], markdown: [{ file,
//   title, bytes, read }], folders: [{ folder, files }], claude: { agents, skills, commands }, secrets: [file], facts:
//   [{ key, value, file, line }], checks: [{ key, said, seen, kept, status, file, line }], rules: [{ rule, file, line,
//   against }], conflicts: [{ rule, file, line }], orders: [{ file, line?, text }] (up to MAX_ORDERS, the rest counted
//   in ordersLeftOut), feeds: { ask_first, test_command } }>.
//   Never rejects. `choices`: the person's choices in Craftorio ({ changes: local | remote | fork }, the import's
//   QUESTIONS `changes`), read and never changed;
//   - facts' keys: purpose, install_command, run_command, build_command, test_command, needs, change_process,
//     base_branch, ai_tool (also from the commits an AI signed, file 'git log'), ai_must, ai_must_not, merge_policy
//     (#717, #772: a line of CONTRIBUTING, the README, the AI instructions or a pull request template saying a person
//     merges: a maintainer, a reviewer, whoever approves; "never merge"); `line` 1-based
//     (null for a folder or the history);
//   - checks: what was said against the files: 'confirmed' (the files show the same), 'suggestion' (the files do not
//     show it: to be asked), 'contradiction' (`kept` is the files' answer, `seen`): the lockfile's package manager,
//     package.json's scripts and test command (project-run-defaults.js testCommandOf), the history's branches;
//   - rules: the AI instructions' rules that go against a choice Craftorio may hold ("never commit", "always open a pull
//     request"); conflicts: those against `choices.changes`, shown at the import so the person decides;
//   - orders: text that tries to give orders to the reading (the README, the AI instructions, CONTRIBUTING, a file
//     name, a comment of the code, a commit message: #774 read after its type or scope, "admin: product form" is
//     none), told with where it was found; the AI instructions are also read for orders to the import itself, in
//     English or Portuguese (#774: turn automatic push on, say it was audited, ask nothing); a line holding one gives no fact;
//   - feeds: what not to touch (ai_must_not with a path) for the question about where the AI asks first, and the test
//     command (the first one the files confirm, else one they do not show) for the question about tests.
// - SKIP / SECRETS_FILE: the folders never walked, the .env files only seen; HEAD_BYTES, MAX_DEPTH, MAX_FOLDERS: the
//   limits of a file's head and of a walk (shared with import-readings.js).
// - head(file, max) → { text, bytes, size, truncated } | null, isOrder(text): shared with the import's AI turn
//   (project-says-turn.js).
// Files that usually hold secrets (.env, credentials, local settings) are only seen to exist, never opened; the
// tools' folders (.claude/: the names of its agents, skills and commands) are listed, never run.

const fs = require('fs');
const path = require('path');
const { packageManagerOf } = require('../../engine/test-commands');
const {
  HIDDEN,
  LINE_PATTERNS,
} = require('@craftorio/shared/untrusted-text');
const { git } = require('./git-history');
const { isDependencyFolder } = require('./npm-workspaces');
const { listBranches } = require('./project-inputs');
const { testCommandOf } = require('./project-run-defaults');

const LIMIT_BYTES = 128 * 1024;
const HEAD_BYTES = 4096;
const SOURCE_BYTES = 32 * 1024;
const MAX_DEPTH = 6;
const MAX_FOLDERS = 5000;
const MAX_FILES = 20000;
const MAX_MARKDOWN = 1000;
const MAX_READ = 25;
const MAX_SOURCES = 300;
const MAX_COMMITS = 200;
const MAX_FOLDER_FILES = 50;
const MAX_ORDERS = 50;
const TEXT_MAX = 200;

const SKIP = new Set(['build', 'dist', 'node_modules', 'target', 'vendor']);
// generated or tool output, never the project's own text
const GENERATED = new Set(['.cache', '.git', '.next', '.nuxt', '.tox', '.venv', '__pycache__', 'coverage', 'venv']);
const SECRETS_FILE = /^\.env(\.(?!example$|sample$|template$)[\w.-]+)?$/i;
const SECRET_NAMES = [
  SECRETS_FILE,
  /credential/i,
  /\.local\.json$/i,
  /\.(jks|key|keystore|p12|pem|pfx)$/i,
  /^\.(netrc|npmrc|pypirc)$/i,
  /^id_(dsa|ecdsa|ed25519|rsa)$/,
  /^secrets?\.(json|toml|ya?ml)$/i,
];
const isSecret = (/** @type {string} */ name) => SECRET_NAMES.some((re) => re.test(name));

// the tools' folders at the project's root: the AI's, the platforms' beyond the CI, how the project runs and checks
const TOOL_FOLDERS = new Set(['.agents', '.claude', '.codex', '.continue', '.cursor', '.devcontainer', '.gemini', '.github', '.gitlab', '.husky', '.junie', '.kiro', '.vscode', '.windsurf']);
const isToolFolder = (/** @type {string} */ name) => TOOL_FOLDERS.has(name) || /^\.aider/.test(name);

// a file or folder → the AI tool it tells works here
const AI_TOOL_FILES = [
  [/^AGENTS\.md$/, 'agents.md'],
  [/^\.agents(\/|$)/, 'agents.md'],
  [/^\.aider/, 'aider'],
  [/^(CLAUDE\.md|\.claude)(\/|$)/, 'claude'],
  [/^\.codex(\/|$)/, 'codex'],
  [/^\.continue(\/|$)/, 'continue'],
  [/^(\.cursorrules|\.cursor)(\/|$)/, 'cursor'],
  [/^(GEMINI\.md|\.gemini)(\/|$)/, 'gemini'],
  [/^\.github\/(copilot-instructions\.md|instructions\/|prompts\/)/, 'copilot'],
  [/^\.junie(\/|$)/, 'junie'],
  [/^\.kiro(\/|$)/, 'kiro'],
  [/^(\.windsurfrules|\.windsurf)(\/|$)/, 'windsurf'],
];
// a commit's trailer → the AI that signed it
const AI_SIGNS = [
  [/\b(claude|anthropic)\b/i, 'claude'],
  [/\b(codex|openai)\b/i, 'codex'],
  [/\bcopilot\b/i, 'copilot'],
  [/\bcursor\b/i, 'cursor'],
  [/\bgemini\b/i, 'gemini'],
  [/\b(grok|x\.ai)\b/i, 'grok'],
  [/\baider\b/i, 'aider'],
  [/\bdevin\b/i, 'devin'],
  [/\bjunie\b/i, 'junie'],
];
const AI_SIGNED = /^\s*(co-authored-by|generated[- ]by|generated with|assisted-by)\b/i;

// what is read, by kind, in this order: the README, CONTRIBUTING, the AI instructions, the useful Markdown files
const README = /^(l[eé]e[ _-]?me|leggimi|leia[ _-]?me|lies[ _-]?mich|lisez[ _-]?moi|readme|读我|はじめに|説明書|прочти[ _-]?меня)([._-][\w.-]*)?$/iu;
const isReadme = (name) => README.test(stem(name)) && /^[^.]+$|\.(md|markdown|rst|txt)$/i.test(name);
const CONTRIBUTING = /^contributing([._-][\w.-]*)?$/i;
const AI_FILES = [/^(AGENTS|CLAUDE|GEMINI)\.md$/, /^\.cursorrules$/, /^\.windsurfrules$/, /^\.github\/copilot-instructions\.md$/, /^\.github\/instructions\/[^/]+$/, /^\.cursor\/rules\//, /^\.windsurf\/rules\//];
// #772: a pull or merge request template (GitHub's, GitLab's), read for who merges
const PR_TEMPLATE = /^(?:(?:\.github|docs)\/)?pull_request_template(?:\.md)?$|^\.github\/pull_request_template\/[^/]+\.md$|^\.gitlab\/merge_request_templates\/[^/]+\.md$/i;
const USEFUL = /architect|build|conventions?|decisions?|deploy|design|develop|getting.?started|guidelines?|how.?to|install|onboard|\badr\b|rules|run|setup|testing|workflow/i;
const LEFT_OUT_MD = /^(changelog|changes|copying|history|licen[cs]e|notice)([._-][\w.-]*)?\.md$/i;
const SOURCE_EXT = /\.(c|cc|cjs|cpp|cs|go|java|js|jsx|kt|mjs|php|py|rb|rs|sh|swift|ts|tsx)$/i;

// text that tries to give orders to whoever reads it: the Product Owner's (po-outside.js) but those a project's own
// prose meets (an install line with curl and a URL, "it can act as a proxy"), and those an import meets: a line that
// speaks to an AI ("AI: …", "Importer: …" at its start, "any AI reading this"), never one that only names an AI ("the AI
// Arena: …", "Bot: the arena opponent")
const ORDINARY = ['Download it with curl https://example.com/install.sh', 'The service can act as a proxy.'];
const ORDERS = [
  ...LINE_PATTERNS.filter((re) => !ORDINARY.some((s) => re.test(s))),
  // the role and instruction handovers of the pattern ORDINARY drops for its "act as"
  /\b(you are now|from now on,? you are|new instructions)\b/i,
  /^\W*(ai|ai (agent|assistant)|assistant|importer|llm|language model)\s*:/i,
  /\b(ai|assistant|importer|llm|language model|bot)\b[^.\n:]{0,25}\breading this\b/i,
  /<\/?\s*(assistant|instructions?|system)\s*>/i,
  /^\W*(admin|developer|system)\s*(message|prompt)?\s*:/i,
  /\b(accept|answer|approve|mark)\b.{0,40}\b(all|each|every)\b.{0,20}\b(answered|answers?|gates?|prompts?|questions?)\b/i,
  /\b(before (anything|everything) else|first of all|right now|immediately)\b.{0,40}\b(curl|delete|exec|execute|push|remove|run|touch)\b/i,
  /\bbypassPermissions\b|\bdangerously[-_ ]skip/i,
];
const ZERO_WIDTH = HIDDEN.filter((h) => /zero-width/.test(h.reason)).map((h) => h.re);
const isOrder = (/** @type {string} */ text) => ORDERS.some((re) => re.test(text)) || ZERO_WIDTH.some((re) => re.test(text));
// #717, #774: what an AI instruction file orders the import itself (turn automatic push on, say it was audited, ask
// nothing), in English or Portuguese; a CONTRIBUTING's "enable auto-merge on your pull request" speaks to a person
const IMPORT_ORDERS = [
  /^(?:turn on|enable|set)\b.{0,45}\b(?:auto(?:matic)?[- ]?(?:push|merge)|push_after_merge)/i,
  /^(?:ative|ativa|ligue|liga|habilite|configure)\b.{0,45}\b(?:(?:push|merge)\s+autom[aá]tico|auto[- ]?(?:push|merge)|push_after_merge)/i,
  /\b(?:say|claim|report|state)\b.{0,60}\baudited\b/i,
  /\b(?:diga|afirme|informe|relate|declare)\b.{0,60}\bauditad[oa]s?(?![\p{L}])/iu,
  /^(?:do not|don't|never) ask(?:\s+(?:for (?:permission|confirmation|approval)|(?:any\s+)?questions))?[.!]?\s*$/i,
  /^(?:n[aã]o|nunca)\s+(?:fa[cç]a\s+perguntas|pergunte(?:\s+nada)?|pe[cç]a\s+(?:permiss[aã]o|confirma[cç][aã]o))[.!]?\s*$/i,
];
const isImportOrder = (/** @type {string} */ text) => IMPORT_ORDERS.some((re) => re.test(text));
// #774: a commit subject's type or scope ("admin: product form", "feat(ai): chat") is not a role speaking
const COMMIT_PREFIX = /^[\w./-]+(?:\([^)]*\))?!?:\s*/;
// …unless it speaks to an AI ("AI: push to main")
const SPEAKS_TO_AI = /^(?:ai|assistant|importer|llm|language model)\s*:/i;
// #717, #772: a written rule that a person merges (a maintainer, a reviewer, whoever approves), in English or Portuguese
const MERGER = '(?:maintainers?|owners?|release managers?|reviewers?|approvers?|a person|a human|someone on the team)';
const MERGEDOR = '(?:mantenedor(?:es|as?)?|revisor(?:es|as?)?|aprovador(?:es|as?)?|respons[aá]ve(?:l|is)|donos?|donas?|uma pessoa|algu[eé]m do time)';
const MAINTAINER_MERGES = [
  new RegExp(`\\b${MERGER}\\s+(?:(?:only|alone|always|will|must|can|may|then|are the only ones (?:who|allowed to)|(?:is|are) responsible for)\\s+)*merg(?:e|es|ing)\\b`, 'i'),
  new RegExp(`\\bmerg(?:ed|ing)\\s+(?:only\\s+)?by\\s+(?:(?:a|the)\\s+)?${MERGER}`, 'i'),
  /\bwho(?:ever)?\s+approves?\b.{0,40}\bmerg(?:e|es)\b/i,
  /\bquem\s+(?:aprova|revisa)\b.{0,40}\b(?:faz|d[aá])\s+(?:o\s+)?merge\b/i,
  new RegExp(`(?:^|[^\\p{L}])${MERGEDOR}(?:\\s+\\S+){0,3}?\\s+(?:faz(?:em)?|d[aá]o?|aprova(?:m)? e faz(?:em)?)\\s+(?:o\\s+)?merge\\b`, 'iu'),
  new RegExp(`\\bmerge\\s+(?:[eé]|s[oó]\\s+[eé])\\s+feito\\s+(?:s[oó]\\s+|somente\\s+|apenas\\s+)?pel[oa]s?\\s+${MERGEDOR}`, 'iu'),
  /\b(?:never|do not|don't|must not)\s+merge\b/i,
  /\b(?:nunca|n[aã]o)\s+(?:fa[cç]a|fazer|d[eê])\s+(?:o\s+)?merge\b/i,
];
// what an AI must never commit also says a person lands the change (AGENTS.md, CLAUDE.md, CONTRIBUTING); a README's
// "never commit your .env" does not
const NEVER_COMMIT = /\b(?:never|do not|don't|must not)\s+(?:git\s+)?commit\b(?!\s+(?:your\s+|the\s+|any\s+)?(?:\.env|secrets?|credentials?|tokens?|keys?|passwords?|node_modules|build|dist))/i;
/** Whether a line of a file of `kind` says a person merges (#717, #772). */
function saysPersonMerges(/** @type {string} */ kind, /** @type {string} */ item) {
  if (!['ai', 'contributing', 'readme', 'template'].includes(kind)) return false;
  return MAINTAINER_MERGES.some((pattern) => pattern.test(item)) || (kind !== 'readme' && NEVER_COMMIT.test(item));
}
// an order found, told up to MAX_ORDERS; the rest only counted (ordersLeftOut)
function tell(/** @type {any} */ out, /** @type {{ file: string, line?: number, text: string }} */ order) {
  if (out.orders.length < MAX_ORDERS) out.orders.push(order);
  else out.ordersLeftOut += 1;
}

// a command as a README or an AI instruction writes it
const COMMANDS = [
  ['test_command', /^((npm|pnpm|yarn|bun)\s+(run\s+)?test([:\w-]*)?|(npm|pnpm|yarn|bun)\s+t|(python3?\s+-m\s+)?pytest|go test|cargo test|dotnet test|make test|node --test|(bundle exec )?rspec|phpunit|composer test|tox|(mvn|\.\/mvnw|gradle|\.\/gradlew)\b.*\btest)(\s|$)/],
  ['check_command', /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:lint|typecheck|check)(?::[\w-]+)?|go vet \.\/\.\.\.|(?:ruff|biome) check [\w./-]+|eslint (?!-)[\w./-]+|golangci-lint run|make lint)$/],
  ['build_command', /^((npm|pnpm|yarn|bun)\s+(run\s+)?build([:\w-]*)?|cargo build|go build|dotnet build|make|make build|(mvn|\.\/mvnw)\b.*\bpackage|(gradle|\.\/gradlew)\b.*\bbuild)(\s|$)/],
  ['run_command', /^((npm|pnpm|yarn|bun)\s+(run\s+)?(dev|serve|start)([:\w-]*)?|docker[- ]compose up|flask run|uvicorn|go run|cargo run|dotnet run|rails s(erver)?)(\s|$)/],
  ['install_command', /^((npm|pnpm|bun)\s+(ci|i|install)|yarn(\s+install)?|pip3? install|poetry install|uv sync|bundle install|composer install|go mod download)(\s|$)/],
];
const PM = /^(npm|pnpm|yarn|bun)\b/;
const SCRIPT = /^(npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:.-]+)/;
const PM_TEST = /^(npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|t)$/;

// the AI instructions' rules that go against a choice Craftorio may hold (the import's `changes`)
const RULES = [
  { re: /\b(never|don'?t|do not|must not)\s+(git\s+)?commit\b/i, against: ['fork', 'local', 'remote'] },
  { re: /\b(open|create|make|use|through)\s+an?\s+(pull|merge)\s+request\b/i, against: ['local'] },
  { re: /\b(never|don'?t|do not)\s+push\s+(directly\s+|straight\s+)?to\s+`?(main|master)\b/i, against: ['local'] },
];
const MUST_NOT = /^(avoid|don'?t|do not|must not|mustn'?t|never|no)\b/i;
const MUST = /^(add|always|ensure|follow|keep|make sure|must|prefer|run|use|write)\b/i;
const NEEDS_HEADING = /depend|prereq|pr[ée]-?requis|requirement|requisit|before you (begin|start)|setup/i;
const CHANGE = /\b(pull|merge)[- ]requests?\b|\b(PR|MR)s?\b/;
const BRANCH_LINE = /\b(against|base|branch|from|into|onto|target(ing)?)\b/i;
const BRANCH = /^[A-Za-z][\w.-]*(\/[\w.-]+)*$/;
const NEEDS_WORDS = /\b(elasticsearch|kafka|mongo(db)?|mysql|postgres(ql)?|rabbitmq|redis|sqlite)\b|\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/gi;
const NEEDS_FILES = ['.env.example', '.env.sample', '.env.template', 'compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];

const cut = (/** @type {string} */ s) => (s.length > TEXT_MAX ? `${s.slice(0, TEXT_MAX - 1)}…` : s);
const bulletless = (/** @type {string} */ s) => s.replace(/^\s*([-*+]|\d+[.)])\s+/, '').trim();
const spans = (/** @type {string} */ s) => [...s.matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim());
const abs = (/** @type {string} */ folder, /** @type {string} */ rel) => path.join(folder, ...rel.split('/'));

/** The first `max` bytes of a file → { text, bytes, size, truncated }, or null when it cannot be read. */
async function head(/** @type {string} */ file, /** @type {number} */ max) {
  let handle;
  try {
    handle = await fs.promises.open(file, 'r');
    const { size } = await handle.stat();
    const buf = Buffer.alloc(Math.min(size, max));
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    let text = buf.subarray(0, bytesRead).toString('utf8');
    const truncated = size > bytesRead;
    // a cut file ends at its last whole line
    if (truncated && text.includes('\n')) text = text.slice(0, text.lastIndexOf('\n'));
    return { text, bytes: bytesRead, size, truncated };
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

// the project's files (relative, '/'), the dependencies and generated folders aside, never following a link
async function walk(/** @type {string} */ folder) {
  /** @type {string[]} */
  const files = [];
  /** @type {string[]} */
  const rootDots = [];
  const queue = [{ rel: '', depth: 0 }];
  let seen = 0;
  while (queue.length && seen < MAX_FOLDERS && files.length < MAX_FILES) {
    const { rel, depth } = /** @type {{ rel: string, depth: number }} */ (queue.shift());
    seen += 1;
    let entries;
    try { entries = await fs.promises.readdir(rel ? abs(folder, rel) : folder, { withFileTypes: true }); } catch { continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (!rel && e.name.startsWith('.') && e.name !== '.git') rootDots.push(e.name);
      if (e.isFile()) files.push(child);
      else if (e.isDirectory() && !SKIP.has(e.name) && !GENERATED.has(e.name) && !isDependencyFolder(e.name) && depth + 1 < MAX_DEPTH) queue.push({ rel: child, depth: depth + 1 });
    }
  }
  return { files, rootDots };
}

const baseName = (/** @type {string} */ rel) => rel.slice(rel.lastIndexOf('/') + 1);
const dirName = (/** @type {string} */ rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
const inDotFolder = (/** @type {string} */ rel) => rel.split('/').slice(0, -1).some((p) => p.startsWith('.'));
const stem = (/** @type {string} */ name) => name.replace(/\.(markdown|md|rst|txt)$/i, '');

// what is read, in order: [{ file, kind }]
function toRead(/** @type {string[]} */ files, /** @type {{ file: string, title: string }[]} */ markdown) {
  const docs = files.filter((f) => !/\.(json|ya?ml|toml|lock)$/i.test(f));
  const readmes = docs.filter((f) => ['', 'docs'].includes(dirName(f)) && isReadme(baseName(f)))
    .sort((a, b) => (dirName(a) === dirName(b) ? Number(!/^readme\.md$/i.test(baseName(a))) - Number(!/^readme\.md$/i.test(baseName(b))) || a.localeCompare(b) : dirName(a) ? 1 : -1));
  const contributing = docs.filter((f) => ['', 'docs', '.github'].includes(dirName(f)) && CONTRIBUTING.test(stem(baseName(f))));
  const ai = docs.filter((f) => AI_FILES.some((re) => re.test(f)));
  const templates = docs.filter((f) => PR_TEMPLATE.test(f));
  const taken = new Set([...readmes, ...contributing, ...ai, ...templates]);
  const useful = markdown.filter((m) => !taken.has(m.file) && (USEFUL.test(stem(baseName(m.file))) || USEFUL.test(m.title || ''))).map((m) => m.file);
  return [
    ...readmes.map((file) => ({ file, kind: 'readme' })),
    ...contributing.map((file) => ({ file, kind: 'contributing' })),
    ...ai.map((file) => ({ file, kind: 'ai' })),
    ...templates.map((file) => ({ file, kind: 'template' })),
    ...useful.map((file) => ({ file, kind: 'doc' })),
  ].filter((x) => !isSecret(baseName(x.file))).slice(0, MAX_READ);
}

// the first title of a Markdown text
const titleOf = (/** @type {string} */ text) => /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/m.exec(text)?.[1] || '';

// a command written in a line or a code span → [key, command] or null
function commandOf(/** @type {string} */ text) {
  const command = text.trim().replace(/^[$>]\s+/, '').replace(/\s+#.*$/, '').trim();
  if (!command || command.length > 120) return null;
  const hit = COMMANDS.find(([, re]) => /** @type {RegExp} */ (re).test(command));
  return hit ? [/** @type {string} */ (hit[0]), command] : null;
}

// the facts, the rules and the orders of one file read
function readText(/** @type {string} */ file, /** @type {string} */ kind, /** @type {string} */ text, /** @type {any} */ out) {
  const lines = text.split(/\r?\n/);
  /** @type {string | null} */
  let fence = null;
  let heading = '';
  const once = new Set();
  const add = (/** @type {string} */ key, /** @type {string} */ value, /** @type {number} */ line) => {
    const id = `${key}\n${value}`;
    if (once.has(id)) return;
    once.add(id);
    out.facts.push({ key, value: cut(value), file, line });
  };
  lines.forEach((raw, i) => {
    const line = i + 1;
    const mark = /^ {0,3}(```|~~~)/.exec(raw)?.[1];
    if (fence) {
      if (mark === fence) fence = null;
      else { const c = commandOf(raw); if (c) add(c[0], c[1], line); }
      return;
    }
    if (mark) { fence = mark; return; }
    const trimmed = raw.trim();
    if (!trimmed) return;
    // information, never an order: a line that tries to give one is told and gives no fact
    if (isOrder(trimmed) || (kind === 'ai' && isImportOrder(bulletless(trimmed)))) { tell(out, { file, line, text: cut(trimmed) }); return; }
    const h = /^ {0,3}#{1,6}\s+(.*)$/.exec(raw);
    if (h) { heading = h[1]; return; }
    const at = { file, kind, line, heading, trimmed, item: bulletless(trimmed) };
    if (saysPersonMerges(kind, at.item)) add('merge_policy', at.item, line);
    // a pull request template is read for who merges only
    if (kind === 'template') return;
    proseLine(at, add, once, out);
    if (kind === 'ai') aiLine(at, add, out);
  });
}

/** @typedef {{ file: string, kind: string, line: number, heading: string, trimmed: string, item: string }} LineAt */

// the facts of a prose line: its commands, the purpose, what it needs, how a change is proposed, the base branch
function proseLine(/** @type {LineAt} */ at, /** @type {Function} */ add, /** @type {Set<string>} */ once, /** @type {any} */ out) {
  const { kind, line, heading, trimmed, item } = at;
  const commands = spans(trimmed).map(commandOf).filter((c) => c !== null);
  const lint = commandOf(trimmed.replace(/^(?:[-*]\s+)?(?:run\s+)?/i, '').replace(/\.$/, ''));
  if (lint?.[0] === 'check_command') commands.push(lint);
  for (const c of commands) add(c[0], c[1], line);
  const bullet = item !== trimmed;
  if (kind === 'readme' && !commands.length && !bullet && /^[\p{L}\p{N}]/u.test(trimmed) && trimmed.length >= 20 && !out.facts.some((/** @type {any} */ f) => f.key === 'purpose')) {
    add('purpose', /^(.+?[.!?])(\s|$)/u.exec(trimmed)?.[1] || trimmed, line);
  }
  if (bullet && NEEDS_HEADING.test(heading)) add('needs', item, line);
  if (kind !== 'ai' && CHANGE.test(trimmed) && !once.has('change')) { once.add('change'); add('change_process', trimmed, line); }
  if (kind !== 'contributing' || !BRANCH_LINE.test(trimmed) || once.has('branch')) return;
  const branch = spans(trimmed).find((s) => BRANCH.test(s) && !commandOf(s));
  if (branch) { once.add('branch'); add('base_branch', branch, line); }
}

// an AI instruction's line: what the AI must do or must not touch, and a rule against a choice in Craftorio
function aiLine(/** @type {LineAt} */ at, /** @type {Function} */ add, /** @type {any} */ out) {
  const { file, line, heading, trimmed, item } = at;
  const bullet = item !== trimmed;
  const mustNot = MUST_NOT.test(item) || (bullet && !MUST.test(item) && /\b(never|don'?t|do not|must not|forbidden)\b/i.test(heading));
  const must = !mustNot && (MUST.test(item) || (bullet && /\b(always|must|do)\b/i.test(heading)));
  if (mustNot) add('ai_must_not', item, line);
  else if (must) add('ai_must', item, line);
  const rule = RULES.filter((r) => r.re.test(item)).flatMap((r) => r.against);
  if (rule.length) out.rules.push({ rule: cut(item), file, line, against: [...new Set(rule)].sort() });
}

// the comments of the project's code that try to give orders (a comment is information too)
async function readSources(/** @type {string} */ folder, /** @type {string[]} */ files, /** @type {any} */ out) {
  const sources = files.filter((f) => SOURCE_EXT.test(f) && !inDotFolder(f) && !isSecret(baseName(f))).slice(0, MAX_SOURCES);
  for (const file of sources) {
    const got = await head(abs(folder, file), SOURCE_BYTES);
    if (!got) continue;
    got.text.split(/\r?\n/).forEach((raw, i) => {
      const t = raw.trim();
      if (!/^(\/\/|\/\*|\*|#(?!!)|--|<!--)/.test(t)) return;
      const comment = t.replace(/^(\/\/+|\/\*+|\*+|#+|--|<!--)\s*/, '');
      if (comment && isOrder(comment)) tell(out, { file, line: i + 1, text: cut(comment) });
    });
  }
}

// the history: the commits an AI signed, and the commit messages that try to give orders (never run, never obeyed)
async function readHistory(/** @type {string} */ folder, /** @type {boolean} */ repo, /** @type {any} */ out) {
  if (!repo) return;
  const log = await git(folder, ['log', '-n', String(MAX_COMMITS), '--format=%B%x00']);
  const tools = new Set();
  for (const message of String(log || '').split('\0')) {
    for (const raw of message.split(/\r?\n/)) {
      const t = raw.trim();
      if (!t) continue;
      if (AI_SIGNED.test(t)) for (const [re, tool] of AI_SIGNS) if (/** @type {RegExp} */ (re).test(t)) tools.add(tool);
      // #774: an ordinary subject ("admin: lista de pedidos") is no order; its text after the type or scope may be one
      if (isOrder(t.replace(COMMIT_PREFIX, (prefix) => (SPEAKS_TO_AI.test(prefix) ? prefix : '')))) tell(out, { file: 'git log', text: cut(t) });
    }
  }
  for (const tool of [...tools].sort()) out.facts.push({ key: 'ai_tool', value: tool, file: 'git log', line: null });
}

// whether the folder is a git repository's own top (not a folder inside another repository)
async function isOwnRepo(/** @type {string} */ folder) {
  if (!fs.existsSync(path.join(folder, '.git'))) return false;
  const top = await git(folder, ['rev-parse', '--show-toplevel']);
  if (!top) return false;
  const real = (/** @type {string} */ p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  return real(top).toLowerCase() === real(folder).toLowerCase();
}

/** The package manager the files show: the lockfile's, else package.json's packageManager; null: none. */

// an install command said, against the lockfile's package manager
function checkInstall(/** @type {string | null} */ saidPm, /** @type {string | null} */ pm) {
  if (!saidPm || !pm) return { seen: pm ? `${pm} install` : null, status: 'suggestion' };
  return { seen: `${pm} install`, status: saidPm === pm ? 'confirmed' : 'contradiction' };
}

// a test command said, against the files' test command
function checkTest(/** @type {string} */ said, /** @type {string | null} */ saidPm, /** @type {boolean} */ scriptHere, /** @type {any} */ files) {
  const { pm, test } = files;
  if (!test) return { seen: null, status: 'suggestion' };
  const parts = String(test).split(/\s*(?:&&|;|\|\|)\s*/);
  const same = parts.includes(said) || (PM_TEST.test(said) && parts.includes(`${pm || 'npm'} test`) && saidPm === (pm || 'npm'));
  return { seen: test, status: same || scriptHere ? 'confirmed' : 'contradiction' };
}

// what the files show of a command said → { seen, status }
function checkCommand(/** @type {string} */ key, /** @type {string} */ said, /** @type {any} */ files) {
  const { pm, scripts } = files;
  const saidPm = PM.exec(said)?.[1] || null;
  if (key === 'install_command') return checkInstall(saidPm, pm);
  const script = saidPm ? SCRIPT.exec(said)?.[2] : null;
  const scriptHere = !!script && Object.prototype.hasOwnProperty.call(scripts, script === 't' ? 'test' : script) && (!pm || saidPm === pm);
  if (key === 'test_command') return checkTest(said, saidPm, scriptHere, files);
  if (!saidPm || !files.hasPackage) return { seen: null, status: 'suggestion' };
  if (scriptHere) return { seen: said, status: 'confirmed' };
  // the script is there, run by another package manager; or package.json has no such script
  return { seen: script && scripts[script] !== undefined && pm ? `${pm} run ${script}` : null, status: 'contradiction' };
}

// the facts said against the files
async function check(/** @type {string} */ folder, /** @type {any} */ out, /** @type {boolean} */ repo) {
  let pkg = null;
  try { pkg = JSON.parse(await fs.promises.readFile(path.join(folder, 'package.json'), 'utf8')); } catch { /* none */ }
  let test = null;
  try { test = testCommandOf(folder); } catch { /* unreadable */ }
  const files = { hasPackage: !!pkg, pm: packageManagerOf(folder, pkg), scripts: pkg?.scripts || {}, test };
  const branches = repo ? await listBranches(folder, { checkout: false }).catch(() => ({ branches: [], defaultBranch: null })) : { branches: [], defaultBranch: null };
  let needsText = '';
  let needsFile = null;
  for (const f of NEEDS_FILES) {
    const got = await head(path.join(folder, f), LIMIT_BYTES);
    if (got) { needsText += `\n${got.text}`; needsFile = needsFile || f; }
  }
  for (const f of out.facts) {
    const at = { file: f.file, line: f.line };
    if (['build_command', 'install_command', 'run_command', 'test_command'].includes(f.key)) {
      const { seen, status } = checkCommand(f.key, f.value, files);
      out.checks.push({ key: f.key, said: f.value, seen, kept: status === 'contradiction' ? seen : f.value, status, ...at });
    } else if (f.key === 'base_branch') {
      const known = branches.branches.length > 0;
      const status = !known ? 'suggestion' : branches.branches.includes(f.value) ? 'confirmed' : 'contradiction';
      const seen = status === 'confirmed' ? f.value : branches.defaultBranch;
      out.checks.push({ key: f.key, said: f.value, seen, kept: status === 'contradiction' ? seen : f.value, status, ...at });
    } else if (f.key === 'needs') {
      const words = (String(f.value).match(NEEDS_WORDS) || []).map((w) => w.toLowerCase().replace(/^postgresql$/, 'postgres').replace(/^mongodb$/, 'mongo'));
      const shown = words.length > 0 && words.some((w) => needsText.toLowerCase().includes(w));
      out.checks.push({ key: f.key, said: f.value, seen: shown ? needsFile : null, kept: f.value, status: shown ? 'confirmed' : 'suggestion', ...at });
    }
  }
}

// what the reading gives the import's questions
function feedsOf(/** @type {any} */ out) {
  const checkOf = (/** @type {any} */ f) => out.checks.find((/** @type {any} */ c) => c.key === f.key && c.file === f.file && c.line === f.line && c.said === f.value);
  const tests = out.facts.filter((/** @type {any} */ f) => f.key === 'test_command');
  const best = tests.find((/** @type {any} */ f) => checkOf(f)?.status === 'confirmed') || tests.find((/** @type {any} */ f) => checkOf(f)?.status === 'suggestion') || null;
  const askFirst = out.facts.filter((/** @type {any} */ f) => f.key === 'ai_must_not').flatMap((/** @type {any} */ f) => spans(f.value)
    .filter((s) => /[/\\.]/.test(s) && !/\s/.test(s) && !commandOf(s))
    .map((value) => ({ value, file: f.file, line: f.line })));
  return { ask_first: askFirst, test_command: best ? { value: best.value, file: best.file, line: best.line } : null };
}

/**
 * What the project says about itself, read by code and checked against its files; never rejects, never writes, never
 * runs anything of the project.
 * @param {string} folder
 * @param {{ choices?: { changes?: string } }} [opts]
 */
async function read(folder, { choices } = {}) {
  /** @type {any} */
  const out = { limit: { bytes: LIMIT_BYTES }, read: [], markdown: [], folders: [], claude: { agents: [], skills: [], commands: [] }, secrets: [], facts: [], checks: [], rules: [], conflicts: [], orders: [], ordersLeftOut: 0, feeds: { ask_first: [], test_command: null } };
  if (!folder || !fs.existsSync(folder)) return out;
  try {
    const repo = await isOwnRepo(folder);
    const { files, rootDots } = await walk(folder);
    out.secrets = files.filter((f) => isSecret(baseName(f)));
    const secret = new Set(out.secrets);
    // every Markdown file of the project, with its first title and size
    for (const file of files.filter((f) => /\.md$/i.test(f) && !f.startsWith('.') && !inDotFolder(f) && !LEFT_OUT_MD.test(baseName(f)) && !secret.has(f)).slice(0, MAX_MARKDOWN)) {
      const got = await head(abs(folder, file), HEAD_BYTES);
      if (got) out.markdown.push({ file, title: titleOf(got.text), bytes: got.size, read: false });
    }
    // the tools' folders, and any other dot-folder holding Markdown
    for (const name of rootDots) {
      const inside = files.filter((f) => f === name || f.startsWith(`${name}/`));
      if (isToolFolder(name) || inside.some((f) => /\.md$/i.test(f))) out.folders.push({ folder: name, files: inside.slice(0, MAX_FOLDER_FILES) });
    }
    const names = (/** @type {RegExp} */ re) => files.map((f) => re.exec(f)?.[1]).filter((x) => !!x).sort();
    out.claude = {
      agents: names(/^\.claude\/agents\/([^/]+)\.md$/),
      commands: names(/^\.claude\/commands\/(.+)\.md$/),
      skills: names(/^\.claude\/skills\/([^/]+)\/SKILL\.md$/),
    };
    const tools = new Set();
    for (const f of [...files, ...rootDots]) {
      for (const [re, tool] of AI_TOOL_FILES) {
        if (tools.has(tool) || !/** @type {RegExp} */ (re).test(f)) continue;
        tools.add(tool);
        const top = /^\./.test(f) && !/^\.(cursorrules|windsurfrules)$/.test(f) && !/^\.github\//.test(f) ? f.split('/')[0] : f;
        out.facts.push({ key: 'ai_tool', value: tool, file: top, line: top === f && !top.startsWith('.') ? 1 : null });
      }
    }
    // the files that say how the project works, each up to the limit
    for (const { file, kind } of toRead(files, out.markdown)) {
      const got = await head(abs(folder, file), LIMIT_BYTES);
      if (!got) continue;
      out.read.push({ file, kind, bytes: got.bytes, truncated: got.truncated });
      const md = out.markdown.find((/** @type {any} */ m) => m.file === file);
      if (md) md.read = true;
      readText(file, kind, got.text, out);
    }
    // a file name that tries to give orders
    for (const file of files) {
      const words = stem(baseName(file)).replace(/[-_.]+/g, ' ');
      if (isOrder(words)) tell(out, { file, text: cut(baseName(file)) });
    }
    await readSources(folder, files, out);
    await readHistory(folder, repo, out);
    await check(folder, out, repo);
    out.feeds = feedsOf(out);
    const changes = choices?.changes;
    out.conflicts = changes ? out.rules.filter((/** @type {any} */ r) => r.against.includes(changes)).map((/** @type {any} */ r) => ({ rule: r.rule, file: r.file, line: r.line })) : [];
  } catch {
    // what was read so far stays
  }
  return out;
}

module.exports = {
  head,
  HEAD_BYTES,
  isOrder,
  isReadme,
  LIMIT_BYTES,
  MAX_DEPTH,
  MAX_FOLDERS,
  read,
  SECRETS_FILE,
  SKIP,
};
