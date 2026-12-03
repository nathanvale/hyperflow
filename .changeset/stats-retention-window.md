---
"hyperflow": patch
---

Keep `hyperflow slot stats` inside the 30-day retention window even when expired day-file pruning fails, clamp `--since` older than 30 days to that window, and record a warning diagnostic when pruning fails.
