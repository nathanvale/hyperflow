---
"hyperflow": minor
---

Resolve HyperFlow config and state folders through a single XDG storage module under the `nathanvale/hyperflow` namespace, fall back to legacy paths on read with a `storage.legacy-path` diagnostic without migrating existing files, and add `hyperflow storage show`.
