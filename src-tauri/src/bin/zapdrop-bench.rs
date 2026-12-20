use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use zapdrop::engine;
use zapdrop::paths;

fn usage() -> ! {
    eprintln!(
        "Usage:
  zapdrop-bench [--count N] [--dirs M]    Self-contained benchmark under /tmp/zapdrop-bench-*
  zapdrop-bench --delete <tmp-dir>        Delete an existing directory under /tmp/zapdrop-bench-*"
    );
    std::process::exit(2);
}

fn ensure_safe_bench_path(path: &Path) -> PathBuf {
    let canon = fs::canonicalize(path).unwrap_or_else(|err| {
        eprintln!("Failed to canonicalize {}: {err}", path.display());
        std::process::exit(1);
    });
    let s = canon.to_string_lossy();
    let allowed = (s.starts_with("/tmp/zapdrop-bench-")
        || s.starts_with("/private/tmp/zapdrop-bench-"))
        && !s.contains("..");
    if !allowed {
        eprintln!(
            "Refusing to touch non-benchmark path: {} (must be under /tmp/zapdrop-bench-*)",
            canon.display()
        );
        std::process::exit(1);
    }
    canon
}

fn create_fixture(root: &Path, count: usize, dirs: usize) {
    fs::create_dir_all(root).expect("create bench root");
    let num_dirs = dirs.max(1);
    for d in 0..num_dirs {
        fs::create_dir_all(root.join(format!("d{d:03}"))).expect("create subdir");
    }
    for i in 0..count {
        let dir = root.join(format!("d{:03}", i % num_dirs));
        fs::write(dir.join(format!("f{i:06}.tmp")), b"zapdrop-bench").expect("create file");
    }
}

fn count_remaining(path: &Path) -> usize {
    if !path.exists() {
        return 0;
    }
    let mut total = 1;
    if let Ok(entries) = fs::read_dir(path) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                total += count_remaining(&p);
            } else {
                total += 1;
            }
        }
    }
    total
}

fn run_delete(target: &Path) {
    let safe_target = ensure_safe_bench_path(target);
    let raw = safe_target.to_string_lossy().into_owned();
    let inspected = vec![paths::inspect_path(&raw).expect("inspect bench target")];
    let cancel = AtomicBool::new(false);

    let started = Instant::now();
    let summary = engine::delete_targets("bench", &inspected, vec![], &cancel, |_| {});
    let wall_ms = started.elapsed().as_secs_f64() * 1000.0;
    let remaining = count_remaining(&safe_target);
    let fps = if wall_ms > 0.0 {
        summary.deleted_items as f64 / (wall_ms / 1000.0)
    } else {
        0.0
    };

    println!(
        "target={} deleted_items={} files={} dirs={} symlinks={} failed={} freed_bytes={} engine_ms={} wall_ms={:.2} items_per_sec={:.0} remaining={}",
        safe_target.display(),
        summary.deleted_items,
        summary.deleted_files,
        summary.deleted_dirs,
        summary.deleted_symlinks,
        summary.failed_count,
        summary.freed_bytes,
        summary.elapsed_ms,
        wall_ms,
        fps,
        remaining
    );

    if summary.failed_count > 0 || remaining > 0 {
        std::process::exit(1);
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut count = 30_000usize;
    let mut dirs = 100usize;
    let mut delete_path: Option<PathBuf> = None;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--count" => {
                i += 1;
                count = args
                    .get(i)
                    .and_then(|s| s.parse().ok())
                    .unwrap_or_else(|| usage());
            }
            "--dirs" => {
                i += 1;
                dirs = args
                    .get(i)
                    .and_then(|s| s.parse().ok())
                    .unwrap_or_else(|| usage());
            }
            "--delete" => {
                i += 1;
                delete_path = Some(PathBuf::from(args.get(i).unwrap_or_else(|| usage())));
            }
            _ => usage(),
        }
        i += 1;
    }

    if let Some(target) = delete_path {
        run_delete(&target);
        return;
    }

    let root = PathBuf::from(format!("/tmp/zapdrop-bench-{}", std::process::id()));
    if root.exists() {
        let _ = fs::remove_dir_all(&root);
    }
    println!(
        "Creating {count} files across {dirs} dirs in {} ...",
        root.display()
    );
    create_fixture(&root, count, dirs);
    run_delete(&root);
}
