// @ts-check
// #595: the project import's rules as data (part of #594), read by import-rules.js; plain values, no code.
// Transcribed from craftorio-docs assets/issues/project-import/regras.json (version 2, the approved one): its facts,
// combinations that do not happen, questions, options (icon, title, line, usual name, `agora`), `variantes`, rules,
// `jeitos` and `seguro`, with ids in English (APPROVED maps them back) and every text a key of the interface catalogs
// (packages/shared/i18n/*.json, namespace project_import; pt-BR says regras.json's words). Not here: an option's
// `valor` and `como`, the drawings and the screens' path (the screens', #594). Also here, not in regras.json: what the
// owner decided after it (#595): the `online` fact and the `delivery` question in place of the test environment (its
// options a proposal the owner has not seen), and one sentence, never a lock, on the AI merging alone with no tests;
// and the questions only the settings need (production_branch, work_branch, release).
// - FACT_VALUES: the facts the rules read and their values; `from` names a list of onboarding-model.js (PROFILE.tests,
//   PROFILE.ci), `extra` adds values that list lacks; `data: true` marks a name (a branch), not a kind: the check
//   samples it but does not go through it.
// - APPROVED: regras.json's ids for ours: facts { <ours>: [<theirs>, { <our value>: <theirs> }] }, questions
//   { <ours>: [<theirs>, { <our option>: <theirs> }] }, names { <ours>: <theirs> } (the {name}s of the texts).
// - IMPOSSIBLE: regras.json's `impossivel`, the fact combinations that do not happen (the check skips them).
// - DATA: the names a text shows when the facts do not give them: the branches ({main}, {test}).
// - EXAMPLE_NAMES: the names only the project can give (a file, a day, the platform, the repository, the publications
//   the platform counted and its name, #720 ...): a reason that names one the facts did not give is said by its
//   `general` text instead.
// - FROM_CORRECTION (#720): the reason of a recommendation whose rules read a fact the person corrected.
// - QUESTIONS: in the order they are asked (regras.json's `perguntas`, the owner's and the settings' ones in between),
//   each { id, title, short?, name?, variants?, options, asked, appear?, proof, recommend, discouraged?, setting?,
//   answersOf? }; title, short, name and every text below are catalog keys, their {name} filled from the facts' names
//   and a plural one ({ one, other }) said for one person or for a team (the `changes` answer);
//   - a `when` (regras.json's `se`): { <fact>: [values], '@<question>': [options] }, all must hold; null in a list
//     stands for an unknown fact; an '@' answer is the person's own, else the recommended option;
//   - appear (`aparece`): when the question exists for the project, else hidden; asked: true on every question (#720,
//     owner 2026-12-12: every question that exists for the project has its own screen, none is filled in silently,
//     and no fact skips one: regras.json's `pergunta` and `menosSe` are no longer followed);
//   - proof (#720): the facts that prove the recommendation when its winning rule reads none (its last rule, with no
//     `when`): the reading's proof shown with the recommended option;
//   - options: [{ id, icon?, title, line?, name?, now?, appear?, variants? }] (`agora` is `now`: "Changed because now
//     <now>"); an option's appear says when it exists for the project; variants (`variantes`): [{ when, <field>: key
//     or null }], the first that holds replaces those fields (a question's own variants do the same for its title);
//   - recommend (`regras`): [{ when?, option | fromFact | fromAnswer | fromData, reason, general?, unavailable? }],
//     the first that holds and gives a value wins, the last has no `when`; unavailable (`esconde`): options it hides;
//   - discouraged: [{ when, options, reason }]: options kept, with one sentence (never removed, never locked);
//   - setting: the project setting the answer becomes; answersOf: { <option>: { <question>: <option> } }, the other
//     answers a setting's value reads back as.
// - WAYS: regras.json's `jeitos`, the usual name of the way of working from the answers (the first that holds).
// - SAFE: regras.json's `seguro`: with no tests, no combination recommends these options.
// Browser: window.ImportRulesData; Node: module.exports.
(function (root) {
  'use strict';

  const K = 'project_import.';

  const FACT_VALUES = {
    baseBranch: { values: ['main', 'develop'], data: true },
    canPush: { values: ['yes', 'no'] },
    ci: { from: 'PROFILE.ci' },
    folder: { values: ['none', 'with-remote', 'local-only'] },
    history: { values: ['yes', 'empty'] },
    landing: { values: ['direct', 'reviewed', 'fork'] },
    mainPublishes: { values: ['nothing', 'test', 'customers'] },
    manifestMode: { values: ['local', 'remote', 'fork'] },
    mergeHistory: { values: ['maintainer', 'bot', 'none'] },
    mergePolicy: { values: ['maintainer', 'none'] },
    online: { values: [false, true] },
    people: { values: ['one', 'many'] },
    platformCadence: { values: ['per-merge', 'unknown'] },
    platformPublishes: { values: ['yes', 'no'] },
    previews: { values: ['no', 'yes'] },
    rc: { values: ['no', 'yes'] },
    releaseBranch: { values: ['main', 'production'], data: true },
    releaseBranches: { values: ['no', 'yes'] },
    remote: { values: ['platform', 'other', 'none'] },
    sensitive: { values: ['none', 'found'] },
    tagPublishes: { values: ['no', 'yes'] },
    testBranch: { values: ['no', 'yes'] },
    testBranchPublishes: { values: ['nothing', 'environment'] },
    tests: { from: 'PROFILE.tests', extra: ['few', 'none'] },
    versions: { values: ['none', 'manual', 'milestone', 'per-merge', 'train'] },
  };

  const NO_YES = { no: 'nao', yes: 'sim' };
  const APPROVED = {
    facts: {
      canPush: ['podeEnviar', { yes: 'sim', no: 'nao' }],
      ci: ['ci', { none: 'nenhum', release: 'versao', 'pr+release': 'pr' }],
      folder: ['pasta', { none: 'nao', 'with-remote': 'com-remoto', 'local-only': 'sem-remoto' }],
      history: ['historico', { yes: 'tem', empty: 'vazio' }],
      landing: ['entrada', { direct: 'direto', reviewed: 'revisada' }],
      mainPublishes: ['publica', { nothing: 'nada', test: 'teste', customers: 'clientes' }],
      people: ['pessoas', { one: 'uma', many: 'varias' }],
      previews: ['previa', NO_YES],
      rc: ['rc', NO_YES],
      releaseBranches: ['releases', NO_YES],
      remote: ['remoto', { platform: 'plataforma', other: 'outro', none: 'nenhum' }],
      sensitive: ['delicadas', { none: 'nada', found: 'achou' }],
      tagPublishes: ['publicaNaTag', NO_YES],
      testBranch: ['develop', NO_YES],
      testBranchPublishes: ['testeAr', { nothing: 'nada', environment: 'ambiente' }],
      tests: ['testes', { none: 'nenhum', few: 'poucos', unit: 'tem', 'unit+e2e': 'tem-e2e' }],
      versions: ['versoes', { none: 'nenhuma', manual: 'avulsas', milestone: 'marcos', 'per-merge': 'cada-mudanca', train: 'data-fixa' }],
    },
    questions: {
      source: ['fonte', { repository: 'repositorio', folder: 'pasta' }],
      tasks: ['tarefas', { platform: 'plataforma', local: 'local' }],
      changes: ['como', { local: 'sozinho', remote: 'time', fork: 'fork' }],
      test_environment: ['ambiente', { branch: 'branch', preview: 'previa', local: 'local', none: 'nao' }],
      when_release: ['quando', { decide: 'decidir', milestone: 'marco', each: 'cada', date: 'data' }],
      promote: ['sobe', { direct: 'direto', 'release-branch': 'release' }],
      release_candidate: ['rc', { on: 'ligada', off: 'desligada' }],
      publisher: ['publicador', { automation: 'automacao', ai: 'ia' }],
      test_order: ['ordem', { before: 'antes', after: 'depois', without: 'sem' }],
      ask_first: ['cuidado', { marked: 'marcadas', none: 'nenhuma' }],
      push: ['envio', { no: 'computador', yes: 'remoto' }],
      ai_merge: ['decide', { see_first: 'mostra', ask_when_unsure: 'duvida', always: 'segue' }],
    },
    names: {
      ciName: 'ci',
      day: 'dia',
      file: 'arquivo',
      main: 'main',
      n: 'n',
      next: 'prox',
      platform: 'plataforma',
      previewFile: 'arquivoPrevia',
      repo: 'repo',
      test: 'teste',
      testFile: 'arquivoTeste',
    },
  };

  const IMPOSSIBLE = [
    { when: { folder: ['with-remote'], remote: ['none'] }, because: 'a folder that is on GitHub has somewhere to live' },
    { when: { folder: ['local-only'], remote: ['platform', 'other'] }, because: 'a folder only on this computer is on no server' },
    { when: { remote: ['other', 'none'], canPush: ['no'] }, because: 'the permission is only read on GitHub and GitLab' },
    { when: { history: ['empty'], people: ['many'] }, because: 'with no history there is no way to see several people' },
    { when: { history: ['empty'], landing: ['reviewed'] }, because: 'with no history there is no reviewed change' },
    { when: { history: ['empty'], versions: ['manual', 'milestone', 'per-merge', 'train'] }, because: 'with no history there is no published version' },
    { when: { versions: ['none'], rc: ['yes'] }, because: 'a test version is a version' },
    { when: { ci: ['none'], mainPublishes: ['test', 'customers'] }, because: 'the automation is what publishes' },
    { when: { ci: ['none'], tagPublishes: ['yes'] }, because: 'the automation is what publishes' },
    { when: { ci: ['none'], versions: ['milestone', 'per-merge', 'train'] }, because: 'these rhythms are read from the automation' },
    { when: { testBranch: ['no'], testBranchPublishes: ['environment'] }, because: 'with no test branch, nothing is published from it' },
    { when: { ci: ['none'], testBranchPublishes: ['environment'] }, because: 'the automation is what publishes' },
    { when: { remote: ['other', 'none'], previews: ['yes'] }, because: 'an environment per pull request only exists on GitHub and GitLab' },
    { when: { testBranch: ['no'], releaseBranches: ['yes'] }, because: 'a release/ branch is born from the test branch' },
    { when: { history: ['empty'], releaseBranches: ['yes'] }, because: 'with no history there is no release/ branch' },
    { when: { history: ['empty'], testBranch: ['yes'] }, because: 'with no history there is no way to see where changes go' },
  ];

  const DATA = { main: 'main', test: 'develop' };

  const EXAMPLE_NAMES = [
    'ciName',
    'day',
    'file',
    'n',
    'next',
    'platform',
    'previewFile',
    'provider',
    'publications',
    'repo',
    'testFile',
  ];

  const DIRECT = ['local', 'team-direct'];
  const REVIEWED = ['remote', 'solo-pr'];
  const ALONE_OR_TEAM = [...DIRECT, ...REVIEWED];
  const TESTS = ['unit', 'unit+e2e'];
  const WITH_TEST_BRANCH = { '@test_environment': ['branch'], testBranch: ['yes'] };

  const QUESTIONS = [
    {
      id: 'source',
      asked: true,
      proof: ['folder'],
      title: `${K}source_title`,
      short: `${K}source_short`,
      appear: { folder: ['with-remote'] },
      options: [
        { id: 'repository', icon: 'mark-github', title: `${K}source_repository_title`, line: `${K}source_repository_line`, now: `${K}source_repository_now` },
        { id: 'folder', icon: 'folder', title: `${K}source_folder_title`, line: `${K}source_folder_line`, now: `${K}source_folder_now` },
      ],
      recommend: [
        { when: { folder: ['with-remote'] }, option: 'repository', reason: `${K}source_why_copy` },
        { when: { folder: ['local-only'] }, option: 'folder', reason: `${K}source_why_only_here` },
        { option: 'repository', reason: `${K}source_why_chosen` },
      ],
    },
    {
      id: 'tasks',
      asked: true,
      proof: ['remote'],
      title: `${K}tasks_title`,
      short: `${K}tasks_short`,
      options: [
        { id: 'platform', title: `${K}tasks_platform_title` },
        { id: 'local', title: `${K}tasks_local_title` },
      ],
      recommend: [
        { when: { remote: ['platform'], '@source': ['repository'] }, option: 'platform', reason: `${K}tasks_why_platform`, general: `${K}tasks_why_platform_general` },
        { option: 'local', reason: `${K}tasks_why_nowhere` },
      ],
    },
    {
      // the values of onboarding-model.js PROFILE.mode
      id: 'changes',
      asked: true,
      proof: ['people', 'landing'],
      title: `${K}changes_title`,
      short: `${K}changes_short`,
      setting: 'mode',
      options: [
        { id: 'local', icon: 'user', title: `${K}changes_local_title`, line: `${K}changes_local_line`, now: `${K}changes_local_now` },
        { id: 'solo-pr', icon: 'pull-request', title: `${K}changes_solo-pr_title`, line: `${K}changes_solo-pr_line`, now: `${K}changes_solo-pr_now` },
        { id: 'team-direct', icon: 'users', title: `${K}changes_team-direct_title`, line: `${K}changes_team-direct_line`, now: `${K}changes_team-direct_now` },
        { id: 'remote', icon: 'users', title: `${K}changes_remote_title`, line: `${K}changes_remote_line`, now: `${K}changes_remote_now` },
        {
          id: 'fork',
          icon: 'route',
          title: `${K}changes_fork_title`,
          line: `${K}changes_fork_line`,
          name: `${K}changes_fork_name`,
          now: `${K}changes_fork_now`,
          appear: { canPush: ['no'] },
          appearAlso: [{ landing: ['fork'] }, { manifestMode: ['fork'] }],
        },
      ],
      recommend: [
        { when: { landing: ['fork'] }, option: 'fork', reason: `${K}changes_why_upstream` },
        { when: { remote: ['platform'], canPush: ['no'], '@source': ['repository'] }, option: 'fork', unavailable: [...REVIEWED, 'team-direct'], reason: `${K}changes_why_cannot_push`, general: `${K}changes_why_cannot_push_general` },
        { when: { folder: ['with-remote'], '@source': ['folder'] }, option: 'local', unavailable: [...REVIEWED, 'fork'], reason: `${K}changes_why_only_folder`, general: `${K}changes_why_only_folder_general` },
        { when: { remote: ['none', 'other'], people: ['many'], landing: ['direct'] }, option: 'team-direct', unavailable: [...REVIEWED, 'fork'], reason: `${K}changes_why_team-direct` },
        { when: { remote: ['none'] }, option: 'local', unavailable: [...REVIEWED, 'fork'], reason: `${K}changes_why_only_here` },
        { when: { remote: ['other'] }, option: 'local', unavailable: [...REVIEWED, 'fork'], reason: `${K}changes_why_other_server` },
        { when: { history: ['empty'] }, option: 'local', reason: `${K}changes_why_no_history` },
        { when: { people: ['one'], landing: ['reviewed'] }, option: 'solo-pr', reason: `${K}changes_why_solo-pr` },
        { when: { people: ['many'], landing: ['direct'] }, option: 'team-direct', reason: `${K}changes_why_team-direct` },
        { when: { people: ['many'], landing: ['reviewed'] }, option: 'remote', reason: `${K}changes_why_many_reviewed`, general: `${K}changes_why_many_reviewed_general` },
        { when: { people: ['many'] }, option: 'remote', reason: `${K}changes_why_many`, general: `${K}changes_why_many_general` },
        { option: 'local', reason: `${K}changes_why_one` },
      ],
    },
    {
      id: 'test_environment',
      asked: true,
      proof: ['testBranch', 'mainPublishes', 'previews'],
      title: `${K}test_environment_title`,
      short: `${K}test_environment_short`,
      // #595 (owner): a project that is not online is asked how people receive a new version instead (delivery)
      appear: { '@changes': ALONE_OR_TEAM, online: [true, null] },
      options: [
        {
          id: 'branch',
          icon: 'server',
          title: `${K}test_environment_branch_title`,
          line: `${K}test_environment_branch_line`,
          name: `${K}test_environment_branch_name`,
          now: `${K}test_environment_branch_now`,
          variants: [{ when: { testBranch: ['no'] }, line: `${K}test_environment_branch_line_main`, now: `${K}test_environment_branch_now_main`, name: null }],
        },
        {
          id: 'preview',
          icon: 'pull-request',
          title: `${K}test_environment_preview_title`,
          line: `${K}test_environment_preview_line`,
          now: `${K}test_environment_preview_now`,
          appear: { remote: ['platform'], '@source': ['repository'] },
        },
        { id: 'local', icon: 'desktop', title: `${K}test_environment_local_title`, line: `${K}test_environment_local_line`, now: `${K}test_environment_local_now` },
        {
          id: 'none',
          icon: 'minus',
          title: `${K}test_environment_none_title`,
          line: `${K}test_environment_none_line`,
          now: `${K}test_environment_none_now`,
          variants: [{ when: { mainPublishes: ['nothing', 'test'] }, line: `${K}test_environment_none_line_main` }],
        },
      ],
      recommend: [
        { when: { testBranch: ['yes'], testBranchPublishes: ['environment'] }, option: 'branch', reason: `${K}test_environment_why_test_branch`, general: `${K}test_environment_why_test_branch_general` },
        { when: { remote: ['platform'], previews: ['yes'], '@source': ['repository'] }, option: 'preview', reason: `${K}test_environment_why_preview`, general: `${K}test_environment_why_preview_general` },
        { when: { testBranch: ['no'], mainPublishes: ['test'] }, option: 'branch', reason: `${K}test_environment_why_main_test`, general: `${K}test_environment_why_main_test_general` },
        { when: { testBranch: ['yes'] }, option: 'local', reason: `${K}test_environment_why_nothing_publishes` },
        { when: { mainPublishes: ['customers'] }, option: 'none', reason: `${K}test_environment_why_customers`, general: `${K}test_environment_why_customers_general` },
        { option: 'none', reason: `${K}test_environment_why_none` },
      ],
    },
    {
      // #595 (owner), not in regras.json: asked in place of the test environment; its options are a proposal the
      // owner has not seen, and no fact tells them apart yet (engine-gaps 1.19)
      id: 'delivery',
      asked: true,
      proof: ['online'],
      title: `${K}delivery_title`,
      short: `${K}delivery_short`,
      // an unknown `online` counts as online: the test environment is asked, not this
      appear: { '@changes': ALONE_OR_TEAM, online: [false] },
      options: [
        { id: 'registry', icon: 'package', title: `${K}delivery_registry_title`, line: `${K}delivery_registry_line`, now: `${K}delivery_registry_now` },
        { id: 'store', icon: 'phone', title: `${K}delivery_store_title`, line: `${K}delivery_store_line`, now: `${K}delivery_store_now` },
        { id: 'download', icon: 'download', title: `${K}delivery_download_title`, line: `${K}delivery_download_line`, now: `${K}delivery_download_now` },
      ],
      recommend: [{ option: 'registry', reason: `${K}delivery_why_registry` }],
    },
    {
      // regras.json {main}: the production branch, by its real name
      id: 'production_branch',
      asked: true,
      proof: ['releaseBranch'],
      title: `${K}production_branch_title`,
      setting: 'releaseBranch',
      recommend: [
        // #776: one story with "What I understood": the production branch found that publishes nothing yet says so
        { when: { mainPublishes: ['nothing'] }, fromFact: 'releaseBranch', reason: `${K}production_branch_why_found_unpublished` },
        { fromFact: 'releaseBranch', reason: `${K}production_branch_why_found` },
        { fromData: 'main', reason: `${K}production_branch_why_default` },
      ],
    },
    {
      // regras.json {cai}: where a ready change lands, the test branch after "Sim" from it or "testo no computador"
      id: 'work_branch',
      asked: true,
      proof: ['baseBranch'],
      title: `${K}work_branch_title`,
      setting: 'baseBranch',
      recommend: [
        { fromFact: 'baseBranch', reason: `${K}work_branch_why_found` },
        { when: { '@test_environment': ['local'] }, fromData: 'test', reason: `${K}work_branch_why_test` },
        { when: WITH_TEST_BRANCH, fromData: 'test', reason: `${K}work_branch_why_test` },
        { fromAnswer: 'production_branch', reason: `${K}work_branch_why_production` },
      ],
    },
    {
      id: 'when_release',
      asked: true,
      proof: ['mainPublishes', 'versions'],
      title: `${K}when_release_title`,
      short: `${K}when_release_short`,
      variants: [{ when: WITH_TEST_BRANCH, title: `${K}when_release_title_test`, short: `${K}when_release_short_test` }],
      appear: { '@changes': ALONE_OR_TEAM },
      options: [
        { id: 'decide', icon: 'tag', title: `${K}when_release_decide_title`, line: `${K}when_release_decide_line`, name: `${K}when_release_decide_name`, now: `${K}when_release_decide_now` },
        {
          id: 'milestone',
          icon: 'list-checks',
          title: `${K}when_release_milestone_title`,
          line: `${K}when_release_milestone_line`,
          name: `${K}when_release_milestone_name`,
          now: `${K}when_release_milestone_now`,
          appear: { '@test_environment': ['preview', 'local', 'none'] },
        },
        {
          id: 'each',
          icon: 'git-merge',
          title: `${K}when_release_each_title`,
          line: `${K}when_release_each_line`,
          name: `${K}when_release_each_name`,
          now: `${K}when_release_each_now`,
          appear: { '@test_environment': ['branch', 'preview', 'none'] },
          variants: [
            { when: WITH_TEST_BRANCH, title: `${K}when_release_each_title_test`, line: `${K}when_release_each_line_test`, now: `${K}when_release_each_now_test` },
            { when: { platformCadence: ['per-merge'] }, title: `${K}when_release_each_title_test` },
          ],
        },
        {
          id: 'date',
          icon: 'calendar',
          title: `${K}when_release_date_title`,
          line: `${K}when_release_date_line`,
          name: `${K}when_release_date_name`,
          now: `${K}when_release_date_now`,
          variants: [{ when: WITH_TEST_BRANCH, title: `${K}when_release_date_title_test`, line: `${K}when_release_date_line_test` }],
        },
      ],
      recommend: [
        { when: { platformCadence: ['per-merge'], versions: ['none', null], tests: [...TESTS, 'few', null], '@test_environment': ['branch', 'preview', 'none'] }, option: 'each', reason: `${K}when_release_why_each_proof`, general: `${K}when_release_why_each` },
        { when: { versions: ['per-merge'], tests: ['none'] }, option: 'decide', reason: `${K}when_release_why_each_no_tests` },
        { when: { versions: ['per-merge'], '@test_environment': ['local'] }, option: 'decide', reason: `${K}when_release_why_each_local` },
        { when: { versions: ['per-merge'] }, option: 'each', reason: `${K}when_release_why_each` },
        { when: { versions: ['train'] }, option: 'date', reason: `${K}when_release_why_date`, general: `${K}when_release_why_date_general` },
        { when: { versions: ['milestone'], '@test_environment': ['preview', 'local', 'none'] }, option: 'milestone', reason: `${K}when_release_why_milestone` },
        { option: 'decide', reason: `${K}when_release_why_decide` },
      ],
    },
    {
      id: 'promote',
      asked: true,
      proof: ['releaseBranches'],
      title: `${K}promote_title`,
      short: `${K}promote_short`,
      appear: { '@changes': REVIEWED, '@test_environment': ['branch', 'local'], testBranch: ['yes'] },
      options: [
        { id: 'direct', icon: 'arrow-up', title: `${K}promote_direct_title`, line: `${K}promote_direct_line`, name: `${K}promote_direct_name`, now: `${K}promote_direct_now` },
        {
          id: 'release-branch',
          icon: 'branch',
          title: `${K}promote_release_branch_title`,
          line: `${K}promote_release_branch_line`,
          name: `${K}promote_release_branch_name`,
          now: `${K}promote_release_branch_now`,
        },
      ],
      recommend: [
        { when: { releaseBranches: ['yes'], '@changes': REVIEWED, '@test_environment': ['branch', 'local'] }, option: 'release-branch', reason: `${K}promote_why_release_branches` },
        { option: 'direct', reason: `${K}promote_why_direct` },
      ],
    },
    {
      id: 'release_candidate',
      asked: true,
      proof: ['rc'],
      title: `${K}release_candidate_title`,
      short: `${K}release_candidate_short`,
      name: `${K}release_candidate_name`,
      appear: { '@changes': ALONE_OR_TEAM, '@when_release': ['decide', 'milestone', 'date'] },
      options: [
        { id: 'on', icon: 'tag', title: `${K}release_candidate_on_title`, line: `${K}release_candidate_on_line`, name: `${K}release_candidate_on_name`, now: `${K}release_candidate_on_now` },
        { id: 'off', icon: 'minus', title: `${K}release_candidate_off_title`, line: `${K}release_candidate_off_line`, now: `${K}release_candidate_off_now` },
      ],
      recommend: [
        { when: { '@when_release': ['each'] }, option: 'off', reason: `${K}release_candidate_why_each` },
        { when: { rc: ['yes'] }, option: 'on', reason: `${K}release_candidate_why_rc` },
        { when: { '@test_environment': ['none'], mainPublishes: ['customers'] }, option: 'on', reason: `${K}release_candidate_why_customers` },
        { option: 'off', reason: `${K}release_candidate_why_off` },
      ],
    },
    {
      // not in regras.json as a question: the project's release style (onboarding-model.js CHOICES.release, its
      // labels), said in one line from the answers above ("its path is not asked, it follows from the answers")
      id: 'release',
      asked: true,
      proof: ['versions'],
      title: `${K}release_title`,
      setting: 'release',
      answersOf: {
        'per-merge': { when_release: 'each' },
        'rc-stable': { release_candidate: 'on' },
        train: { when_release: 'date' },
      },
      options: [
        { id: 'milestone', title: 'onboarding.choice_release_milestone' },
        { id: 'per-merge', title: 'onboarding.choice_release_per_merge' },
        { id: 'train', title: 'onboarding.choice_release_train' },
        { id: 'rc-stable', title: 'onboarding.choice_release_rc_stable' },
      ],
      recommend: [
        { when: { versions: ['train'], '@when_release': ['date'] }, option: 'train', reason: `${K}release_why_date` },
        { when: { '@release_candidate': ['on'] }, option: 'rc-stable', reason: `${K}release_why_rc` },
        { when: { '@when_release': ['each'] }, option: 'per-merge', reason: `${K}release_why_each` },
        { when: { '@when_release': ['date'] }, option: 'train', reason: `${K}release_why_date` },
        { option: 'milestone', reason: `${K}release_why_milestone` },
      ],
    },
    {
      id: 'publisher',
      asked: true,
      proof: ['tagPublishes'],
      title: `${K}publisher_title`,
      short: `${K}publisher_short`,
      appear: { tagPublishes: ['yes'], '@changes': ALONE_OR_TEAM },
      options: [
        { id: 'automation', icon: 'zap', title: `${K}publisher_automation_title`, line: `${K}publisher_automation_line`, now: `${K}publisher_automation_now` },
        { id: 'ai', icon: 'bot', title: `${K}publisher_ai_title`, line: `${K}publisher_ai_line`, now: `${K}publisher_ai_now` },
      ],
      recommend: [
        { when: { tagPublishes: ['yes'] }, option: 'automation', reason: `${K}publisher_why_tag` },
        { option: 'ai', reason: `${K}publisher_why_none` },
      ],
    },
    {
      id: 'test_order',
      asked: true,
      proof: ['tests'],
      title: `${K}test_order_title`,
      short: `${K}test_order_short`,
      options: [
        { id: 'before', icon: 'circle-check', title: `${K}test_order_before_title`, line: `${K}test_order_before_line`, name: `${K}test_order_before_name`, now: `${K}test_order_before_now` },
        { id: 'after', icon: 'code', title: `${K}test_order_after_title`, line: `${K}test_order_after_line`, name: `${K}test_order_after_name`, now: `${K}test_order_after_now` },
        { id: 'without', icon: 'ban', title: `${K}test_order_without_title`, line: `${K}test_order_without_line`, now: `${K}test_order_without_now`, appear: { tests: ['none'] } },
      ],
      recommend: [
        { when: { tests: ['unit+e2e'] }, option: 'before', reason: `${K}test_order_why_e2e` },
        { when: { tests: ['none'] }, option: 'after', reason: `${K}test_order_why_none` },
        { when: { tests: ['few'] }, option: 'after', reason: `${K}test_order_why_few` },
        { option: 'after', reason: `${K}test_order_why_after` },
      ],
    },
    {
      id: 'ask_first',
      asked: true,
      proof: ['sensitive'],
      title: `${K}ask_first_title`,
      short: `${K}ask_first_short`,
      setting: 'ask_first',
      appear: { sensitive: ['found'] },
      options: [
        { id: 'marked', title: `${K}ask_first_marked_title` },
        { id: 'none', title: `${K}ask_first_none_title` },
      ],
      recommend: [
        { when: { sensitive: ['found'] }, option: 'marked', reason: `${K}ask_first_why_found` },
        { option: 'none', reason: `${K}ask_first_why_none` },
      ],
    },
    {
      // the option ids are the push_after_merge setting's values (a Local project only); #865: a repository the person
      // cannot push to (worked on locally, the fork offer's "Work locally") never pushes: "yes" does not exist for it
      id: 'push',
      asked: true,
      proof: ['tests', 'mainPublishes'],
      title: `${K}push_title`,
      short: `${K}push_short`,
      setting: 'push_after_merge',
      appear: { '@changes': DIRECT, remote: ['platform', 'other'], '@source': ['repository'] },
      options: [
        {
          id: 'no',
          icon: 'desktop',
          title: `${K}push_no_title`,
          line: `${K}push_no_line`,
          now: `${K}push_no_now`,
          variants: [{ when: { canPush: ['no'] }, line: `${K}push_no_line_cannot_push` }],
        },
        {
          id: 'yes',
          icon: 'arrow-up',
          title: `${K}push_yes_title`,
          line: `${K}push_yes_line`,
          now: `${K}push_yes_now`,
          variants: [{ when: { '@test_environment': ['branch', 'local'], testBranch: ['yes'] }, line: `${K}push_yes_line_test` }],
        },
      ],
      recommend: [
        { when: { canPush: ['no'] }, option: 'no', unavailable: ['yes'], reason: `${K}push_why_cannot_push`, general: `${K}push_why_cannot_push_general` },
        { when: { tests: ['none'] }, option: 'no', reason: `${K}push_why_no_tests` },
        { when: { '@test_environment': ['branch', 'local'], testBranch: ['yes'] }, option: 'yes', reason: `${K}push_why_test_branch` },
        { when: { mainPublishes: ['customers'] }, option: 'no', reason: `${K}push_why_customers` },
        { when: { mainPublishes: ['nothing'] }, option: 'yes', reason: `${K}push_why_nothing` },
        { option: 'no', reason: `${K}push_why_start` },
      ],
    },
    {
      // the setting only has on and off (auto_merge.enabled, engine-gaps 2.3): both "yes" options turn it on
      id: 'ai_merge',
      asked: true,
      proof: ['tests', 'ci'],
      title: `${K}ai_merge_title`,
      short: `${K}ai_merge_short`,
      setting: 'auto_merge.enabled',
      options: [
        { id: 'see_first', icon: 'eye', title: `${K}ai_merge_see_first_title`, line: `${K}ai_merge_see_first_line`, now: `${K}ai_merge_see_first_now` },
        {
          id: 'ask_when_unsure',
          icon: 'help',
          title: `${K}ai_merge_ask_when_unsure_title`,
          line: `${K}ai_merge_ask_when_unsure_line`,
          now: `${K}ai_merge_ask_when_unsure_now`,
          appear: { '@changes': ALONE_OR_TEAM },
        },
        { id: 'always', icon: 'play', title: `${K}ai_merge_always_title`, line: `${K}ai_merge_always_line`, now: `${K}ai_merge_always_now`, appear: { '@changes': ALONE_OR_TEAM } },
      ],
      recommend: [
        { when: { landing: ['fork'] }, option: 'see_first', unavailable: ['ask_when_unsure', 'always'], reason: `${K}ai_merge_why_fork` },
        { when: { '@changes': ['fork'] }, option: 'see_first', reason: `${K}ai_merge_why_fork` },
        { when: { mergePolicy: ['maintainer'] }, option: 'see_first', reason: `${K}ai_merge_why_merge_policy` },
        { when: { mergeHistory: ['maintainer'] }, option: 'see_first', reason: `${K}ai_merge_why_merge_history` },
        { when: { tests: ['none'] }, option: 'see_first', reason: `${K}ai_merge_why_no_tests` },
        { when: { '@test_environment': ['none'], mainPublishes: ['customers'] }, option: 'see_first', reason: `${K}ai_merge_why_customers` },
        { when: { tests: ['few'] }, option: 'see_first', reason: `${K}ai_merge_why_few` },
        // #772: "Yes" needs positive evidence (robots merge in the history; a manifest's auto_merge is decided before the
        // rules); tests and CI with no sign of who merges is the safe default, a person looks first
        { when: { '@changes': ['remote'], ci: ['pr+release'], tests: TESTS, mergeHistory: ['bot'] }, option: 'ask_when_unsure', reason: `${K}ai_merge_why_merge_bot` },
        { when: { '@changes': ['remote'], ci: ['pr+release'], tests: TESTS }, option: 'see_first', reason: `${K}ai_merge_why_merger_unknown` },
        { when: { '@changes': DIRECT, '@test_environment': ['branch', 'local'], testBranch: ['yes'], tests: TESTS }, option: 'ask_when_unsure', reason: `${K}ai_merge_why_test_branch` },
        { option: 'see_first', reason: `${K}ai_merge_why_start` },
      ],
      // #595 (owner): with no tests the AI may still merge alone when the person chooses it, said in one sentence
      discouraged: [
        { when: { tests: ['none'] }, options: ['ask_when_unsure', 'always'], reason: `${K}ai_merge_no_tests` },
        { when: { '@test_order': ['without'] }, options: ['ask_when_unsure', 'always'], reason: `${K}ai_merge_no_tests` },
      ],
    },
  ];

  const WAYS = [
    { when: { '@changes': ['fork'] }, name: `${K}way_fork` },
    { when: { '@changes': ['solo-pr'] }, name: `${K}way_github_flow` },
    { when: { '@changes': ['remote'], '@test_environment': ['branch', 'local'], '@promote': ['release-branch'] }, name: `${K}way_git_flow` },
    { when: WITH_TEST_BRANCH, name: `${K}way_environment_branches` },
    { when: { '@test_environment': ['local'] }, name: `${K}way_test_and_main` },
    { when: { '@changes': ['remote'] }, name: `${K}way_github_flow` },
    { name: `${K}way_direct` },
  ];

  const SAFE = {
    noTests: [{ tests: ['none'] }, { '@test_order': ['without'] }],
    forbidden: { ai_merge: ['ask_when_unsure', 'always'], push: ['yes'], when_release: ['each'] },
  };

  const api = {
    APPROVED,
    CHANGED: `${K}changed_because`,
    DATA,
    EXAMPLE_NAMES,
    FACT_VALUES,
    FROM_CORRECTION: `${K}why_from_correction`,
    IMPOSSIBLE,
    QUESTIONS,
    SAFE,
    modeOfChanges: (option) => ({ 'solo-pr': 'remote', 'team-direct': 'local' })[option] || option,
    teamOfChanges: (option) => option === 'remote' || option === 'team-direct',
    WAYS,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ImportRulesData = api;
})(typeof window !== 'undefined' ? window : globalThis);
