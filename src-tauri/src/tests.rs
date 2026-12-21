use std::fs;
use std::os::unix::fs::{MetadataExt, PermissionsExt, symlink};
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use tempfile::TempDir;

use crate::app::{DropSource, Jobs, WindowGate};
use crate::engine;
use crate::model::{
    CloseBlockedPayload, DeleteEvent, DeletePhase, DeleteSummary, RejectCode, ScanEvent, TargetKind,
};
use crate::paths;

#[test]
fn blocks_system_and_user_top_level_protected_paths() {
    let mut protected = vec![
        "/".to_owned(),
        "/System".to_owned(),
        "/System/Library".to_owned(),
        "/System/Library/CoreServices".to_owned(),
        "/Applications".to_owned(),
        "/Library".to_owned(),
        "/Users".to_owned(),
        "/bin".to_owned(),
        "/sbin".to_owned(),
        "/usr".to_owned(),
        "/etc".to_owned(),
        "/private/etc".to_owned(),
        "/tmp".to_owned(),
        "/private/tmp".to_owned(),
        "/var".to_owned(),
        "/Volumes".to_owned(),
        "/dev".to_owned(),
        "/Users/someone".to_owned(),
    ];

    if let Some(home) = std::env::var_os("HOME") {
        let h = Path::new(&home);
        protected.push(h.to_string_lossy().into_owned());
        for child in [
            "Desktop",
            "Documents",
            "Downloads",
            "Library",
            "Pictures",
            "Movies",
            "Music",
            "Public",
            "Applications",
            ".Trash",
        ] {
            protected.push(h.join(child).to_string_lossy().into_owned());
        }
    }

    let result = paths::validate_paths(&protected);
    assert!(
        result.accepted.is_empty(),
        "expected no protected paths accepted, got: {:?}",
        result.accepted
    );
    for rej in &result.rejected {
        assert_eq!(
            rej.code,
            RejectCode::ProtectedPath,
            "path {} should be PROTECTED_PATH, got {:?}",
            rej.original_path,
            rej.code
        );
    }
}

#[test]
fn rejects_parent_traversal_relative_empty_and_missing_paths() {
    let inputs = vec![
        "".to_owned(),
        "relative/file.txt".to_owned(),
        "/tmp/foo/../bar".to_owned(),
        "/tmp/zapdrop-definitely-missing-file-123456789".to_owned(),
    ];
    let result = paths::validate_paths(&inputs);
    assert!(result.accepted.is_empty());
    assert_eq!(result.rejected.len(), 4);
    assert_eq!(result.rejected[0].code, RejectCode::InvalidPath);
    assert_eq!(result.rejected[1].code, RejectCode::InvalidPath);
    assert_eq!(result.rejected[2].code, RejectCode::InvalidPath);
    assert_eq!(result.rejected[3].code, RejectCode::NotFound);
}

#[test]
fn accepts_symlink_pointing_to_protected_path_without_following() {
    let dir = TempDir::new().unwrap();
    let link_path = dir.path().join("link-to-system");
    symlink("/System", &link_path).unwrap();

    let result = paths::validate_paths(&[link_path.to_string_lossy().into_owned()]);
    assert_eq!(result.accepted.len(), 1);
    assert!(result.rejected.is_empty());
    assert_eq!(result.accepted[0].kind, TargetKind::Symlink);
    assert_eq!(result.accepted[0].name, "link-to-system");
}

#[test]
fn blocks_symlinked_parent_pointing_into_protected_dir() {
    let dir = TempDir::new().unwrap();
    let parent_link = dir.path().join("sys-parent");
    symlink("/System", &parent_link).unwrap();
    let child = parent_link.join("Library");

    let result = paths::validate_paths(&[child.to_string_lossy().into_owned()]);
    assert!(result.accepted.is_empty());
    assert_eq!(result.rejected.len(), 1);
    assert_eq!(result.rejected[0].code, RejectCode::ProtectedPath);
}

#[test]
fn normalizes_dedupes_and_folds_nested_paths() {
    let dir = TempDir::new().unwrap();
    let parent = dir.path().join("folder");
    let child = parent.join("nested.txt");
    let sibling = dir.path().join("folder-sibling");
    fs::create_dir(&parent).unwrap();
    fs::write(&child, b"hello").unwrap();
    fs::write(&sibling, b"world").unwrap();

    let p_raw = format!("{}/", parent.to_string_lossy());
    let p_dup = parent.to_string_lossy().into_owned();
    let c_raw = child.to_string_lossy().into_owned();
    let s_raw = sibling.to_string_lossy().into_owned();

    let result = paths::validate_paths(&[c_raw, p_raw, p_dup, s_raw]);
    assert_eq!(result.accepted.len(), 2);
    assert_eq!(result.rejected.len(), 2);
    for rej in &result.rejected {
        assert_eq!(rej.code, RejectCode::DuplicateOrNested);
    }
}

#[test]
fn deletes_directory_tree_with_hidden_files_and_does_not_follow_symlinks() {
    let dir = TempDir::new().unwrap();
    let victim = dir.path().join("victim");
    let sub = victim.join("sub");
    let outside = dir.path().join("outside");
    let outside_file = outside.join("keep.txt");

    fs::create_dir_all(&sub).unwrap();
    fs::create_dir_all(&outside).unwrap();
    fs::write(&outside_file, b"must survive").unwrap();
    fs::write(victim.join("root.txt"), b"12345").unwrap();
    fs::write(victim.join(".hidden"), b"secret").unwrap();
    fs::write(sub.join("deep.bin"), b"abcdef").unwrap();
    fs::create_dir(sub.join(".hidden-dir")).unwrap();
    fs::write(sub.join(".hidden-dir/inner"), b"x").unwrap();

    // Symlink to outside directory AND symlink to outside file
    symlink(&outside, victim.join("link-to-outside-dir")).unwrap();
    symlink(&outside_file, victim.join("link-to-outside-file")).unwrap();

    let inspected = vec![paths::inspect_path(victim.to_str().unwrap()).unwrap()];
    let cancel = AtomicBool::new(false);

    let mut saw_scan = false;
    let mut saw_files = false;
    let mut saw_dirs = false;
    let mut saw_done = false;
    let mut saw_completed = false;

    let scan = engine::scan_targets("scan-1", &inspected, vec![], &cancel, |_| {});
    assert!(!scan.cancelled);
    assert_eq!(scan.total_dirs, 3); // victim, sub, .hidden-dir
    assert_eq!(scan.total_files, 4); // root.txt, .hidden, deep.bin, inner
    assert_eq!(scan.total_symlinks, 2);
    assert_eq!(scan.total_items, 9);
    assert_eq!(scan.total_bytes, 5 + 6 + 6 + 1);

    let summary = engine::delete_targets("del-1", &inspected, vec![], &cancel, |ev| match ev {
        DeleteEvent::Progress(p) => match p.phase {
            DeletePhase::Scanning => saw_scan = true,
            DeletePhase::DeletingFiles => saw_files = true,
            DeletePhase::RemovingDirs => saw_dirs = true,
            DeletePhase::Done => saw_done = true,
        },
        DeleteEvent::Completed(_) => saw_completed = true,
        DeleteEvent::Cancelled(_) => panic!("unexpected cancel"),
    });

    assert!(saw_scan && saw_files && saw_dirs && saw_done && saw_completed);
    assert!(!summary.cancelled);
    assert_eq!(summary.failed_count, 0);
    assert_eq!(summary.deleted_dirs, 3);
    assert_eq!(summary.deleted_files, 4);
    assert_eq!(summary.deleted_symlinks, 2);
    assert_eq!(summary.deleted_items, 9);
    assert_eq!(summary.freed_bytes, 18);

    assert!(!victim.exists());
    assert!(outside.exists());
    assert!(outside_file.exists());
    assert_eq!(fs::read(&outside_file).unwrap(), b"must survive");
}

#[test]
fn caps_failed_items_at_200_and_reports_total_count() {
    let dir = TempDir::new().unwrap();
    let victim = dir.path().join("many-errors");
    fs::create_dir(&victim).unwrap();

    // Create 210 missing/rejected targets to verify `failed_items` caps at 200
    // while `failed_count` reports the true count.
    let mut rejected = Vec::new();
    for i in 0..210 {
        rejected.push(crate::model::RejectedTarget {
            original_path: format!("/tmp/fake-{i}"),
            normalized_path: format!("/tmp/fake-{i}"),
            code: RejectCode::NotFound,
            reason: "not found".into(),
            reason_code: Some("NOT_FOUND".into()),
        });
    }

    let cancel = AtomicBool::new(false);
    let summary = engine::delete_targets("del-cap", &[], rejected, &cancel, |_| {});
    assert_eq!(summary.failed_count, 210);
    assert_eq!(summary.failed_items.len(), 200);
}

#[test]
fn partial_failure_permission_denied_continues_deleting_siblings() {
    // Root can always unlink inside read-only dirs; skip assertion if running as uid 0.
    let is_root = std::process::Command::new("id")
        .arg("-u")
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim() == "0")
        .unwrap_or(false);
    if is_root {
        return;
    }

    let dir = TempDir::new().unwrap();
    let victim = dir.path().join("partial");
    let locked = victim.join("locked");
    let writable = victim.join("writable");
    fs::create_dir_all(&locked).unwrap();
    fs::create_dir_all(&writable).unwrap();
    fs::write(locked.join("protected.txt"), b"locked").unwrap();
    fs::write(writable.join("ok.txt"), b"ok").unwrap();

    fs::set_permissions(&locked, fs::Permissions::from_mode(0o555)).unwrap();

    let inspected = vec![paths::inspect_path(victim.to_str().unwrap()).unwrap()];
    let cancel = AtomicBool::new(false);
    let summary = engine::delete_targets("del-partial", &inspected, vec![], &cancel, |_| {});

    // Restore permissions so TempDir cleanup succeeds.
    let _ = fs::set_permissions(&locked, fs::Permissions::from_mode(0o755));

    assert!(summary.failed_count >= 1);
    assert!(
        summary
            .failed_items
            .iter()
            .any(|e| e.code == "PERMISSION_DENIED"
                && e.reason_code.as_deref() == Some("PERMISSION_DENIED"))
    );
    assert!(!writable.exists());
    assert!(locked.join("protected.txt").exists());
}

#[test]
fn detects_toctou_replacement_and_skips_deletion() {
    let dir = TempDir::new().unwrap();
    let target = dir.path().join("swap.txt");
    fs::write(&target, b"original").unwrap();

    let inspected = vec![paths::inspect_path(target.to_str().unwrap()).unwrap()];

    // Replace file with a different inode.
    fs::remove_file(&target).unwrap();
    fs::write(&target, b"replacement").unwrap();

    let new_ino = fs::symlink_metadata(&target).unwrap().ino();
    assert_ne!(new_ino, inspected[0].id.ino);

    let cancel = AtomicBool::new(false);
    let summary = engine::delete_targets("del-toctou", &inspected, vec![], &cancel, |_| {});
    assert_eq!(summary.deleted_items, 0);
    assert!(summary.failed_count >= 1);
    assert_eq!(summary.failed_items[0].code, "TOCTOU_MISMATCH");
    assert_eq!(
        summary.failed_items[0].reason_code.as_deref(),
        Some("TOCTOU_TARGET_REPLACED")
    );
    assert!(target.exists());
    assert_eq!(fs::read(&target).unwrap(), b"replacement");
}

#[test]
fn cancel_before_delete_leaves_files_untouched() {
    let dir = TempDir::new().unwrap();
    let file = dir.path().join("keep.txt");
    fs::write(&file, b"keep me").unwrap();

    let inspected = vec![paths::inspect_path(file.to_str().unwrap()).unwrap()];
    let cancel = AtomicBool::new(true);

    let mut saw_cancelled = false;
    let summary = engine::delete_targets("del-cancel", &inspected, vec![], &cancel, |ev| {
        if matches!(ev, DeleteEvent::Cancelled(_)) {
            saw_cancelled = true;
        }
    });

    assert!(summary.cancelled);
    assert!(saw_cancelled);
    assert_eq!(summary.deleted_items, 0);
    assert!(file.exists());
}

#[test]
fn continuous_drops_accumulate_across_all_four_source_combinations() {
    let combinations = [
        (DropSource::Window, DropSource::Window),
        (DropSource::Window, DropSource::Dock),
        (DropSource::Dock, DropSource::Window),
        (DropSource::Dock, DropSource::Dock),
    ];

    for (first, second) in combinations {
        let dir = TempDir::new().unwrap();
        let a = dir.path().join("a.txt");
        let b = dir.path().join("b.txt");
        fs::write(&a, b"aaa").unwrap();
        fs::write(&b, b"bbbb").unwrap();

        let jobs = Jobs::new();
        // Frontend ready for hot accumulation.
        assert!(jobs.take_pending().is_none());

        let o1 = jobs
            .register_drop(first, vec![a.to_string_lossy().into_owned()])
            .unwrap();
        assert!(o1.emit);
        assert_eq!(o1.batch.batch_id, 1);

        let o2 = jobs
            .register_drop(second, vec![b.to_string_lossy().into_owned()])
            .unwrap();
        assert!(o2.emit);
        assert_eq!(o2.batch.batch_id, 2);
        assert_eq!(o2.batch.paths.len(), 2);

        // Scan is read-only and does NOT consume grants.
        let (scan_acc, scan_rej, scan_cancel) = jobs
            .begin_scan("scan", o2.batch.batch_id, o2.batch.paths.clone())
            .unwrap();
        assert_eq!(scan_acc.len(), 2);
        assert!(scan_rej.is_empty());
        let scan_sum = engine::scan_targets("scan", &scan_acc, scan_rej, &scan_cancel, |_| {});
        assert_eq!(scan_sum.total_files, 2);
        jobs.finish_job("scan", false);

        // Delete consumes grants and deletes both accumulated targets.
        let (del_acc, del_rej, del_cancel) = jobs
            .begin_delete("del", o2.batch.batch_id, o2.batch.paths.clone())
            .unwrap();
        let del_sum = engine::delete_targets("del", &del_acc, del_rej, &del_cancel, |_| {});
        jobs.finish_job("del", true);

        assert_eq!(del_sum.deleted_files, 2);
        assert!(!a.exists() && !b.exists());

        // Grants are consumed; reusing old batch id must fail.
        assert!(
            jobs.begin_delete("del-2", o2.batch.batch_id, vec![])
                .is_err()
        );
    }
}

#[test]
fn stale_parent_directory_does_not_swallow_freshly_dropped_child() {
    let dir = TempDir::new().unwrap();
    let parent = dir.path().join("parent");
    fs::create_dir(&parent).unwrap();
    fs::write(parent.join("old.txt"), b"old").unwrap();

    let jobs = Jobs::new();
    let _ = jobs.take_pending();

    let o1 = jobs
        .register_drop(
            DropSource::Window,
            vec![parent.to_string_lossy().into_owned()],
        )
        .unwrap();
    assert_eq!(o1.batch.batch_id, 1);

    // Replace parent directory externally with a new inode and a sibling + target child.
    fs::remove_dir_all(&parent).unwrap();
    fs::create_dir(&parent).unwrap();
    let child = parent.join("fresh-child.txt");
    let sibling = parent.join("keep-sibling.txt");
    fs::write(&child, b"fresh").unwrap();
    fs::write(&sibling, b"keep").unwrap();

    // Drop the child explicitly -> combined batch contains [stale parent, fresh child].
    let o2 = jobs
        .register_drop(
            DropSource::Window,
            vec![child.to_string_lossy().into_owned()],
        )
        .unwrap();
    assert_eq!(o2.batch.batch_id, 2);
    assert_eq!(o2.batch.paths.len(), 2);

    // Scan: authorize BEFORE folding -> parent rejected as INVALID_PATH, child accepted!
    let (scan_acc, scan_rej, _) = jobs
        .begin_scan("scan", o2.batch.batch_id, o2.batch.paths.clone())
        .unwrap();
    assert_eq!(scan_acc.len(), 1);
    assert_eq!(scan_acc[0].target.name, "fresh-child.txt");
    assert_eq!(scan_rej.len(), 1);
    assert_eq!(scan_rej[0].code, RejectCode::InvalidPath);
    jobs.finish_job("scan", false);

    // Note: scan pruned stale parent from staged_paths; re-drop parent test isn't needed for delete:
    // Verify delete works on fresh child and leaves replaced parent + sibling intact.
    let (del_acc, del_rej, del_cancel) = jobs
        .begin_delete("del", o2.batch.batch_id, o2.batch.paths.clone())
        .unwrap();
    let del_sum = engine::delete_targets("del", &del_acc, del_rej, &del_cancel, |_| {});
    jobs.finish_job("del", true);

    assert_eq!(del_sum.deleted_files, 1);
    assert!(!child.exists());
    assert!(parent.exists());
    assert!(sibling.exists());

    // Also test delete-first directly without prior scan pruning:
    let parent2 = dir.path().join("parent2");
    fs::create_dir(&parent2).unwrap();
    let o3 = jobs
        .register_drop(
            DropSource::Window,
            vec![parent2.to_string_lossy().into_owned()],
        )
        .unwrap();
    fs::remove_dir_all(&parent2).unwrap();
    fs::create_dir(&parent2).unwrap();
    let child2 = parent2.join("child2.txt");
    let sibling2 = parent2.join("sibling2.txt");
    fs::write(&child2, b"c2").unwrap();
    fs::write(&sibling2, b"s2").unwrap();

    let o4 = jobs
        .register_drop(
            DropSource::Window,
            vec![child2.to_string_lossy().into_owned()],
        )
        .unwrap();
    assert!(o4.batch.batch_id > o3.batch.batch_id);
    let (acc4, rej4, cancel4) = jobs
        .begin_delete("del-4", o4.batch.batch_id, o4.batch.paths.clone())
        .unwrap();
    assert_eq!(acc4.len(), 1);
    assert_eq!(rej4.len(), 1);
    assert_eq!(rej4[0].code, RejectCode::InvalidPath);
    let sum4 = engine::delete_targets("del-4", &acc4, rej4, &cancel4, |_| {});
    jobs.finish_job("del-4", true);

    assert_eq!(sum4.deleted_files, 1);
    assert_eq!(sum4.failed_count, 1);
    assert_eq!(sum4.failed_items[0].code, "INVALID_PATH");
    assert!(!child2.exists());
    assert!(parent2.exists());
    assert!(sibling2.exists());
}

#[test]
fn clear_grants_rejects_stale_batch_and_allows_idempotent_empty() {
    let dir = TempDir::new().unwrap();
    let a = dir.path().join("a.txt");
    let b = dir.path().join("b.txt");
    fs::write(&a, b"a").unwrap();
    fs::write(&b, b"b").unwrap();

    let jobs = Jobs::new();
    let _ = jobs.take_pending();
    // No active batch -> idempotent Ok(())
    assert!(jobs.clear_grants(1).is_ok());

    let o1 = jobs
        .register_drop(DropSource::Window, vec![a.to_string_lossy().into_owned()])
        .unwrap();
    let o2 = jobs
        .register_drop(DropSource::Window, vec![b.to_string_lossy().into_owned()])
        .unwrap();

    // Stale clear_grants(1) MUST return Err and preserve batch 2.
    assert!(jobs.clear_grants(o1.batch.batch_id).is_err());

    // Batch 2 is still authorized.
    let (acc, _, _) = jobs
        .begin_scan("scan-2", o2.batch.batch_id, o2.batch.paths.clone())
        .unwrap();
    assert_eq!(acc.len(), 2);
    jobs.finish_job("scan-2", false);

    // Matching clear_grants(2) succeeds and clears state.
    assert!(jobs.clear_grants(o2.batch.batch_id).is_ok());
    // Repeated clear_grants(2) is idempotent Ok(()).
    assert!(jobs.clear_grants(o2.batch.batch_id).is_ok());
    assert!(
        jobs.begin_scan("scan-3", o2.batch.batch_id, o2.batch.paths)
            .is_err()
    );
}

#[test]
fn drop_during_active_delete_returns_batch_id_zero_and_preserves_state() {
    let dir = TempDir::new().unwrap();
    let a = dir.path().join("a.txt");
    let b = dir.path().join("b.txt");
    fs::write(&a, b"a").unwrap();
    fs::write(&b, b"b").unwrap();

    let jobs = Jobs::new();
    let _ = jobs.take_pending();
    let o1 = jobs
        .register_drop(DropSource::Window, vec![a.to_string_lossy().into_owned()])
        .unwrap();

    let _ = jobs
        .begin_delete("del-active", o1.batch.batch_id, o1.batch.paths)
        .unwrap();

    // During delete: drop returns batch_id = 0 without altering active state.
    let during = jobs
        .register_drop(DropSource::Dock, vec![b.to_string_lossy().into_owned()])
        .unwrap();
    assert_eq!(during.batch.batch_id, 0);
    assert!(during.emit);

    // Close guard blocks close during active delete.
    assert!(!jobs.prepare_close());
    // Clearing grants during active delete fails.
    assert!(jobs.clear_grants(o1.batch.batch_id).is_err());

    jobs.finish_job("del-active", true);

    // After delete finishes, next drop gets a new positive batch id and does NOT include `a`.
    let after = jobs
        .register_drop(DropSource::Window, vec![b.to_string_lossy().into_owned()])
        .unwrap();
    assert!(after.batch.batch_id > o1.batch.batch_id);
    assert_eq!(after.batch.paths, vec![b.to_string_lossy().into_owned()]);
}

#[test]
fn cold_start_handoff_preserves_rejected_once_and_prevents_batch_id_reuse() {
    let dir = TempDir::new().unwrap();
    let a = dir.path().join("a.txt");
    let b = dir.path().join("b.txt");
    let c = dir.path().join("c.txt");
    fs::write(&a, b"a").unwrap();
    fs::write(&b, b"b").unwrap();
    fs::write(&c, b"c").unwrap();

    let jobs = Jobs::new();

    // Dock drop before frontend ready: valid `a` + protected `/System`.
    let dock = jobs
        .register_drop(
            DropSource::Dock,
            vec![a.to_string_lossy().into_owned(), "/System".to_owned()],
        )
        .unwrap();
    assert!(!dock.emit);
    assert_eq!(dock.batch.batch_id, 1);

    // Window drop arrives BEFORE take_pending_paths(): emits batch 2 with [a, /System, b]
    // AND stores it as pending for replay (deduped by batchId) with pending_emitted = true.
    let win = jobs
        .register_drop(DropSource::Window, vec![b.to_string_lossy().into_owned()])
        .unwrap();
    assert!(win.emit);
    assert_eq!(win.batch.batch_id, 2);
    assert_eq!(
        win.batch.paths,
        vec![
            a.to_string_lossy().into_owned(),
            "/System".to_owned(),
            b.to_string_lossy().into_owned()
        ]
    );

    // Another cold-start Dock drop before take_pending_paths() MUST advance batch id (not reuse 2!).
    let dock2 = jobs
        .register_drop(DropSource::Dock, vec![c.to_string_lossy().into_owned()])
        .unwrap();
    assert!(!dock2.emit);
    assert_eq!(dock2.batch.batch_id, 3);

    // take_pending_paths returns batch 3 once and marks frontend ready.
    let pending = jobs.take_pending().unwrap();
    assert_eq!(pending.batch_id, 3);
    assert!(jobs.take_pending().is_none());

    // Subsequent hot drop does NOT replay `/System` and keeps [a, b, c] accumulated.
    let d = dir.path().join("d.txt");
    fs::write(&d, b"d").unwrap();
    let hot = jobs
        .register_drop(DropSource::Window, vec![d.to_string_lossy().into_owned()])
        .unwrap();
    assert!(hot.emit);
    assert_eq!(hot.batch.batch_id, 4);
    assert!(!hot.batch.paths.iter().any(|p| p == "/System"));
    assert_eq!(hot.batch.paths.len(), 4);

    // Close before take_pending clears pending + emitted state too.
    let jobs2 = Jobs::new();
    let _ = jobs2.register_drop(DropSource::Dock, vec![a.to_string_lossy().into_owned()]);
    let _ = jobs2.register_drop(DropSource::Window, vec![b.to_string_lossy().into_owned()]);
    assert!(jobs2.prepare_close());
    assert!(jobs2.take_pending().is_none());
}

#[test]
fn prepare_close_cancels_running_scans_and_clears_grants() {
    let dir = TempDir::new().unwrap();
    let a = dir.path().join("a.txt");
    fs::write(&a, b"a").unwrap();

    let jobs = Jobs::new();
    let _ = jobs.take_pending();
    let o = jobs
        .register_drop(DropSource::Window, vec![a.to_string_lossy().into_owned()])
        .unwrap();
    let (_, _, cancel) = jobs
        .begin_scan("scan-open", o.batch.batch_id, o.batch.paths.clone())
        .unwrap();

    assert!(!cancel.load(Ordering::Relaxed));
    assert!(jobs.prepare_close());
    assert!(cancel.load(Ordering::Relaxed));
    assert!(
        jobs.begin_scan("scan-after", o.batch.batch_id, o.batch.paths)
            .is_err()
    );
}

#[test]
fn window_gate_coordinates_cold_start_idempotency_and_retries_on_failure() {
    let gate = WindowGate::new();
    let calls = Arc::new(AtomicUsize::new(0));

    // Before ready: Opened / Reopen must NOT show blank window.
    assert!(!gate.show_if_ready(|| {
        calls.fetch_add(1, Ordering::SeqCst);
        true
    }));
    assert_eq!(calls.load(Ordering::SeqCst), 0);
    assert!(!gate.is_ready());
    assert!(!gate.is_shown());

    // First reveal fails (e.g., native w.show() returns Err): ready becomes true, shown stays false.
    assert!(!gate.reveal_once(|| {
        calls.fetch_add(1, Ordering::SeqCst);
        false
    }));
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert!(gate.is_ready());
    assert!(!gate.is_shown());

    // Fallback timer retries and succeeds!
    assert!(gate.reveal_once(|| {
        calls.fetch_add(1, Ordering::SeqCst);
        true
    }));
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    assert!(gate.is_shown());

    // Subsequent reveal_once (StrictMode duplicate / redundant fallback) is a no-op.
    assert!(!gate.reveal_once(|| {
        calls.fetch_add(1, Ordering::SeqCst);
        true
    }));
    assert_eq!(calls.load(Ordering::SeqCst), 2);

    // After ready, Reopen / hot Opened CAN re-show and focus the window.
    assert!(gate.show_if_ready(|| {
        calls.fetch_add(1, Ordering::SeqCst);
        true
    }));
    assert_eq!(calls.load(Ordering::SeqCst), 3);
}

#[test]
fn ipc_json_contract_matches_leda_11_without_dry_run() {
    let summary = DeleteSummary {
        job_id: "j1".into(),
        deleted_items: 3,
        deleted_files: 2,
        deleted_dirs: 1,
        deleted_symlinks: 0,
        total_items: 3,
        freed_bytes: 42,
        failed_count: 0,
        failed_items: vec![],
        cancelled: false,
        elapsed_ms: 10,
    };
    let val = serde_json::to_value(&summary).unwrap();
    assert!(val.get("dryRun").is_none());
    assert!(val.get("dry_run").is_none());
    assert_eq!(val["jobId"], "j1");
    assert_eq!(val["deletedItems"], 3);

    let phase_json = serde_json::to_value(DeletePhase::DeletingFiles).unwrap();
    assert_eq!(phase_json, "deleting_files");
    assert_eq!(
        serde_json::to_value(DeletePhase::RemovingDirs).unwrap(),
        "removing_dirs"
    );
    assert_eq!(
        serde_json::to_value(DeletePhase::Scanning).unwrap(),
        "scanning"
    );
    assert_eq!(serde_json::to_value(DeletePhase::Done).unwrap(), "done");

    let ev = DeleteEvent::Completed(summary);
    let ev_val = serde_json::to_value(&ev).unwrap();
    assert_eq!(ev_val["event"], "completed");
    assert!(ev_val["data"].get("dryRun").is_none());

    let blocked = serde_json::to_value(CloseBlockedPayload { reason: "deleting" }).unwrap();
    assert_eq!(blocked, serde_json::json!({ "reason": "deleting" }));

    let scan_ev = ScanEvent::Progress(crate::model::ScanProgress {
        job_id: "s1".into(),
        scanned_items: 1,
        scanned_files: 1,
        scanned_dirs: 0,
        scanned_symlinks: 0,
        total_bytes: 10,
        elapsed_ms: 1,
    });
    let scan_val = serde_json::to_value(&scan_ev).unwrap();
    assert_eq!(scan_val["event"], "progress");
    assert_eq!(scan_val["data"]["jobId"], "s1");
}

#[test]
fn top_level_symlink_to_dir_deletes_only_symlink() {
    let dir = TempDir::new().unwrap();
    let real_dir = dir.path().join("real-dir");
    let real_file = real_dir.join("stay.txt");
    let link = dir.path().join("link-dir");
    fs::create_dir(&real_dir).unwrap();
    fs::write(&real_file, b"keep").unwrap();
    symlink(&real_dir, &link).unwrap();

    let inspected = vec![paths::inspect_path(link.to_str().unwrap()).unwrap()];
    assert_eq!(inspected[0].target.kind, TargetKind::Symlink);

    let cancel = AtomicBool::new(false);
    let sum = engine::delete_targets("del-sym", &inspected, vec![], &cancel, |_| {});
    assert_eq!(sum.deleted_symlinks, 1);
    assert_eq!(sum.deleted_dirs, 0);
    assert_eq!(sum.deleted_files, 0);
    assert_eq!(sum.failed_count, 0);
    assert!(!link.exists() && fs::symlink_metadata(&link).is_err());
    assert!(real_file.exists());
}

#[test]
fn replaces_historical_file_between_drops_without_refreshing_grant() {
    let dir = TempDir::new().unwrap();
    let a = dir.path().join("a.txt");
    let b = dir.path().join("b.txt");
    fs::write(&a, b"old-a").unwrap();
    fs::write(&b, b"b").unwrap();

    let jobs = Jobs::new();
    let _ = jobs.take_pending();
    let _ = jobs.register_drop(DropSource::Window, vec![a.to_string_lossy().into_owned()]);

    // Externally replace `a`
    fs::remove_file(&a).unwrap();
    fs::write(&a, b"new-a").unwrap();

    // Drop `b` only -> MUST NOT refresh grant for `a`.
    let o2 = jobs
        .register_drop(DropSource::Window, vec![b.to_string_lossy().into_owned()])
        .unwrap();
    let (scan_acc, scan_rej, _) = jobs
        .begin_scan("s", o2.batch.batch_id, o2.batch.paths.clone())
        .unwrap();
    assert_eq!(scan_acc.len(), 1);
    assert_eq!(scan_acc[0].target.name, "b.txt");
    assert_eq!(scan_rej.len(), 1);
    assert_eq!(scan_rej[0].code, RejectCode::InvalidPath);
    jobs.finish_job("s", false);

    // Next drop `c` no longer carries stale `a` (pruned by scan).
    let c = dir.path().join("c.txt");
    fs::write(&c, b"c").unwrap();
    let o3 = jobs
        .register_drop(DropSource::Window, vec![c.to_string_lossy().into_owned()])
        .unwrap();
    assert!(!o3.batch.paths.iter().any(|p| p.ends_with("a.txt")));
    assert_eq!(o3.batch.paths.len(), 2);

    // Explicitly re-dropping `a` DOES refresh grant for `a`.
    let o4 = jobs
        .register_drop(DropSource::Window, vec![a.to_string_lossy().into_owned()])
        .unwrap();
    let (acc4, rej4, _) = jobs
        .begin_scan("s4", o4.batch.batch_id, o4.batch.paths)
        .unwrap();
    assert_eq!(acc4.len(), 3);
    assert!(rej4.is_empty());
    jobs.finish_job("s4", false);
}

#[test]
fn cold_start_window_drop_replays_once_via_take_pending_with_same_batch_id() {
    let dir = TempDir::new().unwrap();
    let a = dir.path().join("a.txt");
    let b = dir.path().join("b.txt");
    fs::write(&a, b"a").unwrap();
    fs::write(&b, b"b").unwrap();

    let jobs = Jobs::new();
    let o = jobs
        .register_drop(
            DropSource::Window,
            vec![
                a.to_string_lossy().into_owned(),
                "/System".to_owned(),
                b.to_string_lossy().into_owned(),
            ],
        )
        .unwrap();
    assert!(o.emit);
    assert_eq!(o.batch.batch_id, 1);

    let replayed = jobs.take_pending().unwrap();
    assert_eq!(replayed, o.batch);
    assert!(jobs.take_pending().is_none());

    // Subsequent hot drop does NOT replay `/System`.
    let c = dir.path().join("c.txt");
    fs::write(&c, b"c").unwrap();
    let hot = jobs
        .register_drop(DropSource::Window, vec![c.to_string_lossy().into_owned()])
        .unwrap();
    assert_eq!(hot.batch.batch_id, 2);
    assert!(!hot.batch.paths.iter().any(|p| p == "/System"));
    assert_eq!(hot.batch.paths.len(), 3);
}

#[test]
fn deletes_deep_nested_directories_bottom_up_and_handles_empty_drop() {
    let jobs = Jobs::new();
    assert!(jobs.register_drop(DropSource::Window, vec![]).is_none());
    assert!(jobs.register_drop(DropSource::Dock, vec![]).is_none());

    let dir = TempDir::new().unwrap();
    let root = dir.path().join("deep");
    let leaf = root.join("l1/l2/l3/l4/l5");
    fs::create_dir_all(&leaf).unwrap();
    fs::write(leaf.join("end.dat"), b"end").unwrap();
    fs::write(root.join("l1/mid.dat"), b"mid").unwrap();

    let inspected = vec![paths::inspect_path(root.to_str().unwrap()).unwrap()];
    let cancel = AtomicBool::new(false);
    let mut all_fps_valid = true;
    let sum = engine::delete_targets("del-deep", &inspected, vec![], &cancel, |ev| {
        if let DeleteEvent::Progress(p) = ev
            && (!p.files_per_sec.is_finite() || p.files_per_sec < 0.0)
        {
            all_fps_valid = false;
        }
    });
    assert!(all_fps_valid);
    assert_eq!(sum.deleted_dirs, 6);
    assert_eq!(sum.deleted_files, 2);
    assert_eq!(sum.failed_count, 0);
    assert!(!root.exists());
}

#[cfg(target_os = "macos")]
#[test]
fn blocks_case_insensitive_protected_paths_and_allows_symlink_target() {
    let mut protected = vec![
        "/applications".to_owned(),
        "/APPLICATIONS".to_owned(),
        "/library".to_owned(),
        "/system".to_owned(),
        "/system/library".to_owned(),
        "/SYSTEM/Library/CoreServices".to_owned(),
        "/users".to_owned(),
        "/USERS".to_owned(),
        "/users/someone".to_owned(),
        "/Users/SOMEONE".to_owned(),
        "/private/ETC".to_owned(),
        "/private/TMP".to_owned(),
        "/VAR/folders".to_owned(),
        "/BIN/ls".to_owned(),
        "/USR/bin".to_owned(),
        "/OPT".to_owned(),
        "/VOLUMES".to_owned(),
    ];

    if let Some(home) = std::env::var_os("HOME") {
        let h = Path::new(&home);
        let h_str = h.to_string_lossy();
        protected.push(h_str.to_ascii_lowercase());
        protected.push(h_str.to_ascii_uppercase());
        for child in [
            "desktop",
            "DOCUMENTS",
            "downloads",
            "library",
            "pictures",
            "movies",
            "music",
            "public",
            "applications",
            ".trash",
            ".SSH",
            ".config",
        ] {
            protected.push(h.join(child).to_string_lossy().into_owned());
        }
    }

    let result = paths::validate_paths(&protected);
    assert!(
        result.accepted.is_empty(),
        "expected no case-varied protected paths accepted, got: {:?}",
        result.accepted
    );
    for rej in &result.rejected {
        assert_eq!(
            rej.code,
            RejectCode::ProtectedPath,
            "path {} should be PROTECTED_PATH, got {:?}",
            rej.original_path,
            rej.code
        );
    }

    // Similar non-protected prefixes must remain unprotected.
    assert!(!paths::is_protected_path(Path::new("/applications-test")));
    assert!(!paths::is_protected_path(Path::new(
        "/users/someone/desktop-backup"
    )));

    // Symlink pointing to a case-varied protected path must still be accepted as a symlink
    // and only the symlink itself may be deleted.
    let dir = TempDir::new().unwrap();
    let link_path = dir.path().join("link-to-lower-system");
    symlink("/system", &link_path).unwrap();

    let sym_result = paths::validate_paths(&[link_path.to_string_lossy().into_owned()]);
    assert_eq!(sym_result.accepted.len(), 1);
    assert!(sym_result.rejected.is_empty());
    assert_eq!(sym_result.accepted[0].kind, TargetKind::Symlink);

    let inspected = vec![paths::inspect_path(link_path.to_str().unwrap()).unwrap()];
    let cancel = AtomicBool::new(false);
    let summary = engine::delete_targets("del-sym-case", &inspected, vec![], &cancel, |_| {});
    assert_eq!(summary.deleted_symlinks, 1);
    assert_eq!(summary.failed_count, 0);
    assert!(fs::symlink_metadata(&link_path).is_err());
    assert!(Path::new("/System").exists());

    // Symlinked parent into a case-varied protected subtree must still be rejected.
    let parent_link = dir.path().join("sys-lower-parent");
    symlink("/system", &parent_link).unwrap();
    let blocked_child = parent_link.join("library");
    let blocked_res = paths::validate_paths(&[blocked_child.to_string_lossy().into_owned()]);
    assert!(blocked_res.accepted.is_empty());
    assert_eq!(blocked_res.rejected.len(), 1);
    assert_eq!(blocked_res.rejected[0].code, RejectCode::ProtectedPath);
}

#[test]
fn delete_targets_skips_duplicate_or_nested_rejected_entries() {
    let dir = TempDir::new().unwrap();
    let parent = dir.path().join("parent");
    let child = parent.join("child.txt");
    fs::create_dir(&parent).unwrap();
    fs::write(&child, b"nested").unwrap();

    let jobs = Jobs::new();
    let _ = jobs.take_pending();
    let parent_str = parent.to_string_lossy().into_owned();
    let child_str = child.to_string_lossy().into_owned();
    let batch = jobs
        .register_drop(
            DropSource::Window,
            vec![parent_str.clone(), child_str.clone()],
        )
        .unwrap();

    // Pass both nested child and exact duplicate parent directly to begin_delete.
    let (acc, rej, cancel) = jobs
        .begin_delete(
            "del-nested",
            batch.batch.batch_id,
            vec![parent_str.clone(), child_str, parent_str],
        )
        .unwrap();
    assert_eq!(acc.len(), 1);
    assert_eq!(rej.len(), 2);
    assert!(rej.iter().all(|r| r.code == RejectCode::DuplicateOrNested));

    let summary = engine::delete_targets("del-nested", &acc, rej, &cancel, |_| {});
    jobs.finish_job("del-nested", true);

    assert_eq!(summary.deleted_dirs, 1);
    assert_eq!(summary.deleted_files, 1);
    assert_eq!(summary.failed_count, 0);
    assert!(summary.failed_items.is_empty());
    assert!(!parent.exists());

    // Real rejections alongside DUPLICATE_OR_NESTED must still be reported as failures.
    let mixed_rejected = vec![
        crate::model::RejectedTarget {
            original_path: "/tmp/dup".into(),
            normalized_path: "/tmp/dup".into(),
            code: RejectCode::DuplicateOrNested,
            reason: "dup".into(),
            reason_code: Some("DUPLICATE_PATH".into()),
        },
        crate::model::RejectedTarget {
            original_path: "/tmp/missing".into(),
            normalized_path: "/tmp/missing".into(),
            code: RejectCode::NotFound,
            reason: "missing".into(),
            reason_code: Some("NOT_FOUND".into()),
        },
    ];
    let mixed_sum = engine::delete_targets(
        "del-mixed-rej",
        &[],
        mixed_rejected,
        &AtomicBool::new(false),
        |_| {},
    );
    assert_eq!(mixed_sum.failed_count, 1);
    assert_eq!(mixed_sum.failed_items.len(), 1);
    assert_eq!(mixed_sum.failed_items[0].code, "NOT_FOUND");
    assert_eq!(
        mixed_sum.failed_items[0].reason_code.as_deref(),
        Some("NOT_FOUND")
    );
}

fn is_root_user() -> bool {
    std::process::Command::new("id")
        .arg("-u")
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim() == "0")
        .unwrap_or(false)
}

#[test]
fn rejected_target_and_item_error_reason_code_json_contract() {
    let with_code = crate::model::RejectedTarget {
        original_path: "/System".into(),
        normalized_path: "/System".into(),
        code: RejectCode::ProtectedPath,
        reason: "protected".into(),
        reason_code: Some("PROTECTED_SYSTEM_SUBTREE".into()),
    };
    let val = serde_json::to_value(&with_code).unwrap();
    assert_eq!(val["code"], "PROTECTED_PATH");
    assert_eq!(val["reason"], "protected");
    assert_eq!(val["reasonCode"], "PROTECTED_SYSTEM_SUBTREE");

    let without_code = crate::model::RejectedTarget {
        reason_code: None,
        ..with_code
    };
    let val = serde_json::to_value(&without_code).unwrap();
    assert!(val.get("reasonCode").is_none());

    let item = crate::model::ItemError {
        path: "/tmp/x".into(),
        code: "TOCTOU_MISMATCH".into(),
        message: "msg".into(),
        reason_code: Some("TOCTOU_FILE_CHANGED".into()),
    };
    let val = serde_json::to_value(&item).unwrap();
    assert_eq!(val["code"], "TOCTOU_MISMATCH");
    assert_eq!(val["reasonCode"], "TOCTOU_FILE_CHANGED");

    let item_without = crate::model::ItemError {
        reason_code: None,
        ..item
    };
    let val = serde_json::to_value(&item_without).unwrap();
    assert!(val.get("reasonCode").is_none());
}

#[test]
fn path_rejection_reason_codes_are_stable() {
    for raw in ["", "/tmp/zapdrop\0null"] {
        let rej = paths::inspect_path(raw).unwrap_err();
        assert_eq!(rej.code, RejectCode::InvalidPath);
        assert_eq!(rej.reason_code.as_deref(), Some("EMPTY_OR_NULL_PATH"));
    }

    let rel = paths::inspect_path("relative/file.txt").unwrap_err();
    assert_eq!(rel.code, RejectCode::InvalidPath);
    assert_eq!(rel.reason_code.as_deref(), Some("RELATIVE_PATH"));

    let trav = paths::inspect_path("/tmp/foo/../bar").unwrap_err();
    assert_eq!(trav.code, RejectCode::InvalidPath);
    assert_eq!(trav.reason_code.as_deref(), Some("PARENT_DIR_TRAVERSAL"));

    let exact = paths::inspect_path("/").unwrap_err();
    assert_eq!(exact.code, RejectCode::ProtectedPath);
    assert_eq!(exact.reason_code.as_deref(), Some("PROTECTED_SYSTEM_EXACT"));

    let exact_app = paths::inspect_path("/Applications").unwrap_err();
    assert_eq!(
        exact_app.reason_code.as_deref(),
        Some("PROTECTED_SYSTEM_EXACT")
    );

    let subtree = paths::inspect_path("/System/Library").unwrap_err();
    assert_eq!(subtree.code, RejectCode::ProtectedPath);
    assert_eq!(
        subtree.reason_code.as_deref(),
        Some("PROTECTED_SYSTEM_SUBTREE")
    );

    let user_home = paths::inspect_path("/Users/someone").unwrap_err();
    assert_eq!(user_home.code, RejectCode::ProtectedPath);
    assert_eq!(
        user_home.reason_code.as_deref(),
        Some("PROTECTED_USER_HOME")
    );

    if let Some(home) = std::env::var_os("HOME")
        && !home.is_empty()
    {
        let h = Path::new(&home);
        let home_str = h.to_string_lossy().into_owned();
        let home_rej = paths::inspect_path(&home_str).unwrap_err();
        assert_eq!(home_rej.reason_code.as_deref(), Some("PROTECTED_USER_HOME"));
        let top_str = h.join("Desktop").to_string_lossy().into_owned();
        let top_rej = paths::inspect_path(&top_str).unwrap_err();
        assert_eq!(
            top_rej.reason_code.as_deref(),
            Some("PROTECTED_USER_TOP_DIR")
        );
    }

    let missing = format!("/tmp/zapdrop-missing-reason-code-{}", std::process::id());
    let missing_rej = paths::inspect_path(&missing).unwrap_err();
    assert_eq!(missing_rej.code, RejectCode::NotFound);
    assert_eq!(missing_rej.reason_code.as_deref(), Some("NOT_FOUND"));
}

#[test]
fn path_inspection_reason_codes_cover_metadata_and_special_files() {
    let dir = TempDir::new().unwrap();

    let plain = dir.path().join("plain.txt");
    fs::write(&plain, b"x").unwrap();
    let child_of_file = plain.join("child");
    let rej = paths::inspect_path(child_of_file.to_str().unwrap()).unwrap_err();
    assert_eq!(rej.code, RejectCode::InvalidPath);
    assert_eq!(rej.reason_code.as_deref(), Some("METADATA_UNREADABLE"));

    let sock = dir.path().join("sock");
    let listener = std::os::unix::net::UnixListener::bind(&sock).unwrap();
    let rej = paths::inspect_path(sock.to_str().unwrap()).unwrap_err();
    assert_eq!(rej.code, RejectCode::InvalidPath);
    assert_eq!(rej.reason_code.as_deref(), Some("SPECIAL_FILE_UNSUPPORTED"));
    drop(listener);

    if !is_root_user() {
        let locked = dir.path().join("locked");
        let child = locked.join("child.txt");
        fs::create_dir(&locked).unwrap();
        fs::write(&child, b"hidden").unwrap();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        let rej = paths::inspect_path(child.to_str().unwrap()).unwrap_err();
        let _ = fs::set_permissions(&locked, fs::Permissions::from_mode(0o755));
        assert_eq!(rej.code, RejectCode::InvalidPath);
        assert_eq!(
            rej.reason_code.as_deref(),
            Some("METADATA_PERMISSION_DENIED")
        );
    }
}

#[test]
fn duplicate_and_nested_rejections_use_stable_reason_codes() {
    let dir = TempDir::new().unwrap();
    let parent = dir.path().join("parent");
    let child = parent.join("child.txt");
    fs::create_dir(&parent).unwrap();
    fs::write(&child, b"x").unwrap();

    let parent_str = parent.to_string_lossy().into_owned();
    let child_str = child.to_string_lossy().into_owned();
    let result = paths::validate_paths(&[parent_str.clone(), parent_str, child_str]);
    assert_eq!(result.accepted.len(), 1);
    assert_eq!(result.rejected.len(), 2);
    assert!(
        result
            .rejected
            .iter()
            .all(|r| r.code == RejectCode::DuplicateOrNested)
    );
    let codes: Vec<Option<&str>> = result
        .rejected
        .iter()
        .map(|r| r.reason_code.as_deref())
        .collect();
    assert!(codes.contains(&Some("DUPLICATE_PATH")));
    assert!(codes.contains(&Some("NESTED_IN_PARENT")));
}

#[test]
fn authorization_rejections_use_stable_reason_codes() {
    let dir = TempDir::new().unwrap();
    let a = dir.path().join("a.txt");
    let b = dir.path().join("b.txt");
    let c = dir.path().join("c.txt");
    fs::write(&a, b"a").unwrap();
    fs::write(&b, b"b").unwrap();
    fs::write(&c, b"c").unwrap();

    let jobs = Jobs::new();
    let _ = jobs.take_pending();
    let _ = jobs.register_drop(DropSource::Window, vec![a.to_string_lossy().into_owned()]);

    // Replace `a` after it was granted.
    fs::remove_file(&a).unwrap();
    fs::write(&a, b"a-new").unwrap();

    let o2 = jobs
        .register_drop(DropSource::Window, vec![b.to_string_lossy().into_owned()])
        .unwrap();
    let (accepted, rejected, _) = jobs
        .begin_scan(
            "scan-reason-codes",
            o2.batch.batch_id,
            vec![
                a.to_string_lossy().into_owned(),
                b.to_string_lossy().into_owned(),
                c.to_string_lossy().into_owned(),
            ],
        )
        .unwrap();
    jobs.finish_job("scan-reason-codes", false);

    assert_eq!(accepted.len(), 1);
    assert_eq!(accepted[0].target.name, "b.txt");
    assert_eq!(rejected.len(), 2);

    let stale = rejected
        .iter()
        .find(|r| r.normalized_path.ends_with("/a.txt"))
        .unwrap();
    assert_eq!(stale.code, RejectCode::InvalidPath);
    assert_eq!(
        stale.reason_code.as_deref(),
        Some("TARGET_CHANGED_AFTER_DROP")
    );

    let unauthorized = rejected
        .iter()
        .find(|r| r.normalized_path.ends_with("/c.txt"))
        .unwrap();
    assert_eq!(unauthorized.code, RejectCode::InvalidPath);
    assert_eq!(
        unauthorized.reason_code.as_deref(),
        Some("UNAUTHORIZED_PATH")
    );
}

#[test]
fn scan_errors_report_stable_reason_codes() {
    let dir = TempDir::new().unwrap();

    let file = dir.path().join("changed.txt");
    fs::write(&file, b"old").unwrap();
    let file_inspected = paths::inspect_path(file.to_str().unwrap()).unwrap();
    fs::remove_file(&file).unwrap();
    fs::write(&file, b"new").unwrap();

    let link = dir.path().join("changed-link");
    symlink(&file, &link).unwrap();
    let link_inspected = paths::inspect_path(link.to_str().unwrap()).unwrap();
    fs::remove_file(&link).unwrap();
    symlink(dir.path(), &link).unwrap();

    let target_dir = dir.path().join("changed-dir");
    fs::create_dir(&target_dir).unwrap();
    let dir_inspected = paths::inspect_path(target_dir.to_str().unwrap()).unwrap();
    fs::remove_dir(&target_dir).unwrap();
    fs::create_dir(&target_dir).unwrap();

    let removed_parent = dir.path().join("removed-parent");
    fs::create_dir(&removed_parent).unwrap();
    let orphan = removed_parent.join("orphan.txt");
    fs::write(&orphan, b"x").unwrap();
    let orphan_inspected = paths::inspect_path(orphan.to_str().unwrap()).unwrap();
    fs::remove_dir_all(&removed_parent).unwrap();

    let file_path = file.to_string_lossy().into_owned();
    let link_path = link.to_string_lossy().into_owned();
    let dir_path = target_dir.to_string_lossy().into_owned();
    let orphan_path = orphan.to_string_lossy().into_owned();

    let inspected = vec![
        file_inspected,
        link_inspected,
        dir_inspected,
        orphan_inspected,
    ];
    let cancel = AtomicBool::new(false);
    let summary = engine::scan_targets("scan-reason-codes", &inspected, vec![], &cancel, |_| {});

    assert_eq!(summary.scan_error_count, 4);
    let by_path: std::collections::HashMap<&str, &crate::model::ItemError> = summary
        .scan_errors
        .iter()
        .map(|e| (e.path.as_str(), e))
        .collect();

    let file_err = by_path.get(file_path.as_str()).unwrap();
    assert_eq!(file_err.code, "TOCTOU_MISMATCH");
    assert_eq!(file_err.reason_code.as_deref(), Some("TOCTOU_FILE_CHANGED"));

    let link_err = by_path.get(link_path.as_str()).unwrap();
    assert_eq!(link_err.code, "TOCTOU_MISMATCH");
    assert_eq!(
        link_err.reason_code.as_deref(),
        Some("TOCTOU_SYMLINK_CHANGED")
    );

    let dir_err = by_path.get(dir_path.as_str()).unwrap();
    assert_eq!(dir_err.code, "TOCTOU_MISMATCH");
    assert_eq!(dir_err.reason_code.as_deref(), Some("TOCTOU_DIR_CHANGED"));

    let orphan_err = by_path.get(orphan_path.as_str()).unwrap();
    assert_eq!(orphan_err.code, "IO_ERROR");
    assert_eq!(
        orphan_err.reason_code.as_deref(),
        Some("OPEN_PARENT_FAILED")
    );
}

#[test]
fn delete_errors_report_stable_reason_codes() {
    let dir = TempDir::new().unwrap();
    let cancel = AtomicBool::new(false);

    let replaced_dir = dir.path().join("replaced-dir");
    fs::create_dir(&replaced_dir).unwrap();
    fs::write(replaced_dir.join("old.txt"), b"old").unwrap();
    let replaced_inspected = paths::inspect_path(replaced_dir.to_str().unwrap()).unwrap();
    fs::remove_dir_all(&replaced_dir).unwrap();
    fs::create_dir(&replaced_dir).unwrap();
    fs::write(replaced_dir.join("fresh.txt"), b"fresh").unwrap();

    let sum = engine::delete_targets(
        "del-replaced-dir",
        &[replaced_inspected],
        vec![],
        &cancel,
        |_| {},
    );
    assert_eq!(sum.deleted_items, 0);
    assert_eq!(sum.failed_count, 1);
    assert_eq!(sum.failed_items[0].code, "TOCTOU_MISMATCH");
    assert_eq!(
        sum.failed_items[0].reason_code.as_deref(),
        Some("TOCTOU_DIR_REPLACED")
    );
    assert!(replaced_dir.join("fresh.txt").exists());

    let removed_parent = dir.path().join("removed-parent");
    fs::create_dir(&removed_parent).unwrap();
    let orphan = removed_parent.join("orphan.txt");
    fs::write(&orphan, b"x").unwrap();
    let orphan_inspected = paths::inspect_path(orphan.to_str().unwrap()).unwrap();
    fs::remove_dir_all(&removed_parent).unwrap();

    let sum = engine::delete_targets("del-orphan", &[orphan_inspected], vec![], &cancel, |_| {});
    assert_eq!(sum.deleted_items, 0);
    assert_eq!(sum.failed_count, 1);
    assert_eq!(sum.failed_items[0].code, "IO_ERROR");
    assert_eq!(
        sum.failed_items[0].reason_code.as_deref(),
        Some("OPEN_PARENT_FAILED")
    );

    // Pre-rejected items pass through the original validation reason_code.
    let rej = paths::inspect_path("/System").unwrap_err();
    assert_eq!(rej.reason_code.as_deref(), Some("PROTECTED_SYSTEM_SUBTREE"));
    let sum = engine::delete_targets("del-passthrough", &[], vec![rej], &cancel, |_| {});
    assert_eq!(sum.failed_count, 1);
    assert_eq!(sum.failed_items[0].code, "PROTECTED_PATH");
    assert_eq!(
        sum.failed_items[0].reason_code.as_deref(),
        Some("PROTECTED_SYSTEM_SUBTREE")
    );
}

#[test]
fn command_errors_use_zapdrop_err_prefix() {
    assert_eq!(
        crate::app::ERR_LOCK_UNAVAILABLE,
        "ZAPDROP_ERR:LOCK_UNAVAILABLE"
    );
    assert_eq!(
        crate::app::ERR_REVOKE_BLOCKED_BY_DELETE,
        "ZAPDROP_ERR:REVOKE_BLOCKED_BY_DELETE"
    );
    assert_eq!(
        crate::app::ERR_DELETE_IN_PROGRESS,
        "ZAPDROP_ERR:DELETE_IN_PROGRESS"
    );
    assert_eq!(crate::app::ERR_BATCH_EXPIRED, "ZAPDROP_ERR:BATCH_EXPIRED");
    assert_eq!(crate::app::ERR_JOB_ID_EXISTS, "ZAPDROP_ERR:JOB_ID_EXISTS");
    assert_eq!(
        crate::app::revoke_stale_batch_err(7),
        "ZAPDROP_ERR:REVOKE_STALE_BATCH:7"
    );
    assert_eq!(
        crate::app::task_failed_err("SCAN_TASK_FAILED", "boom"),
        "ZAPDROP_ERR:SCAN_TASK_FAILED:boom"
    );
    assert_eq!(
        crate::app::task_failed_err("DELETE_TASK_FAILED", "boom"),
        "ZAPDROP_ERR:DELETE_TASK_FAILED:boom"
    );

    let dir = TempDir::new().unwrap();
    let a = dir.path().join("a.txt");
    let b = dir.path().join("b.txt");
    fs::write(&a, b"a").unwrap();
    fs::write(&b, b"b").unwrap();

    let jobs = Jobs::new();
    let _ = jobs.take_pending();
    let o1 = jobs
        .register_drop(DropSource::Window, vec![a.to_string_lossy().into_owned()])
        .unwrap();
    let o2 = jobs
        .register_drop(DropSource::Window, vec![b.to_string_lossy().into_owned()])
        .unwrap();

    assert_eq!(
        jobs.clear_grants(o1.batch.batch_id).unwrap_err(),
        format!("ZAPDROP_ERR:REVOKE_STALE_BATCH:{}", o2.batch.batch_id)
    );
    assert_eq!(
        jobs.begin_scan("wrong-batch", 999, vec![]).unwrap_err(),
        "ZAPDROP_ERR:BATCH_EXPIRED"
    );

    let _job = jobs
        .begin_scan("dup-job", o2.batch.batch_id, o2.batch.paths.clone())
        .unwrap();
    assert_eq!(
        jobs.begin_scan("dup-job", o2.batch.batch_id, o2.batch.paths.clone())
            .unwrap_err(),
        "ZAPDROP_ERR:JOB_ID_EXISTS"
    );
    jobs.finish_job("dup-job", false);

    let _del = jobs
        .begin_delete("del-job", o2.batch.batch_id, o2.batch.paths.clone())
        .unwrap();
    assert_eq!(
        jobs.clear_grants(o2.batch.batch_id).unwrap_err(),
        "ZAPDROP_ERR:REVOKE_BLOCKED_BY_DELETE"
    );
    assert_eq!(
        jobs.begin_scan("during-delete", o2.batch.batch_id, o2.batch.paths.clone())
            .unwrap_err(),
        "ZAPDROP_ERR:DELETE_IN_PROGRESS"
    );
    assert_eq!(
        jobs.begin_delete("during-delete", o2.batch.batch_id, o2.batch.paths.clone())
            .unwrap_err(),
        "ZAPDROP_ERR:DELETE_IN_PROGRESS"
    );
    jobs.finish_job("del-job", true);
    assert_eq!(
        jobs.begin_scan("after-delete", o2.batch.batch_id, o2.batch.paths)
            .unwrap_err(),
        "ZAPDROP_ERR:BATCH_EXPIRED"
    );
}
