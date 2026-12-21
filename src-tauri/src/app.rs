use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::ipc::Channel;
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, RunEvent, State, WindowEvent};

use crate::engine;
use crate::model::{
    CloseBlockedPayload, DeleteEvent, DeleteSummary, DropBatch, FileId, InspectedTarget,
    RejectCode, RejectedTarget, ScanEvent, ScanSummary, ValidationResult,
};
use crate::paths;

pub const OPENED_PATHS_EVENT: &str = "zapdrop://opened-paths";
pub const CLOSE_BLOCKED_EVENT: &str = "zapdrop://close-blocked";
pub(crate) const ERR_LOCK_UNAVAILABLE: &str = "ZAPDROP_ERR:LOCK_UNAVAILABLE";
pub(crate) const ERR_REVOKE_BLOCKED_BY_DELETE: &str = "ZAPDROP_ERR:REVOKE_BLOCKED_BY_DELETE";
pub(crate) const ERR_DELETE_IN_PROGRESS: &str = "ZAPDROP_ERR:DELETE_IN_PROGRESS";
pub(crate) const ERR_BATCH_EXPIRED: &str = "ZAPDROP_ERR:BATCH_EXPIRED";
pub(crate) const ERR_JOB_ID_EXISTS: &str = "ZAPDROP_ERR:JOB_ID_EXISTS";
const FALLBACK_SHOW_DELAY: Duration = Duration::from_millis(1500);

pub(crate) fn revoke_stale_batch_err(active: u64) -> String {
    format!("ZAPDROP_ERR:REVOKE_STALE_BATCH:{active}")
}

pub(crate) fn task_failed_err(code: &str, detail: impl std::fmt::Display) -> String {
    format!("ZAPDROP_ERR:{code}:{detail}")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum DropSource {
    Window,
    Dock,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RegisterOutcome {
    pub(crate) batch: DropBatch,
    pub(crate) emit: bool,
}

#[derive(Default)]
struct WindowGateInner {
    ready: bool,
    shown: bool,
    showing: bool,
}

/// Coordinates initial window reveal between the frontend first-frame signal,
/// the 1500ms safety fallback timer, and cold-start `Opened` / `Reopen` events.
#[derive(Clone, Default)]
pub(crate) struct WindowGate {
    inner: Arc<Mutex<WindowGateInner>>,
}

struct ShowingGuard<'a> {
    inner: &'a Mutex<WindowGateInner>,
    active: bool,
}

impl Drop for ShowingGuard<'_> {
    fn drop(&mut self) {
        if self.active
            && let Ok(mut guard) = self.inner.lock()
        {
            guard.showing = false;
        }
    }
}

impl WindowGate {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    #[cfg(test)]
    pub(crate) fn is_ready(&self) -> bool {
        self.inner.lock().map(|g| g.ready).unwrap_or(false)
    }

    #[cfg(test)]
    pub(crate) fn is_shown(&self) -> bool {
        self.inner.lock().map(|g| g.shown).unwrap_or(false)
    }

    /// Reveals the window once when frontend is ready (or fallback timer fires).
    /// If `show_fn()` reports failure (`false`), `shown` remains `false` so a
    /// subsequent trigger (e.g. the 1500ms fallback timer) can retry.
    pub(crate) fn reveal_once(&self, show_fn: impl FnOnce() -> bool) -> bool {
        {
            let Ok(mut guard) = self.inner.lock() else {
                return false;
            };
            guard.ready = true;
            if guard.shown || guard.showing {
                return false;
            }
            guard.showing = true;
        }

        let mut guard = ShowingGuard {
            inner: &self.inner,
            active: true,
        };
        let ok = show_fn();
        guard.active = false;

        if let Ok(mut state) = self.inner.lock() {
            state.showing = false;
            if ok {
                state.shown = true;
            }
        }
        ok
    }

    /// Shows/unminimizes/focuses the window for `Opened` / `Reopen` only after
    /// startup has reached the ready state (prevents premature blank window flash).
    pub(crate) fn show_if_ready(&self, show_fn: impl FnOnce() -> bool) -> bool {
        {
            let Ok(mut guard) = self.inner.lock() else {
                return false;
            };
            if !guard.ready || guard.showing {
                return false;
            }
            guard.showing = true;
        }

        let mut guard = ShowingGuard {
            inner: &self.inner,
            active: true,
        };
        let ok = show_fn();
        guard.active = false;

        if let Ok(mut state) = self.inner.lock() {
            state.showing = false;
            if ok {
                state.shown = true;
            }
        }
        ok
    }
}

#[derive(Default)]
struct Drops {
    ready: bool,
    deleting: bool,
    last_batch_id: u64,
    active_batch_id: Option<u64>,
    staged_paths: Vec<String>,
    allowed: HashMap<String, FileId>,
    pending: Option<DropBatch>,
    pending_unreported: Vec<String>,
    pending_emitted: bool,
}

impl Drops {
    fn clear_batch(&mut self) {
        self.active_batch_id = None;
        self.staged_paths.clear();
        self.allowed.clear();
        self.pending = None;
        self.pending_unreported.clear();
        self.pending_emitted = false;
    }

    fn next_batch_id(&mut self) -> u64 {
        self.last_batch_id = self.last_batch_id.saturating_add(1);
        self.last_batch_id
    }
}

#[derive(Default)]
struct JobsState {
    drops: Drops,
    running: HashMap<String, Arc<AtomicBool>>,
}

type AuthorizedJob = (Vec<InspectedTarget>, Vec<RejectedTarget>, Arc<AtomicBool>);

#[derive(Clone, Default)]
pub(crate) struct Jobs {
    state: Arc<Mutex<JobsState>>,
}

struct JobGuard<'a> {
    jobs: &'a Jobs,
    job_id: String,
    is_delete: bool,
}

impl Drop for JobGuard<'_> {
    fn drop(&mut self) {
        self.jobs.finish_job(&self.job_id, self.is_delete);
    }
}

impl Jobs {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    pub(crate) fn register_drop(
        &self,
        source: DropSource,
        raw_paths: Vec<String>,
    ) -> Option<RegisterOutcome> {
        if raw_paths.is_empty() {
            return None;
        }

        // Inspect ONLY newly dropped paths outside the lock.
        // Historical `staged_paths` never get their (dev, ino) refreshed automatically.
        let inspected = paths::inspect_many(&raw_paths);

        let Ok(mut state) = self.state.lock() else {
            return None;
        };
        let drops = &mut state.drops;

        if drops.deleting {
            return Some(RegisterOutcome {
                batch: DropBatch {
                    batch_id: 0,
                    paths: raw_paths,
                },
                emit: true,
            });
        }

        let mut new_accepted: Vec<(String, FileId)> = Vec::new();
        let mut new_rejected_raw: Vec<String> = Vec::new();

        for (raw, res) in raw_paths.iter().zip(inspected) {
            match res {
                Ok(item) => new_accepted.push((item.target.normalized_path, item.id)),
                Err(_) => new_rejected_raw.push(raw.clone()),
            }
        }

        let is_cold_dock = source == DropSource::Dock && !drops.ready;

        let batch_id = if is_cold_dock && !drops.pending_emitted {
            match &drops.pending {
                Some(p) => p.batch_id,
                None => drops.next_batch_id(),
            }
        } else {
            drops.next_batch_id()
        };

        drops.active_batch_id = Some(batch_id);

        // Update grants strictly for explicitly newly dropped valid items.
        for (norm, id) in &new_accepted {
            drops.allowed.insert(norm.clone(), *id);
        }

        // Build combined list: previously staged valid paths + any deferred unreported paths + new paths.
        let mut combined: Vec<String> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        let push_unique = |list: &mut Vec<String>, seen: &mut HashSet<String>, value: String| {
            if seen.insert(value.clone()) {
                list.push(value);
            }
        };

        for p in &drops.staged_paths {
            push_unique(&mut combined, &mut seen, p.clone());
        }
        for p in drops.pending_unreported.drain(..) {
            push_unique(&mut combined, &mut seen, p);
        }
        for p in &raw_paths {
            push_unique(&mut combined, &mut seen, p.clone());
        }

        // Maintain `staged_paths` strictly with unique valid normalized paths from prev + newly accepted.
        let mut next_staged: Vec<String> = Vec::new();
        let mut staged_seen: HashSet<String> = HashSet::new();
        for p in &drops.staged_paths {
            if drops.allowed.contains_key(p) && staged_seen.insert(p.clone()) {
                next_staged.push(p.clone());
            }
        }
        for (norm, _) in &new_accepted {
            if staged_seen.insert(norm.clone()) {
                next_staged.push(norm.clone());
            }
        }
        drops.staged_paths = next_staged;

        let batch = DropBatch {
            batch_id,
            paths: combined,
        };

        if !drops.ready {
            // Keep unreported rejected items only while frontend has not yet read pending paths,
            // so cold-start handoff reports them once without leaking into later hot drops.
            if is_cold_dock {
                let mut unrep: Vec<String> = Vec::new();
                let mut unrep_seen: HashSet<String> = HashSet::new();
                for p in &batch.paths {
                    if !staged_seen.contains(p) && unrep_seen.insert(p.clone()) {
                        unrep.push(p.clone());
                    }
                }
                drops.pending_unreported = unrep;
                drops.pending = Some(batch.clone());
                drops.pending_emitted = false;
                return Some(RegisterOutcome { batch, emit: false });
            }

            // Cold-start Window drop: emit immediately AND store the exact batch so
            // `take_pending_paths()` can replay it once (deduped by batchId) if WebView wasn't subscribed yet.
            drops.pending_unreported.clear();
            drops.pending = Some(batch.clone());
            drops.pending_emitted = true;
            return Some(RegisterOutcome { batch, emit: true });
        }

        // Hot drop (frontend already ready): clear any leftover cold-start state.
        let _ = new_rejected_raw;
        drops.pending = None;
        drops.pending_unreported.clear();
        drops.pending_emitted = false;

        Some(RegisterOutcome { batch, emit: true })
    }

    pub(crate) fn take_pending(&self) -> Option<DropBatch> {
        let Ok(mut state) = self.state.lock() else {
            return None;
        };
        let drops = &mut state.drops;
        drops.ready = true;
        let pending = drops.pending.take();
        drops.pending_emitted = false;
        drops.pending_unreported.clear();
        pending
    }

    pub(crate) fn clear_grants(&self, batch_id: u64) -> Result<(), String> {
        let Ok(mut state) = self.state.lock() else {
            return Err(ERR_LOCK_UNAVAILABLE.into());
        };
        let drops = &mut state.drops;
        if drops.deleting {
            return Err(ERR_REVOKE_BLOCKED_BY_DELETE.into());
        }
        match drops.active_batch_id {
            None => Ok(()),
            Some(active) if active == batch_id => {
                drops.clear_batch();
                Ok(())
            }
            Some(active) => Err(revoke_stale_batch_err(active)),
        }
    }

    /// Atomic close guard (LEDA-8):
    /// - If a deletion is currently running, returns `false` and keeps task + grants intact.
    /// - Otherwise, cancels all running scans, clears active batch/grants/pending, and returns `true`.
    pub(crate) fn prepare_close(&self) -> bool {
        let Ok(mut state) = self.state.lock() else {
            return false;
        };
        if state.drops.deleting {
            return false;
        }
        for flag in state.running.values() {
            flag.store(true, Ordering::SeqCst);
        }
        state.drops.clear_batch();
        true
    }

    pub(crate) fn cancel_job(&self, job_id: &str) -> bool {
        let Ok(state) = self.state.lock() else {
            return false;
        };
        if let Some(flag) = state.running.get(job_id) {
            flag.store(true, Ordering::SeqCst);
            true
        } else {
            false
        }
    }

    pub(crate) fn begin_scan(
        &self,
        job_id: &str,
        batch_id: u64,
        raw_paths: Vec<String>,
    ) -> Result<AuthorizedJob, String> {
        self.begin_job(job_id, batch_id, raw_paths, false)
    }

    pub(crate) fn begin_delete(
        &self,
        job_id: &str,
        batch_id: u64,
        raw_paths: Vec<String>,
    ) -> Result<AuthorizedJob, String> {
        self.begin_job(job_id, batch_id, raw_paths, true)
    }

    fn begin_job(
        &self,
        job_id: &str,
        batch_id: u64,
        raw_paths: Vec<String>,
        consume: bool,
    ) -> Result<AuthorizedJob, String> {
        // Inspect every input path outside the lock before authorizing.
        let inspected = paths::inspect_many(&raw_paths);

        let Ok(mut state) = self.state.lock() else {
            return Err(ERR_LOCK_UNAVAILABLE.into());
        };

        if state.drops.deleting {
            return Err(ERR_DELETE_IN_PROGRESS.into());
        }
        if state.drops.active_batch_id != Some(batch_id) {
            return Err(ERR_BATCH_EXPIRED.into());
        }
        if state.running.contains_key(job_id) {
            return Err(ERR_JOB_ID_EXISTS.into());
        }

        let mut authorized_candidates: Vec<InspectedTarget> = Vec::new();
        let mut rejected: Vec<RejectedTarget> = Vec::new();
        let mut stale_paths: HashSet<String> = HashSet::new();

        // Authorize FIRST, BEFORE deduplicating or folding parent/child directories,
        // so a stale parent directory cannot swallow a freshly dropped valid child.
        for res in inspected {
            match res {
                Err(rej) => rejected.push(rej),
                Ok(item) => {
                    let norm = &item.target.normalized_path;
                    match state.drops.allowed.get(norm) {
                        Some(&allowed_id) if allowed_id == item.id => {
                            authorized_candidates.push(item);
                        }
                        Some(_) => {
                            stale_paths.insert(norm.clone());
                            rejected.push(RejectedTarget {
                                original_path: item.target.original_path,
                                normalized_path: item.target.normalized_path,
                                code: RejectCode::InvalidPath,
                                reason: "目标在拖入后已被替换或修改，请重新拖入".into(),
                                reason_code: Some("TARGET_CHANGED_AFTER_DROP".into()),
                            });
                        }
                        None => {
                            rejected.push(RejectedTarget {
                                original_path: item.target.original_path,
                                normalized_path: item.target.normalized_path,
                                code: RejectCode::InvalidPath,
                                reason: "该路径未获得当前批次的拖入授权".into(),
                                reason_code: Some("UNAUTHORIZED_PATH".into()),
                            });
                        }
                    }
                }
            }
        }

        if !stale_paths.is_empty() {
            for p in &stale_paths {
                state.drops.allowed.remove(p);
            }
            state
                .drops
                .staged_paths
                .retain(|p| !stale_paths.contains(p));
        }

        let (accepted, folded_rejected) = paths::dedupe_and_fold(authorized_candidates);
        rejected.extend(folded_rejected);

        if consume {
            state.drops.clear_batch();
            state.drops.deleting = true;
        }

        let cancel = Arc::new(AtomicBool::new(false));
        state.running.insert(job_id.to_owned(), cancel.clone());

        Ok((accepted, rejected, cancel))
    }

    pub(crate) fn finish_job(&self, job_id: &str, is_delete: bool) {
        if let Ok(mut state) = self.state.lock() {
            state.running.remove(job_id);
            if is_delete {
                state.drops.deleting = false;
            }
        }
    }
}

fn show_window(app: &AppHandle) -> bool {
    let Some(w) = app.get_webview_window("main") else {
        return false;
    };
    if w.show().is_err() {
        return false;
    }
    let _ = w.unminimize();
    let _ = w.set_focus();
    true
}

#[tauri::command]
fn take_pending_paths(jobs: State<'_, Jobs>) -> Option<DropBatch> {
    jobs.take_pending()
}

#[tauri::command]
fn validate_paths(paths: Vec<String>) -> ValidationResult {
    paths::validate_paths(&paths)
}

#[tauri::command]
async fn scan_targets(
    job_id: String,
    batch_id: u64,
    paths: Vec<String>,
    on_event: Channel<ScanEvent>,
    jobs: State<'_, Jobs>,
) -> Result<ScanSummary, String> {
    let jobs = jobs.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (accepted, rejected, cancel) = jobs.begin_scan(&job_id, batch_id, paths)?;
        let _guard = JobGuard {
            jobs: &jobs,
            job_id: job_id.clone(),
            is_delete: false,
        };
        let summary = engine::scan_targets(&job_id, &accepted, rejected, &cancel, |event| {
            let _ = on_event.send(event);
        });
        Ok(summary)
    })
    .await
    .map_err(|err| task_failed_err("SCAN_TASK_FAILED", err))?
}

#[tauri::command]
async fn delete_targets(
    job_id: String,
    batch_id: u64,
    paths: Vec<String>,
    on_event: Channel<DeleteEvent>,
    jobs: State<'_, Jobs>,
) -> Result<DeleteSummary, String> {
    let jobs = jobs.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (accepted, rejected, cancel) = jobs.begin_delete(&job_id, batch_id, paths)?;
        let _guard = JobGuard {
            jobs: &jobs,
            job_id: job_id.clone(),
            is_delete: true,
        };
        let summary = engine::delete_targets(&job_id, &accepted, rejected, &cancel, |event| {
            let _ = on_event.send(event);
        });
        Ok(summary)
    })
    .await
    .map_err(|err| task_failed_err("DELETE_TASK_FAILED", err))?
}

#[tauri::command]
fn cancel_job(job_id: String, jobs: State<'_, Jobs>) -> bool {
    jobs.cancel_job(&job_id)
}

#[tauri::command]
fn clear_grants(batch_id: u64, jobs: State<'_, Jobs>) -> Result<(), String> {
    jobs.clear_grants(batch_id)
}

#[tauri::command]
fn show_main_window(app: AppHandle, gate: State<'_, WindowGate>) {
    gate.reveal_once(|| show_window(&app));
}

pub fn run() {
    let jobs = Jobs::new();
    let window_gate = WindowGate::new();

    let app = tauri::Builder::default()
        .manage(jobs)
        .manage(window_gate)
        .invoke_handler(tauri::generate_handler![
            take_pending_paths,
            validate_paths,
            scan_targets,
            delete_targets,
            cancel_job,
            clear_grants,
            show_main_window,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let gate = handle.state::<WindowGate>().inner().clone();
            std::thread::spawn(move || {
                std::thread::sleep(FALLBACK_SHOW_DELAY);
                gate.reveal_once(|| show_window(&handle));
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    let app = window.app_handle();
                    let jobs = app.state::<Jobs>();
                    if jobs.prepare_close() {
                        // Allow normal window close so the single-window app exits cleanly.
                        return;
                    }
                    api.prevent_close();
                    let gate = app.state::<WindowGate>();
                    if !gate.reveal_once(|| show_window(app)) {
                        let _ = show_window(app);
                    }
                    let _ = app.emit(
                        CLOSE_BLOCKED_EVENT,
                        CloseBlockedPayload { reason: "deleting" },
                    );
                }
                WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                    let raw_paths: Vec<String> = paths
                        .iter()
                        .map(|p| p.to_string_lossy().into_owned())
                        .collect();
                    let app = window.app_handle();
                    let jobs = app.state::<Jobs>();
                    if let Some(outcome) = jobs.register_drop(DropSource::Window, raw_paths)
                        && outcome.emit
                    {
                        let _ = app.emit(OPENED_PATHS_EVENT, &outcome.batch);
                        let gate = app.state::<WindowGate>();
                        gate.show_if_ready(|| show_window(app));
                    }
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building ZapDrop application");

    app.run(|app_handle, event| match event {
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            let raw_paths: Vec<String> = urls
                .into_iter()
                .filter_map(|url| url.to_file_path().ok())
                .map(|p| p.to_string_lossy().into_owned())
                .collect();
            let jobs = app_handle.state::<Jobs>();
            if let Some(outcome) = jobs.register_drop(DropSource::Dock, raw_paths)
                && outcome.emit
            {
                let _ = app_handle.emit(OPENED_PATHS_EVENT, &outcome.batch);
                let gate = app_handle.state::<WindowGate>();
                gate.show_if_ready(|| show_window(app_handle));
            }
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => {
            let gate = app_handle.state::<WindowGate>();
            gate.show_if_ready(|| show_window(app_handle));
        }
        _ => {}
    });
}
