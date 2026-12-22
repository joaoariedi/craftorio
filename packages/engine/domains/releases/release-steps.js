// @ts-check
// `type: release_version` (#325, #46): a release run's version, written and committed before its suites
// (`runReleaseVersionStep`; `runProductVersion` for a product the repository declares), and the tag before
// the release (`previousReleaseTag`, #378); `type: release_notes` (#224): the product's changelog section,
// drafted from what the version step read (`runReleaseNotesStep`), its summary and translation written by the
// step's agent in a real run (`releaseNotesTurn`). packages/engine/domains/releases/releases.js
// does the work, through the run's machine adapter (`this.machine`, #353; release-machine.js). The steps join the
// run through its step registry (engine/run/step-registry.js, #177).

'use strict';

const { tryGit } = require('../../engine/git-exec');
const fs = require('fs');
const path = require('path');
const { escapeRegExp } = require('../../engine/source-text');
const { previousTag } = require('./release-city');
const { ownerSection } = require('./release-notes');
const {
  productOf,
  releaseNotesFiles,
  releaseSemver,
  releaseTagOf,
  rootRelease,
  writeReleaseNotes,
} = require('./releases');
const Language = require('@craftorio/shared/language');
const TimeZone = require('@craftorio/shared/time-zone');
const { extractJson, validateSchema } = require('../../engine/run/outputs');
const { render } = require('../../engine/run/templates');

// #378: the tag before the release `version` (release.yaml's `previous_version` output, the `since`
// a refactor-proposals stage reads), as the Release city tab names it (packages/engine/domains/releases/release-city.js
// previousTag: semver order for a semver name, even before Ship tags it); a name that is not a
// semver and not tagged yet: the newest tag reachable from HEAD. '' without a git checkout or a tag
async function previousReleaseTag(dir, version) {
  if (!dir || !fs.existsSync(dir)) return '';
  const tag = await previousTag(dir, version);
  if (tag || releaseSemver(version)) return tag || '';
  return (await tryGit(['describe', '--tags', '--abbrev=0', 'HEAD'], dir, { timeout: 30000 })) || '';
}

const methods = {
  // `type: release_version` (#325, release.yaml before the suites): the release's version written into
  // the project's package.json and committed on the run's branch (packages/engine/domains/releases/releases.js writeReleaseVersion).
  // Never fails the run: a name that is not a semver, no package.json, nothing to change or a git
  // error is said in the output and the log. Only in the run's own worktree (never the owner's
  // checkout); a simulation writes nothing and says what it would set.
  // #46: a repository that declares products releases one (`product`): its own version command, tag and
  // last release, and what cannot be released stops the run here (runProductVersion throws).
  async runReleaseVersionStep(step) {
    const dir = render(String(step.dir ?? '{{ worktree_dir }}'), this.ctx).trim();
    const version = render(String(step.version ?? ''), this.ctx).trim();
    const branch = step.branch ? render(String(step.branch), this.ctx).trim() : null;
    const asked = render(String(step.product ?? ''), this.ctx).trim();
    const product = productOf(dir, asked);
    if (product) return this.runProductVersion(step, { dir, product, version, branch });
    if (asked) this.emitEvent('log', { level: 'warn', kind: 'release_version', step_id: step.id, message: `${step.id}: the repository declares no products: the product ${asked} is ignored` });
    const none = (reason) => ({ written: false, from: null, to: null, files: [], commit: null, reason });
    let r;
    let error = false;
    const simulated = this.machine.simulated;
    try {
      r = !simulated && !this.worktree
        ? none('The run has no worktree of its own: the version is not written in the repository folder.')
        : await this.machine.writeReleaseVersion({ dir, version, branch });
    } catch (e) {
      error = true;
      r = none(`The version could not be written: ${e.message}`);
    }
    // what ships with the release (a simulation: what a real run would write)
    const change = r.written || (simulated && r.files.length) ?`package.json ${r.from || '(no version)'} → ${r.to}` : '';
    // #314: the tag Ship makes (the repository's tag prefix), also when nothing could be written
    const tag = r.tag ?? await releaseTagOf(dir, version);
    const output = { kind: 'release_version', status: r.written ? 'written' : 'unchanged', version, ...r, tag, change, previous_version: await previousReleaseTag(dir, version), message: r.reason };
    this.emitEvent('log', { level: error ? 'warn' : 'info', kind: 'release_version', step_id: step.id, message: `${step.id}: ${r.reason}` });
    return output;
  },

  // #46: the version of the chosen product (packages/engine/domains/releases/releases.js writeProductVersion), the
  // tag Ship makes and its merged issues with no changeset, said in the log before the suites.
  async runProductVersion(step, { dir, product, version, branch }) {
    if (!this.machine.simulated && !this.worktree) throw new Error(`The run has no worktree of its own: the version of ${product.id} is not written in the repository folder.`);
    const { reason, ...r } = await this.machine.writeProductVersion({ dir, product, version, branch, passthrough: this.envPassthrough() });
    const log = (level, message) => this.emitEvent('log', { level, kind: 'release_version', step_id: step.id, message: `${step.id}: ${message}` });
    log('info', reason);
    const missing = r.missing_changesets.map((n) => `#${n}`).join(', ');
    if (missing) log('warn', `Merged issues of ${product.id} with no changeset${r.previous_version ? ` since ${r.previous_version}` : ''}: ${missing}`);
    return { kind: 'release_version', status: r.written ? 'written' : 'unchanged', version, ...r, message: reason };
  },

  // `type: release_notes` (#224, release.yaml right after `version`): the product's release notes, drafted
  // from what the version step read (its merged issues and changesets, before its command consumed them)
  // and written to the product's `changelog` files on the run's branch (packages/engine/domains/releases/releases.js
  // writeReleaseNotes). `notes`: the files and the source's section as written, which the Ship gate shows. A
  // product released as it is (no version commit) is skipped; a simulation writes nothing and says what it would write.
  // #685: a repository with no products is a single one (releases.js rootRelease): its root CHANGELOG.md gets the
  // section from what merged since its last tag (an Unreleased section becomes it); no CHANGELOG.md, a name that is
  // not a semver or a section of the version written by hand: skipped, said. `owner_notes` (the notes saved on the
  // Releases screen, release.yaml's release_notes) is the source file's section when given, instead of the draft.
  // Items: each merged issue with its real title from `titles` ("#n Title" lines, release.yaml's
  // `issue_titles` input the app fills from the next release), the commit's subject only as a fallback.
  // In a real run with an `agent`, one turn of it (one paid call per release) rewrites the draft's summary
  // line and its translations (releaseNotesTurn); a failed turn keeps the draft, with a warning.
  async runReleaseNotesStep(step) {
    const log = (level, message) => this.emitEvent('log', { level, kind: 'release_notes', step_id: step.id, message: `${step.id}: ${message}` });
    // the last release_version step's output, whatever its id (a cloned workflow may rename it)
    const versions = Object.values(this.ctx.steps || {}).map((s) => s?.output).filter((o) => o?.kind === 'release_version');
    if (!versions.length) log('warn', 'No release_version step ran before this one: release notes need the version step\'s output.');
    const dir = render(String(step.dir ?? '{{ worktree_dir }}'), this.ctx).trim();
    const branch = step.branch ? render(String(step.branch), this.ctx).trim() : null;
    // #685: the notes the owner saved on the Releases screen (release.yaml's release_notes input)
    const ownerNotes = step.owner_notes ? render(String(step.owner_notes), this.ctx).trim() : '';
    const v = versions[versions.length - 1] || null;
    const release = v?.product ? this.productNotesRelease(v, dir) : await this.rootNotesRelease(v, dir, ownerNotes);
    if (release.skip) {
      log('info', release.skip);
      return { kind: 'release_notes', status: 'skipped', notes: '', files: [], written: false, commit: null, message: release.skip };
    }
    const { product, version } = release;
    const titles = titleLines(step.titles ? render(String(step.titles), this.ctx) : '');
    const issues = release.merged.map((i) => ({ ...i, title: titles.get(Number(i.number)) || i.title }));
    const date = TimeZone.dayKey(new Date(), null);
    const draft = { dir, product, version, date, previous: release.previous, issues, changesets: release.changesets, branch };
    // #685: the notes the owner saved on the Releases screen are the ones written (the source file); else the agent's
    const owner = ownerSection({ notes: ownerNotes, version, date });
    if (owner) log('info', 'The notes saved on the Releases screen are written as the changelog section.');
    const sections = owner ? { [releaseNotesFiles(product)[0]]: owner } : step.agent && !this.machine.simulated ? await this.releaseNotesTurn(step, draft, log) : {};
    const r = await this.machine.writeReleaseNotes({ ...draft, sections });
    const names = r.files.map((f) => f.file).join(', ');
    const notes = `Release notes, ${r.written ? 'written to' : this.machine.simulated ? 'a simulation: not written, a real run writes them to' : 'in'} ${names}:\n\n${r.files[0]?.section || ''}`.trim();
    log('info', r.reason);
    log('info', notes);
    return {
      kind: 'release_notes', status: r.written ? 'written' : 'unchanged', notes,
      files: r.files.map((f) => f.file), sections: Object.fromEntries(r.files.map((f) => [f.file, f.section])),
      written: r.written, commit: r.commit, message: r.reason,
    };
  },

  // #46: a product's release notes: the version step's merged issues and changesets; { skip } when it is released as
  // it is or has no version
  productNotesRelease(v, dir) {
    if (!v.to) return { skip: `${v.product} has no version to release: no release notes are written.` };
    // released as it is (#46): the version was there already, and so is its changelog
    if (v.from && v.from === v.to) return { skip: `${v.product} is at ${v.to} already, released as it is: its changelog is left as it is.` };
    if (!this.machine.simulated && !this.worktree) throw new Error(`The run has no worktree of its own: the release notes of ${v.product} are not written in the repository folder.`);
    const product = productOf(dir, v.product);
    if (!product) throw new Error(`The repository declares no product "${v.product}": its release notes cannot be written.`);
    return { product, version: v.to, previous: v.previous_version || '', merged: v.merged || [], changesets: v.changesets || [] };
  },

  // #685: a repository with no products is a single one: its root CHANGELOG.md, what merged since its last tag
  // (releases.js rootRelease); { skip } with no version, a name that is not a semver, no CHANGELOG.md (none is
  // created) or a section of the version written by hand (unless the owner saved notes)
  async rootNotesRelease(v, dir, ownerNotes) {
    if (!v) return { skip: 'No release version: no release notes are written.' };
    const version = v.to || releaseSemver(v.version || '');
    if (!version) return { skip: `The release's name "${v.version || ''}" is not a semver version: no changelog section is written.` };
    if (!this.machine.simulated && !this.worktree) throw new Error('The run has no worktree of its own: the release notes are not written in the repository folder.');
    const root = dir && fs.existsSync(dir) ? await rootRelease(dir, version) : null;
    if (!root) return { skip: `The project has no CHANGELOG.md: no release notes are written (none is created). Add a CHANGELOG.md to get a ## [${version}] section with each release.` };
    if (hasSection(dir, version) && !ownerNotes) return { skip: `CHANGELOG.md already has a section for ${version}: it is left as it is.` };
    return { product: root.product, version, previous: root.previous_version || v.previous_version || '', merged: root.merged || [], changesets: root.changesets || [] };
  },

  // #224: the notes writer's turn (a real run only): the deterministic draft of each changelog file in its
  // prompt, its answer the files' sections ({ sections: { <file>: <section> } }) with a one-line summary
  // and a translated pt-BR section. A failed turn or an unusable answer keeps the draft (never fails the run).
  async releaseNotesTurn(step, draft, log) {
    const { files } = await writeReleaseNotes({ ...draft, mock: true });
    const schema = { type: 'object', required: ['sections'], properties: { sections: { type: 'object', additionalProperties: { type: 'string' } } } };
    // #580 a translation is asked only of a product whose changelog files differ in language (its `.pt-BR.md` copy)
    const translated = files.filter((f, i) => i > 0 && f.language !== files[0].language);
    const translate = translated.length ? ` translate the whole section of ${translated.map((f) => `${f.file} into ${Language.labelOf(f.language)}`).join(', ')};` : '';
    const prompt = [
      `Write the release notes of ${draft.product.id} ${draft.version}${draft.previous ? ` (since ${draft.previous})` : ''}: one section per changelog file below, drafted from the merged issues and their changesets.`,
      `Keep each section's heading line, its sections by type (Breaking changes / Features / Fixes / Performance / Other${translated.length ? ', or their translation' : ''}; each item under its issue's type) and every \`#n\`; replace the summary line (\`> ...\`) with a one-line, user-facing summary of the release; reword the items for users;${translate} Do not edit any file: answer only.`,
      ...files.map((f) => `### ${f.file} (${f.language})\n\n${f.section}`),
      '---\nAt the end of your response you MUST include a ```json block with an object that validates against this JSON Schema (`sections`: the section of each file, by its path above):\n```json\n'
        + `${JSON.stringify(schema, null, 2)}\n\`\`\``,
    ].join('\n\n');
    log('info', `${step.agent} writes the summary line and the translation of the drafted notes (one model call).`);
    try {
      const res = await this.sendToAgent(step.agent, prompt, { stepId: step.id, hint: { stepId: step.id, schema, agent: step.agent, sequences: this.mockSequences } });
      const output = extractJson(res.text);
      const errors = validateSchema(output, schema);
      if (errors.length) throw new Error(`the answer does not match the schema: ${errors.join('; ')}`);
      return output.sections;
    } catch (e) {
      log('warn', `The notes writer's turn failed (${e.message}): the drafted notes are written instead.`);
      return {};
    }
  },
};

// #685: the root CHANGELOG.md already has a section of `version` (written by hand): it is left as it is
function hasSection(dir, version) {
  try {
    const text = fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
    return new RegExp(`^## \\[?${escapeRegExp(version)}\\]?(\\s|$)`, 'm').test(text);
  } catch { return false; }
}

// #224: "#n Title" lines as a Map of issue number → title
const titleLines = (text) => new Map(String(text || '').split(/\r?\n/)
  .flatMap((l) => {
    const m = /^\s*#(\d+)\s+(.+?)\s*$/.exec(l);
    return m ? [[Number(m[1]), m[2]]] : [];
  }));

module.exports = {
  methods,
};
