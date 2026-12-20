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
  const scannedItems = progress?.scannedItems ?? 0;
  const totalBytes = progress?.totalBytes ?? 0;
  const elapsedMs = progress?.elapsedMs ?? 0;
  const breakdown = progress
    ? formatBreakdown(
        progress.scannedFiles,
        progress.scannedDirs,
        progress.scannedSymlinks,
      )
    : `共 ${formatCount(pathCount)} 个顶层输入`;

  return (
    <section className="view scanning-view" aria-label="正在扫描目标">
      <div className="scroll-panel">
        <div className="status-hero">
          <div
            className="spinner"
            role="progressbar"
            aria-label="正在扫描目标"
          />
          <div className="status-hero-text">
            <h2 className="view-title">正在安全校验与清点目标…</h2>
            <p className="view-subtitle">
              不跟随符号链接 · 正在统计 {formatCount(pathCount)} 个待检路径
            </p>
          </div>
        </div>

        <div className="metrics-grid">
          <div className="metric-card">
            <span className="metric-label">已扫描项数</span>
            <strong className="metric-value">{formatCount(scannedItems)}</strong>
            <span className="metric-sub">{breakdown}</span>
          </div>
          <div className="metric-card">
            <span className="metric-label">逻辑体积（估算）</span>
            <strong className="metric-value">{formatBytes(totalBytes)}</strong>
            <span className="metric-sub">已用时 {formatDuration(elapsedMs)}</span>
          </div>
        </div>

        <p className="logic-size-note">
          扫描过程保持只读，不会修改或删除任何文件；可继续拖入更多项目自动合并。
        </p>
      </div>

      <footer className="view-footer">
        <span className="footer-note">按 Esc 可随时中止扫描</span>
        <div className="footer-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={cancelling}
            onClick={onCancel}
          >
            <span>{cancelling ? "正在取消…" : "取消扫描"}</span>
            {!cancelling && <kbd className="kbd">Esc</kbd>}
          </button>
        </div>
      </footer>
    </section>
  );
}
