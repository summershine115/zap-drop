import type { DeletePhase, RejectionCode, TargetKind } from "../types/ipc";

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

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

export function formatCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return "0";
  }
  return Math.round(value).toLocaleString("zh-CN");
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

export function formatSpeed(filesPerSec: number): string {
  if (!Number.isFinite(filesPerSec) || filesPerSec <= 0) {
    return "0 files/s";
  }
  return `${formatCount(filesPerSec)} files/s`;
}

export function formatDeletePhase(phase: DeletePhase): string {
  switch (phase) {
    case "scanning":
      return "正在复核路径与清点内容…";
    case "deleting_files":
      return "正在并发删除文件与符号链接…";
    case "removing_dirs":
      return "正在自底向上移除空目录…";
    case "done":
      return "正在汇总删除结果…";
  }
}

export function formatRejectionCode(code: RejectionCode): string {
  switch (code) {
    case "PROTECTED_PATH":
      return "受保护路径";
    case "NOT_FOUND":
      return "路径不存在";
    case "INVALID_PATH":
      return "无效或已变更";
    case "DUPLICATE_OR_NESTED":
      return "重复或已包含";
  }
}

export function formatTargetKind(kind: TargetKind): string {
  switch (kind) {
    case "file":
      return "文件";
    case "directory":
      return "文件夹";
    case "symlink":
      return "软链接";
  }
}

export function formatErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error.trim();
  }
  return "发生未知错误";
}

export function formatBreakdown(
  files: number,
  dirs: number,
  symlinks: number,
): string {
  const parts: string[] = [];
  if (files > 0) {
    parts.push(`${formatCount(files)} 文件`);
  }
  if (dirs > 0) {
    parts.push(`${formatCount(dirs)} 文件夹`);
  }
  if (symlinks > 0) {
    parts.push(`${formatCount(symlinks)} 软链接`);
  }
  return parts.length > 0 ? parts.join(" · ") : "0 项";
}
