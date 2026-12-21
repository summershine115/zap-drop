use std::collections::HashMap;
use std::ffi::{CStr, CString};
use std::io;
use std::os::fd::OwnedFd;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use rayon::prelude::*;
use rustix::fs::{AtFlags, Dir, FileType, OFlags, Stat, fstat, open, openat, statat, unlinkat};

use crate::model::{
    DeleteEvent, DeletePhase, DeleteProgress, DeleteSummary, FileId, InspectedTarget, ItemError,
    MAX_ERROR_ITEMS, RejectCode, RejectedTarget, ScanEvent, ScanProgress, ScanSummary, TargetKind,
    ValidatedTarget,
};

const PROGRESS_INTERVAL: Duration = Duration::from_millis(50);
const FILE_UNLINK_CHUNK: usize = 256;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum EntryKind {
    File,
    Symlink,
}

#[derive(Clone, Debug)]
struct FileEntry {
    name: CString,
    full_path: PathBuf,
    kind: EntryKind,
    size: u64,
    id: FileId,
}

#[derive(Clone, Debug)]
struct DirNode {
    /// Index of the parent `DirNode` in the same `Plan::dirs` vector, or `None` for a top-level target dir.
    parent_idx: Option<usize>,
    /// Basename of this directory inside its parent directory.
    name: CString,
    full_path: PathBuf,
    id: FileId,
    parent_id: FileId,
    depth: usize,
    root_idx: usize,
    files: Vec<FileEntry>,
}

#[derive(Clone, Debug)]
struct TopLevelLeaf {
    root_idx: usize,
    name: CString,
    full_path: PathBuf,
    kind: EntryKind,
    size: u64,
    id: FileId,
    parent_id: FileId,
}

struct RootContext {
    parent_fd: Arc<OwnedFd>,
    parent_id: FileId,
    dev: u64,
}

struct ErrorCollector {
    count: AtomicU64,
    items: Mutex<Vec<ItemError>>,
}

impl ErrorCollector {
    fn new() -> Self {
        Self {
            count: AtomicU64::new(0),
            items: Mutex::new(Vec::new()),
        }
    }

    fn push(
        &self,
        path: impl Into<String>,
        code: impl Into<String>,
        reason_code: Option<&str>,
        message: impl Into<String>,
    ) {
        self.count.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut items) = self.items.lock()
            && items.len() < MAX_ERROR_ITEMS
        {
            items.push(ItemError {
                path: path.into(),
                code: code.into(),
                message: message.into(),
                reason_code: reason_code.map(str::to_owned),
            });
        }
    }

    fn push_errno(&self, path: impl Into<String>, err: rustix::io::Errno) {
        let (code, msg) = map_errno(err);
        self.push(path, code, Some(code), msg);
    }

    fn count(&self) -> u64 {
        self.count.load(Ordering::Relaxed)
    }

    fn into_parts(self) -> (u64, Vec<ItemError>) {
        let count = self.count.load(Ordering::Relaxed);
        let items = self.items.into_inner().unwrap_or_default();
        (count, items)
    }
}

struct RateTracker {
    last_time: Instant,
    last_items: u64,
    last_fps: f64,
}

impl RateTracker {
    fn new(now: Instant) -> Self {
        Self {
            last_time: now,
            last_items: 0,
            last_fps: 0.0,
        }
    }

    fn sample(&mut self, now: Instant, items: u64) -> f64 {
        let dt = now.duration_since(self.last_time).as_secs_f64();
        if dt >= 0.02 {
            let delta = items.saturating_sub(self.last_items);
            let fps = delta as f64 / dt;
            if fps.is_finite() && fps >= 0.0 {
                self.last_fps = fps;
            }
            self.last_time = now;
            self.last_items = items;
        }
        self.last_fps
    }
}

#[derive(Default)]
struct ScanCounters {
    files: AtomicU64,
    dirs: AtomicU64,
    symlinks: AtomicU64,
    bytes: AtomicU64,
}

impl ScanCounters {
    fn snapshot(&self, job_id: &str, started: Instant) -> ScanProgress {
        let files = self.files.load(Ordering::Relaxed);
        let dirs = self.dirs.load(Ordering::Relaxed);
        let symlinks = self.symlinks.load(Ordering::Relaxed);
        ScanProgress {
            job_id: job_id.to_owned(),
            scanned_items: files + dirs + symlinks,
            scanned_files: files,
            scanned_dirs: dirs,
            scanned_symlinks: symlinks,
            total_bytes: self.bytes.load(Ordering::Relaxed),
            elapsed_ms: elapsed_ms(started),
        }
    }
}

#[derive(Default)]
struct DeleteCounters {
    files: AtomicU64,
    dirs: AtomicU64,
    symlinks: AtomicU64,
    freed_bytes: AtomicU64,
}

impl DeleteCounters {
    fn deleted_items(&self) -> u64 {
        self.files.load(Ordering::Relaxed)
            + self.dirs.load(Ordering::Relaxed)
            + self.symlinks.load(Ordering::Relaxed)
    }

    fn snapshot(
        &self,
        job_id: &str,
        phase: DeletePhase,
        total_items: u64,
        failed_count: u64,
        files_per_sec: f64,
        started: Instant,
    ) -> DeleteProgress {
        DeleteProgress {
            job_id: job_id.to_owned(),
            phase,
            deleted_items: self.deleted_items(),
            total_items,
            failed_count,
            freed_bytes: self.freed_bytes.load(Ordering::Relaxed),
            files_per_sec,
            elapsed_ms: elapsed_ms(started),
        }
    }
}

struct Throttle {
    last_emit: Mutex<Instant>,
}

impl Throttle {
    fn new(now: Instant) -> Self {
        Self {
            last_emit: Mutex::new(now),
        }
    }

    fn should_emit(&self, now: Instant) -> bool {
        if let Ok(mut last) = self.last_emit.try_lock()
            && now.duration_since(*last) >= PROGRESS_INTERVAL
        {
            *last = now;
            return true;
        }
        false
    }
}

/// Read-only concurrent scan of already-authorized targets. Never follows symlinks,
/// never skips hidden files, and never crosses filesystem (`st_dev`) boundaries.
pub fn scan_targets<F>(
    job_id: &str,
    inspected: &[InspectedTarget],
    rejected: Vec<RejectedTarget>,
    cancel: &AtomicBool,
    mut on_event: F,
) -> ScanSummary
where
    F: FnMut(ScanEvent) + Send,
{
    let started = Instant::now();
    let targets: Vec<ValidatedTarget> = inspected.iter().map(|i| i.target.clone()).collect();
    let counters = ScanCounters::default();
    let errors = ErrorCollector::new();
    let throttle = Throttle::new(started);
    let event_cb = Mutex::new(&mut on_event);

    let emit_progress = |force: bool| {
        if force || throttle.should_emit(Instant::now()) {
            let progress = counters.snapshot(job_id, started);
            if let Ok(mut cb) = event_cb.lock() {
                (*cb)(ScanEvent::Progress(progress));
            }
        }
    };

    emit_progress(true);

    rayon::scope(|s| {
        for item in inspected {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            let norm = PathBuf::from(&item.target.normalized_path);
            let expected_id = item.id;
            let expected_kind = item.target.kind;
            let counters = &counters;
            let errors = &errors;
            let emit_progress = &emit_progress;

            match expected_kind {
                TargetKind::File => {
                    let Some((parent_fd, _parent_id, leaf_name)) = open_top_parent(&norm) else {
                        errors.push(
                            item.target.normalized_path.clone(),
                            "IO_ERROR",
                            Some("OPEN_PARENT_FAILED"),
                            "无法打开父目录",
                        );
                        continue;
                    };
                    match statat(&parent_fd, &leaf_name, AtFlags::SYMLINK_NOFOLLOW) {
                        Ok(st) => {
                            let id = file_id_from_stat(&st);
                            if id != expected_id || !FileType::from_raw_mode(st.st_mode).is_file() {
                                errors.push(
                                    item.target.normalized_path.clone(),
                                    "TOCTOU_MISMATCH",
                                    Some("TOCTOU_FILE_CHANGED"),
                                    "文件在拖入后已发生变化",
                                );
                                continue;
                            }
                            counters.files.fetch_add(1, Ordering::Relaxed);
                            counters
                                .bytes
                                .fetch_add(st.st_size as u64, Ordering::Relaxed);
                            emit_progress(false);
                        }
                        Err(err) => {
                            errors.push_errno(item.target.normalized_path.clone(), err);
                        }
                    }
                }
                TargetKind::Symlink => {
                    let Some((parent_fd, _parent_id, leaf_name)) = open_top_parent(&norm) else {
                        errors.push(
                            item.target.normalized_path.clone(),
                            "IO_ERROR",
                            Some("OPEN_PARENT_FAILED"),
                            "无法打开父目录",
                        );
                        continue;
                    };
                    match statat(&parent_fd, &leaf_name, AtFlags::SYMLINK_NOFOLLOW) {
                        Ok(st) => {
                            let id = file_id_from_stat(&st);
                            if id != expected_id
                                || !FileType::from_raw_mode(st.st_mode).is_symlink()
                            {
                                errors.push(
                                    item.target.normalized_path.clone(),
                                    "TOCTOU_MISMATCH",
                                    Some("TOCTOU_SYMLINK_CHANGED"),
                                    "符号链接在拖入后已发生变化",
                                );
                                continue;
                            }
                            counters.symlinks.fetch_add(1, Ordering::Relaxed);
                            emit_progress(false);
                        }
                        Err(err) => {
                            errors.push_errno(item.target.normalized_path.clone(), err);
                        }
                    }
                }
                TargetKind::Directory => {
                    s.spawn(move |scope| {
                        let Some((parent_fd, _parent_id, leaf_name)) = open_top_parent(&norm)
                        else {
                            errors.push(
                                norm.to_string_lossy().into_owned(),
                                "IO_ERROR",
                                Some("OPEN_PARENT_FAILED"),
                                "无法打开父目录",
                            );
                            return;
                        };
                        let dir_fd = match openat(
                            &parent_fd,
                            &leaf_name,
                            OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
                            rustix::fs::Mode::empty(),
                        ) {
                            Ok(fd) => fd,
                            Err(err) => {
                                errors.push_errno(norm.to_string_lossy().into_owned(), err);
                                return;
                            }
                        };
                        let st = match fstat(&dir_fd) {
                            Ok(st) => st,
                            Err(err) => {
                                errors.push_errno(norm.to_string_lossy().into_owned(), err);
                                return;
                            }
                        };
                        let id = file_id_from_stat(&st);
                        if id != expected_id {
                            errors.push(
                                norm.to_string_lossy().into_owned(),
                                "TOCTOU_MISMATCH",
                                Some("TOCTOU_DIR_CHANGED"),
                                "目录在拖入后已发生变化",
                            );
                            return;
                        }
                        counters.dirs.fetch_add(1, Ordering::Relaxed);
                        emit_progress(false);
                        scan_dir_recursive(
                            scope,
                            dir_fd,
                            norm,
                            expected_id.dev,
                            cancel,
                            counters,
                            errors,
                            emit_progress,
                        );
                    });
                }
            }
        }
    });

    let cancelled = cancel.load(Ordering::Relaxed);
    let (scan_error_count, scan_errors) = errors.into_parts();
    let total_files = counters.files.load(Ordering::Relaxed);
    let total_dirs = counters.dirs.load(Ordering::Relaxed);
    let total_symlinks = counters.symlinks.load(Ordering::Relaxed);
    let total_items = total_files + total_dirs + total_symlinks;
    let total_bytes = counters.bytes.load(Ordering::Relaxed);

    let summary = ScanSummary {
        job_id: job_id.to_owned(),
        targets,
        rejected,
        total_items,
        total_files,
        total_dirs,
        total_symlinks,
        total_bytes,
        scan_errors,
        scan_error_count,
        cancelled,
        elapsed_ms: elapsed_ms(started),
    };

    let event = if cancelled {
        ScanEvent::Cancelled(summary.clone())
    } else {
        ScanEvent::Completed(summary.clone())
    };
    if let Ok(mut cb) = event_cb.lock() {
        (*cb)(event);
    }

    summary
}

#[allow(clippy::too_many_arguments)]
fn scan_dir_recursive<'scope, F>(
    scope: &rayon::Scope<'scope>,
    dir_fd: OwnedFd,
    dir_path: PathBuf,
    root_dev: u64,
    cancel: &'scope AtomicBool,
    counters: &'scope ScanCounters,
    errors: &'scope ErrorCollector,
    emit_progress: &'scope F,
) where
    F: Fn(bool) + Sync,
{
    if cancel.load(Ordering::Relaxed) {
        return;
    }

    let mut dir = match Dir::read_from(&dir_fd) {
        Ok(d) => d,
        Err(err) => {
            errors.push_errno(dir_path.to_string_lossy().into_owned(), err);
            return;
        }
    };
    let mut subdirs: Vec<(CString, PathBuf)> = Vec::new();

    for entry_res in &mut dir {
        if cancel.load(Ordering::Relaxed) {
            return;
        }
        let entry = match entry_res {
            Ok(e) => e,
            Err(err) => {
                errors.push_errno(dir_path.to_string_lossy().into_owned(), err);
                break;
            }
        };

        let name_cstr = entry.file_name();
        let name_bytes = name_cstr.to_bytes();
        if name_bytes == b"." || name_bytes == b".." {
            continue;
        }

        let name = name_cstr.to_owned();
        let child_path = dir_path.join(std::ffi::OsStr::from_bytes(name_bytes));
        let mut ftype = entry.file_type();
        let mut cached_stat: Option<Stat> = None;

        if ftype == FileType::Unknown {
            match statat(&dir_fd, &name, AtFlags::SYMLINK_NOFOLLOW) {
                Ok(st) => {
                    ftype = FileType::from_raw_mode(st.st_mode);
                    cached_stat = Some(st);
                }
                Err(err) => {
                    errors.push_errno(child_path.to_string_lossy().into_owned(), err);
                    continue;
                }
            }
        }

        match ftype {
            FileType::Symlink => {
                counters.symlinks.fetch_add(1, Ordering::Relaxed);
                emit_progress(false);
            }
            FileType::Directory => {
                subdirs.push((name, child_path));
            }
            _ => {
                let size = match cached_stat {
                    Some(st) => st.st_size as u64,
                    None => match statat(&dir_fd, &name, AtFlags::SYMLINK_NOFOLLOW) {
                        Ok(st) => st.st_size as u64,
                        Err(err) => {
                            errors.push_errno(child_path.to_string_lossy().into_owned(), err);
                            continue;
                        }
                    },
                };
                counters.files.fetch_add(1, Ordering::Relaxed);
                counters.bytes.fetch_add(size, Ordering::Relaxed);
                emit_progress(false);
            }
        }
    }

    for (name, child_path) in subdirs {
        if cancel.load(Ordering::Relaxed) {
            return;
        }
        let child_fd = match openat(
            &dir_fd,
            &name,
            OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            rustix::fs::Mode::empty(),
        ) {
            Ok(fd) => fd,
            Err(err) => {
                errors.push_errno(child_path.to_string_lossy().into_owned(), err);
                continue;
            }
        };
        let st = match fstat(&child_fd) {
            Ok(st) => st,
            Err(err) => {
                errors.push_errno(child_path.to_string_lossy().into_owned(), err);
                continue;
            }
        };
        if (st.st_dev as u64) != root_dev {
            errors.push(
                child_path.to_string_lossy().into_owned(),
                "CROSS_DEVICE",
                Some("CROSS_DEVICE"),
                "检测到跨文件系统挂载点，已安全跳过",
            );
            continue;
        }

        counters.dirs.fetch_add(1, Ordering::Relaxed);
        emit_progress(false);

        scope.spawn(move |inner_scope| {
            scan_dir_recursive(
                inner_scope,
                child_fd,
                child_path,
                root_dev,
                cancel,
                counters,
                errors,
                emit_progress,
            );
        });
    }
}

/// Real concurrent deletion of already-authorized targets.
///
/// Always performs high-speed `unlinkat` / `AT_REMOVEDIR` with zero overwriting,
/// never follows symlinks, never skips hidden files, never crosses devices,
/// and re-verifies parent/leaf `(dev, ino)` before unlinking every entry.
pub fn delete_targets<F>(
    job_id: &str,
    inspected: &[InspectedTarget],
    rejected: Vec<RejectedTarget>,
    cancel: &AtomicBool,
    mut on_event: F,
) -> DeleteSummary
where
    F: FnMut(DeleteEvent) + Send,
{
    let started = Instant::now();
    let errors = ErrorCollector::new();
    let counters = DeleteCounters::default();
    let throttle = Throttle::new(started);
    let rate = Mutex::new(RateTracker::new(started));
    let event_cb = Mutex::new(&mut on_event);

    // Pre-rejected items (e.g. stale parent or unauthorized path) are reported in failed_items.
    // Folded duplicates/nested paths are handled together with their parent target, not failures.
    for rej in &rejected {
        if rej.code == RejectCode::DuplicateOrNested {
            continue;
        }
        errors.push(
            rej.normalized_path.clone(),
            format_reject_code(rej.code),
            rej.reason_code.as_deref(),
            rej.reason.clone(),
        );
    }

    let emit_progress = |phase: DeletePhase, total_items: u64, force: bool| {
        let now = Instant::now();
        if force || throttle.should_emit(now) {
            let deleted = counters.deleted_items();
            let fps = rate
                .lock()
                .map(|mut r| r.sample(now, deleted))
                .unwrap_or(0.0);
            let progress =
                counters.snapshot(job_id, phase, total_items, errors.count(), fps, started);
            if let Ok(mut cb) = event_cb.lock() {
                (*cb)(DeleteEvent::Progress(progress));
            }
        }
    };

    emit_progress(DeletePhase::Scanning, 0, true);

    // Phase 1: Plan all roots, directories, and immediate files/symlinks using no-follow dir fds.
    let mut roots: Vec<RootContext> = Vec::with_capacity(inspected.len());
    let mut top_leaves: Vec<TopLevelLeaf> = Vec::new();
    let dirs: Mutex<Vec<DirNode>> = Mutex::new(Vec::new());
    let planned_items = AtomicU64::new(0);

    for item in inspected {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let norm = PathBuf::from(&item.target.normalized_path);
        let Some((parent_fd, parent_id, leaf_name)) = open_top_parent(&norm) else {
            errors.push(
                item.target.normalized_path.clone(),
                "IO_ERROR",
                Some("OPEN_PARENT_FAILED"),
                "无法打开父目录",
            );
            continue;
        };

        let root_idx = roots.len();
        roots.push(RootContext {
            parent_fd: Arc::new(parent_fd),
            parent_id,
            dev: item.id.dev,
        });

        let root = &roots[root_idx];
        match item.target.kind {
            TargetKind::File | TargetKind::Symlink => {
                match statat(&root.parent_fd, &leaf_name, AtFlags::SYMLINK_NOFOLLOW) {
                    Ok(st) => {
                        let id = file_id_from_stat(&st);
                        let ft = FileType::from_raw_mode(st.st_mode);
                        let expected_ok = match item.target.kind {
                            TargetKind::File => ft.is_file(),
                            TargetKind::Symlink => ft.is_symlink(),
                            TargetKind::Directory => false,
                        };
                        if id != item.id || !expected_ok {
                            errors.push(
                                item.target.normalized_path.clone(),
                                "TOCTOU_MISMATCH",
                                Some("TOCTOU_TARGET_REPLACED"),
                                "目标在拖入后已被替换或修改",
                            );
                            continue;
                        }
                        let (kind, size) = if ft.is_symlink() {
                            (EntryKind::Symlink, 0)
                        } else {
                            (EntryKind::File, st.st_size as u64)
                        };
                        top_leaves.push(TopLevelLeaf {
                            root_idx,
                            name: leaf_name,
                            full_path: norm,
                            kind,
                            size,
                            id,
                            parent_id: root.parent_id,
                        });
                        planned_items.fetch_add(1, Ordering::Relaxed);
                    }
                    Err(err) => {
                        errors.push_errno(item.target.normalized_path.clone(), err);
                    }
                }
            }
            TargetKind::Directory => {
                let dir_fd = match openat(
                    &root.parent_fd,
                    &leaf_name,
                    OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
                    rustix::fs::Mode::empty(),
                ) {
                    Ok(fd) => fd,
                    Err(err) => {
                        errors.push_errno(item.target.normalized_path.clone(), err);
                        continue;
                    }
                };
                let st = match fstat(&dir_fd) {
                    Ok(st) => st,
                    Err(err) => {
                        errors.push_errno(item.target.normalized_path.clone(), err);
                        continue;
                    }
                };
                let id = file_id_from_stat(&st);
                if id != item.id {
                    errors.push(
                        item.target.normalized_path.clone(),
                        "TOCTOU_MISMATCH",
                        Some("TOCTOU_DIR_REPLACED"),
                        "目录在拖入后已被替换或修改",
                    );
                    continue;
                }

                let root_dir_idx = {
                    let mut guard = dirs.lock().unwrap();
                    let idx = guard.len();
                    guard.push(DirNode {
                        parent_idx: None,
                        name: leaf_name,
                        full_path: norm.clone(),
                        id,
                        parent_id: root.parent_id,
                        depth: 0,
                        root_idx,
                        files: Vec::new(),
                    });
                    idx
                };
                planned_items.fetch_add(1, Ordering::Relaxed);

                rayon::scope(|scope| {
                    plan_dir_recursive(
                        scope,
                        dir_fd,
                        norm,
                        id,
                        root_dir_idx,
                        0,
                        root_idx,
                        root.dev,
                        cancel,
                        &dirs,
                        &planned_items,
                        &errors,
                        &emit_progress,
                    );
                });
            }
        }
    }

    let dirs = dirs.into_inner().unwrap_or_default();
    let total_items = planned_items.load(Ordering::Relaxed);

    if cancel.load(Ordering::Relaxed) {
        let (failed_count, failed_items) = errors.into_parts();
        let summary = DeleteSummary {
            job_id: job_id.to_owned(),
            deleted_items: 0,
            deleted_files: 0,
            deleted_dirs: 0,
            deleted_symlinks: 0,
            total_items,
            freed_bytes: 0,
            failed_count,
            failed_items,
            cancelled: true,
            elapsed_ms: elapsed_ms(started),
        };
        if let Ok(mut cb) = event_cb.lock() {
            (*cb)(DeleteEvent::Cancelled(summary.clone()));
        }
        return summary;
    }

    // Build path chains per directory so workers can re-open parent dirs via openat(O_NOFOLLOW)
    // and verify every ancestor (dev, ino) without ever following a symlink.
    let dir_chains: Vec<(usize, Vec<(CString, FileId)>)> = (0..dirs.len())
        .map(|idx| {
            let mut chain = Vec::new();
            let mut cur = Some(idx);
            while let Some(i) = cur {
                let node = &dirs[i];
                chain.push((node.name.clone(), node.id));
                cur = node.parent_idx;
            }
            chain.reverse();
            (dirs[idx].root_idx, chain)
        })
        .collect();

    // Phase 2: Delete all files and symlinks in parallel.
    emit_progress(DeletePhase::DeletingFiles, total_items, true);

    top_leaves.par_iter().for_each(|leaf| {
        if cancel.load(Ordering::Relaxed) {
            return;
        }
        let root = &roots[leaf.root_idx];
        match fstat(&root.parent_fd) {
            Ok(st) if file_id_from_stat(&st) == leaf.parent_id => {}
            Ok(_) => {
                errors.push(
                    leaf.full_path.to_string_lossy().into_owned(),
                    "TOCTOU_MISMATCH",
                    Some("TOCTOU_PARENT_CHANGED"),
                    "父目录在删除前已发生变化，已跳过删除",
                );
                return;
            }
            Err(err) => {
                errors.push_errno(leaf.full_path.to_string_lossy().into_owned(), err);
                return;
            }
        }
        unlink_verified_entry(
            &root.parent_fd,
            &leaf.name,
            &leaf.full_path,
            leaf.kind,
            leaf.size,
            leaf.id,
            &counters,
            &errors,
        );
        emit_progress(DeletePhase::DeletingFiles, total_items, false);
    });

    // Build chunked work items so even a single flat directory with 30,000 files scales across cores.
    let mut file_chunks: Vec<(usize, &[FileEntry])> = Vec::new();
    for (dir_idx, node) in dirs.iter().enumerate() {
        for chunk in node.files.chunks(FILE_UNLINK_CHUNK) {
            file_chunks.push((dir_idx, chunk));
        }
    }

    file_chunks.par_iter().for_each(|(dir_idx, chunk)| {
        if cancel.load(Ordering::Relaxed) {
            return;
        }
        let (root_idx, ref chain) = dir_chains[*dir_idx];
        let root = &roots[root_idx];
        let node = &dirs[*dir_idx];

        let dir_fd = match open_dir_chain_no_follow(&root.parent_fd, root.parent_id, chain) {
            Ok(fd) => fd,
            Err((code, reason_code, msg)) => {
                for entry in *chunk {
                    errors.push(
                        entry.full_path.to_string_lossy().into_owned(),
                        code,
                        Some(reason_code),
                        msg,
                    );
                }
                return;
            }
        };

        // Re-verify the directory itself matches the planned (dev, ino).
        match fstat(&dir_fd) {
            Ok(st) if file_id_from_stat(&st) == node.id => {}
            Ok(_) => {
                for entry in *chunk {
                    errors.push(
                        entry.full_path.to_string_lossy().into_owned(),
                        "TOCTOU_MISMATCH",
                        Some("TOCTOU_PARENT_CHANGED"),
                        "父目录在删除前已发生变化，已跳过删除",
                    );
                }
                return;
            }
            Err(err) => {
                for entry in *chunk {
                    errors.push_errno(entry.full_path.to_string_lossy().into_owned(), err);
                }
                return;
            }
        }

        for entry in *chunk {
            if cancel.load(Ordering::Relaxed) {
                return;
            }
            unlink_verified_entry(
                &dir_fd,
                &entry.name,
                &entry.full_path,
                entry.kind,
                entry.size,
                entry.id,
                &counters,
                &errors,
            );
            emit_progress(DeletePhase::DeletingFiles, total_items, false);
        }
    });

    // Phase 3: Remove directories strictly bottom-up (deepest level first, parallel per level).
    if !cancel.load(Ordering::Relaxed) && !dirs.is_empty() {
        emit_progress(DeletePhase::RemovingDirs, total_items, true);

        let max_depth = dirs.iter().map(|d| d.depth).max().unwrap_or(0);
        let mut by_depth: HashMap<usize, Vec<usize>> = HashMap::new();
        for (idx, node) in dirs.iter().enumerate() {
            by_depth.entry(node.depth).or_default().push(idx);
        }

        for depth in (0..=max_depth).rev() {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            if let Some(level_indices) = by_depth.get(&depth) {
                level_indices.par_iter().for_each(|&dir_idx| {
                    if cancel.load(Ordering::Relaxed) {
                        return;
                    }
                    let node = &dirs[dir_idx];
                    let root = &roots[node.root_idx];

                    let parent_fd_owned: Option<OwnedFd> = match node.parent_idx {
                        None => None,
                        Some(p_idx) => {
                            let (_, ref parent_chain) = dir_chains[p_idx];
                            match open_dir_chain_no_follow(
                                &root.parent_fd,
                                root.parent_id,
                                parent_chain,
                            ) {
                                Ok(fd) => Some(fd),
                                Err((code, reason_code, msg)) => {
                                    errors.push(
                                        node.full_path.to_string_lossy().into_owned(),
                                        code,
                                        Some(reason_code),
                                        msg,
                                    );
                                    return;
                                }
                            }
                        }
                    };

                    let parent_fd = parent_fd_owned.as_ref().unwrap_or(&root.parent_fd);
                    match fstat(parent_fd) {
                        Ok(st) if file_id_from_stat(&st) == node.parent_id => {}
                        Ok(_) => {
                            errors.push(
                                node.full_path.to_string_lossy().into_owned(),
                                "TOCTOU_MISMATCH",
                                Some("TOCTOU_PARENT_CHANGED"),
                                "父目录在删除前已发生变化，已跳过移除",
                            );
                            return;
                        }
                        Err(err) => {
                            errors.push_errno(node.full_path.to_string_lossy().into_owned(), err);
                            return;
                        }
                    }

                    match statat(parent_fd, &node.name, AtFlags::SYMLINK_NOFOLLOW) {
                        Ok(st) => {
                            if file_id_from_stat(&st) != node.id
                                || !FileType::from_raw_mode(st.st_mode).is_dir()
                            {
                                errors.push(
                                    node.full_path.to_string_lossy().into_owned(),
                                    "TOCTOU_MISMATCH",
                                    Some("TOCTOU_DIR_REPLACED"),
                                    "目录在删除前已被替换，已跳过移除",
                                );
                                return;
                            }
                        }
                        Err(err) => {
                            errors.push_errno(node.full_path.to_string_lossy().into_owned(), err);
                            return;
                        }
                    }

                    match unlinkat(parent_fd, &node.name, AtFlags::REMOVEDIR) {
                        Ok(()) => {
                            counters.dirs.fetch_add(1, Ordering::Relaxed);
                        }
                        Err(err) => {
                            errors.push_errno(node.full_path.to_string_lossy().into_owned(), err);
                        }
                    }

                    emit_progress(DeletePhase::RemovingDirs, total_items, false);
                });
            }
        }
    }

    let cancelled = cancel.load(Ordering::Relaxed);
    let deleted_files = counters.files.load(Ordering::Relaxed);
    let deleted_dirs = counters.dirs.load(Ordering::Relaxed);
    let deleted_symlinks = counters.symlinks.load(Ordering::Relaxed);
    let deleted_items = deleted_files + deleted_dirs + deleted_symlinks;
    let freed_bytes = counters.freed_bytes.load(Ordering::Relaxed);
    let elapsed = elapsed_ms(started);
    let (failed_count, failed_items) = errors.into_parts();

    let final_fps = if elapsed > 0 {
        deleted_items as f64 / (elapsed as f64 / 1000.0)
    } else {
        0.0
    };

    if let Ok(mut cb) = event_cb.lock() {
        (*cb)(DeleteEvent::Progress(DeleteProgress {
            job_id: job_id.to_owned(),
            phase: DeletePhase::Done,
            deleted_items,
            total_items,
            failed_count,
            freed_bytes,
            files_per_sec: if final_fps.is_finite() {
                final_fps
            } else {
                0.0
            },
            elapsed_ms: elapsed,
        }));
    }

    let summary = DeleteSummary {
        job_id: job_id.to_owned(),
        deleted_items,
        deleted_files,
        deleted_dirs,
        deleted_symlinks,
        total_items,
        freed_bytes,
        failed_count,
        failed_items,
        cancelled,
        elapsed_ms: elapsed,
    };

    let event = if cancelled {
        DeleteEvent::Cancelled(summary.clone())
    } else {
        DeleteEvent::Completed(summary.clone())
    };
    if let Ok(mut cb) = event_cb.lock() {
        (*cb)(event);
    }

    summary
}

#[allow(clippy::too_many_arguments)]
fn plan_dir_recursive<'scope, F>(
    scope: &rayon::Scope<'scope>,
    dir_fd: OwnedFd,
    dir_path: PathBuf,
    dir_id: FileId,
    dir_idx: usize,
    depth: usize,
    root_idx: usize,
    root_dev: u64,
    cancel: &'scope AtomicBool,
    dirs: &'scope Mutex<Vec<DirNode>>,
    planned_items: &'scope AtomicU64,
    errors: &'scope ErrorCollector,
    emit_progress: &'scope F,
) where
    F: Fn(DeletePhase, u64, bool) + Sync,
{
    if cancel.load(Ordering::Relaxed) {
        return;
    }

    let mut dir = match Dir::read_from(&dir_fd) {
        Ok(d) => d,
        Err(err) => {
            errors.push_errno(dir_path.to_string_lossy().into_owned(), err);
            return;
        }
    };
    let mut files: Vec<FileEntry> = Vec::new();
    let mut subdirs: Vec<(CString, PathBuf)> = Vec::new();

    for entry_res in &mut dir {
        if cancel.load(Ordering::Relaxed) {
            return;
        }
        let entry = match entry_res {
            Ok(e) => e,
            Err(err) => {
                errors.push_errno(dir_path.to_string_lossy().into_owned(), err);
                break;
            }
        };

        let name_cstr = entry.file_name();
        let name_bytes = name_cstr.to_bytes();
        if name_bytes == b"." || name_bytes == b".." {
            continue;
        }

        let name = name_cstr.to_owned();
        let child_path = dir_path.join(std::ffi::OsStr::from_bytes(name_bytes));
        let ftype = entry.file_type();

        if ftype == FileType::Directory {
            subdirs.push((name, child_path));
            continue;
        }

        let st = match statat(&dir_fd, &name, AtFlags::SYMLINK_NOFOLLOW) {
            Ok(st) => st,
            Err(err) => {
                errors.push_errno(child_path.to_string_lossy().into_owned(), err);
                continue;
            }
        };

        let real_type = FileType::from_raw_mode(st.st_mode);
        if real_type.is_dir() {
            subdirs.push((name, child_path));
        } else if real_type.is_symlink() {
            files.push(FileEntry {
                name,
                full_path: child_path,
                kind: EntryKind::Symlink,
                size: 0,
                id: file_id_from_stat(&st),
            });
        } else {
            files.push(FileEntry {
                name,
                full_path: child_path,
                kind: EntryKind::File,
                size: st.st_size as u64,
                id: file_id_from_stat(&st),
            });
        }
    }

    if !files.is_empty() {
        let added = files.len() as u64;
        if let Ok(mut guard) = dirs.lock()
            && let Some(node) = guard.get_mut(dir_idx)
        {
            node.files = files;
        }
        let total = planned_items.fetch_add(added, Ordering::Relaxed) + added;
        emit_progress(DeletePhase::Scanning, total, false);
    }

    for (name, child_path) in subdirs {
        if cancel.load(Ordering::Relaxed) {
            return;
        }
        let child_fd = match openat(
            &dir_fd,
            &name,
            OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            rustix::fs::Mode::empty(),
        ) {
            Ok(fd) => fd,
            Err(err) => {
                errors.push_errno(child_path.to_string_lossy().into_owned(), err);
                continue;
            }
        };
        let st = match fstat(&child_fd) {
            Ok(st) => st,
            Err(err) => {
                errors.push_errno(child_path.to_string_lossy().into_owned(), err);
                continue;
            }
        };
        if (st.st_dev as u64) != root_dev {
            errors.push(
                child_path.to_string_lossy().into_owned(),
                "CROSS_DEVICE",
                Some("CROSS_DEVICE"),
                "检测到跨文件系统挂载点，已安全跳过",
            );
            continue;
        }

        let child_id = file_id_from_stat(&st);
        let child_idx = {
            let mut guard = dirs.lock().unwrap();
            let idx = guard.len();
            guard.push(DirNode {
                parent_idx: Some(dir_idx),
                name,
                full_path: child_path.clone(),
                id: child_id,
                parent_id: dir_id,
                depth: depth + 1,
                root_idx,
                files: Vec::new(),
            });
            idx
        };
        let total = planned_items.fetch_add(1, Ordering::Relaxed) + 1;
        emit_progress(DeletePhase::Scanning, total, false);

        scope.spawn(move |inner_scope| {
            plan_dir_recursive(
                inner_scope,
                child_fd,
                child_path,
                child_id,
                child_idx,
                depth + 1,
                root_idx,
                root_dev,
                cancel,
                dirs,
                planned_items,
                errors,
                emit_progress,
            );
        });
    }
}

#[allow(clippy::too_many_arguments)]
fn unlink_verified_entry(
    parent_fd: &OwnedFd,
    name: &CStr,
    full_path: &Path,
    expected_kind: EntryKind,
    expected_size: u64,
    expected_id: FileId,
    counters: &DeleteCounters,
    errors: &ErrorCollector,
) {
    match statat(parent_fd, name, AtFlags::SYMLINK_NOFOLLOW) {
        Ok(st) => {
            let ft = FileType::from_raw_mode(st.st_mode);
            let kind_ok = match expected_kind {
                EntryKind::File => !ft.is_dir() && !ft.is_symlink(),
                EntryKind::Symlink => ft.is_symlink(),
            };
            if file_id_from_stat(&st) != expected_id || !kind_ok {
                errors.push(
                    full_path.to_string_lossy().into_owned(),
                    "TOCTOU_MISMATCH",
                    Some("TOCTOU_FILE_REPLACED"),
                    "文件在删除前已被替换，已跳过删除",
                );
                return;
            }
        }
        Err(err) => {
            errors.push_errno(full_path.to_string_lossy().into_owned(), err);
            return;
        }
    }

    match unlinkat(parent_fd, name, AtFlags::empty()) {
        Ok(()) => match expected_kind {
            EntryKind::File => {
                counters.files.fetch_add(1, Ordering::Relaxed);
                counters
                    .freed_bytes
                    .fetch_add(expected_size, Ordering::Relaxed);
            }
            EntryKind::Symlink => {
                counters.symlinks.fetch_add(1, Ordering::Relaxed);
            }
        },
        Err(err) => {
            errors.push_errno(full_path.to_string_lossy().into_owned(), err);
        }
    }
}

fn open_top_parent(normalized: &Path) -> Option<(OwnedFd, FileId, CString)> {
    let parent = normalized.parent()?;
    let leaf = normalized.file_name()?;
    let leaf_c = CString::new(leaf.as_bytes()).ok()?;

    // Canonicalize the parent once so macOS system symlinks (`/tmp -> /private/tmp`,
    // `/var -> /private/var`) can then be opened safely with `O_DIRECTORY | O_NOFOLLOW`.
    let canon_parent = std::fs::canonicalize(parent).ok()?;
    let fd = open(
        &canon_parent,
        OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
        rustix::fs::Mode::empty(),
    )
    .ok()?;
    let st = fstat(&fd).ok()?;
    Some((fd, file_id_from_stat(&st), leaf_c))
}

fn open_dir_chain_no_follow(
    root_parent_fd: &OwnedFd,
    root_parent_id: FileId,
    chain: &[(CString, FileId)],
) -> Result<OwnedFd, (&'static str, &'static str, &'static str)> {
    let root_st = match fstat(root_parent_fd) {
        Ok(st) => st,
        Err(err) => {
            let (code, msg) = map_errno(err);
            return Err((code, code, msg));
        }
    };
    if file_id_from_stat(&root_st) != root_parent_id {
        return Err((
            "TOCTOU_MISMATCH",
            "TOCTOU_ROOT_PARENT_CHANGED",
            "根父目录在删除前已发生变化",
        ));
    }

    let mut current: Option<OwnedFd> = None;
    for (name, expected_id) in chain {
        let parent = current.as_ref().unwrap_or(root_parent_fd);
        let next = match openat(
            parent,
            name.as_c_str(),
            OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            rustix::fs::Mode::empty(),
        ) {
            Ok(fd) => fd,
            Err(err) => {
                let (code, msg) = map_errno(err);
                return Err((code, code, msg));
            }
        };
        let st = match fstat(&next) {
            Ok(st) => st,
            Err(err) => {
                let (code, msg) = map_errno(err);
                return Err((code, code, msg));
            }
        };
        if file_id_from_stat(&st) != *expected_id {
            return Err((
                "TOCTOU_MISMATCH",
                "TOCTOU_DIR_CHAIN_REPLACED",
                "目录链在删除前已被替换",
            ));
        }
        current = Some(next);
    }

    current.ok_or(("INVALID_PATH", "EMPTY_DIR_CHAIN", "目录链为空"))
}

fn file_id_from_stat(st: &Stat) -> FileId {
    FileId {
        dev: st.st_dev as u64,
        ino: st.st_ino,
    }
}

fn elapsed_ms(started: Instant) -> u64 {
    started.elapsed().as_millis().min(u64::MAX as u128) as u64
}

fn format_reject_code(code: crate::model::RejectCode) -> &'static str {
    match code {
        crate::model::RejectCode::ProtectedPath => "PROTECTED_PATH",
        crate::model::RejectCode::NotFound => "NOT_FOUND",
        crate::model::RejectCode::InvalidPath => "INVALID_PATH",
        crate::model::RejectCode::DuplicateOrNested => "DUPLICATE_OR_NESTED",
    }
}

fn map_errno(err: rustix::io::Errno) -> (&'static str, &'static str) {
    let io_err = io::Error::from_raw_os_error(err.raw_os_error());
    match io_err.kind() {
        io::ErrorKind::PermissionDenied => ("PERMISSION_DENIED", "没有足够权限操作此项目"),
        io::ErrorKind::NotFound => ("NOT_FOUND", "项目不存在或已被移动"),
        io::ErrorKind::DirectoryNotEmpty => ("DIR_NOT_EMPTY", "目录非空（可能存在未能删除的子项）"),
        io::ErrorKind::IsADirectory => ("IS_A_DIRECTORY", "目标是目录而非文件"),
        io::ErrorKind::InvalidInput => ("INVALID_PATH", "无效的路径参数"),
        _ => ("IO_ERROR", "文件系统操作失败"),
    }
}
