// #420: the repository's language (`.craftorio/project.yaml` `language:`) travels in the settings object as
// `language.repository`, e.g. { language: { interface: 'pt-BR', repository: 'en' } }. It is what goes into the
// repository (issues, PR/MR titles and bodies, commit messages, branch names, the documents' source file),
// whatever the person's choices; the interface (chat replies, step output prose, handoff notes) keeps the
// person's language. No repository language: today's behaviour. Acceptance tests, written before the code.
const test = require('node:test');
const assert = require('node:assert/strict');
const { agentsLanguage, issuesLanguage, languageLine, outputInstruction } = require('../language');

const PT_ON_EN_REPO = { language: { interface: 'pt-BR', repository: 'en' } };

test('#420 the repository language is the issues language over a pt-BR interface', () => {
  assert.equal(issuesLanguage(PT_ON_EN_REPO), 'en');
});

test('#420 the repository language wins over an explicit issues language', () => {
  assert.equal(issuesLanguage({ language: { interface: 'pt-BR', issues: 'pt-BR', repository: 'en' } }), 'en');
});

test('#420 a pt-BR repository writes its issues in pt-BR under an English interface', () => {
  assert.equal(issuesLanguage({ language: { interface: 'en', repository: 'pt-BR' } }), 'pt-BR');
});

test('#420 the agents keep the person\'s interface language on a repository with its own language', () => {
  assert.equal(agentsLanguage(PT_ON_EN_REPO), 'pt-BR');
});

test('#420 without a repository language the issues follow the interface as today', () => {
  assert.equal(issuesLanguage({ language: { interface: 'pt-BR' } }), 'pt-BR');
});

test('#420 the [Language] line keeps chat replies in the person\'s language', () => {
  assert.equal(/chat replies[^;]*Português \(Brasil\)/.test(languageLine(PT_ON_EN_REPO)), true);
});

test('#420 the [Language] line names the repository language for commit messages', () => {
  assert.equal(/commit messages[^;.]*English/.test(languageLine(PT_ON_EN_REPO)), true);
});

test('#420 the [Language] line names the repository language for branch names', () => {
  assert.equal(/branch names[^;.]*English/i.test(languageLine(PT_ON_EN_REPO)), true);
});

test('#420 the [Language] line names the repository language for the documents\' source file', () => {
  assert.equal(/documents[^;]*English/.test(languageLine(PT_ON_EN_REPO)), true);
});

// review round 1: a repository that is not English (English interface, pt-BR repository)
const EN_ON_PT_REPO = { language: { interface: 'en', repository: 'pt-BR' } };

test('#420 an English interface on a pt-BR repository: the line names pt-BR for issues, commits and branch names', () => {
  const line = languageLine(EN_ON_PT_REPO);
  assert.equal(/commit messages[^;.]*Português \(Brasil\)/.test(line), true, line);
  assert.equal(/branch names[^;.]*Português \(Brasil\)/.test(line), true, line);
  assert.equal(/\.craftorio\/project\.yaml/.test(line), true, line);
});

// #795 (replaces #420's "documents stay in the agents' language"): the documents follow the repository's language
test('#420 #795 an English interface on a pt-BR repository: chat replies stay in English, documents go to Português (Brasil)', () => {
  const line = languageLine(EN_ON_PT_REPO);
  assert.equal(/chat replies[^;]*in English;/.test(line), true, line);
  assert.equal(/documents \(their source file\) in Português \(Brasil\)/.test(line), true, line);
  assert.equal(/documents in English/.test(line), false, line);
});

test('#795 explicit agents and issues languages on a pt-BR repository: documents in Português (Brasil)', () => {
  for (const code of ['en', 'pt-BR']) {
    const line = languageLine({ language: { agents: code, issues: code, repository: 'pt-BR' } });
    assert.equal(/documents \(their source file\) in Português \(Brasil\)/.test(line), true, line);
    assert.equal(/documents[^;]*English/.test(line), false, line);
  }
});

test('#795 #580 a pt-BR interface on an English repository still writes the documents\' source file in English', () => {
  const line = languageLine(PT_ON_EN_REPO);
  assert.equal(/documents \(their source file\) in English/.test(line), true, line);
  assert.equal(/chat replies[^;]*Português \(Brasil\)/.test(line), true, line);
});

test('#795 outputInstruction with a documents language other than the agents\' names both, never "string values included"', () => {
  const text = outputInstruction('en', 'pt-BR');
  assert.equal(text.includes('string values included'), false, text);
  assert.match(text, /source_text`?\) in Português \(Brasil\)/);
  assert.match(text, /other prose string values in English/);
  assert.match(outputInstruction('pt-BR', 'en'), /source_text`?\) in English/);
});

test('#795 outputInstruction without a documents language, or the same one, is unchanged', () => {
  assert.equal(outputInstruction('en', null), outputInstruction('en'));
  assert.equal(outputInstruction('en', 'en'), outputInstruction('en'));
  assert.equal(outputInstruction('pt-BR', 'pt-BR'), outputInstruction('pt-BR'));
  assert.match(outputInstruction('en'), /written in English \(string values included\)/);
});

test('#420 the line for an English interface on an English repository is the short English line', () => {
  assert.equal(languageLine({ language: { interface: 'en', repository: 'en' } }), '[Language] English: prose, issues, PRs and commits.');
});

test('#420 a repository tag outside the language list maps by its primary subtag (pt -> pt-BR, en-US -> en)', () => {
  assert.equal(issuesLanguage({ language: { interface: 'en', repository: 'pt' } }), 'pt-BR');
  assert.equal(issuesLanguage({ language: { interface: 'pt-BR', repository: 'en-US' } }), 'en');
  assert.equal(issuesLanguage({ language: { interface: 'pt-BR', repository: 'pt-br' } }), 'pt-BR');
});

test('#420 a repository language Craftorio does not write in (ru) falls back to English, not to the interface', () => {
  assert.equal(issuesLanguage({ language: { interface: 'pt-BR', repository: 'ru' } }), 'en');
});
