---
name: setup-hyperflow
description: Set up HyperFlow on a Mac, choose storage folders, edit the starter slot map, check Accessibility permission, wire Raycast script commands, and prove a real slot. Use when setting up HyperFlow on a new machine, configuring custom storage folders, or diagnosing why presses fail after installation.
---

# Setting up HyperFlow

Run these steps in order. Do not skip a step's completion check before moving on.

## Steps

1. **Choose storage folders (optional).**
   By default HyperFlow stores config under `$XDG_CONFIG_HOME/nathanvale/hyperflow` (fallback `$HOME/.config/nathanvale/hyperflow`) and state under `$XDG_STATE_HOME/nathanvale/hyperflow` (fallback `$HOME/.local/state/nathanvale/hyperflow`). To override either base, export `HYPERFLOW_CONFIG_HOME` or `HYPERFLOW_STATE_HOME` as an absolute path. Relative or empty values are refused.
   Done when each variable you plan to use is either unset or an absolute path.

2. **Run setup.**
   Run `bun run start -- setup` (or `bin/hyperflow setup`). Setup creates missing folders with mode `0700`, writes a starter `workspaces.json` only when no slot map exists at the new or legacy path, checks Accessibility permission, prints the Raycast script folder, and ends with the storage folder table.
   Done when the command exits 0 and reports every step's status (`created`, `kept`, or `needs-you`) plus the storage folders.

3. **Review the slot map.**
   Open the `workspaces.json` path reported by setup and adjust the slots to match the user's apps. The starter Chrome slot leaves profile cycling off by default; to opt in, add `"grouping": "chrome-profiles"` to the Google Chrome slot.
   Done when `bun run start -- slot list` exits 0 and lists the user's slots.

4. **Grant Accessibility permission if needed.**
   If setup reported `needs-you` for `accessibility`, ask the user to open System Settings > Privacy & Security > Accessibility and allow Raycast (and the terminal app used to run HyperFlow). Never change security settings programmatically.
   Done when re-running `bun run start -- setup` reports `kept` for `accessibility`.

5. **Add the Raycast script folder and bind keys.**
   In Raycast, open Settings > Extensions > Script Commands, add the `raycast` script folder path printed by setup, and bind a hotkey to each slot script (`hyperflow-slot.sh`, `hyperflow-chrome.sh`, or copies for your other slots). Do not modify Raycast settings files directly.
   Done when Raycast lists the HyperFlow scripts with hotkeys bound.

6. **Prove a real slot.**
   Run `bun run start -- slot plan <slot>` on a real slot from `workspaces.json` (for example `bun run start -- slot plan 1`).
   Done when the command exits 0 and prints a focus plan with at least one step for that slot.
