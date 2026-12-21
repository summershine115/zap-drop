export type TargetKind = "file" | "directory" | "symlink";

export type RejectionCode =
  | "PROTECTED_PATH"
  | "NOT_FOUND"
  | "INVALID_PATH"
  | "DUPLICATE_OR_NESTED";

export interface DropBatch {
  batchId: number;
  paths: string[];
}

export interface CloseBlockedPayload {
  reason: "deleting";
}

export interface ValidatedTarget {
  originalPath: string;
  normalizedPath: string;
  name: string;
  kind: TargetKind;
}

export interface RejectedTarget {
  originalPath: string;
  normalizedPath: string;
  code: RejectionCode;
  reason: string;
  reasonCode?: string;
}

export interface ValidationResult {
  accepted: ValidatedTarget[];
  rejected: RejectedTarget[];
}

export interface ItemError {
  path: string;
  code: string;
  message: string;
  reasonCode?: string;
}

export interface ScanProgress {
  jobId: string;
  scannedItems: number;
  scannedFiles: number;
  scannedDirs: number;
  scannedSymlinks: number;
  totalBytes: number;
  elapsedMs: number;
}

export interface ScanSummary {
  jobId: string;
  targets: ValidatedTarget[];
  rejected: RejectedTarget[];
  totalItems: number;
  totalFiles: number;
  totalDirs: number;
  totalSymlinks: number;
  totalBytes: number;
  scanErrors: ItemError[];
  scanErrorCount: number;
  cancelled: boolean;
  elapsedMs: number;
}

export type ScanEvent =
  | { event: "progress"; data: ScanProgress }
  | { event: "completed"; data: ScanSummary }
  | { event: "cancelled"; data: ScanSummary };

export type DeletePhase =
  | "scanning"
  | "deleting_files"
  | "removing_dirs"
  | "done";

export interface DeleteProgress {
  jobId: string;
  phase: DeletePhase;
  deletedItems: number;
  totalItems: number;
  failedCount: number;
  freedBytes: number;
  filesPerSec: number;
  elapsedMs: number;
}

export interface DeleteSummary {
  jobId: string;
  deletedItems: number;
  deletedFiles: number;
  deletedDirs: number;
  deletedSymlinks: number;
  totalItems: number;
  freedBytes: number;
  failedCount: number;
  failedItems: ItemError[];
  failedItemsTruncated?: boolean;
  rejected?: RejectedTarget[];
  cancelled: boolean;
  elapsedMs: number;
  avgFilesPerSec?: number;
}

export type DeleteEvent =
  | { event: "progress"; data: DeleteProgress }
  | { event: "completed"; data: DeleteSummary }
  | { event: "cancelled"; data: DeleteSummary };
