#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:-$HOME/Android/Sdk}"
bt="$sdk/build-tools/36.0.0"
jar="$sdk/platforms/android-36/android.jar"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
mkdir "$out/classes"
"$bt/aapt2" compile --dir res -o "$out/res.zip"
"$bt/aapt2" link -I "$jar" --manifest AndroidManifest.xml --java "$out" -o "$out/base.apk" "$out/res.zip"
javac -J-Xmx160m --release 8 -cp "$jar" -d "$out/classes" src/*.java "$out/by/bru/pairs/unofficial/R.java"
"$bt/d8" --min-api 26 --lib "$jar" --output "$out" "$out"/classes/by/bru/pairs/unofficial/*.class
(cd "$out" && python3 -c "from zipfile import ZipFile; ZipFile('base.apk','a').write('classes.dex')")
"$bt/zipalign" -f 4 "$out/base.apk" "$out/aligned.apk"
key="${XDG_DATA_HOME:-$HOME/.local/share}/rasp-widget/debug.keystore"
mkdir -p "$(dirname "$key")"
if [[ ! -f "$key" ]]; then
  (umask 077; keytool -genkeypair -keystore "$key" -storepass android -alias debug -keypass android -keyalg RSA -validity 3650 -dname "CN=Android Debug")
fi
"$bt/apksigner" sign --ks "$key" --ks-pass pass:android --out "$PWD/pairs-debug.apk" "$out/aligned.apk"
"$bt/apksigner" verify --verbose pairs-debug.apk
