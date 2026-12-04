#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title HyperFlow Slot 1
# @raycast.mode silent
# @raycast.packageName HyperFlow

slot=1
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd) || exit 1
state=${HYPERFLOW_STATE_HOME:-}
if [ -z "$state" ]; then
  case ${XDG_STATE_HOME:-} in
    /*) state=$XDG_STATE_HOME ;;
    *) state=$HOME/.local/state ;;
  esac
fi
socket=$state/nathanvale/hyperflow/app.socket
if [ -S "$socket" ]; then
  answer=$(printf '{"v":1,"request":"press","slot":"%s"}\n' "$slot" |
    /usr/bin/nc -U -w 1 "$socket" 2>/dev/null)
  case $answer in
    *'"ok":true'*)
      printf '%s\n' "$answer" | /usr/bin/sed -n 's/.*"line":"\([^"]*\)".*/\1/p'
      exit 0
      ;;
  esac
fi
exec "$root/bin/hyperflow" slot focus "$slot"
