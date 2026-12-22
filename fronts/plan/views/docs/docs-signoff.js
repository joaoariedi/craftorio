// @ts-check
// Documents screen (#331, views/docs/docs.js): a plan's sign-off (design frame C5b). Before the click, at the plan's
// approval gate: the issues the accept will create (one per numbered step of `## Order of work`, titled
// "<item's title>: <step>" as the filer does, the PT translation's steps giving the Portuguese titles; a step that
// already names an issue or that the plan's Progress marks done files none; a plan without numbered steps files one
// issue named after the item), their labels (the ones write-doc's filer applies), the project's issue language, the epic they go under (the intent's existing epic first, else "new epic: <title>") and the roadmap stage (a
// new stage, the next open stage, or not on the roadmap now), with the accept's label naming the count and following
// the stage. After the accept: the issues created with their numbers, the epic's link, "In stage K of the Roadmap" and
// Open the Roadmap, or Put on the roadmap when they were left out; a failed placement shows its error and Try again
// (docs:plan-signoff, polled until write-doc's file_issues filed them, the run ended or 10 minutes passed). Kept by
// item and run; an accepted plan with no run on it shows its latest sign-off's done state (read from the engine).
// #369 an accepted plan with no run whose issues are still to create (opened from its Documents card) shows the
// preview in front too; with no run to answer, the editor's primary action (Create the issues) asks the Product Owner
// to file them with the preview's choices (request(o): the issues, their language, epic and roadmap stage).
// Pure part (Node and page): suggestEpic({ item, epics }), preview({ issues, language, epic, stage, roadmap }),
// done({ created, epic, stage }), steps({ source, translation, title }), stepName(step): a step's short name, as the
// issue's title carries it (fronts/plan/test/documents/docs-signoff-331.test.js).
// #376 frame C5b: the preview replaces the document's area (docs.js) under the heading "When you accept, these issues
// will be created", the review's score band over it ("score 9.7 · Ready to accept", scoreBand(score)),
// using the repository language first, then the issues setting and finally the interface language. Each row
// saying "will be created" / "will not be created: <why>" with the repository (preview's heading, repo
// and rows' status; repoName(url) → "owner/name"); between the accept and the done state, "Creating the issues…" with
// its progress and each row's state (creating({ issues, language, created })); the accept sends the execution mode
// the plan recommends (executionMode({ source, translation }) → 'together' by default, 'each' when it asks for separate PRs).
// Review of #376: a plan with nothing to create never shows the creating state; the poll stopping without the issues
// draws the page again; cancel(o) after a failed accept gives the preview back.
// the #369 request carries the plan's execution mode. The score's rule and words are DocModel's (scoreQuality).
// #746 signing the Plan only saves it: the gate shows no preview and its accept ("Approve the plan") keeps the choices
// (docs:signoff-choose, stage none) and creates nothing; the approved plan then shows the preview under "These issues
// will be created", its main button "Create issues" (createIssues(o): backlog:create-issue once per issue, the epic
// first, each step with `parent` and a stable `key`; "Creating the issues…" counts them), the done state naming each
// issue ("#n", or "L-n" in the local backlog) and kept in the approve's record (docs:signoff-created; a plan approved
// with no run: kept by its item, "Put in stage N" places them). issueBody(o): each issue's body in the chosen language
// (the step's number and text, `## Depends on` its earlier steps' issues, #381).
// #833 each step's issue is sized (PlanStepSize, packages/shared/plan-step-size.js): the preview shows the complexity
// and impact it is filed with (`complexity:n`, `impact:n`, the project's `area:*` its files fall in), − / + change the
// complexity before "Create issues"; the created issues keep it (`complexity`) for docs:place-issues' bundling.
// Page part: create(ctx) → { html(o), acceptLabel(o), choose(o), cancel(o), click(el), createIssues(o), creates(o), filed(o), nothingToFile(o),
// resume(o) (#569
// Try again at issues_blocked, whose gate stops the creating state: the record polled again) };
// ctx: { docs, render, error, showView, refresh?, repo?, later? } (refresh: the list read again once the issues were filed;
// repo: the project's repository URL; later: "Leave it for later" closes the editor).
// #568 the done state of issues off the Roadmap is the Roadmap step: its one main button "Put in stage N of the
// Roadmap" (N = the Roadmap's stages + 1, roadmapStage(o): docs:place-issues adds a new stage at the end) and the quiet
// "Leave it for later"; offRoadmap(o) says that step is still to do. failedHtml(message) says why the issues were not
// created and what to do (gh signed out in plain words, its raw message in a closed disclosure).
// The engine side: packages/engine/fronts/plan/channels/plan-signoff.js (docs:signoff-choose, docs:plan-signoff,
// docs:place-issues). Uses app.js globals (esc, t), DocModel and RoadmapModel; I18n and Platforms when loaded. Browser: window.DocsSignoff.
(function (root) {
  'use strict';

  const g = root;
  const ORDER = ['## Order of work', '## Ordem do trabalho'];
  const DEFAULT_LABELS = ['enhancement']; // the label write-doc's file_issues applies (workflows/write-doc.yaml)
  // #376 a plan's sentence about PRs (its English source or its pt-BR translation): one PR for all of it (ONE_PR and
  // FOR_ALL), a split into separate PRs (SPLIT: the PRs follow the parts of the work, "PR per/por <part>", "one PR
  // each", "each/cada <part> … PR", "separate PRs", "PRs separados"; "reviewed por two people" splits nothing), or the
  // one PR for all turned down (REJECT)
  const ONE_PR = /\b(?:one|a single)\s+(?:PR|pull request)\b|\bn?um\s+(?:PR\s+só|só\s+PR|único\s+PR|PR)\b/i;
  const FOR_ALL = /\b(?:for all|for everything|all (?:the )?steps|everything|the whole plan|todos|tudo|o plano inteiro)\b/i;
  const PR = String.raw`(?:PRs?|pull requests?)`;
  const SPLIT = new RegExp(String.raw`\b${PR}\s+(?:per|por|each|cada)\b|\b(?:each|cada)\s+\S+\s.*\b${PR}\b|\bseparate\s+${PR}\b|\b${PR}\s+separad`, 'i');
  const REJECT = /\b(?:rejected|not|instead of|alternative|avoid|rejeitad\w*|em vez de|alternativa|evitar)\b|(?:^|[^\p{L}])não(?![\p{L}])/iu;
  const POLL_MS = 1500;
  const POLL_MAX = 400; // 10 minutes: the merge and the filer's turn after the accept

  // ---- pure part ---------------------------------------------------------------------------------

  // the numbered steps (`1. …`, top level) of `## Order of work` (the rule of record-docs-step.js orderSteps)
  function orderSteps(text) {
    const lines = String(text ?? '').split(/\r?\n/);
    const at = lines.findIndex((l) => ORDER.includes(l.trim()));
    if (at < 0) return [];
    const out = [];
    for (let i = at + 1; i < lines.length && !/^#{1,2}\s/.test(lines[i]); i += 1) {
      const m = /^(\d+)[.)]\s+(.+?)\s*$/.exec(lines[i]);
      // Keep the first line for identity and skip rules. Continuations belong only to the issue body.
      if (m) out.push({ lead: m[2].replace(/\.$/, ''), body: m[2] });
      else if (out.length) out[out.length - 1].body += '\n' + lines[i];
    }
    return out;
  }

  // a step's short name, the issue title's part after "<item's title>: " (the rule write-doc's file_issues follows,
  // workflows/write-doc.yaml): its bold lead (`**CSV builder** (R2). Create …` → `CSV builder`), else its text up to
  // the first colon, dash, parenthesis or sentence end; Markdown marks dropped (emphasis, code, a link's text kept)
  function stepName(step) {
    const text = String(step ?? '').trim();
    const bold = /^(\*\*|__)(.+?)\1/.exec(text);
    const lead = bold ? bold[2] : text.split(/:\s|\s[—–-]\s|\s\(|\.\s/)[0];
    const plain = lead.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|__|[*`]/g, '').replace(/\s+/g, ' ');
    return plain.replace(/[.:;,]+$/, '').trim() || text;
  }

  // the steps the plan's Progress marks done (their numbers and names): the filer skips them
  function doneSteps(source) {
    const M = g.DocModel;
    const rows = source && M?.progressRows ? M.progressRows(String(source)).filter(M.rowDone) : [];
    return rows.map((r) => String(r.cells[0] || '').trim()).map((cell) => {
      const m = /^(\d+)[.)]?\s*(.*)$/.exec(cell);
      return { n: m ? Number(m[1]) : 0, name: (m ? m[2] : cell).replace(/\.$/, '').toLowerCase() };
    });
  }

  // the plan's issues: [{ titles: { en, 'pt-BR' }, labels, skip? }], titled "<item's title>: <step>" as write-doc's
  // filer titles them; a step naming an issue (#n) or marked done in the plan's Progress files none
  // #797 each issue also carries its part of the plan (DocModel.stepPlan): `files`, the paths of "Files that change" the
  // step names (all of them when it names none), and `proofs` per language, the Proof's part for it (the translation's
  // "Prova" for the Portuguese issues, else the source's), both chosen by the English step (paths and R-refs are the same)
  function planParts(source, translation) {
    const M = g.DocModel;
    if (!M?.stepPlan) return () => ({ files: [], proofs: { en: '', 'pt-BR': '' } });
    const files = M.planFiles(source).length ? M.planFiles(source) : M.planFiles(translation);
    const en = M.planProof(source);
    const pt = translation && M.planProof(translation).length ? M.planProof(translation) : en;
    return (step) => {
      const own = M.stepPlan({ files, proof: en }, step);
      return { files: own.files, proofs: { en: own.proof, 'pt-BR': M.stepPlan({ files, proof: pt }, step).proof } };
    };
  }

  // #833 a step's size (PlanStepSize.sizeStep: its files, the new ones among them, its requirements and tasks) and
  // the labels its issue is filed with: the filer's, `complexity:n`, `impact:n` and the project's `area:*` its files
  // fall in. `whole`: the step stands for the whole plan (the only step, or no numbered steps): every file is its own
  function sizing(source, translation, areas) {
    const M = g.DocModel;
    const S = g.PlanStepSize;
    if (!S || !M?.planFiles) return () => ({ labels: DEFAULT_LABELS });
    const files = M.planFiles(source).length ? M.planFiles(source) : M.planFiles(translation);
    const created = [...S.newFiles(source), ...S.newFiles(translation)];
    return (body, whole) => {
      const named = M.stepFiles(files, body);
      const own = named.length || !whole ? named : files;
      const size = S.sizeStep({ text: body, files: own, created, refs: String(body).match(/\bR\d+\b/g) || [] });
      return { size, labels: [...DEFAULT_LABELS, ...S.stepLabels(size, S.areasOf(own, areas))] };
    };
  }

  // #833 an issue resized by the person before "Create issues" (`complexity` 1–5): its size and its label follow
  function withComplexity(issue, complexity) {
    const S = g.PlanStepSize;
    if (!S || !issue?.size || !complexity || complexity === issue.size.complexity) return issue;
    const size = { ...issue.size, complexity, level: S.levelOf(complexity) };
    return { ...issue, size, labels: (issue.labels || []).map((l) => (/^complexity:\d+$/.test(l) ? `complexity:${complexity}` : l)) };
  }

  // `areas`: the project's `area:*` label names (#833: an issue gets the ones its files fall in)
  function steps({ source, translation, title, areas = [] }) {
    const en = orderSteps(source);
    const pt = orderSteps(translation);
    const plan = planParts(source, translation);
    const size = sizing(source, translation, areas);
    if (!en.length) return [{ titles: { en: title, 'pt-BR': title }, texts: { en: '', 'pt-BR': '' }, ...size('', true), ...plan('') }];
    const done = doneSteps(source);
    const named = (s) => (title ? `${title}: ${stepName(s)}` : stepName(s)); // i18n-ignore
    return en.map(({ lead: s, body }, k) => {
      const ref = /#\d+\b/.exec(s);
      const finished = done.some((d) => d.n === k + 1 || (d.name && [s.toLowerCase(), stepName(s).toLowerCase()].includes(d.name)));
      let skip = null;
      if (ref) skip = t('docs.signoff_already', { ref: ref[0] });
      else if (finished) skip = t('docs.signoff_step_done');
      return { titles: { en: named(s), 'pt-BR': named(pt[k]?.lead || s) }, texts: { en: body.trim(), 'pt-BR': (pt[k]?.body || body).trim() }, ...size(body, en.length === 1), ...plan(body), ...(skip ? { skip } : {}) };
    });
  }

  // the epic the plan's issues go under: the intent's existing epic first, else a new one named after the item
  function suggestEpic({ item, epics }) {
    const ref = item?.issue ? g.DocModel.issueRef(item.issue) : null;
    const list = epics || [];
    const found = [ref?.epic?.number, ref?.number].map(Number).filter(Boolean).map((n) => list.find((e) => Number(e.number) === n)).find(Boolean);
    if (found) return { isNew: false, id: found.id || `#${found.number}`, number: Number(found.number), title: found.title, url: found.url, ...(found.local ? { local: true } : {}) };
    return { isNew: true, title: item?.title || item?.item || '' };
  }

  // #746 an issue's number as the screen shows it: "L-<n>" for the local backlog's, "#<n>" for the platform's (#207)
  const issueRef = (i) => g.RoadmapModel.issueLabel(i);
  const epicRef = (e) => `${issueRef(e)} · ${e.title}`; // i18n-ignore

  // #746 a created issue's body, in the issues' language: the plan's step (its number and text) and where it comes
  // from; `dependsOn` (the issues of the steps it comes after, IssueLinks.planIssueLinks) as the `## Depends on`
  // section the Roadmap reads (#381). A plan with no numbered steps: `n` null, the plan named only
  // (the issues' language, not the interface's: no catalog key)
  // #797 then what the old file_issues step gave the Build runs and the Roadmap: `## Expected files` (`files`, one path
  // per line in backticks; the heading the Roadmap's readers know, CityImpact.expectedSection, in every language, as
  // `## Depends on`) and `## Tasks` (Language.issueHeadings: `## Tarefas` in pt-BR), the step's first line as a
  // checkable item and the plan's Proof part for it (`proof`) as the last one; no files, no proof: no empty heading
  const BODY = {
    en: { step: (n, plan) => `Step ${n} of the plan \`${plan}\`.`, from: (plan) => `From the plan \`${plan}\`.`, epic: (plan) => `Epic of the plan \`${plan}\`.`, proof: 'Proof', tasks: '## Tasks' }, // i18n-ignore
    'pt-BR': { step: (n, plan) => `Passo ${n} do plano \`${plan}\`.`, from: (plan) => `Do plano \`${plan}\`.`, epic: (plan) => `Épico do plano \`${plan}\`.`, proof: 'Prova', tasks: '## Tarefas' }, // i18n-ignore
  };
  const EXPECTED = '## Expected files'; // i18n-ignore
  /** @param {{ text?: string, n?: number | null, plan: string, language: string, dependsOn?: number[], files?: string[], proof?: string }} o */
  function issueBody({ text, n, plan, language, dependsOn = [], files = [], proof = '' }) {
    const w = BODY[language] || BODY.en;
    const step = String(text || '').trim();
    const paths = (files || []).filter(Boolean);
    const tasks = [step.split('\n')[0].trim(), proof ? `${w.proof}: ${proof}` : ''].filter(Boolean); // i18n-ignore
    const heading = g.Language?.issueHeadings?.(language)?.tasks || w.tasks;
    const body = [
      step, n ? w.step(n, plan) : w.from(plan),
      paths.length ? `${EXPECTED}\n${paths.map((p) => `- \`${p}\``).join('\n')}` : '', // i18n-ignore
      tasks.length ? `${heading}\n${tasks.map((x) => `- [ ] ${x}`).join('\n')}` : '', // i18n-ignore
    ].filter(Boolean).join('\n\n');
    const links = g.IssueLinks;
    return links && dependsOn.length ? links.withIssueLinks(body, { dependsOn }) : body;
  }
  const epicBody = (plan, language) => (BODY[language] || BODY.en).epic(plan);

  // the roadmap's stage options: a new stage, the next open stage after the current one (when there is one), none
  function stageOptions(roadmap, stage) {
    const M = g.RoadmapModel;
    const map = roadmap || { stages: [] };
    // an empty array of the roadmap's own realm (the caller's: a test's vm sandbox compares it with its own arrays)
    const opts = Array.isArray(map.stages) ? map.stages.slice(0, 0) : [];
    opts.push({ id: 'new', label: t('docs.signoff_stage_new', { n: M.stageCount(map) + 1 }) });
    const next = M.openStageAfterCurrent(map);
    if (next >= 0) opts.push({ id: 'next', label: t('docs.signoff_stage_next', { n: M.stageNumber(map, next) }) });
    opts.push({ id: 'none', label: t('docs.signoff_stage_none') });
    return opts.map((o) => ({ ...o, on: o.id === stage }));
  }

  // #746 the preview comes after the plan's approve: its one verb is "Create issues" (the Roadmap is the next step,
  // from the done state); nothing to create keeps "Approve the plan" (nothingToFile hides it)
  function acceptText(count) {
    return t(count ? 'docs.signoff_create' : 'docs.signoff_accept');
  }

  // #376 the repository the issues go to, as "owner/name" (the platform adapters' parseRepoUrl in the page)
  function repoName(url) {
    const s = String(url ?? '').trim();
    if (!s) return '';
    const parsed = g.Platforms?.parseRepoUrl?.(s);
    if (parsed?.path) return parsed.path;
    return /[:/]([^/:]+\/[^/]+?)(?:\.git)?\/?$/.exec(s)?.[1] || '';
  }

  // #376 a step's row: its title in the chosen language, whether it will be created (a skipped one says why)
  const rowsOf = (issues, language) => (issues || []).map((s) => ({
    title: s.titles?.[language] || s.titles?.en || '', labels: s.labels || [], size: s.size || null, skipped: !!s.skip, skip: s.skip || '',
    status: s.skip ? t('docs.signoff_row_wont', { why: s.skip }) : t('docs.signoff_row_will'),
  }));

  function preview({ issues, language, epic, stage, roadmap, repo, repoLang }) {
    const rows = rowsOf(issues, repositoryLanguage(repoLang) || language);
    const count = rows.filter((r) => !r.skipped).length;
    const running = roadmap?.state === 'running';
    let stageNote = t('docs.signoff_note_none');
    if (stage !== 'none') stageNote = running ? t('docs.signoff_note_running') : t('docs.signoff_note_stage');
    return {
      count,
      heading: t('docs.signoff_heading'),
      repo: repoName(repo),
      rows,
      epicLabel: epic?.isNew === false ? epicRef(epic) : t('docs.signoff_epic_new', { title: epic?.title || '' }),
      stageOptions: stageOptions(roadmap, stage),
      stageNote,
      acceptLabel: acceptText(count),
    };
  }

  // #568 `next`: the stage the issues would go to (docs:place-issues puts them in a new stage at the end), named on the
  // Roadmap step's button ("Put in stage N of the Roadmap")
  function done({ created, epic, stage }, next = null) {
    const numbers = stage?.stages?.map((entry) => entry.number) || [];
    const put = next ? t('docs.put_in_stage', { n: next }) : t('docs.signoff_put_on_roadmap');
    return {
      rows: (created || []).map((c) => ({ ref: issueRef(c), title: c.title || '', url: c.url || '' })),
      epicLabel: epic ? epicRef(epic) : '',
      epicUrl: epic?.url || '',
      where: numbers.length > 1 ? t('docs.signoff_where_many', { stages: numbers.join(', ') })
        : stage ? t('docs.signoff_where', { n: stage.number }) : null,
      action: stage ? { id: 'open-roadmap', label: t('docs.signoff_open_roadmap') } : { id: 'put-on-roadmap', label: put },
    };
  }

  // #568 the plan's issues not created: why and what to do in plain words (role alert, signoff-failed); gh signed out
  // (SetupModel.ghSignedOut, the Usage screen's rule #410) says so, gh's own words behind a closed disclosure.
  // `said`: the message already says no issue was created (the issues_blocked gate's); no message (''): the
  // sentence without a reason
  function failedHtml(message, { said = false } = {}) {
    const raw = String(message ?? '').trim();
    const gh = !!window.SetupModel?.ghSignedOut(raw);
    let why = t('docs.issues_failed', { error: raw });
    if (gh) why = t('docs.issues_gh_signed_out');
    else if (said) why = raw;
    else if (!raw) why = t('docs.issues_failed_none');
    let todo = t(gh ? 'docs.issues_gh_sign_in' : 'docs.issues_failed_todo');
    if (!gh && !raw) todo = t('docs.issues_failed_none_todo');
    const details = gh ? `<details class="small docs-issues-failed-raw"><summary class="muted">${t('docs.signoff_details')}</summary><code>${esc(raw)}</code></details>` : '';
    return `<div class="docs-issues-failed" role="alert" data-testid="signoff-failed"><p class="small"><b>${esc(why)}</b> ${esc(todo)}</p>${details}</div>`; // i18n-ignore
  }

  // #376 between the accept and the issues created: the progress and each row's state (the skipped ones keep why)
  function creating({ issues, language, created }) {
    const rows = rowsOf(issues, language);
    const count = rows.filter((r) => !r.skipped).length;
    const made = Math.max(0, Math.min(count, Number(created) || 0));
    let k = -1;
    const stateOf = (r) => {
      if (r.skipped) return r.status;
      k += 1;
      if (k < made) return t('docs.signoff_row_created');
      return t(k === made ? 'docs.signoff_row_creating' : 'docs.signoff_row_queued');
    };
    return {
      heading: t('docs.signoff_creating'),
      count,
      created: made,
      progress: t('docs.signoff_progress', { created: made, count }),
      rows: rows.map((r) => ({ title: r.title, skipped: r.skipped, status: stateOf(r) })),
    };
  }

  // #376 the reviewer's score band: the quality and the verdict's words are DocModel's (scoreQuality, VERDICT_KEYS),
  // as the editor's verdict (docs-review.js)
  const quality = (score) => g.DocModel.scoreQuality(score);
  function scoreBand(score) {
    const q = quality(score);
    if (!q) return null;
    const shown = g.I18n?.formatNumber ? g.I18n.formatNumber(Number(score)) : String(score);
    const verdict = t(g.DocModel.VERDICT_KEYS[q]);
    return { score: shown, verdict, label: t('docs.signoff_score', { score: shown, verdict }) };
  }

  // #420 the repository's language (its .craftorio/project.yaml `language`, the project's manifest.language) as one
  // of the sign-off's languages: pt -> pt-BR, any other set one -> en (the plan's source); null when it sets none
  const repositoryLanguage = (tag) => (tag ? (/^pt(-|$)/i.test(String(tag)) ? 'pt-BR' : 'en') : null);

  // #376 the issues' language selected when the sign-off opens: an explicit setting, else the interface's;
  // #420 the repository's language first, whatever the person's choices
  function defaultLanguage(uiLang, settings, repoLang) {
    const repository = repositoryLanguage(repoLang);
    if (repository) return repository;
    const set = settings?.language?.issues;
    if (set === 'en' || set === 'pt-BR') return set;
    return /^pt/i.test(String(uiLang || '')) ? 'pt-BR' : 'en';
  }

  // #376 'together' by default (#331: one roadmap item, one run, one PR) and when the plan recommends one PR for all;
  // 'each' (one execution per issue) only when it splits the work into separate PRs or turns the one PR down. Read
  // sentence by sentence (a sentence ends at ".", ";" or a line break); a recommendation wins over a split elsewhere.
  const forAll = (s) => ONE_PR.test(s) && FOR_ALL.test(s);
  const recommendsOne = (s) => forAll(s) && !SPLIT.test(s) && !REJECT.test(s);
  const asksEach = (s) => SPLIT.test(s) || (forAll(s) && REJECT.test(s));
  /** @param {{ source?: string, translation?: string }} [plan] */
  function executionMode({ source, translation } = {}) {
    const sentences = [source, translation].flatMap((md) => String(md ?? '').split(/[.;\n]/));
    if (sentences.some(recommendsOne)) return 'together';
    return sentences.some(asksEach) ? 'each' : 'together';
  }

  // ---- page part ---------------------------------------------------------------------------------

  const repoHtml = (repo) => (repo ? `<span class="mono muted small docs-plan-signoff-repo" data-testid="signoff-row-repo" title="${esc(repo)}">${esc(repo)}</span>` : ''); // i18n-ignore
  const stateHtml = (r, extra = '') => `<span class="small docs-plan-signoff-state${r.skipped ? ' muted' : ''}${extra}" data-testid="signoff-row-state">${esc(r.status)}</span>`; // i18n-ignore


  function requirementTexts(spec) {
    const texts = new Map();
    const sources = [spec?.source, spec?.translation];
    if (g.I18n?.getLanguage?.() !== 'pt-BR') sources.reverse();
    for (const doc of sources) {
      const section = doc?.markdown?.split(/(?=^## )/m).find((part) => /^## (Requirements|Requisitos)\s*$/m.test(part));
      for (const line of section?.split('\n') || []) {
        const match = /^\s*(?:[-*] )?(R\d+)\.\s+(.+)/.exec(line.replace(/\*\*|`/g, ''));
        if (match) texts.set(match[1], match[2].trim());
      }
    }
    return texts;
  }

  // the plan's file count and each step's (its requirements, the files it names), by the rule of the issue's
  // `## Expected files` (DocModel.planFiles, stepFiles, #797): a step naming none counts 0 (its issue lists them all)
  function issueFacts(data) {
    const M = g.DocModel;
    const md = data.source?.markdown || data.translation?.markdown || '';
    const paths = M.planFiles(md);
    return { total: paths.length, tasks: orderSteps(md).map(({ body }) => ({
      refs: [...new Set(body.match(/\bR\d+\b/g))],
      count: M.stepFiles(paths, body).length,
    })) };
  }

  // #833 the size the issue is filed with (row `k`'s `complexity:n` and `impact:n`), its word and numbers, and − / +
  // to change the complexity before "Create issues"
  const LEVEL_KEYS = { low: 'docs.plan_small', medium: 'docs.plan_medium', high: 'docs.plan_large' };
  function sizeHtml(size, k) {
    if (!size) return '';
    const step = (delta, key, glyph, off) => `<button type="button" class="btn ghost sm docs-issue-size-step" data-docs-signoff-action="size" data-docs-signoff-step="${k}" data-docs-signoff-delta="${delta}" aria-label="${esc(t(key))}" title="${esc(t(key))}"${off ? ' disabled' : ''}>${glyph}</button>`; // i18n-ignore
    const numbers = t('docs.plan_size_numbers', { complexity: size.complexity, impact: size.impact });
    return `<span class="docs-issue-size" data-testid="signoff-issue-size" data-complexity="${size.complexity}" data-impact="${size.impact}" title="${esc(t('docs.plan_size_hint'))}">${esc(t(LEVEL_KEYS[size.level] || LEVEL_KEYS.medium))} · ${esc(numbers)}</span>`
      + step(-1, 'docs.plan_size_down', '−', size.complexity <= 1) + step(1, 'docs.plan_size_up', '+', size.complexity >= 5); // i18n-ignore
  }

  function requirementHtml(ref, texts) {
    if (!texts.has(ref)) return esc(ref);
    const tip = esc(ref + ' · ' + texts.get(ref));
    return `<span tabindex="0" title="${tip}" aria-label="${tip}">${esc(ref)}</span>`;
  }

  // #797 the body a row's issue is filed with (its `## Depends on` comes once the earlier issues have numbers)
  const bodyHtml = (body) => (body ? `<details class="docs-issue-body" data-testid="signoff-issue-body"><summary class="small muted">${esc(t('docs.signoff_issue_body'))}</summary><pre>${esc(body)}</pre></details>` : ''); // i18n-ignore

  // Shorten only the display title. Creation still uses the complete title, body and labels.
  function issueList(v, title, epic, data, spec, bodies = []) {
    const texts = requirementTexts(spec);
    const { total, tasks } = issueFacts(data);
    const split = tasks.some((task) => task.count);
    const files = total ? t(total === 1 ? 'docs.plan_file' : 'docs.plan_files', { count: total }) : '';
    const prefix = title + ': ';
    const rows = v.rows.map((r, i) => {
      const name = r.title.startsWith(prefix) ? r.title.slice(prefix.length) : r.title;
      const refs = /\s+\((R\d+(?:\s*,\s*R\d+)*)\)$/.exec(name);
      const text = refs ? name.slice(0, refs.index) : name;
      const task = tasks[i];
      const codes = [...new Set([...(refs?.[1].match(/R\d+/g) || []), ...(task?.refs || [])])];
      const count = task?.count || 0;
      const detail = [sizeHtml(r.size, i), count ? esc(t(count === 1 ? 'docs.plan_step_file' : 'docs.plan_step_files', { count })) : ''].filter(Boolean).join(' · ');
      const number = r.created ? r.status : String(i + 1).padStart(2, '0');
      return `<li class="docs-issue-line"${r.skipped ? '' : ' data-testid="signoff-issue"'}>
        <span class="docs-issue-number${r.created ? ' saved' : ''}">${esc(number)}</span>
        <span><span class="docs-issue-name" data-testid="signoff-issue-title" title="${esc(r.title)}">${esc(text)}</span>
          ${detail && !r.skipped ? `<small class="docs-issue-detail">${detail}</small>` : ''}${r.skipped ? '' : bodyHtml(bodies[i])}</span>
        ${r.skipped ? stateHtml(r) : codes.length ? `<span class="docs-issue-refs">${codes.map((code) => requirementHtml(code, texts)).join(', ')}</span>` : ''}
      </li>`;
    });
    const destination = epic?.isNew ? epic.title : v.epicLabel;
    return `<section class="docs-issue-list" data-testid="signoff-preview" aria-label="${esc(t('docs.signoff_title'))}">
      <div class="docs-issue-group"><span class="muted small">${esc(t('docs.plan_epic'))}</span><b data-testid="signoff-epic" title="${esc(v.epicLabel)}">${esc(destination)}</b>${repoHtml(v.repo)}
        ${files ? `<small class="docs-issue-detail">${esc(files)}${split ? '' : ' · ' + esc(t('docs.plan_no_split'))}</small>` : ''}</div>
      <ol>${rows.join('')}</ol>
    </section>`;
  }

  function creatingHtml(v, repo) {
    return `
      <section class="docs-plan-signoff" data-testid="signoff-creating" aria-label="${esc(t('docs.signoff_title'))}" aria-busy="true">
        <div class="docs-plan-signoff-head"><h2 class="docs-plan-signoff-heading">${esc(v.heading)}</h2><span class="muted small" data-testid="signoff-progress">${esc(v.progress)}</span></div>
        <div class="docs-plan-signoff-bar" role="progressbar" aria-label="${esc(v.heading)}" aria-valuemin="0" aria-valuemax="${v.count}" aria-valuenow="${v.created}"><span style="width:${v.count ? Math.round((100 * v.created) / v.count) : 0}%"></span></div>
        <ol class="docs-plan-signoff-rows">${v.rows.map((r, k) => `
          <li class="docs-plan-signoff-row${r.skipped ? ' skipped' : ''}">
            <span class="mono muted small">${k + 1}</span><span class="docs-plan-signoff-title" title="${esc(r.title)}">${esc(r.title)}</span>
            ${repoHtml(repo)}${stateHtml(r)}
          </li>`).join('')}</ol>
      </section>`; // i18n-ignore
  }

  // the done state; a failed placement shows what was done, the error and Try again (the epic once, the stage)
  // #568 the issues off the Roadmap: the Roadmap step, its one main button "Put in stage N of the Roadmap" (`next`) and
  // the quiet "Leave it for later" beside it
  const createButton = (key) => `<button type="button" class="btn primary" id="docs-next-step" data-testid="docs-next-step" data-docs-primary="issues">${esc(t(key))}</button>`; // i18n-ignore
  const fallbackNotice = () => `<p role="status" class="small muted" data-testid="signoff-unrefined">${esc(t('docs.signoff_unrefined'))}</p>`; // i18n-ignore

  function refinementProgress(progress) {
    const text = progress.state === 'filing'
      ? t('docs.signoff_filing_refined', { count: progress.count || 0, total: progress.total || 0 })
      : t('docs.signoff_refining');
    return `<p role="status" data-testid="signoff-refinement-progress">${esc(text)}</p>`; // i18n-ignore
  }

  function conflictHtml(progress) {
    const conflicts = (progress.conflicts || []).map(({ document, reference, signedText, evidence, alternative, issues }) => `
      <li><h3>${esc(t(`docs.stage_${document}`))} · ${esc(reference)}</h3><blockquote>${esc(signedText)}</blockquote>
        <dl><dt>${esc(t('docs.signoff_conflict_evidence'))}</dt><dd>${esc(evidence)}</dd>
          <dt>${esc(t('docs.signoff_conflict_alternative'))}</dt><dd>${esc(alternative)}</dd>
          <dt>${esc(t('docs.signoff_conflict_issues'))}</dt><dd>${issues.map(esc).join(', ')}</dd></dl></li>`); // i18n-ignore
    return `<section class="docs-plan-signoff text-prose" data-testid="signoff-conflict" aria-labelledby="docs-signoff-conflict-title">
      <h2 id="docs-signoff-conflict-title" role="status">${esc(t('docs.signoff_conflict_title'))}</h2>
      <p>${esc(t('docs.signoff_conflict_help'))}</p>
      ${conflicts.length ? `<ul>${conflicts.join('')}</ul>` : ''}
      ${progress.error ? `<p role="alert">${esc(progress.error)}</p>` : ''}
      ${createButton('docs.signoff_recheck')}</section>`; // i18n-ignore
  }

  function refinedSummary(result) {
    if (!result.stages?.length) return result.unrefined ? fallbackNotice() : '';
    const reference = (issue) => issue.url ? `<a href="${esc(issue.url)}" data-open-url="${esc(issue.url)}">${esc(issueRef(issue))}</a>` : esc(issueRef(issue)); // i18n-ignore
    const stages = result.stages.map(({ name, issues }) => `
      <tr><th colspan="5" scope="rowgroup">${esc(name)}</th></tr>
      ${issues.map((issue) => `<tr><td>${reference(issue)} ${esc(issue.title)}</td><td>${esc(issue.complexity)}</td><td>${esc(issue.impact)}</td><td>${esc(issue.dependsOn.map((number) => `#${number}`).join(', ') || '—')}</td><td>${esc(t(issue.provisional ? 'docs.signoff_provisional_yes' : 'docs.signoff_provisional_no'))}</td></tr>`).join('')}`); // i18n-ignore
    const coverage = result.coverage?.length ? `<details data-testid="signoff-coverage"><summary>${esc(t('docs.signoff_coverage'))}</summary><ul>${result.coverage.map(({ requirement, issues }) => `<li>${esc(requirement)} · ${issues.length ? issues.map(reference).join(', ') : `<strong>${esc(t('docs.signoff_uncovered'))}</strong>`}</li>`).join('')}</ul></details>` : ''; // i18n-ignore
    const assumptions = result.assumptions?.length ? `<details data-testid="signoff-assumptions"><summary>${esc(t('docs.signoff_assumptions', { count: result.assumptions.length }))}</summary><ul>${result.assumptions.map(({ question, assumption, issues, alternatives, source }) => `<li><strong>${esc(question)}</strong> ${esc(assumption)}${source ? ` (${esc(source)})` : ''} · ${issues.map(reference).join(', ')}${alternatives?.length ? `<ul aria-label="${esc(t('docs.signoff_alternatives'))}">${alternatives.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>` : ''}</li>`).join('')}</ul></details>` : ''; // i18n-ignore
    const suggestions = result.suggestions?.length ? `<details data-testid="signoff-suggestions"><summary>${esc(t('docs.signoff_suggestions'))}</summary><ul>${result.suggestions.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></details>` : ''; // i18n-ignore
    return `<div class="fit-box" data-testid="signoff-stage-plan"><table class="text-prose"><thead><tr>${['issue', 'complexity', 'impact', 'dependency', 'provisional'].map((key) => `<th scope="col">${esc(t(`docs.signoff_column_${key}`))}</th>`).join('')}</tr></thead>${stages.map((stage) => `<tbody>${stage}</tbody>`).join('')}</table>${coverage}${assumptions}${suggestions}</div>`; // i18n-ignore
  }

  function doneHtml(record, busy, next = null) {
    const v = done(record.result, record.result.stages?.length ? null : next);
    const off = busy ? ' disabled' : '';
    const button = (a, testid, cls = 'btn sm') => `<button type="button" class="${cls}"${testid ? ` data-testid="${testid}"` : ''} data-docs-signoff-action="${a.id}"${off}>${esc(a.label)}</button>`; // i18n-ignore
    // #746 a local epic (L-n) has no page: its name, not a link to nowhere
    const epicName = v.epicUrl ? `<a href="${esc(v.epicUrl)}" target="_blank" rel="noreferrer">${esc(v.epicLabel)}</a>` : esc(v.epicLabel); // i18n-ignore
    const epic = v.epicLabel ? `<span data-testid="signoff-epic">${epicName}</span>` : ''; // i18n-ignore
    const place = v.action.id === 'put-on-roadmap'
      ? `${button({ id: 'later', label: t('docs.roadmap_later') }, 'docs-roadmap-later', 'btn ghost')}${button(v.action, 'docs-put-in-stage', 'btn primary')}`
      : button(v.action); // i18n-ignore
    const line = record.error
      ? `<span class="small error" role="alert" data-testid="signoff-error">${esc(t('docs.signoff_error', { error: record.error }))}</span>${button({ id: 'retry', label: t('docs.signoff_retry') }, 'signoff-retry')}`
      : `<span class="muted small">· ${esc(v.where || t('docs.signoff_out'))}</span>${place}`; // i18n-ignore
    return `
      <section class="docs-plan-signoff" data-testid="signoff-done" aria-label="${esc(t('docs.signoff_title'))}">
        <h2 role="status">${t('docs.signoff_done_title', { count: v.rows.length })}</h2>
        ${record.result.stages?.length ? '' : `<ol class="docs-plan-signoff-rows">${v.rows.map((r) => `
          <li class="docs-plan-signoff-row" data-testid="signoff-issue"><span class="docs-plan-signoff-title" title="${esc(r.title)}">${esc(r.title)}</span>
            ${r.url ? `<a class="mono" href="${esc(r.url)}" target="_blank" rel="noreferrer">${esc(r.ref)}</a>` : `<span class="mono">${esc(r.ref)}</span>`}</li>`).join('')}</ol>`}
        ${refinedSummary(record.result)}
        <div class="row docs-plan-signoff-line">${epic ? `<span class="muted small">${t('docs.signoff_epic_issues')}</span>${epic}` : ''}${line}</div>
      </section>`; // i18n-ignore
  }

  function create(ctx) {
    const { docs } = ctx;
    // the open plan's sign-off: its choices and what it read (epics, roadmap), by item; the record after the accept
    let s = null;
    let timer = null;
    // #376 Português for a pt-BR interface unless the settings name the issues' language;
    // #420 the repository's language (ctx.repoLanguage: the project's manifest.language) first
    const issuesLanguage = () => defaultLanguage(g.I18n?.getLanguage?.(), typeof state !== 'undefined' ? state.settings : null, ctx.repoLanguage?.()); // app.js's state
    // #369 an accepted plan with no run on it whose issues are still to create (opened from its card): its sign-off
    // in front, the issues and epic it would create (the editor's primary action, "Create issues", creates them)
    // #746 the only preview: the plan's gate no longer shows one (approving only saves the plan)
    function toCreate(o) {
      if (o?.doc !== 'plan' || o.gate || o.runId || o.starting || !g.DocModel.isAcceptedStatus('plan', o.data?.status)) return false;
      const it = docs.items.find((i) => i.item === o.item);
      return !!it && !(it.issues || []).length && !g.DocsPrimary.atLastStage(o, docs.items);
    }
    const shown = toCreate;

    // the latest sign-off of an accepted plan with no run on it (after a restart too): its done state
    // #568 and the Roadmap, whose stages name the one the issues would go to
    // #746 a record with no result yet (the approve's choices): its run keeps the issues created here (recordPlanIssues)
    function readRecord(mine) {
      const roadmap = api.getRoadmap?.(docs.projectId).catch(() => null);
      api.planSignoff(docs.projectId, mine.item, null).then(async (rec) => {
        if (s !== mine || !rec) return;
        if (!rec.result) { mine.recordRun = rec.runId || null; return; }
        mine.record = rec;
        mine.runId = rec.runId || null;
        mine.roadmap = mine.roadmap || (await roadmap) || null;
        if (s === mine) ctx.render();
      }).catch(() => { /* no record: nothing to show */ });
    }
    function loadRecord(o) {
      s = { item: o.item, openRun: null, runId: null, record: null, ready: false, preview: false };
      readRecord(s);
      readRefinement(s);
    }

    // the item's title as the list card and the editor's head show it (the open document's when the list has none)
    const titleOf = (o) => docs.items.find((i) => i.item === o.item)?.title || o.title || o.item;

    function load(o) {
      s = { item: o.item, openRun: o.runId || null, runId: null, language: issuesLanguage(), stage: 'none' /* #566 the Roadmap is its own step, after the issues */, epic: null, epics: [], roadmap: null, record: null, ready: false, preview: true };
      const mine = s;
      const it = { ...docs.items.find((i) => i.item === o.item), item: o.item, title: titleOf(o) };
      if (!o.runId) { readRecord(mine); readRefinement(mine); } // #369 no run on it: a sign-off already done still shows its done state
      Promise.all([api.getBacklog(docs.projectId).catch(() => null), api.getRoadmap(docs.projectId).catch(() => null)]).then(([b, r]) => {
        if (s !== mine) return;
        s.epics = b?.epics || [];
        // #833 the project's `area:*` labels (its Backlog's issues carry them): a plan's issue gets the ones its files fall in
        s.areas = [...new Set((b?.issues || []).flatMap((i) => i?.labels || []).map((l) => String(l?.name ?? l)).filter((l) => /^area:/i.test(l)))];
        s.roadmap = r || { state: 'planned', stages: [] };
        s.epic = suggestEpic({ item: it, epics: s.epics });
        s.ready = true;
        ctx.render();
      });
    }

    // the sign-off's state for the open document; null when it has none
    // kept by item and run: another run's sign-off of the same plan starts afresh; once its run ended the done
    // state stays (read from the run's record when the screen opens the plan again)
    // #376 accepted on this run (choose) and the issues not there yet, the run still going: the creating state stays
    // once the gate is answered (docs.js clears o.gate, so the preview's own rule no longer holds)
    // (review of #376) the poll gave up (the run ended without the issues, or 10 minutes passed): no longer creating
    // #569 the run waiting at issues_blocked (nothing could be created) is not creating: its gate says why
    // #746 or "Create issues" on its way (s.making)
    const creatingNow = (o) => !!(s?.refinement && ['starting', 'refining', 'filing'].includes(s.refinement.state) && s.item === o?.item) || !!(s?.making && s.item === o?.item) || !!(s?.runId && s.item === o?.item && !s.record?.result && !s.stopped && s.record?.live !== false && (!o.runId || s.runId === o.runId)
      && o?.gate?.step_id !== 'issues_blocked');
    function stateOf(o) {
      if (!o || o.doc !== 'plan') return null;
      const run = o.runId || null;
      // #369 the plan's data read since (its status): the preview of a plan to create replaces the record-only state
      const kept = s?.item === o.item && (s.openRun === run || (!run && s.record)) && (s.preview === shown(o) || !!s.record?.result);
      if (!kept && !creatingNow(o)) {
        if (shown(o)) load(o);
        else if (!run) loadRecord(o);
        else return null;
      }
      return s;
    }

    // #833 with the project's areas and the sizes the person changed (s.sizes: step index → complexity)
    const issuesOf = (o) => {
      const mine = s?.item === o?.item ? s : null;
      const all = steps({ source: o.data?.source?.markdown, translation: o.data?.translation?.markdown, title: titleOf(o), areas: mine?.areas || [] });
      return all.map((x, k) => withComplexity(x, mine?.sizes?.[k]));
    };
    // #833 − / + on a row: its complexity one step down or up (1–5), the preview and the filed label follow
    function resizeStep(k, delta) {
      if (!s || s.making || s.record?.result || !g.PlanStepSize) return;
      const now = s.sizes?.[k] ?? s.shownSizes?.[k];
      if (!now) return;
      s.sizes = { ...s.sizes, [k]: g.PlanStepSize.resize(now, delta) };
      ctx.render();
    }
    // #797 step `k`'s body, the one the preview shows and "Create issues" files (`dependsOn` known once created)
    const planFileOf = (o) => o.data?.source?.file || `${o.item}/plan.md`; // i18n-ignore
    const numberedOf = (all) => all.length > 1 || !!all[0]?.texts?.en; // a plan with no numbered steps files one issue named after it
    function bodyOf(o, all, k, language, dependsOn = []) {
      const x = all[k];
      return issueBody({ text: x?.texts?.[language] || x?.texts?.en || '', n: numberedOf(all) ? k + 1 : null, plan: planFileOf(o), language, dependsOn, files: x?.files, proof: x?.proofs?.[language] || x?.proofs?.en || '' });
    }
    function current(o) {
      const st = stateOf(o);
      if (!st?.ready || !shown(o)) return null;
      return preview({ issues: issuesOf(o), language: st.language, epic: st.epic, stage: st.stage, roadmap: st.roadmap, repo: ctx.repo?.(), repoLang: ctx.repoLanguage?.() });
    }

    function html(o) {
      const st = stateOf(o);
      if (st?.record?.result) return doneHtml(st.record, st.busy, roadmapStage(o));
      if (st?.refinement?.state === 'conflict' && st.ready) return conflictHtml(st.refinement);
      if (st?.refinement && ['starting', 'refining', 'filing'].includes(st.refinement.state)) return refinementProgress(st.refinement);
      if (st && creatingNow(o)) { // #376 accepted, the issues on their way: never an empty area
        const made = st.making ? st.making.created : st.record?.filed?.length; // #746 created here, one call each
        const v = creating({ issues: issuesOf(o), language: st.language, created: made || 0 });
        return creatingHtml(v, repoName(ctx.repo?.()));
      }
      if (o.showPlanIssues && st && !st.specRequested && api.readDoc) {
        st.specRequested = true;
        api.readDoc(docs.projectId, o.item, 'spec', null).then((spec) => {
          if (st !== s || !spec) return;
          st.spec = spec;
          ctx.render();
        }).catch(() => {}); // A missing Spec leaves plain references.
      }
      const v = current(o);
      if (!v) return '';
      const failed = st.failed != null ? failedHtml(st.failed) : '';
      const fallback = st.refinement?.state === 'fallback';
      if (api.refinePlanIssues && !fallback) return failed + createButton('docs.signoff_create');
      const local = !ctx.repo?.() && !v.repo;
      const destination = local ? '<p data-testid="signoff-local">' + esc(t('docs.plan_local_intro')) + '</p>' : ''; // i18n-ignore
      const all = issuesOf(o);
      st.shownSizes = all.map((x) => x.size?.complexity || null); // what − / + change (resizeStep)
      const preview = issueList(v, titleOf(o), st.epic, o.data, st.spec, all.map((_, k) => bodyOf(o, all, k, st.language)));
      return failed + (fallback ? fallbackNotice() : '') + destination + preview + (v.count ? createButton(fallback ? 'docs.signoff_create_unrefined' : 'docs.signoff_create') : '');
    }

    function applyRefinement(mine, progress) {
      if (s !== mine || !progress) return;
      mine.refinement = progress;
      if (progress.record?.result) {
        mine.record = progress.record;
        mine.runId = progress.record.runId || null;
        ctx.refresh?.();
      }
      mine.failed = progress.state === 'error' ? progress.error || '' : null;
      ctx.render();
      if (['starting', 'refining', 'filing'].includes(progress.state)) {
        clearTimeout(timer);
        timer = setTimeout(() => readRefinement(mine), POLL_MS);
      }
    }

    function readRefinement(mine) {
      if (s !== mine || !api.planIssueProgress) return;
      api.planIssueProgress(docs.projectId, mine.item).then((progress) => applyRefinement(mine, progress)).catch(() => {
        if (s !== mine || !['starting', 'refining', 'filing'].includes(mine.refinement?.state)) return;
        clearTimeout(timer);
        timer = setTimeout(() => readRefinement(mine), POLL_MS);
      });
    }

    async function startRefinement(o, mine) {
      const previous = mine.refinement;
      mine.refinement = { state: 'starting' };
      mine.failed = null;
      ctx.render();
      try {
        const progress = await api.refinePlanIssues(docs.projectId, o.item, mine.language, mine.epic);
        applyRefinement(mine, progress);
      } catch (error) {
        const blocked = previous?.state === 'conflict' ? previous : { state: 'error' };
        applyRefinement(mine, { ...blocked, error: errMsg(error) });
      }
    }

    // the record read again until file_issues filed the issues (or failed placing them); stops when the run
    // ended without them (merge refused, run stopped, nothing filed) or after POLL_MAX reads
    // (review of #376) stopping without them draws the page again: the creating state gives way to what is left
    function poll(tries = 0) {
      clearTimeout(timer);
      const mine = s;
      if (!mine?.runId || mine.record?.result) return;
      if (tries >= POLL_MAX) { mine.stopped = true; ctx.render(); return; }
      timer = setTimeout(async () => {
        if (s !== mine) return;
        try { mine.record = await api.planSignoff(docs.projectId, mine.item, mine.runId); } catch { /* read again */ }
        if (s !== mine) return;
        if (mine.record?.result) {
          // #746 the Roadmap names the stage "Put in stage N" offers (a state followed from a gate never read it)
          if (!mine.roadmap) mine.roadmap = (await Promise.resolve().then(() => api.getRoadmap?.(docs.projectId)).catch(() => null)) || null;
          if (s !== mine) return;
          ctx.render();
          ctx.refresh?.(); // the list reads the filed issues (docs:list), the card stops offering to create them
        } else if (mine.record?.live !== false) poll(tries + 1);
        else { mine.stopped = true; ctx.render(); }
      }, POLL_MS);
    }

    // before the plan's accept: the choices kept in the run's folder (its record, which keeps the issues "Create issues"
    // makes afterwards). #746 the accept only saves the plan: no preview, no poll, the Roadmap left for later
    async function choose(o) {
      if (o?.doc !== 'plan' || !o.runId) return null;
      const language = issuesLanguage();
      const execution = executionMode({ source: o.data?.source?.markdown, translation: o.data?.translation?.markdown }); // #376
      await api.choosePlanSignoff(o.runId, { epic: { title: titleOf(o) }, stage: 'none', language, execution });
      return language;
    }

    // #746 "Create issues": the preview's issues through backlog:create-issue, one call each: the epic first (the
    // `epic` label, no parent) unless the item has one, then each step with the epic as `parent`; a stable `key` per
    // call (`<item>/epic`, `<item>/<step>`) so a second try never duplicates. "Creating the issues…" counts them; the
    // done state follows, off the Roadmap, kept in the approve's record (docs:signoff-created) when there is one
    const keyOf = (o, part) => `${o.item}/${part}`; // i18n-ignore
    // the issue the channel answers (`created`), else the one the answered Backlog holds with that key or title
    const issueOf = (b, key, title) => b?.created || (b?.issues || []).find((i) => i.key === key) || (b?.issues || []).filter((i) => i.title === title).pop() || null;
    const briefOf = (i) => (i ? { number: i.number, title: i.title, url: i.url || null, ...(i.local ? { local: true } : {}) } : null);
    // the issues of the earlier steps step `k` comes after ("after step 1", IssueLinks.planIssueLinks; -1 stands for it)
    const dependsOn = (texts, numbers, k) => {
      const links = g.IssueLinks?.planIssueLinks?.(texts.slice(0, k + 1), [...numbers.slice(0, k), -1]);
      return links?.[-1]?.dependsOn || [];
    };
    async function createIssues(o) {
      const st = stateOf(o);
      if (!st || st.making || st.record?.result || ['starting', 'refining', 'filing'].includes(st.refinement?.state)) return;
      if (st.refinement?.state === 'conflict') return api.refinePlanIssues && startRefinement(o, st);
      const v = current(o);
      if (!v?.count) return;
      if (api.refinePlanIssues && st.refinement?.state !== 'fallback') return startRefinement(o, st);
      const all = issuesOf(o);
      const texts = all.map((x) => x.texts?.en || '');
      const rows = v.rows.map((r, k) => ({ ...r, k, key: keyOf(o, k + 1) })).filter((r) => !r.skipped);
      const plan = planFileOf(o);
      st.making = { created: 0 };
      st.failed = null;
      ctx.render();
      try {
        let epic = st.epic?.isNew === false ? briefOf(st.epic) : null;
        if (!epic) {
          const title = st.epic?.title || titleOf(o);
          const key = keyOf(o, 'epic');
          epic = briefOf(issueOf(await api.createBacklogIssue(docs.projectId, title, epicBody(plan, st.language), ['epic'], null, null, key), key, title)); // i18n-ignore
        }
        const created = [];
        const numbers = all.map(() => 0);
        for (const r of rows) {
          const body = bodyOf(o, all, r.k, st.language, dependsOn(texts, numbers, r.k));
          const b = await api.createBacklogIssue(docs.projectId, r.title, body, r.labels, epic?.number ?? null, null, r.key);
          const made = briefOf(issueOf(b, r.key, r.title)) || { number: null, title: r.title };
          // #833 its complexity kept with it: docs:place-issues bundles the small ones (domains/plan-signoff.js)
          created.push(r.size?.complexity ? { ...made, complexity: r.size.complexity } : made);
          numbers[r.k] = Number(made.number) || 0;
          if (s !== st) return;
          st.making.created = created.length;
          ctx.render();
        }
        const result = { created, epic, stage: null };
        const runId = st.recordRun || null;
        // kept in the approve's run record, else by item (a plan approved with no run): the card stops offering them
        // a failed or missing record keeps the done state on screen (the list reads the backlog's issues anyway)
        const kept = await Promise.resolve().then(() => api.recordPlanIssues(docs.projectId, o.item, runId, created, epic)).catch(() => null);
        st.record = kept?.result ? kept : { runId, result };
        if (st.refinement?.state === 'fallback') st.record = { ...st.record, result: { ...st.record.result, unrefined: true } };
        st.runId = runId; // the Roadmap step's "Put in stage N" (docs:place-issues) places the record's issues
      } catch (e) { st.failed = errMsg(e) || ''; } // shown by html (failedHtml); "Create issues" stays to try again
      st.making = null;
      ctx.render();
      if (st.record?.result) ctx.refresh?.(); // Keep the retry action available after a partial failure.
    }

    // #569 "Try again" at issues_blocked: the issues are on their way again, the record read again
    // #746 the accept no longer keeps the run (choose only saves): the gate's run is the one to follow
    function resume(o) {
      if (!s || s.item !== o?.item || !o?.runId || (s.runId && s.runId !== o.runId) || s.record?.result) return;
      s.runId = o.runId;
      s.openRun = o.runId; // stateOf keeps this state for the run's plan: its done state once the record has the issues
      s.stopped = false;
      poll();
    }

    // (review of #376) the accept failed after the choices were sent (acceptDoc or resolveApproval, docs.js): the gate
    // comes back, and with it the preview, never "Creating the issues…"
    function cancel(o) {
      if (!s || s.item !== o?.item || s.record?.result) return;
      clearTimeout(timer);
      s.runId = null;
      s.stopped = false;
    }

    // Open the Roadmap; Put on the roadmap (issues left out); Try again (a failed placement); #568 Leave it for later
    // (ctx.later: the editor closes, nothing placed; the same button when the plan is opened again)
    // #746 issues created with no run on the plan: docs:place-issues places the record kept by its item
    async function act(id) {
      if (id === 'open-roadmap') return ctx.showView('roadmap');
      if (id === 'later') return ctx.later?.();
      const mine = s;
      if (!['put-on-roadmap', 'retry'].includes(id) || !mine || (!mine.runId && id === 'retry') || mine.busy) return undefined;
      mine.busy = true;
      ctx.render();
      try {
        // a run's record by its run; a plan approved with no run by its item
        mine.record = mine.runId ? await api.placePlanOnRoadmap(docs.projectId, mine.runId) : await api.placePlanOnRoadmap(docs.projectId, null, mine.item);
        ctx.refresh?.(); // the card's Roadmap place
      } catch (e) { ctx.error(errMsg(e)); }
      mine.busy = false;
      return ctx.render();
    }

    function click(el) {
      if (!s) return false;
      const action = el('[data-docs-signoff-action]');
      if (!action) return false;
      if (action.dataset.docsSignoffAction === 'size') resizeStep(Number(action.dataset.docsSignoffStep), Number(action.dataset.docsSignoffDelta));
      else act(action.dataset.docsSignoffAction);
      return true;
    }

    // #331 the open plan's issues were filed at its sign-off (its done state): the editor offers no "Create the issues"
    const filed = (o) => !!(o?.doc === 'plan' && s?.item === o.item && s.record?.result?.created?.length);
    // #568 filed and off the Roadmap: its Roadmap step is still to do
    const offRoadmap = (o) => filed(o) && s.record.result.stage == null;
    // #568 the stage docs:place-issues would put them in (a new one at the end: the stages + 1); null before the Roadmap is read
    const roadmapStage = (o) => (s?.item === o?.item && s.roadmap ? g.RoadmapModel.stageCount(s.roadmap) + 1 : null);
    // #568 the preview read and nothing left to create (every step names its issue, e.g. filed by the Product Owner
    // after a failed run): a failure recalled from that run is over. False before the preview is read
    const nothingToFile = (o) => { const v = current(o); return !!v && !v.count; };

    return {
      acceptLabel: (o) => current(o)?.acceptLabel || null,
      cancel,
      choose,
      click,
      createIssues,
      creatingNow,
      creates: toCreate,
      filed,
      html,
      nothingToFile,
      offRoadmap,
      resume,
    };
  }

  g.DocsSignoff = {
    create,
    creating,
    defaultLanguage,
    done,
    executionMode,
    failedHtml,
    issueBody,
    preview,
    repoName,
    scoreBand,
    stepName,
    steps,
    suggestEpic,
  };
})(typeof window !== 'undefined' ? window : globalThis);
