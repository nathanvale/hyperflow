#!/bin/sh
set -eu
set -o pipefail
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ -n "${HYPERFLOW_SIGNING_IDENTITY+set}" ] && [ -z "$HYPERFLOW_SIGNING_IDENTITY" ]; then
  echo "HYPERFLOW_SIGNING_IDENTITY is empty. Repair: set it to a signing identity, or unset it to sign ad hoc." >&2
  exit 2
fi
identity=${HYPERFLOW_SIGNING_IDENTITY:--}
output=${1:-$here/build}
built="$output/derived/Build/Products/Release/HyperFlow.app"
app="$output/HyperFlow.app"
mise exec -- xcodegen generate --quiet --spec "$here/project.yml" --project "$here"
xcodebuild -project "$here/HyperFlow.xcodeproj" -scheme HyperFlow -configuration Release \
  -destination "platform=macOS,arch=arm64" -derivedDataPath "$output/derived" build | mise exec -- xcbeautify --quiet
rm -rf "$app"
cp -R "$built" "$app"
if [ "$identity" = "-" ]; then
  timestamp="--timestamp=none"
else
  timestamp="--timestamp"
fi
codesign --force --options runtime "$timestamp" \
  --entitlements "$here/AppShell/HyperFlow.entitlements" \
  --sign "$identity" "$app"
codesign --verify --strict "$app"
echo "Built $app, signed by ${identity}."
