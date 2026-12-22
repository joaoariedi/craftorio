---
"@craftorio/engine": minor
"@craftorio/shared": patch
---

The engine keeps answering while it works: the minute check of the retrospectives, the lists, the Roadmap and the Product Owner no longer hold it for seconds, and its log names what held it and when. The served engine (`npm run serve`) also answers a health check while it is busy, records and reports once each time it answered nothing for 30 s or more, and ends within 10 s on SIGTERM or Ctrl+C with everything it started (#975).
