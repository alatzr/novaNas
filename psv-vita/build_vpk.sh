#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
IMAGE="${VITASDK_IMAGE:-docker.io/vitasdk/vitasdk:latest}"

mkdir -p "$SCRIPT_DIR/build" "$SCRIPT_DIR/dist"

echo "[build_vpk] Building NovaVita.vpk using $IMAGE ..."
podman run --rm \
  -v "$SCRIPT_DIR:/work:Z" \
  -w /work/build \
  "$IMAGE" \
  bash -c 'cmake -DCMAKE_TOOLCHAIN_FILE=$VITASDK/share/vita.toolchain.cmake .. && make -j$(nproc) && cp -f NovaVita.vpk /work/dist/NovaVita.vpk'

ls -lh "$SCRIPT_DIR/dist/NovaVita.vpk"
python3 -c "
import zipfile
p = '$SCRIPT_DIR/dist/NovaVita.vpk'
with zipfile.ZipFile(p) as z:
    bad = z.testzip()
    print('[build_vpk] testzip:', bad, 'entries:', len(z.namelist()))
    for n in sorted(z.namelist()):
        print('  ', n, z.getinfo(n).file_size)
    assert bad is None
"
