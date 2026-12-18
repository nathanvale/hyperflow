# `hyperflow`

The keyboard app launcher, as a Bun command-line tool on the CLI kernel.

Source packet: `https://github.com/nathanvale/hyperflow`

```sh
bun install --frozen-lockfile
bun run start -- --help
bun run start -- setup
bun run start -- slot focus 3
bun run check
```

`bin/hyperflow` runs the same entry file with whichever `bun` it can find, and
adds the system folders to `PATH`, so it also works from Raycast's bare
environment.

## What a press does

`hyperflow slot focus <slot>` looks at the frontmost app, then:

| Slot | App in front? | Does |
| --- | --- | --- |
| One app | no | opens or activates it (`open -a`) |
| One app | yes, on the window a press last landed on | raises its rearmost standard window (`AXRaise` through System Events); one window is left alone; no standard window fails with `DOMAIN_HYPERFLOW_APP_NO_WINDOWS` |
| One app | yes, on another window you brought forward yourself | keeps that window in front and remembers it, so the next press steps on |
| Several apps | none of them | opens all, and ends on the first |
| Several apps | one of them | activates the next one, and wraps |
| One app | yes, with no window | reopens it (`open -a`, which sends macOS's reopen event); if no standard window (`AXStandardWindow`) appears within 1.5 s, fails with `DOMAIN_HYPERFLOW_APP_NO_WINDOWS`; a dialog or sheet does not count, and the press record holds the subrole it saw |
| Finder | any | makes sure a window exists; steps windows when already in front |

There is no remembered "current slot". The frontmost app is the truth, so the
old `/tmp/hyperflow-current-workspace.txt` is gone. Each one-app slot does
remember the window a press last landed on (cycle memory), in
`$XDG_STATE_HOME/nathanvale/hyperflow/cycle-memory/<slot>.json`. The window is known by
its macOS window number, found by matching the app's process id and the
window's position and size in the system window list (public
`CGWindowListCopyWindowInfo`, which needs no `Screen Recording` permission for
numbers and bounds). Windows with the same frame, such as two maximised
windows, are told apart by their front-to-back order, which both lists share.
When the lists disagree, a hash of the window title stands in;
a title that changes (another file or tab) then reads as another window, so
one press keeps it instead of stepping on. Coming back to the app from another
one activates it, and macOS brings its last-used window forward. Pressing Caps + 3 once opens
Chrome, and pressing it again and again steps through Chrome's windows.

`slot plan <slot>` shows the steps without running them. `slot list` shows the
slot map. `slot pending` lists presses that never finished.

## Setup

Run `hyperflow setup` (safe to re-run) to prepare a machine:

```sh
bun run start -- setup
```

It resolves storage, creates missing config and state folders with mode `0700`, writes a starter `workspaces.json` only when no slot map exists at the new or legacy path, checks Accessibility permission without changing security settings, prints the Raycast script folder and key-binding steps, and ends with the same storage folder table as `hyperflow storage show`.

The starter slot map includes a Google Chrome slot (`"3"`) with profile cycling disabled by default. To opt in, add `"grouping": "chrome-profiles"` to that slot in `workspaces.json`.

### Storage setting

To place HyperFlow's config or state under a custom base folder, set `HYPERFLOW_CONFIG_HOME` or `HYPERFLOW_STATE_HOME` to an absolute path. Relative or empty values are refused with `DOMAIN_HYPERFLOW_STORAGE_INVALID`.

Every HyperFlow path resolves through `src/storage/rules.ts`. When the CLI kernel's own storage-root setting lands, HyperFlow will switch to that kernel setting while keeping the same resolved folders, so no files will move.

## Config

The slot map is `$XDG_CONFIG_HOME/nathanvale/hyperflow/workspaces.json`, default
`~/.config/nathanvale/hyperflow/workspaces.json`. The file keeps its old shape, so the
existing file works unchanged:

```json
{
  "workspaces": { "3": { "apps": ["Google Chrome"], "description": "Browser" } },
  "processNames": { "Some App": "someapp" }
}
```

`processNames` is optional. It names an app's process when System Events calls
it something other than the name used to open it. Built in: Visual Studio Code
is `Code`, Microsoft Teams is `MSTeams`, Ghostty is `ghostty`, Codex is
`ChatGPT`.

The work-profile overlay rule is kept as it was. `~/.dotfiles_state/work-profile`
must hold exactly one lowercase slug (letters, digits and single hyphens, up to
32 characters). If `workspaces.<slug>.json` sits beside the base file, it
replaces the base file. Anything else keeps the base file. The ambient
`WORK_PROFILE` variable is never read. That file lives under `$HOME` because
`.zshrc` owns it, so it is the one path that does not follow XDG. HyperFlow only
reads it and never writes it. A relative or unset `$HOME` is ignored, so the
file is not read and the base slot map is used.

An unset, empty or relative `$XDG_CONFIG_HOME` or `$XDG_STATE_HOME` is ignored
and the default under `$HOME` is used. If neither is usable, the command stops
and says to set `$HOME` or both variables to absolute paths.

### Chrome profiles

A slot that holds only Google Chrome can opt in to a profile cycle with `"grouping": "chrome-profiles"` (the older `"profiles": true` is still accepted):

```json
{ "workspaces": { "3": { "apps": ["Google Chrome"], "grouping": "chrome-profiles" } } }
```

Repeated presses then visit every open window of the current profile, then the
next profile, and round again. Profiles go in the order of Chrome's Profiles
menu; profiles Chrome does not list there follow in name order, and windows whose
title names no profile (Incognito, Guest, DevTools) form one last group.

- A profile with one window: the next press moves straight on to the next profile.
- A profile with no window showing but some minimised: the press restores one
  of its minimised windows instead of opening a new one.
- A profile with no window at all: the press opens a new window for it by
  choosing it in the Profiles menu, so two profiles with one window each
  ping-pong.
- No Chrome window at all: the press reopens Chrome, which opens a window in the
  profile Chrome itself picks (usually the last one used).

If the Profiles menu cannot be read, a profile with no window is skipped instead
of opened.

Windows on another Space, such as a full-screen window, are invisible to System
Events, so the profile cycle lists windows through Chrome's own scripting, which
sees every window with a stable id, and raises one by setting its index and
activating Chrome. A window's profile comes from its title when System Events
sees it on the current Space, matched by exact position and size, and is
remembered by window id in the slot's state. When two windows share the same
position and size, the match uses the active tab title as a second key; if that
still leaves more than one candidate, the profile stays unknown rather than
guessed, and the press record counts `ambiguousWindows`.
A window never seen there has an unknown profile: it is still cycled, in the last
group, and while one exists the press does not open a new window for a profile
that seems empty. The press record counts `windowsOnOtherSpaces`.

- Chrome quit: the press launches Chrome and waits up to 3 s for its first
  window. Chrome reopens in the profile you last used, including windows you
  opened or clicked yourself, so the press keeps that window in front.
  If Chrome comes up behind its profile picker, the press opens a window for
  the profile a press last landed on (kept in the slot's state file, so it
  survives Chrome quitting), or the first profile in the Profiles menu when
  there is none; if it cannot, the press fails with
  `DOMAIN_HYPERFLOW_PROFILE_LAUNCH_MISSED`.

The profile is read from the end of each window title
(`... - Google Chrome – <profile>`). That is observed Chrome behaviour, not a
documented contract; when it is missing, windows simply fall into the last
group. The press record holds the Chrome version. Profile names are never
stored in this repository.

Counting which windows of a profile were visited needs a little state: one file
per slot in `$XDG_STATE_HOME/nathanvale/hyperflow/profile-cycle/`, holding the profile, the
windows visited in it, and the window a press last landed on (its Chrome window
id, with the time). There is no time limit: slow presses still move on. The
count restarts when a press finds Chrome not in front (another app was used, or
Chrome was hidden or had no window), from the window that press brings forward.

- Coming back to Chrome from another app: the press raises the Chrome window
  you left, the front one in Chrome's own window order, even on another Space
  or in full screen. Activating Chrome alone would pick a window on the current
  Space instead. When Chrome has no window showing, the press falls back to
  activating Chrome.
- Chrome already in front: the press switches window or profile only when the
  front window is the one a press last landed on. Any other front window, such
  as one you clicked or opened yourself, becomes the window the press landed
  on: that press keeps it in front, and the next press moves on.

Coming back to Chrome by clicking it, not by the slot, is not seen, so the next
press continues the count.

A press reads the windows, then raises one. If that window closes or changes its
title in between, the press reads the windows again and picks once more instead
of failing; only a second miss in a row fails the press.

## State

Runtime state lives in `$XDG_STATE_HOME/nathanvale/hyperflow` (default
`~/.local/state/nathanvale/hyperflow`). It is the kernel state add-on's journal: each press
is a transaction scoped to its slot. A press whose program hangs past its
5 second limit leaves an unfinished case in `slot pending`. The next press of
that slot supersedes it, because opening or cycling a window is safe to repeat.
A second press while the first still runs is refused as held.

Title-free press usage summaries live in `$XDG_STATE_HOME/nathanvale/hyperflow/press-usage/` (one private `YYYY-MM-DD.jsonl` file per UTC day, mode `0600` in a `0700` folder; `slot stats` deletes whole day files older than 30 days).

## Press records

Each press writes a press record through the kernel diagnostics add-on. The
add-on fixes the place and the format (outside HyperFlow's `nathanvale/hyperflow`
namespace): one private file for each run, at
`$XDG_STATE_HOME/my-agent-dojo/hyperflow/diagnostics/<run id>.jsonl`, one JSON
line for each event, with the oldest files pruned when the folder is full.

| Event | Holds |
| --- | --- |
| `press.start` | the command and the slot |
| `press.program` | each program the press ran: `osascript` or `open`, its arguments, exit code, whether it timed out, duration in milliseconds, and stderr (first 1000 characters) |
| `press.plan` | the apps in the slot, the frontmost app and its front window read, the modifier keys held when the press ran, and the focus steps planned |
| `press.cycle` | for a window cycle: the app, how many standard windows it has, the window raised, the front window title before and after, whether it changed, and the modifier keys held |
| `press.return` | coming back to Chrome from another app: whether the window you left was raised, and whether it was on another Space |
| `press.result` | the cause code, the message and the whole duration |

A press that is killed mid-way keeps the lines it already wrote, so a hang
shows its last program with no `press.result`.

`hyperflow slot presses --last 10` shows the latest press records, newest
first, with the same fields. `hyperflow storage show` lists HyperFlow's config
and state folders (including the kernel-fixed press records folder) and whether
each exists.

The "after" title is the title of the window the press raised, so a press does not wait for the window title to settle.

### Output

The kernel prints a success message, then its data as JSON, then a
`Diagnostics: <file>` trailer, all to stdout. A script runner that shows the
last output line would show `}` or the trailer. So `bin/hyperflow slot focus`,
without `--json`, prints only the human line on success, such as
`Slot 4: Claude (2 windows): Super Cooridnator`. A window cycle names the window now in front; one window names that window; an activation names the window that came forward when the app reports one. Titles are cut to 60 characters, and an unreadable title is shown as `window title not readable`, and on failure prints the record line
and then the cause line last, both to stderr, with the same exit code. Run
`bun run start -- slot focus 3`, or add `--json`, for the full kernel output.

Programs get a 3 second limit. When System Events does not answer in time, for
example while a permission prompt waits, the press is refused with
`DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE` and the message says
`no answer within N ms`. A step that exits non-zero fails with
`DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED` and the message carries the start of its
stderr, such as macOS refusing to send keystrokes. Neither holds the slot.

## Seams

```text
cli.ts ── commands.ts ──────────────┬─ commands/slot-focus / commands/slot-plan / commands/slot-list / commands/slot-pending
                                    │
slot/rules.ts (pure)                │   parse the slot map, pick the work-profile slug,
                                    │   plan the steps for a press
slot/slot-map-file.ts               │   config store: XDG folder, overlay, file read
window-system/window-system.ts      │   window system: every question and step a press puts to macOS
window-system/real-app-windows.ts   │   real window system: frontmost app, one step at a time
window-system/chrome-controller.ts  │   real window system: Chrome windows across Spaces
window-system/program-runner.ts     │   runs osascript and open through the kernel's programs add-on
```

`planFocus` is a pure function from the slot's apps and the frontmost process
to a list of steps, so the press rules are tested without a Mac. A press talks
to macOS only through the window system; the real window system is the only
code that knows about `open` and `osascript`.

### Testing presses without a Mac

Tests swap in a fake window system (`tests/support/fake-window-system.ts`)
that keeps its own apps, windows and Spaces and answers the way a real Mac
was seen to answer.

- `bun run test` runs the press rules as fast-check properties after every
  press, and checks the fake against the window snapshots in
  `tests/window-snapshots.json`.
- The parity suite runs the same cases on a real Mac. It opens, minimises,
  full-screens, hides and closes TextEdit documents and new Chrome windows on
  your screen, so it runs only when Nathan asks for it, never in `bun run test`
  or CI. It refuses to start while TextEdit has a document open, needs Chrome
  already running, and closes only the documents and Chrome windows it opened:

  ```bash
  HYPERFLOW_REAL_WINDOWS=1 bun test tests/window-system-parity.test.ts
  ```

  Add `HYPERFLOW_CAPTURE=1` to rewrite the window snapshots from what the Mac
  shows. While capturing, the checks against recorded snapshots are skipped,
  so a new case can be captured; the Mac is still compared with the fake.
- Model path replay compares where each press lands with the press model in
  `press-model/`. It runs on demand and needs Java and `tla2tools.jar`:

  ```bash
  TLA2TOOLS_JAR=<path to tla2tools.jar> bun run model-paths <paths.json>
  HYPERFLOW_MODEL_PATHS=<paths.json> bun test tests/model-paths.test.ts
  ```

### Why window cycling raises the rearmost window

The first version sent Option+N through System Events, which macOS maps to
"Move focus to next window" (`AppleSymbolicHotKeys` entry 27). From Raycast, with Caps Lock
as Control, Nathan's key chord is still down when the script runs, so macOS can
see Control+Option+N, which is not that key binding, and nothing moves. A hand test
showed the same: Option+N changed the window, Control+Option+N did not.

Raising a window with the Accessibility call `AXRaise` does not depend on
any held key. System Events lists an app's windows front to back, so raising the
last standard, non-minimised window brings it to the front and the next press
raises the one behind it. It needs no new dependency. An app with one window is
left alone, and an app with no standard window is a named failure, not a silent
success.

## Raycast

Raycast needs one script file per slot. This repository ships starter scripts in `raycast/hyperflow-*.sh` that run `bin/hyperflow slot focus <slot>`. Add that folder in Raycast Settings > Extensions > Script Commands and bind a key to each script. The slot-to-app map exists only in the config file.

## Adding a command

Declare it in `src/commands.ts` and add it to the `commands` list there.
`src/cli.ts` hands that list to the kernel, which parses input, routes, and
prints the result.

## The kernel

The kernel repository owns the kernel. `package.json` pins it to one kernel
commit, and an install places it under `node_modules/`. Do not edit it there:
change the kernel in the kernel repository.

A command gets an add-on's capability only when `installedAddons` in
`src/cli.ts` lists it. The add-ons ship under `agent-cli-kernel/addons/`.
