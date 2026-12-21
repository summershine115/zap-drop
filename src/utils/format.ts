import { getTranslations, type Locale, type NoticeDescriptor } from "../i18n";
import type {
  DeletePhase,
  ItemError,
  RejectedTarget,
  RejectionCode,
  TargetKind,
} from "../types/ipc";

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;
const BACKEND_ERROR_PREFIX = "ZAPDROP_ERR:";

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  if (unitIndex === 0) {
    return `${Math.round(value)} B`;
  }
  const decimals = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${BYTE_UNITS[unitIndex]}`;
}

export function formatCount(value: number, locale: Locale = "zh-CN"): string {
  if (!Number.isFinite(value) || value <= 0) {
    return "0";
  }
  return Math.round(value).toLocaleString(locale === "en" ? "en-US" : "zh-CN");
}

export function formatDuration(elapsedMs: number): string {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return "0 ms";
  }
  if (elapsedMs < 1000) {
    return `${Math.round(elapsedMs)} ms`;
  }
  const totalSeconds = elapsedMs / 1000;
  if (totalSeconds < 60) {
    return `${totalSeconds.toFixed(totalSeconds >= 10 ? 1 : 2)} s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds - minutes * 60;
  return `${minutes}m ${remainingSeconds.toFixed(1)}s`;
}

export function formatSpeed(
  filesPerSec: number,
  locale: Locale = "zh-CN",
): string {
  if (!Number.isFinite(filesPerSec) || filesPerSec <= 0) {
    return "0 files/s";
  }
  return `${formatCount(filesPerSec, locale)} files/s`;
}

export function formatDeletePhase(
  phase: DeletePhase,
  locale: Locale = "zh-CN",
): string {
  return getTranslations(locale).format.deletePhase[phase];
}

export function formatRejectionCode(
  code: RejectionCode,
  locale: Locale = "zh-CN",
): string {
  return getTranslations(locale).format.rejectionCode[code];
}

export function formatTargetKind(
  kind: TargetKind,
  locale: Locale = "zh-CN",
): string {
  return getTranslations(locale).format.targetKind[kind];
}

export function extractRawErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error.trim();
  }
  return "";
}

export function formatErrorMessage(
  error: unknown,
  locale: Locale = "zh-CN",
): string {
  const t = getTranslations(locale);
  const raw = extractRawErrorMessage(error);
  if (raw.length === 0) {
    return t.errors.unknown;
  }
  if (!raw.startsWith(BACKEND_ERROR_PREFIX)) {
    return raw;
  }

  const rest = raw.slice(BACKEND_ERROR_PREFIX.length);
  const sepIndex = rest.indexOf(":");
  const code = sepIndex === -1 ? rest : rest.slice(0, sepIndex);
  const detail = sepIndex === -1 ? undefined : rest.slice(sepIndex + 1).trim();
  const cmdErrors = t.errors.backendCommandErrors;

  switch (code) {
    case "LOCK_UNAVAILABLE":
      return cmdErrors.LOCK_UNAVAILABLE;
    case "REVOKE_BLOCKED_BY_DELETE":
      return cmdErrors.REVOKE_BLOCKED_BY_DELETE;
    case "REVOKE_STALE_BATCH":
      return cmdErrors.REVOKE_STALE_BATCH(detail || undefined);
    case "DELETE_IN_PROGRESS":
      return cmdErrors.DELETE_IN_PROGRESS;
    case "BATCH_EXPIRED":
      return cmdErrors.BATCH_EXPIRED;
    case "JOB_ID_EXISTS":
      return cmdErrors.JOB_ID_EXISTS;
    case "SCAN_TASK_FAILED":
      return cmdErrors.SCAN_TASK_FAILED(detail || undefined);
    case "DELETE_TASK_FAILED":
      return cmdErrors.DELETE_TASK_FAILED(detail || undefined);
    default:
      return raw;
  }
}

export function formatRejectedReason(
  item: Pick<RejectedTarget, "reasonCode" | "reason">,
  locale: Locale = "zh-CN",
): string {
  const t = getTranslations(locale);
  if (
    item.reasonCode &&
    Object.prototype.hasOwnProperty.call(
      t.errors.rejectedReasons,
      item.reasonCode,
    )
  ) {
    return t.errors.rejectedReasons[
      item.reasonCode as keyof typeof t.errors.rejectedReasons
    ];
  }
  return item.reason;
}

export function formatItemErrorCode(
  code: string,
  locale: Locale = "zh-CN",
): string {
  const map = getTranslations(locale).format.itemErrorCode;
  return Object.prototype.hasOwnProperty.call(map, code) ? map[code] : code;
}

export function formatItemErrorMessage(
  item: Pick<ItemError, "reasonCode" | "code" | "message">,
  locale: Locale = "zh-CN",
): string {
  const t = getTranslations(locale);
  if (item.reasonCode) {
    if (
      Object.prototype.hasOwnProperty.call(
        t.errors.itemErrorReasons,
        item.reasonCode,
      )
    ) {
      return t.errors.itemErrorReasons[
        item.reasonCode as keyof typeof t.errors.itemErrorReasons
      ];
    }
    if (
      Object.prototype.hasOwnProperty.call(
        t.errors.rejectedReasons,
        item.reasonCode,
      )
    ) {
      return t.errors.rejectedReasons[
        item.reasonCode as keyof typeof t.errors.rejectedReasons
      ];
    }
  }
  return item.message || t.errors.unknown;
}

export function formatNoticeText(
  notice: NoticeDescriptor,
  locale: Locale,
): string {
  const t = getTranslations(locale).notice;
  switch (notice.kind) {
    case "dropIgnoredDuringDelete":
      return t.dropIgnoredDuringDelete(notice.count);
    case "oldBatchRevoked":
      return t.oldBatchRevoked;
    case "scanCancelled":
      return t.scanCancelled;
    case "scanFailed":
      return t.scanFailed(formatErrorMessage(notice.rawError, locale));
    case "deleteFailed":
      return t.deleteFailed(formatErrorMessage(notice.rawError, locale));
    case "cancelNotMatched":
      return t.cancelNotMatched;
    case "cancelFailed":
      return t.cancelFailed(formatErrorMessage(notice.rawError, locale));
    case "closeWindowFailed":
      return t.closeWindowFailed(formatErrorMessage(notice.rawError, locale));
    case "initOpenedPathsFailed":
      return t.initOpenedPathsFailed(
        formatErrorMessage(notice.rawError, locale),
      );
    case "readPendingFailed":
      return t.readPendingFailed(formatErrorMessage(notice.rawError, locale));
    case "closeBlockedDuringDelete":
      return t.closeBlockedDuringDelete;
  }
}

export function formatBreakdown(
  files: number,
  dirs: number,
  symlinks: number,
  locale: Locale = "zh-CN",
): string {
  const t = getTranslations(locale).format;
  const parts: string[] = [];
  if (files > 0) {
    parts.push(t.breakdownFile(files));
  }
  if (dirs > 0) {
    parts.push(t.breakdownDir(dirs));
  }
  if (symlinks > 0) {
    parts.push(t.breakdownSymlink(symlinks));
  }
  return parts.length > 0 ? parts.join(" · ") : t.breakdownEmpty;
}
