// Project mockups (#625, Plan & Design › Mockups): the pure rules of a project's mockups, no fs and no
// Electron. FRAMES (Q-5: desktop 1440, tablet 768, phone 390; #343 each with its height and icon) and DEFAULT_FRAME; slugify(title) (a
// screen's folder, DocModel's slug, never empty); addMids(html) (data-mid="m<n>" on every element of the
// body, the existing ones kept, idempotent: what the inspector returns on a click); buildChatMessage(...)
// (what goes with each designer chat message: mockup, version, frame, selection, area, refs, message);
// lintMockup({ html, css, tokens }) (the free kit lint of every turn, D11: raw-color, unknown-token,
// large-script); estimateCost(action) (D15, shown before every real action, USD); extractTokens(files)
// and tokensCss(tokens) (the deterministic machine step of the kit, D2); draftScreen({ title, prompt })
// (the simulated designer's first version of a screen, static HTML importing the kit, D4); ACTIONS (COSTS'
// keys); parseDesignerReply(text) → { reply, html } (a designer turn's prose and its last ```html block, D8);
// chatCostUsd(entries) (Q-8: a screen's designer chat total). #835: diffMids(before, after) (the data-mids
// whose element changed, was added or removed, sorted: Compare); normalizeFlow({ name, links }, screens?)
// (flows/<name>.json: [{ from: { screen, mid }, to }], a slug-like name, known screens) and
// flowTarget(flow, screen, mid) (Interact mode: the target screen or null); esc (HTML escape); COLOR;
// SLUG (a screen's, variant's or flow's name) and COMMIT (a version's sha), the one copy of each rule;
// attachmentName / parseAttachmentName ('<slug>@<sha7>.mockup.json', a Discovery card's frozen version),
// attachedTo(card, slug, commit?) (#343: the card holds a version of the screen, that version when given),
// frozenThumbnail(name, text) (the thumbnail stored in that attachment: what discovery:attachment shows)
// and attachmentThumbnail({ title, commit }) (its SVG data URL).
// #191 the Kit tab's catalogue: KIT_KINDS, kitKind / kitVariant / kitCatalogue(components) (the tree by kind:
// the ui-kit-map's kind, else the name's prefix, else other; a frame size per kind), cssRules(css),
// componentRules(css, component) and rulesCss(rules) (its CSS), formatSampleHtml, tokenMap / resolveToken /
// tokensUsed(rules, html, tokensCss) (the last declaration wins), kitStates(rules) and stateCss(css) (hover,
// focus, error shown by classes), colorTokens / fontTokens / spaceTokens (Foundations), pageBackground(tokensCss).
// #194 the designer's model: DEFAULT_DESIGNER_MODEL (claude-fable-5-2, a new or recreated screen) and
// estimateCost(action, { provider, model }) (the action's range scaled to the chosen model's assumed price, MODEL_FACTOR /
// PROVIDER_FACTOR; modelFactor(model, provider), also issue-model.js's #885), defaultDesignerModel(providerId, models) (a CLI's model when none was chosen).
// #195 mockupUrl(projectId, path, query, browser): the engine's /mockup/ route in a browser, else mockup://.
// Browser: window.MockupModel; Node: module.exports. The domain is packages/engine/fronts/plan/domains/mockups.js.
(function (root) {
  'use strict';

  const FRAMES = [
    // height: the canvas drawn at its real size (#343, a common device of that width); icon: the kit's icon name
    { id: 'desktop-1440', label: 'Desktop', width: 1440, height: 900, icon: 'desktop' },
    { id: 'tablet-768', label: 'Tablet', width: 768, height: 1024, icon: 'tablet' },
    { id: 'phone-390', label: 'Phone', width: 390, height: 844, icon: 'phone' },
  ];
  const DEFAULT_FRAME = 'desktop-1440';
  // D15: the order of magnitude of each action's cost (not measured yet), its default model (Q-3), the range
  // in that model's price. #194: a new or recreated screen is drawn by Fable 5.2 by default (the owner's decision).
  const DEFAULT_DESIGNER_MODEL = 'claude-fable-5-2';
  const COSTS = {
    'build-kit': { model: 'opus', min: 1.5, max: 4 },
    'generate-screen': { model: DEFAULT_DESIGNER_MODEL, min: 0.3, max: 0.9 },
    'chat-edit': { model: 'sonnet', min: 0.03, max: 0.3 },
    'review-screen': { model: 'sonnet', min: 0.1, max: 0.4 },
    // #836 a screen of the running app recreated with the project's kit (a capture and a generate turn)
    'recreate-screen': { model: DEFAULT_DESIGNER_MODEL, min: 0.4, max: 1.1 },
    lint: { model: null, min: 0, max: 0 },
  };
  // #194 a model's price relative to Opus (1), to scale an action's range to the chosen model. Assumed, not
  // measured (the owner should confirm them): no published price is known for Fable 5.2 (providers/claude.js
  // PRICES) nor for the other CLIs' models. Claude's models by name; another CLI's by its adapter id (the
  // provider registry's, so its model prefixes are not repeated here); anything else is priced as Opus (the
  // safe side of an estimate).
  const MODEL_FACTOR = [
    [/opus/i, 1],
    [/fable/i, 0.75],
    [/sonnet/i, 0.5],
    [/haiku/i, 0.15],
  ];
  const PROVIDER_FACTOR = { codex: 0.6, grok: 0.65 };
  // a CLI in PROVIDER_FACTOR is priced by its id; Claude has no entry, so its models are priced by name
  const modelFactor = (model, provider = null) => {
    if (provider && PROVIDER_FACTOR[provider] != null) return PROVIDER_FACTOR[provider];
    return (MODEL_FACTOR.find(([re]) => re.test(String(model || ''))) || [null, 1])[1];
  };
  // the provider registry (#348: the only place that knows the CLI names), Node or browser
  const providers = () => (typeof module === 'object' && module.exports ? require('./providers') : root.Providers);
  // does this CLI run the default designer model (it lists it, or the registry resolves the model to it)?
  function runsDefaultModel(providerId, models) {
    if (models.includes(DEFAULT_DESIGNER_MODEL)) return true;
    const registry = providers();
    const owner = registry?.resolve?.(DEFAULT_DESIGNER_MODEL);
    return !!owner && owner === registry.resolve(providerId);
  }
  // #194 the model a designer CLI uses when none was chosen: the CLI that runs Fable 5.2 (Claude) → Fable 5.2
  // (the owner's recommendation), another CLI → its first model (models: the CLI's list, ChatModels.models /
  // the adapter's models), Fable when it lists none
  function defaultDesignerModel(providerId, models = []) {
    const list = Array.isArray(models) ? models : [];
    if (!providerId || runsDefaultModel(providerId, list)) return DEFAULT_DESIGNER_MODEL;
    return list[0] || DEFAULT_DESIGNER_MODEL;
  }
  const cents = (n) => Math.round(n * 100) / 100;
  const SELECTION_KEYS = ['mid', 'selector', 'kit', 'text', 'box', 'html', 'crop'];
  const LARGE_SCRIPT = 2000;
  const GENERIC_FONTS = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'emoji', 'math', 'fangsong', 'inherit', 'initial', 'unset']);

  const docModel = () => (typeof module === 'object' && module.exports ? require('./doc-model') : root.DocModel);

  function slugify(title) {
    return docModel().slug(String(title ?? '')).slice(0, 60).replace(/-+$/, '') || 'screen';
  }

  // ---- data-mid --------------------------------------------------------------------------------

  // the part of the markup whose elements get a data-mid: the body's inside, or all of a fragment
  function bodyRange(html) {
    const open = /<body\b[^>]*>/i.exec(html);
    if (!open) return [0, html.length];
    const start = open.index + open[0].length;
    const close = html.toLowerCase().lastIndexOf('</body>');
    return [start, close >= start ? close : html.length];
  }

  // comments and the inside of script/style are skipped; an element that has a data-mid keeps it
  const TOKEN = /<!--[\s\S]*?-->|<(script|style|template)\b([^>]*)>[\s\S]*?<\/\1\s*>|<([a-zA-Z][\w-]*)\b([^>]*)>/g;

  function addMids(html) {
    const text = String(html ?? '');
    const [start, end] = bodyRange(text);
    const part = text.slice(start, end);
    const used = new Set([...part.matchAll(/\bdata-mid\s*=\s*["']m(\d+)["']/g)].map((m) => Number(m[1])));
    let n = 0;
    const next = () => { do n += 1; while (used.has(n)); return `m${n}`; };
    const marked = part.replace(TOKEN, (whole, raw, rawAttrs, tag, attrs) => {
      if (whole.startsWith('<!--') || raw) return whole;
      if (/\bdata-mid\s*=/.test(attrs)) return whole;
      return `<${tag} data-mid="${next()}"${attrs}>`;
    });
    return text.slice(0, start) + marked + text.slice(end);
  }

  // ---- chat --------------------------------------------------------------------------------------

  function buildChatMessage({ mockup, version, frame, selection, area, refs, message } = {}) {
    const text = String(message ?? '').trim();
    if (!text) throw new Error('Write what the designer should change.');
    const pick = (s) => Object.fromEntries(SELECTION_KEYS.filter((k) => s && s[k] !== undefined).map((k) => [k, s[k]]));
    return {
      mockup,
      version,
      frame: frame || DEFAULT_FRAME,
      selection: Array.isArray(selection) ? selection.map(pick) : [],
      area: area || null,
      refs: Array.isArray(refs) ? refs : [],
      message: text,
    };
  }

  // ---- kit lint ----------------------------------------------------------------------------------

  const COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\([^)]*\)/g;
  const DECLARED = /(--[\w-]+)\s*:\s*([^;}]+)/g;
  const norm = (v) => String(v).toLowerCase().replace(/\s+/g, '');

  // the declarations of a stylesheet (the insides of its blocks), of the inline style attributes and
  // of the <style> elements of the markup
  function styleText(html, css) {
    const blocks = [...String(css || '').matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
    const inline = [...String(html || '').matchAll(/\bstyle\s*=\s*("([^"]*)"|'([^']*)')/gi)].map((m) => m[2] ?? m[3]);
    const sheets = [...String(html || '').matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)]
      .flatMap((m) => [...m[1].matchAll(/\{([^{}]*)\}/g)].map((b) => b[1]));
    return [...blocks, ...inline, ...sheets].join('\n');
  }

  function lintMockup({ html = '', css = '', tokens = '' } = {}) {
    const declared = new Map([...String(tokens || '').matchAll(DECLARED)].map((m) => [m[1], m[2].trim()]));
    const values = new Set([...declared.values()].map(norm));
    const styles = styleText(html, css);
    const local = new Set([...styles.matchAll(DECLARED)].map((m) => m[1]));
    const problems = [];
    const seen = new Set();
    const add = (rule, value) => {
      const key = `${rule}\u0000${value}`;
      if (!seen.has(key)) { seen.add(key); problems.push({ rule, value }); }
    };
    for (const m of styles.matchAll(COLOR)) if (!values.has(norm(m[0]))) add('raw-color', m[0]);
    for (const m of `${styles}\n${html}`.matchAll(/var\(\s*(--[\w-]+)/g)) {
      if (!declared.has(m[1]) && !local.has(m[1])) add('unknown-token', m[1]);
    }
    for (const m of String(html || '').matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
      if (m[1].length > LARGE_SCRIPT) add('large-script', `${m[1].length} characters`);
    }
    return problems;
  }

  // ---- cost ---------------------------------------------------------------------------------------

  // #194 with a model (the one the run will use), the action's range scaled to that model's price
  function estimateCost(action, { provider = null, model } = {}) {
    const c = COSTS[action];
    if (!c) throw new Error(`No cost estimate for the mockup action: ${action}`);
    if (!model || model === c.model || !c.max) return { ...c };
    const scale = modelFactor(model, provider) / modelFactor(c.model);
    return { model: String(model), min: cents(c.min * scale), max: cents(c.max * scale) };
  }

  // ---- kit tokens (the deterministic machine step) -----------------------------------------------

  function primaryFont(list) {
    for (const part of String(list).split(',')) {
      const name = part.trim().replace(/^["']|["']$/g, '').trim();
      if (name && !GENERIC_FONTS.has(name.toLowerCase()) && !/^(ui-|var\()/i.test(name)) return name;
    }
    return null;
  }

  function extractTokens(files) {
    const tokens = [];
    const fonts = [];
    for (const { file, text } of Array.isArray(files) ? files : []) {
      String(text || '').split(/\r?\n/).forEach((line, i) => {
        for (const m of line.matchAll(/(?:^|[^\w-])(--[\w-]+)\s*:\s*([^;}]+)/g)) {
          tokens.push({ name: m[1], value: m[2].trim(), file, line: i + 1 });
        }
        for (const m of line.matchAll(/font-family\s*:\s*([^;}]+)/gi)) {
          const font = primaryFont(m[1]);
          if (font && !fonts.includes(font)) fonts.push(font);
        }
      });
    }
    return { tokens, fonts };
  }

  function tokensCss(tokens) {
    const rows = (Array.isArray(tokens) ? tokens : [])
      .map((t) => `  --${String(t.name).replace(/^-+/, '')}: ${String(t.value).trim()};`);
    return `:root {\n${rows.join('\n')}\n}\n`;
  }

  // ---- the simulated designer's first version --------------------------------------------------

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function draftScreen({ title, prompt } = {}) {
    const name = esc(String(title || '').trim() || 'Screen');
    const body = `<main class="page"><header class="page-head"><h1>${name}</h1><button class="btn btn-primary" data-kit="button-primary">Export</button></header>`
      + `<section class="card"><p>${esc(String(prompt || '').trim())}</p></section></main>`;
    return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'
      + `<title>${name}</title><link rel="stylesheet" href="../../kit/tokens.css"><link rel="stylesheet" href="../../kit/components.css">`
      + `</head><body>${body}</body></html>\n`;
  }

  // ---- the designer's chat turn (D8) -----------------------------------------------------------

  // a designer answer: its prose (the reply) and the new screen, the last ```html block (null: no change)
  function parseDesignerReply(text) {
    const all = String(text ?? '');
    const blocks = [...all.matchAll(/```html[^\n]*\n([\s\S]*?)```/gi)];
    const last = blocks.at(-1);
    if (!last) return { reply: all.trim(), html: null };
    return { reply: (all.slice(0, last.index) + all.slice(last.index + last[0].length)).trim(), html: last[1].trim() ? last[1] : null };
  }

  // Q-8: what a screen's designer chat has cost so far (USD), from its entries' costUsd
  function chatCostUsd(entries) {
    const sum = (Array.isArray(entries) ? entries : []).reduce((n, m) => n + (Number(m?.costUsd) || 0), 0);
    return +sum.toFixed(6);
  }

  // ---- compare (#835) ----------------------------------------------------------------------------

  // data-mid → its opening tag and its own text (up to the next tag): what a change of the element shows in
  function midSignatures(html) {
    const text = String(html ?? '');
    const [start, end] = bodyRange(text);
    const part = text.slice(start, end);
    const map = new Map();
    for (const m of part.matchAll(TOKEN)) {
      if (m[0].startsWith('<!--') || m[1]) continue;
      const mid = /\bdata-mid\s*=\s*["']([^"']+)["']/.exec(m[4]);
      if (!mid) continue;
      const after = part.slice(m.index + m[0].length);
      const lt = after.indexOf('<');
      map.set(mid[1], `${m[0]}\u0000${lt < 0 ? after : after.slice(0, lt)}`);
    }
    return map;
  }

  // the data-mids whose element changed (text or attributes), was removed or was added, sorted (m2 before m10)
  function diffMids(before, after) {
    const a = midSignatures(before);
    const b = midSignatures(after);
    const changed = new Set();
    for (const [mid, sig] of a) if (b.get(mid) !== sig) changed.add(mid);
    for (const mid of b.keys()) if (!a.has(mid)) changed.add(mid);
    return [...changed].sort((x, y) => x.localeCompare(y, 'en', { numeric: true }));
  }

  // ---- flows (#835) ------------------------------------------------------------------------------

  // a screen's, a variant's or a flow's name (no '..', '/' or space), and a version (a commit sha)
  const SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/;
  const COMMIT = /^[0-9a-f]{7,40}$/i;
  const unanchored = (re) => re.source.replace(/^\^|\$$/g, '');

  // { name, links: [{ from: { screen, mid }, to }] }; with `screens`, every screen of a link must be in it
  function normalizeFlow({ name, links } = {}, screens) {
    const flowName = String(name ?? '').trim();
    if (!SLUG.test(flowName)) throw new Error(`Not a flow name (lowercase letters, digits and dashes): ${flowName}`);
    const known = Array.isArray(screens) ? new Set(screens) : null;
    const out = (Array.isArray(links) ? links : []).map((l, i) => {
      const screen = String(l?.from?.screen ?? '').trim();
      const mid = String(l?.from?.mid ?? '').trim();
      const to = String(l?.to ?? '').trim();
      if (!screen || !mid || !to) throw new Error(`Link ${i + 1} of the flow ${flowName} needs a screen, an element and a target screen.`);
      for (const s of [screen, to]) if (known && !known.has(s)) throw new Error(`The flow ${flowName} links an unknown screen: ${s}`);
      return { from: { screen, mid }, to };
    });
    return { name: flowName, links: out };
  }

  // the screen a click on (screen, mid) goes to in the flow, null without a link
  function flowTarget(flow, screen, mid) {
    const link = (Array.isArray(flow?.links) ? flow.links : []).find((l) => l?.from?.screen === screen && l?.from?.mid === mid);
    return link ? link.to : null;
  }

  // ---- a Discovery card's mockup attachment (#835): a frozen version -----------------------------

  const ATTACHMENT = new RegExp(`^(${unanchored(SLUG)})@(${unanchored(COMMIT)})\\.mockup\\.json$`);
  const attachmentName = ({ slug, commit }) => `${slug}@${String(commit ?? '').slice(0, 7)}.mockup.json`;
  // '<slug>@<sha7>.mockup.json' → { slug, commit }, null for another file
  function parseAttachmentName(name) {
    const m = ATTACHMENT.exec(String(name ?? ''));
    return m ? { slug: m[1], commit: m[2] } : null;
  }
  // #343 whether a Discovery card holds a version of the screen `slug` (`commit` given: that version exactly)
  function attachedTo(card, slug, commit = null) {
    return (card?.attachments || []).some((n) => {
      const a = parseAttachmentName(n);
      return !!a && a.slug === slug && (!commit || String(commit).startsWith(a.commit));
    });
  }
  // the thumbnail a '*.mockup.json' attachment froze with its version (an SVG data URL), null for another file
  function frozenThumbnail(name, text) {
    if (!/\.mockup\.json$/i.test(String(name ?? ''))) return null;
    try {
      const thumb = JSON.parse(String(text))?.thumbnail;
      return typeof thumb === 'string' && thumb.startsWith('data:image/svg+xml') ? thumb : null;
    } catch { return null; }
  }
  // a small SVG of the version (the screen's title and its short sha) as a data URL, Node and browser alike
  function attachmentThumbnail({ title, commit } = {}) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="150" viewBox="0 0 240 150">'
      + '<rect width="240" height="150" rx="8" fill="#1d2230"/><rect x="12" y="12" width="216" height="18" rx="3" fill="#2c3346"/>'
      + '<rect x="12" y="40" width="140" height="10" rx="3" fill="#3a4258"/><rect x="12" y="58" width="190" height="52" rx="4" fill="#262c3c"/>'
      + `<text x="12" y="132" font-family="sans-serif" font-size="13" fill="#e6e8ee">${esc(String(title ?? '').slice(0, 28))}</text>`
      + `<text x="228" y="132" font-family="monospace" font-size="11" fill="#8a91a3" text-anchor="end">${esc(String(commit ?? '').slice(0, 7))}</text></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  // ---- #191 the Kit tab's component catalogue (Storybook-like) ---------------------------------
  // A kit component's kind: the ui-kit-map's `kind` when it gives a known one, else the prefix of its
  // name (`Button/primary` → button), else 'other'. KIT_KINDS is the tree's order.
  const KIT_KINDS = ['button', 'badge', 'card', 'form', 'navigation', 'layout', 'other'];
  const KIND_WORDS = {
    button: ['button', 'buttons', 'btn', 'cta', 'link-button'],
    badge: ['badge', 'badges', 'tag', 'tags', 'chip', 'chips', 'pill', 'pills', 'label', 'status', 'kicker'],
    card: ['card', 'cards', 'tile', 'tiles', 'panel'],
    form: ['form', 'forms', 'input', 'field', 'fields', 'select', 'checkbox', 'radio', 'textarea', 'search'],
    navigation: ['navigation', 'nav', 'navbar', 'menu', 'topbar', 'header', 'footer', 'tabs', 'breadcrumb', 'breadcrumbs', 'pagination', 'langswitch', 'sidebar'],
    layout: ['layout', 'layouts', 'page', 'prose', 'section', 'grid', 'template', 'hero'],
  };
  const KIND_OF_WORD = Object.fromEntries(Object.entries(KIND_WORDS).flatMap(([k, words]) => words.map((w) => [w, k])));
  // the frame of a kind in the gallery: s (compact, the sample centred), m (~460 px), l (full width, 1280 scaled)
  const KIND_SIZE = { button: 's', badge: 's', card: 'm', form: 'm', navigation: 'l', layout: 'l', other: 'm' };
  const SIZES = { small: 's', s: 's', medium: 'm', m: 'm', page: 'l', large: 'l', l: 'l' };

  function kitKind(c) {
    const given = String(c?.kind ?? '').trim().toLowerCase();
    if (KIT_KINDS.includes(given)) return given;
    if (KIND_OF_WORD[given]) return KIND_OF_WORD[given];
    const name = String(c?.name ?? '');
    if (!name.includes('/')) return 'other';
    return KIND_OF_WORD[name.split('/')[0].trim().toLowerCase().replace(/[\s_]+/g, '-')] || 'other';
  }

  function kitVariant(c) {
    const given = String(c?.variant ?? '').trim();
    if (given) return given;
    const name = String(c?.name ?? '').trim();
    return name.includes('/') ? name.split('/').slice(1).join('/').trim() || name : name;
  }

  // the kit's components grouped for the tree: [{ kind, items: [{ ...component, kind, variant, size, slug }] }],
  // KIT_KINDS order, empty kinds left out, the components' own order inside a kind
  function kitCatalogue(components) {
    const items = (Array.isArray(components) ? components : []).filter((c) => c && String(c.name ?? '').trim()).map((c) => {
      const kind = kitKind(c);
      return { ...c, kind, variant: kitVariant(c), size: SIZES[String(c.size ?? '').toLowerCase()] || KIND_SIZE[kind], slug: slugify(c.name) };
    });
    return KIT_KINDS.map((kind) => ({ kind, items: items.filter((c) => c.kind === kind) })).filter((g) => g.items.length);
  }

  // a stylesheet's rules: [{ sel, body, media }] (comments dropped; a rule inside @media keeps its condition)
  function cssRules(css) {
    const text = String(css ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
    const out = [];
    const stack = [];
    let buf = '';
    for (const ch of text) {
      if (ch === '{') { stack.push(buf.trim()); buf = ''; } else if (ch === '}') {
        const sel = stack.pop();
        if (sel !== undefined && buf.trim()) out.push({ sel, body: buf.trim(), media: stack.length ? stack[stack.length - 1] : null });
        buf = '';
      } else buf += ch;
    }
    return out;
  }

  // the classes a component's sample uses (its html's class attributes and its `class`)
  function sampleClasses(c) {
    const set = new Set(String(c?.class ?? '').split(/\s+/).filter(Boolean));
    for (const m of String(c?.html ?? '').matchAll(/class\s*=\s*(["'])(.*?)\1/g)) m[2].split(/\s+/).filter(Boolean).forEach((k) => set.add(k));
    return [...set];
  }
  const reEscape = (s) => String(s).replace(/[^\w-]/g, (ch) => `\\${ch}`);

  // the rules of the kit's components.css that style a component (a selector naming one of its classes)
  function componentRules(css, c) {
    const classes = sampleClasses(c).map((k) => new RegExp(`\\.${reEscape(k)}(?![\\w-])`));
    if (!classes.length) return [];
    return cssRules(css).filter((r) => !/^@/.test(r.sel) && classes.some((re) => re.test(r.sel)));
  }

  // the rules as readable CSS (one declaration per line, @media rules grouped at the end)
  function rulesCss(rules) {
    const fmt = (r, ind) => `${ind}${r.sel} {\n${r.body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => `${ind}  ${d};`).join('\n')}\n${ind}}`;
    const plain = [];
    const media = new Map();
    for (const r of Array.isArray(rules) ? rules : []) {
      if (r.media) media.set(r.media, [...(media.get(r.media) || []), r]);
      else plain.push(r);
    }
    return [...plain.map((r) => fmt(r, '')), ...[...media].map(([m, rs]) => `${m} {\n${rs.map((r) => fmt(r, '  ')).join('\n')}\n}`)].join('\n\n');
  }

  // a sample's html, one element per line, indented (for reading and Copy)
  function formatSampleHtml(html) {
    let depth = 0;
    const lines = String(html ?? '').replace(/>\s*</g, '>\n<').split('\n').reduce((acc, line) => {
      const prev = acc[acc.length - 1];
      const close = /^<\/([a-z0-9-]+)>$/i.exec(line.trim());
      // an empty element stays on one line: <div class="x"></div>
      if (close && prev && new RegExp(`^<${close[1]}\\b[^>]*>$`, 'i').test(prev.trim())) acc[acc.length - 1] = prev + line.trim();
      else acc.push(line);
      return acc;
    }, []);
    return lines.map((line) => {
      const l = line.trim();
      if (/^<\//.test(l)) depth = Math.max(0, depth - 1);
      const out = '  '.repeat(depth) + l;
      if (/^<[a-z]/i.test(l) && !/<\/[a-z0-9-]+>$/i.test(l) && !/\/>$/.test(l) && !/^<(?:input|br|img|hr|meta|link|source|wbr)\b/i.test(l)) depth += 1;
      return out;
    }).join('\n');
  }

  // the kit's tokens by name, the LAST declaration winning (tokens.css merges several files in one :root)
  function tokenMap(tokensCss) {
    const map = {};
    for (const m of String(tokensCss ?? '').matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)) map[m[1]] = m[2].trim();
    return map;
  }

  // a value with its var(--x) chain followed through the map (at most 8 steps); unknown stays as it is
  function resolveToken(value, map) {
    let v = String(value ?? '').trim();
    for (let i = 0; i < 8; i += 1) {
      const m = /^var\(\s*(--[\w-]+)\s*(?:,[^)]*)?\)$/.exec(v);
      if (!m || map[m[1]] === undefined) break;
      v = String(map[m[1]]).trim();
    }
    return v;
  }

  // the tokens a component uses: every var(--x) of its rules and of its sample's inline styles, in order,
  // [{ name, value (resolved; null when the kit has no such token) }]
  function tokensUsed(rules, html, tokensCss) {
    const map = tokenMap(tokensCss);
    const text = (Array.isArray(rules) ? rules : []).map((r) => r.body).join(';') + String(html ?? '');
    const names = [...new Set([...text.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]))];
    return names.map((name) => ({ name, value: map[name] === undefined ? null : resolveToken(map[name], map) }));
  }

  // the states the stage offers for a component: hover / focus when its rules have them, error when they
  // style [aria-invalid]; 'normal' always first
  function kitStates(rules) {
    const sels = (Array.isArray(rules) ? rules : []).map((r) => r.sel).join(' ');
    return ['normal', ...(/:hover\b/.test(sels) ? ['hover'] : []), ...(/:focus/.test(sels) ? ['focus'] : []), ...(/aria-invalid/.test(sels) ? ['error'] : [])];
  }

  // the stylesheet's :hover and :focus rules again, on classes the gallery's single-sample page sets
  // (kit-hover, kit-focus) to show a state without the pointer or the keyboard
  function stateCss(css) {
    return cssRules(css).filter((r) => !/^@/.test(r.sel) && /:hover\b|:focus/.test(r.sel)).map((r) => {
      const sel = r.sel.replace(/:hover\b/g, '.kit-hover').replace(/:focus(?:-visible|-within)?\b/g, '.kit-focus');
      return r.media ? `${r.media} { ${sel} { ${r.body} } }` : `${sel} { ${r.body} }`;
    }).join('\n');
  }

  // the colour tokens of the kit (resolved, var() chains followed): [{ name, value }], names unique
  function colorTokens(tokensCss) {
    const map = tokenMap(tokensCss);
    const color = new RegExp(`^(?:${COLOR.source}|color-mix\\(.*\\)|transparent)$`, 'i');
    return Object.keys(map).map((name) => ({ name, value: resolveToken(map[name], map) })).filter((t) => color.test(t.value) && !/var\(/.test(t.value));
  }

  // the font tokens (a family list) and the spacing tokens (a length: space, gap, radius, size)
  function fontTokens(tokensCss) {
    const map = tokenMap(tokensCss);
    return Object.keys(map).filter((n) => /font|family|display|body|mono|heading|serif|sans/i.test(n) && !/var\(/.test(map[n]) && /,|["']|serif|sans|mono|system-ui/i.test(map[n]))
      .map((name) => ({ name, value: map[name] }));
  }
  function spaceTokens(tokensCss) {
    const map = tokenMap(tokensCss);
    return Object.keys(map).filter((n) => /space|spacing|gap|gutter|radius|size|pad|margin/i.test(n) && /^-?\d*\.?\d+(px|rem|em)$/.test(String(map[n]).trim()))
      .map((name) => ({ name, value: String(map[name]).trim() }));
  }

  // the background a sample sits on when the kit names none: the first page-like token of the kit
  // (--bg, --background, --page, --surface, --night, --paper …), else white
  function pageBackground(tokensCss) {
    const map = tokenMap(tokensCss);
    const order = ['--bg', '--background', '--color-bg', '--color-background', '--page', '--page-bg', '--body-bg', '--surface', '--bg-000', '--night', '--paper'];
    const name = order.find((n) => map[n] !== undefined);
    return name ? `var(${name})` : '#ffffff';
  }

  // #195 the address of a file of a project's mockups folder: in a browser (or the remote desktop's window)
  // the engine's route /mockup/<id>/<path> on the page's origin (the session's token, never in the address),
  // else the desktop's mockup:// protocol. `path` comes encoded by the caller; `query` starts with '?' or is empty.
  function mockupUrl(projectId, path, query = '', browser = false) {
    const base = browser ? `/mockup/${encodeURIComponent(projectId)}` : `mockup://${encodeURIComponent(projectId)}`;
    return `${base}/${String(path || '').replace(/^\/+/, '')}${query || ''}`;
  }

  const api = {
    ACTIONS: Object.keys(COSTS),
    KIT_KINDS,
    COLOR,
    COMMIT,
    DEFAULT_DESIGNER_MODEL,
    DEFAULT_FRAME,
    FRAMES,
    SLUG,
    addMids,
    attachedTo,
    attachmentName,
    attachmentThumbnail,
    buildChatMessage,
    chatCostUsd,
    defaultDesignerModel,
    diffMids,
    draftScreen,
    esc,
    estimateCost,
    extractTokens,
    flowTarget,
    frozenThumbnail,
    lintMockup,
    mockupUrl,
    modelFactor,
    normalizeFlow,
    parseAttachmentName,
    parseDesignerReply,
    slugify,
    tokensCss,
    cssRules,
    colorTokens,
    componentRules,
    fontTokens,
    formatSampleHtml,
    kitCatalogue,
    kitKind,
    kitStates,
    kitVariant,
    pageBackground,
    resolveToken,
    rulesCss,
    spaceTokens,
    stateCss,
    tokenMap,
    tokensUsed,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MockupModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
