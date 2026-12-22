// Documents screen (#325, views/docs/docs.js): the sections of a document and their review state, for the
// editor's section list (the left column) and its section pane (one section at a time). split(md) → one entry per
// `## ` heading outside fenced code ({ id, index, title, level, start, end, text, decisions }; the lines are
// 1-based in the whole markdown, front matter counted, as DocModel.blocks and the reader's data-src), plus an
// 'intro' entry for the non-blank text between the `# ` title and the first `##`; the id is DocModel.slug's rule
// (repeated ones get -2, -3…). states(list, facts) → { [id]: 'changes' | 'decisions' | 'reviewed' | 'to-read' |
// null } from real facts only (facts.changes: the line ranges unreviewed changes touched; facts.reviewed: the ids
// marked reviewed; either undefined when not known): a state that cannot be told is null, never guessed.
// span(list, ids) → { start, end, first, last } | null: whole sections from the first to the last of `ids` (#808).
// Pure, no DOM and no DocModel (its slug and fence rules are mirrored here: the Node tests load this file alone).
// Browser: window.DocsSections; Node: module.exports (split, span, states).
(function (root) {
  'use strict';

  const FENCE = /^\s*(```|~~~)/; // DocModel's FENCE
  const SECTION = /^## /;
  const TITLE = /^# /;
  const DECISION = /^\*\*D\d+\./; // DocModel's isDecisionRow

  // DocModel.slug: accents dropped, lowercase, a-z0-9 runs joined by '-'
  const slug = (text) => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

  // the line after the front matter (0 without one), as DocModel's frontMatterEnd
  function bodyStart(rows) {
    if (rows[0] !== '---') return 0;
    for (let i = 1; i < rows.length; i += 1) if (rows[i] === '---') return i + 1;
    return 0;
  }

  function split(markdown) {
    const rows = String(markdown || '').split('\n').map((r) => r.replace(/\r$/, ''));
    const out = [];
    const intro = { title: '', level: 0, start: 0, end: 0, decisions: 0, intro: true };
    let current = intro;
    let fenced = false;
    for (let i = bodyStart(rows); i < rows.length; i += 1) {
      const text = rows[i];
      const fence = FENCE.test(text);
      const inCode = fenced || fence;
      if (fence) fenced = !fenced;
      if (!inCode && SECTION.test(text)) {
        if (current.start) out.push(current);
        current = { title: text.replace(/^#+/, '').trim(), level: 2, start: i + 1, end: i + 1, decisions: 0 };
        continue;
      }
      if (!text.trim() || (current === intro && !inCode && TITLE.test(text))) continue;
      if (!current.start) current.start = i + 1;
      current.end = i + 1;
      if (!inCode && DECISION.test(text)) current.decisions += 1;
    }
    if (current.start) out.push(current);
    const used = new Set();
    return out.map((s, index) => {
      const base = s.intro ? 'intro' : slug(s.title) || `section-${index + 1}`;
      let id = base;
      for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
      used.add(id);
      return { id, index, title: s.title, level: s.level, start: s.start, end: s.end, text: rows.slice(s.start - 1, s.end).join('\n'), decisions: s.decisions };
    });
  }

  function states(list, facts) {
    const changes = Array.isArray(facts?.changes) ? facts.changes : null;
    const reviewed = Array.isArray(facts?.reviewed) ? facts.reviewed : null;
    const out = {};
    for (const s of list || []) {
      const touched = changes && changes.some((r) => Number(r.start) <= s.end && Number(r.end) >= s.start);
      if (touched) out[s.id] = 'changes';
      else if (s.decisions > 0) out[s.id] = 'decisions';
      else if (!changes || !reviewed) out[s.id] = null;
      else out[s.id] = reviewed.includes(s.id) ? 'reviewed' : 'to-read';
    }
    return out;
  }

  // #808 the lines of whole sections of split(md), from the first to the last of `ids` (a note that moves text between
  // them): { start, end, first, last } (first / last: their indexes), null when one of them is not there
  function span(list, ids) {
    const at = (ids || []).map((id) => (list || []).findIndex((s) => s.id === id));
    if (!at.length || at.some((k) => k < 0)) return null;
    const first = Math.min(...at);
    const last = Math.max(...at);
    return { start: list[first].start, end: list[last].end, first, last };
  }

  const api = { split, span, states };
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  root.DocsSections = api;
})(typeof window !== 'undefined' ? window : globalThis);
