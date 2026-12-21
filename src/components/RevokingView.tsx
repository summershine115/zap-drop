import { useI18n, type RevocationReasonKey } from "../i18n";
import { formatErrorMessage } from "../utils/format";
import { AlertCircleIcon } from "./Icons";

interface RevokingViewProps {
  status: "pending" | "failed";
  reasonKey: RevocationReasonKey;
  rawError: string | null;
  onRetryRevoke: () => void;
  onCloseWindow: () => void;
}

export function RevokingView({
  status,
  reasonKey,
  rawError,
  onRetryRevoke,
  onCloseWindow,
}: RevokingViewProps) {
  const { locale, t } = useI18n();
  const isPending = status === "pending";
  const errorMessage = rawError ? formatErrorMessage(rawError, locale) : null;

  return (
    <section className="view revoking-view" aria-label={t.revoking.ariaLabel}>
      <div className="scroll-panel">
        <div
          className={`result-hero ${isPending ? "tone-warning" : "tone-danger"}`}
        >
          <div className="result-hero-icon-wrap" aria-hidden="true">
            {isPending ? (
              <div
                className="spinner"
                role="progressbar"
                aria-label={t.revoking.progressAriaLabel}
              />
            ) : (
              <AlertCircleIcon className="result-hero-icon" />
            )}
          </div>
          <div className="result-hero-text">
            <h2 className="view-title">
              {isPending ? t.revoking.titlePending : t.revoking.titleFailed}
            </h2>
            <p className="view-subtitle">
              {isPending
                ? t.revoking.reasons[reasonKey]
                : t.revoking.subtitleFailed}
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
          {t.revoking.closeWindow}
        </button>
        <div className="footer-actions">
          {isPending ? (
            <button type="button" className="btn btn-primary" disabled>
              {t.revoking.revoking}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={onRetryRevoke}
            >
              {t.revoking.retryRevoke}
            </button>
          )}
        </div>
      </footer>
    </section>
  );
}
