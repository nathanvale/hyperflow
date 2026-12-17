---
"hyperflow": minor
---

The HyperFlow app now starts at login (`SMAppService.mainApp`, registered only when not registered, with Login Items settings opened once when macOS asks for approval). Its `accessibility` answer names one of four states: `granted`, `denied`, `trusted-but-blind` or `unknown-until-relaunch`. A refused press names the one repair, and the app activates itself and offers that repair once.
