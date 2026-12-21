import { useI18n } from "../i18n";
import type { ScanProgress } from "../types/ipc";
import {
  formatBreakdown,
  formatBytes,
  formatCount,
  formatDuration,
} from "../utils/format";

interface ScanningViewProps {
  pathCount: number;
  progress: ScanProgress | null;
  cancelling: boolean;
  onCancel: () => void;
}

export function ScanningView({
  pathCount,
  progress,
  cancelling,
  onCancel,
}: ScanningViewProps) {
  const { locale, t } = useI18n();
  const scannedItems = progress?.scannedItems ?? 0;
  const totalBytes = progress?.totalBytes ?? 0;
  const elapsedMs = progress?.elapsedMs ?? 0;
  const breakdown = progress
    ? formatBreakdown(
        progress.scannedFiles,
        progress.scannedDirs,
        progress.scannedSymlinks,
        locale,
      )
    : t.scanning.metricTopLevel(pathCount);

  return (
    <section className="view scanning-view" aria-label={t.scanning.ariaLabel}>
      <div className="scroll-panel">
        <div className="status-hero">
          <div
            className="spinner"
            role="progressbar"
            aria-label={t.scanning.ariaLabel}
          />
          <div className="status-hero-text">
            <h2 className="view-title">{t.scanning.title}</h2>
            <p className="view-subtitle">{t.scanning.subtitle(pathCount)}</p>
          </div>
        </div>

        <div className="metrics-grid">
          <div className="metric-card">
            <span className="metric-label">{t.scanning.metricScanned}</span>
            <strong className="metric-value">
              {formatCount(scannedItems, locale)}
            </strong>
            <span className="metric-sub">{breakdown}</span>
          </div>
          <div className="metric-card">
            <span className="metric-label">{t.scanning.metricSize}</span>
            <strong className="metric-value">{formatBytes(totalBytes)}</strong>
            <span className="metric-sub">
              {t.scanning.metricElapsed(formatDuration(elapsedMs))}
            </span>
          </div>
        </div>

        <p className="logic-size-note">{t.scanning.readOnlyNote}</p>
      </div>

      <footer className="view-footer">
        <span className="footer-note">{t.scanning.footerNote}</span>
        <div className="footer-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={cancelling}
            onClick={onCancel}
          >
            <span>{cancelling ? t.scanning.cancelling : t.scanning.cancel}</span>
            {!cancelling && <kbd className="kbd">Esc</kbd>}
          </button>
        </div>
      </footer>
    </section>
  );
}
