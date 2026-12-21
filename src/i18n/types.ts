import type { DeletePhase, RejectionCode, TargetKind } from "../types/ipc";

export type Locale = "zh-CN" | "en";

export type RevocationReasonKey =
  | "default"
  | "supersededBatch"
  | "scanCancelled"
  | "scanFailed"
  | "deleteFailed";

export type NoticeDescriptor =
  | { kind: "dropIgnoredDuringDelete"; count: number }
  | { kind: "oldBatchRevoked" }
  | { kind: "scanCancelled" }
  | { kind: "scanFailed"; rawError: string }
  | { kind: "deleteFailed"; rawError: string }
  | { kind: "cancelNotMatched" }
  | { kind: "cancelFailed"; rawError: string }
  | { kind: "closeWindowFailed"; rawError: string }
  | { kind: "initOpenedPathsFailed"; rawError: string }
  | { kind: "readPendingFailed"; rawError: string }
  | { kind: "closeBlockedDuringDelete" };

export type RejectedReasonCode =
  | "EMPTY_OR_NULL_PATH"
  | "RELATIVE_PATH"
  | "PARENT_DIR_TRAVERSAL"
  | "UNSUPPORTED_PREFIX"
  | "PROTECTED_SYSTEM_EXACT"
  | "PROTECTED_SYSTEM_SUBTREE"
  | "PROTECTED_USER_HOME"
  | "PROTECTED_USER_TOP_DIR"
  | "NOT_FOUND"
  | "METADATA_PERMISSION_DENIED"
  | "METADATA_UNREADABLE"
  | "SPECIAL_FILE_UNSUPPORTED"
  | "DUPLICATE_PATH"
  | "NESTED_IN_PARENT"
  | "TARGET_CHANGED_AFTER_DROP"
  | "UNAUTHORIZED_PATH";

export type ItemErrorReasonCode =
  | "OPEN_PARENT_FAILED"
  | "TOCTOU_FILE_CHANGED"
  | "TOCTOU_SYMLINK_CHANGED"
  | "TOCTOU_DIR_CHANGED"
  | "TOCTOU_TARGET_REPLACED"
  | "TOCTOU_DIR_REPLACED"
  | "TOCTOU_PARENT_CHANGED"
  | "TOCTOU_ROOT_PARENT_CHANGED"
  | "TOCTOU_DIR_CHAIN_REPLACED"
  | "TOCTOU_FILE_REPLACED"
  | "CROSS_DEVICE"
  | "EMPTY_DIR_CHAIN"
  | "PERMISSION_DENIED"
  | "NOT_FOUND"
  | "DIR_NOT_EMPTY"
  | "IS_A_DIRECTORY"
  | "INVALID_PATH"
  | "IO_ERROR";

export interface Translations {
  titlebar: {
    switchLanguageLabel: string;
    switchLanguageTitle: string;
    status: {
      revokeFailed: string;
      revoking: string;
      scanning: string;
      confirm: string;
      blocked: string;
      deleting: string;
      cancelled: string;
      partialFailed: string;
      completed: string;
    };
  };
  notice: {
    dismissLabel: string;
    revocationFailed: (detail: string) => string;
    revocationRetryFallback: string;
    dropIgnoredDuringDelete: (count: number) => string;
    oldBatchRevoked: string;
    scanCancelled: string;
    scanFailed: (detail: string) => string;
    deleteFailed: (detail: string) => string;
    cancelNotMatched: string;
    cancelFailed: (detail: string) => string;
    closeWindowFailed: (detail: string) => string;
    initOpenedPathsFailed: (detail: string) => string;
    readPendingFailed: (detail: string) => string;
    closeBlockedDuringDelete: string;
  };
  overlay: {
    deletingTitle: string;
    deletingSubtitle: string;
    revokingTitle: string;
    revokingSubtitle: string;
    appendTitle: (count: number | null) => string;
    appendSubtitle: string;
    newListTitle: (count: number | null) => string;
    newListSubtitle: string;
  };
  dropzone: {
    ariaLabel: string;
    headlineIdleStrong1: string;
    headlineIdleMiddle: string;
    headlineIdleStrong2: string;
    headlineDragStrong: string;
    headlineDragCountSuffix: (count: number) => string;
    headlineDragDefaultSuffix: string;
    subtitleDragging: string;
    subtitleIdle: string;
  };
  scanning: {
    ariaLabel: string;
    title: string;
    subtitle: (pathCount: number) => string;
    metricScanned: string;
    metricTopLevel: (pathCount: number) => string;
    metricSize: string;
    metricElapsed: (duration: string) => string;
    readOnlyNote: string;
    footerNote: string;
    cancelling: string;
    cancel: string;
  };
  confirm: {
    ariaLabel: string;
    titleConfirm: string;
    titleEmpty: string;
    subtitleRevoking: string;
    subtitleRevokeFailed: string;
    subtitleValid: string;
    subtitleAllRejected: string;
    metricItems: string;
    metricSize: string;
    metricTopLevel: (count: number) => string;
    symlinkCallout: string;
    targetsTitle: string;
    rejectedTitle: string;
    itemCount: (count: number) => string;
    scanErrorsSummary: (count: number) => string;
    closeWindow: string;
    deletePermanently: string;
    retryRevoke: string;
    revoking: string;
    cancel: string;
    backToDropzone: string;
  };
  deleting: {
    ariaLabel: string;
    progressAriaLabel: string;
    title: string;
    progressItems: (deleted: string, total: string) => string;
    progressPreparing: string;
    metricDeleted: string;
    metricSize: string;
    metricSpeed: string;
    metricElapsed: string;
    logicSizeNote: string;
    liveFailureNote: (count: number) => string;
    footerNote: string;
    cancelling: string;
    cancel: string;
  };
  result: {
    ariaLabel: string;
    titleCancelled: string;
    titlePartialFailed: string;
    titleFailed: string;
    titleNoneDeleted: string;
    titleCompleted: string;
    subtitleRevoking: string;
    subtitleRevokeFailed: string;
    subtitleCancelled: string;
    subtitleFailed: string;
    subtitleNoneDeleted: string;
    subtitleCompleted: string;
    metricDeleted: string;
    metricSize: string;
    metricFailed: string;
    metricElapsed: string;
    avgSpeed: (speed: string) => string;
    logicSizeNote: string;
    rejectedTitle: string;
    itemCount: (count: number) => string;
    failedDetailsSummary: (shown: string, total: string) => string;
    truncationNote: (shown: string, omitted: string) => string;
    closeWindow: string;
    retryRevoke: string;
    cleaningUp: string;
    continueDrop: string;
  };
  revoking: {
    ariaLabel: string;
    progressAriaLabel: string;
    titlePending: string;
    titleFailed: string;
    subtitleFailed: string;
    reasons: Record<RevocationReasonKey, string>;
    closeWindow: string;
    revoking: string;
    retryRevoke: string;
  };
  format: {
    deletePhase: Record<DeletePhase, string>;
    rejectionCode: Record<RejectionCode, string>;
    targetKind: Record<TargetKind, string>;
    itemErrorCode: Record<string, string>;
    breakdownFile: (count: number) => string;
    breakdownDir: (count: number) => string;
    breakdownSymlink: (count: number) => string;
    breakdownEmpty: string;
  };
  errors: {
    unknown: string;
    rejectedReasons: Record<RejectedReasonCode, string>;
    itemErrorReasons: Record<ItemErrorReasonCode, string>;
    backendCommandErrors: {
      LOCK_UNAVAILABLE: string;
      REVOKE_BLOCKED_BY_DELETE: string;
      REVOKE_STALE_BATCH: (detail?: string) => string;
      DELETE_IN_PROGRESS: string;
      BATCH_EXPIRED: string;
      JOB_ID_EXISTS: string;
      SCAN_TASK_FAILED: (detail?: string) => string;
      DELETE_TASK_FAILED: (detail?: string) => string;
    };
  };
}
