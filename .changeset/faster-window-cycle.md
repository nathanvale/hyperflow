---
"hyperflow": patch
---

A window cycle no longer waits 350 ms after the raise, and reads the window list in three calls instead of one call per window, so a press takes about 0.6 s instead of about 1.05 s and a quick second press is far less often refused as held.
