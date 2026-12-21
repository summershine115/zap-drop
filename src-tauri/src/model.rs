use serde::{Deserialize, Serialize};

pub const MAX_ERROR_ITEMS: usize = 200;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct FileId {
    pub dev: u64,
    pub ino: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TargetKind {
    File,
    Directory,
    Symlink,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidatedTarget {
    pub original_path: String,
    pub normalized_path: String,
    pub name: String,
    pub kind: TargetKind,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RejectCode {
    ProtectedPath,
    NotFound,
    InvalidPath,
    DuplicateOrNested,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RejectedTarget {
    pub original_path: String,
    pub normalized_path: String,
    pub code: RejectCode,
    pub reason: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason_code: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationResult {
    pub accepted: Vec<ValidatedTarget>,
    pub rejected: Vec<RejectedTarget>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemError {
    pub path: String,
    pub code: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason_code: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DropBatch {
    pub batch_id: u64,
    pub paths: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloseBlockedPayload {
    pub reason: &'static str,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub job_id: String,
    pub scanned_items: u64,
    pub scanned_files: u64,
    pub scanned_dirs: u64,
    pub scanned_symlinks: u64,
    pub total_bytes: u64,
    pub elapsed_ms: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummary {
    pub job_id: String,
    pub targets: Vec<ValidatedTarget>,
    pub rejected: Vec<RejectedTarget>,
    pub total_items: u64,
    pub total_files: u64,
    pub total_dirs: u64,
    pub total_symlinks: u64,
    pub total_bytes: u64,
    pub scan_errors: Vec<ItemError>,
    pub scan_error_count: u64,
    pub cancelled: bool,
    pub elapsed_ms: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "event", content = "data")]
pub enum ScanEvent {
    Progress(ScanProgress),
    Completed(ScanSummary),
    Cancelled(ScanSummary),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeletePhase {
    Scanning,
    DeletingFiles,
    RemovingDirs,
    Done,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteProgress {
    pub job_id: String,
    pub phase: DeletePhase,
    pub deleted_items: u64,
    pub total_items: u64,
    pub failed_count: u64,
    pub freed_bytes: u64,
    pub files_per_sec: f64,
    pub elapsed_ms: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteSummary {
    pub job_id: String,
    pub deleted_items: u64,
    pub deleted_files: u64,
    pub deleted_dirs: u64,
    pub deleted_symlinks: u64,
    pub total_items: u64,
    pub freed_bytes: u64,
    pub failed_count: u64,
    pub failed_items: Vec<ItemError>,
    pub cancelled: bool,
    pub elapsed_ms: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "event", content = "data")]
pub enum DeleteEvent {
    Progress(DeleteProgress),
    Completed(DeleteSummary),
    Cancelled(DeleteSummary),
}

#[derive(Clone, Debug)]
pub struct InspectedTarget {
    pub target: ValidatedTarget,
    pub id: FileId,
}
