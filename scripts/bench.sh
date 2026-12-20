#!/usr/bin/env bash
set -euo pipefail

COUNT="${1:-30000}"
DIRS="${2:-100}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MANIFEST="$ROOT_DIR/src-tauri/Cargo.toml"

ZAP_DIR="$(mktemp -d /tmp/zapdrop-bench-zap-XXXXXX)"
RM_DIR="$(mktemp -d /tmp/zapdrop-bench-rm-XXXXXX)"

cleanup() {
  rm -rf "$ZAP_DIR" "$RM_DIR"
}
trap cleanup EXIT

echo "Building zapdrop-bench (release)..."
cargo build --release --manifest-path "$MANIFEST" --bin zapdrop-bench

if [[ -n "${CARGO_TARGET_DIR:-}" ]]; then
  if [[ "$CARGO_TARGET_DIR" = /* ]]; then
    BENCH_BIN="$CARGO_TARGET_DIR/release/zapdrop-bench"
  elif [[ -f "$ROOT_DIR/src-tauri/$CARGO_TARGET_DIR/release/zapdrop-bench" ]]; then
    BENCH_BIN="$ROOT_DIR/src-tauri/$CARGO_TARGET_DIR/release/zapdrop-bench"
  else
    BENCH_BIN="$ROOT_DIR/$CARGO_TARGET_DIR/release/zapdrop-bench"
  fi
else
  BENCH_BIN="$ROOT_DIR/src-tauri/target/release/zapdrop-bench"
fi

echo "Generating $COUNT files across $DIRS directories in each /tmp bench root..."
populate() {
  local target="$1"
  python3 - "$target" "$COUNT" "$DIRS" <<'PY'
import os, sys
root, count, dirs = sys.argv[1], int(sys.argv[2]), max(1, int(sys.argv[3]))
for d in range(dirs):
    os.makedirs(os.path.join(root, f"d{d:03d}"), exist_ok=True)
data = b"zapdrop-bench"
for i in range(count):
    p = os.path.join(root, f"d{i % dirs:03d}", f"f{i:06d}.tmp")
    with open(p, "wb") as f:
        f.write(data)
PY
}

populate "$ZAP_DIR"
populate "$RM_DIR"

python3 - "$BENCH_BIN" "$ZAP_DIR" "$RM_DIR" <<'PY'
import os, subprocess, sys, time

bench_bin, zdir, rdir = sys.argv[1], sys.argv[2], sys.argv[3]

print("Running zapdrop-bench...")
zs = time.perf_counter()
subprocess.run([bench_bin, "--delete", zdir], check=True)
ze = time.perf_counter()

print("Running /bin/rm -rf...")
rs = time.perf_counter()
subprocess.run(["/bin/rm", "-rf", rdir], check=True)
re = time.perf_counter()

z_rem = os.path.exists(zdir)
r_rem = os.path.exists(rdir)
print(
    f"Summary: zapdrop_wall={(ze - zs):.3f}s rm_rf_wall={(re - rs):.3f}s "
    f"zap_remaining={z_rem} rm_remaining={r_rem}"
)
if z_rem or r_rem:
    sys.exit(1)
PY
