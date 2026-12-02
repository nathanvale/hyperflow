# Repository glossary

This file owns this repository's domain words.
Follow [the glossary map](GLOSSARY-MAP.md) for context glossaries.

## Language

Add terms as `**Term**:` followed by their meaning.
Use `_Avoid_:` for words a name must refuse.

### Domain words

**Slot**:
A key on the keyboard launcher, such as `3` or `H3`, that names one app or a list of apps.
_Avoid_: workspace (the slot map file keeps that word for compatibility).

**Slot map**:
The JSON file in the XDG config folder that says which apps each slot holds, with its optional work-profile overlay.

**Focus plan**:
The ordered steps one press of a slot will run: activate an app, restore a Finder window, or step to the next window.

**App controller**:
The adapter that reads the frontmost app and performs one step of a focus plan through macOS.

**Process name**:
The name System Events reports for an app when it differs from the name used to open it.

## Words that need a qualifier
