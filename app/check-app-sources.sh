#!/bin/sh
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
sources="$here/Sources"
shell="$here/AppShell"
refused=0
for folder in "$sources" "$shell"; do
  if [ ! -r "$folder" ] || [ -z "$(find "$folder" -name '*.swift' -print -quit)" ]; then
    echo "No readable Swift sources in $folder, so the gate cannot check them." >&2
    echo "Repair: run the gate from a checkout that holds app/Sources and app/AppShell with their Swift files, then run bun run check:swift again." >&2
    exit 2
  fi
done

search() {
  hits=$(grep -rnE -- "$1" "$sources" "$shell")
  status=$?
  if [ "$status" -gt 1 ]; then
    echo "grep failed with status $status while searching for $1, so the gate cannot check the sources." >&2
    echo "Repair: make every file under app/Sources and app/AppShell readable, then run bun run check:swift again." >&2
    exit 2
  fi
}

only_in() {
  search "$1"
  hits=$(printf '%s\n' "$hits" | awk -v allowed="$sources/$2/" 'NF && index($0, allowed) != 1')
  if [ -n "$hits" ]; then
    printf '%s belongs only in Sources/%s:\n%s\n' "$3" "$2" "$hits"
    refused=1
  fi
}

never() {
  search "$1"
  if [ -n "${3:-}" ]; then
    hits=$(printf '%s\n' "$hits" | FORBIDDEN="$1" EXEMPT="$3" awk '
      {
        rest = $0
        kept = ""
        while (match(rest, ENVIRON["EXEMPT"])) {
          kept = kept substr(rest, 1, RSTART - 1) " "
          rest = substr(rest, RSTART + RLENGTH)
        }
        if ((kept rest) ~ ENVIRON["FORBIDDEN"]) print
      }')
  fi
  if [ -n "$hits" ]; then
    printf '%s is refused in the app:\n%s\n' "$2" "$hits"
    refused=1
  fi
}

only_in '\bAX(UIElement|Observer)[A-Za-z]*\(' NativeWindowSystem "An Accessibility call"
only_in 'AXIsProcessTrusted' HyperFlowApp "The Accessibility trust read"
only_in '_AXUIElementGetWindow' WindowNumber "The private window number call"
only_in 'NSAppleEventDescriptor|AEDeterminePermissionToAutomateTarget|AESendMessage' \
  NativeWindowSystem/Chrome "An Apple Event"
never '\bProcess(\(|\.run\()' "Starting a process"
never '\bNSTask\b' "Starting a process"
never 'posix_spawn' "Starting a process"
never '(^|[^.A-Za-z0-9_]|[A-Za-z0-9_]\.)(system|popen)\(' "Starting a process" \
  '(^|[^A-Za-z0-9_])case +(system|popen)\('
never '\bexecv' "Starting a process"
never '\bNSAppleScript\b' "An AppleScript"
never 'repeats: *true|scheduledTimer|makeTimerSource' "A repeating timer"
never 'DispatchSemaphore' "DispatchSemaphore"
never 'Thread\.sleep' "Thread.sleep"
never 'import Testing' "Swift Testing outside the test target"

if [ "$refused" -ne 0 ]; then
  echo "Repair: move each call to the folder named above, or remove it."
  exit 1
fi
echo "Every guarded call is where it belongs."
