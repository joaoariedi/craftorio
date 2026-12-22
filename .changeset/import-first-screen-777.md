---
"@craftorio/front-build": patch
"@craftorio/shared": patch
"@craftorio/engine": patch
"@craftorio/contract": patch
---

The import's first screen explains each wrong input (#777): a file asks for its folder, `~/` paths open the home folder, text that is neither a folder nor an address says so, a missing or private repository gets one sentence with no raw `fatal:` line, "already a project" follows the path typed now, and Tab from the folder path moves to the next control.
