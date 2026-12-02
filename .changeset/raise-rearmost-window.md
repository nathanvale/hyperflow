---
"hyperflow": minor
---

Cycle windows by raising the app's rearmost standard window with AXRaise instead of sending Option+N, so a held Control no longer blocks it. An app with one window is left alone, and an app with no standard window fails with its own cause. The press record shows the front window before and after.
