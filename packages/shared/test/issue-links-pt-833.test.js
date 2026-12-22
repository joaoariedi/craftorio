// #833 a Portuguese plan keeps the order of its steps: planIssueLinks (packages/shared/issue-links.js) reads "depois do
// passo 1", "depois dos passos 1 e 2" and "depende do passo 1" as it reads "after step 1"; "em paralelo com" stays no link.
const test = require('node:test');
const assert = require('node:assert/strict');

const { planIssueLinks } = require('../issue-links');

test('#833 planIssueLinks links a pt-BR plan\'s steps ("depois do passo n", "depende do passo n") and leaves parallel steps unlinked', () => {
  const steps = [
    'Criar o modelo',
    'Depois do passo 1, carregar o carrinho salvo',
    'Em paralelo com o passo 2, escrever a documentação',
    'Depois dos passos 1 e 2, adicionar o cartão',
    'Depende do passo 1: o resumo',
  ];
  assert.deepEqual(planIssueLinks(steps, [10, 11, 12, 13, 14]), {
    10: { dependsOn: [], blocks: [11, 13, 14] },
    11: { dependsOn: [10], blocks: [13] },
    12: { dependsOn: [], blocks: [] },
    13: { dependsOn: [10, 11], blocks: [] },
    14: { dependsOn: [10], blocks: [] },
  });
});

test('#833 planIssueLinks still reads the English forms next to the Portuguese ones', () => {
  const steps = ['One', 'After step 1, two', 'Fazer src/cart.js usar a store (depois do passo 2).'];
  assert.deepEqual(planIssueLinks(steps, [20, 21, 22]), {
    20: { dependsOn: [], blocks: [21] },
    21: { dependsOn: [20], blocks: [22] },
    22: { dependsOn: [21], blocks: [] },
  });
});
