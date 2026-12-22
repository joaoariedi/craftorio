// @ts-check
// The simulated provider's spec answer (#800), apart from providers.js (code-health.md, 'File size ratchet'), like
// mock-plan.js and mock-interview.js: write-doc's first draft of a spec (its prompt: "the first draft of the spec of
// `<item>`") is a spec DocModel's lint accepts, with its translation. Without it the simulated writer's spec was
// refused by the lint at every simulated run, which the Documents screen now says (#800). No `# ` heading: the
// item keeps the title its earlier documents give it. Applied by providers.js mockAnswer.

// write-doc's first draft of a spec, null for any other prompt
function mockSpecDraft(prompt) {
  const m = /first draft of the spec of `([^`]+)`/.exec(String(prompt ?? ''));
  if (!m) return null;
  const date = new Date().toISOString().slice(0, 10);
  const doc = (link, sections) => ['---', `item: ${m[1]}`, 'stage: spec', 'status: draft', `date: ${date}`, link, '---', '',
    ...sections.flatMap(([title, ...body]) => [`## ${title}`, '', ...body, '']), ''].join('\n');
  return {
    source_text: doc('translation: spec.pt-BR.md', [
      ['Requirements', '**R1. The feature.** The feature works as the intent says (simulated).', '',
        '**R2. The screen.** The screen shows its result (simulated).'],
      ['Design', 'One module adds the feature; the screen reads it (simulated).'],
      ['Areas of concern', 'None found (simulated).'],
      ['Open questions', 'None (simulated).'],
    ]),
    translation_text: doc('source: spec.md', [
      ['Requisitos', '**R1. A funcionalidade.** A funcionalidade funciona como a intenção diz (simulado).', '',
        '**R2. A tela.** A tela mostra o seu resultado (simulado).'],
      ['Design', 'Um módulo adiciona a funcionalidade; a tela a lê (simulado).'],
      ['Pontos de atenção', 'Nenhum encontrado (simulado).'],
      ['Perguntas em aberto', 'Nenhuma (simulado).'],
    ]),
  };
}

// Overlays the spec draft on a schema's mock answer `out` (in place)
function applyMockSpec(out, prompt) {
  if (!out || typeof out !== 'object' || !('source_text' in out)) return;
  Object.assign(out, mockSpecDraft(prompt));
}

module.exports = {
  applyMockSpec,
  mockSpecDraft,
};
