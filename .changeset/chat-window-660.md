---
"@craftorio/ui-kit": patch
"@craftorio/front-ai": patch
"@craftorio/shared": patch
---

The agents' chats draw only their last 40 messages ("Show earlier" for 40 more) and add each new message without drawing the list again, and Home's Oracle dock starts closed, so a long Oracle history no longer grows the app (#660).
