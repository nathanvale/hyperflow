#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title HyperFlow Slot 1
# @raycast.mode silent
# @raycast.packageName HyperFlow

slot=1
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd) || exit 1
cli="$root/bin/hyperflow"
if [ -n "${HYPERFLOW_CONFIG_HOME+set}" ]; then
  case $HYPERFLOW_CONFIG_HOME in
    /*) ;;
    *) exec "$cli" slot focus "$slot" ;;
  esac
fi
if [ -n "${HYPERFLOW_STATE_HOME+set}" ]; then
  case $HYPERFLOW_STATE_HOME in
    /*) state=$HYPERFLOW_STATE_HOME ;;
    *) exec "$cli" slot focus "$slot" ;;
  esac
else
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
exec "$cli" slot focus "$slot"
