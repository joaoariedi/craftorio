// @ts-check
// #595: the project import's recommendations (part of #594): for each question the recommended option, its reason
// and whether it is shown, from the facts the analysis found and the answers given so far, as the approved
// regras.json says them (its engine, motor.js, gives the same: import-rules-approved-595.test.js). Pure: no network,
// no model, no clock; the rules are data (import-rules-data.js), the texts the interface catalogs' (I18n.t, in `lang`
// or the current language), the tests fact as onboarding-model.js reads it (noTests: a `tests: null` with no test
// command is no tests).
// - questions: [{ id, asked, options?, setting? }] in the order they are asked (#720: asked is true for every one);
//   FACTS: { <fact>: [values] };
// - recommend(facts, answers, lang?, { corrected }?) → { <id>: { option, reason, hidden, asked, proof, corrected?,
//   options?, unavailable?, discouraged? } }: asked is true for every question that is not hidden (#720: no fact skips
//   one); proof the facts that prove the option (the winning rule's, else the question's `proof`, the known ones);
//   corrected: the facts the person corrected in "What I understood": when one of them decided the option (read by the
//   winning rule or a rule before it), the reason is FROM_CORRECTION's ("You corrected…"), never the reading's own, and
//   corrected is true (#720, map N33); a reason may state the reading's proof (publications, provider: the platform's
//   deployments);
//   always one option per question, with no facts too; options are all the question's options, unavailable the ones
//   that do not exist for this project (an option's `appear`, a rule's `unavailable`), discouraged { <option>: one
//   sentence } the ones advised against (recommend, never lock); a hidden question keeps its recommended option,
//   which later rules read, and the person's answer to it is ignored, as is an answer that is unavailable; facts may
//   carry the names the texts show (repo, platform, n, file, testFile, previewFile, day, ciName, next; the branches
//   from releaseBranch and baseBranch, {test} from `test` when given: a work branch the person picked, production's too);
// - view(facts, answers, lang?, { corrected }?) → { <id>: { title, short?, name?, options: [{ id, icon?, label, line?, usualName?,
//   now? }], recommended: { id, reason } } }: the texts of each question, its variants applied, only the options
//   that exist for the project (the question component's spec, ui-kit question.js);
// - wayOfWorking(facts, answers, lang?) → the usual name of the way of working (regras.json `jeitos`);
// - whatChanged(facts, before, after, lang?) → [{ question, before, after, cause, note }]: each question whose
//   recommended option the new answers changed, the earlier answer a rule read that caused it, and the screen's note
//   ("Changed because now you work alone.");
// - checkAll({ sample }?) → { checked, problems: [{ facts, answers, question, problem }] }: each combination of the
//   facts that can happen (`impossivel` skipped), with the recommended answers and with each option of each answer a
//   rule reads, gives one valid recommendation per question and none that SAFE forbids; `sample` checks that many,
//   spread evenly (the tests), none checks them all (CRAFTORIO_IMPORT_RULES_ALL=1);
// - toSettings(answers, facts?) → { mode, baseBranch, releaseBranch, push_after_merge, release, auto_merge:
//   { enabled }, ask_first } (the answered ones; with the facts, not the hidden questions, and an unavailable
//   option as the recommended one, #865), fromSettings(settings) the answers back, with the answers a setting implies
//   (`answersOf`);
// - readsOf(question, { texts }?) → { facts, answers } (Sets): the facts and the earlier answers its rules read (#599,
//   what a question waits for in the import), `texts` adding what its variants read;
// - a reason never states a name the facts did not give (EXAMPLE_NAMES): the rule's `general` text instead;
// - matches(when, facts, answers), namesOf(facts), normalize(facts), say(key, names, team, lang) and known(value): a
//   `when` holds, the names a text shows, the facts as the rules read them, a text in its plural form, a value given
//   (#602, the Oracle's ready answers, oracle-ready-answers.js);
// - platformWords(text, platform, repo): #776, a text in the platform's own words (the registry's request.noun, GitLab:
//   merge request), the platform found by id or label, else by the repository's address; say() applies it with
//   names.platform and names.repoUrl.
// Browser: window.ImportRules; Node: module.exports.
(function (root) {
  'use strict';

  const node = typeof module === 'object' && module.exports;
  /** @returns {any} */
  const data = () => (node ? require('./import-rules-data') : root.ImportRulesData);
  /** @returns {any} */
  const onboarding = () => (node ? require('./onboarding-model') : root.OnboardingModel);
  /** @returns {any} */
  const i18n = () => (node ? require('./i18n') : root.I18n);
  /** @returns {any} the platform registry (#351): each platform's own words */
  const platforms = () => (node ? require('./platforms') : root.Platforms);

  /** @param {string} name @returns {any[]} a named list of onboarding-model.js */
  function listOf(name) {
    const m = onboarding();
    if (name === 'PROFILE.tests') return m.PROFILE.tests.slice();
    if (name === 'PROFILE.ci') return m.PROFILE.ci.slice();
    throw new Error(`import-rules: unknown list ${name}`);
  }

  /** @returns {any[]} */
  const rulesOf = () => data().QUESTIONS;
  const idsOf = (/** @type {any} */ q) => (q.options ? q.options.map((/** @type {any} */ o) => o.id) : null);

  /** @type {Record<string, any[]>} */
  const cachedFacts = {};
  function factsOf() {
    if (!Object.keys(cachedFacts).length) {
      /** @type {Record<string, any>} */
      const specs = data().FACT_VALUES;
      for (const [name, s] of Object.entries(specs)) {
        cachedFacts[name] = [...(s.from ? listOf(s.from) : []), ...(s.values || []), ...(s.extra || [])];
      }
    }
    return cachedFacts;
  }

  const known = (/** @type {any} */ v) => v !== undefined && v !== null && v !== '';

  /** @param {Record<string, any>} facts */
  function nothingGoesToProduction(facts) {
    return facts.mainPublishes === 'nothing' && facts.versions === 'none' && facts.tagPublishes !== 'yes';
  }

  /** A value fits a question: one of its options, or any non-empty text when it has none. */
  function fits(/** @type {any} */ q, /** @type {any} */ value) {
    if (q.options) return idsOf(q).includes(value);
    return typeof value === 'string' && value.trim() !== '';
  }

  /**
   * A `when` holds: every fact and '@' answer is one of its values (null for an unknown fact).
   * @param {any} when @param {Record<string, any>} facts @param {Record<string, any>} effective
   */
  function matches(when, facts, effective) {
    if (!when) return true;
    for (const [key, expected] of Object.entries(when)) {
      const actual = key.startsWith('@') ? effective[key.slice(1)] : facts[key];
      const value = known(actual) ? actual : null;
      if (!(Array.isArray(expected) ? expected : [expected]).includes(value)) return false;
    }
    return true;
  }

  /** The facts as the rules read them: no tests (onboarding-model noTests), a test branch from two branch names. */
  function normalize(/** @type {Record<string, any>} */ facts) {
    const f = { ...facts };
    if (onboarding().noTests({ tests: f.tests, testCommand: f.testCommand })) f.tests = 'none';
    if (!known(f.testBranch) && known(f.baseBranch) && known(f.releaseBranch) && f.baseBranch !== f.releaseBranch) f.testBranch = 'yes';
    return f;
  }

  /** The names a text shows: the facts' own, the branches from releaseBranch and baseBranch, else DATA's. */
  function namesOf(/** @type {Record<string, any>} */ f) {
    /** @type {Record<string, any>} */
    const names = { ...data().DATA };
    for (const key of data().EXAMPLE_NAMES) if (known(f[key])) names[key] = f[key];
    if (known(f.releaseBranch)) names.main = f.releaseBranch;
    if (known(f.baseBranch) && f.baseBranch !== names.main) names.test = f.baseBranch;
    if (known(f.test)) names.test = f.test;
    return names;
  }

  /**
   * #776: a text in the words of the project's platform, the adapter the registry gives for `platform` (its id or label)
   * or else for the repository's address `repo`: the texts say the default platform's request noun (pull request), a
   * platform with another noun (GitLab: merge request) reads its own; an unknown platform's text stays as it is.
   * @param {string} text @param {any} platform @param {any} [repo]
   */
  function platformWords(text, platform, repo = undefined) {
    const P = platforms();
    const own = P.findPlatform(platform) || (repo ? P.projectPlatform({ repo }) : null);
    const said = P.platformOrDefault().request.noun;
    const noun = own?.request?.noun;
    if (!noun || noun === said) return String(text);
    const term = new RegExp(`\\b(${said[0]})(${said.slice(1)})(s?)\\b`, 'gi');
    return String(text).replace(term, (_m, first, _rest, plural) => `${first === first.toUpperCase() ? noun[0].toUpperCase() : noun[0]}${noun.slice(1)}${plural}`);
  }

  /** A catalog text, its {name}s filled and its plural form for one person or a team, in the platform's words (#776). */
  function say(/** @type {string} */ key, /** @type {Record<string, any>} */ names, /** @type {boolean} */ team, /** @type {string | undefined} */ lang = undefined) {
    return platformWords(i18n().t(key, { ...names, count: team ? 2 : 1 }, lang), names?.platform, names?.repoUrl);
  }

  /** A rule's reason, or its `general` text when the reason names a name the facts did not give. */
  function reasonOf(/** @type {any} */ rule, /** @type {Record<string, any>} */ names, /** @type {boolean} */ team, /** @type {string} */ lang) {
    const text = say(rule.reason, names, team, lang);
    const guessed = [...text.matchAll(/\{(\w+)\}/g)].some((m) => data().EXAMPLE_NAMES.includes(m[1]));
    return guessed && rule.general ? say(rule.general, names, team, lang) : text;
  }

  /** The value a recommend rule gives, or undefined when it gives none. */
  function valueOf(/** @type {any} */ rule, /** @type {any} */ q, /** @type {Record<string, any>} */ f, /** @type {Record<string, any>} */ effective, /** @type {Record<string, any>} */ names) {
    let value;
    if ('option' in rule) value = rule.option;
    else if (rule.fromFact) value = f[rule.fromFact];
    else if (rule.fromAnswer) value = effective[rule.fromAnswer];
    else if (rule.fromData) value = names[rule.fromData];
    return known(value) && fits(q, value) ? value : undefined;
  }

  /**
   * Every question in order, as regras.json's engine walks them: the winning rule, shown or hidden, the options that
   * exist, and the answer later rules read (the person's while it is shown and exists, else the recommended one).
   * @param {Record<string, any>} f normalized facts @param {Record<string, any>} a answers
   */
  function walk(f, a) {
    const names = namesOf(f);
    /** @type {Record<string, any>} */
    const effective = {};
    /** @type {Record<string, any>} */
    const steps = {};
    for (const q of rulesOf()) {
      let option;
      let rule = q.recommend[q.recommend.length - 1];
      for (const r of q.recommend) {
        if (!matches(r.when, f, effective)) continue;
        option = valueOf(r, q, f, effective, names);
        if (option === undefined) continue;
        rule = r;
        break;
      }
      const hidden = q.appear ? !matches(q.appear, f, effective) : false;
      // #720: every question that exists for the project is asked; no fact skips one
      const asked = !!q.asked && !hidden;
      const unavailable = (q.options || [])
        .filter((/** @type {any} */ o) => (rule.unavailable || []).includes(o.id)
          || (!matches(o.appear, f, effective) && !o.appearAlso?.some((/** @type {any} */ w) => matches(w, f, effective))))
        .map((/** @type {any} */ o) => o.id);
      const answer = a[q.id];
      const given = !hidden && fits(q, answer) && !unavailable.includes(answer);
      steps[q.id] = { q, rule, option, hidden, asked, unavailable, before: { ...effective } };
      effective[q.id] = given ? answer : option;
    }
    return { steps, effective, names, team: data().teamOfChanges(effective.changes) };
  }

  /** The facts a rule reads: its `when`'s (not the answers) and the one it copies. */
  const factsReadBy = (/** @type {any} */ rule) => [
    ...Object.keys(rule.when || {}).filter((k) => !k.startsWith('@')),
    ...(rule.fromFact ? [rule.fromFact] : []),
  ];

  /**
   * #720: what proves a step's recommendation: the facts its winning rule reads, else the question's `proof` ones, the
   * known ones only; and whether a fact the person corrected decided it (read by the winning rule, or the fact a rule
   * before it did not hold on).
   * @param {any} s a step of walk @param {Record<string, any>} f @param {string[]} corrected
   */
  function proofOf(s, f, corrected) {
    const own = factsReadBy(s.rule).filter((k) => known(f[k]));
    const proof = [...new Set(own.length ? own : (s.q.proof || []).filter((/** @type {string} */ k) => known(f[k])))];
    // an earlier rule left out only because a corrected fact is not one of its values (the rest of it holds)
    const missedOn = (/** @type {any} */ r) => {
      const when = Object.entries(r.when || {});
      const fixed = when.filter(([k]) => corrected.includes(k));
      const rest = Object.fromEntries(when.filter(([k]) => !corrected.includes(k)));
      return fixed.length > 0 && !matches(Object.fromEntries(fixed), f, s.before) && matches(rest, f, s.before);
    };
    const before = s.q.recommend.slice(0, s.q.recommend.indexOf(s.rule));
    return { proof, corrected: factsReadBy(s.rule).some((k) => corrected.includes(k)) || before.some(missedOn) };
  }

  /** The recommendations of one walk, their texts in `lang`. @param {string[]} [corrected] the facts the person corrected */
  function recsOf(/** @type {any} */ w, /** @type {Record<string, any>} */ f, /** @type {string} */ lang, corrected = []) {
    /** @type {Record<string, any>} */
    const out = {};
    for (const [id, s] of Object.entries(w.steps)) {
      const names = { ...w.names, value: s.option };
      const why = proofOf(s, f, corrected);
      const reason = why.corrected ? say(data().FROM_CORRECTION, names, w.team, lang) : reasonOf(s.rule, names, w.team, lang);
      /** @type {any} */
      const rec = { option: s.option, reason, hidden: s.hidden, asked: s.asked, proof: why.proof };
      if (why.corrected) rec.corrected = true;
      if (s.q.options) rec.options = idsOf(s.q);
      if (s.unavailable.length) rec.unavailable = s.unavailable.slice();
      for (const d of s.q.discouraged || []) {
        if (!matches(d.when, f, w.effective)) continue;
        for (const option of d.options) rec.discouraged = { ...rec.discouraged, [option]: say(d.reason, names, w.team, lang) };
      }
      out[id] = rec;
    }
    return out;
  }

  /** @typedef {(facts?: Record<string, any>, answers?: Record<string, any>, lang?: string, opts?: { corrected?: string[] }) => any} Reading */

  /** The normalized facts and the walk over them with the answers. */
  function walkFrom(/** @type {Record<string, any> | undefined} */ facts, /** @type {Record<string, any> | undefined} */ answers) {
    const f = normalize(facts || {});
    return { f, w: walk(f, answers || {}) };
  }

  /** @type {Reading} */
  const recommend = (facts, answers, lang, opts) => {
    const { f, w } = walkFrom(facts, answers);
    return recsOf(w, f, /** @type {string} */ (lang), opts?.corrected);
  };

  /** A question's or an option's texts, the first of its variants that holds applied (regras.json `com`). */
  function withVariant(/** @type {any} */ x, /** @type {Record<string, any>} */ f, /** @type {Record<string, any>} */ effective) {
    const v = (x.variants || []).find((/** @type {any} */ y) => matches(y.when, f, effective));
    if (!v) return x;
    const { when, ...fields } = v;
    return { ...x, ...fields };
  }

  /** An option's texts in `lang`, its variants applied. */
  function optionTexts(/** @type {any} */ o, /** @type {Record<string, any>} */ f, /** @type {any} */ w, /** @type {string} */ lang) {
    const x = withVariant(o, f, w.effective);
    const text = (/** @type {string | null | undefined} */ key) => (key ? say(key, w.names, w.team, lang) : undefined);
    /** @type {any} */
    const out = { id: x.id, label: text(x.title) };
    if (x.icon) out.icon = x.icon;
    for (const [field, key] of [['line', x.line], ['usualName', x.name], ['now', x.now]]) if (key) out[field] = text(key);
    return out;
  }

  /** @type {Reading} */
  const view = (facts, answers, lang, opts) => {
    const { f, w } = walkFrom(facts, answers);
    const l = /** @type {string} */ (lang);
    const recs = recsOf(w, f, l, opts?.corrected);
    /** @type {Record<string, any>} */
    const out = {};
    for (const [id, s] of Object.entries(w.steps)) {
      const q = withVariant(s.q, f, w.effective);
      /** @type {any} */
      const v = { title: say(q.title, w.names, w.team, l) };
      if (q.short) v.short = say(q.short, w.names, w.team, l);
      if (q.name) v.name = say(q.name, w.names, w.team, l);
      v.options = (q.options || []).filter((/** @type {any} */ o) => !s.unavailable.includes(o.id)).map((/** @type {any} */ o) => optionTexts(o, f, w, l));
      v.recommended = { id: recs[id].option, reason: recs[id].reason };
      out[id] = v;
    }
    return out;
  };

  /** @type {Reading} */
  const wayOfWorking = (facts, answers, lang) => {
    const { f, w } = walkFrom(facts, answers);
    const way = data().WAYS.find((/** @type {any} */ x) => matches(x.when, f, w.effective));
    return say(way.name, w.names, w.team, /** @type {string} */ (lang));
  };

  /** The answers a step's winning rule read (its `@` conditions and the answer it copies). */
  const readBy = (/** @type {any} */ rule) => [
    ...Object.keys(rule.when || {}).filter((k) => k.startsWith('@')).map((k) => k.slice(1)),
    ...(rule.fromAnswer ? [rule.fromAnswer] : []),
  ];

  /**
   * @param {Record<string, any>} [facts]
   * @param {Record<string, any>} [before]
   * @param {Record<string, any>} [after]
   * @param {string} [lang]
   */
  function whatChanged(facts, before, after, lang) {
    const f = normalize(facts || {});
    const l = /** @type {string} */ (lang);
    const wb = walk(f, before || {});
    const wa = walk(f, after || {});
    /** @type {any[]} */
    const out = [];
    for (const q of rulesOf()) {
      const b = wb.steps[q.id];
      const a = wa.steps[q.id];
      if (b.option === a.option) continue;
      // the mockup's note: the first answer read by the rule that won before or the one that wins now that differs
      const cause = [...readBy(b.rule), ...readBy(a.rule)].find((id) => b.before[id] !== a.before[id]);
      if (!cause) continue;
      const causeQ = rulesOf().find((x) => x.id === cause);
      const option = (causeQ.options || []).find((/** @type {any} */ o) => o.id === wa.effective[cause]);
      const now = option ? withVariant(option, f, wa.effective).now : null;
      if (!now) continue;
      const note = say(data().CHANGED, { now: say(now, wa.names, wa.team, l) }, wa.team, l);
      out.push({ question: q.id, before: b.option, after: a.option, cause, note });
    }
    return out;
  }

  /** The problems of one combination: what the tests check, per question, and SAFE. */
  function problemsOf(/** @type {Record<string, any>} */ facts, /** @type {Record<string, any>} */ answers) {
    const f = normalize(facts);
    const w = walk(f, answers);
    const recs = recsOf(w, f, 'en');
    /** @type {any[]} */
    const problems = [];
    const add = (/** @type {string} */ question, /** @type {string} */ problem) => problems.push({ facts, answers, question, problem });
    const qs = rulesOf();
    for (const q of qs) {
      const rec = recs[q.id];
      if (!rec) { add(q.id, 'no recommendation'); continue; }
      if (typeof rec.option !== 'string' || rec.option === '') add(q.id, 'no option');
      else if (q.options && !idsOf(q).includes(rec.option)) add(q.id, `${rec.option} is not one of its options`);
      if (typeof rec.reason !== 'string' || rec.reason.trim() === '') add(q.id, 'no reason');
      else if (/\{\w+\}/.test(rec.reason)) add(q.id, `a name left unfilled in "${rec.reason}"`);
      if (typeof rec.hidden !== 'boolean') add(q.id, 'neither shown nor hidden');
      if (q.options && (rec.unavailable || []).length >= q.options.length) add(q.id, 'no option exists');
      for (const [option, why] of Object.entries(rec.discouraged || {})) {
        if (/[.!?]\s+\S/.test(String(why).trim())) add(q.id, `${option} is discouraged in more than one sentence`);
      }
    }
    if (Object.keys(recs).length !== qs.length) add('', 'a recommendation for no question');
    const safe = data().SAFE;
    if (safe.noTests.some((/** @type {any} */ x) => matches(x, f, w.effective))) {
      for (const [id, options] of Object.entries(safe.forbidden)) {
        if (recs[id] && /** @type {any[]} */ (options).includes(recs[id].option)) add(id, `recommends ${recs[id].option} with no tests`);
      }
    }
    return problems;
  }

  /**
   * #599: what a question's rules read → { facts, answers } (Sets: the facts, the earlier questions' ids): appear,
   * the options' appear, recommend's when, fromFact and fromAnswer, discouraged; `texts` adds what its texts'
   * variants read (the question's and the options').
   * @param {any} q
   * @param {{ texts?: boolean }} [opts]
   */
  function readsOf(q, { texts = false } = {}) {
    const facts = new Set();
    const answers = new Set();
    const scan = (/** @type {any} */ when) => {
      for (const key of Object.keys(when || {})) (key.startsWith('@') ? answers.add(key.slice(1)) : facts.add(key));
    };
    scan(q.appear);
    for (const o of q.options || []) {
      scan(o.appear);
      for (const w of o.appearAlso || []) scan(w);
      if (texts) for (const v of o.variants || []) scan(v.when);
    }
    if (texts) for (const v of q.variants || []) scan(v.when);
    for (const r of q.recommend || []) {
      scan(r.when);
      if (r.fromFact) facts.add(r.fromFact);
      if (r.fromAnswer) answers.add(r.fromAnswer);
    }
    for (const d of q.discouraged || []) scan(d.when);
    return { facts, answers };
  }

  /** The questions a rule reads the answer of: only their answers can change a recommendation. */
  function readAnswers() {
    const read = new Set();
    for (const q of rulesOf()) for (const id of readsOf(q).answers) read.add(id);
    return read;
  }

  const impossible = (/** @type {Record<string, any>} */ f) => data().IMPOSSIBLE.some((/** @type {any} */ i) => matches(i.when, f, {}));

  /** A combination that cannot happen made possible: the last fact of each broken rule takes its first other value. */
  function repair(/** @type {Record<string, any>} */ facts) {
    const f = { ...facts };
    const all = factsOf();
    for (let round = 0; round < 10; round++) {
      const broken = data().IMPOSSIBLE.find((/** @type {any} */ i) => matches(i.when, f, {}));
      if (!broken) break;
      const keys = Object.keys(broken.when);
      const last = keys[keys.length - 1];
      f[last] = all[last].find((v) => !broken.when[last].includes(v));
    }
    return f;
  }

  /** @param {{ sample?: number }} [opts] */
  function checkAll({ sample } = {}) {
    const specs = data().FACT_VALUES;
    const facts = factsOf();
    // the facts' kinds (the names stay at their defaults), each combination with these answer variants: the
    // recommended ones, then each option of each answer a rule reads
    const dims = Object.keys(facts).filter((name) => !specs[name].data).map((name) => ({ name, values: facts[name] }));
    /** @type {Array<Record<string, any>>} */
    const variants = [{}];
    const read = readAnswers();
    for (const q of rulesOf()) {
      if (!read.has(q.id)) continue;
      for (const option of idsOf(q) || []) variants.push({ [q.id]: option });
    }
    const combos = dims.reduce((n, d) => n * d.values.length, 1);
    const factsAt = (/** @type {number} */ index) => {
      /** @type {Record<string, any>} */
      const f = {};
      for (const d of dims) {
        f[d.name] = d.values[index % d.values.length];
        index = Math.floor(index / d.values.length);
      }
      return f;
    };
    /** @type {any[]} */
    const problems = [];
    let checked = 0;
    if (sample && sample > 0) {
      const total = combos * variants.length;
      const count = Math.min(Math.floor(sample), total);
      for (let i = 0; i < count; i++) {
        // spread evenly over the combinations, the same ones every time; an impossible one is made possible
        const index = Math.floor((i * total) / count);
        const f = repair(factsAt(Math.floor(index / variants.length)));
        problems.push(...problemsOf(f, variants[index % variants.length]));
        checked++;
      }
      return { checked, problems };
    }
    for (let factIndex = 0; factIndex < combos; factIndex++) {
      const f = factsAt(factIndex);
      if (impossible(f)) continue;
      const base = walk(normalize(f), {}).steps;
      for (const answers of variants) {
        // an answer that is the recommended one, or to a hidden question, gives the recommended answers again
        const [id, option] = Object.entries(answers)[0] || [];
        if (id && (base[id].hidden || base[id].option === option)) continue;
        problems.push(...problemsOf(f, answers));
        checked++;
      }
    }
    return { checked, problems };
  }

  const AUTO_MERGE = 'auto_merge.enabled';
  // ai_merge's options as the setting: only on and off exist, so both "yes" read back as the recommended one
  const MERGE_ON = 'ask_when_unsure';

  /**
   * @param {Record<string, any>} [answers]
   * @param {Record<string, any>} [facts] with them, a hidden question's answer is not a setting
   * @returns {Record<string, any>}
   */
  function toSettings(answers, facts) {
    const a = answers || {};
    const recs = facts ? recommend(facts, a) : null;
    /** @type {Record<string, any>} */
    const settings = {};
    for (const q of rulesOf()) {
      if (!q.setting || !known(a[q.id]) || !fits(q, a[q.id])) continue;
      // with the facts: not a hidden question's answer; an option that does not exist for the project is its
      // recommended one (#865: "yes" to pushing a repository the person cannot push to is saved as "no")
      if (recs?.[q.id].hidden) continue;
      const answer = recs && (recs[q.id].unavailable || []).includes(a[q.id]) ? recs[q.id].option : a[q.id];
      if (!known(answer)) continue;
      if (q.setting === AUTO_MERGE) settings.auto_merge = { enabled: answer !== 'see_first' };
      else if (q.id === 'changes') settings.mode = data().modeOfChanges(answer);
      else settings[q.setting] = answer;
    }
    return settings;
  }

  /** @param {Record<string, any>} [settings] @returns {Record<string, any>} */
  function fromSettings(settings) {
    const s = settings || {};
    /** @type {Record<string, any>} */
    const answers = {};
    for (const q of rulesOf()) {
      if (!q.setting) continue;
      if (q.setting === AUTO_MERGE) {
        if (s.auto_merge && typeof s.auto_merge.enabled === 'boolean') answers[q.id] = s.auto_merge.enabled ? MERGE_ON : 'see_first';
      } else if (known(s[q.setting])) answers[q.id] = s[q.setting];
    }
    // a setting's value also reads back as the other answers that made it (release per-merge → when_release each)
    for (const q of rulesOf()) {
      const more = q.answersOf && known(answers[q.id]) ? q.answersOf[answers[q.id]] : null;
      for (const [id, option] of Object.entries(more || {})) if (!known(answers[id])) answers[id] = option;
    }
    return answers;
  }

  const api = {
    modeOfChanges: (option) => data().modeOfChanges(option),
    teamOfChanges: (option) => data().teamOfChanges(option),
    get FACTS() {
      return factsOf();
    },
    get questions() {
      return rulesOf().map((q) => ({
        id: q.id,
        asked: !!q.asked,
        ...(q.options ? { options: idsOf(q) } : {}),
        ...(q.setting ? { setting: q.setting } : {}),
      }));
    },
    checkAll,
    fromSettings,
    known,
    matches,
    namesOf,
    normalize,
    nothingGoesToProduction,
    platformWords,
    readsOf,
    recommend,
    say,
    toSettings,
    view,
    wayOfWorking,
    whatChanged,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ImportRules = api;
})(typeof window !== 'undefined' ? window : globalThis);
