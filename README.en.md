<div align="center">
  <img src="src-tauri/icons/icon.png" width="120" alt="ZapDrop app icon" />
  <h1>ZapDrop</h1>
  <p><strong>Drag what you want to delete onto the Dock icon, let go, review, confirm, then delete it fast.</strong></p>
  <p>Fast direct deletion for macOS via Dock drag and drop · Tauri v2 (Rust + React / TypeScript)</p>
  <p>
    <img alt="Platform" src="https://img.shields.io/badge/platform-macOS-000000" />
    <img alt="Tauri" src="https://img.shields.io/badge/Tauri-v2-24C8DB" />
    <img alt="Rust" src="https://img.shields.io/badge/Rust-edition%202024-DEA584" />
    <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB" />
    <a href="https://github.com/summershine115/zap-drop/releases/tag/v0.1.0"><img alt="Release v0.1.0" src="https://img.shields.io/badge/release-v0.1.0-blue" /></a>
    <a href="LICENSE"><img alt="License: MITNC-1.0" src="https://img.shields.io/badge/License-MITNC--1.0-red.svg" /></a>
  </p>
  <p><a href="README.md">中文</a> | English</p>
</div>

---

## Download v0.1.0 (Apple Silicon)

**[Download ZapDrop-0.1.0-macos-arm64.zip](https://github.com/summershine115/zap-drop/releases/download/v0.1.0/ZapDrop-0.1.0-macos-arm64.zip)** · **[v0.1.0 release page](https://github.com/summershine115/zap-drop/releases/tag/v0.1.0)**

- **Platform**: Apple Silicon (arm64) only. This build is **ad-hoc signed and not notarized by Apple**.
- **Install**: Unzip and drag `ZapDrop.app` into `/Applications`. If Gatekeeper blocks the first launch, right-click `ZapDrop.app` in Finder and choose **Open**; if it is still quarantined, run:

  ```bash
  xattr -dr com.apple.quarantine /Applications/ZapDrop.app
  ```

- **SHA-256**: `4ac624d19d9062bd4746355d4c39a89d30700735813093831d19377edae7653f`

---

Moving a `node_modules` folder or tens of gigabytes of build caches to the Trash is slow and still takes up disk space. ZapDrop turns this into a single drag and drop:

Drop files or folders onto the **app window** or directly onto the **ZapDrop icon** in the Dock. ZapDrop first validates the paths, scans item counts and logical size in parallel, and hard-blocks paths that should not be deleted; only after you confirm on the confirmation screen does it delete in parallel, bypassing the Trash.

> [!WARNING]
> ZapDrop unlinks entries directly with `unlinkat`. **Deletion is irreversible**, and it does not perform SSD overwrites. Use it only on files you are sure you want to delete.

> [!NOTE]
> No Full Disk Access is required; never traverses unrelated directories; ZapDrop only touches paths you explicitly drop; it scans read-only first and deletes only after your confirmation; critical directories and system paths are hard-blocked; symbolic links are never followed during deletion.

## UI preview

| Drop | Confirm |
| :---: | :---: |
| <img src="docs/assets/ui-dropzone-en.png" width="360" alt="Drop screen: drop files or folders here" /> | <img src="docs/assets/ui-confirm-en.png" width="360" alt="Confirmation screen: pending item count, logical size, symlink notice, and list of targets to delete" /> |
| **Drop**: drag onto the window or the Dock icon | **Confirm**: item count, size, and blocked paths at a glance |
| <img src="docs/assets/ui-deleting-en.png" width="360" alt="Deleting screen: progress bar, deleted item count, live speed, and elapsed time" /> | <img src="docs/assets/ui-result-en.png" width="360" alt="Result screen: deleted item count, processed size (logical), failure count, and total elapsed time" /> |
| **Parallel delete**: phase, progress, speed, and processed size (logical) update live | **Result**: success, failure, and cancellation all have summaries and details |

<sub>Screenshots are rendered from the real UI components with sample data.</sub>

<details>
<summary>Scanning view (read-only counting)</summary>

<img src="docs/assets/ui-scanning-en.png" width="360" alt="Scanning screen: scanned item count, logical size, and read-only notice" />

</details>

## How it works

![ZapDrop architecture sketch](docs/assets/architecture-en.png)

> The sketch was drawn with Excalidraw: editable source in [`docs/assets/architecture-en.excalidraw`](docs/assets/architecture-en.excalidraw), vector version in [`docs/assets/architecture-en.svg`](docs/assets/architecture-en.svg).

Every deletion passes through six stages: **drop → validate and authorize → parallel scan → user confirmation → parallel delete → result summary**.

**Rust backend (`src-tauri/src`)**

- `app.rs`: Registers Tauri commands, manages authorization batches and window lifecycle. Window drag and drop (`DragDropEvent::Drop`) and Dock open events (`RunEvent::Opened`, including cold start) both enter here; closing the window is blocked while a deletion is running.
- `paths.rs`: Path normalization and safety validation; hard-blocks critical directories; records target identity by `(dev, ino)`; handles deduplication and nested-path folding.
- `engine.rs`: Concurrent scan/delete engine built on Rayon and `rustix`; file operations go through directory fds and never follow symbolic links.
- `model.rs`: IPC data structures shared between frontend and backend.

**React frontend (`src`)**

- `App.tsx`: View state machine (`idle → scanning → confirm → deleting → result`, plus `revoking` when cancelling or revoking), drop-batch accumulation, and keyboard shortcuts.
- `services/zapdrop.ts`: Wraps `invoke` commands, Tauri event listeners, and the `Channel` progress stream.
- `components/`: `DropzoneView`, `ScanningView`, `ConfirmView`, `DeletingView`, `ResultView`, `RevokingView`.
- `i18n/`: Zero-dependency, type-safe `zh-CN` / `en` dictionaries, system language detection, `localStorage` persistence, and live switching.
- `utils/` and `types/ipc.ts`: Formatting, error-code localization, and keyboard helpers, plus IPC types aligned with the Rust side.

**IPC**: The frontend calls `take_pending_paths`, `validate_paths`, `scan_targets`, `delete_targets`, `cancel_job`, `clear_grants`, and `show_main_window` via `invoke`; the backend streams scan/delete progress over `Channel` and notifies the frontend with `zapdrop://opened-paths` and `zapdrop://close-blocked` events.

## Core features

- **Two entry points — window and Dock, including cold start**
  Drop files onto the app window or onto the Dock icon. Dropping onto the Dock icon while ZapDrop is not running also launches it. You can keep dropping more items before confirming; new targets are validated and merged into the same pending list.
- **Validate first, confirm before deletion; scanning is read-only**
  The scanning stage asynchronously counts files, folders, and symlinks and computes their logical size, and lists blocked paths with reasons. Deletion runs only after you confirm.
- **A concurrent engine built for fast deletion**
  Uses Rayon and `rustix` to call `unlinkat` / `AT_REMOVEDIR` concurrently: files and symlinks are deleted in parallel first, then directories are removed bottom-up. Phase, progress, speed, and processed size (logical) are reported live.
- **Cancel any time; results are accounted for**
  Both scanning and deletion can be cancelled. The result screen summarizes deleted item count, processed size (logical), and failed items: up to 200 failure details are kept and the total failure count is reported; size is counted by logical file size and may differ from physical freed space.
- **Every drop is an independent authorization batch**
  Only paths explicitly dropped that still match their authorized `(dev, ino)` identity are processed. Closing the window is blocked during deletion; in other states, closing the window cancels a running scan and clears authorizations.
- **Keyboard-friendly**
  On the confirmation screen, press `Enter` to confirm deletion, or `Escape` to cancel and revoke authorization; during scanning or deletion, press `Escape` to cancel the current job.
- **Bilingual UI (Chinese / English, follows system language by default)**
  UI copy, notices, and backend error reasons support both `zh-CN` and `en`, defaulting to the system language (`zh*` → Chinese, otherwise English). Click `中 / EN` in the top-right titlebar to switch instantly without losing the current batch state; manual choices persist in `localStorage`.

## Safety boundaries

ZapDrop bypasses the Trash, so blocking what must not be deleted is enforced in front of the engine.

**Only operates on paths the user explicitly dropped**

- No Full Disk Access required; unrelated directories are never traversed.
- Rejects relative paths, paths containing `..`, empty paths or paths containing null characters, and special file types such as FIFOs, sockets, and devices.
- Duplicate paths or child paths already covered by an accepted directory are processed once (deduplication + nested folding).

**Hard-blocked critical directories**

- **System-critical paths**: `/`, `/Applications`, `/Library`, `/Users`, `/Volumes`, `/tmp`, `/private`, `/var`, `/home`, `/opt`, and similar paths cannot be deleted; whole subtrees such as `/System`, `/bin`, `/sbin`, `/usr`, `/etc`, `/dev`, `/cores`, and `/Network` are also blocked from deletion.
- **User directories**: The user's home directory itself cannot be deleted; top-level critical directories `Desktop`, `Documents`, `Downloads`, `Library`, `Pictures`, `Movies`, `Music`, `Public`, `Applications`, `.Trash`, `.ssh`, `.gnupg`, and `.config` cannot be deleted.
- **Matching**: On macOS, matching is case-insensitive and resolves parent directories to cover symlink / firmlink paths.
- **Full rules**: See [`src-tauri/src/paths.rs`](src-tauri/src/paths.rs).

**Hard constraints during deletion**

- **Never follow symbolic links**: A top-level symlink removes only the link itself; symlinks inside directories also remove only the link entry and never enter the target.
- **Never cross filesystems**: Scan and delete are limited to the same `st_dev`; cross-filesystem mount points are skipped and recorded as errors.
- **Fast unlink, no SSD overwrite**: Operations are irreversible and never perform "secure erase" overwrites.
- **Re-verify before deletion**: `(dev, ino)` identity is checked again before deleting each entry to prevent replacement after the drop (TOCTOU).

> [!NOTE]
> Size is counted by logical file size; hard links or APFS clones may make physical freed space differ; actual results are reported item by item.

## Measured benchmark

**Test environment (measured on 2026-12-21)**

- Device: MacBook Air (Mac17,4), Apple M5 (10 cores: 4 Super + 6 Efficiency), 16 GB RAM
- OS: macOS 27.2.1 (26B131), Darwin 27.2.0
- Filesystem: APFS (`/tmp` points to `/private/tmp` on `/System/Volumes/Data`)
- Toolchain: Rust / Cargo 1.100.1, Python 3.9.6
- Command: `bash scripts/bench.sh` (default 30,000 files / 100 directories; the script generates a separate benchmark dataset for ZapDrop and for `/bin/rm -rf`)

| Metric | ZapDrop (`zapdrop-bench`) | `/bin/rm -rf` |
| --- | ---: | ---: |
| End-to-end time (`Summary`) | 1.303 s | 1.246 s |
| Engine time (`engine_ms`) | 1.225 s | Not separately measured |
| Items processed | 30,101 (30,000 files + 101 dirs) | Directory tree fully removed |
| Processed size (logical) | 390,000 B | Not separately measured |
| Failures / leftovers | 0 failures / `remaining=0` | `rm_remaining=False` |
| Throughput (engine) | ~24,546 items/s | Not separately measured |

Key output excerpt from `scripts/bench.sh`:

```text
Generating 30000 files across 100 directories in each /tmp bench root...
target=/private/tmp/zapdrop-bench-zap-Nt71cp deleted_items=30101 files=30000 dirs=101 symlinks=0 failed=0 freed_bytes=390000 engine_ms=1225 wall_ms=1226.29 items_per_sec=24546 remaining=0
Summary: zapdrop_wall=1.303s rm_rf_wall=1.246s zap_remaining=False rm_remaining=False
```

This is a single measured run; timings vary with hardware and system load. On this small-file workload, ZapDrop and `/bin/rm -rf` are in the same range; ZapDrop re-verifies `(dev, ino)` and other safety conditions before each removal. Size is measured by logical file size and may differ from physical freed space; time to move the same files to the Trash in Finder was not measured.

## Requirements

- macOS (developed and verified on Apple Silicon macOS; relies on macOS filesystem semantics and Dock open events)
- Rust / Cargo (`edition = "2024"`, requires Rust 1.85+; verified with `rustc 1.100.1`)
- Node.js and pnpm (verified with Node.js `24.18.0` and pnpm `12.29.0`)
- Xcode Command Line Tools (required for Tauri macOS builds)

## Build and run

```bash
# Install frontend dependencies
pnpm install

# Development mode: starts Vite (port 1420) and launches the Tauri app
pnpm tauri dev

# Build and export release/ZapDrop.app (validates Info.plist and executable)
pnpm release

# Frontend type check and production build (tsc --noEmit && vite build)
pnpm build
```

`pnpm release` places a ready-to-run `ZapDrop.app` under `release/`; drag it into `/Applications` to use it.

## Tests and benchmarks

| Command | Purpose |
| --- | --- |
| `pnpm test` | Frontend tests (Vitest + Testing Library + jsdom) |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Rust tests |
| `bash scripts/bench.sh` | Generates separate 30,000-file / 100-directory benchmark datasets under `/tmp` for ZapDrop and `/bin/rm -rf`, then compares their timings |
| `bash scripts/bench.sh <COUNT> <DIRS>` | Custom file and directory counts |

## Project structure

```text
.
├── src/                           # React + TypeScript frontend
│   ├── App.tsx                    # View state machine, drop batches, IPC events, and shortcuts
│   ├── components/                # Drop, scanning, confirm, deleting, result, revoke views
│   ├── i18n/                      # Bilingual dictionaries (zh-CN / en) and locale context
│   ├── services/zapdrop.ts        # Tauri invoke / event / Channel wrappers
│   ├── types/ipc.ts               # IPC data structures shared with the backend
│   ├── utils/                     # Formatting, error localization, and keyboard helpers
│   ├── styles/app.css             # UI styles
│   └── __tests__/                 # Vitest frontend regression tests
├── src-tauri/                     # Tauri v2 + Rust backend
│   ├── src/app.rs                 # Command registration, authorization batches, window lifecycle, drag-drop events
│   ├── src/paths.rs               # Path normalization, protection rules, dedup, nested folding
│   ├── src/engine.rs              # Concurrent scan/delete engine (unlinkat / AT_REMOVEDIR)
│   ├── src/model.rs               # IPC models and event structures
│   ├── src/tests.rs               # Rust tests
│   ├── src/bin/zapdrop-bench.rs   # Built-in benchmark binary
│   ├── capabilities/              # Tauri permission capabilities
│   └── tauri.conf.json            # App window, CSP, and packaging configuration
├── scripts/
│   ├── release.sh                 # Builds and exports release/ZapDrop.app
│   └── bench.sh                   # Generates /tmp benchmark data and compares with rm -rf
├── docs/assets/                   # README images (Excalidraw source and UI screenshots)
└── docs/agents/                   # Project collaboration and issue-tracking conventions
```

## License

This project is licensed under [MITNC-1.0 (MIT + NO CLAUDE License)](LICENSE): it grants anyone the right to use, copy, modify, merge, publish, distribute, sublicense, and sell this project under MIT-style terms, while explicitly excluding **Anthropic, PBC** and its affiliates, individuals or contractors acting on its behalf, as well as its crawlers, training and evaluation pipelines, products, and internal research models, and reserves all text and data mining rights.

The license is source-available and is not an OSI-approved open-source license; it applies only to original content copyrighted by this project, while third-party dependencies remain under their respective licenses. See [the-shop/mitnc](https://github.com/the-shop/mitnc) for the definitions and original license text.
