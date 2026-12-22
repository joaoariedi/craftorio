// Documents screen (#329, views/docs/docs.js): the reviewer's score and where each of its notes belongs (craftorio-docs
// assets/issues/documents-simple-flow, #567). quality(score) → 'good' (>= 9) | 'acceptable' (>= 7) | 'weak' | null
// without a score: the score's colour (green, accent blue, red; never amber, which means "waits for you" elsewhere on
// the screen). placeOf(note, sections, doc) → the id of the one section of DocsSections.split a note is about, or
// 'general' (the whole document): first by its anchor (sectionOf: the section's id or title, a leading '#' and the
// accents ignored, `<doc>-<id>`; the slug of a `###` subheading it holds; #569 its title's words or the rubric's
// criterion, `intent-outcome`, `intent-reach`; a requirement `r<n>` or a decision `d<n>` it holds), else (#567) by its
// quote, when one section only holds it. group(notes, sections, doc) → { [section id]: [note…], general: [note…] }
// (only the keys with notes, the input order kept); counts(grouped) → { [section id]: n } for the section list.
// open(notes) → the ones with no answer (#567 an answered note stays in o.notes, `answer` 'applied' | 'left'; one on its
// way to the writer is `queued`); openText(n) "N open notes" (browser, t). holds(text, quote): the quote is in the text,
// Markdown marks and line breaks aside (flat(text): the text without them, one line). Markup (browser only, app.js globals esc and t): verdictHtml, the score in one
// line. The list of the notes is docs-answers.js's. Pure otherwise, no DOM. Browser: window.DocsReview; Node: module.exports.
(function (root) {
  'use strict';

  const GENERAL = 'general';

  // #376 the rule and the verdict's words are DocModel's (scoreQuality, VERDICT_KEYS), shared with the plan's sign-off;
  // the inline rule only serves this file loaded alone (no DocModel: docs-review-329.test.js's empty page)
  const model = () => (typeof module === 'object' && module.exports ? require('@craftorio/shared/doc-model') : root.DocModel);
  function quality(score) {
    if (model()?.scoreQuality) return model().scoreQuality(score);
    if (score === null || score === undefined || score === '') return null;
    const n = Number(score);
    if (!Number.isFinite(n)) return null;
    if (n >= 9) return 'good';
    return n >= 7 ? 'acceptable' : 'weak';
  }

  // a requirement (r<n>) or a decision (d<n>), the page's own labels (DocModel.sections: `[RD]\d+`)
  const LABEL = /^(?:[a-z]+-)?([rd])(\d+)$/i;

  // DocsSections/DocModel.slug, mirrored (the Node tests load this file alone): accents dropped, lowercase, a-z0-9
  // runs joined by '-'
  const slug = (text) => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const FENCE = /^\s*(```|~~~)/; // DocModel's FENCE

  // the slugs of the `###`… subheadings in a section's text, fenced code skipped
  function subheadings(text) {
    const out = [];
    let fenced = false;
    for (const line of String(text || '').split('\n')) {
      if (FENCE.test(line)) { fenced = !fenced; continue; }
      if (!fenced && /^#{3,6} /.test(line)) out.push(slug(line.replace(/^#+/, '').trim()));
    }
    return out.filter(Boolean);
  }

  // #569 the reviewer anchors a note by its rubric's criterion too (skills/intent-writing, spec-writing, plan-writing):
  // a criterion whose name is not a word of its section's title, its section's id
  const CRITERIA = {
    intent: { reach: 'affected-users-and-systems' },
    spec: { 'testable-requirements': 'requirements' },
  };
  const singular = (w) => (w.length > 3 ? w.replace(/s$/, '') : w);
  // #569 the section an anchor names by its criterion, or by words of the section's title (`outcome` → "Proposed
  // outcome", `concerns` → "Areas of concern"): the one section holding all of them, null when none or several do
  function byWords(name, list, doc) {
    const alias = CRITERIA[doc]?.[name];
    if (alias && list.some((s) => s.id === alias)) return alias;
    const words = name.split('-').filter(Boolean).map(singular);
    if (!words.length) return null;
    const found = list.filter((s) => s.id !== 'intro' && words.every((w) => String(s.id).split('-').map(singular).includes(w)));
    return found.length === 1 ? found[0].id : null;
  }

  // the id of the section a note's anchor names (its own id or title, a ### subheading's slug inside it, or a
  // requirement / decision it holds), or null
  function sectionOf(anchor, sections, doc) {
    const a = String(anchor || '').trim().replace(/^#+\s*/, '');
    const name = slug(a); // #567 an anchor written as the section's title ("## Proposed outcome") too
    if (!name) return null;
    const list = sections || [];
    const byId = list.find((s) => s.id === name || `${doc}-${s.id}` === name);
    if (byId) return byId.id;
    const sub = list.find((s) => subheadings(s.text).some((h) => h === name || `${doc}-${h}` === name));
    if (sub) return sub.id;
    const named = byWords(name.startsWith(`${doc}-`) ? name.slice(doc.length + 1) : name, list, doc);
    if (named) return named;
    const label = LABEL.exec(a);
    if (!label || (a.includes('-') && !name.startsWith(`${doc}-`))) return null;
    const mark = `**${label[1].toUpperCase()}${label[2]}.`;
    const holder = list.find((s) => String(s.text || '').split('\n').some((line) => line.trimStart().startsWith(mark)));
    return holder ? holder.id : null;
  }

  const flat = (text) => String(text || '').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
  function holds(text, quote) {
    const q = flat(quote);
    return !!q && flat(text).includes(q);
  }
  // #567 the one section a note is about: its anchor's, else the only one that holds its quote (two are no guess)
  function placeOf(note, sections, doc) {
    const named = sectionOf(note?.anchor, sections, doc);
    if (named) return named;
    const found = (sections || []).filter((s) => holds(s.text, note?.quote));
    return found.length === 1 ? found[0].id : GENERAL;
  }

  function group(notes, sections, doc) {
    const out = {};
    for (const n of notes || []) {
      const key = placeOf(n, sections, doc);
      (out[key] = out[key] || []).push(n);
    }
    return out;
  }

  // the open notes: no answer given (#567), and not on its way to the writer
  const open = (notes) => (notes || []).filter((n) => n && !n.queued && !n.answer);

  function counts(grouped) {
    const out = {};
    for (const [k, list] of Object.entries(grouped || {})) if (k !== GENERAL && list.length) out[k] = list.length;
    return out;
  }

  // ---- markup (browser) ---------------------------------------------------------------------------------
  // "N open notes" (the section list's badge)
  const openText = (n) => t('docs.notes_open', { count: n });

  // #567 the score in one line: what it is, the verdict in words, what is missing (`missing`: the reviewer's summary) and
  // that it blocks nothing; "When does the score matter?" says the one case (`whenOpen`: kept open on a redraw). ''
  // without a score. #366 `stale`: the text changed after the review ("before your changes", its summary may no longer
  // hold: left out); #566 `again`: at the edit gate then, "Review again" a quiet link
  function verdictHtml({ score, missing = '', stale = false, again = false, whenOpen = false }) {
    const q = quality(score);
    if (!q) return '';
    const shown = esc(root.I18n.formatNumber(score)); // as the UI language writes it ("9.7", "9,7")
    return `
      <div class="docs-verdict" data-testid="docs-review-verdict" data-quality="${q}" role="status">
        <span class="docs-verdict-dot" aria-hidden="true"></span>
        <span class="docs-verdict-score">${t('docs.review_score', { score: shown })}</span>
        <span class="docs-verdict-words">${t(model().VERDICT_KEYS[q])}</span>
        ${stale ? `<span class="docs-pill editing" data-testid="docs-review-stale">${t('docs.review_before_changes')}</span>` : ''}
        ${missing && !stale ? `<span class="docs-verdict-missing" data-testid="docs-review-missing" title="${esc(missing)}">${esc(missing)}</span>` : ''}
        <span class="docs-verdict-free">${t('docs.score_does_not_block')}</span>
        ${stale && again ? `<button type="button" class="link-btn docs-review-again" data-testid="docs-review-again" data-docs-gate="review_again">${t('docs.review_again')}</button>` : ''}
        <details class="docs-verdict-when"${whenOpen ? ' open' : ''}><summary>${t('docs.score_when')}</summary><p>${t('docs.score_when_text')}</p></details>
      </div>`; // i18n-ignore
  }

  // Show only the section actually identified by the review. A stale or ambiguous
  // quote is displayed separately, never painted over unrelated document text.
  function passageHtml(markdown, quote, diff) {
    const text = diff.textDiff('', markdown).after.map((p) => p.text).join('');
    const needle = flat(quote);
    if (!needle) return esc(text);
    const pattern = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ +/g, '\\s+');
    const matches = [...text.matchAll(new RegExp(pattern, 'g'))];
    if (matches.length !== 1) return esc(text) + '<blockquote><small>' + esc(t('docs.review_unmatched')) + '</small><br>' + esc(quote) + '</blockquote>'; // i18n-ignore
    const { index, 0: match } = matches[0];
    return esc(text.slice(0, index)) + '<mark>' + esc(match) + '</mark>' + esc(text.slice(index + match.length)); // i18n-ignore
  }

  function comparisonHtml(before, after, mode, diff) {
    const parts = diff.textDiff(before, after);
    const names = { before: 'docs.change_before', after: 'docs.change_after', compare: 'docs.review_compare' };
    const tabs = Object.entries(names).map(([key, label]) => '<button type="button" data-docs-read="version-' + key + '" aria-pressed="' + (key === mode) + '">' + esc(t(label)) + '</button>').join(''); // i18n-ignore
    const side = (key) => '<div class="docs-review-version ' + key + '">' // i18n-ignore
      + (mode === 'compare' ? '<b>' + esc(t(names[key])) + '</b>' : '') // i18n-ignore
      + parts[key].map((p) => p.changed ? '<mark>' + esc(p.text) + '</mark>' : esc(p.text)).join('') + '</div>'; // i18n-ignore
    return '<div class="docs-review-tabs" role="group" aria-label="' + esc(t('docs.review_since_read')) + '">' + tabs + '</div>' // i18n-ignore
      + (mode === 'compare' ? side('before') + side('after') : side(mode));
  }

  function noteLabel(e) {
    if (e.state === 'done') return 'docs.review_resolved_label';
    if (e.state !== 'open') return 'docs.section_adjusting';
    return e.note.severity === 'major' ? 'docs.review_required_label' : 'docs.review_optional_label';
  }

  function reviewCounts(required, optional) {
    return [required && t('docs.review_pending_count', { count: required }),
      optional && t('docs.review_optional_count', { count: optional })].filter(Boolean).join(' · ');
  }

  function noteLink(e, selected, grouped, total) {
    const position = t('docs.review_position', { num: e.index + 1, total });
    const label = [position, e.place?.title, t(noteLabel(e))].filter(Boolean).join(' · ');
    const required = e.state === 'open' && e.note.severity === 'major';
    const mark = e.state === 'done' ? '✓' : e.state !== 'open' ? '…' : required ? '!' : '◇';
    return '<button type="button" class="docs-review-point" aria-label="' + esc(label) + '" data-required="' + required + '" data-docs-read="point-' + e.index // i18n-ignore
      + '" aria-current="' + selected + '" title="' + esc(e.note.text) + '"><span aria-hidden="true">' + mark // i18n-ignore
      + '</span>' + (grouped ? '' : esc(e.place.title) + ' · ') + esc(t(noteLabel(e))) + '</button>'; // i18n-ignore
  }

  function composeHtml(note, busy, session) {
    const reason = !session ? t('docs.review_unavailable_send') : busy ? t('docs.review_busy') : '';
    return '<p>' + esc(t('docs.review_speech')) + '</p>' // i18n-ignore
      + '<label for="docs-review-request">' + esc(t('docs.review_proposal')) + '<small>' + esc(t('docs.review_editable')) + '</small></label>' // i18n-ignore
      + '<textarea id="docs-review-request" rows="5"></textarea><div class="docs-review-buttons">' // i18n-ignore
      + '<button class="btn ghost" type="button" data-docs-read="review-keep">' + esc(t('docs.review_keep_text')) + '</button>' // i18n-ignore
      + '<button class="btn primary" type="button" data-docs-read="review-send"' + (reason ? ' disabled aria-describedby="docs-review-send-hint" title="' + esc(reason) + '"' : '') + '>' + esc(t(note.unchanged ? 'docs.send_again' : 'docs.review_send_request')) + ' ↑</button></div>' // i18n-ignore
      + '<p class="muted small" id="docs-review-send-hint" role="status"' + (reason ? '' : ' hidden') + '>' + esc(reason) + '</p>' // i18n-ignore
      + '<small>' + esc(t(note.severity === 'major' ? 'docs.review_required_help' : 'docs.review_optional_help')) + '</small>'; // i18n-ignore
  }

  const api = {
    passageHtml, comparisonHtml, noteLabel, noteLink, reviewCounts, composeHtml,
    GENERAL,
    counts,
    flat,
    group,
    holds,
    open,
    openText,
    placeOf,
    quality,
    sectionOf,
    verdictHtml,
  };
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  root.DocsReview = api;
})(typeof window !== 'undefined' ? window : globalThis);
