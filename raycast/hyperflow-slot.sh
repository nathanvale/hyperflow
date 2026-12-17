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
    /*) config=$HYPERFLOW_CONFIG_HOME ;;
    *) exec "$cli" slot focus "$slot" ;;
  esac
else
  case ${XDG_CONFIG_HOME:-} in
    /*) config=$XDG_CONFIG_HOME ;;
    *) config=$HOME/.config ;;
  esac
fi
config=$config/nathanvale/hyperflow
case $config in
  *[\\\"[:cntrl:]]*) exec "$cli" slot focus "$slot" ;;
esac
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
  answer=$(printf '{"v":1,"request":"press","slot":"%s","config":"%s"}\n' "$slot" "$config" |
    /usr/bin/nc -U -w 1 "$socket" 2>/dev/null)
  ok=$(printf '%s\n' "$answer" | /usr/bin/plutil -extract ok raw -expect bool -o - - 2>/dev/null)
  if [ "$ok" = true ] &&
    line=$(printf '%s\n' "$answer" | /usr/bin/plutil -extract line raw -expect string -o - - 2>/dev/null); then
    printf '%s\n' "$line"
    exit 0
  fi
fi
exec "$cli" slot focus "$slot"
