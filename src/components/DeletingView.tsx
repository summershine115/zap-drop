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
    <section className="view deleting-view" aria-label="正在永久删除">
      <div className="scroll-panel">
        <div className="status-hero">
          <div
            className="spinner spinner-danger"
            aria-hidden="true"
          />
          <div className="status-hero-text">
            <h2 className="view-title">正在永久删除…</h2>
            <p className="view-subtitle">{formatDeletePhase(phase)}</p>
          </div>
        </div>

        <div className="progress-block">
          <div className="progress-header">
            <span className="progress-label">
              {isDeterminate
                ? `${formatCount(deletedItems)} / ${formatCount(totalItems)} 项`
                : "正在准备并发删除队列…"}
            </span>
            {percent !== null && (
              <span className="progress-percent">{percent}%</span>
            )}
          </div>
          <div
            className="progress-track"
            role="progressbar"
            aria-label="删除进度"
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
            <span className="metric-label">已删除项数</span>
            <strong className="metric-value">
              {formatCount(deletedItems)}
            </strong>
          </div>
          <div className="metric-card">
            <span className="metric-label">已处理体积（逻辑）</span>
            <strong className="metric-value">{formatBytes(freedBytes)}</strong>
          </div>
          <div className="metric-card">
            <span className="metric-label">实时速度</span>
            <strong className="metric-value">
              {formatSpeed(filesPerSec)}
            </strong>
          </div>
          <div className="metric-card">
            <span className="metric-label">已用时间</span>
            <strong className="metric-value">
              {formatDuration(elapsedMs)}
            </strong>
          </div>
        </div>

        <p className="logic-size-note">
          体积按文件逻辑大小统计，硬链接或 APFS 克隆场景下可能与物理释放空间存在差异。
        </p>

        {failedCount > 0 && (
          <div className="callout callout-warning live-failure-note">
            <WarningIcon className="callout-icon" />
            <span>
              已有 {formatCount(failedCount)} 项删除失败，其余项目将继续处理，结束后汇总失败明细。
            </span>
          </div>
        )}
      </div>

      <footer className="view-footer">
        <span className="footer-note">删除任务运行中，请勿强制退出</span>
        <div className="footer-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={cancelling}
            onClick={onCancel}
          >
            <span>{cancelling ? "正在取消…" : "取消任务"}</span>
            {!cancelling && <kbd className="kbd">Esc</kbd>}
          </button>
        </div>
      </footer>
    </section>
  );
}
