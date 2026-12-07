#!/bin/sh
# Builds android/out/my-library.apk from the web files listed in sw.js, signed with the local debug key.
set -eu
cd "$(dirname "$0")"
SDK=${ANDROID_HOME:-$HOME/Library/Android/sdk}
TOOLS=$SDK/build-tools/36.0.0
JAR=$SDK/platforms/android-35/android.jar
export JAVA_HOME=${JAVA_HOME:-$(/usr/libexec/java_home -v 17)}
PATH=$JAVA_HOME/bin:$PATH
rm -rf out && mkdir -p out/assets out/classes out/dex
for f in sw.js $(sed -n "/^const FILES/,/];/p" ../sw.js | grep -o "'[^']*'" | tr -d "'" | grep -v '^./$'); do
  mkdir -p "out/assets/$(dirname "$f")" && cp "../$f" "out/assets/$f"
done
"$TOOLS/aapt2" compile --dir res -o out/res.zip
"$TOOLS/aapt2" link -I "$JAR" --manifest AndroidManifest.xml -A out/assets -o out/base.apk out/res.zip
javac -nowarn --release 11 -classpath "$JAR" -d out/classes src/app/mylibrary/*.java
"$TOOLS/d8" --lib "$JAR" --min-api 29 --output out/dex $(find out/classes -name '*.class')
(cd out/dex && zip -q ../base.apk classes.dex)
"$TOOLS/zipalign" -f 4 out/base.apk out/aligned.apk
"$TOOLS/apksigner" sign --ks "$HOME/.android/debug.keystore" --ks-pass pass:android --out out/my-library.apk out/aligned.apk
echo "$PWD/out/my-library.apk"
