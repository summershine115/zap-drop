import type { DeleteSummary, RejectedTarget } from "../types/ipc";
import {
  formatBreakdown,
  formatBytes,
  formatCount,
  formatDuration,
  formatRejectionCode,
  formatSpeed,
} from "../utils/format";
import { AlertCircleIcon, CheckCircleIcon, WarningIcon } from "./Icons";
import type { RevocationStatus } from "./ConfirmView";

interface ResultViewProps {
  summary: DeleteSummary;
  sourceRejected: RejectedTarget[];
  revocationStatus: RevocationStatus;
  onContinue: () => void;
  onRetryRevoke: () => void;
  onCloseWindow: () => void;
}

function mergeRejected(
  summaryRejected: RejectedTarget[] | undefined,
  sourceRejected: RejectedTarget[],
): RejectedTarget[] {
  const combined = [...(summaryRejected ?? []), ...sourceRejected];
  const seen = new Set<string>();
  const unique: RejectedTarget[] = [];
  for (const item of combined) {
    const key = `${item.normalizedPath || item.originalPath}::${item.code}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(item);
    }
  }
  return unique;
}

export function ResultView({
  summary,
  sourceRejected,
  revocationStatus,
  onContinue,
  onRetryRevoke,
  onCloseWindow,
}: ResultViewProps) {
  const rejectedList = mergeRejected(summary.rejected, sourceRejected);
  const hasFailures = summary.failedCount > 0;
  const hasTruncatedFailures =
    summary.failedItemsTruncated === true ||
    summary.failedCount > summary.failedItems.length;
  const isRevoking = revocationStatus === "pending";
  const isRevokeFailed = revocationStatus === "failed";

  let heroTone: "tone-success" | "tone-warning" | "tone-danger";
  let title: string;
  if (summary.cancelled) {
    heroTone = "tone-warning";
    title = "删除已取消";
  } else if (hasFailures) {
    heroTone = summary.deletedItems > 0 ? "tone-warning" : "tone-danger";
    title = summary.deletedItems > 0 ? "删除完成（部分失败）" : "删除失败";
  } else if (summary.deletedItems === 0 && rejectedList.length > 0) {
    heroTone = "tone-warning";
    title = "未删除任何项目";
  } else {
    heroTone = "tone-success";
    title = "删除完成";
  }

  let subtitle: string;
  if (isRevoking) {
    subtitle = "正在清理本次批次状态，请稍候…";
  } else if (isRevokeFailed) {
    subtitle = "撤销授权失败，请点击下方「重试撤销授权」后再继续操作";
  } else if (summary.cancelled) {
    subtitle = "已中止后续删除；此前已删除的项目无法恢复";
  } else if (hasFailures) {
    subtitle = "其余项目已永久删除，以下列出未能删除的项目及原因";
  } else if (summary.deletedItems === 0 && rejectedList.length > 0) {
    subtitle = "目标路径均被安全拦截或已失效，未执行实际删除";
  } else {
    subtitle = "所选项目已绕过废纸篓永久删除";
  }

  const avgSpeed =
    typeof summary.avgFilesPerSec === "number" &&
    Number.isFinite(summary.avgFilesPerSec)
      ? summary.avgFilesPerSec
      : summary.elapsedMs > 0
        ? (summary.deletedItems / summary.elapsedMs) * 1000
        : 0;

  return (
    <section className="view result-view" aria-label="删除结果摘要">
      <div className="scroll-panel">
        <div className={`result-hero ${heroTone}`}>
          <div className="result-hero-icon-wrap" aria-hidden="true">
            {heroTone === "tone-success" ? (
              <CheckCircleIcon className="result-hero-icon" />
            ) : heroTone === "tone-danger" ? (
              <AlertCircleIcon className="result-hero-icon" />
            ) : (
              <WarningIcon className="result-hero-icon" />
            )}
          </div>
          <div className="result-hero-text">
            <h2 className="view-title">{title}</h2>
            <p className="view-subtitle">{subtitle}</p>
          </div>
        </div>

        <div className="metrics-grid">
          <div className="metric-card">
            <span className="metric-label">已删除项数</span>
            <strong className="metric-value">
              {formatCount(summary.deletedItems)}
            </strong>
            <span className="metric-sub">
              {formatBreakdown(
                summary.deletedFiles,
                summary.deletedDirs,
                summary.deletedSymlinks,
              )}
            </span>
          </div>
          <div className="metric-card">
            <span className="metric-label">已处理体积（逻辑）</span>
            <strong className="metric-value">
              {formatBytes(summary.freedBytes)}
            </strong>
          </div>
          <div className="metric-card">
            <span className="metric-label">失败项数</span>
            <strong
              className={`metric-value${hasFailures ? " is-danger" : ""}`}
            >
              {formatCount(summary.failedCount)}
            </strong>
          </div>
          <div className="metric-card">
            <span className="metric-label">总耗时</span>
            <strong className="metric-value">
              {formatDuration(summary.elapsedMs)}
            </strong>
            {avgSpeed > 0 && (
              <span className="metric-sub">均速 {formatSpeed(avgSpeed)}</span>
            )}
          </div>
        </div>

        <p className="logic-size-note">
          体积按文件逻辑大小统计，硬链接或 APFS 克隆场景下可能与物理释放空间存在差异。
        </p>

        {rejectedList.length > 0 && (
          <div className="panel-section">
            <div className="section-header">
              <span className="section-title is-warning">
                <WarningIcon className="section-icon" />
                已拦截或未授权路径
              </span>
              <span className="section-count">
                {formatCount(rejectedList.length)} 项
              </span>
            </div>
            <ul className="item-list rejected-list" role="list">
              {rejectedList.map((item, index) => (
                <li
                  key={`${item.normalizedPath || item.originalPath}-${item.code}-${index}`}
                  className="item-row is-rejected"
                >
                  <div className="item-main">
                    <div className="item-name-line">
                      <span
                        className="item-path is-primary"
                        title={item.normalizedPath || item.originalPath}
                      >
                        {item.normalizedPath || item.originalPath}
                      </span>
                      <span className="code-badge">
                        {formatRejectionCode(item.code)}
                      </span>
                    </div>
                    <span className="item-reason">{item.reason}</span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {summary.failedItems.length > 0 && (
          <details className="details-card" open>
            <summary className="details-summary">
              失败明细（展示 {formatCount(summary.failedItems.length)} /{" "}
              {formatCount(summary.failedCount)} 项）
            </summary>
            {hasTruncatedFailures && (
              <p className="truncation-note">
                仅展示前 {formatCount(summary.failedItems.length)} 条失败记录，其余{" "}
                {formatCount(summary.failedCount - summary.failedItems.length)}{" "}
                条已折叠以保持响应流畅。
              </p>
            )}
            <ul className="error-list" role="list">
              {summary.failedItems.map((item, index) => (
                <li key={`${item.path}-${index}`} className="error-row">
                  <span className="item-path" title={item.path}>
                    {item.path}
                  </span>
                  <span className="item-reason">
                    [{item.code}] {item.message}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      <footer className="view-footer">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={onCloseWindow}
        >
          关闭窗口
        </button>
        <div className="footer-actions">
          {isRevokeFailed ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={onRetryRevoke}
            >
              重试撤销授权
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={isRevoking}
              onClick={onContinue}
            >
              {isRevoking ? "正在清理…" : "继续拖入"}
            </button>
          )}
        </div>
      </footer>
    </section>
  );
}
