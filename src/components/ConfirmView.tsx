import { useI18n } from "../i18n";
import type { ScanSummary, TargetKind } from "../types/ipc";
import {
  formatBreakdown,
  formatBytes,
  formatCount,
  formatItemErrorCode,
  formatItemErrorMessage,
  formatRejectedReason,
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
  const { locale, t } = useI18n();
  const hasValidTargets = summary.targets.length > 0;
  const hasSymlinks =
    summary.totalSymlinks > 0 ||
    summary.targets.some((item) => item.kind === "symlink");
  const isRevoking = revocationStatus === "pending";
  const isRevokeFailed = revocationStatus === "failed";
  const isRevocationActive = revocationStatus !== null;

  let subtitle: string;
  if (isRevoking) {
    subtitle = t.confirm.subtitleRevoking;
  } else if (isRevokeFailed) {
    subtitle = t.confirm.subtitleRevokeFailed;
  } else if (hasValidTargets) {
    subtitle = t.confirm.subtitleValid;
  } else {
    subtitle = t.confirm.subtitleAllRejected;
  }

  return (
    <section className="view confirm-view" aria-label={t.confirm.ariaLabel}>
      <div className="scroll-panel">
        <div className="view-heading">
          <h2 className="view-title">
            {hasValidTargets ? t.confirm.titleConfirm : t.confirm.titleEmpty}
          </h2>
          <p className="view-subtitle">{subtitle}</p>
        </div>

        {hasValidTargets && (
          <div className="metrics-grid">
            <div className="metric-card">
              <span className="metric-label">{t.confirm.metricItems}</span>
              <strong className="metric-value">
                {formatCount(summary.totalItems, locale)}
              </strong>
              <span className="metric-sub">
                {formatBreakdown(
                  summary.totalFiles,
                  summary.totalDirs,
                  summary.totalSymlinks,
                  locale,
                )}
              </span>
            </div>
            <div className="metric-card">
              <span className="metric-label">{t.confirm.metricSize}</span>
              <strong className="metric-value">
                {formatBytes(summary.totalBytes)}
              </strong>
              <span className="metric-sub">
                {t.confirm.metricTopLevel(summary.targets.length)}
              </span>
            </div>
          </div>
        )}

        {hasValidTargets && hasSymlinks && (
          <div className="callout callout-info">
            <SymlinkIcon className="callout-icon" />
            <span>{t.confirm.symlinkCallout}</span>
          </div>
        )}

        {hasValidTargets && (
          <div className="panel-section">
            <div className="section-header">
              <span className="section-title">{t.confirm.targetsTitle}</span>
              <span className="section-count">
                {t.confirm.itemCount(summary.targets.length)}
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
                        {formatTargetKind(target.kind, locale)}
                      </span>
                    </div>
                    <span className="item-path" title={target.normalizedPath}>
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
                {t.confirm.rejectedTitle}
              </span>
              <span className="section-count">
                {t.confirm.itemCount(summary.rejected.length)}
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
                        {formatRejectionCode(item.code, locale)}
                      </span>
                    </div>
                    <span className="item-reason">
                      {formatRejectedReason(item, locale)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {summary.scanErrorCount > 0 && (
          <details className="details-card">
            <summary className="details-summary">
              {t.confirm.scanErrorsSummary(summary.scanErrorCount)}
            </summary>
            <ul className="error-list" role="list">
              {summary.scanErrors.map((err, index) => (
                <li key={`${err.path}-${index}`} className="error-row">
                  <span className="item-path" title={err.path}>
                    {err.path}
                  </span>
                  <span className="item-reason">
                    [{formatItemErrorCode(err.code, locale)}]{" "}
                    {formatItemErrorMessage(err, locale)}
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
              {t.confirm.closeWindow}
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
                  <span>{t.confirm.deletePermanently}</span>
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                onClick={onRetryRevoke}
              >
                {t.confirm.retryRevoke}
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
              <span>{isRevoking ? t.confirm.revoking : t.confirm.cancel}</span>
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
                <span>{t.confirm.deletePermanently}</span>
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
              {t.confirm.closeWindow}
            </button>
            <div className="footer-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={isRevocationActive}
                onClick={onCancel}
              >
                {isRevoking ? t.confirm.revoking : t.confirm.backToDropzone}
              </button>
            </div>
          </>
        )}
      </footer>
    </section>
  );
}
