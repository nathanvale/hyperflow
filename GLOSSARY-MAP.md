# Glossary map

This repository owns its domain words in [GLOSSARY.md](GLOSSARY.md).
Add links to context glossaries here when the glossary needs to split.

## Kernel words

Words for commands, add-ons and results, such as station, cause and add-on, belong to the CLI kernel's own glossary: [agent-cli-kernel GLOSSARY.md](https://github.com/nathanvale/agent-cli-kernel/blob/main/GLOSSARY.md). This repository uses them as the kernel defines them and does not redefine them here.

## Names in code

- `src/cli.ts`, `src/commands.ts`, `src/commands/`: entry zone, command declarations, causes, **Setup** (`setup.ts`), **Slot stats** (`slot-stats.ts`) and cross-subject orchestrators.
- `src/slot/`: **Slot**, **Slot map** and **Starter slot map** (`rules.ts`, `slot-map-file.ts`).
- `src/grouping-provider/`: **Grouping provider** (`rules.ts`).
- `src/profile-cycle/`: **Profile cycle** (`rules.ts`, `profile-cycle-state.ts`).
- `src/press/`: **Press** formatting, **Press usage** storage, **Plan kind** and summaries (`rules.ts`, `press-usage.ts`, `press-line.ts`, `press-summary.ts`).
- `src/window-system/`: **Window system**, **Real window system**, **Press snapshot**, **Accessibility permission** check and Chrome **Grouping provider** (`rules.ts`, `window-system.ts`, `press-snapshot.ts`, `real-app-windows.ts`, `chrome-controller.ts`, `chrome-grouping-provider.ts`, `program-runner.ts`).
- `src/storage/`: **Storage**, **Storage setting** and **Legacy path** resolution (`rules.ts`).
- `src/shared/`: **Shared** press record and cycle memory (`cycle-memory.ts`, `press-record.ts`), held here because more than one subject imports them and a subject may not import another subject.
- `raycast/`: **Raycast scripts** for binding starter slot hotkeys.
