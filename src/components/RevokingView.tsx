import { AlertCircleIcon } from "./Icons";

interface RevokingViewProps {
  status: "pending" | "failed";
  reason: string;
  errorMessage: string | null;
  onRetryRevoke: () => void;
  onCloseWindow: () => void;
}

export function RevokingView({
  status,
  reason,
  errorMessage,
  onRetryRevoke,
  onCloseWindow,
}: RevokingViewProps) {
  const isPending = status === "pending";

  return (
    <section className="view revoking-view" aria-label="撤销拖入授权">
      <div className="scroll-panel">
        <div className={`result-hero ${isPending ? "tone-warning" : "tone-danger"}`}>
          <div className="result-hero-icon-wrap" aria-hidden="true">
            {isPending ? (
              <div
                className="spinner"
                role="progressbar"
                aria-label="正在撤销拖入授权"
              />
            ) : (
              <AlertCircleIcon className="result-hero-icon" />
            )}
          </div>
          <div className="result-hero-text">
            <h2 className="view-title">
              {isPending ? "正在撤销拖入授权…" : "撤销拖入授权失败"}
            </h2>
            <p className="view-subtitle">
              {isPending
                ? reason
                : "旧批次授权尚未确认撤销，当前无法进入新的删除确认。请重试撤销授权后再重新拖入项目。"}
            </p>
          </div>
        </div>

        {!isPending && errorMessage && (
          <div className="callout callout-danger">
            <AlertCircleIcon className="callout-icon" />
            <span className="callout-text">{errorMessage}</span>
          </div>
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
          {isPending ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled
            >
              撤销中…
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={onRetryRevoke}
            >
              重试撤销授权
            </button>
          )}
        </div>
      </footer>
    </section>
  );
}
