# HyperFlow

The keyboard app launcher. A key press names a slot, and HyperFlow brings that slot's app forward or steps through its windows.

## Language

### Slots

**HyperFlow**:
The keyboard app launcher that turns one key press into one slot press.
_Avoid_: workspace switcher

**Slot**:
A named key position, such as `3` or `H3`, that holds one app or a list of apps. A slot is part of the slot map.
_Avoid_: workspace (the slot map file keeps that word for compatibility), shortcut, hotkey

**Slot map**:
The user-edited record of every slot and its apps. It holds many slots; see also work profile.
_Avoid_: workspaces file, launcher config

**Work profile**:
A machine setting that says which overlay replaces the slot map on this machine. Scope: the setting is owned by the dotfiles shell setup; HyperFlow only reads it.
_Avoid_: work mode

**Overlay**:
A slot map for one work profile. An overlay is a kind of slot map, and it replaces the base slot map whole rather than adding to it.
_Avoid_: override, patch

**Process name**:
The name macOS reports for a running app when it differs from the name used to open it, such as `Code` for Visual Studio Code. See also frontmost app.

### Presses

**Press**:
One run of a slot, usually from one key press. A press brings the slot's app forward, or, when that app is already in front, steps through its windows.
_Avoid_: invocation, trigger

**Frontmost app**:
The app that receives the keyboard right now. A press reads it to decide what to do; HyperFlow keeps no record of the last slot. On macOS, a full-screen Chrome window reports an empty window title and subrole `AXUnknown` to the frontmost read, while Chrome's own window read still returns its full title.
_Avoid_: current workspace, active app

**Focus plan**:
The ordered focus steps one press will run, worked out from the slot's apps and the frontmost app.
_Avoid_: workflow

**Focus step**:
One action in a focus plan: bring an app forward, restore a Finder window, or cycle to the next window. A focus step is part of a focus plan.
_Avoid_: action, task

**Window cycle**:
One move to the next window of the frontmost app, made by raising that app's rearmost standard window. It is a kind of focus step. Scope: it moves between windows of one app, never between apps, and it ignores minimised windows and windows that are not standard.
_Avoid_: window switch, window rotation

**Unfinished press**:
A press whose program was never confirmed to have stopped. The next press of the same slot supersedes it, because bringing an app forward or cycling a window is safe to repeat.
_Avoid_: stuck press

**Press record**:
The diagnostic file one press writes, one line for each event from the start of the press to its result, including each program the press ran with its exit code, stderr and time.
_Avoid_: log, trace

**Press usage**:
The private, title-free summary record written after each `slot focus` press under HyperFlow's state folder (`src/press/press-usage.ts`, `src/press/rules.ts`), one append-only JSONL file per UTC day (mode `0600` in a `0700` folder). Each line holds time, slot, plan kind, duration, and cause code (never window titles, app content, or tab names); `slot stats` derives the gap and previous slot by sorting records by time and deletes whole day files older than 30 days.
_Avoid_: telemetry, analytics

**Plan kind**:
The category of a press's focus plan (`go`, `cycle`, `keep`, `profile`, or `unplanned` when a press ends before planning), mapped from its focus steps in `src/press/rules.ts`.
_Avoid_: press mode, action type

**Slot stats**:
The read-only command (`hyperflow slot stats`, in `src/commands/slot-stats.ts`) that reports per-slot and per-plan-kind press counts, median and p90 duration, same-slot repeat rate within 3 s, leave-for-other-slot rate within 2 s, and non-success counts, or compares two periods with `--before` and `--after`.
_Avoid_: usage report, metrics dump

**Chrome profile**:
A Google Chrome profile, with its own windows, named at the end of each of its window titles.
_Avoid_: Chrome account, Chrome user

**Profile cycle**:
A window cycle for a slot that opts in with a grouping provider (or `profiles`), which visits every open window of the current group or Chrome profile, then moves to the next, opening a window for one that has none. It is a kind of window cycle.
_Avoid_: profile switch

**Profile launch**:
A press on the Chrome profile slot after Chrome was quit, which starts Chrome and brings a window in the last profile to the front. See also profile cycle.
_Avoid_: cold start

**Showing window**:
A window that is open and not minimised, on any Space. A profile cycle visits every showing window of a profile before it moves on.
_Avoid_: visible window (a window on another Space is showing but not visible)

**Cycle memory**:
What a slot keeps between presses: the window a press last landed on and when. A press steps to another window, or another profile, only from that window; any other front window of the app, such as one you clicked, becomes that window instead and stays in front. Coming back from another app lands on the profile and window you left (`ComesBackToYourLastProfile` and the return branch of `BringsYouBackToTheWindowYouLeft`), except when an unseen move between presses involved a full-screen Chrome window, because HyperFlow runs only on a press and Chrome drops off-Space full-screen windows in its window order; the next press also drops any remembered full-screen window while keeping profiles with normal windows. A later native watcher will close that gap. A profile cycle also keeps the profile it is in, the windows it has visited there, and the profile of each window it has seen. It lives in the slot's state and restarts when the app leaves the front, never on a timer.
_Avoid_: press count

**Window number**:
The number macOS gives a window for its whole life, read from the system window list and matched to an app's window by process id, frame and front-to-back order. Cycle memory knows a window by it. See also cycle memory.
_Avoid_: window id (Chrome's own window id is a different number)

**Last profile**:
The Chrome profile you last used, whether a press landed on its window or you opened or brought forward one yourself. Chrome reopens in it after quitting; when Chrome opens its profile picker instead, the profile a press last landed on, kept in the slot's state, stands in for it.

**Slot lock**:
The lock a press of one slot holds while it runs, so two presses of the same slot never overlap. It is the state add-on's key lock file for that slot, a file in the `coordination` folder under HyperFlow's state folder named from a hash of the slot. The HyperFlow app takes the same file without waiting and answers `not-served` when another press holds it, so the Raycast script runs the CLI, which treats the held slot as it does any second press.
_Avoid_: mutex, press lock

**Press line**:
The one human line a press prints last, naming the slot, the app and the window it brought to the front. See also press record.
_Avoid_: toast, banner

### Roles in the code

**Window system**:
Everything HyperFlow asks of macOS during a press: read the frontmost app, carry out a focus step, and read, raise, restore or open Chrome windows. Every press talks to the machine through it and nothing else. Its kinds are the real, fake and native window systems; the Swift press rules have a window system port of their own, which the native window system serves.
_Avoid_: window manager, app controller

**Grouping provider**:
A per-app interface that groups an app's windows by account, declaring which of four operations it supports: listing its groups, telling which group a window belongs to, raising a window in a group, and opening a window in a group. Scope: one provider serves one app and is chosen per slot in the slot map; the Chrome provider wraps Chrome profile behaviour. See also Chrome profile, profile cycle, slot map.
_Avoid_: account adapter, profile plugin

**Real window system**:
The window system that runs `osascript` and `open` on a Mac. It is a kind of window system.

**HyperFlow app**:
The signed Mac app in `/Applications` that holds the Accessibility permission and runs a press itself with the Swift press rules. It needs no Bun and no CLI. In T01 it serves only the activation of a running one-app slot; a grouped slot, a Google Chrome slot, an app with a process name of its own, a press that names another config folder, a held slot lock or any other press answers `not-served`, and the Raycast script then runs the CLI. It is part of HyperFlow. It starts at login with no Dock icon, as Apple's login item (`SMAppService.mainApp`). Planned: the Chrome Automation permission (T09). Lives in `app/`.
_Avoid_: daemon, Swift app

**Native window system**:
The window system inside the HyperFlow app, reading and moving windows through Accessibility instead of `osascript`. Planned: Chrome through Apple Events (T09). It is a kind of window system. See also real window system. Lives in `app/Sources/NativeWindowSystem/`.
_Avoid_: Swift adapter, native adapter, bridge

**Accessibility worker**:
The one thread the HyperFlow app keeps for each running app with the regular activation policy, through which every Accessibility call to that app goes. It is part of the native window system. Each app has its own worker, but in T01 the app socket answers requests one at a time in one loop, so a stalled Accessibility job still delays every later request until its calls reach the messaging timeout. Planned: a frozen app that delays no other press (AC-08, T06).
_Avoid_: AX thread, observer thread

**App socket**:
The private local connection into the HyperFlow app, `app.socket` in HyperFlow's state folder (folder `0700`, socket `0600`): one request line and one answer line, open only to Nathan's own user. It answers `hello`, press requests and `accessibility` always, and never a window's title. It does not serve `perform` yet; T07 brings `perform` in app test mode only. It is part of the HyperFlow app. Scope: the socket file only; "port" never names it.
_Avoid_: IPC channel, pipe

**Press request**:
The one line a Raycast script command or the CLI sends over the app socket to ask the HyperFlow app to press a slot. Not the press line, which is what a press prints last. See also press line.
_Avoid_: press command

**App test mode**:
The HyperFlow app launched with `HYPERFLOW_APP_TEST=1`, which the `accessibility` answer names. T07 adds `perform` on the app socket in this mode, so the parity suite can check focus steps one by one, and press usage lines that name the mode; the app writes no press usage line yet.
_Avoid_: debug mode

**Fake window system**:
A window system for tests that keeps its own apps, windows and Spaces, and answers the way macOS was seen to answer. It is a kind of window system.
_Avoid_: mock, stub

**Parity suite**:
One set of test cases that runs against the fake window system in every test run and against the real window system on demand on a Mac, and expects both to answer the same.
_Avoid_: contract test (the kernel glossary already uses "contract")

**Window snapshot**:
What one parity suite case saw on a real Mac, with window titles and profile names redacted, kept in `tests/window-snapshots.json`. The fake window system must answer each case as its window snapshot says.
_Avoid_: recording, fixture

**Press snapshot**:
The single combined reading a press takes from the window system (`src/window-system/press-snapshot.ts`): the frontmost app, its front window, and, when Google Chrome is in the slot, Chrome's running state and window list. Parsed once from JSON into a readonly tagged union.

**Milliseconds**:
A non-negative integer duration in milliseconds, branded at the trust boundary (`src/window-system/rules.ts`) for program time limits, elapsed times, and press gaps.

**Epoch milliseconds**:
A non-negative integer timestamp in milliseconds since the Unix epoch, branded at the trust boundary (`src/press/rules.ts`) for press usage timestamps and stats windows.

**Clock**:
The injected time source (`() => number`) defined in `src/window-system/rules.ts` and passed to `src/window-system/program-runner.ts` and `src/commands/slot-focus.ts` so durations and timestamps are measured without reading `Date.now()` directly.

**Press rule**:
One promise a press keeps whatever came before it, such as "a one-window profile moves on". The press model states each press rule, and property tests check each one after every press against the fake window system.

**Press model**:
The TLA+ model of presses and of what a person does between them, in `press-model/`. TLC checks every press rule on every state it reaches.

**Model path**:
One run through the press model, exported from TLC, that tests replay against the fake window system to compare where each press lands.

**Shared**:
Code in `src/shared/` holding the press record and cycle memory, because more than one subject imports them and a subject may not import another subject. It may import only rules.

**Storage**:
The XDG base-directory folders where HyperFlow keeps its config and state under the `nathanvale` namespace, resolved in one place (`src/storage/rules.ts`). New folders are created with mode `0700` and files with mode `0600`. Press records stay at the kernel-fixed `diagnostics` folder under the `my-agent-dojo` state namespace. See also legacy path.

**Legacy path**:
An older pre-namespace folder (`hyperflow` under config or state) that HyperFlow still reads as a fallback without moving or deleting existing files, recording a `storage.legacy-path` diagnostic. For slot maps, the legacy config folder is read only when the new config folder has neither `workspaces.json` nor the selected `workspaces.<name>.json`; for cycle state, the legacy file is read when the file is missing at the new path. Press records are not a legacy path: the kernel diagnostics add-on fixes their folder.

**Storage setting**:
An environment variable (`HYPERFLOW_CONFIG_HOME` or `HYPERFLOW_STATE_HOME`) holding an absolute base path that overrides the XDG base in `src/storage/rules.ts`. Relative or empty values are refused with `DOMAIN_HYPERFLOW_STORAGE_INVALID`. When the kernel's own storage-root setting lands, HyperFlow will switch to it without moving files.

**Setup**:
The idempotent command (`hyperflow setup`, in `src/commands/setup.ts`) that resolves storage, creates missing private folders (`0700`), writes a starter slot map when none exists at the new or legacy path, checks Accessibility permission, prints the Raycast scripts steps, and ends with the storage folder listing.

**Starter slot map**:
The small, valid `workspaces.json` written by `hyperflow setup` when no slot map exists at the new or legacy path. It includes a Google Chrome slot with Chrome profile grouping disabled by default, and neighbouring docs explain how to opt in with `"grouping": "chrome-profiles"`.

**Accessibility permission**:
The macOS Privacy & Security permission that allows the HyperFlow app, or the CLI's launcher on fallback, to read and control other apps' windows, checked read-only (`AXIsProcessTrusted`), never from `tcc.db`. It is granted, denied, trusted but blind (granted while reads still fail) or unknown until the app relaunches. See also Automation permission.

**Automation permission**:
The macOS Privacy & Security permission that lets the HyperFlow app send Apple Events to Google Chrome. Read before any Chrome event: granted, denied, not yet asked, or Chrome not running. See also Accessibility permission.
_Avoid_: Apple Events permission, scripting permission

**Permission alert**:
The one alert the HyperFlow app shows for a missing permission, naming the single repair: allow it in its Privacy & Security pane, or quit and reopen the app. The app activates itself first, and offers each repair at most once while it runs. See also Accessibility permission.
_Avoid_: popup, nag, dialog

**Raycast scripts**:
The folder of thin shell wrappers (`raycast/`) that Raycast binds to hotkeys. The slot script (`raycast/hyperflow-slot.sh`) sends its press request to the app socket with `nc -U -w 1`, and runs `bin/hyperflow slot focus <slot>` when the socket is missing, silent or answers an error. The Chrome script (`raycast/hyperflow-chrome.sh`) calls the CLI directly.
