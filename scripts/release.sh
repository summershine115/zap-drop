#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RELEASE_DIR="$ROOT_DIR/release"
DEST_APP="$RELEASE_DIR/ZapDrop.app"

if [[ -L "$RELEASE_DIR" ]]; then
  echo "Error: $RELEASE_DIR must not be a symlink" >&2
  exit 1
fi

if [[ -L "$DEST_APP" ]]; then
  echo "Error: $DEST_APP must not be a symlink" >&2
  exit 1
fi

cd "$ROOT_DIR"
pnpm tauri build

if [[ -n "${CARGO_TARGET_DIR:-}" ]]; then
  if [[ "$CARGO_TARGET_DIR" = /* ]]; then
    SRC_APP="$CARGO_TARGET_DIR/release/bundle/macos/ZapDrop.app"
  elif [[ -d "$ROOT_DIR/src-tauri/$CARGO_TARGET_DIR/release/bundle/macos/ZapDrop.app" ]]; then
    SRC_APP="$ROOT_DIR/src-tauri/$CARGO_TARGET_DIR/release/bundle/macos/ZapDrop.app"
  else
    SRC_APP="$ROOT_DIR/$CARGO_TARGET_DIR/release/bundle/macos/ZapDrop.app"
  fi
else
  SRC_APP="$ROOT_DIR/src-tauri/target/release/bundle/macos/ZapDrop.app"
fi

if [[ ! -d "$SRC_APP" ]]; then
  echo "Error: built app bundle not found at $SRC_APP" >&2
  exit 1
fi

if [[ ! -f "$SRC_APP/Contents/Info.plist" ]]; then
  echo "Error: Info.plist missing in $SRC_APP" >&2
  exit 1
fi

mkdir -p "$RELEASE_DIR"
STAGE_DIR="$(mktemp -d "$RELEASE_DIR/.zapdrop-stage.XXXXXX")"
trap 'rm -rf "$STAGE_DIR"' EXIT

STAGE_APP="$STAGE_DIR/ZapDrop.app"
ditto "$SRC_APP" "$STAGE_APP"

EXEC_NAME="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$STAGE_APP/Contents/Info.plist")"
STAGE_EXEC="$STAGE_APP/Contents/MacOS/$EXEC_NAME"
if [[ ! -x "$STAGE_EXEC" ]]; then
  echo "Error: executable missing or not executable at $STAGE_EXEC" >&2
  exit 1
fi

plutil -lint "$STAGE_APP/Contents/Info.plist"

# Swap staged bundle into release/ZapDrop.app while keeping a backup until move completes.
if [[ -e "$DEST_APP" ]]; then
  BACKUP_APP="$STAGE_DIR/ZapDrop.app.prev"
  mv "$DEST_APP" "$BACKUP_APP"
  if ! mv "$STAGE_APP" "$DEST_APP"; then
    mv "$BACKUP_APP" "$DEST_APP"
    echo "Error: failed to move staged app into $DEST_APP" >&2
    exit 1
  fi
else
  mv "$STAGE_APP" "$DEST_APP"
fi

FINAL_EXEC="$DEST_APP/Contents/MacOS/$EXEC_NAME"
if [[ ! -x "$FINAL_EXEC" ]]; then
  echo "Error: final executable missing at $FINAL_EXEC" >&2
  exit 1
fi

plutil -lint "$DEST_APP/Contents/Info.plist"
APP_SIZE="$(du -sh "$DEST_APP" | awk '{print $1}')"
ARCH_INFO="$(file "$FINAL_EXEC")"
echo "Exported: $DEST_APP ($APP_SIZE)"
echo "Binary: $ARCH_INFO"
