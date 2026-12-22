// @ts-check
// What a UI file of a project is (#80, #57): one rule for the engine's test-ids.js (and through it the
// `ui_files` template filter and the project's UI folders) and the result summary. Pure, dual-load
// (Node + <script>).
//   UI_FILE, STYLE_FILE, SCRIPT_FILE  a page or a component; a stylesheet; a script (UI files too under the root folder './')
//   SERVER_PAGE                a page made on the server (#576), a UI file only when it outputs markup
//   outputsMarkup(file, text)  whether the text of such a file outputs markup
//   NON_UI_DIRS                the folders that hold no UI of a project (builds, tests, docs, tooling)
//   normFolder(p)              a repository-relative folder or file, forward slashes, no './' nor '/' at the end
//   uiFolders(folders)         the UI folders of a list, normalised, blanks dropped
//   uiFiles(files, folders, markup)  the files of a change under the UI folders (none: by the extension); the files
//                              on the disk are read by the caller (engine/project-pages.js changedUiFiles)
//   viewOf(file, folders)      the <view> of a file in a folder's views/<view>/ (or a front's), or null (#237)
//   uiFilesWithoutView(files, folders, ui)  the UI files no screen is derived from (#237)
//   viewScreens(files, folders)  the screens a change shows: one `--view <view>` entry per views/<view>/ (#237)
//   screenNotReviewed(develop, inputs, reviewed, ui)  why a change with UI files gets no visual review, or ''
// #1100: what a change to a script a page loads does to a screen (a runtime dependency is not visual impact), read
// from its lines, no parser and no model; the engine reads the diff and follows the uses (project-pages.js visualImpact):
//   lineEffect(code)           { kind: 'visual'|'uncertain', what } for a line of code that renders or cannot be read, or null
//   scriptOutline(text, file)  the declarations of a script (by indentation), those that render, those it exports
//   parseDiff(text)            git diff's hunks → { binary, changed: [{ side: '+'|'-', line (0-based), text }] }
//   classifyScript({ file, diff, before, after })  { verdict: 'visual'|'uncertain'|null, reason, touched }: the changed
//                              lines; null when only logic changed (touched: the declarations it changed)
//   usesReach(outline, names, file)  { verdict, reason, names }: where the code that uses `names` leads in one file
(function (root) {
  // #80: a UI file (a page or a component), what finds a project's UI folders (domains/project/
  // project-run-defaults.js) and what the `ui_files` filter matches in a run without UI folders
  const UI_FILE = /\.(astro|cshtml|ejs|erb|handlebars|hbs|html|jsp|jsx|php|razor|svelte|tsx|twig|vue)$/i;
  // #576: the UI files made on the server, whose extension is also a library's or a configuration template's: a
  // screen only when the file outputs markup (outputsMarkup). Blade is .blade.php.
  const SERVER_PAGE = /\.(cshtml|ejs|erb|handlebars|hbs|jsp|php|razor|twig)$/i;
  // #80: a stylesheet, a UI file too under the root UI folder ('./': a site's pages and its css/)
  const STYLE_FILE = /\.(css|less|sass|scss)$/i;
  // #576: a script, a UI file too under the root UI folder (a site's js/), outside NON_UI_DIRS
  const SCRIPT_FILE = /\.(js|mjs|ts)$/i;
  // #80: the folders that hold no UI of a project (builds, tests, docs, tooling): skipped when its UI
  // folders are looked for (engine/project-pages.js) and when the renderer is the root (engine/test-ids.js)
  const NON_UI_DIRS = new Set(['.craftorio', '.git', '.github', '.multiagent', 'build', 'coverage', 'dist', 'docs', 'e2e', 'features', 'node_modules', 'out', 'target', 'test', 'tests', 'vendor']);

  // #576: an HTML tag of a page. Not after a word character: `array<string>`, `List<P>` are generics.
  const TAG = '(?<!\\w)<(?:a|article|aside|body|br|button|canvas|dialog|div|em|fieldset|footer|form|h[1-6]|head|header|hr|html|iframe|img|input|label|li|main|nav|ol|p|pre|script|section|select|small|span|strong|style|svg|table|tbody|td|textarea|th|thead|tr|ul|video|x-[\\w.:-]+)(?=[\\s/<>]|$)';
  const HTML_TAG = new RegExp(TAG, 'i');
  const PRINTED_TAG = new RegExp(`\\b(?:echo|print|printf)\\b[^;]*?${TAG}`, 'i');
  const PHP_CODE = /<\?[\s\S]*?(?:\?>|$)/g;
  const PHP_COMMENT = /\/\*[\s\S]*?\*\/|^\s*(?:\/\/|#).*$/gm;

  // #576: whether a SERVER_PAGE's text outputs markup: a tag in it; in a .php file a tag outside its code or one
  // that the code prints (a tag in a comment or in a returned string is a library's). A Razor component always does.
  function outputsMarkup(file, text) {
    const t = String(text ?? '');
    if (/\.razor$/i.test(file)) return true;
    if (!/\.php$/i.test(file)) return HTML_TAG.test(t);
    const code = (t.match(PHP_CODE) || []).map((c) => c.replace(PHP_COMMENT, ''));
    return HTML_TAG.test(t.replace(PHP_CODE, ' ')) || code.some((c) => PRINTED_TAG.test(c));
  }

  // #80: a repository-relative folder or file with forward slashes, without a leading './' nor a
  // trailing '/'; the root ('./', '.') is ''. Shared with the `ui_files` filter, so both read a
  // project's UI folders alike.
  function normFolder(p) {
    const f = String(p ?? '').replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
    return f === '.' ? '' : f;
  }

  // The files of a list (a step's files_changed) under the project's UI folders (#588), compared with
  // forward slashes; folders: one or a list, repository-relative. #80: the root folder ('./') holds the
  // pages and stylesheets anywhere (UI_FILE, STYLE_FILE) and #576 the scripts outside NON_UI_DIRS, never a README
  // or a package.json; without folders (none given, or an empty list: an empty project) a UI file is a page or a
  // component by its extension. #576 markup(file): whether a SERVER_PAGE outputs markup, null when unknown (a
  // deleted file): then, and without it, its name decides. Under a folder of its own every file counts, but a
  // .php that is code (Blade aside: a view may only include others).
  // the UI folders of a list (one or a list), normalised; blanks dropped
  const uiFolders = (folders) => [].concat(folders ?? []).filter((d) => String(d ?? '').trim()).map(normFolder);

  /** @param {any} files @param {any} folders @param {(file: string) => boolean | null} [markup] @returns {string[]} */
  function uiFiles(files, folders, markup = () => null) {
    const dirs = uiFolders(folders);
    const screen = (f) => UI_FILE.test(f) && !(SERVER_PAGE.test(f) && markup(f) === false);
    const script = (f) => SCRIPT_FILE.test(f) && !(f.includes('/') && (f.startsWith('.') || NON_UI_DIRS.has(f.split('/')[0])));
    const phpCode = (f) => /(?<!\.blade)\.php$/i.test(f) && markup(f) === false;
    const under = (f, d) => (d === '' ? screen(f) || STYLE_FILE.test(f) || script(f) : (f === d || f.startsWith(`${d}/`)) && !phpCode(f));
    return [].concat(files ?? []).filter((f) => (dirs.length ? dirs.some((d) => under(normFolder(f), d)) : screen(normFolder(f))));
  }

  // #237: the screen (<view>) a file belongs to: in a views/<view>/ folder at the root of one of the
  // folders or one folder below it (a front under fronts/: fronts/<front>/views/<view>/); null for
  // none. One rule for viewScreens and local-preview.js startView.
  function viewOf(file, folders) {
    const f = normFolder(file);
    for (const d of uiFolders(folders)) {
      const rest = d === '' ? f : f.startsWith(`${d}/`) ? f.slice(d.length + 1) : null;
      const m = rest == null ? null : rest.match(/^(?:[^/]+\/)?views\/([^/]+)\//);
      if (m) return m[1];
    }
    return null;
  }

  // #237: the UI files of a change no screen is derived from (viewOf null): a helper, a stylesheet; the
  // hero workflows ask develop for their screens. ui: the change's UI files when the caller read the disk (#576).
  function uiFilesWithoutView(files, folders, ui = uiFiles(files, folders)) {
    return ui.filter((f) => !viewOf(f, folders));
  }

  // #237: the screens a change shows, derived from its UI files in a views/<view>/ folder (viewOf): one
  // screenshot entry per view, unique, in the order first met, `--view <view>` of the repository's
  // screenshot command. [] for none (a helper, a stylesheet, a file outside the UI folders).
  function viewScreens(files, folders) {
    const views = [...new Set(uiFiles(files, folders).map((f) => viewOf(f, folders)).filter(Boolean))];
    return views.map((v) => ({ name: `${v}-derived`, caption: `The ${v} screen, derived from the changed files under its views folder.`, args: ['--view', v] }));
  }

  // #57: why a change with UI files (uiFiles of develop's files_changed) gets no visual review, '' when it has
  // no UI file or its screens are reviewed: screenshots off (a backend or docs project, or the run's own pick),
  // or (reviewed === false, the run ended without screenshots) none taken. The gates' and result.md's
  // "Screen not reviewed: <reason>". ui: the change's UI files when the caller read the disk (#576).
  function screenNotReviewed(develop, inputs, reviewed = true, ui = uiFiles(develop?.files_changed, inputs?.ui_folders)) {
    if (!ui.length) return '';
    if (inputs?.screenshots === 'off') return 'screenshots are off in this run (the project\'s kind is backend or docs, or the run turned them off); change the project\'s kind or the run\'s screenshots input to review it';
    return reviewed ? '' : 'no screenshots were taken in this run';
  }

  // #1100: a line of code that changes what a screen shows: markup, the DOM, a class or a style, rendering, text shown
  // to the user (a catalog key, a label). Broad on purpose: a line taken for visual keeps a review that was due anyway.
  const VISUAL_CODE = [
    [HTML_TAG, 'markup'],
    [/<\/[\w.:-]+\s*>|(?<![\w$])<[A-Z][\w.]*(?=[\s/>])|\/>\s*[)}]?\s*$/, 'markup'],
    [/\{\{|\{%|<%/, 'a template'],
    [/\.(?:innerHTML|outerHTML|textContent|innerText|outerText|nodeValue|className|classList|style|dataset)\b/, 'the DOM'],
    [/\.(?:hidden|title|placeholder|src|href|alt|value|checked|disabled|selected|open|scrollTop|scrollLeft)\s*=(?!=)/, 'the DOM'],
    [/\.(?:createElement(?:NS)?|createTextNode|createDocumentFragment|appendChild|append|prepend|after|before|replaceChildren|replaceWith|insertBefore|removeChild|insertAdjacent(?:HTML|Element|Text)|setAttribute|removeAttribute|toggleAttribute|setProperty|show|showModal|hide|toggle|focus|blur|click|scrollIntoView|scrollTo|attachShadow|getContext|fillRect|fillText|strokeRect|strokeText|drawImage|clearRect)\s*\(|\.remove\(\s*\)/, 'the DOM'],
    [/(?<![\w$.])(?:document|window\.(?:alert|confirm|prompt|open|scroll\w*|location))\.?|(?<![\w$.])(?:alert|confirm|prompt|requestAnimationFrame|matchMedia|getComputedStyle)\s*\(|\bnew\s+(?:Notification|Image)\b|(?<![\w$.])\$\s*\(/, 'the page'],
    [/(?<![\w$])(?:re)?(?:render|hydrate|mount|createRoot|createApp|createPortal|setState|forceUpdate)\w*\s*\(|(?<![\w$])(?:html|css|svg)`|\bstyled[.(]/, 'rendering'],
    [/\bclass(?:Name|es)?\s*[=:]|\bstyle\s*[=:]\s*[{'"`]/, 'a class or a style'],
    [/['"`][^'"`]*(?:\d(?:px|rem|em|vh|vw|pt)\b|#(?=[\da-f]*[a-f])[\da-f]{3,8}\b|\b(?:display|color|background|margin|padding|font|width|height)\s*:)/i, 'a style value'],
    [/(?<![\w$])(?:t|\$t|tr|translate|formatMessage|i18n|I18n)\s*\(\s*['"`{]|\.t\s*\(\s*['"`]|\b(?:label|aria-[\w-]+|title|placeholder|tooltip|caption|heading)(?:_key|Key)?['"]?\s*:\s*['"`]/, 'text shown to the user'],
  ];
  // what makes a changed line unreadable: the code it runs is known only when it runs
  const UNCERTAIN_CODE = [
    [/(?<![\w$.])import\s*\(/, 'a dynamic import'],
    [/(?<![\w$.])require\s*\(\s*(?!['"][^'"$]*['"]\s*\))/, 'a computed require'],
    [/(?<![\w$.])eval\s*\(|\bnew\s+Function\s*\(/, 'code built at run time'],
  ];
  // a longer line is minified or generated, not read
  const MAX_CODE_LINE = 400;
  // a larger change is not read line by line
  const MAX_CHANGED_LINES = 2000;

  // the code of a line without its comment ('' for a comment or a blank line); a `//` after an unclosed quote is text
  function codeOf(line) {
    const t = String(line ?? '').trim();
    if (!t || /^(?:\/\/|\/\*|\*|<!--)/.test(t)) return '';
    const at = t.search(/\s\/\/\s/);
    if (at < 0) return t;
    const head = t.slice(0, at);
    return [/'/g, /"/g, /`/g].every((q) => (head.match(q) || []).length % 2 === 0) ? head.trim() : t;
  }

  /** @param {string} code @returns {{ kind: 'visual' | 'uncertain', what: string } | null} */
  function lineEffect(code) {
    const c = String(code ?? '');
    if (c.length > MAX_CODE_LINE) return { kind: 'uncertain', what: 'a minified or generated line' };
    for (const [re, what] of VISUAL_CODE) if (/** @type {RegExp} */ (re).test(c)) return { kind: 'visual', what: /** @type {string} */ (what) };
    for (const [re, what] of UNCERTAIN_CODE) if (/** @type {RegExp} */ (re).test(c)) return { kind: 'uncertain', what: /** @type {string} */ (what) };
    return null;
  }

  const NAME = '[A-Za-z_$][\\w$]*';
  const KEYWORDS = new Set(['catch', 'do', 'else', 'for', 'function', 'if', 'return', 'switch', 'try', 'while', 'with']);
  const FUNCTION_DECL = new RegExp(`^(?:export\\s+(?:default\\s+)?)?(?:async\\s+)?function\\s*\\*?\\s*(${NAME})\\s*[(<]`);
  const CLASS_DECL = new RegExp(`^(?:export\\s+(?:default\\s+)?)?(?:abstract\\s+)?class\\s+(${NAME})`);
  const VAR_DECL = new RegExp(`^(?:export\\s+)?(?:const|let|var)\\s+(${NAME})\\s*(?::[^=]*)?=\\s*(.*)$`);
  const METHOD_DECL = new RegExp(`^(?:(?:static|async|get|set|public|private|protected|readonly|override)\\s+)*\\*?(${NAME})\\s*(?:<[^>]*>)?\\([^)]*\\)\\s*(?::[^{]*)?\\{\\s*$`);
  const PROPERTY_FN = new RegExp(`^(${NAME})\\s*:\\s*(?:async\\s+)?(?:function\\b|\\([^)]*\\)\\s*(?::[^=]*)?=>|${NAME}\\s*=>)`);
  const FN_VALUE = new RegExp(`^(?:async\\s+)?(?:function\\b|\\([^)]*\\)\\s*(?::[^=]*)?=>|${NAME}\\s*=>|class\\b)`);
  const indentOf = (line) => /^\s*/.exec(line)?.[0].length ?? 0;
  const escape = (s) => s.replace(/[$]/g, '\\$');
  // a name used in code, not a part of a path or a file name (`../event-record.js` does not use `record`)
  const wordIn = (name) => new RegExp(`(?<![\\w$/-])${escape(name)}(?![\\w$-]|\\.(?:[cm]?[jt]sx?|css|html)\\b)`);
  // the names of an object literal's lines: `a,`, `a: b`, `{ a, b: c }`
  const objectNames = (lines) => lines.flatMap((l) => l.replace(/[{}]/g, ',').split(',')).flatMap((part) => {
    const m = new RegExp(`^\\s*(${NAME})\\s*(?::\\s*(${NAME})\\s*)?$`).exec(part);
    return m ? [m[1], m[2]].filter(Boolean) : [];
  });

  // a declaration on a line → { name, fn } (fn: a function, a method or a class), or null
  function declOn(code) {
    let m = FUNCTION_DECL.exec(code) || CLASS_DECL.exec(code);
    if (m) return { name: m[1], fn: true };
    m = VAR_DECL.exec(code);
    if (m) return { name: m[1], fn: FN_VALUE.test(m[2]) };
    m = METHOD_DECL.exec(code);
    if (m && !KEYWORDS.has(m[1])) return { name: m[1], fn: true };
    m = PROPERTY_FN.exec(code);
    return m ? { name: m[1], fn: true } : null;
  }

  // the last line of the declaration on line i: the lines indented deeper, and a closing line at its own indentation
  function declEnd(lines, i) {
    const indent = indentOf(lines[i]);
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].trim() || indentOf(lines[j]) > indent) continue;
      return indentOf(lines[j]) === indent && /^\s*[)\]}]/.test(lines[j]) ? j : j - 1;
    }
    return lines.length - 1;
  }

  /**
   * #1100: a script's declarations, by indentation (a minified line is uncertain before it gets here): which render
   * (one of their own lines is visual, or calls one that renders), which the file exports (export, module.exports,
   * a global it sets; a script with none of them: its outermost declarations, the globals a page sees). A page or a
   * component's markup (outside its <script> blocks) is a visual line.
   * @param {string} text @param {string} [file]
   */
  function scriptOutline(text, file = '') {
    const raw = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
    const markup = UI_FILE.test(file) && !/\.(jsx|tsx)$/i.test(file);
    let inScript = !markup;
    const code = raw.map((line) => {
      if (!markup) return codeOf(line);
      const opens = /<script\b(?![^>]*\bsrc=)[^>]*>/i.test(line);
      const closes = /<\/script>/i.test(line);
      const was = inScript;
      if (opens) inScript = true;
      if (closes) inScript = false;
      return was || (opens && !closes) ? codeOf(line) : (line.trim() ? `<markup> ${line.trim()}` : '');
    });
    /** @type {{ name: string, start: number, end: number, fn: boolean }[]} */
    const decls = [];
    code.forEach((c, i) => {
      const d = c && !c.startsWith('<markup>') ? declOn(c) : null;
      if (d) decls.push({ ...d, start: i, end: declEnd(raw, i) });
    });
    const inside = (i) => decls.filter((d) => d.start <= i && i <= d.end);
    // the innermost function each line is in; a declaration's own lines: its range without the functions declared in it
    /** @type {({ start: number } | undefined)[]} */
    const fnOf = [];
    for (const d of decls) if (d.fn) for (let i = d.start; i <= d.end; i++) fnOf[i] = d;
    const effect = (c) => (c.startsWith('<markup>') ? { kind: 'visual', what: 'markup' } : lineEffect(c));
    const calls = (c) => [...c.matchAll(new RegExp(`(${NAME})\\s*\\(`, 'g'))].map((m) => m[1]);
    /** @type {Map<string, string>} name → why it renders */
    const visual = new Map();
    const owned = decls.map((d) => {
      const lines = [];
      for (let i = d.start; i <= d.end; i++) {
        const f = fnOf[i];
        if (code[i] && !(f && f !== d && f.start > d.start)) lines.push(i);
      }
      const hit = lines.find((i) => effect(code[i])?.kind === 'visual');
      if (hit !== undefined && !visual.has(d.name)) visual.set(d.name, `line ${hit + 1}`);
      return { d, callees: [...new Set(lines.flatMap((i) => calls(code[i])))].filter((n) => n !== d.name) };
    });
    for (let grown = true; grown;) {
      grown = false;
      for (const { d, callees } of owned) {
        const callee = visual.has(d.name) ? null : callees.find((n) => visual.has(n));
        if (callee) { visual.set(d.name, `it calls \`${callee}\``); grown = true; }
      }
    }
    /** @type {Set<string>} */
    const exported = new Set();
    let exports = false;
    code.forEach((c, i) => {
      if (/^export\b/.test(c)) {
        exports = true;
        const d = declOn(c);
        if (d) exported.add(d.name);
        const list = /^export\s*\{([^}]*)\}/.exec(c);
        if (list) list[1].split(',').forEach((p) => { const n = p.trim().split(/\s+/)[0]; if (n) exported.add(n); });
        const named = new RegExp(`^export\\s+default\\s+(${NAME})\\s*;?$`).exec(c);
        if (named) exported.add(named[1]);
      }
      const prop = new RegExp(`(?:module\\.)?exports\\.(${NAME})\\s*=(?!=)|(?<![\\w$.])(?:window|globalThis|self)\\.(${NAME})\\s*=(?!=)`).exec(c);
      if (prop) { exports = true; exported.add(prop[1] || prop[2]); }
      if (/module\.exports\s*=\s*\{/.test(c)) {
        exports = true;
        const end = c.includes('}') ? i : declEnd(raw, i);
        objectNames([c.replace(/^.*?module\.exports\s*=\s*/, ''), ...code.slice(i + 1, end + 1)]).forEach((n) => exported.add(n));
      }
      const whole = new RegExp(`(?:module\\.exports|(?<![\\w$.])(?:root|window|globalThis|self|global)\\.${NAME})\\s*=\\s*(${NAME})\\s*;?$`).exec(c);
      if (whole) {
        exports = true;
        // an object's keys are what its users name (`EventRecord.record`), never the object's own local name
        const object = decls.filter((x) => x.name === whole[1] && !x.fn);
        if (!object.length) exported.add(whole[1]);
        for (const d of object) objectNames(code.slice(d.start, d.end + 1).map((l, k) => (k ? l : l.replace(/^.*?=\s*/, '')))).forEach((n) => exported.add(n));
      }
    });
    if (!exports && decls.length) {
      const top = Math.min(...decls.map((d) => indentOf(raw[d.start])));
      decls.filter((d) => indentOf(raw[d.start]) === top).forEach((d) => exported.add(d.name));
    }
    // the file's state: the values declared outside any function, which a changed line may write
    const state = new Set(decls.filter((d) => !d.fn && !fnOf[d.start]).map((d) => d.name));
    // the functions that write an argument in place (`list.sort()`, `item.done = true`): their caller sees the change
    // without using their result
    /** @type {Set<string>} */
    const argWriters = new Set();
    for (const d of decls) {
      const params = d.fn ? paramsOf(code[d.start], d.name) : null;
      if (!params?.names.length) continue;
      const body = [params.rest, ...code.slice(d.start + 1, d.end + 1)];
      if (body.some((c) => c && params.names.some((p) => changesInPlace(c, p)))) argWriters.add(d.name);
    }
    return { code, decls, inside, visual, exported, effect, state, argWriters };
  }

  // a function declaration line's parameters (without defaults and types) and the code after them
  function paramsOf(code, name) {
    const at = code.search(wordIn(name));
    if (at < 0) return null;
    const after = code.slice(at + name.length);
    const m = /\(([^)]*)\)/.exec(after) || new RegExp(`^\\s*(?::[^=]*)?=\\s*(?:async\\s+)?(${NAME})\\s*=>`).exec(after);
    if (!m) return null;
    const names = m[1].split(',').flatMap((p) => p.split('=')[0].replace(/^\s*\.\.\./, '').replace(/:[^{}]*$/, '').match(new RegExp(NAME, 'g')) || []);
    return { names, rest: after.slice(m.index + m[0].length) };
  }

  const STEP = '(?:[-+*/%|&]?=(?!=)|\\+\\+|--)';
  const IN_PLACE = '(?:push|pop|shift|unshift|splice|set|add|delete|clear|sort|reverse|fill|copyWithin)\\s*\\(';
  // whether a line of code writes the value `name`: assigns it, steps it or calls a method that changes it
  const writes = (code, name) => new RegExp(`(?<![\\w$.])${escape(name)}\\s*(?:\\[[^\\]]*\\]\\s*)?${STEP}|(?:\\+\\+|--)${escape(name)}(?![\\w$])|(?<![\\w$.])${escape(name)}\\.(?:[\\w$]+\\s*=(?!=)|${IN_PLACE})`).test(code);
  // whether a line changes the value `name` holds in place (an element, a property, a method that changes it): what a
  // caller that passed it sees; giving the name a new value (`list = …`) does not
  const changesInPlace = (code, name) => new RegExp(`(?<![\\w$.])${escape(name)}\\s*(?:\\[[^\\]]*\\]\\s*${STEP}|\\.(?:[\\w$]+\\s*${STEP}|${IN_PLACE}))`).test(code);

  // git diff's text → { binary, changed }: each added line (its line in the new text) and removed one (in the old)
  function parseDiff(text) {
    const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
    /** @type {{ side: '+' | '-', line: number, text: string }[]} */
    const changed = [];
    let binary = false;
    let oldNo = 0;
    let newNo = 0;
    let inHunk = false;
    for (const l of lines) {
      const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
      if (h) { oldNo = Number(h[1]) - 1; newNo = Number(h[2]) - 1; inHunk = true; continue; }
      if (/^Binary files .* differ$|^GIT binary patch/.test(l)) binary = true;
      if (!inHunk || l.startsWith('\\')) continue;
      if (l.startsWith('diff --git')) { inHunk = false; continue; }
      if (l.startsWith('+')) changed.push({ side: '+', line: newNo++, text: l.slice(1) });
      else if (l.startsWith('-')) changed.push({ side: '-', line: oldNo++, text: l.slice(1) });
      else { oldNo++; newNo++; }
    }
    return { binary, changed };
  }

  /**
   * #1100: a script's changed lines → { verdict, reason, touched }. visual: a line renders, calls what renders, or
   * sits in a declaration that renders; uncertain: a binary or too large diff, a minified line, a dynamic import;
   * null: logic only, `touched` the declarations it changed (the caller follows their uses: usesReach).
   * @param {{ file: string, diff: string, before?: string | null, after?: string | null }} change
   * @returns {{ verdict: 'visual' | 'uncertain' | null, reason: string, touched: string[] }}
   */
  function classifyScript({ file, diff, before, after }) {
    const { binary, changed } = parseDiff(diff);
    if (binary) return { verdict: 'uncertain', reason: 'a binary change', touched: [] };
    if (changed.length > MAX_CHANGED_LINES) return { verdict: 'uncertain', reason: `a change of ${changed.length} lines, too large to read`, touched: [] };
    const outlines = { '+': scriptOutline(after ?? '', file), '-': scriptOutline(before ?? '', file) };
    /** @type {Set<string>} */
    const touched = new Set();
    let doubt = '';
    for (const c of changed) {
      const code = c.text.length > MAX_CODE_LINE ? c.text : codeOf(c.text);
      if (!code) continue;
      const o = outlines[c.side];
      const at = `line ${c.line + 1}${c.side === '-' ? ' (removed)' : ''}`;
      const effect = lineEffect(code);
      if (effect?.kind === 'visual') return { verdict: 'visual', reason: `${at} changes ${effect.what}`, touched: [] };
      if (effect && !doubt) doubt = `${at}: ${effect.what}`;
      const callee = [...code.matchAll(new RegExp(`(${NAME})\\s*\\(`, 'g'))].map((m) => m[1]).find((n) => o.visual.has(n));
      if (callee) return { verdict: 'visual', reason: `${at} calls \`${callee}\`, which renders`, touched: [] };
      const around = o.inside(c.line);
      const shown = around.find((d) => o.visual.has(d.name));
      if (shown) return { verdict: 'visual', reason: `${at} is in \`${shown.name}\`, which renders`, touched: [] };
      around.forEach((d) => touched.add(d.name));
      // the state it writes is read elsewhere: its readers are followed too
      for (const n of o.state) if (writes(code, n)) touched.add(n);
    }
    if (doubt) return { verdict: 'uncertain', reason: doubt, touched: [] };
    return { verdict: null, reason: touched.size ? '' : 'only comments or blank lines change', touched: [...touched] };
  }

  /**
   * #1100: where the uses of `names` lead in one file's outline: a use on a line that renders, or in a declaration that
   * renders, is visual; a call whose result is dropped (`f(x);`) carries no value on, unless the function writes an
   * argument in place (`argWriters`, or `writers`: those of the files the names come from), whose caller then changes
   * too and writes what it passed on; any other use changes its declaration, whose own uses are followed in turn.
   * names: the closure (the given ones and those reached); writers: those of them that write an argument.
   * @param {ReturnType<typeof scriptOutline>} o @param {string[]} names @param {string} file @param {string[]} [writers]
   * @returns {{ verdict: 'visual' | 'uncertain' | null, reason: string, names: string[], writers: string[] }}
   */
  function usesReach(o, names, file, writers = []) {
    const seen = new Set(names);
    const queue = [...names];
    const writer = new Set([...writers, ...o.argWriters]);
    const done = (/** @type {'visual' | 'uncertain' | null} */ verdict, /** @type {string} */ reason) => ({ verdict, reason, names: [...seen], writers: [...seen].filter((n) => writer.has(n)) });
    while (queue.length) {
      const name = /** @type {string} */ (queue.shift());
      const word = wordIn(name);
      const bare = new RegExp(`^(?:await\\s+|void\\s+)?(?:${NAME}\\.)*${escape(name)}\\s*\\(`);
      // in markup, a name is code where it is called or read (`fn(`, `obj.`), in braces or in a bound attribute
      // (`onclick="…"`, `:value="…"`, `v-if="…"`); `<p id="price">` or a word of text does not use `price`
      const inMarkup = new RegExp(`${word.source}\\s*[(.]|\\{[^}]*${word.source}[^}]*\\}|(?:\\son[\\w-]+|\\s[:@][\\w.-]+|\\sv-[\\w:.-]+)\\s*=\\s*"[^"]*${word.source}`);
      for (let i = 0; i < o.code.length; i++) {
        const c = o.code[i];
        if (!c || !word.test(c) || o.decls.some((d) => d.start === i && d.name === name)) continue;
        if (c.startsWith('<markup>') && !inMarkup.test(c)) continue;
        const effect = o.effect(c);
        if (effect?.kind === 'visual') return done('visual', `\`${name}\` is used where ${file} renders (line ${i + 1}: ${effect.what})`);
        if (effect) return done('uncertain', `\`${name}\` is used in ${file} line ${i + 1}: ${effect.what}`);
        const dropped = bare.test(c.replace(/^\}?\s*(?:else\s*)?/, ''));
        if (dropped && !writer.has(name)) continue;
        const how = dropped ? `\`${name}\` (it writes its arguments)` : `\`${name}\``;
        for (const d of o.inside(i)) {
          if (o.visual.has(d.name)) return done('visual', `${how} is used by \`${d.name}\` in ${file}, which renders (${o.visual.get(d.name)})`);
          if (dropped) writer.add(d.name);
          if (!seen.has(d.name)) { seen.add(d.name); queue.push(d.name); }
        }
      }
    }
    return done(null, '');
  }

  const api = {
    classifyScript,
    lineEffect,
    NON_UI_DIRS,
    normFolder,
    outputsMarkup,
    parseDiff,
    screenNotReviewed,
    scriptOutline,
    SCRIPT_FILE,
    SERVER_PAGE,
    STYLE_FILE,
    UI_FILE,
    uiFiles,
    uiFilesWithoutView,
    uiFolders,
    usesReach,
    viewOf,
    viewScreens,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.UiFiles = api;
})(typeof window !== 'undefined' ? window : globalThis);
