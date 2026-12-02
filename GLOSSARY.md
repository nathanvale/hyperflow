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
The app that receives the keyboard right now. A press reads it to decide what to do; HyperFlow keeps no record of the last slot.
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

**Chrome profile**:
A Google Chrome profile, with its own windows, named at the end of each of its window titles.
_Avoid_: Chrome account, Chrome user

**Profile cycle**:
A window cycle for a slot that opts in with `profiles`, which visits every open window of the current Chrome profile, then moves to the next profile, opening a window for a profile that has none. It is a kind of window cycle.
_Avoid_: profile switch

**Profile launch**:
A press on the Chrome profile slot after Chrome was quit, which starts Chrome and brings a window in the last profile to the front. See also profile cycle.
_Avoid_: cold start

**Last profile**:
The Chrome profile a press of the profile slot last landed on, kept in the slot's state so it survives Chrome quitting.

**Press line**:
The one human line a press prints last, naming the slot, the app and the window it brought to the front. See also press record.
_Avoid_: toast, banner

### Roles in the code

**App controller**:
The part of HyperFlow that reads the frontmost app and carries out one focus step on the machine.
_Avoid_: window manager
