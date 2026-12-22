---
"@craftorio/engine": minor
"@craftorio/shared": minor
"@craftorio/front-plan": patch
---

The bundled workflows follow the project they run on, not Craftorio's own habits (#580): a pull request review asks for the language the repository declares (none when it declares none); documents and release notes get a pt-BR copy only when the project declares `docs.translation` or keeps a translated changelog; write-doc and the retrospective review with a provider the person has connected (Claude Code first); a release finds the E2E suite by its framework (Playwright, Cypress) when there is no E2E script, and passes `--all-lanes` only to Craftorio's own runner; `type:` labels, `data-testid` findings and Conventional Commits are asked for only when the repository already uses them.
