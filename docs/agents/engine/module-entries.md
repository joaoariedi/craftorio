# Module entries and deep imports (#176)

Each engine module's typed public entry (`packages/engine/domains/<module>/index.js`), the deep-import rule of `scripts/layers.js` and its ratchet, and how to add an export.

## The entry

A module (a folder of `packages/engine/domains/`) offers what other modules may use through one
file, its `index.js`. The entry:

- starts with `// @ts-check` and is listed in `CHECKED` of `scripts/typecheck.js`, with no silenced
  line;
- re-exports, never implements: each export is a lazy getter over the internal file that owns it,
  so the value keeps its identity (a test that stubs `require('./releases').x` sees the same object)
  and the internal file still loads only when it is first read;
- types each export with JSDoc: a one-line summary and `@returns {typeof import('./file').name}` on
  its getter, so the implementation's own `@param` / `@returns` are the contract; shared shapes come
  from `packages/shared/types.js`.

Converted so far: `chat`, `events`, `monitor`, `platform`, `project`, `providers`, `releases`,
`run`, `security`, `triggers`, `workspace`. The other modules follow the same way, one PR each (#176).
`platform` re-exports `domains/machine` and `domains/cli`; `providers` re-exports
`engine/providers.js`.

An entry's exported names and signatures are its contract (#178): `npm run contract` writes their
hash to `packages/contract/module-contracts.json` (run it after changing an export), and
`packages/engine/test/<module>/contract.test.js` calls each export with a fixture
(`docs/agents/testing/module-contracts.md`).

## The rule and its ratchet

Once a module has an entry, a file of another module (another domain folder, the engine, the
service, a front's engine side) requires the entry only. A require of one of its other files is a
deep import: `node scripts/layers.js` (and `npm run check`) reports it as `deep-import`, naming both
files and the entry to require instead. A module's own files, its tests included, keep requiring
its internal files.

The deep imports that cannot move yet are counted per pair of modules in `scripts/deep-imports.json`
(`"<from module> -> <to module>": count`, sorted). A count may only go down: a pair over its count
fails (`deep-import`), and a pair under it fails (`deep-import-count`) until the file is lowered or the
pair removed. The pairs left today:

- `engine -> releases`, `engine -> security`: the engine area may not require a domain module (the
  table of `scripts/layers.js`); these requires are its `EXCEPTIONS`, which keep naming the file;
- `project -> releases`: `project-manifest.js` requires `release-overview.js` and `semver.js`; through
  the entry it would close a require cycle (the entry also reaches `releases.js`, which requires the
  project module).

`node scripts/layers.js --modules` shows each module with its entry, the deep imports into it from
other modules and its files with `// @ts-check`. A module is converted when it has an entry, no
other module deep-imports it and all its files are checked.

## Adding an export to an entry

1. Export the function from the internal file that owns it, as usual.
2. In the module's `index.js`, add a getter next to the others
   (`get name() { return require('./file').name; }`) with a one-line summary and
   `@returns {typeof import('./file').name}`; give the function its `@param` / `@returns` in the
   internal file when it has none.
3. In the consumer, require the entry (`require('../releases')` from another domain,
   `require('../../domains/releases')` from the service) and read the export from it.
4. Run `node scripts/typecheck.js` (0 errors) and `node scripts/layers.js` (ok). When the consumer was
   a counted deep import, lower its pair in `scripts/deep-imports.json`.
