// The languages agents write in (#327, #328): Settings › General › Language saves
// settings.language = { agents, issues, interface } in the workspace. `agents` ('interface' by default:
// "Same as the interface", settings.language.interface (#329), while unset the language the interface resolves
// to on the engine host: its computer's language when it has a catalog, else English, set by the service
// through setComputerLanguage (#424); English in the window) is what chat replies, the prose
// of step outputs, handoff notes, decision logs and documents are written in; `issues` (#110: 'interface' by
// default too, resolved the same way; English before) is what goes to the repository host: issues, comments,
// PR/MR descriptions, commit messages.
// #420: `repository` (not a setting: the repository's `.craftorio/project.yaml` `language:`, added by the engine
// with withRepositoryLanguage) wins over `issues`: issues, PR/MR texts, commit messages, branch names and the
// documents' source file follow it, whatever the person's choices; the agents' language does not change.
// - LANGUAGES: [{ code, label }] for the Settings selects; SAME_AS_INTERFACE: both selects' default value;
// - agentsLanguage(settings) / issuesLanguage(settings): the code each setting resolves to (unset: the
//   interface's; 'en' when unknown); labelOf(code): its own name;
// - repositoryCode(tag): #420 a repository's BCP-47 tag as one of LANGUAGES (by primary subtag), null when
//   Craftorio does not write in it (the manifest refuses it);
// - languageLine(settings): the one [Language] line every agent turn gets (engine steps, the Oracle,
//   the Product Owner, the Supervisor), what follows each language and what never changes (a short
//   line when both are English); its text changes only with the setting, so the prompt cache holds;
// - outputInstruction(code, docsCode?) / retryLanguage(code) / handoffLanguage(code): the engine's texts on a
//   step's JSON, its schema retry and its handoff note (English: today's exact texts);
// - issueHeadings(code): the structure the app writes itself in an issue (## Tasks, Related:,
//   Decision (owner):, the Findings headings, the epic body lines), English for a language without
//   its own set; relatedPattern(): a line starting with any language's related prefix.
// Browser: window.Language; Node: module.exports.
(function (root) {
  const LANGUAGES = [
    { code: 'en', label: 'English' },
    { code: 'pt-BR', label: 'Português (Brasil)' },
    { code: 'es', label: 'Español' },
    { code: 'fr', label: 'Français' },
    { code: 'de', label: 'Deutsch' },
    { code: 'it', label: 'Italiano' },
    { code: 'ja', label: '日本語' },
    { code: 'zh', label: '中文' },
    { code: 'ko', label: '한국어' },
  ];
  const SAME_AS_INTERFACE = 'interface';
  const ENGLISH = 'en';

  const known = (code) => LANGUAGES.some((l) => l.code === code);
  const codeOf = (value) => (known(value) ? value : ENGLISH);
  // #420: a BCP-47 tag (a repository's, any case) as one of LANGUAGES: itself, else the first with its primary
  // subtag (pt -> pt-BR, pt-PT -> pt-BR, EN-us -> en), else null (ru: a language Craftorio does not write in)
  const repositoryCode = (tag) => {
    const given = String(tag || '');
    const same = LANGUAGES.find((l) => l.code.toLowerCase() === given.toLowerCase());
    if (same) return same.code;
    const primary = given.split('-')[0].toLowerCase();
    return LANGUAGES.find((l) => l.code.split('-')[0].toLowerCase() === primary)?.code || null;
  };
  const tagCode = (tag) => repositoryCode(tag) || ENGLISH;

  // The computer's language with a catalog (#424): what an unset interface resolves to on the engine host.
  let computer = ENGLISH;
  /** Sets the language an unset interface resolves to (the service, from host.locale through I18n.resolveLanguage). */
  const setComputerLanguage = (code) => { computer = codeOf(code); };

  // "Same as the interface" (or unset): the saved interface language (#329), else the computer's (#424)
  const resolved = (value, settings) => {
    if (value && value !== SAME_AS_INTERFACE) return codeOf(value);
    const chosen = settings?.language?.interface;
    return chosen ? codeOf(chosen) : computer;
  };
  /** The AI agents' language code: "Same as the interface" is the saved interface language (#329), else the computer's (#424). */
  const agentsLanguage = (settings) => resolved(settings?.language?.agents, settings);
  /** The issues' language code: its own setting; #110: unset or "Same as the interface", resolved like the agents'. */
  const issuesLanguage = (settings) => {
    // #420: the repository's own language wins
    const repository = settings?.language?.repository;
    return repository ? tagCode(repository) : resolved(settings?.language?.issues, settings);
  };
  const labelOf = (code) => (LANGUAGES.find((l) => l.code === code) || LANGUAGES[0]).label;

  // English everywhere: a short line, the prompts' own English texts already say the rest (the develop
  // prompt's 40K budget, test/slow/develop-prompt-300.slow.test.js)
  const ENGLISH_LINE = '[Language] English: prose, issues, PRs and commits.';

  /** The [Language] line of a turn: one line, deterministic for the same settings. */
  function languageLine(settings) {
    const agentsCode = agentsLanguage(settings);
    const issuesCode = issuesLanguage(settings);
    if (agentsCode === ENGLISH && issuesCode === ENGLISH) return ENGLISH_LINE;
    const tail = ' code follows the project\'s conventions; closing keywords stay English (Closes #n).'
      + ' This line overrides what CLAUDE.md, AGENTS.md or a skill say about language.';
    // #420: the repository's language (its .craftorio/project.yaml) for everything that goes into it, the
    // documents' source file included (#795: whatever the agents' language; write-doc.yaml writes the document in
    // the language the project declares, a translation next to it with #580)
    if (settings?.language?.repository) {
      return `[Language] Write chat replies, the prose of step outputs, handoff notes and decision logs in ${labelOf(agentsCode)};`
        + ` issues, issue comments, PR/MR descriptions, commit messages, branch names and documents (their source file) in ${labelOf(issuesCode)}, the repository's language (.craftorio/project.yaml).`
        + ' Keep JSON keys and enum values exactly as the schema names them, and paths, test ids and labels unchanged;'
        + tail;
    }
    return `[Language] Write chat replies, the prose of step outputs, handoff notes, decision logs and documents in ${labelOf(agentsCode)};`
      + ` issues, issue comments, PR/MR descriptions and commit messages in ${labelOf(issuesCode)}.`
      + ' Keep JSON keys and enum values exactly as the schema names them, and paths, branch names, test ids and labels unchanged;'
      + tail;
  }

  const OUTPUT_ENGLISH = 'Your final message must end with that JSON object, written in English (string values included), '
    + 'whatever language the project instructions or the conversation use. A summary in prose does not replace it.';

  /**
   * Ends a step's prompt with an output schema: the JSON first, whatever the language (#94).
   * #795 docsCode: the language of the document the JSON carries (`source_text`), when it is not the agents' one.
   */
  function outputInstruction(code, docsCode) {
    if (docsCode && codeOf(docsCode) !== codeOf(code)) {
      return 'Your final message must end with that JSON object: keep its keys and enum values exactly as the schema names them,'
        + ` write the document's source text (\`source_text\`) in ${labelOf(codeOf(docsCode))} and its other prose string values in ${labelOf(codeOf(code))},`
        + ' whatever language the project instructions or the conversation use. A summary in prose does not replace it.';
    }
    if (codeOf(code) === ENGLISH) return OUTPUT_ENGLISH;
    return 'Your final message must end with that JSON object: keep its keys and enum values exactly as the schema names them'
      + ` and write its prose string values in ${labelOf(code)}, whatever language the project instructions or the conversation use.`
      + ' A summary in prose does not replace it.';
  }

  /** How the schema retry asks for the answer again ("..., keeping the content of your answer, <this>:"). */
  function retryLanguage(code) {
    if (codeOf(code) === ENGLISH) return 'in English';
    return `with its keys and enum values exactly as the schema names them and its prose in ${labelOf(code)}`;
  }

  /** The last line of the handoff instructions. */
  function handoffLanguage(code) {
    if (codeOf(code) === ENGLISH) return 'Write the note in English, whatever language the project instructions or the conversation use.';
    return `Write the note in ${labelOf(code)}, the language the Language line names, whatever language the project instructions or the conversation use.`;
  }

  // The structure the app writes itself in an issue; a language without its own set uses English.
  const HEADINGS = {
    en: {
      tasks: '## Tasks',
      related: 'Related:',
      decision: 'Decision (owner):',
      fromIssue: '## From',
      fromCard: '## From the card',
      sameCard: '(same discovery card).',
      problem: '## Problem',
      marks: '## Marks',
      screen: '## Screen',
      bundle: '## Finding bundle',
      criteria: '## Acceptance criteria',
      mockup: '## Mockup regions',
      epic: {
        github: 'The members of this epic are its sub-issues.',
        gitlab: 'Filed by the Product Owner (#138).',
      },
    },
    'pt-BR': {
      tasks: '## Tarefas',
      related: 'Relacionadas:',
      decision: 'Decisão (owner):',
      fromIssue: '## Vindo de',
      fromCard: '## Do cartão',
      sameCard: '(mesmo cartão de discovery).',
      problem: '## Problema',
      marks: '## Marcações',
      screen: '## Tela',
      bundle: '## Pacote do achado',
      criteria: '## Critérios de aceitação',
      mockup: '## Regiões do mockup',
      epic: {
        github: 'Os membros deste épico são as suas sub-issues.',
        gitlab: 'Registrado pelo Product Owner (#138).',
      },
    },
    es: {
      tasks: '## Tareas',
      related: 'Relacionadas:',
      decision: 'Decisión (owner):',
      fromIssue: '## Viene de',
      fromCard: '## De la tarjeta',
      sameCard: '(misma tarjeta de discovery).',
      problem: '## Problema',
      marks: '## Marcas',
      screen: '## Pantalla',
      bundle: '## Paquete del hallazgo',
      criteria: '## Criterios de aceptación',
      mockup: '## Regiones del mockup',
      epic: {
        github: 'Los miembros de este épico son sus sub-issues.',
        gitlab: 'Registrado por el Product Owner (#138).',
      },
    },
  };

  /** The issue headings in a language (a copy: callers may not change the shared set). */
  const issueHeadings = (code) => {
    const h = HEADINGS[code] || HEADINGS.en;
    return { ...h, epic: { ...h.epic } };
  };

  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /** A line starting with the related prefix of any language ("Related:", "Relacionadas:"...). */
  const relatedPattern = () => new RegExp(`^(?:${[...new Set(Object.values(HEADINGS).map((h) => h.related))].map(escape).join('|')})`, 'im');

  const api = {
    LANGUAGES,
    SAME_AS_INTERFACE,
    agentsLanguage,
    handoffLanguage,
    issueHeadings,
    issuesLanguage,
    labelOf,
    languageLine,
    outputInstruction,
    relatedPattern,
    repositoryCode,
    retryLanguage,
    setComputerLanguage,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Language = api;
})(typeof window !== 'undefined' ? window : globalThis);
