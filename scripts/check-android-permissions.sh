#!/usr/bin/env bash
# The release manifest of the Android app may request only the permissions on this list (every other
# permission, including background location, fails). Run after:
#   cd mobile && npx expo prebuild --platform android --no-install
#   cd android && ./gradlew app:processReleaseMainManifest
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MANIFEST="${1:-$ROOT/mobile/android/app/build/intermediates/merged_manifest/release/processReleaseMainManifest/AndroidManifest.xml}"
[ -f "$MANIFEST" ] || { echo "no merged release manifest at $MANIFEST (run processReleaseMainManifest first)" >&2; exit 2; }
ALLOWED=(
  android.permission.INTERNET                # the API
  android.permission.ACCESS_NETWORK_STATE    # push and networking libraries
  android.permission.ACCESS_COARSE_LOCATION  # attendance check-in position (foreground only)
  android.permission.ACCESS_FINE_LOCATION
  android.permission.POST_NOTIFICATIONS      # push notifications (Android 13+)
  android.permission.WAKE_LOCK               # handling a push message
  com.google.android.c2dm.permission.RECEIVE # Firebase Cloud Messaging delivery
)
OWN="DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"  # AndroidX, signature level, own package only
# Parse the XML (attributes may span lines; ``uses-permission-sdk-23`` and similar variants count).
names="$(python3 - "$MANIFEST" <<'PY'
import sys
import xml.etree.ElementTree as ET

ANDROID = "{http://schemas.android.com/apk/res/android}"
TOOLS = "{http://schemas.android.com/tools}"
found = set()
for element in ET.parse(sys.argv[1]).getroot().iter():
    if not element.tag.startswith("uses-permission"):
        continue
    if element.get(TOOLS + "node") == "remove":
        continue
    name = element.get(ANDROID + "name")
    if not name:
        sys.exit("a uses-permission element without a name")
    found.add(name)
if not found:
    sys.exit("no permissions found: is this a merged manifest?")
print("\n".join(sorted(found)))
PY
)" || { echo "could not read the manifest" >&2; exit 2; }
status=0
while IFS= read -r name; do
  case "$name" in *"$OWN") continue ;; esac
  ok=0
  for allowed in "${ALLOWED[@]}"; do
    [ "$name" = "${allowed%% *}" ] && ok=1
  done
  if [ "$ok" = 0 ]; then echo "not allowed: $name" >&2; status=1; fi
done <<< "$names"
[ "$status" = 0 ] && echo "release manifest permissions are on the allowlist"
exit "$status"
