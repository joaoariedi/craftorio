// @ts-check
// #420: a repository's content language, the `language: <BCP-47>` of its `.craftorio/project.yaml` (en, pt-BR):
// what Craftorio writes into that repository in (issues, PR/MR texts, commit messages, branch names, the
// documents' source file when it is English), whatever the person's interface language. Here, in the engine
// layer, so a run reads its worktree's (run/sessions.js languageSetting, once per folder);
// domains/project/project-manifest.js validates the field with the same languageTag and supportedLanguage and
// lists a wrong value among the manifest's errors.
// - languageTag(value): the trimmed tag when value is a BCP-47 language tag (any case: EN, pt-br), else null;
// - supportedLanguage(tag): whether Craftorio writes in that tag's language (shared/language.js LANGUAGES, by
//   primary subtag: pt-PT is written as Português (Brasil), the closest one);
// - repositoryLanguage(dir): the tag a checkout's manifest sets, null without one (no file, invalid YAML, not a
//   tag, or a language Craftorio does not write in);
// - #612 detectedLanguage(dir, issuesText): without a saved one, the language of the README, the 30 last commits
//   and the issues' text the caller holds (a run's issues, from inputs.task: no network call; common words counted
//   per language), null when nothing says; contentLanguage(dir, issuesText): the saved one, else the detected one
//   (what a run and the PR/MR body follow; project-manifest.js exports it as repositoryLanguage).

const fs = require('fs');
const path = require('path');
const Language = require('@craftorio/shared/language');
const { gitLogSync } = require('./engine-git');
const { projectDocument } = require('./project-document');

// a BCP-47 language tag (en, pt-BR, zh-Hant-TW); BCP-47 is case-insensitive
const LANGUAGE_TAG = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;

/**
 * @param {unknown} value
 * @returns {string|null}
 */
function languageTag(value) {
  const given = typeof value === 'string' ? value.trim() : '';
  return given && LANGUAGE_TAG.test(given) ? given : null;
}

/** @param {string} tag */
const supportedLanguage = (tag) => Language.repositoryCode(tag) != null;

/**
 * @param {string|null|undefined} dir the repository's folder (a project's, a run's worktree)
 * @returns {string|null}
 */
function repositoryLanguage(dir) {
  const tag = languageTag(projectDocument(dir)?.language);
  return tag && supportedLanguage(tag) ? tag : null;
}

// #612 words that tell a language apart in a README or a commit message (function words, the usual commit verbs);
// a word shared by two languages counts for both
const LANGUAGE_WORDS = {
  en: 'the and to of is for with that this when it in on are be from add fix update remove use should',
  'pt-BR': 'o os do da dos das não uma um com é está em no na ao aos quando como também isso para que adiciona corrige atualiza remove usa',
  es: 'el los las del y una un con es está en por cuando como también esto para que añade agrega corrige actualiza elimina',
  fr: 'le les des du et une un avec est dans pour que quand aussi ajoute corrige met supprime',
  de: 'der die das und ist mit für nicht ein eine wenn auch auf fügt behebt aktualisiert entfernt',
  it: 'il lo gli della delle e una un con è per che quando anche aggiunge corregge aggiorna rimuove',
};
const WORD_SETS = Object.entries(LANGUAGE_WORDS).map(([code, words]) => /** @type {[string, Set<string>]} */ ([code, new Set(words.split(' '))]));
const MIN_HITS = 5;

/** @param {string} dir @returns {string} the README's text (code blocks left out), '' without one */
function readmeText(dir) {
  try {
    const name = fs.readdirSync(dir).find((f) => /^readme(\.(md|markdown|txt|rst))?$/i.test(f));
    return name ? fs.readFileSync(path.join(dir, name), 'utf8').slice(0, 20000).replace(/```[\s\S]*?```/g, ' ') : '';
  } catch {
    return '';
  }
}

/** @param {string} dir @returns {string} the subjects and bodies of the 30 last commits, '' when git cannot read them */
const recentCommitsText = (dir) => gitLogSync(dir, ['-n', '30', '--format=%s%n%b']);

/**
 * #612: the language a repository is written in when its manifest says none: its README, its recent commits and
 * the text of its issues the caller already holds (a run's issue titles and bodies, no network call), word by word
 * against each language's common words; null when nothing says (too few words, or a tie).
 * @param {string|null|undefined} dir
 * @param {string} [issuesText] the project's issues' titles and bodies, '' when none
 * @returns {string|null}
 */
function detectedLanguage(dir, issuesText = '') {
  if (!dir || typeof dir !== 'string' || !fs.existsSync(dir)) return null;
  const issues = typeof issuesText === 'string' ? issuesText.replace(/```[\s\S]*?```/g, ' ') : '';
  const words = `${readmeText(dir)}\n${recentCommitsText(dir)}\n${issues}`.toLowerCase().match(/\p{L}+/gu) || [];
  const scores = WORD_SETS.map(([code, set]) => ({ code, hits: words.filter((w) => set.has(w)).length }))
    .sort((a, b) => b.hits - a.hits);
  const [best, next] = scores;
  return best.hits >= MIN_HITS && best.hits > next.hits ? best.code : null;
}

/**
 * #612: the language Craftorio writes into a repository in: its manifest's (the saved setting), else the one its
 * README, recent commits and issues are written in, else null (the person's choice, English by default).
 * @param {string|null|undefined} dir
 * @param {string} [issuesText] the project's issues' text the caller holds (detectedLanguage)
 * @returns {string|null}
 */
const contentLanguage = (dir, issuesText = '') => repositoryLanguage(dir) || detectedLanguage(dir, issuesText);

module.exports = {
  contentLanguage,
  detectedLanguage,
  languageTag,
  repositoryLanguage,
  supportedLanguage,
};
