---
"@craftorio/engine": minor
---

The developer checks the project's rules before it finishes (#654): every development workflow (feature, fix, refactor, chore) asks it to run the check command last, fix, and run it again until it passes on its last commit; a finding that names its command (`[fix: <command>]`, a generated file) is fixed by rule_check itself in a real run, which runs the command, commits and checks again with no developer turn. `npm run check` also runs the house rules that lived only as tests: focus without scrolling, platform literals, the human gates' shape, the translation catalogs (with pt-BR's missing keys and words), no screen text outside t(), the run's area modules, every module's contract test and the sorted typecheck lists; `--times` prints each rule's time.
