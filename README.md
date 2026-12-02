# `hyperflow`

The keyboard app launcher, as a Bun command-line tool on the CLI kernel.

Source packet: `https://github.com/nathanvale/hyperflow`

```sh
bun install --frozen-lockfile
bun run start -- --help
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
| One app | yes | steps to its next window (Option+N through System Events) |
| Several apps | none of them | opens all, and ends on the first |
| Several apps | one of them | activates the next one, and wraps |
| Finder | any | makes sure a window exists; steps windows when already in front |

There is no remembered "current slot". The frontmost app is the truth, so the
old `/tmp/hyperflow-current-workspace.txt` is gone. Pressing Caps + 3 once opens
Chrome, and pressing it again and again steps through Chrome's windows.

`slot plan <slot>` shows the steps without running them. `slot list` shows the
slot map. `slot pending` lists presses that never finished.

## Config

The slot map is `$XDG_CONFIG_HOME/hyperflow/workspaces.json`, default
`~/.config/hyperflow/workspaces.json`. The file keeps its old shape, so the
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

## State

Runtime state lives in `$XDG_STATE_HOME/hyperflow` (default
`~/.local/state/hyperflow`). It is the kernel state add-on's journal: each press
is a transaction scoped to its slot. A press whose program hangs past its
5 second limit leaves an unfinished case in `slot pending`. The next press of
that slot supersedes it, because opening or cycling a window is safe to repeat.
A second press while the first still runs is refused as held.

## Press records

Each press writes a press record through the kernel diagnostics add-on. The
add-on owns the place and the format: one private file for each run, at
`$XDG_STATE_HOME/my-agent-dojo/hyperflow/diagnostics/<run id>.jsonl`, one JSON
line for each event, with the oldest files pruned when the folder is full.

| Event | Holds |
| --- | --- |
| `press.start` | the command and the slot |
| `press.program` | each program the press ran: `osascript` or `open`, its arguments, exit code, whether it timed out, duration in milliseconds, and stderr (first 1000 characters) |
| `press.plan` | the apps in the slot, the frontmost app and its front window read, the modifier keys held when the press ran, and the focus steps planned |
| `press.cycle` | for a window cycle: the app and front window before and after, whether the window changed, the modifiers held at the press and at the keystroke, and how long the cycle waited for them to be released |
| `press.result` | the cause code, the message and the whole duration |

A press that is killed mid-way keeps the lines it already wrote, so a hang
shows its last program with no `press.result`.

`hyperflow slot presses --last 10` shows the latest press records, newest
first, with the same fields.

Before it sends Option+N, a window cycle waits up to 1.5 seconds for any
modifier key (such as the Control that Caps Lock sends) to be released, because
macOS would otherwise see Control+Option+N instead of the shortcut. The record
shows what was held and how long it waited. The "after" window is read 350 ms
after the keystroke, because the window title lags the switch.

### Output

The kernel prints a success message, then its data as JSON, then a
`Diagnostics: <file>` trailer, all to stdout. A script runner that shows the
last output line would show `}` or the trailer. So `bin/hyperflow slot focus`,
without `--json`, prints only the human line on success, such as
`Slot 3: cycle-windows (Google Chrome).`, and on failure prints the record line
and then the cause line last, both to stderr, with the same exit code. Run
`bun run start -- slot focus 3`, or add `--json`, for the full kernel output.

Programs get a 3 second limit. When System Events does not answer in time, for
example while a permission prompt waits, the press is refused with
`DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE` and the message says
`no answer within N ms`. A step that exits non-zero fails with
`DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED` and the message carries the start of its
stderr, such as macOS refusing to send keystrokes. Neither holds the slot.

## Seams

```
cli.ts ── commands.ts ──┬─ slot-focus / slot-plan / slot-list / slot-pending
                        │
rules.ts (pure)         │   parse the slot map, pick the work-profile slug,
                        │   plan the steps for a press
slot-map-file.ts        │   config store: XDG folder, overlay, file read
app-controller.ts       │   app controller: frontmost app, one step at a time
program-runner.ts       │   runs osascript and open through the kernel's programs add-on
```

`planFocus` is a pure function from the slot's apps and the frontmost process
to a list of steps, so the press rules are tested without a Mac. The app
controller is the only code that knows about `open` and `osascript`.

### Why window cycling reuses the native shortcut

A press that finds its app already in front sends Option+N through System
Events. macOS maps that to "Move focus to next window" (symbolic hotkey 27,
remapped from Command+` to Option+N). That is the command the old script used,
it needs no new dependency, and it follows macOS's own window order, including
minimised windows. The Accessibility API route would need a native helper or a
new dependency to do the same job, and would re-implement macOS's window
ordering. Revisit it only if the native command stops being enough.

## Raycast

Raycast needs one script file per shortcut. The files in
`dotfiles/apps/raycast-script-commands/hyperflow-*.sh` are thin wrappers that run
`bin/hyperflow slot focus <slot>`. The slot-to-app map exists only in the config
file.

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
