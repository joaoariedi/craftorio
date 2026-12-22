// @ts-check
// #846 The in-memory PR/MR template and its labels. Repository templates keep their own headings.

'use strict';

const Language = require('@craftorio/shared/language');

const PR_HEADINGS = {
  en: {
    summary: '## What users get', changes: '## Changes', tests: '## How it was tested',
    care: '## Worth a careful look', ci: '## CI checks',
    checks: 'See this request’s checks for the current CI results.',
    noCi: 'The repository does not run CI on pull or merge requests.',
    noTests: 'No test results were included in this summary.',
    noNotes: 'No release notes were recorded for this version.',
    criterion: 'Acceptance criterion', evidence: 'Evidence and gaps', unverified: 'No verification recorded',
    cost: 'Cost of this change', ai: 'Written with an AI agent',
  },
  'pt-BR': {
    summary: '## O que muda para quem usa', changes: '## O que foi feito', tests: '## Como foi testado',
    care: '## Pontos de atenção', ci: '## Checagens de CI',
    checks: 'Consulte as checagens deste PR/MR para ver o resultado atual do CI.',
    noCi: 'O repositório não executa CI em pull ou merge requests.',
    noTests: 'Este resumo não inclui resultados de testes.',
    noNotes: 'Ainda não há notas registradas para esta versão.',
    criterion: 'Critério de aceite', evidence: 'Evidências e lacunas', unverified: 'Verificação sem registro',
    cost: 'Custo desta mudança', ai: 'Escrito com um agente de IA',
  },
  es: {
    summary: '## Qué cambia para quienes lo usan', changes: '## Qué se hizo', tests: '## Cómo se probó',
    care: '## Puntos de atención', ci: '## Comprobaciones de CI',
    checks: 'Consulta las comprobaciones de esta solicitud para ver el resultado actual de CI.',
    noCi: 'El repositorio no ejecuta CI en solicitudes de cambios o de fusión.',
    noTests: 'Este resumen no incluye resultados de pruebas.',
    noNotes: 'Aún no hay notas registradas para esta versión.',
    criterion: 'Criterio de aceptación', evidence: 'Evidencias y carencias', unverified: 'Sin constancia de verificación',
    cost: 'Costo de este cambio', ai: 'Escrito con un agente de IA',
  },
};

/** @param {string|null|undefined} language */
const prHeadings = (language) => PR_HEADINGS[/** @type {keyof typeof PR_HEADINGS} */ (Language.repositoryCode(language) || 'en')] || PR_HEADINGS.en;

module.exports = { prHeadings };
