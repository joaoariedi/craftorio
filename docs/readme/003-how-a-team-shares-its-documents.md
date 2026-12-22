## How a team shares its documents

A team keeps its documents in one git repository: a separate documents repository (like craftorio-docs) or the
documents folder of the product's own repository. The remote is where a document lives; each computer's copy is only a
passing draft.

- **Turn publishing on for everybody** in the repository's `.craftorio/project.yaml`:

  ```yaml
  docs:
    repo: your-org/your-docs   # leave it out for the product's own repository
    folder: intents
    push: true
  ```

  Each person can still turn it off on their own computer (Project Settings › Documents › "Commit and push
  automatically"); the line under the switch says when the manifest turned it on.
- **Every act is published at once**: applying or leaving a note, an answer, an approval, a section finished. Each is
  one commit under the person's own git identity (`user.name` / `user.email` of that repository), then a push that is
  never forced. In the product's own repository only the documents folder's commit is pushed, never the product's code.
- **What the others published arrives first**: opening Documents, opening a document and every few minutes while the
  screen is open fetch the documents branch and move the copy forward. The screen says in one line what arrived
  ("Ana published the spec of Export runs").
- **Two people at once**: a refused push is put on top of what arrived and published again by itself when the other
  change touched another document or section.
- **The same section on both sides**: the conflict screen shows both versions side by side, with Keep mine, Keep
  theirs or Join both (the writer proposes one text). Nothing is overwritten; leaving keeps both until answered.
- **No network**: the act is kept on the computer as "Not published", with the reason, on the document and on the
  list, and published the next time the remote answers.
- Any git remote works (GitHub, GitLab, a server of your own): publishing uses the computer's own git credentials.
