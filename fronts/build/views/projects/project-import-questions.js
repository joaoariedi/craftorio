/* global api, t */
// @ts-check
// #607: the project import's question screens: the kit's question component (window.Question, packages/ui-kit/question.js)
// filled in from the rules and the person's answers (project-import-answers.js). window.ProjectImportQuestions({ answers,
// cur, goOn, internalFacts, redraw, repos, said, heading?, mainButton?, place? }) gives the import, over its state (#608:
// the project's settings › How it works too, with its own heading { id, level }, main button's words mainButton(read) →
// { label, labelOther } and `place`, the selector of the element the question is mounted in):
// - has(id): whether a screen is a question (a question of import-rules.js, or tests_where: where the tests run, asked
//   after ai_merge, #720); ready(id): nothing it needs is still being read (the state's `questions`,
//   #599, the project's own reads, and a project of today's answers being filled in);
// - mount(container, id): the question, the answer in force marked (the recommended one, or the person's earlier one; the
//   option marked on screen when the same question is drawn again), its title the screen's h1 (#project-import-title);
//   onChoose keeps the answer (answers.answer) and calls goOn(id); mounted() the id on screen, unmount() leaves it;
// - what the Oracle says: the reason of the recommended option; for another one, what it changes (<question>_<option>_says)
//   or the one sentence against it (recommend, never lock); its ready questions (OracleReadyAnswers) and a typed one
//   (api.askOracleQuestion), this last only with an AI CLI on this computer; #778: what an answer cost is added to the
//   import's spending (cur().spentUsd) and the header reads the usage again;
// - the branch of the test environment is picked in its card ({pick}), from the project's branches
//   (cur().hints.branchList); one that looks wrong is warned about in the card and allowed; production_branch and
//   work_branch are one card each, the branch by its name picked in it, the branch read suggested (answers.suggested) and
//   a branch picked said as the person's own choice (#720);
// - the recommendation's proof (#720): the sentences of the facts it reads, or the person's correction it follows,
//   shown under the recommended option and sent to the Oracle (facts.recommendationProof);
// - oracle(container, screen): the Oracle alone, beside the end.
// The texts: project_import.<question>_<option>_how / _says / _value, with a _main (no test branch) or _test (a test
// branch) form where the sentence changes.
// Uses app.js globals (api, t) and window.ImportRules, window.OracleReadyAnswers, window.ProjectImportDiagrams, window.Question.

(function () {
  const TESTS_WHERE = 'tests_where';
  // what the import read of the project (the other recommended answers are advice)
  const READ = ['changes', 'test_environment'];
  const BRANCH_OPTIONS = ['branch', 'local'];
  const HAS_HOW = [
    'changes_fork', 'changes_local', 'changes_remote', 'release_candidate_on', 'test_environment_branch',
    'test_environment_local', 'test_environment_none', 'test_environment_preview', 'test_order_after',
    'test_order_before', 'when_release_date', 'when_release_decide', 'when_release_each', 'when_release_milestone',
  ];
  const FORMS = { test_environment_branch: 'main', when_release_each: 'test' };

  /**
   * internalFacts: the platform's own facts (project-import-screens.js), proved by what main publishes (its deployments)
   * @param {{ answers: any, cur: () => any, goOn: (id: string) => void, heading?: { id: string, level: number }, internalFacts: Set<string>, mainButton?: (read: boolean) => { label: string, labelOther: string }, place?: string, redraw: () => void, repos: any, said: (key: string, facts?: Record<string, any>) => { text: string, where: string, place: string } | null }} deps
   */
  window.ProjectImportQuestions = function ({ answers, cur, goOn, heading = { id: 'project-import-title', level: 1 }, internalFacts, mainButton, place = '#import-question', redraw, repos, said }) {
    // the import's words: back to the end when the question was opened from it, else agreeing with what was read or advised
    const words = mainButton || ((/** @type {boolean} */ read) => {
      const agree = cur().returnTo ? t('project_import.summary_done') : t(read ? 'project_import.confirm' : 'project_import.use_recommended');
      return { label: agree, labelOther: cur().returnTo ? agree : t('question.continue') };
    });
    /** @type {{ id: string, question: any } | null} */
    let live = null;

    const has = (/** @type {string} */ id) => id === TESTS_WHERE || window.ImportRules.questions.some((/** @type {any} */ q) => q.id === id);
    const ready = (/** @type {string} */ id) => !!cur().readsDone && !cur().filling && cur().onboarding?.questions?.[id]?.ready !== false;

    /** a text's form for this project: without a test branch (_main), or from the test branch (_test) */
    function formed(/** @type {string} */ base, /** @type {string} */ kind, /** @type {any} */ r) {
      const form = /** @type {Record<string, string>} */ (FORMS)[base];
      const on = form === 'main' ? r.facts.testBranch !== 'yes' : form === 'test' && r.facts.testBranch === 'yes' && answers.value('test_environment', r) === 'branch';
      return answers.text(`${base}_${kind}${on ? `_${form}` : ''}`, r);
    }

    // "This is called GitHub Flow.": the usual name of the way of working this option makes, where it has one
    function usualWay(/** @type {string} */ option, /** @type {any} */ r) {
      const name = window.ImportRules.wayOfWorking(r.facts, { ...r.given, test_environment: option });
      return name.includes('`') ? '' : ` ${t('project_import.how_name', { name })}`;
    }

    /** the repository's branches to pick from, `value` first when it is not one of them @param {string} value */
    function branchItems(value) {
      const list = cur().hints?.branchList || [];
      const items = list.map((/** @type {any} */ b) => ({ value: b.name, meta: repos.updatedAgo(b.lastCommitAt) }));
      if (!items.some((/** @type {any} */ x) => x.value === value)) items.unshift({ value, meta: '' });
      return items;
    }
    const focusPick = () => /** @type {HTMLElement | null} */ (document.querySelector(`${place} [aria-checked="true"] [data-testid="question-pick"]`))?.focus?.();

    function branchPick(/** @type {any} */ r, /** @type {string} */ option) {
      const value = r.names.test;
      const readBase = (cur().suggestedBranch ??= value);
      return {
        filter: t('project_import.branch_filter'),
        items: branchItems(value),
        label: t('project_import.branch_pick'),
        onPick: (/** @type {string} */ name) => {
          answers.pickBranch(name, option);
          redraw();
          focusPick();
        },
        suggested: readBase,
        value,
      };
    }

    /**
     * #720: production_branch and work_branch are asked too: one card, the branch by its name, another one picked in it;
     * the suggested branch is the one read, never the person's pick
     * @param {string} id @param {any} r
     */
    function branchOption(id, r) {
      const value = answers.value(id, r);
      const rec = answers.suggested(id).option;
      return {
        icon: 'branch', id: value, label: t(`project_import.${id}_option_title`), line: t(`project_import.${id}_option_line`), name: value,
        pick: {
          filter: t('project_import.branch_filter'),
          items: branchItems(value),
          label: t('project_import.branch_pick_other'),
          onPick: (/** @type {string} */ name) => {
            const next = { ...cur().answers, [id]: name };
            if (name === rec) delete next[id];
            cur().answers = next;
            redraw();
            focusPick();
          },
          suggested: rec,
          value,
        },
      };
    }

    /** the options of a question of the rules @param {string} id @param {any} r */
    function optionsOf(id, r) {
      if (answers.branches.includes(id)) return [branchOption(id, r)];
      const against = r.recs[id].discouraged || {};
      return r.view[id].options.map((/** @type {any} */ o) => {
        const base = `${id}_${o.id}`;
        /** @type {any} */
        const out = { icon: o.icon, id: o.id, label: o.label, line: o.line, oracleSays: against[o.id] || formed(base, 'says', r) };
        if (id === 'ask_first' && o.id === 'marked') out.line = answers.sensitivePaths().map((/** @type {string} */ path) => `\`${path}\``).join(', ');
        if (HAS_HOW.includes(base)) {
          out.howItWorks = formed(base, 'how', r) + (id === 'test_environment' ? usualWay(o.id, r) : '');
          out.drawHow = (/** @type {HTMLElement} */ slot) => { slot.innerHTML = window.ProjectImportDiagrams.draw(base, r); };
        }
        if (id === 'test_environment' && BRANCH_OPTIONS.includes(o.id)) {
          out.line = String(o.line).replace(/`[^`]+`/, '{pick}');
          out.pick = branchPick(r, o.id);
          out.warning = answers.value(id, r) === o.id ? answers.warning(r) : '';
        }
        return out;
      });
    }

    // #776: in the platform's words (answers.text: GitLab's merge requests)
    function testsWhereSpec(/** @type {any} */ r) {
      const option = (/** @type {string} */ id, /** @type {string} */ icon) => ({
        icon, id, label: answers.text(`tests_where_${id}_title`, r), line: answers.text(`tests_where_${id}_line`, r),
        ...(id === 'ci' ? { oracleSays: answers.text('tests_where_ci_says', r) } : {}),
      });
      return {
        options: [option('local', 'desktop'), option('ci', 'pull-request')],
        recommended: { id: 'local', reason: answers.text('tests_where_why', r) },
        title: answers.text('tests_where_title', r),
      };
    }

    /**
     * #720: what proves a question's recommendation: the person's correction it follows (from 'correction'), else the
     * sentences of the facts it reads with where each was seen (the platform's publications for its cadence), else that
     * nothing in the reading decides it; null for tests_where (no rule)
     * @param {string} id @param {any} r @returns {{ text: string, from: 'reading' | 'correction' } | null}
     */
    function proofOf(id, r) {
      const rec = r.recs[id];
      if (!rec) return null;
      const corrections = cur().corrections || {};
      // only the corrections that changed a fact: one the import did not understand leaves the reading's sentence
      const changed = /** @type {string[]} */ (r.changed || []);
      if (rec.corrected) {
        const mine = changed.filter((k) => (rec.proof || []).includes(k));
        return { from: 'correction', text: t('project_import.proof_corrected', { text: (mine.length ? mine : changed).map((k) => corrections[k]).join(' · ') }) };
      }
      const keys = [...new Set((rec.proof || []).map((/** @type {string} */ k) => (internalFacts.has(k) ? 'mainPublishes' : k)))];
      // the facts worked out besides the readings (remote, canPush, folder) are said from the import's own facts
      const seen = keys.filter((k) => !changed.includes(k)).map((k) => said(k, r.facts)).filter(Boolean);
      // #776: a place in words (the project's folder) as a sentence of its own, a file or a command as code
      const placed = (/** @type {any} */ s) => (s.place ? `${s.text} ${s.place.charAt(0).toUpperCase()}${s.place.slice(1)}.` : s.text);
      const text = seen.map((/** @type {any} */ s) => (s.where ? t('project_import.proof_where', { said: s.text, where: s.where }) : placed(s))).join(' ');
      return { from: 'reading', text: text || t('project_import.proof_none') };
    }

    /** the typed question's channel, none without an AI on this computer @param {string} screen @param {{ title?: string, options?: any[] }} q */
    function askOf(screen, { title = '', options = [] }) {
      if (cur().noAgent || typeof api.askOracleQuestion !== 'function') return undefined;
      return async (/** @type {string} */ question) => {
        const r = answers.read();
        // #720: the Oracle is given the recommendation's proof too (the facts carry the publications and their provider)
        const proof = proofOf(screen, r);
        const facts = proof ? { ...r.facts, recommendationProof: proof.text, recommendationFrom: proof.from } : r.facts;
        const answer = await api.askOracleQuestion({
          answers: r.given, facts, lang: window.I18n.getLanguage(), options: options.map(({ id, label }) => ({ id, label })),
          question, screen, subject: { id: cur()?.projectId || '', kind: 'import' }, title,
        });
        // #778: what the answer cost counts in this import's spending and in the header's day total
        const cost = Number(answer?.costUsd);
        if (cost > 0) {
          cur().spentUsd = (Number(cur().spentUsd) || 0) + cost;
          window.Actions?.call?.('loadUsageThrottled');
        }
        return { offer: answer?.offer ?? null, text: answer?.text || window.OracleReadyAnswers.plainAnswer('failed') };
      };
    }
    const readyOf = (/** @type {string} */ screen, /** @type {any} */ r) => window.OracleReadyAnswers.readyQuestions(screen, r.facts, r.given);

    /** @param {string} id @param {any} marked the option marked on screen, when the same question is drawn again */
    function specOf(id, marked) {
      const r = answers.read();
      const q = id === TESTS_WHERE ? testsWhereSpec(r) : { ...r.view[id], options: optionsOf(id, r) };
      // #720: a branch the person picked is said as their own choice, never as what the analysis found
      const ownBranch = answers.branches.includes(id) && answers.own(id, r);
      if (ownBranch) q.recommended = { id: answers.value(id, r), reason: t('project_import.branch_own_why', { branch: answers.value(id, r), read: answers.suggested(id).option }) };
      const proof = id === TESTS_WHERE || ownBranch ? null : proofOf(id, r);
      // what the reading saw is marked as such; a recommendation from the person's correction never is (#720)
      const read = READ.includes(id) && proof?.from !== 'correction';
      return {
        ask: askOf(id, q),
        chosen: marked ?? (id === TESTS_WHERE ? answers.testsWhere(r) : answers.value(id, r)),
        heading,
        mainButton: words(read),
        note: cur().notes[id] || '',
        onChoose: (/** @type {string} */ option) => {
          if (id === TESTS_WHERE) cur().answers = { ...cur().answers, tests_where: option };
          else answers.answer(id, option);
          goOn(id);
        },
        options: q.options,
        readyQuestions: readyOf(id, r),
        recommended: { ...q.recommended, mark: read ? t('project_import.read_mark') : undefined, proof: proof?.text, proofFrom: proof?.from, selected: true },
        title: q.title,
      };
    }

    function unmount() {
      live?.question.destroy();
      live = null;
    }

    /** @param {HTMLElement | null} container @param {string} id @param {{ keep?: boolean }} [opts] keep: the option marked on screen stays */
    function mount(container, id, { keep = false } = {}) {
      const marked = keep && live?.id === id ? live.question.choice() : null;
      unmount();
      if (!container) return;
      cur().seen.add(id);
      live = { id, question: window.Question.mount(container, specOf(id, marked)) };
    }

    /**
     * the Oracle alone beside a screen that asks nothing; `pending`: questions are left unanswered (#720: never "every
     * question is answered" then) @param {HTMLElement | null} container @param {string} screen @param {{ pending?: boolean }} [opts]
     */
    function oracle(container, screen, { pending = false } = {}) {
      unmount();
      if (!container) return;
      const r = answers.read();
      const question = window.Question.mount(container, {
        ask: askOf(screen, {}),
        options: [],
        readyQuestions: readyOf(screen, r),
        recommended: { reason: t(`project_import.${screen}_oracle${pending ? '_unanswered' : ''}`) },
      });
      live = { id: `oracle:${screen}`, question };
    }

    return { formed, has, mount, mounted: () => live?.id || null, oracle, ready, unmount };
  };
})();
