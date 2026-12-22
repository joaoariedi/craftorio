// Documents screen (#671, views/docs/docs.js): the Diff tab's page of one change by request (mock-3,
// spec R11 "only in the sections it touched"). compare(before, after) pairs the sections of the source
// before the change and at it (DocModel.sections, by key) and diffs each touched one word by word;
// cards(...) draws the list of changes by request (one versioned card each, mock-3's left column);
// panel(...) draws the change's head (v<n-1> → v<n>, the file, the request, Undo this change, Mark
// reviewed), the touched sections highlighted with their insertions and deletions, their neighbours
// greyed out ("Unchanged in this request") and the footnote. The clicks are docs.js's (data-docs-*).
// #326 textDiff(before, after): two markdown passages as rendered text, only the changed words flagged (the
// one-at-a-time review of docs-changes.js); this page stays the git-like view until #330.
// Browser: window.DocsDiff (markup with app.js globals esc, t); Node: module.exports (compare, textDiff, words).
(function (root) {
  'use strict';

  // past this many token pairs a section is shown as removed then added (no word diff)
  const MAX_PAIRS = 250000;
  const model = () => (typeof module === 'object' && module.exports ? require('@craftorio/shared/doc-model') : root.DocModel);

  // [{ op: '=' | '+' | '-', text }]: the words (and the spaces between them) of a and b, longest
  // common subsequence, neighbouring parts of the same op joined
  function words(a, b) {
    // Keep punctuation separate so adding a period does not mark the entire word.
    const tokens = /[\p{L}\p{M}\p{N}_]+|\s+|[^\s\p{L}\p{M}\p{N}_]/gu;
    const x = String(a || '').match(tokens) || [];
    const y = String(b || '').match(tokens) || [];
    const out = [];
    const push = (op, text) => {
      const last = out[out.length - 1];
      if (last && last.op === op) last.text += text;
      else out.push({ op, text });
    };
    if (x.length * y.length > MAX_PAIRS) {
      if (x.length) push('-', x.join(''));
      if (y.length) push('+', y.join(''));
      return out;
    }
    const n = x.length;
    const m = y.length;
    const lcs = model().lcsTable(x, y); // #858 the same table as the writer's selection answer (DocModel.alignRows)
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (x[i] === y[j]) { push('=', x[i]); i += 1; j += 1; } else if (lcs[i + 1][j] >= lcs[i][j + 1]) { push('-', x[i]); i += 1; } else { push('+', y[j]); j += 1; }
    }
    while (i < n) { push('-', x[i]); i += 1; }
    while (j < m) { push('+', y[j]); j += 1; }
    return out;
  }

  // a section's body: its lines without its heading, and without the bold label of a requirement
  function body(md, sec) {
    const rows = md.split('\n');
    const text = sec.blocks.filter((b) => b.heading === null).map((b) => rows.slice(b.start - 1, b.end).join('\n')).join('\n\n');
    return sec.label ? text.replace(/^\*\*[^*]*\*\*\s*/, '') : text;
  }
  const whole = (md, sec) => {
    const rows = md.split('\n');
    return sec.blocks.map((b) => rows.slice(b.start - 1, b.end).join('\n')).join('\n\n');
  };

  // [{ key, title, label, name, slug, touched, removed, near, parts }] in the order of the source at the
  // change, a removed section after its predecessor; near: a neighbour of a touched one (shown greyed)
  function compare(before, after, model) {
    const M = model || root.DocModel;
    const was = M.sections(before || '');
    const now = M.sections(after || '');
    const old = new Map(was.map((s) => [s.key, s]));
    const keys = new Set(now.map((s) => s.key));
    const out = [];
    for (const s of now) {
      const prev = old.get(s.key);
      const touched = !prev || whole(before, prev) !== whole(after, s);
      out.push({ ...s, touched, removed: false, parts: touched ? words(prev ? body(before, prev) : '', body(after, s)) : null });
    }
    was.forEach((s, i) => {
      if (keys.has(s.key)) return;
      const at = out.findIndex((x) => x.key === was[i - 1]?.key);
      out.splice(at + 1, 0, { ...s, touched: true, removed: true, parts: words(body(before, s), '') });
    });
    return out.map((s, i) => ({ ...s, near: !s.touched && (!!out[i - 1]?.touched || !!out[i + 1]?.touched) }));
  }

  // #326 a markdown passage as the text a reader sees: no heading marks, emphasis, inline code ticks or link
  // targets (a list item keeps a bullet); a fenced block's code as written without its fences, a table's cells
  // without the pipes or the separator row
  const FENCE = /^\s*(```|~~~)/;
  const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
  const inline = (row) => row
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/^(\s*)[-*+]\s+/, '$1• ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/\*([^*\s][^*]*?)\*/g, '$1')
    .replace(/(^|[^\w])_([^_\s][^_]*?)_(?=[^\w]|$)/g, '$1$2')
    .replace(/`([^`]*)`/g, '$1');
  // an escaped pipe (\|) is the cell's text, not a column: split on the unescaped ones, then unescape
  const cells = (row) => row.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1').split(/(?<!\\)\|/)
    .map((c) => inline(c.trim().replace(/\\\|/g, '|'))).join('   ');
  function plain(md) {
    const out = [];
    let code = false;
    for (const row of String(md || '').split('\n')) {
      if (FENCE.test(row)) { code = !code; continue; }
      if (code) out.push(row);
      else if (/^\s*\|/.test(row) && TABLE_RULE.test(row)) continue;
      else out.push(/^\s*\|.*\|\s*$/.test(row) ? cells(row) : inline(row));
    }
    return out.join('\n');
  }

  // #326 { before, after }: [{ text, changed }] each, the two passages as text (plain), only the words removed
  // (before) or added (after) changed: a word whose markdown alone changed is the same text
  function textDiff(beforeMd, afterMd) {
    const before = [];
    const after = [];
    for (const p of words(plain(beforeMd), plain(afterMd))) {
      if (p.op !== '+') before.push({ text: p.text, changed: p.op === '-' });
      if (p.op !== '-') after.push({ text: p.text, changed: p.op === '+' });
    }
    return { after, before };
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = {
      compare,
      textDiff,
      words,
    };
    return;
  }

  const headOf = (s) => (s.label ? [s.label.toUpperCase(), s.name].filter(Boolean).join(' · ') : s.title || ''); // i18n-ignore
  const partHtml = (p) => {
    if (p.op === '+') return `<ins>${esc(p.text)}</ins>`;
    if (p.op === '-') return `<del>${esc(p.text)}</del>`;
    return esc(p.text);
  };

  // the sections of one change: { sections } once read, { loading } or { error } before
  function pageHtml({ doc, diff }) {
    if (!diff) return '';
    if (diff.error) return `<p class="error small">${esc(diff.error)}</p>`;
    if (diff.loading) return `<p class="muted small" role="status"><span class="spinner" aria-hidden="true"></span> ${t('docs.reading_the_change')}</p>`;
    const shown = diff.sections.filter((s) => s.touched || s.near);
    if (!shown.length) return `<p class="muted small">${t('docs.no_section_changed')}</p>`;
    return shown.map((s) => {
      const anchor = s.label ? `${doc}-${s.key}` : s.slug ? `${doc}-${s.slug}` : '';
      return `
        <section class="docs-diff-sec${s.touched ? ' touched' : ' same'}${s.removed ? ' removed' : ''}" data-testid="doc-diff-section">
          ${anchor ? `<span class="docs-diff-anc">#${esc(anchor)}</span>` : ''}
          ${headOf(s) ? `<h4>${esc(headOf(s))}</h4>` : ''}
          ${s.touched ? `<p class="docs-diff-body">${s.parts.map(partHtml).join('')}</p>` : `<p class="muted small">${t('docs.unchanged_in_this_request')}</p>`}
        </section>`;
    }).join('');
  }

  // the changes by request, newest first: one card per change with its version, its quoted request and
  // its review state (the open one marked), the unreviewed count, the lint problems after the last one
  // #374 a change's request in the interface language (a chosen option's English subject, DocsChanges.subjectText:
  // docs-changes.js loads after this file, so it is looked up when drawn)
  const askOf = (subject) => (root.DocsChanges?.subjectText ? root.DocsChanges.subjectText(subject) : String(subject || ''));
  function cards({ list, open, unreviewed, problems }) {
    const pending = list.filter((c) => unreviewed.includes(c.commit)).length;
    const card = (c, i) => {
      const todo = unreviewed.includes(c.commit);
      const ask = askOf(c.subject);
      return `
        <li class="docs-change${todo ? ' unreviewed' : ''}${c === open ? ' open' : ''}" data-testid="doc-change" data-docs-change="${esc(c.commit)}">
          <div class="docs-change-top">
            <b>v${i + 2}</b>
            <span class="docs-pill${todo ? ' editing' : ' done'}" data-testid="doc-change-state">${todo ? t('docs.change_unreviewed') : t('docs.change_reviewed')}</span>
          </div>
          <span class="docs-change-text" title="${esc(ask)}">“${esc(ask)}”</span>
          <span class="mono muted small" title="${esc(c.commit)}">${esc(String(c.commit).slice(0, 8))}</span>
        </li>`; // i18n-ignore
    };
    return `
      <div class="docs-section-head">
        <h3>${t('docs.changes_by_request')}</h3>
        <span class="badge${pending ? ' warn' : ''}" data-testid="doc-unreviewed-count">${t('docs.changes_to_review', { count: pending })}</span>
      </div>
      ${list.length ? `<ol class="docs-change-list">${list.map(card).reverse().join('')}</ol>` : `<p class="muted small">${t('docs.no_change_yet')}</p>`}
      ${problems.length ? `<p class="small muted" title="${esc(problems.join('\n'))}">${t('docs.lint_problems_count', { count: problems.length })}</p>` : ''}`;
  }

  // the change's head and actions, its page and the footnote
  function panel({ doc, from, to, file, subject, commit, canUndo, unreviewed, diff }) {
    return `
      <div class="docs-change-detail" data-testid="doc-change-detail">
        <div class="docs-diff-head">
          <b class="docs-diff-title" title="${esc(askOf(subject))}">v${from} → v${to} · <span class="mono">${esc(file)}</span> · “${esc(askOf(subject))}”</b>
          <span class="spacer"></span>
          ${canUndo ? `<button type="button" class="btn sm ghost" data-testid="doc-undo-change" data-docs-undo="${esc(commit)}">${t('docs.undo_this_change')}</button>` : ''}
          ${unreviewed && canUndo ? `<button type="button" class="btn sm" data-testid="doc-mark-reviewed" data-docs-reviewed="${esc(commit)}">${t('docs.mark_reviewed')}</button>` : ''}
        </div>
        <div class="docs-diff-page">${pageHtml({ doc, diff })}</div>
        <p class="muted small">${t('docs.only_the_sections_this_request_touched')}</p>
      </div>`; // i18n-ignore
  }

  root.DocsDiff = {
    cards,
    compare,
    panel,
    textDiff,
    words,
  };
})(typeof window !== 'undefined' ? window : globalThis);
