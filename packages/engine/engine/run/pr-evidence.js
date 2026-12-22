// @ts-check
// #616 the run's evidence in its PR/MR body, written by the engine (never by an agent) from the evidence's manifest
// (<run_dir>/evidence/manifest.json, domains/evidence/evidence.js) and the evidence step's answer (`evidence`:
// [{ issue, kind: screenshot|http|cli|log, title, command, original, modified }]). history-guard.js
// ensureRunPrCloses calls it through the machine adapter (machine-actions.js publishPrEvidence) after the body is set.
//   prEvidenceMode({ setting, visibility }) → 'on' | 'text' | 'off': the project's `pr_evidence` (.craftorio/project.yaml),
//       else on in a private or internal repository and text only in a public one (an image stays in its history) or
//       one whose visibility is unknown.
//   evidenceSection({ manifest, evidence, images, language, mode }) → the section's Markdown ('' when there is nothing
//       to show): the final screens before | after on one row with their caption, the first ones open and the others
//       folded; each command, request or log as a short folded block, through the secret scan (redact-baseline.js).
//       `images` { <manifest path>: <published URL> }: an image that was not published is never mentioned.
//   withEvidenceSection(body, section) → the body with exactly one section (between its HTML markers), before the
//       footer (the line that says an AI wrote it stays the last one); '' removes it.
//   publishPrEvidence({ runDir, dir, prUrl, platform, visibility, setting, language, evidence, cli })
//       → { section, published, warnings }, never rejects. Where the images live, by adapter: GitHub
//       (`evidenceImageUrl`) a branch of its own (`pr-screenshots`, folder <number>/, pushed from `dir` with the
//       pr-screenshots skill's updateBranch, never the PR's branch nor the base; the folders of PRs no longer open
//       pruned in the same commit), linked by commit; GitLab (`evidenceUploadCommand`) the project's uploads (a
//       multipart body) through `cli({ cli, args })` → stdout. A new round replaces the folder (GitHub) or links the
//       new uploads only (GitLab). A failure is a warning: the text stays.
//   prRepoVisibility(prUrl, exec) → the PR's repository visibility, null when it cannot be read.
//   evidenceBodyEdit(section) → the edit of a body read (pr-closing.js ensurePrCloses `evidence`), null unchanged.
//   evidenceSectionOf(body) → the section a body carries ('' none); evidenceFingerprint({ runDir, evidence, setting,
//       prUrl }) → what the section depends on (history-guard.js publishes again only when it changed).
// Cleanup (what is kept, how long, who deletes it): docs/agents/engine/evidence.md.

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Language = require('@craftorio/shared/language');
const { knownVisibility, resolvePlatform } = require('@craftorio/shared/platforms');
const { readEvidence } = require('../../domains/evidence/evidence');
const { redactBaseline } = require('../redact-baseline');
const { parseTarget } = require('../probes');
const { parsePrEvidence } = require('./pr-footer');

const START = '<!-- craftorio:evidence -->';
const END = '<!-- /craftorio:evidence -->';
const BRANCH = 'pr-screenshots';
const OPEN_SCREENS = 3;
const BLOCK_LINES = 30;
const BLOCK_CHARS = 2000;

// the section's words, per repository language (English for a language without its own set)
const WORDS = {
  en: { heading: '## Evidence', before: 'Before', after: 'After', removed: 'removed by the change', more: (/** @type {number} */ n) => `${n} more screen${n === 1 ? '' : 's'}`, cut: 'cut', simulated: 'Captured by the run with simulated or test data.', retained: 'Screenshots were captured and kept with the run. This PR shows text evidence only.' },
  'pt-BR': { heading: '## Evidências', before: 'Antes', after: 'Depois', removed: 'removida pela mudança', more: (/** @type {number} */ n) => `mais ${n} tela${n === 1 ? '' : 's'}`, cut: 'cortado', simulated: 'Capturado pela run com dados simulados ou de teste.', retained: 'As capturas foram salvas na execução. Este PR inclui as evidências em texto.' },
  es: { heading: '## Evidencias', before: 'Antes', after: 'Después', removed: 'eliminada por el cambio', more: (/** @type {number} */ n) => `${n} pantalla${n === 1 ? '' : 's'} más`, cut: 'cortado', simulated: 'Capturado por la ejecución con datos simulados o de prueba.', retained: 'Las capturas se guardaron con la ejecución. Esta solicitud muestra las evidencias en texto.' },
};

/** @param {string|null|undefined} language */
const wordsOf = (language) => WORDS[/** @type {keyof WORDS} */ (Language.repositoryCode(language) || 'en')] || WORDS.en;

/**
 * @param {{ setting?: *, visibility?: string|null }} o
 * @returns {'on'|'text'|'off'}
 */
function prEvidenceMode({ setting, visibility }) {
  const chosen = parsePrEvidence(setting);
  if (chosen) return chosen;
  const v = knownVisibility(visibility);
  return v === 'private' || v === 'internal' ? 'on' : 'text';
}

/** @param {*} v */
const oneLine = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
/** @param {string} s */
// `|` too: inside a table row (the before | after screens) it would split the cell
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\|/g, '&#124;');

// the pr-screenshots skill's script (sessions.js BUNDLED_SKILLS; both required when used: sessions.js loads the run's
// parts): its final set of a manifest (finalShots), the branch it writes (updateBranch, stageImages, pruneFolders)
const publishScript = () => require(path.join(require('./sessions').BUNDLED_SKILLS, 'pr-screenshots', 'publish.js'));

/**
 * The final screens of the manifest (the pr-screenshots skill's finalShots: the same pairs as its comment), each with
 * its original and modified images; a screen the change removes has no modified one.
 * @param {*} manifest
 * @returns {{ key: string, caption: string, original: string|null, modified: string|null }[]}
 */
function finalScreens(manifest) {
  return publishScript().finalShots(manifest).map((/** @type {*} */ s) => ({
    key: s.key,
    caption: s.caption,
    original: s.removed ? s.path : s.original,
    modified: s.removed ? null : s.path,
  }));
}

/** The manifest paths to publish: every image of the final screens. @param {*} manifest @returns {string[]} */
const screenImages = (manifest) => [...new Set(finalScreens(manifest).flatMap((s) => [s.original, s.modified]).filter((p) => !!p))].map(String);

/**
 * One screen's Markdown, or '' when none of its images was published.
 * @param {{ key: string, caption: string, original: string|null, modified: string|null }} s
 * @param {Record<string, string>} images
 * @param {typeof WORDS.en} w
 */
function screenBlock(s, images, w) {
  const before = s.original ? images[s.original] : undefined;
  const after = s.modified ? images[s.modified] : undefined;
  if (!before && !after) return '';
  const caption = oneLine(redactBaseline(s.caption || s.key));
  const img = (/** @type {string} */ url, /** @type {string} */ alt) => `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" width="420">`;
  if (before && after) {
    return [`**${caption}**`, '', `| ${w.before} | ${w.after} |`, '|---|---|', `| ${img(before, `${caption} (${w.before})`)} | ${img(after, `${caption} (${w.after})`)} |`].join('\n');
  }
  if (after) return [`**${caption}**`, '', img(after, caption)].join('\n');
  return [`**${caption}** (${w.removed})`, '', img(/** @type {string} */ (before), caption)].join('\n');
}

/**
 * A text cut to a short block, through the secret scan.
 * @param {*} v
 * @param {typeof WORDS.en} w
 */
function shortText(v, w) {
  const text = redactBaseline(String(v ?? '').replace(/\r\n/g, '\n')).trimEnd();
  const lines = text.split('\n');
  let out = lines.slice(0, BLOCK_LINES).join('\n');
  if (out.length > BLOCK_CHARS) out = out.slice(0, BLOCK_CHARS);
  return out.length < text.length ? `${out}\n… (${w.cut})` : out;
}

/** A fenced code block whose fence is longer than any backtick run inside. @param {string} text */
function fenced(text) {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

/**
 * A command, request or log of the evidence step as a folded block; '' for an entry with nothing to show.
 * @param {*} e
 * @param {typeof WORDS.en} w
 */
function textBlock(e, w) {
  const command = shortText(e.command, w);
  const original = shortText(e.original, w);
  const modified = shortText(e.modified, w);
  if (!command && !modified && !original) return '';
  const title = oneLine(redactBaseline(String(e.title || e.command || e.kind || ''))) || String(e.kind || 'evidence');
  const parts = [`<details><summary>${escapeHtml(title)}</summary>`, ''];
  if (command) parts.push(fenced(command), '');
  if (original && modified) parts.push(`${w.before}:`, '', fenced(original), '', `${w.after}:`, '', fenced(modified), '');
  else if (modified || original) parts.push(fenced(modified || original), '');
  parts.push('</details>');
  return parts.join('\n');
}

/**
 * @param {{ manifest?: *, evidence?: *[], note?: string, images?: Record<string, string>, language?: string|null, mode?: string }} o
 * @returns {string}
 */
function evidenceSection({ manifest = null, evidence = [], note = '', images = {}, language = null, mode = 'on' }) {
  if (mode === 'off') return '';
  const w = wordsOf(language);
  const captured = manifest ? finalScreens(manifest) : [];
  const screens = mode === 'on' ? captured.map((s) => screenBlock(s, images || {}, w)).filter(Boolean) : [];
  const retained = mode === 'text' && captured.length ? w.retained : '';
  const gap = escapeHtml(shortText(note, w)).trim();
  const texts = (Array.isArray(evidence) ? evidence : [])
    .filter((e) => e && typeof e === 'object' && e.kind !== 'screenshot')
    .map((e) => textBlock(e, w))
    .filter(Boolean);
  if (!screens.length && !texts.length && !gap && !retained) return '';
  const open = screens.slice(0, OPEN_SCREENS);
  const folded = screens.slice(OPEN_SCREENS);
  const blocks = [START, w.heading, ...open];
  if (folded.length) blocks.push([`<details><summary>${w.more(folded.length)}</summary>`, '', folded.join('\n\n'), '', '</details>'].join('\n'));
  blocks.push(...texts);
  if (gap) blocks.push(gap);
  if (retained) blocks.push(retained);
  if (screens.length) blocks.push(`<sub>${w.simulated}</sub>`);
  blocks.push(END);
  return blocks.join('\n\n');
}

const SECTION = /\n*<!-- craftorio:evidence -->[\s\S]*?<!-- \/craftorio:evidence -->\n*/g;

/**
 * @param {string} body
 * @param {string} section
 * @returns {string}
 */
function withEvidenceSection(body, section) {
  const text = String(body || '').replace(/\r\n/g, '\n').replace(SECTION, '\n\n').trim();
  const add = String(section || '').trim();
  if (!add) return text ? `${text}\n` : '';
  // the footer: a `---` line (#427), or the quiet last line the engine writes (#612 pr-footer.js buildPrBody)
  const footer = [...text.matchAll(/^(?:---[ \t]*|<sub>🤖 .*)$/gm)].pop();
  if (!footer || footer.index === undefined) return `${text}${text ? '\n\n' : ''}${add}\n`;
  const before = text.slice(0, footer.index).trimEnd();
  return `${before}${before ? '\n\n' : ''}${add}\n\n${text.slice(footer.index)}\n`;
}

/**
 * The evidence section a body carries now (trimmed), '' when none: what a new round compares with.
 * @param {string} body
 */
function evidenceSectionOf(body) {
  const m = new RegExp(SECTION.source).exec(String(body || '').replace(/\r\n/g, '\n'));
  return m ? m[0].trim() : '';
}

/**
 * The edit of a body read from the platform that puts `section` in it (pr-closing.js ensurePrCloses `evidence`):
 * → { body, change: 'updated' | 'removed' }, null when the body already carries it.
 * @param {string} section
 * @returns {(body: string) => ({ body: string, change: string } | null)}
 */
function evidenceBodyEdit(section) {
  const want = String(section || '').trim();
  return (body) => (evidenceSectionOf(body) === want ? null : { body: withEvidenceSection(body, want), change: want ? 'updated' : 'removed' });
}

/**
 * What the section depends on (the final screens, the evidence step's answer, the project's choice, the PR): the
 * same fingerprint as the last publication means nothing to publish again (no second upload of the same round).
 * @param {{ runDir: string, evidence?: *[], note?: string, setting?: *, prUrl: string }} o
 */
function evidenceFingerprint({ runDir, evidence = [], note = '', setting = null, prUrl }) {
  let manifest = null;
  try { manifest = readEvidence(runDir); } catch { manifest = null; }
  const finals = (manifest?.images || []).filter((/** @type {*} */ x) => x.final).map((/** @type {*} */ x) => [x.path, x.captured_at, x.caption]);
  return crypto.createHash('sha256').update(JSON.stringify({ prUrl, setting: parsePrEvidence(setting), finals, evidence, ...(note ? { note } : {}) })).digest('hex').slice(0, 16);
}

/** @param {*} e */
const errorText = (e) => String(e?.stderr || e?.message || e).trim().split('\n')[0];

/**
 * GitHub: the images on the `pr-screenshots` branch, folder <number>/ replaced and the folders of PRs no longer open
 * removed (the pr-screenshots skill's updateBranch / pruneFolders / stageImages: git plumbing with an index of its
 * own, never forced) → { <manifest path>: URL by commit }.
 * @param {*} p the platform adapter
 * @param {{ host: string, repo: string, id: number|string }} t
 * @param {{ runDir: string, dir: string, files: string[], cli: (c: { cli: string, args: string[] }) => Promise<*> }} o
 */
async function publishOnBranch(p, t, { runDir, dir, files, cli }) {
  if (!dir) throw new Error('no repository folder to push the images from');
  const { openListCommand, pruneFolders, stageImages, updateBranch } = publishScript();
  const target = { host: t.host, project: t.repo, number: Number(t.id) };
  // the open PRs, read first through the run's CLI (the branch is written synchronously): a read that fails prunes
  // only this PR's folder
  const list = openListCommand(p.short, target);
  /** @type {{ out?: string, error?: * }} */
  const open = await Promise.resolve(cli({ cli: list.cmd, args: list.args })).then((out) => ({ out: String(out ?? '') }), (error) => ({ error }));
  const openCli = () => { if (open.error) throw open.error; return open.out; };
  const abs = files.map((rel) => path.join(runDir, rel));
  const r = updateBranch({ cwd: dir, remote: 'origin', branch: BRANCH }, (/** @type {{ git: (args: string[]) => string }} */ { git }) => {
    pruneFolders(git, p.short, target, openCli);
    return { message: `Evidence for #${t.id}`, stored: stageImages(git, String(t.id), abs) };
  });
  if (!r.commit) throw new Error('nothing was pushed');
  return Object.fromEntries(files.map((rel, i) => [rel, p.evidenceImageUrl(t, { commit: r.commit, file: r.stored.get(abs[i]) })]));
}

/**
 * A multipart/form-data body with one `file` field (the uploads endpoint takes a file, never a text field).
 * @param {string} file @param {string} boundary
 */
function uploadForm(file, boundary) {
  const name = path.basename(file).replace(/["\r\n]/g, '_');
  return Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    fs.readFileSync(file),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
}

/**
 * GitLab: each image uploaded to the project (its multipart body written to a temporary file, removed after) →
 * { <manifest path>: URL }; an upload that fails is a warning.
 * @param {*} p
 * @param {{ host: string, repo: string }} t
 * @param {{ runDir: string, files: string[], cli: (c: { cli: string, args: string[] }) => Promise<*>, warnings: string[] }} o
 */
async function publishUploads(p, t, { runDir, files, cli, warnings }) {
  /** @type {Record<string, string>} */
  const images = {};
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-evidence-'));
  try {
    for (const rel of files) {
      const abs = path.join(runDir, rel);
      try {
        const boundary = `craftorio-${crypto.randomBytes(12).toString('hex')}`;
        const form = path.join(tmp, `${path.basename(abs)}.form`);
        fs.writeFileSync(form, uploadForm(abs, boundary));
        const url = p.parseEvidenceUpload(String(await cli(p.evidenceUploadCommand(t, { file: abs, form, boundary })) ?? ''), t);
        if (url) images[rel] = url;
        else warnings.push(`could not upload ${path.basename(rel)}: the answer had no link`);
      } catch (e) {
        warnings.push(`could not upload ${path.basename(rel)}: ${errorText(e)}`);
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return images;
}

/**
 * @param {{ runDir?: string, dir?: string, prUrl: string, platform?: string, visibility?: string|null, setting?: *,
 *   language?: string|null, evidence?: *[], note?: string, cli: (c: { cli: string, args: string[] }) => Promise<*> }} o
 * @returns {Promise<{ section: string, published: string[], warnings: string[] }>}
 */
async function publishPrEvidence({ runDir = '', dir = '', prUrl, platform, visibility = null, setting, language = null, evidence = [], note = '', cli }) {
  /** @type {string[]} */
  const warnings = [];
  const mode = prEvidenceMode({ setting, visibility });
  if (mode === 'off') return { section: '', published: [], warnings };
  let manifest = null;
  try { manifest = runDir ? readEvidence(runDir) : null; } catch (e) { warnings.push(`could not read the evidence: ${errorText(e)}`); }
  /** @type {Record<string, string>} */
  let images = {};
  const files = mode === 'on' ? screenImages(manifest) : [];
  if (files.length) {
    try {
      const found = parseTarget(prUrl);
      const p = resolvePlatform(platform || found?.platform);
      const t = p.parseTargetUrl(prUrl);
      if (!t) throw new Error(`${prUrl || '(none)'} is not a pull/merge request URL`);
      if (p.evidenceImageUrl) images = await publishOnBranch(p, t, { runDir, dir, files, cli });
      else if (p.evidenceUploadCommand) images = await publishUploads(p, t, { runDir, files, cli, warnings });
      else throw new Error(`${p.label || p.id} has no place for the images`);
    } catch (e) {
      images = {};
      warnings.push(`could not publish the evidence images of ${prUrl}: ${errorText(e)}`);
    }
  }
  let section = '';
  try { section = evidenceSection({ manifest, evidence, note, images, language, mode }); } catch (e) { warnings.push(`could not write the evidence section: ${errorText(e)}`); }
  return { section, published: Object.keys(images), warnings };
}

/**
 * The PR/MR's repository visibility through its adapter (repoInfoCommand / parseVisibility), null when unknown.
 * The same read as domains/run/run-pr.js readRepoVisibility, for a PR URL: the engine area may not require the
 * domains' run module (scripts/layers.js, the frozen module cycle).
 * @param {string} prUrl
 * @param {(cli: string, args: string[]) => Promise<*>} exec → stdout
 * @returns {Promise<string|null>}
 */
async function prRepoVisibility(prUrl, exec) {
  try {
    const t = parseTarget(prUrl);
    if (!t) return null;
    const p = resolvePlatform(t.platform);
    if (!p.parseVisibility) return null;
    const c = p.repoInfoCommand(t.repo);
    const out = await exec(c.cli, [...c.args, ...p.apiHostArgs({ host: t.host })]);
    return knownVisibility(p.parseVisibility(JSON.parse(String(out || '{}'))));
  } catch { return null; }
}

module.exports = {
  evidenceBodyEdit,
  evidenceFingerprint,
  evidenceSection,
  evidenceSectionOf,
  prEvidenceMode,
  prRepoVisibility,
  publishPrEvidence,
  withEvidenceSection,
};
