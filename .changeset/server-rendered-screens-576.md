---
"@craftorio/engine": minor
"@craftorio/shared": minor
---

Screens made on the server count as screens (#576): PHP, JSP, EJS, ERB, Twig, Blade, Razor, Handlebars and Astro pages give a project its UI folders when they output markup (a PHP library stays a back end). With `route: auto`, a project with no UI folder known, or a change to a script or stylesheet that a page loads, takes the full path. Without an E2E suite, a Run App project whose change listed no screen gets screenshots of the pages that load what changed, else of every known page, at most 8, and the run's log says what is left out.
