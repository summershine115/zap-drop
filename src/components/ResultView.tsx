import { useI18n } from "../i18n";
import type { DeleteSummary, RejectedTarget } from "../types/ipc";
import {
  formatBreakdown,
  formatBytes,
  formatCount,
  formatDuration,
  formatItemErrorCode,
  formatItemErrorMessage,
  formatRejectedReason,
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
  const { locale, t } = useI18n();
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
    title = t.result.titleCancelled;
  } else if (hasFailures) {
    heroTone = summary.deletedItems > 0 ? "tone-warning" : "tone-danger";
    title =
      summary.deletedItems > 0
        ? t.result.titlePartialFailed
        : t.result.titleFailed;
  } else if (summary.deletedItems === 0 && rejectedList.length > 0) {
    heroTone = "tone-warning";
    title = t.result.titleNoneDeleted;
  } else {
    heroTone = "tone-success";
    title = t.result.titleCompleted;
  }

  let subtitle: string;
  if (isRevoking) {
    subtitle = t.result.subtitleRevoking;
  } else if (isRevokeFailed) {
    subtitle = t.result.subtitleRevokeFailed;
  } else if (summary.cancelled) {
    subtitle = t.result.subtitleCancelled;
  } else if (hasFailures) {
    subtitle = t.result.subtitleFailed;
  } else if (summary.deletedItems === 0 && rejectedList.length > 0) {
    subtitle = t.result.subtitleNoneDeleted;
  } else {
    subtitle = t.result.subtitleCompleted;
  }

  const avgSpeed =
    typeof summary.avgFilesPerSec === "number" &&
    Number.isFinite(summary.avgFilesPerSec)
      ? summary.avgFilesPerSec
      : summary.elapsedMs > 0
        ? (summary.deletedItems / summary.elapsedMs) * 1000
        : 0;

  return (
    <section className="view result-view" aria-label={t.result.ariaLabel}>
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
            <span className="metric-label">{t.result.metricDeleted}</span>
            <strong className="metric-value">
              {formatCount(summary.deletedItems, locale)}
            </strong>
            <span className="metric-sub">
              {formatBreakdown(
                summary.deletedFiles,
                summary.deletedDirs,
                summary.deletedSymlinks,
                locale,
              )}
            </span>
          </div>
          <div className="metric-card">
            <span className="metric-label">{t.result.metricSize}</span>
            <strong className="metric-value">
              {formatBytes(summary.freedBytes)}
            </strong>
          </div>
          <div className="metric-card">
            <span className="metric-label">{t.result.metricFailed}</span>
            <strong
              className={`metric-value${hasFailures ? " is-danger" : ""}`}
            >
              {formatCount(summary.failedCount, locale)}
            </strong>
          </div>
          <div className="metric-card">
            <span className="metric-label">{t.result.metricElapsed}</span>
            <strong className="metric-value">
              {formatDuration(summary.elapsedMs)}
            </strong>
            {avgSpeed > 0 && (
              <span className="metric-sub">
                {t.result.avgSpeed(formatSpeed(avgSpeed, locale))}
              </span>
            )}
          </div>
        </div>

        <p className="logic-size-note">{t.result.logicSizeNote}</p>

        {rejectedList.length > 0 && (
          <div className="panel-section">
            <div className="section-header">
              <span className="section-title is-warning">
                <WarningIcon className="section-icon" />
                {t.result.rejectedTitle}
              </span>
              <span className="section-count">
                {t.result.itemCount(rejectedList.length)}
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

        {summary.failedItems.length > 0 && (
          <details className="details-card" open>
            <summary className="details-summary">
              {t.result.failedDetailsSummary(
                formatCount(summary.failedItems.length, locale),
                formatCount(summary.failedCount, locale),
              )}
            </summary>
            {hasTruncatedFailures && (
              <p className="truncation-note">
                {t.result.truncationNote(
                  formatCount(summary.failedItems.length, locale),
                  formatCount(
                    summary.failedCount - summary.failedItems.length,
                    locale,
                  ),
                )}
              </p>
            )}
            <ul className="error-list" role="list">
              {summary.failedItems.map((item, index) => (
                <li key={`${item.path}-${index}`} className="error-row">
                  <span className="item-path" title={item.path}>
                    {item.path}
                  </span>
                  <span className="item-reason">
                    [{formatItemErrorCode(item.code, locale)}]{" "}
                    {formatItemErrorMessage(item, locale)}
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
          {t.result.closeWindow}
        </button>
        <div className="footer-actions">
          {isRevokeFailed ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={onRetryRevoke}
            >
              {t.result.retryRevoke}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={isRevoking}
              onClick={onContinue}
            >
              {isRevoking ? t.result.cleaningUp : t.result.continueDrop}
            </button>
          )}
        </div>
      </footer>
    </section>
  );
}
