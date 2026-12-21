import type { Translations } from "./types";

const formatEnCount = (value: number): string => {
  if (!Number.isFinite(value) || value <= 0) {
    return "0";
  }
  return Math.round(value).toLocaleString("en-US");
};

const plural = (count: number, singular: string, pluralForm: string): string =>
  count === 1 ? singular : pluralForm;

export const en: Translations = {
  titlebar: {
    switchLanguageLabel: "Switch language to Chinese",
    switchLanguageTitle: "切换为中文",
    status: {
      revokeFailed: "Revoke failed",
      revoking: "Revoking",
      scanning: "Scanning",
      confirm: "Confirm",
      blocked: "Blocked",
      deleting: "Deleting",
      cancelled: "Cancelled",
      partialFailed: "Partial failure",
      completed: "Done",
    },
  },
  notice: {
    dismissLabel: "Dismiss notice",
    revocationFailed: (detail) => `Failed to revoke authorization: ${detail}`,
    revocationRetryFallback: "Please retry revoking authorization",
    dropIgnoredDuringDelete: (count) =>
      count > 0
        ? `Deletion in progress. Ignored ${formatEnCount(count)} newly dropped ${plural(count, "item", "items")}.`
        : "Deletion in progress. Ignored newly dropped items.",
    oldBatchRevoked:
      "Previous batch authorization revoked. Please drop the items again.",
    scanCancelled: "Scan cancelled. No files were deleted.",
    scanFailed: (detail) => `Scan failed: ${detail}`,
    deleteFailed: (detail) => `Deletion failed: ${detail}`,
    cancelNotMatched: "No matching running task found, or it is about to finish.",
    cancelFailed: (detail) => `Failed to cancel task: ${detail}`,
    closeWindowFailed: (detail) => `Failed to close window: ${detail}`,
    initOpenedPathsFailed: (detail) =>
      `Failed to initialize drop listener: ${detail}`,
    readPendingFailed: (detail) =>
      `Failed to read cold-start drop queue: ${detail}`,
    closeBlockedDuringDelete:
      "Deletion is in progress. Cancel it or wait for it to finish before closing the window.",
  },
  overlay: {
    deletingTitle: "Deletion in progress",
    deletingSubtitle:
      "Wait for the current deletion to finish or cancel it before adding items",
    revokingTitle: "Finish revoking previous batch",
    revokingSubtitle:
      "Wait or retry revocation before adding new targets",
    appendTitle: (count) =>
      count && count > 0
        ? `Release to add ${formatEnCount(count)} ${plural(count, "item", "items")}`
        : "Release to add to the pending list",
    appendSubtitle: "Items will merge into this batch and be re-validated",
    newListTitle: (count) =>
      count && count > 0
        ? `Release to scan ${formatEnCount(count)} new ${plural(count, "item", "items")}`
        : "Release to scan new items",
    newListSubtitle: "Starts a new pending list with safety validation",
  },
  dropzone: {
    ariaLabel: "Drop items to delete",
    headlineIdleStrong1: "Drop",
    headlineIdleMiddle: " files or folders ",
    headlineIdleStrong2: "here",
    headlineDragStrong: "Release",
    headlineDragCountSuffix: (count) =>
      ` to scan ${formatEnCount(count)} ${plural(count, "item", "items")}`,
    headlineDragDefaultSuffix: " to start safety validation",
    subtitleDragging:
      "Paths and logical size are checked first; deletion waits for confirmation",
    subtitleIdle:
      "Keep dropping to batch · Or drop onto the Dock icon for fast direct deletion",
  },
  scanning: {
    ariaLabel: "Scanning targets",
    title: "Validating and counting targets…",
    subtitle: (pathCount) =>
      `Symlinks not followed · Checking ${formatEnCount(pathCount)} ${plural(pathCount, "path", "paths")}`,
    metricScanned: "Scanned items",
    metricTopLevel: (pathCount) =>
      `${formatEnCount(pathCount)} top-level ${plural(pathCount, "input", "inputs")}`,
    metricSize: "Logical size (est.)",
    metricElapsed: (duration) => `Elapsed ${duration}`,
    readOnlyNote:
      "Scanning is read-only and never modifies or deletes files. Drop more items to merge them.",
    footerNote: "Press Esc to abort scanning anytime",
    cancelling: "Cancelling…",
    cancel: "Cancel scan",
  },
  confirm: {
    ariaLabel: "Confirm deletion targets",
    titleConfirm: "Confirm permanent deletion",
    titleEmpty: "Nothing to delete",
    subtitleRevoking: "Revoking drop authorization for this batch…",
    subtitleRevokeFailed:
      "Revocation failed. Retry revocation below before dropping new items.",
    subtitleValid:
      "Bypasses the Trash and cannot be undone; drop more items to add them",
    subtitleAllRejected:
      "All dropped paths failed safety checks and cannot be deleted",
    metricItems: "Items to delete",
    metricSize: "Logical size (est.)",
    metricTopLevel: (count) =>
      `${formatEnCount(count)} top-level ${plural(count, "target", "targets")}`,
    symlinkCallout:
      "Contains symlinks: ZapDrop removes only the link itself and never follows it.",
    targetsTitle: "Targets to delete",
    rejectedTitle: "Blocked or ignored",
    itemCount: (count) =>
      `${formatEnCount(count)} ${plural(count, "item", "items")}`,
    scanErrorsSummary: (count) =>
      `${formatEnCount(count)} read ${plural(count, "error", "errors")} during scan`,
    closeWindow: "Close window",
    deletePermanently: "Delete permanently",
    retryRevoke: "Retry revocation",
    revoking: "Revoking…",
    cancel: "Cancel",
    backToDropzone: "Back to dropzone",
  },
  deleting: {
    ariaLabel: "Deleting permanently",
    progressAriaLabel: "Deletion progress",
    title: "Deleting permanently…",
    progressItems: (deleted, total) => `${deleted} / ${total} items`,
    progressPreparing: "Preparing parallel delete queue…",
    metricDeleted: "Deleted items",
    metricSize: "Processed size (logical)",
    metricSpeed: "Live speed",
    metricElapsed: "Elapsed",
    logicSizeNote:
      "Size reflects logical file size and may differ from physical freed space with hard links or APFS clones.",
    liveFailureNote: (count) =>
      `${formatEnCount(count)} ${plural(count, "item", "items")} failed so far; remaining items continue and failures will be summarized at the end.`,
    footerNote: "Deletion in progress — avoid force quitting",
    cancelling: "Cancelling…",
    cancel: "Cancel task",
  },
  result: {
    ariaLabel: "Deletion result summary",
    titleCancelled: "Deletion cancelled",
    titlePartialFailed: "Completed with errors",
    titleFailed: "Deletion failed",
    titleNoneDeleted: "Nothing deleted",
    titleCompleted: "Deletion complete",
    subtitleRevoking: "Cleaning up this batch…",
    subtitleRevokeFailed:
      "Revocation failed. Retry revocation below before continuing.",
    subtitleCancelled:
      "Further deletion stopped. Items already deleted cannot be recovered.",
    subtitleFailed:
      "Remaining items were permanently deleted. Failed items and reasons are listed below.",
    subtitleNoneDeleted:
      "All target paths were blocked or invalid. Nothing was deleted.",
    subtitleCompleted:
      "Selected items were permanently deleted, bypassing the Trash.",
    metricDeleted: "Deleted items",
    metricSize: "Processed size (logical)",
    metricFailed: "Failed items",
    metricElapsed: "Total time",
    avgSpeed: (speed) => `Avg ${speed}`,
    logicSizeNote:
      "Size reflects logical file size and may differ from physical freed space with hard links or APFS clones.",
    rejectedTitle: "Blocked or unauthorized paths",
    itemCount: (count) =>
      `${formatEnCount(count)} ${plural(count, "item", "items")}`,
    failedDetailsSummary: (shown, total) =>
      `Failure details (showing ${shown} / ${total})`,
    truncationNote: (shown, omitted) =>
      `Showing the first ${shown} failure records; ${omitted} more are omitted to keep the UI responsive.`,
    closeWindow: "Close window",
    retryRevoke: "Retry revocation",
    cleaningUp: "Cleaning up…",
    continueDrop: "Drop more",
  },
  revoking: {
    ariaLabel: "Revoking drop authorization",
    progressAriaLabel: "Revoking drop authorization",
    titlePending: "Revoking authorization…",
    titleFailed: "Failed to revoke authorization",
    subtitleFailed:
      "The previous batch has not been revoked yet, so a new deletion cannot start. Retry revocation before dropping new items.",
    reasons: {
      default: "Notifying backend to revoke this drop authorization…",
      supersededBatch:
        "Newer batch detected. Revoking the previous batch authorization first…",
      scanCancelled: "Scan cancelled. Revoking authorization for this drop…",
      scanFailed: "Scan aborted unexpectedly. Revoking authorization for this drop…",
      deleteFailed:
        "Deletion could not finish. Revoking authorization for this drop…",
    },
    closeWindow: "Close window",
    revoking: "Revoking…",
    retryRevoke: "Retry revocation",
  },
  format: {
    deletePhase: {
      scanning: "Re-verifying paths and counting entries…",
      deleting_files: "Deleting files and symlinks in parallel…",
      removing_dirs: "Removing empty directories bottom-up…",
      done: "Summarizing deletion results…",
    },
    rejectionCode: {
      PROTECTED_PATH: "Protected path",
      NOT_FOUND: "Not found",
      INVALID_PATH: "Invalid or changed",
      DUPLICATE_OR_NESTED: "Duplicate or nested",
    },
    targetKind: {
      file: "File",
      directory: "Folder",
      symlink: "Symlink",
    },
    itemErrorCode: {
      PROTECTED_PATH: "Protected path",
      NOT_FOUND: "Not found",
      INVALID_PATH: "Invalid or changed",
      DUPLICATE_OR_NESTED: "Duplicate or nested",
      PERMISSION_DENIED: "Permission denied",
      TOCTOU_MISMATCH: "Changed",
      CROSS_DEVICE: "Cross-device",
      DIR_NOT_EMPTY: "Not empty",
      IS_A_DIRECTORY: "Is a directory",
      IO_ERROR: "I/O error",
    },
    breakdownFile: (count) =>
      `${formatEnCount(count)} ${plural(count, "file", "files")}`,
    breakdownDir: (count) =>
      `${formatEnCount(count)} ${plural(count, "folder", "folders")}`,
    breakdownSymlink: (count) =>
      `${formatEnCount(count)} ${plural(count, "symlink", "symlinks")}`,
    breakdownEmpty: "0 items",
  },
  errors: {
    unknown: "An unknown error occurred",
    rejectedReasons: {
      EMPTY_OR_NULL_PATH: "Path is empty or contains a null byte",
      RELATIVE_PATH:
        "Only absolute paths are supported. Drop items from Finder or the Dock.",
      PARENT_DIR_TRAVERSAL:
        "Paths containing '..' are rejected by safety policy. Drop the target directly.",
      UNSUPPORTED_PREFIX: "Unsupported path prefix format",
      PROTECTED_SYSTEM_EXACT:
        "Critical system directory — deletion is hard-blocked",
      PROTECTED_SYSTEM_SUBTREE:
        "Protected system directory or its contents — deletion is hard-blocked",
      PROTECTED_USER_HOME: "User home directory — deletion is hard-blocked",
      PROTECTED_USER_TOP_DIR:
        "Top-level user directory — deletion is hard-blocked",
      NOT_FOUND: "Target does not exist or has been moved/deleted",
      METADATA_PERMISSION_DENIED: "Permission denied reading target metadata",
      METADATA_UNREADABLE: "Unable to read target metadata",
      SPECIAL_FILE_UNSUPPORTED:
        "Direct deletion of this special filesystem object is not supported",
      DUPLICATE_PATH: "Duplicate path — already included in this batch",
      NESTED_IN_PARENT:
        "Already covered by a parent folder and will be processed with it",
      TARGET_CHANGED_AFTER_DROP:
        "Target changed or was replaced after dropping. Please drop it again.",
      UNAUTHORIZED_PATH:
        "This path is not authorized in the current drop batch",
    },
    itemErrorReasons: {
      OPEN_PARENT_FAILED: "Unable to open parent directory",
      TOCTOU_FILE_CHANGED: "File changed after dropping",
      TOCTOU_SYMLINK_CHANGED: "Symlink changed after dropping",
      TOCTOU_DIR_CHANGED: "Directory changed after dropping",
      TOCTOU_TARGET_REPLACED: "Target was replaced or modified after dropping",
      TOCTOU_DIR_REPLACED: "Directory was replaced or modified after dropping",
      TOCTOU_PARENT_CHANGED:
        "Parent directory changed before deletion; skipped",
      TOCTOU_ROOT_PARENT_CHANGED: "Root parent directory changed before deletion",
      TOCTOU_DIR_CHAIN_REPLACED: "Directory chain was replaced before deletion",
      TOCTOU_FILE_REPLACED: "File was replaced before deletion; skipped",
      CROSS_DEVICE: "Cross-filesystem mount point detected; safely skipped",
      EMPTY_DIR_CHAIN: "Directory chain is empty",
      PERMISSION_DENIED: "Insufficient permission to operate on this item",
      NOT_FOUND: "Item does not exist or has been moved",
      DIR_NOT_EMPTY: "Directory is not empty (some entries could not be removed)",
      IS_A_DIRECTORY: "Target is a directory, not a file",
      INVALID_PATH: "Invalid path argument",
      IO_ERROR: "Filesystem operation failed",
    },
    backendCommandErrors: {
      LOCK_UNAVAILABLE: "Internal state lock is unavailable",
      REVOKE_BLOCKED_BY_DELETE:
        "Cannot revoke the current batch while deletion is in progress",
      REVOKE_STALE_BATCH: (detail) =>
        detail
          ? `Revocation request is stale: active batch is ${detail}`
          : "Revocation request is stale. Please retry.",
      DELETE_IN_PROGRESS: "A deletion task is already running",
      BATCH_EXPIRED:
        "Batch expired or is unauthorized. Please drop targets again.",
      JOB_ID_EXISTS: "Job ID already exists. Please retry.",
      SCAN_TASK_FAILED: (detail) =>
        detail ? `Scan task failed: ${detail}` : "Scan task failed",
      DELETE_TASK_FAILED: (detail) =>
        detail ? `Delete task failed: ${detail}` : "Delete task failed",
    },
  },
};
