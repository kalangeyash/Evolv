#!/bin/sh
# Type-checks the app target (ios/EVOLVSync) without Xcode or an iPhone: the
# views compile against a macOS SDK together with EVOLVSyncKit, using the
# macOS stubs in App/Platform.swift for the few iOS-only APIs. A real iOS
# build still needs Xcode (ios/README.md).
#
# Some Command Line Tools SDKs declare SwiftUI's @State as a macro whose
# plugin ships only with Xcode; the script picks the newest installed SDK
# that compiles a @State probe. Override with EVOLV_TYPECHECK_SDK=/path/to.sdk.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

pick_sdk() {
  if [ -n "${EVOLV_TYPECHECK_SDK:-}" ]; then echo "$EVOLV_TYPECHECK_SDK"; return; fi
  printf 'import SwiftUI\nstruct P: View { @State var x = 0\n var body: some View { Text("\\(x)") } }\n' > "$TMP/probe.swift"
  for sdk in "$(xcrun --sdk macosx --show-sdk-path)" $(ls -d /Library/Developer/CommandLineTools/SDKs/MacOSX[0-9]*.sdk 2>/dev/null | sort -rV); do
    if xcrun swiftc -typecheck -sdk "$sdk" -target arm64-apple-macos14.0 "$TMP/probe.swift" >/dev/null 2>&1; then echo "$sdk"; return; fi
  done
  echo "No macOS SDK can type-check SwiftUI here; install Xcode." >&2
  exit 1
}

SDK="$(pick_sdk)"
echo "Using $(basename "$SDK")"
cd "$ROOT/EVOLVSyncKit"
SDKROOT="$SDK" swift build --product EVOLVSyncKit --scratch-path "$ROOT/EVOLVSyncKit/.build-typecheck" >/dev/null
BIN="$(SDKROOT="$SDK" swift build --scratch-path "$ROOT/EVOLVSyncKit/.build-typecheck" --show-bin-path)"
cd "$ROOT"
find EVOLVSync -name '*.swift' -print0 | xargs -0 xcrun swiftc -typecheck \
  -sdk "$SDK" -target arm64-apple-macos14.0 -swift-version 5 \
  -I "$BIN" -I "$BIN/Modules" -module-name EVOLVSync -parse-as-library
echo "EVOLVSync app target type-checks."
