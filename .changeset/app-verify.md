---
"hyperflow": patch
---

Add `bun run app:verify`, which builds the HyperFlow app twice and reads each signed bundle with `codesign` and `plutil`: strict verification, hardened runtime, a secure timestamp, entitlements exactly Apple Events, the Apple Events usage string, and one designated requirement that is not a cdhash across both builds. `--build-only` runs the checks an ad hoc build can pass, and a new `macos-latest` workflow runs it with `check:swift`.
