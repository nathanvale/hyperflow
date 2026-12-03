#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title HyperFlow Slot 1
# @raycast.mode silent
# @raycast.packageName HyperFlow

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd) || exit 1
exec "$root/bin/hyperflow" slot focus 1
