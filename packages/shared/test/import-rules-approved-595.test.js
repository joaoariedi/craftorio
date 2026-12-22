// #595: the import's rules say what the approved design says. The design's own engine (motor.js) reading the approved
// rules (regras.json v2), both copied from craftorio-docs (intents/2026-12-10-project-import/assets) into
// fixtures/import-rules/, and ours (packages/shared/import-rules.js) go over the same facts and answers and must give
// the same thing for every question of regras.json: shown or hidden, asked or filled in, the recommended option, its
// reason, the options that exist, the texts of the question and of each option (title, line, usual name, icon, `agora`)
// in Portuguese, the way of working's name, and the screen's "Mudou porque agora …" when an answer changes. Over
// every use case of casos.json (a copy of the fields read) and a sample of the fact combinations, the whole set with
// CRAFTORIO_IMPORT_RULES_ALL=1. The use cases that disagree with regras.json (it wins) are listed, each with its field.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const rules = require('../import-rules');
const data = require('../import-rules-data');
const I18n = require('../i18n');

const FIX = path.join(__dirname, 'fixtures', 'import-rules');
const Motor = require(path.join(FIX, 'motor.js'));
const R = require(path.join(FIX, 'regras.json'));
const CASOS = require(path.join(FIX, 'casos.json'));

// #776 (owner, 2026-12-13): two of regras.json's texts changed since the design, applied to the copy read here (the
// archived file stays as it is): one "No" per question (testing on the computer is not a second "Não"), and the
// fallback reason of "When to release" says what the option does ("Assim…"), never that nothing reaches the customers
// next to a reading that says each change does
const SINCE_DESIGN = [
  { question: 'ambiente', option: 'local', field: 'titulo', from: 'Não, [testo no meu computador|testamos no computador]', to: '[Testo no meu computador|Testamos no computador]' },
  { question: 'quando', field: 'porque', from: 'Nada vai para os clientes sem [você|alguém] pedir.', to: 'Assim nada vai para os clientes sem [você|alguém] pedir.' },
];
for (const c of SINCE_DESIGN) {
  const q = R.perguntas.find((x) => x.id === c.question);
  const targets = c.option ? q.opcoes.filter((o) => o.id === c.option) : q.regras;
  const changed = targets.filter((x) => x[c.field] === c.from);
  assert.equal(changed.length, 1, `regras.json ${c.question} ${c.field}: "${c.from}" once`);
  changed[0][c.field] = c.to;
}
// #865 (owner's issue, 2026-12-14): a repository the person cannot push to never pushes after the merge: "envio" gets a
// first rule that recommends "computador" and hides "remoto", and "computador" says the merges stay local; applied to
// the copy read here (the archived file stays as it is)
const SEND = R.perguntas.find((x) => x.id === 'envio');
assert.equal(SEND.regras[0].se.podeEnviar, undefined, 'regras.json envio: no rule on podeEnviar yet');
SEND.regras.unshift({ se: { podeEnviar: ['nao'] }, recomenda: 'computador', esconde: ['remoto'], porque: 'Porque você não pode fazer push no {repo}: a mudança pronta fica no seu computador.' });
SEND.opcoes.find((o) => o.id === 'computador').variantes = [{ se: { podeEnviar: ['nao'] }, linha: 'As mudanças são mescladas aqui, no seu computador.' }];

const LANG = 'pt-BR';
const Q_EN = Object.fromEntries(Object.entries(data.APPROVED.questions).map(([en, [pt]]) => [pt, en]));
const optionEn = (qPt, oPt) => {
  const [, map] = data.APPROVED.questions[Q_EN[qPt]];
  return Object.keys(map).find((k) => map[k] === oPt);
};
const optionPt = (qEn, oEn) => data.APPROVED.questions[qEn][1][oEn];
const approvedOptions = (q, ids) => ids.map((id) => optionPt(q, id)).filter(Boolean);
const isNewLanding = (option) => ['solo-pr', 'team-direct'].includes(option);

// #723 added ways of working outside this archived design. Compare downstream answers for the
// old choice when the current import recommends one of those new options.
function comparableAnswers(facts, answers, original) {
  const rec = rules.recommend(facts, answers, LANG).changes.option;
  return isNewLanding(rec) && !answers.changes ? { ...answers, changes: optionEn('como', original.valor) } : answers;
}

/** regras.json's facts in our names and values. */
function factsEn(fatos) {
  const out = {};
  for (const [en, [pt, values]] of Object.entries(data.APPROVED.facts)) {
    const value = Object.keys(values).find((k) => values[k] === fatos[pt]);
    assert.notEqual(value, undefined, `fact ${pt}=${fatos[pt]} has no value of ours`);
    out[en] = value;
  }
  // the names the texts show: regras.json's `dadosPadrao`, the branches through releaseBranch and baseBranch
  for (const [en, pt] of Object.entries(data.APPROVED.names)) if (!['main', 'test'].includes(en)) out[en] = R.dadosPadrao[pt];
  out.releaseBranch = R.dadosPadrao.main;
  out.baseBranch = R.dadosPadrao.teste;
  return out;
}
const answersEn = (dadas) => Object.fromEntries(Object.entries(dadas).map(([q, o]) => [Q_EN[q], optionEn(q, o)]));

const say = (s, resp) => (s == null || s === '' ? undefined : Motor.texto(s, R.dadosPadrao, Motor.plural(resp)));

/** What differs between the design's engine and ours for one set of facts and answers. */
function differences(fatos, dadas, { texts = true } = {}) {
  const facts = factsEn(fatos);
  const a = Motor.avaliar(R, fatos, dadas);
  const answers = comparableAnswers(facts, answersEn(dadas), a.como);
  const resp = Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v.valor]));
  const recs = rules.recommend(facts, answers, LANG);
  const views = texts ? rules.view(facts, answers, LANG) : null;
  const out = [];
  const diff = (what, theirs, ours) => {
    if (theirs !== ours) out.push(`${what}: regras.json ${JSON.stringify(theirs)}, ours ${JSON.stringify(ours)}`);
  };
  for (const q of R.perguntas) {
    const id = Q_EN[q.id];
    const m = a[q.id];
    const rec = recs[id];
    diff(`${q.id} shown`, m.aparece, !rec.hidden);
    // #720 (owner, 2026-12-12): every question shown is asked, regras.json's `pergunta` and `menosSe` no longer apply
    diff(`${q.id} asked`, m.aparece, rec.asked);
    if (id !== 'changes' || !isNewLanding(rec.option)) {
      diff(`${q.id} recommends`, m.recomenda, optionPt(id, rec.option));
      diff(`${q.id} reason`, say(m.porque, resp), rec.reason);
    }
    const available = approvedOptions(id, rec.options.filter((o) => !(rec.unavailable || []).includes(o)));
    diff(`${q.id} options`, m.visiveis.join(), available.join());
    if (!texts) continue;
    const v = views[id];
    const qt = Motor.com(q, fatos, resp);
    diff(`${q.id} title`, say(qt.titulo, resp), v.title);
    diff(`${q.id} short`, say(qt.curto, resp), v.short);
    diff(`${q.id} name`, say(qt.nome, resp), v.name);
    if (id !== 'changes' || !isNewLanding(v.recommended.id)) diff(`${q.id} recommended`, m.recomenda, optionPt(id, v.recommended.id));
    diff(`${q.id} shown options`, m.visiveis.join(), approvedOptions(id, v.options.map((o) => o.id)).join());
    for (const o of v.options) {
      if (!optionPt(id, o.id)) continue;
      const ot = Motor.com(q.opcoes.find((x) => x.id === optionPt(id, o.id)), fatos, resp);
      const where = `${q.id}.${ot.id}`;
      diff(`${where} title`, say(ot.titulo, resp), o.label);
      diff(`${where} line`, say(ot.linha, resp), o.line);
      diff(`${where} usual name`, say(ot.nome, resp), o.usualName);
      diff(`${where} icon`, ot.icone, o.icon);
      diff(`${where} agora`, say(ot.agora, resp), o.now);
    }
  }
  if (texts) diff('jeito', say(Motor.jeito(R, fatos, resp).nome, resp), rules.wayOfWorking(facts, answers, LANG));
  return out;
}

/** The mockup's note (mockup.html `notar`): a recommendation an answer changed, and the earlier answer that did it. */
function designNotes(fatos, before, after) {
  const a0 = Motor.avaliar(R, fatos, before);
  const a1 = Motor.avaliar(R, fatos, after);
  const ef0 = Object.fromEntries(Object.entries(a0).map(([k, v]) => [k, v.valor]));
  const ef1 = Object.fromEntries(Object.entries(a1).map(([k, v]) => [k, v.valor]));
  const notes = {};
  for (const q of R.perguntas) {
    if (a0[q.id].recomenda === a1[q.id].recomenda) continue;
    const read = [...Object.keys(q.regras[a0[q.id].regra].se || {}), ...a1[q.id].leu].filter((k) => k[0] === '@').map((k) => k.slice(1));
    const cause = read.find((k) => ef0[k] !== ef1[k]);
    if (!cause) continue;
    const option = Motor.com(R.perguntas.find((x) => x.id === cause).opcoes.find((o) => o.id === ef1[cause]), fatos, ef1);
    notes[q.id] = `Mudou porque agora ${say(option.agora, ef1)}.`;
  }
  return notes;
}

function noteDifferences(fatos, before, after) {
  const theirs = designNotes(fatos, before, after);
  const ours = {};
  const facts = factsEn(fatos);
  const options = [before, after].map((answers) => comparableAnswers(facts, answersEn(answers), Motor.avaliar(R, fatos, answers).como));
  for (const c of rules.whatChanged(facts, ...options, LANG)) {
    if (data.APPROVED.questions[c.question]) ours[data.APPROVED.questions[c.question][0]] = c.note;
  }
  return JSON.stringify(theirs) === JSON.stringify(ours) ? [] : [`notes: regras.json ${JSON.stringify(theirs)}, ours ${JSON.stringify(ours)}`];
}

/** Each answer a person can give on top of `dadas`: every option of every question that is shown. */
function otherAnswers(fatos, dadas) {
  const a = Motor.avaliar(R, fatos, dadas);
  const out = [];
  for (const q of R.perguntas) {
    if (!a[q.id].aparece) continue;
    for (const o of a[q.id].visiveis) if (o !== a[q.id].valor) out.push({ ...dadas, [q.id]: o });
  }
  return out;
}

const ANSWERED = ['como', 'ambiente', 'quando', 'decide'];
const dadasOf = (c) => Object.fromEntries(ANSWERED.filter((k) => c.respostas[k] != null).map((k) => [k, c.respostas[k]]));

test('#595 every use case: the design\'s engine and ours give the same questions, options, reasons and texts', () => {
  assert.equal(CASOS.casos.length >= 38, true);
  const problems = [];
  for (const c of CASOS.casos) {
    const dadas = dadasOf(c);
    for (const d of differences(c.fatos, dadas)) problems.push(`${c.id}: ${d}`);
    for (const d of differences(c.fatos, {})) problems.push(`${c.id} (recommended answers): ${d}`);
  }
  assert.deepEqual(problems, []);
});

test('#595 every use case: changing one answer gives the same "Mudou porque agora …" notes as the mockup', () => {
  const problems = [];
  let notes = 0;
  for (const c of CASOS.casos) {
    const before = dadasOf(c);
    for (const after of otherAnswers(c.fatos, before)) {
      for (const d of [...noteDifferences(c.fatos, before, after), ...differences(c.fatos, after, { texts: false })]) problems.push(`${c.id} ${JSON.stringify(after)}: ${d}`);
      notes += Object.keys(designNotes(c.fatos, before, after)).length;
    }
  }
  assert.deepEqual(problems, []);
  assert.equal(notes > 0, true, 'no answer changed a later recommendation');
});

test('#595 the ready examples of regras.json give the same as the design\'s engine', () => {
  const problems = [];
  for (const e of R.exemplos) for (const d of differences(e.fatos, {})) problems.push(`${e.id}: ${d}`);
  assert.deepEqual(problems, []);
});

// casos.js `conferir`: the four questions as asked, and each filled-in line, against what the use case expects
const DISAGREE = [
  'UC-06 como: regras.json sozinho, the use case time (proposed fact `revisor`, someone who only approves)',
  'UC-30 como: regras.json fork, the use case — (forking not allowed is not read: open question)',
  'UC-30 decide: regras.json mostra, the use case — (with no push and no fork nothing is asked: open question)',
  'UC-32 como: regras.json sozinho, the use case time (another git server → alone, the Bitbucket contradiction: open)',
  'UC-32 envio: regras.json remoto, the use case — (follows como)',
];
// #772 (owner, 2026-12-13): tests and CI with no sign of who merges no longer recommend "duvida": the use cases that
// expected it (written before) now get "mostra" with the reason that nobody is seen merging (UC-37 agrees since)
const NO_MERGER_SEEN = I18n.t('project_import.ai_merge_why_merger_unknown', {}, LANG);

test('#595 the use cases that disagree with regras.json are the known four, and regras.json is followed', () => {
  const found = [];
  for (const c of CASOS.casos) {
    const recs = rules.recommend(factsEn(c.fatos), answersEn(dadasOf(c)), LANG);
    // The historical use cases classify the publishing question as asked or filled using their original rule.
    const askedRelease = Motor.avaliar(R, c.fatos, dadasOf(c)).quando.perguntada;
    const ptOf = (k) => {
      const option = recs[Q_EN[k]].option;
      return k === 'como' && isNewLanding(option) ? Motor.avaliar(R, c.fatos, dadasOf(c)).como.recomenda : optionPt(Q_EN[k], option);
    };
    const ours = {};
    for (const k of ANSWERED) ours[k] = (k === 'quando' ? askedRelease : recs[Q_EN[k]].asked) ? ptOf(k) : null;
    const expected = { ...c.respostas };
    for (const p of CASOS.preenchidos) {
      const rec = recs[Q_EN[p.id]];
      const asked = p.id === 'quando' ? askedRelease : rec.asked;
      ours[`pre.${p.id}`] = (p.soQuandoNaoPerguntada && p.id !== 'cuidado' ? !rec.hidden && !asked : !rec.hidden) ? ptOf(p.id) : null;
      const v = c.preenchido[p.id];
      expected[`pre.${p.id}`] = p.id === 'envio' && ['pr', 'nenhum'].includes(v) ? null : v ?? null;
    }
    for (const k of Object.keys(expected)) {
      const field = k.replace(/^pre\./, '');
      if ((c.naoRecomendado || []).includes(field) || expected[k] === ours[k]) continue;
      if (k === 'decide' && expected[k] === 'duvida' && ours[k] === 'mostra' && recs.ai_merge.reason === NO_MERGER_SEEN) continue;
      found.push(`${c.id} ${field}: regras.json ${ours[k] ?? '—'}, the use case ${expected[k] ?? '—'}`);
    }
  }
  assert.deepEqual(found, DISAGREE.map((d) => d.replace(/ \(.*\)$/, '')));
});

/** Every combination of regras.json's facts that can happen, or `count` of them spread evenly. */
function* combinations(count) {
  const dims = R.fatos.map((f) => ({ id: f.id, values: f.valores.map((v) => v.id) }));
  const total = dims.reduce((n, d) => n * d.values.length, 1);
  const at = (index) => {
    const f = {};
    for (const d of dims) {
      f[d.id] = d.values[index % d.values.length];
      index = Math.floor(index / d.values.length);
    }
    return f;
  };
  // a prime step goes through every digit of the mixed radix, not only the first facts
  const step = count ? Math.max(1, Math.floor(total / count)) | 1 : 1;
  let seen = 0;
  for (let i = 0, index = 0; i < total && (!count || seen < count); i++, index = (index + step) % total) {
    const f = at(index);
    if (Motor.impossivel(R, f)) continue;
    seen++;
    yield f;
  }
}

function checkCombinations(count) {
  const problems = [];
  let checked = 0;
  for (const fatos of combinations(count)) {
    for (const dadas of [{}, ...otherAnswers(fatos, {})]) {
      for (const d of differences(fatos, dadas, { texts: !!count })) if (problems.length < 20) problems.push(`${JSON.stringify(fatos)} ${JSON.stringify(dadas)}: ${d}`);
      checked++;
    }
  }
  return { checked, problems };
}

test('#595 a sample of the fact combinations, each with each answer: the design\'s engine and ours agree', () => {
  const { checked, problems } = checkCombinations(120);
  assert.equal(checked > 1200, true, `only ${checked} checked`);
  assert.deepEqual(problems, []);
});

test('#595 every fact combination and answer on demand: the design\'s engine and ours agree', (t) => {
  if (process.env.CRAFTORIO_IMPORT_RULES_ALL !== '1') {
    t.skip('set CRAFTORIO_IMPORT_RULES_ALL=1 to compare every combination');
    return;
  }
  const { checked, problems } = checkCombinations(0);
  assert.equal(checked > 212000, true, `only ${checked} checked`);
  assert.deepEqual(problems, []);
});

// The catalogs say regras.json's words: every text the data takes from it, in pt-BR, alone and in a team.
const designRule = (rule) => Object.entries(rule.when || {}).every(([key, options]) => key.startsWith('@')
  || options.every((option) => option == null || Object.hasOwn(data.APPROVED.facts[key]?.[1] || {}, option)));

test('#595 the pt-BR catalog says regras.json\'s texts, word for word', () => {
  const names = Object.fromEntries(Object.entries(data.APPROVED.names).map(([en, pt]) => [en, R.dadosPadrao[pt]]));
  const problems = [];
  const same = (key, text) => {
    if (text == null || text === '') return;
    for (const team of [false, true]) {
      const ours = I18n.t(key, { ...names, count: team ? 2 : 1 }, LANG);
      const theirs = Motor.texto(text, R.dadosPadrao, team);
      if (ours !== theirs) problems.push(`${key}${team ? ' (team)' : ''}: ${JSON.stringify(theirs)} ≠ ${JSON.stringify(ours)}`);
    }
  };
  let texts = 0;
  for (const q of data.QUESTIONS) {
    if (!data.APPROVED.questions[q.id]) continue;
    const [qPt, map] = data.APPROVED.questions[q.id];
    const rq = R.perguntas.find((x) => x.id === qPt);
    same(q.title, rq.titulo);
    same(q.short, rq.curto);
    same(q.name, rq.nome);
    (q.variants || []).forEach((v, i) => { same(v.title, rq.variantes[i].titulo); same(v.short, rq.variantes[i].curto); });
    assert.deepEqual(approvedOptions(q.id, q.options.map((o) => o.id)), rq.opcoes.map((o) => o.id), `${q.id}: the options, in order`);
    for (const o of q.options.filter((o) => map[o.id])) {
      const ro = rq.opcoes.find((x) => x.id === map[o.id]);
      assert.equal(o.icon, ro.icone, `${q.id}.${o.id} icon`);
      assert.deepEqual(approvedWhen(o.appear), ro.aparece ? translateWhen(ro.aparece) : null, `${q.id}.${o.id} appear`);
      same(o.title, ro.titulo); same(o.line, ro.linha); same(o.name, ro.nome); same(o.now, ro.agora);
      const variants = (o.variants || []).filter(designRule);
      assert.equal(variants.length, (ro.variantes || []).length, `${q.id}.${o.id} variants`);
      variants.forEach((v, i) => {
        const rv = ro.variantes[i];
        assert.deepEqual(v.when, translateWhen(rv.se), `${q.id}.${o.id} variant ${i}`);
        for (const [f, rf] of [['title', 'titulo'], ['line', 'linha'], ['now', 'agora']]) same(v[f], rv[rf]);
        if (rv.nome === '') assert.equal(v.name, null, `${q.id}.${o.id} variant: no usual name`);
        else same(v.name, rv.nome);
      });
    }
    const recommendations = q.recommend.filter((r) => designRule(r) && (q.id !== 'changes' || !isNewLanding(r.option)));
    assert.equal(recommendations.length, rq.regras.length, `${q.id}: one rule for each of regras.json's`);
    recommendations.forEach((r, i) => {
      const rr = rq.regras[i];
      const when = approvedWhen(r.when);
      if (q.id === 'test_environment' && r.option === 'preview') delete when.remote;
      assert.deepEqual(when, rr.se ? translateWhen(rr.se) : null, `${q.id} rule ${i}`);
      assert.equal(optionPt(q.id, r.option), rr.recomenda, `${q.id} rule ${i} recommends`);
      assert.deepEqual(approvedOptions(q.id, r.unavailable || []), rr.esconde || [], `${q.id} rule ${i} hides`);
      same(r.reason, rr.porque);
      texts++;
    });
  }
  data.WAYS.filter((w) => !w.when?.['@changes']?.includes('solo-pr')).forEach((w, i) => same(w.name, R.jeitos.regras[i].nome));
  assert.equal(texts, R.perguntas.reduce((n, q) => n + q.regras.length, 0), 'every rule of regras.json');
  assert.deepEqual(problems, []);
});

function approvedWhen(when) {
  if (!when) return null;
  if (!when['@changes']) return { ...when };
  return { ...when, '@changes': when['@changes'].filter((option) => !isNewLanding(option)) };
}

/** A regras.json `se` in our names (our `when` may add the owner's `online`, never drop a condition). */
function translateWhen(se) {
  const out = {};
  for (const [key, values] of Object.entries(se)) {
    const list = Array.isArray(values) ? values : [values];
    if (key.startsWith('@')) {
      const q = Q_EN[key.slice(1)];
      out[`@${q}`] = list.map((v) => optionEn(key.slice(1), v));
    } else {
      const [en, [, map]] = Object.entries(data.APPROVED.facts).find(([, [pt]]) => pt === key);
      out[en] = list.map((v) => Object.keys(map).find((k) => map[k] === v));
    }
  }
  return out;
}

test('#595 the questions in regras.json\'s order, with its shown, asked and not-asked conditions', () => {
  const ours = data.QUESTIONS.filter((q) => data.APPROVED.questions[q.id]);
  assert.deepEqual(ours.map((q) => data.APPROVED.questions[q.id][0]), R.perguntas.map((q) => q.id));
  for (const q of ours) {
    const rq = R.perguntas.find((x) => x.id === data.APPROVED.questions[q.id][0]);
    const appear = approvedWhen(q.appear) || {};
    if (q.id === 'test_environment') delete appear.online; // the owner's: a project that is not online (#595)
    assert.deepEqual(appear, translateWhen(rq.aparece || {}), `${q.id} appear`);
    // #720: every question has its own screen and no fact skips one (regras.json's `pergunta`/`menosSe` replaced)
    assert.equal(q.asked, true, `${q.id} asked`);
    assert.equal(q.notAskedWhen, undefined, `${q.id} not asked`);
  }
  assert.deepEqual(data.IMPOSSIBLE.map((i) => translateWhenBack(i.when)), R.impossivel.map((i) => i.se));
  assert.deepEqual(data.SAFE.noTests.map(translateWhenBack), R.seguro.semTestes);
  assert.deepEqual(
    Object.fromEntries(Object.entries(data.SAFE.forbidden).map(([q, os]) => [data.APPROVED.questions[q][0], os.map((o) => optionPt(q, o))])),
    R.seguro.proibido,
  );
});

/** Our `when` in regras.json's names. */
function translateWhenBack(when) {
  const out = {};
  for (const [key, values] of Object.entries(when)) {
    if (key.startsWith('@')) {
      const q = key.slice(1);
      out[`@${data.APPROVED.questions[q][0]}`] = values.map((v) => optionPt(q, v));
    } else {
      const [pt, map] = data.APPROVED.facts[key];
      out[pt] = values.map((v) => map[v]);
    }
  }
  return out;
}
