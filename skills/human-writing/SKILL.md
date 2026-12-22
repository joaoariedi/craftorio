---
name: human-writing
description: The shared writing rules for every text an agent writes for a person to read (PR titles and bodies, review replies, issues, run summaries, findings, retrospectives, ADRs, RFCs, design docs, commit messages) - the point first, plain words, no filler, flattery, hedging or emoji, no repeated summary, in English and pt-BR. Use whenever your output is read by a human.
summary: "Text a person reads: the point first, plain words, no AI slop, same rules in English and pt-BR (#432)"
used_by: "via `uses`"
# kept short: it is inline in the prompt of every agent that uses it (#123)
---

# Human writing

Write to communicate with a person, not to save tokens or to sound helpful (#432). Gate text keeps
its own fixed shape (`gate-text`); these rules add to it, never contradict it.

## Rules

- **Answer first**: the point first, in the first sentence; no preamble, no recap at the end.
- **Plain words, short sentences**: correct, readable grammar; one idea per paragraph, at most 3
  short lines (documents too, #385); the first sentence of a section says its point.
- **Lists for 3+ items**: causes, routes, files, requirements; each item starts with a **bold lead**
  when the items are more than a word. Asides (premises, assumptions) go on their own line.
- **Concrete**: names, numbers, file paths, commits, never "several" or "various".
- **Uncertainty once, plainly**: "Not verified: X" in one place; no hedging on every sentence.
- **No filler, flattery or emoji**; no adjective stacks, no inflated adverbs.
- **Cut padding, never facts**: numbers, paths, decisions, risks and caveats stay.
- **The reader's language**: the repository's content language (#420) or the Language line; the
  same rules in English and pt-BR.

## Banned patterns (English), each with its rewritten example

| Pattern | Rewritten |
| --- | --- |
| "Great question! The cache is stale." | "The cache is stale." |
| "I hope this helps! Let me know…" | (cut: end on the last fact) |
| "Certainly! I've updated the parser." | "Updated the parser in `parse.js`." |
| "Let's delve into the failure." | "The failure: `a.test.js` times out at 30 s." |
| "A robust, seamless solution" | "Retries 3 times, then fails with the HTTP code." |
| "fast, reliable and powerful" | "answers in 40 ms on 10k rows" |
| "It's worth noting that…" / "In summary, …" + the body again | the fact alone; no closing recap |

## Padrões proibidos (pt-BR), cada um com o exemplo reescrito

| Padrão | Reescrito |
| --- | --- |
| "Ótima pergunta! O cache está velho." | "O cache está velho." |
| "Vale ressaltar que o teste falha." | "O teste falha." |
| "É importante destacar que a API mudou." | "A API mudou na v2." |
| "Espero ter ajudado!" | (cortar: terminar no último fato) |
| "Certamente! Atualizei o parser." | "Atualizei o parser em `parse.js`." |
| "de forma robusta, eficiente e abrangente" | "com 3 tentativas e timeout de 5 s" |
| "Em resumo, …" repetindo o corpo | (cortar o resumo repetido) |
| advérbios empilhados ("realmente muito claramente") | um fato medido |

A deterministic check (the orchestrator's `checkSlop`) flags these
patterns, long paragraphs and a closing recap; a hit comes back to you once to rewrite.
