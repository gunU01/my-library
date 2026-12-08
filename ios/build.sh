#!/bin/sh
# Builds the iPhone app from the web files listed in sw.js and installs it on a connected device.
# Usage: DEVELOPMENT_TEAM=XXXXXXXXXX ios/build.sh <device name or id>
set -eu
cd "$(dirname "$0")"
mkdir -p build/www build/Assets.xcassets/AppIcon.appiconset
for f in $(sed -n "/^const FILES/,/];/p" ../sw.js | grep -o "'[^']*'" | tr -d "'" | grep -v '^./$'); do
  mkdir -p "build/www/$(dirname "$f")" && cp "../$f" "build/www/$f"
done
sips -z 1024 1024 ../icon-512.png --out build/Assets.xcassets/AppIcon.appiconset/icon.png >/dev/null
printf '%s' '{"images":[{"filename":"icon.png","idiom":"universal","platform":"ios","size":"1024x1024"}],"info":{"author":"xcode","version":1}}' \
  > build/Assets.xcassets/AppIcon.appiconset/Contents.json
xcodebuild -quiet -project MyLibrary.xcodeproj -target MyLibrary -sdk iphoneos -allowProvisioningUpdates \
  DEVELOPMENT_TEAM="$DEVELOPMENT_TEAM" SYMROOT="$PWD/build/out" build
xcrun devicectl device install app --device "$1" build/out/Debug-iphoneos/MyLibrary.app
