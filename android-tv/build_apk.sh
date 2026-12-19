#!/usr/bin/env bash
set -euo pipefail

# ============================================================================
# NovaNAS TV APK Builder (Zero-Gradle, Official Android SDK build-tools 34)
# Outputs signed & zipaligned APK at: novanas/android-tv/dist/NovaNAS-TV.apk
# ============================================================================

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TOOL_DIR="${ANDROID_TOOLCHAIN_DIR:-$HOME/.local/share/android-toolchain}"
JAVA_HOME="${JAVA_HOME:-$TOOL_DIR/jdk/current}"
ANDROID_HOME="${ANDROID_HOME:-$TOOL_DIR/sdk}"
BUILD_TOOLS="$ANDROID_HOME/build-tools/34.0.0"
PLATFORM_JAR="$ANDROID_HOME/platforms/android-34/android.jar"

export PATH="$JAVA_HOME/bin:$BUILD_TOOLS:$PATH"

for bin in javac keytool aapt2 d8 zipalign apksigner; do
  command -v "$bin" >/dev/null 2>&1 || { echo "[ERR] Missing build tool: $bin"; exit 1; }
done
[ -f "$PLATFORM_JAR" ] || { echo "[ERR] Missing $PLATFORM_JAR"; exit 1; }

BUILD_DIR="$SCRIPT_DIR/build"
DIST_DIR="$SCRIPT_DIR/dist"
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/res_compiled" "$BUILD_DIR/gen" "$BUILD_DIR/classes" "$BUILD_DIR/dex" "$DIST_DIR"

echo "[1/6] Compiling Android resources (aapt2)..."
aapt2 compile --dir "$SCRIPT_DIR/res" -o "$BUILD_DIR/res_compiled/resources.zip"

echo "[2/6] Linking resources & generating R.java..."
aapt2 link \
  -I "$PLATFORM_JAR" \
  --manifest "$SCRIPT_DIR/AndroidManifest.xml" \
  --java "$BUILD_DIR/gen" \
  -o "$BUILD_DIR/unsigned-unaligned.apk" \
  "$BUILD_DIR/res_compiled/resources.zip" \
  --auto-add-overlay

echo "[3/6] Compiling Java sources (target Java 11 bytecode for Android API 24+)..."
find "$SCRIPT_DIR/src" "$BUILD_DIR/gen" -name "*.java" > "$BUILD_DIR/sources.list"
javac \
  --release 11 \
  -cp "$PLATFORM_JAR" \
  -d "$BUILD_DIR/classes" \
  @"$BUILD_DIR/sources.list"

echo "[4/6] Converting JVM bytecode to Dalvik DEX (d8)..."
find "$BUILD_DIR/classes" -name "*.class" > "$BUILD_DIR/classes.list"
d8 \
  --release \
  --min-api 24 \
  --lib "$PLATFORM_JAR" \
  --output "$BUILD_DIR/dex" \
  $(cat "$BUILD_DIR/classes.list")

echo "[5/6] Packaging classes.dex, native Libretro cores & zipaligning APK..."
NATIVE_CACHE="$TOOL_DIR/libretro-armeabi-v7a"
NATIVE_LIBS=(
  "liblibretrodroid.so"
  "libmgba_libretro.so"
  "libdesmume2015_libretro.so"
  "libfceumm_libretro.so"
  "libsnes9x_libretro.so"
  "libpcsx_rearmed_libretro.so"
)

if [ ! -s "$NATIVE_CACHE/liblibretrodroid.so" ]; then
  echo "  -> Fetching LibretroDroid 0.14.0 armeabi-v7a runtime..."
  mkdir -p "$NATIVE_CACHE"
  TMP_LRD="$(mktemp -d)"
  curl -sSL --fail -o "$TMP_LRD/lrd.aar" "https://jitpack.io/com/github/Swordfish90/LibretroDroid/0.14.0/LibretroDroid-0.14.0.aar"
  unzip -p "$TMP_LRD/lrd.aar" jni/armeabi-v7a/liblibretrodroid.so > "$NATIVE_CACHE/liblibretrodroid.so"
  rm -rf "$TMP_LRD"
fi

fetch_core() {
  local zipname="$1"
  local outname="$2"
  if [ ! -s "$NATIVE_CACHE/$outname" ]; then
    echo "  -> Fetching $outname..."
    mkdir -p "$NATIVE_CACHE"
    local tmpd
    tmpd="$(mktemp -d)"
    curl -sSL --fail -o "$tmpd/$zipname" "https://buildbot.libretro.com/nightly/android/latest/armeabi-v7a/$zipname"
    local inner
    inner="$(unzip -Z1 "$tmpd/$zipname" | head -n 1)"
    unzip -p "$tmpd/$zipname" "$inner" > "$NATIVE_CACHE/$outname"
    rm -rf "$tmpd"
  fi
}

fetch_core "mgba_libretro_android.so.zip" "libmgba_libretro.so"
fetch_core "desmume2015_libretro_android.so.zip" "libdesmume2015_libretro.so"
fetch_core "fceumm_libretro_android.so.zip" "libfceumm_libretro.so"
fetch_core "snes9x_libretro_android.so.zip" "libsnes9x_libretro.so"
fetch_core "pcsx_rearmed_libretro_android.so.zip" "libpcsx_rearmed_libretro.so"

mkdir -p "$BUILD_DIR/native/lib/armeabi-v7a"
for so in "${NATIVE_LIBS[@]}"; do
  [ -s "$NATIVE_CACHE/$so" ] || { echo "[ERR] Missing native library: $NATIVE_CACHE/$so"; exit 1; }
  cp -f "$NATIVE_CACHE/$so" "$BUILD_DIR/native/lib/armeabi-v7a/$so"
done

cp "$BUILD_DIR/unsigned-unaligned.apk" "$BUILD_DIR/with-dex.apk"
(cd "$BUILD_DIR/dex" && zip -q -u "$BUILD_DIR/with-dex.apk" classes*.dex)
(cd "$BUILD_DIR/native" && zip -q -u -r "$BUILD_DIR/with-dex.apk" lib/armeabi-v7a/lib*.so)
zipalign -f -p 4 "$BUILD_DIR/with-dex.apk" "$BUILD_DIR/aligned.apk"

echo "[6/6] Signing APK (v1 + v2 + v3 scheme for Android 7.0~14 TCL TVs)..."
KEYSTORE="$TOOL_DIR/novanas-tv.jks"
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -noprompt \
    -keystore "$KEYSTORE" \
    -storepass novanastv2026 \
    -keypass novanastv2026 \
    -alias novanastv \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=NovaNAS TV, OU=HomeNAS, O=NovaNAS, L=Home, S=CN, C=CN"
  chmod 600 "$KEYSTORE"
fi

OUT_APK="$DIST_DIR/NovaNAS-TV.apk"
apksigner sign \
  --ks "$KEYSTORE" \
  --ks-key-alias novanastv \
  --ks-pass pass:novanastv2026 \
  --key-pass pass:novanastv2026 \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$OUT_APK" \
  "$BUILD_DIR/aligned.apk"

apksigner verify --verbose "$OUT_APK"
echo "--- Embedded native libraries ---"
unzip -l "$OUT_APK" | grep "lib/armeabi-v7a/"
ls -lh "$OUT_APK"
echo "[OK] Built signed APK: $OUT_APK"
