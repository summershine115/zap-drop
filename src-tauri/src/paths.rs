use std::collections::HashSet;
use std::io::ErrorKind;
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};

use crate::model::{
    FileId, InspectedTarget, RejectCode, RejectedTarget, TargetKind, ValidatedTarget,
    ValidationResult,
};

const EXACT_PROTECTED_SYSTEM: &[&str] = &[
    "/",
    "/Applications",
    "/Library",
    "/Users",
    "/Volumes",
    "/tmp",
    "/private",
    "/private/tmp",
    "/var",
    "/private/var",
    "/var/folders",
    "/private/var/folders",
    "/home",
    "/opt",
];

const SUBTREE_PROTECTED_SYSTEM: &[&str] = &[
    "/System",
    "/bin",
    "/sbin",
    "/usr",
    "/etc",
    "/private/etc",
    "/dev",
    "/cores",
    "/Network",
];

const EXACT_PROTECTED_HOME_CHILDREN: &[&str] = &[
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
    ".ssh",
    ".gnupg",
    ".config",
];

pub fn validate_paths(paths: &[String]) -> ValidationResult {
    let mut candidates = Vec::new();
    let mut rejected = Vec::new();

    for raw in paths {
        match inspect_path(raw) {
            Ok(item) => candidates.push(item),
            Err(err) => rejected.push(err),
        }
    }

    let (accepted, folded_rejected) = dedupe_and_fold(candidates);
    rejected.extend(folded_rejected);

    ValidationResult {
        accepted: accepted.into_iter().map(|item| item.target).collect(),
        rejected,
    }
}

pub fn inspect_many(paths: &[String]) -> Vec<Result<InspectedTarget, RejectedTarget>> {
    paths.iter().map(|raw| inspect_path(raw)).collect()
}

pub fn inspect_path(raw: &str) -> Result<InspectedTarget, RejectedTarget> {
    if raw.is_empty() || raw.contains('\0') {
        return Err(reject(
            raw,
            raw,
            RejectCode::InvalidPath,
            "EMPTY_OR_NULL_PATH",
            "路径为空或包含非法空字符",
        ));
    }

    let path = Path::new(raw);
    if !path.is_absolute() {
        return Err(reject(
            raw,
            raw,
            RejectCode::InvalidPath,
            "RELATIVE_PATH",
            "仅支持绝对路径，请从 Finder 或 Dock 拖入项目",
        ));
    }

    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::RootDir => normalized.push(component.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                return Err(reject(
                    raw,
                    raw,
                    RejectCode::InvalidPath,
                    "PARENT_DIR_TRAVERSAL",
                    "包含 '..' 的路径已被安全策略拒绝，请直接拖入目标",
                ));
            }
            Component::Normal(part) => normalized.push(part),
            Component::Prefix(_) => {
                return Err(reject(
                    raw,
                    raw,
                    RejectCode::InvalidPath,
                    "UNSUPPORTED_PREFIX",
                    "不支持的路径前缀格式",
                ));
            }
        }
    }

    let normalized_str = path_to_string(&normalized);

    // Check normalized path against protected critical directories before touching the filesystem.
    if let Some((reason_code, reason)) = protected_reason(&normalized) {
        return Err(reject(
            raw,
            &normalized_str,
            RejectCode::ProtectedPath,
            reason_code,
            reason,
        ));
    }

    // Resolve only the parent directory (never the leaf symlink!) so macOS firmlinks/symlinks
    // like `/var -> /private/var` or `/tmp -> /private/tmp` or symlinked parents into `/System`
    // are accurately matched against protected rules.
    if let (Some(parent), Some(leaf)) = (normalized.parent(), normalized.file_name())
        && let Ok(canon_parent) = std::fs::canonicalize(parent)
    {
        let resolved_leaf_path = canon_parent.join(leaf);
        if let Some((reason_code, reason)) = protected_reason(&resolved_leaf_path) {
            return Err(reject(
                raw,
                &normalized_str,
                RejectCode::ProtectedPath,
                reason_code,
                reason,
            ));
        }
    }

    let meta = match std::fs::symlink_metadata(&normalized) {
        Ok(m) => m,
        Err(err) => {
            let (code, reason_code, reason) = match err.kind() {
                ErrorKind::NotFound => (
                    RejectCode::NotFound,
                    "NOT_FOUND",
                    "目标不存在或已被移动/删除",
                ),
                ErrorKind::PermissionDenied => (
                    RejectCode::InvalidPath,
                    "METADATA_PERMISSION_DENIED",
                    "没有权限读取目标元数据",
                ),
                _ => (
                    RejectCode::InvalidPath,
                    "METADATA_UNREADABLE",
                    "无法读取目标元数据",
                ),
            };
            return Err(reject(raw, &normalized_str, code, reason_code, reason));
        }
    };

    let ft = meta.file_type();
    let kind = if ft.is_symlink() {
        TargetKind::Symlink
    } else if ft.is_dir() {
        TargetKind::Directory
    } else if ft.is_file() {
        TargetKind::File
    } else {
        // FIFOs, sockets, device nodes are treated cautiously as non-symlink files only if safe;
        // disallow special OS device/socket entries to avoid surprising side effects.
        return Err(reject(
            raw,
            &normalized_str,
            RejectCode::InvalidPath,
            "SPECIAL_FILE_UNSUPPORTED",
            "不支持直接删除该特殊文件系统对象",
        ));
    };

    let name = normalized
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| normalized_str.clone());

    let id = FileId {
        dev: meta.dev(),
        ino: meta.ino(),
    };

    Ok(InspectedTarget {
        target: ValidatedTarget {
            original_path: raw.to_owned(),
            normalized_path: normalized_str,
            name,
            kind,
        },
        id,
    })
}

/// Deduplicates exact paths and folds descendants contained inside accepted `Directory` targets.
/// Callers performing authorized operations MUST filter out unauthorized/stale items *before*
/// calling this function so an invalid parent cannot swallow a valid explicitly dropped child.
pub fn dedupe_and_fold(
    mut candidates: Vec<InspectedTarget>,
) -> (Vec<InspectedTarget>, Vec<RejectedTarget>) {
    candidates.sort_by(|a, b| {
        let depth_a = Path::new(&a.target.normalized_path).components().count();
        let depth_b = Path::new(&b.target.normalized_path).components().count();
        depth_a
            .cmp(&depth_b)
            .then_with(|| a.target.normalized_path.cmp(&b.target.normalized_path))
    });

    let mut accepted: Vec<InspectedTarget> = Vec::with_capacity(candidates.len());
    let mut accepted_paths: Vec<(PathBuf, TargetKind)> = Vec::with_capacity(candidates.len());
    let mut seen_exact: HashSet<String> = HashSet::with_capacity(candidates.len());
    let mut rejected = Vec::new();

    for item in candidates {
        let norm = &item.target.normalized_path;
        if seen_exact.contains(norm) {
            rejected.push(reject(
                &item.target.original_path,
                norm,
                RejectCode::DuplicateOrNested,
                "DUPLICATE_PATH",
                "重复的路径，已合并处理",
            ));
            continue;
        }

        let item_path = Path::new(norm);
        let contained_by_parent = accepted_paths.iter().any(|(parent, kind)| {
            *kind == TargetKind::Directory && item_path != parent && item_path.starts_with(parent)
        });

        if contained_by_parent {
            rejected.push(reject(
                &item.target.original_path,
                norm,
                RejectCode::DuplicateOrNested,
                "NESTED_IN_PARENT",
                "已被父目录包含，将随父目录一并处理",
            ));
            continue;
        }

        seen_exact.insert(norm.clone());
        accepted_paths.push((item_path.to_path_buf(), item.target.kind));
        accepted.push(item);
    }

    (accepted, rejected)
}

pub fn is_protected_path(path: &Path) -> bool {
    protected_reason(path).is_some()
}

pub fn protected_reason(path: &Path) -> Option<(&'static str, &'static str)> {
    if let Some(hit) = protected_reason_against_roots(path) {
        return Some(hit);
    }

    // Also compare home directories when HOME env var is set.
    if let Some(home_os) = std::env::var_os("HOME")
        && !home_os.is_empty()
    {
        let home = normalize_lexical(Path::new(&home_os));
        if let Some(hit) = protected_reason_for_home(path, &home) {
            return Some(hit);
        }
        if let Ok(canon_home) = std::fs::canonicalize(&home)
            && !paths_equal(&canon_home, &home)
            && let Some(hit) = protected_reason_for_home(path, &canon_home)
        {
            return Some(hit);
        }
    }

    None
}

fn protected_reason_against_roots(path: &Path) -> Option<(&'static str, &'static str)> {
    for &exact in EXACT_PROTECTED_SYSTEM {
        if paths_equal(path, Path::new(exact)) {
            return Some(("PROTECTED_SYSTEM_EXACT", "系统关键目录，已硬性禁止删除"));
        }
    }

    for &prefix in SUBTREE_PROTECTED_SYSTEM {
        if path_starts_with(path, Path::new(prefix)) {
            return Some((
                "PROTECTED_SYSTEM_SUBTREE",
                "受保护的系统目录或其子项，已硬性禁止删除",
            ));
        }
    }

    // Protect direct user home folders like `/Users/<username>` (depth == 3: `/`, `Users`, `<user>`).
    if let Some(mut comps) = strip_path_prefix(path, Path::new("/Users"))
        && matches!(comps.next(), Some(Component::Normal(_)))
        && comps.next().is_none()
    {
        return Some(("PROTECTED_USER_HOME", "用户主目录，已硬性禁止删除"));
    }

    None
}

fn protected_reason_for_home(path: &Path, home: &Path) -> Option<(&'static str, &'static str)> {
    if paths_equal(path, home) {
        return Some(("PROTECTED_USER_HOME", "用户主目录，已硬性禁止删除"));
    }

    for &child in EXACT_PROTECTED_HOME_CHILDREN {
        if paths_equal(path, &home.join(child)) {
            return Some(("PROTECTED_USER_TOP_DIR", "用户顶层关键目录，已硬性禁止删除"));
        }
    }

    None
}

#[cfg(target_os = "macos")]
fn components_eq(a: Component<'_>, b: Component<'_>) -> bool {
    match (a, b) {
        (Component::Normal(lhs), Component::Normal(rhs)) => lhs
            .as_encoded_bytes()
            .eq_ignore_ascii_case(rhs.as_encoded_bytes()),
        _ => a == b,
    }
}

#[cfg(not(target_os = "macos"))]
fn components_eq(a: Component<'_>, b: Component<'_>) -> bool {
    a == b
}

fn paths_equal(a: &Path, b: &Path) -> bool {
    let mut lhs = a.components();
    let mut rhs = b.components();
    loop {
        match (lhs.next(), rhs.next()) {
            (Some(x), Some(y)) if components_eq(x, y) => continue,
            (None, None) => return true,
            _ => return false,
        }
    }
}

fn strip_path_prefix<'a>(path: &'a Path, prefix: &Path) -> Option<std::path::Components<'a>> {
    let mut path_comps = path.components();
    for expected in prefix.components() {
        let actual = path_comps.next()?;
        if !components_eq(actual, expected) {
            return None;
        }
    }
    Some(path_comps)
}

fn path_starts_with(path: &Path, prefix: &Path) -> bool {
    strip_path_prefix(path, prefix).is_some()
}

fn normalize_lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::RootDir => out.push(component.as_os_str()),
            Component::CurDir => {}
            Component::Normal(part) => out.push(part),
            Component::ParentDir => {
                out.pop();
            }
            Component::Prefix(_) => {}
        }
    }
    if out.as_os_str().is_empty() {
        PathBuf::from("/")
    } else {
        out
    }
}

fn path_to_string(path: &Path) -> String {
    let s = path.to_string_lossy();
    if s.is_empty() {
        "/".to_owned()
    } else {
        s.into_owned()
    }
}

fn reject(
    original: &str,
    normalized: &str,
    code: RejectCode,
    reason_code: &str,
    reason: &str,
) -> RejectedTarget {
    RejectedTarget {
        original_path: original.to_owned(),
        normalized_path: normalized.to_owned(),
        code,
        reason: reason.to_owned(),
        reason_code: Some(reason_code.to_owned()),
    }
}
