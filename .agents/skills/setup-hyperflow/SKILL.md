---
name: setup-hyperflow
description: Set up HyperFlow on a Mac, choose storage folders, edit the starter slot map, check Accessibility permission, wire Raycast script commands, and prove a real slot. Use when setting up HyperFlow on a new machine, configuring custom storage folders, or diagnosing why presses fail after installation.
---

# Setting up HyperFlow

Run these steps in order. Do not skip a step's completion check before moving on.

## Steps

1. **Choose storage folders (optional).**
   By default HyperFlow stores config under `$XDG_CONFIG_HOME/nathanvale/hyperflow` (fallback `$HOME/.config/nathanvale/hyperflow`) and state under `$XDG_STATE_HOME/nathanvale/hyperflow` (fallback `$HOME/.local/state/nathanvale/hyperflow`). To override either base, export `HYPERFLOW_CONFIG_HOME` or `HYPERFLOW_STATE_HOME` as an absolute path. Relative or empty values are refused.
   If you use either override, remember that Raycast runs script commands in a non-login shell and does not inherit terminal exports; you will also pass the same `export HYPERFLOW_CONFIG_HOME=...` or `export HYPERFLOW_STATE_HOME=...` lines into your Raycast scripts (or Raycast's launch environment) in step 5.
   Done when each variable you plan to use is either unset or an absolute path.

2. **Run setup.**
   Run `bun run start -- setup` (or `bin/hyperflow setup`). Setup creates missing folders with mode `0700`, writes a starter `workspaces.json` only when no slot map exists at the new or legacy path, checks Accessibility permission, prints the Raycast script folder, and ends with the storage folder table.
   Done when the command exits 0 and reports every step's status (`created`, `kept`, or `needs-you`) plus the storage folders.

3. **Review the slot map.**
   Open the `workspaces.json` path reported by setup and adjust the slots to match the user's apps. The starter Chrome slot leaves profile cycling off by default; to opt in, add `"grouping": "chrome-profiles"` to the Google Chrome slot.
   Done when `bun run start -- slot list` exits 0 and lists the user's slots.

4. **Confirm Accessibility permission for both the terminal and Raycast.**
   `hyperflow setup` checks Accessibility permission for the current process only (`AXIsProcessTrusted`) and cannot inspect Raycast's own grant. Even when setup reports `kept` for `accessibility`, ask the user to open System Settings > Privacy & Security > Accessibility and confirm Raycast is allowed (and if setup reported `needs-you`, also allow the terminal app used to run HyperFlow). Never change security settings programmatically.
   Done when re-running `bun run start -- setup` reports `kept` for `accessibility` and the user has confirmed Raycast is allowed in Accessibility settings.

5. **Add the Raycast script folder and bind keys.**
   In Raycast, open Settings > Extensions > Script Commands, add the `raycast` script folder path printed by setup, and bind a hotkey to each slot script (`hyperflow-slot.sh`, `hyperflow-chrome.sh`, or copies for your other slots).
   To assign a copied script to another slot, keep each copy of `hyperflow-slot.sh` inside the same `raycast/` folder (so its relative repository-root lookup still works), update `# @raycast.title` for that slot, and change the final slot argument (`1`) in `exec "$root/bin/hyperflow" slot focus <slot>` to the target slot.
   If you chose custom `HYPERFLOW_CONFIG_HOME` or `HYPERFLOW_STATE_HOME` folders in step 1, export those same paths in each Raycast script before `exec "$root/bin/hyperflow" ...` (or set them in Raycast's launch environment) before binding hotkeys, because Raycast runs script commands in a non-login shell. Do not modify Raycast settings files directly.
   Done when Raycast lists the HyperFlow scripts with hotkeys bound and any custom storage settings passed to the scripts.

6. **Prove a real slot.**
   Run `bun run start -- slot plan <slot>` on a real slot from `workspaces.json` (for example `bun run start -- slot plan 1`).
   Done when the command exits 0 and prints a focus plan with at least one step for that slot.
