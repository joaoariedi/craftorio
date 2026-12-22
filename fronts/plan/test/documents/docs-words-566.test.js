// #566 the Documents screen speaks with one word per act, in both languages (packages/shared/i18n/en.json and
// pt-BR.json, the `docs.*` keys) and draws no coloured stripe on one side (fronts/plan/views/docs/*.css):
// - approve, apply, leave as it is, ask for a change, pause: "Leave as it is" / "Deixar como está" (was Discard),
//   "Ask for a change" / "Pedir uma mudança", "Pause this document" / "Pausar este documento", "Review again" /
//   "Revisar de novo";
// - "sign-off", "accept the intention", "sign the spec", "queue", "verdict" (pt-BR "sign-off", "Aceitar intenção",
//   "Assinar spec", "fila", "veredito") leave every docs.* string; pt-BR keeps no English leftover (queue, verdict,
//   Details);
// - every docs.* key of en.json is in pt-BR.json and the other way round;
// - no `border-left` / `border-inline-start` stripe on the notes, cards and messages.
// Static checks of the catalogs and the style sheets; placeholders ({count}) are not words.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const catalog = (lang) => JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', 'shared', 'i18n', `${lang}.json`), 'utf8'));
// the docs.* entries: key → every text of it (a plural entry has one per form), placeholders removed
function docsTexts(lang) {
  const out = {};
  for (const [key, value] of Object.entries(catalog(lang))) {
    if (!key.startsWith('docs.')) continue;
    const forms = typeof value === 'string' ? [value] : Object.values(value || {}).filter((v) => typeof v === 'string');
    out[key] = forms.map((s) => s.replace(/\{[^{}]*\}/g, ' '));
  }
  return out;
}
// "key: text" for each docs.* text matching one of `patterns`
const offending = (lang, patterns) => Object.entries(docsTexts(lang))
  .flatMap(([key, forms]) => forms.filter((s) => patterns.some((p) => p.test(s))).map((s) => `${key}: ${s}`));
const hasText = (lang, wanted) => Object.values(docsTexts(lang)).some((forms) => forms.some((s) => s.includes(wanted)));

test('#566 no en docs.* string says sign-off, queue, verdict, accept the intention or sign the spec', () => {
  const found = offending('en', [/\bsign[- ]?off/i, /\bqueue/i, /\bverdict/i, /\baccept (the )?intent(ion)?\b/i, /\bsign the spec\b/i]);
  assert.deepEqual(found, []);
});

// #566 one word per act: the act of approving is "approve" everywhere, also in its past forms and the badges
// ("Intent accepted", "Spec signed off", "Waiting for your acceptance" read "approved" / "approval")
test('#566 no en docs.* string names the approval "signed off", "accepted" or "acceptance"', () => {
  const found = offending('en', [/\bsigned[- ]off\b/i, /\baccepted\b/i, /\bacceptance\b/i]);
  assert.deepEqual(found, []);
});

// #566 the verb too: "Open the draft to accept it" is the act of approving (pt-BR already says "aprová-lo"), and
// proposta.md renames "Accept all recommendations" / "Aceitar todas as recomendações" to "Apply the N recommended"
test('#566 no en docs.* string asks to "accept" a draft or the recommendations (approve / apply)', () => {
  const found = offending('en', [/\baccept (it|them|the (draft|intent(ion)?|spec|plan|recommendations?))\b/i, /\baccept all\b/i]);
  assert.deepEqual(found, []);
});

test('#566 no pt-BR docs.* string says "Aceitar todas as recomendações" (aplicar as recomendadas)', () => {
  const found = offending('pt-BR', [/\baceitar todas\b/i, /\baceitar (as )?recomenda/i]);
  assert.deepEqual(found, []);
});

test('#566 only the signed Plan uses "assinado" in pt-BR, with no "aceito", "aceite" or "aceitação"', () => {
  const found = offending('pt-BR', [/\baceit[oe]s?\b/i, /\baceitaç/i, /\bassinad[oa]s?\b/i]);
  assert.deepEqual(found, ['docs.plan_complete: Plan assinado']);
});

test('#566 no pt-BR docs.* string says sign-off, fila, veredito, Aceitar intenção or Assinar spec, nor queue, verdict or Details', () => {
  const found = offending('pt-BR', [/sign[- ]?off/i, /\bfilas?\b/i, /\bveredito/i, /aceitar intenção/i, /assinar (a )?spec/i, /\bqueue/i, /\bverdict/i, /\bDetails\b/]);
  assert.deepEqual(found, []);
});

test('#566 every docs.* key of en.json exists in pt-BR.json and the other way round', () => {
  const en = Object.keys(docsTexts('en'));
  const pt = new Set(Object.keys(docsTexts('pt-BR')));
  assert.deepEqual({ onlyEn: en.filter((k) => !pt.has(k)), onlyPt: [...pt].filter((k) => !en.includes(k)) }, { onlyEn: [], onlyPt: [] });
});

test('#566 the en docs.* strings have the one word per act: Leave as it is, Ask for a change, Pause this document, Review again', () => {
  const words = ['Leave as it is', 'Ask for a change', 'Pause this document', 'Review again'];
  assert.deepEqual(words.filter((w) => !hasText('en', w)), []);
});

test('#566 the pt-BR docs.* strings have the one word per act: Deixar como está, Pedir uma mudança, Pausar este documento, Revisar de novo', () => {
  const words = ['Deixar como está', 'Pedir uma mudança', 'Pausar este documento', 'Revisar de novo'];
  assert.deepEqual(words.filter((w) => !hasText('pt-BR', w)), []);
});

// #806 one word for the writer in pt-BR: "Escritor", on the Documents screen and in the write-doc gates
test('#806 no pt-BR string of the Documents screen or of the write-doc gates says "writer" or "redator"', () => {
  const keep = (key) => key.startsWith('docs.') || key.startsWith('engine.write_doc_') || key.startsWith('workflow_texts.write_doc_') || key === 'nav.docs.title';
  const found = Object.entries(catalog('pt-BR')).filter(([key]) => keep(key))
    .flatMap(([key, value]) => (typeof value === 'string' ? [value] : Object.values(value || {})).filter((s) => /writer|redator/i.test(String(s).replace(/\{[^{}]*\}/g, ' '))).map((s) => `${key}: ${s}`));
  assert.deepEqual(found, []);
  assert.deepEqual([catalog('pt-BR')['docs.writer'], catalog('pt-BR')['docs.several_writers']], ['Escritor', 'Vários escritores']);
});

// #806 a toast names a write-doc run by its workflow name (run-meta.js runLabel): never "write-doc" in pt-BR
test('#806 the pt-BR name of the write-doc workflow, the one toasts show, is not "write-doc"', () => {
  assert.deepEqual([catalog('en')['workflow_names.write_doc'], catalog('pt-BR')['workflow_names.write_doc']], ['write-doc', 'Escrita de documento']);
});

// ---- no coloured stripe on one side ---------------------------------------------------------------------
const DOCS_VIEW = path.join(ROOT, 'fronts', 'plan', 'views', 'docs');
// "file: selector { border-left: … }" for each border-left / border-inline-start that draws something
function stripes() {
  const out = [];
  for (const file of fs.readdirSync(DOCS_VIEW).filter((f) => f.endsWith('.css'))) {
    const css = fs.readFileSync(path.join(DOCS_VIEW, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      for (const d of m[2].matchAll(/(?:^|;)\s*(border-(?:left|inline-start))\s*:\s*([^;]+)/g)) {
        const value = d[2].trim();
        if (/^(none|0|0px|hidden|initial|unset)(\s*!important)?$/i.test(value)) continue;
        out.push(`${file}: ${m[1].trim()} { ${d[1]}: ${value} }`);
      }
    }
  }
  return out;
}

test('#566 the docs styles draw no coloured border on one side (no border-left / border-inline-start stripe)', () => {
  assert.deepEqual(stripes(), []);
});
