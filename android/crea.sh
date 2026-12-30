#!/bin/sh
# Crea android/Streambox.apk senza Android Studio.
# Servono Java 17 o più recente e due pacchetti ufficiali dell'SDK Android già scompattati.
# Uso: BUILD_TOOLS=…/build-tools PLATFORM=…/platforms/android-36 android/crea.sh
set -eu
cd "$(dirname "$0")"
VERSION=1
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

# La chiave firma gli aggiornamenti: se si perde, l'app va tolta dal telefono e installata da capo. Non va in git.
[ -f chiave.jks ] || keytool -genkeypair -keystore chiave.jks -storepass streambox -alias streambox -keyalg RSA -keysize 3072 -validity 12000 -dname 'CN=Streambox' 2>/dev/null

"$BUILD_TOOLS/aapt2" compile --dir res -o "$OUT/res.zip"
"$BUILD_TOOLS/aapt2" link -o "$OUT/base.apk" -I "$PLATFORM/android.jar" --manifest AndroidManifest.xml --java "$OUT/gen" \
  --min-sdk-version 26 --target-sdk-version 34 --version-code "$VERSION" --version-name "$VERSION" "$OUT/res.zip"
javac -nowarn --release 11 -encoding UTF-8 -classpath "$PLATFORM/android.jar" -d "$OUT/classi" $(find java "$OUT/gen" -name '*.java')
"$BUILD_TOOLS/d8" --release --min-api 26 --lib "$PLATFORM/android.jar" --output "$OUT" $(find "$OUT/classi" -name '*.class')
(cd "$OUT" && jar -uf0 base.apk classes.dex 2>/dev/null || zip -qj0 base.apk classes.dex)
"$BUILD_TOOLS/zipalign" -f -p 4 "$OUT/base.apk" "$OUT/allineato.apk"
"$BUILD_TOOLS/apksigner" sign --ks chiave.jks --ks-pass pass:streambox --out Streambox.apk "$OUT/allineato.apk"
rm -f Streambox.apk.idsig
"$BUILD_TOOLS/apksigner" verify Streambox.apk && ls -l Streambox.apk
