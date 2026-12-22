// @ts-check
// #894 The automatic review of a write-doc run, fix by fix: which of the writer's corrections reach the document and
// which are left out, and why. Pure text, no file read; the Documents service applies it (fronts/plan/channels/docs.js).
// - mergeReview(before, after): `before` and `after` are [source, translation] (translation null in a document without
//   one, the same in both) → { texts, applied, omitted }:
//   texts: [source, translation] with the safe fixes only (`before` itself when none applies);
//   applied: the sections of the fixes applied; omitted: [{ section, reason }] of those left out. A section is named by
//   its label (R27) or its heading, in the source's language (a refusal only the translation caused: in its own), `top`
//   before the first heading;
//   reason: 'protected_text' (a protected row rewritten, or a fix protected in the other language),
//   'translation_mismatch' (a fix with no certain counterpart in the other language), 'protected_structure' (a protected
//   row added, removed or moved, a heading or the front matter changed: the whole batch is refused).
// How: the protected rows (DocModel.protectedRows) are the fixed points. With the same ones in the same order on both
// sides, the ordinary rows between two of them are compared unit by unit (a paragraph, a list item, a table row), so a
// fix never reaches a protected row. A paragraph that goes on from a label's own line is part of its sentence: it
// changes only while that line does not. Blank lines alone are no fix. A fix of one language is matched to the other's by
// its section, the place of its units in it and their number, when the section has the same units in both.
// Browser: window.DocAutomaticReview (no screen uses it yet); Node: module.exports.
(function (root) {
  'use strict';

  // DocModel, read when called: the pages load it after this file
  /** @returns {any} */
  const model = () => (typeof module === 'object' && module.exports ? require('./doc-model') : root.DocModel);

  /** @typedef {{ text: string, raw: string, kind: string | null }} Row */
  /** @typedef {{ at: number, end: number, text: string, kind: 'continued' | 'item' | 'paragraph' }} Unit */
  /** @typedef {{ section: number, key: string, gap: number, at: number, remove: number, rows: string[], removed: string[], added: string[], blocked: boolean }} Fix */
  /** @typedef {{ front: string[], slots: Row[], gaps: Row[][] }} Parts */
  /** @typedef {{ parts: Parts, fixes: Fix[], rewritten: Set<number>, shapes: string[], names: string[] }} Side */
  /** @typedef {'protected_text' | 'protected_structure' | 'translation_mismatch'} Reason */

  const FRONT_MATTER = 'front matter';
  const ITEM = /^\s*(?:[-*+]|\d+[.)])\s|^\s*\|/;

  const blank = (/** @type {{ text: string }} */ row) => !row.text.trim();
  const isAnchor = (/** @type {Row} */ row) => row.kind === 'heading' || row.kind === 'label';
  // a heading by its text, a label by its name, any other protected row by its kind only
  const slotKey = (/** @type {Row} */ row) => (isAnchor(row) ? anchorName(row) : `(${row.kind})`);

  /** @param {Row} row */
  function anchorName(row) {
    if (row.kind === 'heading') return row.text.replace(/^#+\s*/, '').trim();
    return row.text.slice(2, row.text.indexOf('.'));
  }

  // the protected rows (`slots`) and the rows around them: gaps[i] comes before slots[i], the last one after them all
  /** @param {string} markdown @returns {Parts} */
  function split(markdown) {
    const raws = markdown.split('\n');
    const rows = model().protectedRows(markdown);
    /** @type {Parts} */
    const parts = { front: raws.slice(0, raws.length - rows.length), slots: [], gaps: [[]] };
    for (const { text, line, kind } of rows) {
      const row = { text, kind, raw: raws[line - 1] };
      if (kind && !blank(row)) {
        parts.slots.push(row);
        parts.gaps.push([]);
      } else parts.gaps[parts.gaps.length - 1].push(row);
    }
    return parts;
  }

  // the section names by number: 0 before the first heading or label, then one per heading or label
  const sectionNames = (/** @type {Parts} */ parts) => ['top', ...parts.slots.filter(isAnchor).map(anchorName)];
  const sectionAt = (/** @type {Parts} */ parts, /** @type {number} */ slot) => sectionNames(parts)[parts.slots.slice(0, slot + 1).filter(isAnchor).length];

  // the section where a protected row was added, removed or moved, or a heading or the front matter changed; null without one
  /** @param {Parts} a @param {Parts} b @returns {string | null} */
  function structuralChange(a, b) {
    const bare = (/** @type {Parts} */ p) => p.front.map((l) => l.replace(/\r$/, '')).join('\n');
    if (bare(a) !== bare(b)) return FRONT_MATTER;
    const from = a.slots.map((row) => (row.kind === 'heading' ? row.text : slotKey(row)));
    const to = b.slots.map((row) => (row.kind === 'heading' ? row.text : slotKey(row)));
    const at = [...from, null].findIndex((key, i) => key !== (to[i] ?? null));
    if (at >= 0) {
      const added = b.slots.find((row, i) => isAnchor(row) && !from.includes(to[i]));
      const removed = a.slots.find((row, i) => isAnchor(row) && !to.includes(from[i]));
      const own = added || removed;
      if (own) return anchorName(own);
      // the row that is only on one side, in that side's section
      return b.slots[at] && !isAnchor(b.slots[at]) ? sectionAt(b, at) : sectionAt(a, at);
    }
    // the same rows by kind: one whose text went to another one's place was moved
    const changed = a.slots.map((_, i) => i).filter((i) => a.slots[i].text !== b.slots[i].text);
    const moved = changed.find((i) => changed.some((j) => j !== i && b.slots[i].text === a.slots[j].text));
    return moved === undefined ? null : sectionAt(a, moved);
  }

  // the units of the rows between two protected ones; `afterLabel`: the rows follow a label's line
  /** @param {Row[]} rows @param {boolean} afterLabel @returns {Unit[]} */
  function unitsOf(rows, afterLabel) {
    /** @type {Unit[]} */
    const units = [];
    let open = false;
    rows.forEach((row, i) => {
      if (blank(row)) { open = false; return; }
      const item = ITEM.test(row.text);
      if (open && !item) {
        const unit = units[units.length - 1];
        unit.end = i + 1;
        unit.text += `\n${row.text}`;
        return;
      }
      open = true;
      const own = item ? 'item' : 'paragraph';
      units.push({ at: i, end: i + 1, text: row.text, kind: i === 0 && afterLabel && !item ? 'continued' : own });
    });
    return units;
  }

  // the runs of units that differ, [a0, a1) of `a` against [b0, b1) of `b`: one per unit when each one was rewritten in place
  /** @param {Unit[]} a @param {Unit[]} b @returns {number[][]} */
  function hunks(a, b) {
    const pairs = model().alignRows(a.map((u) => u.text), b.map((u) => u.text)) || [];
    /** @type {number[][]} */
    const out = [];
    let i = 0;
    let j = 0;
    for (const [x, y] of [...pairs, [a.length, b.length]]) {
      const inPlace = x - i === y - j && a.slice(i, x).every((u, n) => u.kind === b[j + n].kind);
      if (inPlace) for (let n = 0; n < x - i; n += 1) out.push([i + n, i + n + 1, j + n, j + n + 1]);
      else out.push([i, x, j, y]);
      i = x + 1;
      j = y + 1;
    }
    return out;
  }

  // what a hunk changes in the rows of its gap: `remove` rows from `at`, `rows` in their place, with the blank lines an
  // added or a removed unit needs around it
  /** @param {Row[]} rows @param {Unit[]} from @param {Row[]} next @param {Unit[]} to @param {number[]} hunk */
  function edit(rows, from, next, to, [a0, a1, b0, b1]) {
    if (a0 === a1) {
      const at = a0 ? from[a0 - 1].end : 0;
      const { end } = to[b1 - 1];
      const added = next.slice(b0 ? to[b0 - 1].end : 0, end).map((row) => row.text);
      const apart = at < rows.length && !blank(rows[at]) && end < next.length && blank(next[end]);
      return { at, remove: 0, rows: apart ? [...added, ''] : added };
    }
    const { at } = from[a0];
    let { end } = from[a1 - 1];
    if (b0 === b1) {
      if (at > 0 && blank(rows[at - 1])) while (end < rows.length && blank(rows[end])) end += 1;
      return { at, remove: end - at, rows: [] };
    }
    return { at, remove: end - at, rows: next.slice(to[b0].at, to[b1 - 1].end).map((row) => row.text) };
  }

  // one language's fixes, or the section of the structural change that refuses them
  /** @param {string} before @param {string} after @returns {{ refused: string } | Side} */
  function compare(before, after) {
    const parts = split(before);
    const next = split(after);
    const refused = structuralChange(parts, next);
    if (refused !== null) return { refused };
    /** @type {Side} */
    const side = { parts, fixes: [], rewritten: new Set(), shapes: ['top'], names: sectionNames(parts) };
    let section = 0;
    let index = 0; // of the next unit of the section, a label's continued sentence not counted
    parts.gaps.forEach((rows, gap) => {
      const slot = gap ? parts.slots[gap - 1] : null;
      if (slot && isAnchor(slot)) {
        section += 1;
        index = 0;
        side.shapes[section] = slot.kind === 'heading' ? slot.text.replace(/ .*$/, '') : anchorName(slot);
      }
      const rewritten = !!slot && slot.text !== next.slots[gap - 1].text;
      if (rewritten) side.rewritten.add(section);
      const from = unitsOf(rows, slot?.kind === 'label');
      const to = unitsOf(next.gaps[gap], slot?.kind === 'label');
      const counted = from.filter((u) => u.kind !== 'continued');
      for (const hunk of hunks(from, to)) {
        const [a0, a1, b0, b1] = hunk;
        const removed = from.slice(a0, a1);
        const added = to.slice(b0, b1);
        const continued = [...removed, ...added].some((u) => u.kind === 'continued');
        const place = index + from.slice(0, a0).filter((u) => u.kind !== 'continued').length;
        side.fixes.push({
          section, gap, ...edit(rows, from, next.gaps[gap], to, hunk),
          key: [section, continued ? 'continued' : place, removed.length, added.length].join('|'),
          removed: removed.map((u) => u.text), added: added.map((u) => u.text), blocked: continued && rewritten,
        });
      }
      index += counted.length;
      side.shapes[section] += counted.map((u) => ` ${u.kind}`).join('');
    });
    return side;
  }

  // the side's text with these fixes only, every other row as it was, byte for byte
  /** @param {Side} side @param {Fix[]} fixes */
  function render({ parts }, fixes) {
    const eol = [...parts.front, ...parts.slots.map((s) => s.raw), ...parts.gaps.flat().map((r) => r.raw)].some((l) => l.endsWith('\r')) ? '\r' : '';
    const gaps = parts.gaps.map((rows, gap) => {
      const out = rows.map((row) => row.raw);
      const own = fixes.filter((f) => f.gap === gap).sort((x, y) => y.at - x.at);
      for (const fix of own) out.splice(fix.at, fix.remove, ...fix.rows.map((text) => text + eol));
      return out;
    });
    return [...parts.front, ...gaps.flatMap((rows, i) => (i ? [parts.slots[i - 1].raw, ...rows] : rows))].join('\n');
  }

  // a passage moved (removed in one place, added in another) is two fixes that go together, or the document would lose
  // it or have it twice
  /** @param {Fix} a @param {Fix} b */
  const movesWith = (a, b) => a.removed.some((text) => b.added.includes(text)) || b.removed.some((text) => a.added.includes(text));

  // the fixes left out with their reason, the same ones in both languages
  /** @param {Side[]} sides @returns {Map<Fix, Reason>} */
  function leftOut(sides) {
    /** @type {Map<Fix, Reason>} */
    const left = new Map();
    /** @type {Map<Fix, Fix>} */
    const partner = new Map();
    for (const [i, side] of sides.entries()) {
      const other = sides.length > 1 ? sides[1 - i] : null;
      for (const fix of side.fixes) {
        if (fix.blocked) left.set(fix, 'protected_text');
        if (!other) continue;
        const match = side.shapes[fix.section] === other.shapes[fix.section] ? other.fixes.find((f) => f.key === fix.key) : undefined;
        if (match) partner.set(fix, match);
        else if (!fix.blocked) left.set(fix, other.rewritten.has(fix.section) ? 'protected_text' : 'translation_mismatch');
      }
    }
    // what goes together is left out together (entries added to the map while it is read are read too)
    for (const [fix, reason] of left) {
      const own = sides.find((side) => side.fixes.includes(fix))?.fixes || [];
      const match = partner.get(fix);
      for (const tied of [...(match ? [match] : []), ...own.filter((f) => movesWith(f, fix))]) if (!left.has(tied)) left.set(tied, reason);
    }
    return left;
  }

  /**
   * @param {(string | null)[]} before @param {(string | null)[]} after
   * @returns {{ texts: (string | null)[], applied: string[], omitted: { section: string, reason: Reason }[] }}
   */
  function mergeReview(before, after) {
    /** @type {Side[]} */
    const sides = [];
    for (const [i, text] of before.entries()) {
      if (text === null) continue;
      const side = compare(text, after[i] ?? '');
      if ('refused' in side) return { texts: before, applied: [], omitted: [{ section: side.refused, reason: 'protected_structure' }] };
      sides.push(side);
    }
    const left = leftOut(sides);
    const { names } = sides[0];
    /** @type {Map<string, { at: number, section: string, reason: Reason }>} */
    const omitted = new Map();
    for (const side of sides) {
      const name = (/** @type {number} */ section) => names[section] ?? side.names[section];
      const omit = (/** @type {number} */ at, /** @type {Reason} */ reason) => omitted.set(`${at}|${reason}`, { at, section: name(at), reason });
      for (const section of side.rewritten) omit(section, 'protected_text');
      for (const fix of side.fixes) {
        const reason = left.get(fix);
        if (reason) omit(fix.section, reason);
      }
    }
    const safe = sides.map((side) => side.fixes.filter((fix) => !left.has(fix)));
    const texts = before.map((text, i) => (text === null || !safe[i].length ? text : render(sides[i], safe[i])));
    // the last word is the signature's, whatever the rules above let through
    if (texts.some((text, i) => text !== before[i] && model().automaticReviewSignature(text) !== model().automaticReviewSignature(before[i]))) {
      return { texts: before, applied: [], omitted: [{ section: 'document', reason: 'protected_structure' }] };
    }
    return {
      texts,
      applied: [...new Set(safe[0].map((fix) => names[fix.section]))],
      omitted: [...omitted.values()].sort((a, b) => a.at - b.at).map(({ section, reason }) => ({ section, reason })),
    };
  }

  const api = { mergeReview };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DocAutomaticReview = api;
})(/** @type {{ DocAutomaticReview?: object, DocModel?: any }} */ (typeof window !== 'undefined' ? window : globalThis));
