import type { ScanSummary, TargetKind } from "../types/ipc";
import {
  formatBreakdown,
  formatBytes,
  formatCount,
  formatRejectionCode,
  formatTargetKind,
} from "../utils/format";
import {
  FileIcon,
  FolderIcon,
  SymlinkIcon,
  TrashIcon,
  WarningIcon,
} from "./Icons";

export type RevocationStatus = "pending" | "failed" | null;

interface ConfirmViewProps {
  summary: ScanSummary;
  revocationStatus: RevocationStatus;
  onConfirmDelete: () => void;
  onCancel: () => void;
  onRetryRevoke: () => void;
  onCloseWindow: () => void;
}

function renderTargetIcon(kind: TargetKind) {
  if (kind === "directory") {
    return <FolderIcon className="target-icon" />;
  }
  if (kind === "symlink") {
    return <SymlinkIcon className="target-icon" />;
  }
  return <FileIcon className="target-icon" />;
}

export function ConfirmView({
  summary,
  revocationStatus,
  onConfirmDelete,
  onCancel,
  onRetryRevoke,
  onCloseWindow,
}: ConfirmViewProps) {
  const hasValidTargets = summary.targets.length > 0;
  const hasSymlinks =
    summary.totalSymlinks > 0 ||
    summary.targets.some((item) => item.kind === "symlink");
  const isRevoking = revocationStatus === "pending";
  const isRevokeFailed = revocationStatus === "failed";
  const isRevocationActive = revocationStatus !== null;

  let subtitle: string;
  if (isRevoking) {
    subtitle = "正在撤销本次拖入授权，请稍候…";
  } else if (isRevokeFailed) {
    subtitle = "撤销授权失败，请先点击下方「重试撤销授权」完成清理后再重新拖入";
  } else if (hasValidTargets) {
    subtitle = "文件将绕过废纸篓直接删除且无法撤销；可继续拖入更多项目";
  } else {
    subtitle = "本次拖入的所有路径均未通过安全校验，无法执行删除";
  }

  return (
    <section className="view confirm-view" aria-label="确认删除目标">
      <div className="scroll-panel">
        <div className="view-heading">
          <h2 className="view-title">
            {hasValidTargets ? "确认永久删除" : "无可删除目标"}
          </h2>
          <p className="view-subtitle">{subtitle}</p>
        </div>

        {hasValidTargets && (
          <div className="metrics-grid">
            <div className="metric-card">
              <span className="metric-label">待删项数</span>
              <strong className="metric-value">
                {formatCount(summary.totalItems)}
              </strong>
              <span className="metric-sub">
                {formatBreakdown(
                  summary.totalFiles,
                  summary.totalDirs,
                  summary.totalSymlinks,
                )}
              </span>
            </div>
            <div className="metric-card">
              <span className="metric-label">逻辑体积（估算）</span>
              <strong className="metric-value">
                {formatBytes(summary.totalBytes)}
              </strong>
              <span className="metric-sub">
                共 {formatCount(summary.targets.length)} 个顶层目标
              </span>
            </div>
          </div>
        )}

        {hasValidTargets && hasSymlinks && (
          <div className="callout callout-info">
            <SymlinkIcon className="callout-icon" />
            <span>
              包含符号链接：ZapDrop 仅删除链接本身，绝不跟随删除目标文件或目录。
            </span>
          </div>
        )}

        {hasValidTargets && (
          <div className="panel-section">
            <div className="section-header">
              <span className="section-title">待删除目标</span>
              <span className="section-count">
                {formatCount(summary.targets.length)} 项
              </span>
            </div>
            <ul className="item-list" role="list">
              {summary.targets.map((target) => (
                <li key={target.normalizedPath} className="item-row">
                  <span className={`target-icon-wrap kind-${target.kind}`}>
                    {renderTargetIcon(target.kind)}
                  </span>
                  <div className="item-main">
                    <div className="item-name-line">
                      <span className="item-name">{target.name}</span>
                      <span className={`kind-badge kind-${target.kind}`}>
                        {formatTargetKind(target.kind)}
                      </span>
                    </div>
                    <span
                      className="item-path"
                      title={target.normalizedPath}
                    >
                      {target.normalizedPath}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {summary.rejected.length > 0 && (
          <div className="panel-section">
            <div className="section-header">
              <span className="section-title is-warning">
                <WarningIcon className="section-icon" />
                已安全拦截或忽略
              </span>
              <span className="section-count">
                {formatCount(summary.rejected.length)} 项
              </span>
            </div>
            <ul className="item-list rejected-list" role="list">
              {summary.rejected.map((item, index) => (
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

        {summary.scanErrorCount > 0 && (
          <details className="details-card">
            <summary className="details-summary">
              扫描期间遇到 {formatCount(summary.scanErrorCount)} 项读取异常
            </summary>
            <ul className="error-list" role="list">
              {summary.scanErrors.map((err, index) => (
                <li key={`${err.path}-${index}`} className="error-row">
                  <span className="item-path" title={err.path}>
                    {err.path}
                  </span>
                  <span className="item-reason">
                    [{err.code}] {err.message}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      <footer className="view-footer confirm-footer">
        {isRevokeFailed ? (
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onCloseWindow}
            >
              关闭窗口
            </button>
            <div className="footer-actions">
              {hasValidTargets && (
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled
                  aria-disabled="true"
                >
                  <TrashIcon className="btn-icon" />
                  <span>永久删除</span>
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                onClick={onRetryRevoke}
              >
                重试撤销授权
              </button>
            </div>
          </>
        ) : hasValidTargets ? (
          <>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={isRevocationActive}
              onClick={onCancel}
            >
              <span>{isRevoking ? "正在撤销…" : "取消"}</span>
              {!isRevocationActive && <kbd className="kbd">Esc</kbd>}
            </button>
            <div className="footer-actions">
              <button
                type="button"
                className="btn btn-danger"
                disabled={isRevocationActive}
                onClick={onConfirmDelete}
              >
                <TrashIcon className="btn-icon" />
                <span>永久删除</span>
                {!isRevocationActive && (
                  <kbd className="kbd kbd-on-solid">Enter</kbd>
                )}
              </button>
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onCloseWindow}
            >
              关闭窗口
            </button>
            <div className="footer-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={isRevocationActive}
                onClick={onCancel}
              >
                {isRevoking ? "正在撤销…" : "返回拖放区"}
              </button>
            </div>
          </>
        )}
      </footer>
    </section>
  );
}
