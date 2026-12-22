---
"@craftorio/engine": patch
---

A project whose Playwright or Cypress suite lives in a subfolder (`frontend/` beside `backend/`) is imported with E2E on: its run defaults run `cd frontend && npm run e2e`, say the folder it came from (`e2e_folder`) and list that folder's UI folder, so the project is no longer read as a backend. A suite at the root still wins (#694).
