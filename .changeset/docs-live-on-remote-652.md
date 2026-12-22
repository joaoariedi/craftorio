---
"@craftorio/engine": minor
---

Documents live on the remote (#652): with publishing on, every act of the Documents screen (a note applied or left, an answer, an approval, a section finished) is one commit under the person's git identity and one push, never forced; the screen fetches the documents branch when it opens, when a document opens and every few minutes, and says in one line what a teammate published. A refused push is replayed on top of what arrived when the other change touched another document or section; the same section changed on both sides opens a conflict screen (Keep mine, Keep theirs, Join both). Without a network the act is kept "Not published" with the reason and published when the remote answers. The repository's manifest (`docs.push: true`) turns publishing on for everybody, and the documents folder of the product's own repository publishes too (never the product's code).
