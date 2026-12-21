import { useI18n } from "../i18n";
import type { DeleteProgress } from "../types/ipc";
import {
  formatBytes,
  formatCount,
  formatDeletePhase,
  formatDuration,
  formatSpeed,
} from "../utils/format";
import { WarningIcon } from "./Icons";

interface DeletingViewProps {
  totalEstimate: number;
  progress: DeleteProgress | null;
  cancelling: boolean;
  onCancel: () => void;
}

export function DeletingView({
  totalEstimate,
  progress,
  cancelling,
  onCancel,
}: DeletingViewProps) {
  const { locale, t } = useI18n();
  const phase = progress?.phase ?? "scanning";
  const deletedItems = progress?.deletedItems ?? 0;
  const totalItems =
    progress && progress.totalItems > 0 ? progress.totalItems : totalEstimate;
  const freedBytes = progress?.freedBytes ?? 0;
  const failedCount = progress?.failedCount ?? 0;
  const filesPerSec = progress?.filesPerSec ?? 0;
  const elapsedMs = progress?.elapsedMs ?? 0;

  const isDeterminate = totalItems > 0 && phase !== "scanning";
  const percent = isDeterminate
    ? Math.min(100, Math.round(((deletedItems + failedCount) / totalItems) * 100))
    : null;

  return (
    <section className="view deleting-view" aria-label={t.deleting.ariaLabel}>
      <div className="scroll-panel">
        <div className="status-hero">
          <div className="spinner spinner-danger" aria-hidden="true" />
          <div className="status-hero-text">
            <h2 className="view-title">{t.deleting.title}</h2>
            <p className="view-subtitle">{formatDeletePhase(phase, locale)}</p>
          </div>
        </div>

        <div className="progress-block">
          <div className="progress-header">
            <span className="progress-label">
              {isDeterminate
                ? t.deleting.progressItems(
                    formatCount(deletedItems, locale),
                    formatCount(totalItems, locale),
                  )
                : t.deleting.progressPreparing}
            </span>
            {percent !== null && (
              <span className="progress-percent">{percent}%</span>
            )}
          </div>
          <div
            className="progress-track"
            role="progressbar"
            aria-label={t.deleting.progressAriaLabel}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
          >
            <div
              className={`progress-bar-fill${percent === null ? " is-indeterminate" : ""}`}
              style={percent !== null ? { width: `${percent}%` } : undefined}
            />
          </div>
        </div>

        <div className="metrics-grid">
          <div className="metric-card">
            <span className="metric-label">{t.deleting.metricDeleted}</span>
            <strong className="metric-value">
              {formatCount(deletedItems, locale)}
            </strong>
          </div>
          <div className="metric-card">
            <span className="metric-label">{t.deleting.metricSize}</span>
            <strong className="metric-value">{formatBytes(freedBytes)}</strong>
          </div>
          <div className="metric-card">
            <span className="metric-label">{t.deleting.metricSpeed}</span>
            <strong className="metric-value">
              {formatSpeed(filesPerSec, locale)}
            </strong>
          </div>
          <div className="metric-card">
            <span className="metric-label">{t.deleting.metricElapsed}</span>
            <strong className="metric-value">
              {formatDuration(elapsedMs)}
            </strong>
          </div>
        </div>

        <p className="logic-size-note">{t.deleting.logicSizeNote}</p>

        {failedCount > 0 && (
          <div className="callout callout-warning live-failure-note">
            <WarningIcon className="callout-icon" />
            <span>{t.deleting.liveFailureNote(failedCount)}</span>
          </div>
        )}
      </div>

      <footer className="view-footer">
        <span className="footer-note">{t.deleting.footerNote}</span>
        <div className="footer-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={cancelling}
            onClick={onCancel}
          >
            <span>{cancelling ? t.deleting.cancelling : t.deleting.cancel}</span>
            {!cancelling && <kbd className="kbd">Esc</kbd>}
          </button>
        </div>
      </footer>
    </section>
  );
}
