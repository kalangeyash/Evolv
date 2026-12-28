#!/bin/sh
# Native UI tests of the 3D demonstrations in the iOS Simulator (iOS 18+).
#
# Everything is local: the app is built under its own bundle identifier
# against the LOCAL Supabase (pnpm db:start) and a local website
# (pnpm build && node scripts/serve-out.mjs), with a throw-away account.
# The Config/*.xcconfig values are overridden, so no real project is reached.
#
#   ios/scripts/ui-tests.sh [Debug|Release] [-only-testing:EVOLVUITests/Exercise3DTests/testName ...]
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
CONFIG=Debug
case "${1:-}" in Debug|Release) CONFIG="$1"; shift;; esac
[ "$(xcode-select -p)" = /Library/Developer/CommandLineTools ] && export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
OUT="${EVOLV_UITEST_DIR:-${TMPDIR:-/tmp}/evolv-uitests}"
SITE="${EVOLV_UITEST_SITE:-http://127.0.0.1:4173/Evolv/}"
APP=io.evolv.uitest.app
mkdir -p "$OUT"

eval "$(pnpm exec supabase status -o env 2>/dev/null | grep -E '^(API_URL|PUBLISHABLE_KEY|SECRET_KEY)=')"
[ -n "${API_URL:-}" ] || { echo "Start the local Supabase first: pnpm db:start" >&2; exit 1; }
curl -sfo /dev/null "$SITE" || { echo "Serve the website first: pnpm build && node scripts/serve-out.mjs" >&2; exit 1; }

DEVICE="${EVOLV_UITEST_DEVICE:-}"
if [ -z "$DEVICE" ]; then
  DEVICE="$(xcrun simctl list devices | sed -n 's/^ *EVOLV UI tests (\([0-9A-F-]*\)).*/\1/p' | head -1)"
  [ -n "$DEVICE" ] || DEVICE="$(xcrun simctl create 'EVOLV UI tests' 'iPhone 17')"
fi
xcrun simctl bootstatus "$DEVICE" -b >/dev/null

xcodebuild -quiet -project ios/EVOLVSync.xcodeproj -scheme EVOLVSync -configuration "$CONFIG" -destination "id=$DEVICE" \
  -derivedDataPath "$OUT/app" EVOLV_BUNDLE_ID=$APP EVOLV_SUPABASE_URL="$API_URL" \
  EVOLV_SUPABASE_PUBLISHABLE_KEY="$PUBLISHABLE_KEY" EVOLV_WEBSITE_URL="$SITE" build
# A clean copy every time: only this script uses this bundle identifier.
xcrun simctl uninstall "$DEVICE" $APP
xcrun simctl install "$DEVICE" "$OUT/app/Build/Products/$CONFIG-iphonesimulator/EVOLVSync.app"

EMAIL="ios-$(date +%s)@example.test"
PASSWORD="Ios-$(uuidgen | cut -c1-8)-7"
curl -sf -o /dev/null "$API_URL/auth/v1/admin/users" -H "apikey: $SECRET_KEY" -H "Authorization: Bearer $SECRET_KEY" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"email_confirm\":true}"

rm -rf "$OUT/result.xcresult"
TEST_RUNNER_EVOLV_EMAIL="$EMAIL" TEST_RUNNER_EVOLV_PASSWORD="$PASSWORD" TEST_RUNNER_EVOLV_APP=$APP \
  xcodebuild test -project ios/EVOLVUITests/EVOLVUITests.xcodeproj -scheme EVOLVUITests -destination "id=$DEVICE" \
  -derivedDataPath "$OUT/tests" -resultBundlePath "$OUT/result.xcresult" "$@" > "$OUT/test.log" 2>&1 && OK=0 || OK=$?
grep -E "Test Case.*(passed|failed)|error:|Executed" "$OUT/test.log" | sort -u || tail -20 "$OUT/test.log"
echo "Screenshots: xcrun xcresulttool export attachments --path $OUT/result.xcresult --output-path <folder>"
exit $OK
