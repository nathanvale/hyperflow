#!/bin/sh
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
code="$here/Sources $here/AppShell"
refused=0
for folder in $code; do
  if [ ! -r "$folder" ] || [ -z "$(find "$folder" -name '*.swift' -print -quit)" ]; then
    echo "No readable Swift sources in $folder, so the gate cannot check them." >&2
    exit 2
  fi
done

only_in() {
  hits=$(grep -rnE "$1" $code | grep -v "^$here/Sources/$2/")
  if [ -n "$hits" ]; then
    printf '%s belongs only in Sources/%s:\n%s\n' "$3" "$2" "$hits"
    refused=1
  fi
}

never() {
  hits=$(grep -rnE "$1" $code)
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
never '\bProcess\(' "Starting a process"
never 'posix_spawn' "Starting a process"
never 'repeats: *true|scheduledTimer|makeTimerSource' "A repeating timer"
never 'DispatchSemaphore' "DispatchSemaphore"
never 'Thread\.sleep' "Thread.sleep"
never 'import Testing' "Swift Testing outside the test target"

if [ "$refused" -ne 0 ]; then
  echo "Repair: move each call to the folder named above, or remove it."
  exit 1
fi
echo "Every guarded call is where it belongs."
