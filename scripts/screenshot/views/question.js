// Screenshot seed of the question component (--view question, #591): the kit's one question
// (packages/ui-kit/question.js) drawn over the app on a stage of its own, in one state per --mode, so its
// look can be captured and set beside the approved design (craftorio-docs assets/issues/project-import:
// the import's captures at 1366 and 1024 px, question-component.html). Nothing of it reaches the app
// people use: the stage exists only in this capture. The stage leaves the import's frame and top band
// empty (59 px), then the import's main padding (24 at the sides; 24 above wide, 16 narrow), so the first
// option lands where the design's does (203 px from the top at 1366, 259 at 1024).
// --size 1366x768 (wide: the Oracle beside the options) or 1024x768 (narrow: above them); --lang pt-BR
// draws the design's own Portuguese texts, English otherwise.
// Modes:
//   rest          "Do you work alone or in a team?", the recommended one already marked (default)
//   other         another option marked: the Oracle says what changes, the button stops saying "recommended"
//   how           "How it works" open in the marked card
//   branch        "Do you have a test environment?": the branch's pick in the line, the optional address
//   branch-open   the same with the branch list open (its filter, the suggested one marked)
//   warning       another branch picked: a warning line in the marked card, the address field open
//   conversation  "Ask the Oracle" opened: the ready questions as pills and the line to write in
//   answer        a ready question asked: the person's balloon, the answer, "Another question"
//   thinking      a typed question while the Oracle thinks
//   no-ai         no AI connected: the ready questions and the line that says so
//   own-answer    options without icons of their own, the person writing their own answer
//   empty         nothing marked (the caller asks for no preselection), the main button disabled

const TEXTS = {
  en: {
    teamTitle: 'Do you work alone or in a team?',
    alone: 'Alone', aloneLine: 'Only I touch the code. Nobody needs to approve.',
    aloneSays: 'This way every finished change goes straight into `main`, with nobody approving.',
    team: 'In a team', teamLine: 'Each change becomes a pull request, and someone in the team approves it.',
    teamHow: 'Each change is born on a short branch of its own.\nThe AI opens the pull request, the tests run and someone in the team approves.\nApproved, it is merged into `stage`.',
    alone_how: 'The AI works on `main` and merges each change when its tests pass.',
    read: 'What I read', recommended: 'Recommended',
    teamReason: 'I marked “In a team”: I saw 4 people, and the changes come in by pull request.',
    right: 'That’s right', useRecommended: 'Use the recommended one', go: 'Continue',
    ready: ['What is a pull request?', 'What if I change my mind later?', 'Can we work without pull requests?'],
    answers: ['A merge request. The change stays on a branch of its own until someone looks and approves; only then it goes in.', 'Yes, in the project settings, at any time.', 'Yes: choose “Alone”, and each change goes straight in when its tests pass.'],
    thinkingAsk: 'How much does each change cost?',
    envTitle: 'Do you have a test environment?',
    yes: 'Yes', yesLine: 'It updates from {pick}.', yesWarn: '`homolog` has received nothing for 7 months.',
    perPr: 'Yes, one for each pull request', perPrLine: 'Vercel, Netlify and the like.',
    local: 'We test on the computer', localLine: 'The changes go into `stage`, we test and publish.',
    none: 'No', noneLine: 'What is ready goes straight to the customers.',
    envReason: 'I marked “Yes”: I saw in `.github/workflows/deploy-stage.yml` that `stage` updates the test environment.',
    branch: 'The branch the environment updates from', filter: 'Filter the branches', suggested: 'Suggested',
    branches: [['stage', '212 merges this year · yesterday'], ['main', 'default · 31 merges · 3 days ago'], ['feature/checkout-pix', '9 commits · today'], ['fix/free-shipping', '2 commits · 2 days ago'], ['feature/coupons', '14 commits · 3 weeks ago'], ['homolog', 'idle for 7 months']],
    addAddress: 'Add the environment’s address', address: 'Address of the test environment',
    testsBefore: 'Only this the files did not say', testsTitle: 'How do I run the API’s tests?',
    tests: ['With `pytest`, in the `api/` folder', 'With `make test`', 'The API has no tests'],
    testsReason: 'I recommend “With `pytest`, in the `api/` folder”: I found pytest in what the API uses.',
    other: 'Another answer', otherPlaceholder: 'Write how the tests run',
  },
  'pt-BR': {
    teamTitle: 'Você trabalha sozinho ou em time?',
    alone: 'Sozinho', aloneLine: 'Só eu mexo no código. Ninguém precisa aprovar.',
    aloneSays: 'Assim cada mudança pronta entra direto na `main`, sem ninguém aprovar.',
    team: 'Em time', teamLine: 'Cada mudança vira um pull request, e alguém do time aprova.',
    teamHow: 'Cada mudança nasce numa branch curta, só dela.\nA IA abre o pull request, os testes rodam e alguém do time aprova.\nAprovado, entra na `stage`.',
    alone_how: 'A IA trabalha na `main` e faz o merge de cada mudança quando os testes passam.',
    read: 'Foi o que li', recommended: 'Recomendado',
    teamReason: 'Marquei “Em time”: vi 4 pessoas, e as mudanças entram por pull request.',
    right: 'Está certo', useRecommended: 'Usar o recomendado', go: 'Continuar',
    ready: ['O que é um pull request?', 'E se eu mudar de ideia depois?', 'Dá para trabalhar sem pull request?'],
    answers: ['É um pedido de merge. A mudança fica numa branch só dela até alguém olhar e aprovar; só então entra.', 'Pode, nas configurações do projeto, quando quiser.', 'Dá: escolha “Sozinho”, e cada mudança entra direto quando os testes passam.'],
    thinkingAsk: 'Quanto custa cada mudança?',
    envTitle: 'Vocês têm um ambiente de teste?',
    yes: 'Sim', yesLine: 'Ele atualiza a partir da {pick}.', yesWarn: 'A `homolog` não recebe nada há 7 meses.',
    perPr: 'Sim, um para cada pull request', perPrLine: 'Vercel, Netlify e parecidos.',
    local: 'Testamos no computador', localLine: 'As mudanças entram na `stage`, a gente testa e publica.',
    none: 'Não', noneLine: 'O que fica pronto já vai para os clientes.',
    envReason: 'Marquei “Sim”: vi em `.github/workflows/deploy-stage.yml` que a `stage` atualiza o ambiente de teste.',
    branch: 'A branch de onde o ambiente atualiza', filter: 'Filtrar as branches', suggested: 'Sugerida',
    branches: [['stage', '212 merges este ano · ontem'], ['main', 'padrão · 31 merges · há 3 dias'], ['feature/checkout-pix', '9 commits · hoje'], ['fix/frete-gratis', '2 commits · há 2 dias'], ['feature/cupons', '14 commits · há 3 semanas'], ['homolog', 'parada há 7 meses']],
    addAddress: 'Adicionar o endereço do ambiente', address: 'Endereço do ambiente de teste',
    testsBefore: 'Só isto os arquivos não disseram', testsTitle: 'Como rodo os testes da API?',
    tests: ['Com `pytest`, na pasta `api/`', 'Com `make test`', 'A API não tem testes'],
    testsReason: 'Recomendo “Com `pytest`, na pasta `api/`”: achei o pytest na lista do que a API usa.',
    other: 'Outra resposta', otherPlaceholder: 'Escreva como os testes rodam',
  },
};

const MODES = ['rest', 'other', 'how', 'branch', 'branch-open', 'warning', 'conversation', 'answer', 'thinking', 'no-ai', 'own-answer', 'empty'];

// the spec of a mode, as data (the page adds the callbacks); `then`: what the capture clicks after mounting
function specOf(mode, x) {
  const team = {
    title: x.teamTitle,
    options: [
      { id: 'alone', icon: 'user', label: x.alone, line: x.aloneLine, howItWorks: x.alone_how, oracleSays: x.aloneSays },
      { id: 'team', icon: 'users', label: x.team, line: x.teamLine, howItWorks: x.teamHow },
    ],
    recommended: { id: 'team', reason: x.teamReason, mark: x.read, selected: true },
    readyQuestions: x.ready.map((question, i) => ({ question, answer: x.answers[i] })),
    ask: 'answers',
    mainButton: { label: x.right, labelOther: x.go },
  };
  const env = (more = {}) => ({
    title: x.envTitle,
    options: [
      { id: 'branch', icon: 'server', label: x.yes, line: x.yesLine, howItWorks: x.yesLine.replace('{pick}', '`stage`'), warning: more.warning ? x.yesWarn : '',
        pick: { label: x.branch, value: more.branch || 'stage', suggested: 'stage', suggestedLabel: x.suggested, filter: x.filter, items: x.branches.map(([value, meta]) => ({ value, meta })) },
        field: { add: x.addAddress, label: x.address, placeholder: 'https://', value: more.address || '' } },
      { id: 'per-pr', icon: 'pull-request', label: x.perPr, line: x.perPrLine, howItWorks: x.perPrLine },
      { id: 'local', icon: 'desktop', label: x.local, line: x.localLine, howItWorks: x.localLine },
      { id: 'none', icon: 'minus', label: x.none, line: x.noneLine, howItWorks: x.noneLine },
    ],
    recommended: { id: 'branch', reason: x.envReason, mark: x.read, selected: true },
    readyQuestions: x.ready.map((question, i) => ({ question, answer: x.answers[i] })),
    ask: 'answers',
    mainButton: { label: x.right, labelOther: x.go },
  });
  switch (mode) {
    case 'other': return { spec: team, then: ['[data-option-id="alone"]'] };
    case 'how': return { spec: team, then: ['[data-option-id="team"] [data-testid="question-how"]'] };
    case 'branch': return { spec: env() };
    case 'branch-open': return { spec: env(), then: ['[data-testid="question-pick"]'] };
    case 'warning': return { spec: env({ warning: true, branch: 'homolog' }), then: ['[data-testid="question-field-add"]'], fill: ['[data-testid="question-field-input"]', 'https://stage.loja-web.com.br'] };
    case 'conversation': return { spec: team, then: ['[data-testid="question-open"]'] };
    case 'answer': return { spec: team, then: ['[data-testid="question-open"]', '[data-testid="question-ready"]'] };
    case 'thinking': return { spec: { ...team, ask: 'never' }, then: ['[data-testid="question-open"]'], type: x.thinkingAsk };
    case 'no-ai': return { spec: { ...team, ask: null }, then: ['[data-testid="question-open"]'] };
    case 'own-answer': return {
      spec: {
        before: x.testsBefore, title: x.testsTitle,
        options: x.tests.map((label, i) => ({ id: i, label })),
        recommended: { id: 0, reason: x.testsReason, mark: x.recommended, selected: true },
        mainButton: { label: x.useRecommended, labelOther: x.go },
        ownAnswer: { label: x.other, placeholder: x.otherPlaceholder, button: x.go },
        ask: 'answers',
      },
      then: ['[data-testid="question-own"]'],
    };
    case 'empty': return { spec: { ...team, recommended: { ...team.recommended, selected: false } } };
    default: return { spec: team };
  }
}

async function open({ args, js, pause, win }) {
  const x = TEXTS[args.lang] || TEXTS.en;
  // the app's window keeps a minimum width of 1100: the design's narrow width (1024) is below it
  win.setMinimumSize(400, 300);
  win.setContentSize(...args.size);
  await pause(300);
  const { spec, then = [], type = '', fill = null } = specOf(args.mode || 'rest', x);
  await js(`
    const spec = ${JSON.stringify(spec)};
    if (spec.ask === 'answers') spec.ask = async () => ${JSON.stringify(x.answers[0])};
    else if (spec.ask === 'never') spec.ask = () => new Promise(() => {});
    else delete spec.ask;
    const wide = innerWidth - 68 >= 976;
    const stage = document.createElement('div');
    stage.id = 'question-stage';
    stage.style.cssText = 'position:fixed;inset:0;z-index:2147483000;overflow:auto;scrollbar-gutter:stable both-edges;background:var(--bg);padding:' + (wide ? 83 : 75) + 'px 34px 0';
    const band = document.createElement('div');
    band.style.cssText = 'position:absolute;left:0;right:0;top:10px;height:49px;border:1px solid var(--border);border-radius:12px 12px 0 0;background:var(--panel)';
    const host = document.createElement('div');
    stage.append(band, host);
    document.body.appendChild(stage);
    window.Question.mount(host, spec);
    for (const sel of ${JSON.stringify(then)}) { stage.querySelector(sel)?.click(); await new Promise((r) => setTimeout(r, 200)); }
    const input = stage.querySelector('[data-testid="question-ask-input"]');
    if (${JSON.stringify(type)} && input) {
      input.value = ${JSON.stringify(type)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      stage.querySelector('[data-testid="question-ask-send"]').click();
    }
    const fill = ${JSON.stringify(fill)};
    if (fill) { const f = stage.querySelector(fill[0]); f.value = fill[1]; f.dispatchEvent(new Event('input', { bubbles: true })); }
    document.activeElement?.blur?.();`);
  await pause(300);
}

module.exports = {
  modes: MODES,
  open,
  specOf,
  TEXTS,
};
