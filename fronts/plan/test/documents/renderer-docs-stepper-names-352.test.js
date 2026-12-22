// #352 the Documents editor's stepper (fronts/plan/views/docs/docs.js, renderHead; the steps in
// fronts/plan/views/docs/docs-list.js, SDLC) names an item's stages like the list card's track (#319):
// Intent (intent.md), Spec (spec.md), Plan (plan.md), Build (test.md), Shipped. Editing intent.md
// highlights Intent, not the old SDLC "Plan" (the name of the track's third stage). Both languages
// (en, pt-BR) follow the same mapping. The real page in the renderer harness
// (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api: the track is read from the list
// card, the steps from #docs-editor-head.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEM = '2026-12-06-month-summary';
const INTENT_MD = '# Month summary\n\n## Problem\n\nThe month is not summed up.\n';

async function app(language) {
  const a = loadApp({
    storage: { 'craftorio.currentProject': 'p1', ...(language ? { interfaceLanguage: language } : {}) },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1', developerMode: true, ...(language ? { language: { interface: language } } : {}) }),
      listDocItems: async () => [{
        item: ITEM, stage: 'intent', title: 'Month summary',
        docs: [{ doc: 'intent', file: `docs/work/${ITEM}/intent.md`, status: 'draft', translation: null }],
      }],
      readDoc: async () => ({ item: ITEM, doc: 'intent', status: 'draft', source: { file: `docs/work/${ITEM}/intent.md`, markdown: INTENT_MD }, translation: null }),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
    },
  });
  await a.boot();
  a.run("showView('docs')");
  await a.settle(10);
  return a;
}

const markup = (a) => [...a.elements.values(), ...a.created].map((e) => e.innerHTML || '').join('\n');
// the list card's track: data-stage → the stage's name
function trackOf(html) {
  const out = {};
  for (const m of html.matchAll(/<li class="docs-track-stage[^"]*" data-stage="(\w+)"[^>]*>([\s\S]*?)<\/li>/g)) {
    const name = /class="docs-track-name"[^>]*>([\s\S]*?)<\/(?:button|span)>/.exec(m[2]);
    out[m[1]] = text(name ? name[1] : '').trim();
  }
  return out;
}
// each step of the editor's stepper: its name (the <b>), its file and whether it is the current one
const stepsOf = (html) => [...html.matchAll(/<li\b([^>]*data-testid="doc-step"[^>]*)>([\s\S]*?)<\/li>/g)].map((m) => ({
  name: text((/<b>([\s\S]*?)<\/b>/.exec(m[2]) || [])[1] || '').trim(),
  file: text((/<span class="mono small">([\s\S]*?)<\/span>/.exec(m[2]) || [])[1] || '').trim(),
  current: /aria-current="step"/.test(m[1]),
}));

for (const language of [null, 'pt-BR']) {
  const lang = language || 'en';
  test(`#352 (${lang}) the editor opened on the intent highlights the list's Intent stage, and its steps carry the track's names`, async () => {
    const a = await app(language);
    const track = trackOf(markup(a));
    assert.deepEqual(Object.keys(track), ['intent', 'spec', 'plan', 'roadmap'], `the list's track: ${JSON.stringify(track)}`);
    await a.run(`DocsActions.openDoc(${JSON.stringify(ITEM)}, 'intent')`);
    await a.settle(10);
    const steps = stepsOf(String(a.el('#docs-editor-head').innerHTML || ''));
    const current = steps.filter((s) => s.current);
    assert.equal(current.length, 1, `current steps: ${JSON.stringify(steps)}`);
    assert.equal(steps.indexOf(current[0]), 0); // #566: no file name shown in a step; the intent is the first step
    assert.equal(current[0].name, track.intent, `editing intent.md highlights "${current[0].name}", the list names it "${track.intent}"`);
    // #566: the editor's steps are Intent / Spec / Plan / Roadmap (Build and Shipped stay on the card's track), in order
    assert.deepEqual(
      { intent: steps[0]?.name, spec: steps[1]?.name, plan: steps[2]?.name },
      { intent: track.intent, spec: track.spec, plan: track.plan },
      `the stepper: ${steps.map((s) => s.name).join(' → ')}`,
    );
    assert.equal(steps.length, 4, `the stepper: ${steps.map((s) => s.name).join(' → ')}`); // #566: four steps, no Build / Shipped
  });

  test(`#352 (${lang}) the reader's section header names the intent's stage like the list`, async () => {
    const a = await app(language);
    const track = trackOf(markup(a));
    await a.run(`DocsActions.openDoc(${JSON.stringify(ITEM)}, 'intent')`);
    await a.settle(10);
    // the reader page (DocsPage.html's kicker): "<stage> · intent.md · v1"
    const srcdoc = [...a.elements.values(), ...a.created].map((e) => (typeof e.srcdoc === 'string' ? e.srcdoc : '')).join('\n');
    const header = text((/<p class="kicker"[^>]*>([\s\S]*?)<\/p>/.exec(srcdoc) || [])[1] || '').trim();
    assert.notEqual(header, '', 'no section header (kicker) in the reader page');
    assert.equal(header.startsWith(`${track.intent} · intent.md`), true, `the header reads "${header}", the list names the stage "${track.intent}"`);
  });
}
