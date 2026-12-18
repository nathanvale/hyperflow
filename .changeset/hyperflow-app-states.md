---
"hyperflow": minor
---

The HyperFlow app now starts at login (`SMAppService.mainApp`): it calls `register()` only when not registered, and opens Login Items settings once per launch while macOS asks for approval. Its `accessibility` answer reads trust live on every request: `granted`, `denied`, `trusted-but-blind` when trusted but a read of the frontmost app's windows fails, or `unknown-until-relaunch` once trust changes while the app runs. A refused press names the one repair, and the app activates itself and offers that repair once.
