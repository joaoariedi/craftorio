// Write doc (#647, craftorio-docs intents/2026-10-31-write-doc/spec.md R2, R3, R5, R9, R13): the pure rules of the document
// editor, promoted from the phase-0 spike (poc/doc-editor-model.js). It reads no file and no DOM: it
// gets the markdown as strings.
// - selectionPayload({ selection: { file, src, text }, source: { file, markdown },
//   translation: { file, markdown } }): { file, anchor, lines: { start, end }, passage,
//   context: { before, after }, version }, always about the English source:
//   - selection.src is the block's data-src ("41-52"), in the file the person selected in;
//   - a selection in the source: the selected text when the block holds it, else the whole block;
//   - a selection in the translation maps to the source: same section (a heading by its order, a
//     **R2.** / **D3.** paragraph by its label), the block of the same order inside it, or the
//     whole source section when the two sections do not have the same number of blocks;
//   - anchor: <doc>-r2 for a labelled section, <doc>-<slug of the English heading> for a heading
//     (a repeated heading gets -2, -3…);
//   - context: up to 200 characters of the source on each side of the passage;
//   - version: a hash of the source markdown (FNV-1a, 32 bits, hex), the same from both languages.
// - blocks(markdown): [{ start, end, heading }], the runs of non-empty lines (a heading is a block on
//   its own, a fenced code block is one block whatever its empty lines), front matter left out; 1-based.
// - sections(markdown, blocks): [{ key, title, label, name, slug, blocks }], a new one at each heading
//   and each labelled paragraph; name: the bold text after the label ("**R1. Documents.**" → Documents).
// - lintDoc({ kind: 'intent' | 'spec' | 'plan' (#633), markdown, exists?, translated? }): { ok, problems: [{ rule, message, line? }] },
//   rules front-matter (#580 `translated: false`, a document without a translation: no `translation:` field asked),
//   section (the playbook's sections, SECTION_NAMES: [English, Português (Brasil)] each, a source only), requirements (R1, R2…
//   in order), recommended (a decision without its **Recommended:** line, #327 or its **Chosen:** /
//   **Escolhido:** line, isChosenLine), image (a missing file).
//   #299 the document's stage is `stage:` or, in a documents repository (craftorio-docs, where `stage` is the
//   initiative's stage of the lead file), `doc_stage:`, one of DOC_STAGES (wins over `stage` when both are set).
// - decisionEnd(rows, at) (#806): the index after a decision's rows (rows[at] its row), up to the next heading or
//   decision (a **D3.** row or a NUMBERED_QUESTION, an older Intent's `1. <question>?`).
// - lintTranslation(sourceMd, translationMd): [{ rule: 'translation', message }] when the headings or
//   the labels of the pair differ.
// - frontMatter(markdown): { key: value } of the front matter.
// - setFrontMatter(markdown, fields): those keys replaced or added, every other line unchanged.
// - replaceLines(markdown, { start, end }, text): 1-based inclusive lines replaced, the rest unchanged.
// - selectionAnswer(markdown, { start, end }, text) (#858): { text, outside } the writer's answer to a request on those
//   lines reduced to what replaces them (an answer holding the whole document gives its counterpart of the selected
//   lines only); outside: the lines it changed elsewhere, never applied.
// - lcsTable(a, b) (#858): the longest common subsequence table of two lists (lines, or the diff's words).
// - version(markdown): the hash above.
// - itemName(title): a work item's folder name (accents dropped, lowercase, a-z0-9 runs joined by '-', 100 characters).
// - alignedLines(sourceMd, translationMd, { start }): { start, end } of the translation that match
//   the source block at that line (the alignment rule above, source to translation), null without a match.
// - ACCEPTED: { intent: 'accepted', spec: 'signed off', plan: 'accepted' }, the status past the SDLC gate.
// #702 the Build and Test stages' tables (sdlc-record's record_docs step, the Documents' list):
// - tableCell(value): one markdown table cell (whitespace joined, `|` escaped);
// - progressRows(markdown): [{ index, cells }] of the plan's `## Progress` (`## Progresso`) table, its
//   body rows only (index: 0-based line of the markdown);
// - rowDone(row) (#290): a progressRows row whose Status cell is `done` / `feito`;
// - planBuilt(markdown): every Progress row done (rowDone), at least one row;
// - planStatus(markdown): the plan's effective status, `built` when planBuilt, else its front matter's
//   `status` without an inline `# comment` ('' without one);
// - issueRef(value) (#12): an `issue:` front matter value (quotes dropped) → { text, repo, number, epic:
//   { repo, number } | null } (its first `[owner/repo]#N` or issue URL, `url` set for a URL, the epic from
//   `epic owner/repo#N` or `epic <URL>`), null without one;
// - isItemName(name): a work item's folder name (letters, digits, `.`, `_`, `-`, 100 characters, no `..`);
// - #182 a work item's folder is `YYYY-MM-DD-<name>` (its creation day): itemDate(id) → 'YYYY-MM-DD' or
//   '' when undated; itemLabel(id) → the name without the date; localDay(d?) → the machine's local
//   calendar day; datedItem(name, day?) → `<day>-<name>` (an already dated id kept); pickItem(names,
//   item) → the folder among `names` an id reads: the exact one, else the dated one whose name is the
//   old undated id (the newest), else null; itemFor(names, name, day?) → the folder a new document of
//   `name` goes to: an existing one of the same name (dated another day, or by its old id), else
//   `<day>-<name>` (a second Enrich of an issue reopens its spec);
// - addTableRow(markdown, headings, row): the row in the first table of the section titled one of
//   `headings` (`## …` lines), in place of its "nothing yet" row (every cell `—` but the last), else
//   after its last row; the markdown unchanged without that section.
// - #319 itemState(item), filterCounts(items): a work item's state on the Documents cards (doc-item-state.js).
// - #376 scoreQuality(score) and VERDICT_KEYS: the reviewer's score as good / acceptable / weak and its words' keys
//   (the editor's verdict and the plan's sign-off band read them from here).
// - #566 isWriteDocRun(run): a run row of the write-doc workflow (the Home's way back to the document, docs-run.js's
//   past runs).
// - #741 isDocItemRun(run): a write-doc run of a Documents screen item (inputs.item), on hold in the run queue.
// - #797 the plan's parts an issue made from a step carries (docs-signoff.js issueBody): planFiles(markdown) → the
//   paths of `## Files that change` / `## Arquivos que mudam` ([] without it); planProof(markdown) → the parts of
//   `## Proof` / `## Prova` (its list items, else its paragraphs); stepFiles(files, step) → the files the step names
//   ([] when none; the preview's per-step count); stepPlan({ files, proof }, step) → { files, proof }:
//   the files the step names (all of them when it names none) and the Proof's parts about them or its requirements
//   (else the whole Proof) as one sentence ('' without a Proof).
// - bodyRows(markdown): [{ text, line, fenced }] the body's lines, front matter left out; alignRows(a, b): [[i, j]] the
//   equal lines of two lists, in order.
// - #829 automaticReviewSignature(markdown): what the automatic review may not change, as one string; #894
//   protectedRows(markdown): the body's rows with the `kind` that protects each (doc-automatic-review.js reads them).
// Browser: window.DocModel; Node: module.exports.
(function (root) {
  'use strict';

  const CONTEXT = 200;
  const HEADING = /^(#{1,6}) /;
  const LABEL = /^\*\*([RD]\d+)\./;
  // the label and its bold name, "**R1. Documents screen.**"
  const LABEL_NAME = new RegExp(`${LABEL.source}\\s*([^*]*?)\\.?\\s*\\*\\*`);
  const FENCE = /^\s*(```|~~~)/;
  // the playbook's sections per document, [English, Português (Brasil)] in order (the Documents service's skeletons)
  const SECTION_NAMES = {
    intent: [
      ['Problem', 'Problema'],
      ['Proposed outcome', 'Resultado proposto'],
      ['Affected users and systems', 'Usuários e sistemas afetados'],
      ['Constraints', 'Restrições'],
      ['Open questions', 'Perguntas em aberto'],
    ],
    spec: [
      ['Requirements', 'Requisitos'],
      ['Design', 'Design'],
      ['Areas of concern', 'Pontos de atenção'],
      ['Open questions', 'Perguntas em aberto'],
    ],
    // #633: the plan (skills/plan-writing), the developer's brief replaced
    plan: [
      ['Files that change', 'Arquivos que mudam'],
      ['Order of work', 'Ordem do trabalho'],
      ['Risks', 'Riscos'],
      ['Proof', 'Prova'],
    ],
  };
  const FRONT_MATTER_KEYS = ['item', 'stage', 'status', 'date'];
  // #299 the values of a document's `doc_stage:` (a documents repository's per-document stage)
  const DOC_STAGES = ['plan', 'design', 'build', 'test', 'deploy', 'maintain'];
  // #702 a work item's folder name under docs/work/ (isItemName adds: no `..`)
  const ITEM_NAME = /^[a-z0-9][a-z0-9._-]{0,99}$/i;
  // the status of a document past its SDLC gate (Accept intent, Sign off spec, #633 Accept plan)
  const ACCEPTED = { intent: 'accepted', spec: 'signed off', plan: 'accepted' };
  const RECOMMENDED = /\*\*(Recommended|Recomendado):\*\*/;
  // #327 an answered decision's line (the decision cards record it in place of the open question)
  const CHOSEN = /\*\*(Chosen|Escolhido):\*\*/;
  const IMAGE = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

  // [{ text, offset }] per line, offsets into the raw markdown (a trailing \r stays out of text).
  function lines(markdown) {
    const out = [];
    let offset = 0;
    for (const raw of markdown.split('\n')) {
      out.push({ text: raw.replace(/\r$/, ''), offset });
      offset += raw.length + 1;
    }
    return out;
  }

  function frontMatterEnd(rows) {
    if (!rows.length || rows[0].text !== '---') return 0;
    for (let i = 1; i < rows.length; i += 1) if (rows[i].text === '---') return i + 1;
    return 0;
  }

  // The body's lines with their 1-based number and whether they sit inside a fenced code block.
  function bodyRows(markdown) {
    const rows = lines(markdown);
    const out = [];
    let fenced = false;
    for (let i = frontMatterEnd(rows); i < rows.length; i += 1) {
      const fence = FENCE.test(rows[i].text);
      out.push({ text: rows[i].text, line: i + 1, fenced: fenced || fence });
      if (fence) fenced = !fenced;
    }
    return out;
  }

  function blocks(markdown) {
    const out = [];
    let current = null;
    for (const row of bodyRows(markdown)) {
      const { text } = row;
      if (!row.fenced && !text.trim()) { current = null; continue; }
      if (!row.fenced && HEADING.test(text)) {
        out.push({ start: row.line, end: row.line, heading: text.replace(/^#+\s*/, '').trim() });
        current = null;
        continue;
      }
      if (current) current.end = row.line;
      else { current = { start: row.line, end: row.line, heading: null }; out.push(current); }
    }
    return out;
  }

  // The key matches a section across languages: h<order> for a heading, the label for a paragraph.
  function sections(markdown, list = blocks(markdown)) {
    const rows = lines(markdown);
    const out = [];
    const seen = {};
    const slugs = {};
    let headings = 0;
    let current = null;
    for (const block of list) {
      const label = block.heading === null && (rows[block.start - 1].text.match(LABEL) || [])[1];
      if (block.heading !== null || label || !current) {
        let key = 'top';
        let headingSlug = null;
        if (block.heading !== null) {
          headings += 1;
          key = `h${headings}`;
          headingSlug = slug(block.heading);
          slugs[headingSlug] = (slugs[headingSlug] || 0) + 1;
          if (slugs[headingSlug] > 1) headingSlug = `${headingSlug}-${slugs[headingSlug]}`;
        } else if (label) key = label.toLowerCase();
        seen[key] = (seen[key] || 0) + 1;
        if (seen[key] > 1) key = `${key}-${seen[key]}`;
        const name = label ? ((rows[block.start - 1].text.match(LABEL_NAME) || [])[2] || '').trim() || null : null;
        current = { key, title: block.heading, label: label ? label.toLowerCase() : null, name, slug: headingSlug, blocks: [] };
        out.push(current);
      }
      current.blocks.push(block);
    }
    return out;
  }

  function version(markdown) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < markdown.length; i += 1) {
      hash ^= markdown.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
  }

  function slug(text) {
    return String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  // A work item's folder name (docs/work/<item>/) from its title: the Documents' New item and Discovery's Shape card (#648)
  function itemName(title) {
    return slug(title).slice(0, 100).replace(/-+$/, '');
  }

  function docName(file) {
    return String(file).split('/').pop().replace(/\.md$/, '');
  }

  function anchor(file, section) {
    const doc = docName(file);
    if (section.label) return `${doc}-${section.key}`;
    if (section.title) return `${doc}-${section.slug}`;
    return doc;
  }

  // { section, index } of the block that holds the line.
  function locate(list, line) {
    for (const section of list) {
      const index = section.blocks.findIndex((b) => b.start <= line && line <= b.end);
      if (index >= 0) return { section, index };
    }
    return null;
  }

  // The lines in the other language's section of the block found in this one: aligned by order (a
  // heading always maps to its heading, whatever follows it), else the whole section.
  function alignedBlock(found, target) {
    if (target.blocks.length === found.section.blocks.length || (found.index === 0 && found.section.title !== null)) {
      const { start, end } = target.blocks[found.index];
      return { start, end };
    }
    return { start: target.blocks[0].start, end: target.blocks[target.blocks.length - 1].end };
  }

  // The translation's lines that match these source lines (the rule above), null without a match.
  function alignedLines(sourceMd, translationMd, { start }) {
    const found = locate(sections(sourceMd), Number(start));
    const target = found && sections(translationMd).find((s) => s.key === found.section.key);
    return target ? alignedBlock(found, target) : null;
  }

  function span(rows, start, end) {
    const from = rows[start - 1].offset;
    const to = rows[end - 1].offset + rows[end - 1].text.length;
    return { offset: from, length: to - from };
  }

  function selectionPayload({ selection, source, translation }) {
    const inTranslation = translation && selection.file === translation.file;
    const selected = inTranslation ? translation.markdown : source.markdown;
    const line = Number(String(selection.src).split('-')[0]);
    const selectedSections = sections(selected);
    const found = locate(selectedSections, line);
    if (!found) throw new Error(`no block at line ${line} of ${selection.file}`);

    const md = source.markdown;
    const rows = lines(md);
    const sourceSections = sections(md);
    const target = inTranslation
      ? sourceSections.find((s) => s.key === found.section.key) || sourceSections[selectedSections.indexOf(found.section)]
      : found.section;
    if (!target) throw new Error(`no source section for ${found.section.key} in ${source.file}`);

    let start;
    let end;
    let at;
    if (!inTranslation) {
      const block = found.section.blocks[found.index];
      ({ start, end } = block);
      at = span(rows, start, end);
      const inside = selection.text ? md.slice(at.offset, at.offset + at.length).indexOf(selection.text) : -1;
      if (inside >= 0) at = { offset: at.offset + inside, length: selection.text.length };
    } else {
      ({ start, end } = alignedBlock(found, target));
      at = span(rows, start, end);
    }

    return {
      file: source.file,
      anchor: anchor(source.file, target),
      lines: { start, end },
      passage: md.slice(at.offset, at.offset + at.length),
      context: {
        before: md.slice(Math.max(0, at.offset - CONTEXT), at.offset),
        after: md.slice(at.offset + at.length, at.offset + at.length + CONTEXT),
      },
      version: version(md),
    };
  }

  function frontMatter(markdown) {
    const rows = lines(markdown);
    const end = frontMatterEnd(rows);
    const out = {};
    for (let i = 1; i < end - 1; i += 1) {
      const at = rows[i].text.indexOf(':');
      if (at > 0) out[rows[i].text.slice(0, at).trim()] = rows[i].text.slice(at + 1).trim();
    }
    return out;
  }

  // [{ level, text, line }] and [{ label, line }] of the body, fenced code left out.
  function outline(markdown) {
    const headings = [];
    const labels = [];
    for (const row of bodyRows(markdown)) {
      if (row.fenced) continue;
      const h = row.text.match(HEADING);
      if (h) headings.push({ level: h[1].length, text: row.text.replace(/^#+\s*/, '').trim(), line: row.line });
      const l = row.text.match(LABEL);
      if (l) labels.push({ label: l[1], line: row.line });
    }
    return { headings, labels };
  }

  // an open decision's row, as the writers write it (**D1. <question>**), outside code blocks:
  // the lint's Recommended rule and decisionCount (#319) read the same rows
  function isDecisionRow(row) {
    return !row.fenced && /^\*\*D\d+\./.test(row.text);
  }

  // an older Intent's numbered question (`1. <question>?`, its alternatives in it): a decision in an Open questions section
  const NUMBERED_QUESTION = /^\s*(\d+)[.)]\s+([^~].*\?)\s*$/;

  // #806 where a decision's rows end, in plain lines (`rows`, the decision's row at index `at`): the index of the next
  // heading or the next decision (a `**D<n>.` row or a numbered question), rows.length at the end; the reader's open
  // decision (docs-page.js) and a recorded choice's place (docs-decisions.js) read the same rows
  function decisionEnd(rows, at) {
    let end = at + 1;
    while (end < rows.length && !HEADING.test(rows[end]) && !/^\*\*D\d+\./.test(rows[end]) && !NUMBERED_QUESTION.test(rows[end])) end += 1;
    return end;
  }

  // #327 a line that records a decision's answer (the decision cards' "Record N decisions" writes it)
  function isChosenLine(text) {
    return CHOSEN.test(String(text || ''));
  }

  // #327 the texts of the decision at body[i]: its row and the rows up to the next heading or label
  function decisionTexts(body, i) {
    const out = [body[i].text];
    for (let j = i + 1; j < body.length; j += 1) {
      const next = body[j];
      if (!next.fenced && (HEADING.test(next.text) || LABEL.test(next.text))) break;
      if (!next.fenced) out.push(next.text);
    }
    return out;
  }

  function lintDoc({ kind, markdown, exists, translated = true }) {
    const problems = [];
    const fields = frontMatter(markdown);
    const hasFrontMatter = frontMatterEnd(lines(markdown)) > 0;
    if (!hasFrontMatter) problems.push({ rule: 'front-matter', message: 'the document has no front matter', line: 1 });
    else {
      const hasDocStage = Object.hasOwn(fields, 'doc_stage');
      for (const key of FRONT_MATTER_KEYS) {
        if (key === 'stage' && hasDocStage) continue;
        if (!fields[key]) problems.push({ rule: 'front-matter', message: `the front matter has no ${key}`, line: 1 });
      }
      if (hasDocStage && !DOC_STAGES.includes(String(fields.doc_stage).trim())) {
        const said = String(fields.doc_stage).trim() ? `"${fields.doc_stage}" is not a stage` : 'is empty';
        problems.push({ rule: 'front-matter', message: `the front matter's doc_stage ${said} (${DOC_STAGES.join(', ')})`, line: 1 });
      }
      if (translated && !fields.translation && !fields.source) {
        problems.push({ rule: 'front-matter', message: 'the front matter names neither its translation nor its source', line: 1 });
      }
    }

    const { headings, labels } = outline(markdown);
    // A translation's headings are checked against its source by lintTranslation. #580: a source written in
    // Portuguese names its sections as the translation does (SECTION_NAMES' second name)
    if (!fields.source) {
      const titles = headings.filter((h) => h.level === 2).map((h) => h.text);
      for (const names of SECTION_NAMES[kind] || []) {
        if (!names.some((n) => titles.includes(n))) problems.push({ rule: 'section', message: `the ${kind} has no "${names[0]}" section` });
      }
    }

    labels.filter((l) => l.label[0] === 'R').forEach((l, i) => {
      if (l.label !== `R${i + 1}`) problems.push({ rule: 'requirements', message: `requirement ${l.label} should be R${i + 1}`, line: l.line });
    });

    const body = bodyRows(markdown);
    body.forEach((row, i) => {
      if (!isDecisionRow(row)) return;
      // #327 an answered decision (**Chosen:** / **Escolhido:**) needs no recommendation any more
      const texts = decisionTexts(body, i);
      const recommended = texts.some((text) => RECOMMENDED.test(text) || isChosenLine(text));
      if (!recommended) {
        problems.push({ rule: 'recommended', message: `decision ${row.text.match(LABEL)[1]} has no **Recommended:** line`, line: row.line });
      }
    });

    if (typeof exists === 'function') {
      for (const row of body) {
        if (row.fenced) continue;
        for (const match of row.text.matchAll(IMAGE)) {
          const target = match[1];
          if (/^[a-z]+:/i.test(target)) continue;
          if (!exists(target)) problems.push({ rule: 'image', message: `the image ${target} does not exist`, line: row.line });
        }
      }
    }
    return { ok: problems.length === 0, problems };
  }

  function lintTranslation(sourceMd, translationMd) {
    const source = outline(sourceMd);
    const translation = outline(translationMd);
    const problems = [];
    const levels = (o) => o.headings.map((h) => h.level).join(',');
    if (levels(source) !== levels(translation)) {
      problems.push({ rule: 'translation', message: `the translation has ${translation.headings.length} headings, the source ${source.headings.length} (or their levels differ)` });
    }
    const names = (o) => o.labels.map((l) => l.label).join(',');
    if (names(source) !== names(translation)) {
      problems.push({ rule: 'translation', message: `the translation's labels (${names(translation)}) differ from the source's (${names(source)})` });
    }
    return problems;
  }

  function setFrontMatter(markdown, fields) {
    const rows = markdown.split('\n');
    const end = frontMatterEnd(lines(markdown));
    const entries = Object.entries(fields);
    if (!end) return ['---', ...entries.map(([k, v]) => `${k}: ${v}`), '---', ...rows].join('\n');
    const missing = [];
    for (const [key, value] of entries) {
      const at = rows.findIndex((row, i) => i > 0 && i < end - 1 && row.replace(/\r$/, '').startsWith(`${key}:`));
      if (at > 0) rows[at] = `${key}: ${value}${rows[at].endsWith('\r') ? '\r' : ''}`;
      else missing.push(`${key}: ${value}`);
    }
    rows.splice(end - 1, 0, ...missing);
    return rows.join('\n');
  }

  // #702 ---- the Progress table of a plan and the evidence table of test.md -------------------------
  const PROGRESS = ['## Progress', '## Progresso'];
  const DONE = ['done', 'feito'];
  const tableCell = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');
  const isRow = (text) => /^\s*\|/.test(text);
  const isSeparator = (text) => /^\s*\|[\s|:-]+\|\s*$/.test(text) && text.includes('-');
  const cellsOf = (text) => text.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());

  // [start, end) of the section's body lines (its heading excluded), null when it is missing
  function sectionLines(rows, headings) {
    const start = rows.findIndex((l) => headings.includes(l.replace(/\r$/, '').trim()));
    if (start < 0) return null;
    const next = rows.findIndex((l, i) => i > start && /^#{1,2}\s/.test(l));
    return [start + 1, next < 0 ? rows.length : next];
  }

  // the indexes of the first table's body rows (header and separator left out) in the section
  function tableBody(rows, headings) {
    const range = sectionLines(rows, headings);
    if (!range) return null;
    const out = [];
    let seenSeparator = false;
    for (let i = range[0]; i < range[1]; i += 1) {
      if (!isRow(rows[i])) { if (out.length || seenSeparator) break; continue; }
      if (!seenSeparator) { seenSeparator = isSeparator(rows[i]); continue; }
      out.push(i);
    }
    return { range, body: out, seenSeparator };
  }

  function progressRows(markdown) {
    const rows = markdown.split('\n');
    const table = tableBody(rows, PROGRESS);
    return table ? table.body.map((index) => ({ index, cells: cellsOf(rows[index]) })) : [];
  }

  // #290 a Progress row (progressRows) whose Status cell says done (`done` / `feito`)
  const rowDone = (row) => DONE.includes(String((row && row.cells && row.cells[1]) || '').toLowerCase());

  function planBuilt(markdown) {
    const rows = progressRows(markdown);
    return rows.length > 0 && rows.every(rowDone);
  }

  function planStatus(markdown) {
    if (planBuilt(markdown)) return 'built';
    return String(frontMatter(markdown).status || '').replace(/\s+#.*$/, '').trim();
  }

  // #797 ---- the plan's "Files that change" and "Proof", for the issues made from its steps -----------------
  const FILES = ['## Files that change', '## Arquivos que mudam'];
  const PROOF = ['## Proof', '## Prova'];
  const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;
  // a code span that reads as a path: no space, a folder in it or an extension
  const isPath = (code) => !/\s/.test(code) && (code.includes('/') || /\.[\w-]+$/.test(code));
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // the section's body lines, [] when the plan has none
  function sectionBody(markdown, headings) {
    const rows = String(markdown ?? '').split('\n');
    const range = sectionLines(rows, headings);
    return range ? rows.slice(range[0], range[1]).map((l) => l.replace(/\r$/, '')) : [];
  }

  // the paths of "Files that change" (one line per file or module): each line's first code span, and the next ones
  // with a folder in them ("`a/b.js`, `a/c.js`: …"), never a symbol the description names ("reads `window.api`")
  function planFiles(markdown) {
    const out = [];
    for (const line of sectionBody(markdown, FILES)) {
      const codes = [...line.matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim());
      codes.forEach((code, i) => {
        if (isPath(code) && (i === 0 || code.includes('/')) && !out.includes(code)) out.push(code);
      });
    }
    return out;
  }

  // the parts of "Proof": its list items (a continuation line joins its item), else its paragraphs
  function planProof(markdown) {
    const out = [];
    let open = false;
    for (const line of sectionBody(markdown, PROOF)) {
      const text = line.trim();
      if (!text || /^#/.test(text)) { open = false; continue; }
      if (LIST_ITEM.test(line) || !open) out.push(text.replace(LIST_ITEM, ''));
      else out[out.length - 1] += ` ${text}`;
      open = true;
    }
    return out.filter(Boolean);
  }

  // whether `text` names `path`: the path itself, or a file's name on its own ("cart.js" never names "src/my-cart.js")
  function namesPath(text, path) {
    const end = String.raw`(?![\w/-]|\.\w)`;
    if (new RegExp(String.raw`(?<![\w./-])${escapeRe(path)}${end}`).test(text)) return true;
    const base = path.replace(/\/+$/, '').split('/').pop() || '';
    return path.includes('/') && /\.[\w-]+$/.test(base) && new RegExp(String.raw`(?<![\w.-])${escapeRe(base)}${end}`).test(text);
  }

  // a step's part of the plan: the files of `files` it names (all of them when it names none) and the Proof's parts
  // that name one of those files or one of its requirements (R2), else the whole Proof, as one sentence
  // the files of `files` the step names ([] when it names none: stepPlan then gives it all of them)
  function stepFiles(files = [], step = '') {
    const text = String(step ?? '');
    return (files || []).filter((f) => namesPath(text, f));
  }

  function stepPlan({ files = [], proof = [] } = {}, step = '') {
    const text = String(step ?? '');
    const named = stepFiles(files, text);
    const refs = text.match(/\bR\d+\b/g) || [];
    const own = proof.filter((p) => named.some((f) => namesPath(p, f)) || refs.some((r) => new RegExp(String.raw`\b${r}\b`).test(p)));
    const parts = (own.length ? own : proof).map((p) => p.trim().replace(/[.;]+$/, '')).filter(Boolean);
    return { files: named.length ? named : [...files], proof: parts.length ? `${parts.join('; ')}.` : '' };
  }

  // #12 an `issue:` front matter value: its first `[owner/repo]#N` or issue URL and the epic it names
  // (`epic owner/repo#N`, `epic <issue URL>`); a URL's ref keeps its `url`
  // a range or a pair glued to the first ref ("#835–#837", "#628/#629") reads as its first ref
  const ISSUE_REF = /^(?:([\w.-]+(?:\/[\w.-]+)+))?#(\d+)(?:[–—\/-].*)?$/;
  // the platform adapters' parseIssueUrl (platforms/index.js), read when called: the browser loads it later
  const platforms = () => (typeof module === 'object' && module.exports ? require('./platforms') : root.Platforms);
  function wordRef(word) {
    for (const p of platforms()?.PLATFORMS || []) {
      const found = p.parseIssueUrl(word);
      if (found) return { repo: found.repo, number: found.number, url: word };
    }
    const m = ISSUE_REF.exec(word);
    return m ? { repo: m[1] || null, number: Number(m[2]) } : null;
  }
  function issueRef(value) {
    const text = String(value ?? '').trim().replace(/^(["'])(.*)\1$/, '$2').trim();
    const words = text.split(/\s+/).map((w) => w.replace(/^[([]+|[)\],.;:]+$/g, ''));
    const refs = words.map(wordRef);
    const first = refs.find(Boolean);
    if (!first) return null;
    const at = words.findIndex((w, i) => /^epic$/i.test(w) && refs[i + 1]);
    return { text, ...first, epic: at >= 0 ? refs[at + 1] : null };
  }

  function isItemName(name) {
    const s = String(name ?? '');
    return ITEM_NAME.test(s) && !s.includes('..');
  }

  // #182 a work item's folder starts with its creation day: YYYY-MM-DD-<name>
  const DATED_ITEM = /^(\d{4}-\d{2}-\d{2})-(.+)$/;

  function itemDate(id) {
    const m = DATED_ITEM.exec(String(id ?? ''));
    return m ? m[1] : '';
  }

  function itemLabel(id) {
    const m = DATED_ITEM.exec(String(id ?? ''));
    return m ? m[2] : String(id ?? '');
  }

  function localDay(d = new Date()) {
    const two = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  }

  function datedItem(name, day = localDay()) {
    const s = String(name ?? '');
    if (itemDate(s)) return s;
    return `${day}-${s}`.slice(0, 100).replace(/-+$/, '');
  }

  function pickItem(names, item) {
    const list = Array.isArray(names) ? names : [];
    const id = String(item ?? '');
    if (list.includes(id) || itemDate(id)) return list.includes(id) ? id : null;
    const dated = list.filter((n) => itemDate(n) && itemLabel(n) === id).sort();
    return dated.length ? dated[dated.length - 1] : null;
  }

  function itemFor(names, name, day = localDay()) {
    return pickItem(names, name) || pickItem(names, itemLabel(name)) || datedItem(name, day);
  }

  function addTableRow(markdown, headings, row) {
    const rows = markdown.split('\n');
    const table = tableBody(rows, headings);
    if (!table) return markdown;
    const empty = table.body.find((i) => {
      const c = cellsOf(rows[i]);
      return c.length > 1 && c.slice(0, -1).every((x) => /^[—–-]$/.test(x));
    });
    if (empty !== undefined) rows[empty] = row;
    else {
      const last = table.body.length ? table.body[table.body.length - 1] : -1;
      rows.splice(last >= 0 ? last + 1 : table.range[1], 0, row);
    }
    return rows.join('\n');
  }

  function replaceLines(markdown, { start, end }, text) {
    const rows = markdown.split('\n');
    rows.splice(start - 1, end - start + 1, ...String(text).split('\n'));
    return rows.join('\n');
  }

  // #858 lcs[i][j]: the length of the longest common subsequence of a[i..] and b[j..] (lists of lines or words; the
  // diff's words, fronts/plan/views/docs/docs-diff.js, and alignRows walk it)
  function lcsTable(a, b) {
    const n = a.length;
    const m = b.length;
    const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
    return lcs;
  }

  // #858 [[i, j]] the equal lines of a and b (longest common subsequence, in order); null past MAX_ALIGN pairs
  const MAX_ALIGN = 4000000;
  function alignRows(a, b) {
    const n = a.length;
    const m = b.length;
    if (n * m > MAX_ALIGN) return null;
    const lcs = lcsTable(a, b);
    const pairs = [];
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[i] === b[j]) { pairs.push([i, j]); i += 1; j += 1; } else if (lcs[i + 1][j] >= lcs[i][j + 1]) i += 1; else j += 1;
    }
    return pairs;
  }
  const changedRows = (rows, answer, pairs) => Math.max(rows.length, answer.length) - pairs.length;

  // #858 the writer's answer to a request on the lines start..end of `markdown`: { text, outside } where text replaces
  // those lines (replaceLines) and outside counts the lines the answer changed elsewhere, left as they were. A passage
  // (what the request asks for) is the text as is; an answer that holds the rest of the document too (most of the lines
  // around the selection) gives only its counterpart of the selected lines: the lines between the ones matching the
  // text before the selection and the ones matching the text after it. Throws when the two cannot be told apart.
  function selectionAnswer(markdown, { start, end }, text) {
    const rows = String(markdown).split('\n');
    const answer = String(text).split('\n');
    const before = rows.slice(0, start - 1);
    const after = rows.slice(end);
    if (!before.length && !after.length) return { text: String(text), outside: 0 };
    let p = 0;
    while (p < before.length && p < answer.length && answer[p] === before[p]) p += 1;
    let q = 0;
    while (q < after.length && q < answer.length - p && answer[answer.length - 1 - q] === after[after.length - 1 - q]) q += 1;
    if (p === before.length && q === after.length) return { text: answer.slice(p, answer.length - q).join('\n'), outside: 0 };
    const head = alignRows(before, answer);
    const tail = alignRows([...after].reverse(), [...answer].reverse());
    if (!head || !tail) throw new Error('The writer\'s answer is too long to match the selected lines: ask for the selected lines only.');
    const nonBlank = (list, idx) => idx.filter((i) => list[i].trim()).length;
    const around = nonBlank(before, before.map((_, i) => i)) + nonBlank(after, after.map((_, i) => i));
    const kept = nonBlank(before, head.map(([i]) => i)) + nonBlank(after, tail.map(([i]) => i));
    if (!around || kept * 2 <= around) return { text: String(text), outside: 0 }; // a passage
    let lo = head.length ? head[head.length - 1][1] + 1 : 0;
    let hi = tail.length ? answer.length - 1 - tail[tail.length - 1][1] : answer.length;
    if (lo > hi) throw new Error('The writer\'s answer changed the lines around the selection: ask again for the selected lines only.');
    // the lines right before (after) the selection that match none of the answer's (a table row or a list item the
    // writer changed, no blank line between it and the selection) are the answer's lines next to the last match: they
    // stay out of the selection, as many of them as there are (an answer's line changed in place, counted in outside)
    const unmatchedBefore = before.length - (head.length ? head[head.length - 1][0] + 1 : 0);
    const unmatchedAfter = after.length - (tail.length ? tail[tail.length - 1][0] + 1 : 0);
    lo = Math.min(lo + unmatchedBefore, hi);
    hi = Math.max(hi - unmatchedAfter, lo);
    const outside = changedRows(before, answer.slice(0, lo), head) + changedRows(after, answer.slice(hi), tail);
    return { text: answer.slice(lo, hi).join('\n'), outside };
  }

  // #319 the open decisions a draft lists: its decision rows (isDecisionRow, the lint's rule), #327 the answered
  // ones (a **Chosen:** line) left out; null without text
  function decisionCount(markdown) {
    if (typeof markdown !== 'string') return null;
    const body = bodyRows(markdown);
    return body.filter((row, i) => isDecisionRow(row)
      && !decisionTexts(body, i).some((text) => isChosenLine(text) && text.split(CHOSEN).at(-1).trim())).length;
  }

  // #829 Keep document metadata, section order, product decisions and plan risks through the
  // automatic review. Compare these parts independently in the source and its translation.
  function automaticReviewSignature(markdown) {
    const all = lines(markdown);
    return JSON.stringify([
      all.slice(0, frontMatterEnd(all)).map((row) => row.text),
      protectedRows(markdown).filter((row) => row.kind).map((row) => [row.kind, row.text]),
    ]);
  }

  // #894 the body's rows with what protects each from the automatic review (the one list of protected parts):
  // `kind` 'fence' | 'heading' | 'label' (a **R1.** / **D1.** line) | 'risk' | 'decision' (the rows of a decision), null
  // for an ordinary row
  function protectedRows(markdown) {
    let inRisks = false;
    let inDecision = false;
    return bodyRows(markdown).map((row) => {
      if (row.fenced) return { ...row, kind: 'fence' };
      const heading = HEADING.test(row.text);
      const label = LABEL.test(row.text);
      if (/^#{1,2} /.test(row.text)) inRisks = /^## (Risks|Riscos)\s*$/i.test(row.text);
      if (heading || label) inDecision = isDecisionRow(row);
      if (heading) return { ...row, kind: 'heading' };
      if (label) return { ...row, kind: 'label' };
      if (inRisks) return { ...row, kind: 'risk' };
      return { ...row, kind: inDecision ? 'decision' : null };
    });
  }

  // #319 an item card's one-line summary: the first paragraph under the document's first H2, '' without one
  function summaryOf(markdown) {
    if (typeof markdown !== 'string') return '';
    const rows = bodyRows(markdown);
    const h2 = rows.findIndex((row) => !row.fenced && /^##\s/.test(row.text));
    if (h2 < 0) return '';
    const para = [];
    for (const row of rows.slice(h2 + 1)) {
      if (!row.fenced && HEADING.test(row.text)) break;
      if (row.fenced || !row.text.trim()) { if (para.length) break; continue; }
      para.push(row.text.trim());
    }
    return para.join(' ');
  }

  // #329/#376 a reviewer's score as a quality: 'good' (>= 9) | 'acceptable' (>= 7) | 'weak' | null without a score;
  // VERDICT_KEYS its words' catalog keys (the editor's verdict, docs-review.js, and the plan's sign-off band)
  function scoreQuality(score) {
    if (score === null || score === undefined || score === '') return null;
    const n = Number(score);
    if (!Number.isFinite(n)) return null;
    if (n >= 9) return 'good';
    return n >= 7 ? 'acceptable' : 'weak';
  }
  const VERDICT_KEYS = Object.freeze({ good: 'docs.verdict_good', acceptable: 'docs.verdict_acceptable', weak: 'docs.verdict_weak' });

  // #566 a run of the write-doc workflow (its row's `file` or `workflow`: `write-doc`, `write-doc.yaml`, a path to it).
  // #741 a live engine run (it has `wf`) by its workflow's name, never by its file nor its title
  function isWriteDocRun(run) {
    if (run?.wf) return run.wf.metadata?.name === 'write-doc';
    return [run?.file, run?.workflow].some((v) => /(^|[\\/])write-doc(\.ya?ml)?$/.test(String(v || '')));
  }

  // #741 a write-doc run of a Documents screen item (`inputs.item`): on hold in the run queue, no attention badge, it
  // opens its document. A write-doc run without an item (a docs issue started from the Backlog or the Roadmap) stays a
  // common run (card, badge, gate on the run screen); its slot is still a document slot (isWriteDocRun).
  function isDocItemRun(run) {
    return isWriteDocRun(run) && typeof run?.inputs?.item === 'string' && !!run.inputs.item;
  }

  // #567 the commit subject of a document request (docs:apply-request writes it; the editor finds an applied
  // review note again by it): one line, 120 characters at most
  function requestSubject(request) {
    return String(request ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  const api = {
    ACCEPTED,
    NUMBERED_QUESTION,
    VERDICT_KEYS,
    addTableRow,
    alignedLines,
    alignRows,
    automaticReviewSignature,
    blocks,
    bodyRows,
    datedItem,
    decisionCount,
    decisionEnd,
    frontMatter,
    isChosenLine,
    isDecisionRow,
    isDocItemRun,
    isItemName,
    issueRef,
    isWriteDocRun,
    itemDate,
    itemFor,
    itemLabel,
    itemName,
    lcsTable,
    lintDoc,
    lintTranslation,
    localDay,
    pickItem,
    planBuilt,
    planFiles,
    planProof,
    planStatus,
    progressRows,
    protectedRows,
    replaceLines,
    requestSubject,
    rowDone,
    scoreQuality,
    SECTION_NAMES,
    sections,
    selectionAnswer,
    selectionPayload,
    setFrontMatter,
    slug,
    stepFiles,
    stepPlan,
    summaryOf,
    tableCell,
    version,
  };
  // #319 itemState and filterCounts (doc-item-state.js, loaded before this file in the browser)
  if (typeof module === 'object' && module.exports) module.exports = Object.assign(api, require('./doc-item-state').withModel(api));
  else root.DocModel = Object.assign(api, root.DocItemState?.withModel(api) || {});
})(typeof window !== 'undefined' ? window : globalThis);
