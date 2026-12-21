import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmView } from "./components/ConfirmView";
import { DeletingView } from "./components/DeletingView";
import { DropzoneView } from "./components/DropzoneView";
import { CloseIcon, DropTargetIcon, WarningIcon } from "./components/Icons";
import { ResultView } from "./components/ResultView";
import { RevokingView } from "./components/RevokingView";
import { ScanningView } from "./components/ScanningView";
import {
  I18nProvider,
  useI18n,
  type NoticeDescriptor,
  type RevocationReasonKey,
  type Translations,
} from "./i18n";
import {
  cancelJob,
  clearGrants,
  closeMainWindow,
  createJobId,
  deleteTargets,
  safeUnlisten,
  scanTargets,
  showMainWindow,
  subscribeCloseBlocked,
  subscribeDragDrop,
  subscribeOpenedPaths,
  takePendingPaths,
  type DragHoverEvent,
  type UnlistenFn,
} from "./services/zapdrop";
import type {
  DeleteProgress,
  DeleteSummary,
  DropBatch,
  RejectedTarget,
  ScanProgress,
  ScanSummary,
} from "./types/ipc";
import {
  extractRawErrorMessage,
  formatErrorMessage,
  formatNoticeText,
} from "./utils/format";
import { isInteractiveFocusTarget } from "./utils/keyboard";

type NoticeTone = "info" | "warning" | "danger";

interface Notice {
  tone: NoticeTone;
  descriptor: NoticeDescriptor;
}

type ViewState =
  | { phase: "idle" }
  | {
      phase: "scanning";
      batchId: number;
      jobId: string;
      paths: string[];
      progress: ScanProgress | null;
      cancelling: boolean;
    }
  | {
      phase: "confirm";
      batchId: number;
      summary: ScanSummary;
    }
  | {
      phase: "deleting";
      batchId: number;
      jobId: string;
      paths: string[];
      totalEstimate: number;
      progress: DeleteProgress | null;
      cancelling: boolean;
    }
  | {
      phase: "result";
      batchId: number;
      summary: DeleteSummary;
      sourceRejected: RejectedTarget[];
    }
  | {
      phase: "revoking";
      batchId: number;
      reasonKey: RevocationReasonKey;
    };

interface RevocationState {
  batchId: number;
  status: "pending" | "failed";
  rawError: string | null;
  successNotice: Notice | null;
  reasonKey: RevocationReasonKey;
}

interface StatusPillInfo {
  label: string;
  tone: "tone-accent" | "tone-warning" | "tone-danger" | "tone-success";
}

const PENDING_REVEAL_COORDINATION_MS = 80;
const RAF_REVEAL_FALLBACK_MS = 48;

let pendingBootstrapPromise: Promise<DropBatch | null> | null = null;
let mainWindowShown = false;

export function resetBootstrapStateForTests(): void {
  pendingBootstrapPromise = null;
  mainWindowShown = false;
}

function takePendingPathsOnce(): Promise<DropBatch | null> {
  if (!pendingBootstrapPromise) {
    pendingBootstrapPromise = takePendingPaths().catch((error) => {
      pendingBootstrapPromise = null;
      throw error;
    });
  }
  return pendingBootstrapPromise;
}

function isAppendableState(
  view: ViewState,
  revocation: RevocationState | null,
): boolean {
  if (revocation !== null) {
    return false;
  }
  if (view.phase === "scanning") {
    return true;
  }
  if (view.phase === "confirm" && view.summary.targets.length > 0) {
    return true;
  }
  return false;
}

function getStatusPill(
  view: ViewState,
  revocation: RevocationState | null,
  statusLabels: Translations["titlebar"]["status"],
): StatusPillInfo | null {
  if (view.phase === "idle") {
    return null;
  }
  if (revocation?.status === "failed") {
    return { label: statusLabels.revokeFailed, tone: "tone-danger" };
  }
  if (revocation?.status === "pending" || view.phase === "revoking") {
    return { label: statusLabels.revoking, tone: "tone-warning" };
  }
  switch (view.phase) {
    case "scanning":
      return { label: statusLabels.scanning, tone: "tone-accent" };
    case "confirm":
      return view.summary.targets.length > 0
        ? { label: statusLabels.confirm, tone: "tone-warning" }
        : { label: statusLabels.blocked, tone: "tone-danger" };
    case "deleting":
      return { label: statusLabels.deleting, tone: "tone-danger" };
    case "result":
      if (view.summary.cancelled) {
        return { label: statusLabels.cancelled, tone: "tone-warning" };
      }
      if (
        view.summary.failedCount > 0 ||
        (view.summary.deletedItems === 0 &&
          ((view.summary.rejected?.length ?? 0) > 0 ||
            view.sourceRejected.length > 0))
      ) {
        return { label: statusLabels.partialFailed, tone: "tone-warning" };
      }
      return { label: statusLabels.completed, tone: "tone-success" };
  }
}

function AppContent() {
  const { locale, t, toggleLocale } = useI18n();
  const [view, setView] = useState<ViewState>({ phase: "idle" });
  const [revocation, setRevocation] = useState<RevocationState | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [draggedCount, setDraggedCount] = useState<number | null>(null);

  const viewRef = useRef<ViewState>(view);
  const revocationRef = useRef<RevocationState | null>(revocation);
  const highestBatchIdRef = useRef(0);
  const batchEpochRef = useRef(0);
  const activeScanJobIdRef = useRef<string | null>(null);
  const activeDeleteJobIdRef = useRef<string | null>(null);
  const queuedAuthorizedBatchRef = useRef<DropBatch | null>(null);
  const mountedRef = useRef(true);

  const updateView = useCallback(
    (next: ViewState | ((prev: ViewState) => ViewState)) => {
      if (typeof next === "function") {
        const computed = next(viewRef.current);
        viewRef.current = computed;
        setView(computed);
      } else {
        viewRef.current = next;
        setView(next);
      }
    },
    [],
  );

  const updateRevocation = useCallback((next: RevocationState | null) => {
    revocationRef.current = next;
    setRevocation(next);
  }, []);

  const requestRevokeGrants = useCallback(
    (
      batchId: number,
      successNotice: Notice | null,
      options?: {
        switchToRevokingView?: boolean;
        reasonKey?: RevocationReasonKey;
      },
    ) => {
      const existing = revocationRef.current;
      if (
        existing &&
        existing.status === "pending" &&
        existing.batchId === batchId
      ) {
        return;
      }

      const reasonKey: RevocationReasonKey =
        options?.reasonKey ?? existing?.reasonKey ?? "default";
      const epoch = batchEpochRef.current;

      updateRevocation({
        batchId,
        status: "pending",
        rawError: null,
        successNotice,
        reasonKey,
      });

      if (options?.switchToRevokingView) {
        updateView({
          phase: "revoking",
          batchId,
          reasonKey,
        });
      }

      clearGrants(batchId)
        .then(() => {
          if (!mountedRef.current || epoch !== batchEpochRef.current) {
            return;
          }
          updateRevocation(null);
          updateView({ phase: "idle" });
          setNotice(successNotice);
        })
        .catch((error: unknown) => {
          if (!mountedRef.current || epoch !== batchEpochRef.current) {
            return;
          }
          updateRevocation({
            batchId,
            status: "failed",
            rawError: extractRawErrorMessage(error) || null,
            successNotice,
            reasonKey,
          });
        });
    },
    [updateRevocation, updateView],
  );

  const startScan = useCallback(
    (batch: DropBatch) => {
      if (batch.paths.length === 0) {
        return;
      }

      if (batch.batchId === 0) {
        setNotice({
          tone: "warning",
          descriptor: {
            kind: "dropIgnoredDuringDelete",
            count: batch.paths.length,
          },
        });
        return;
      }

      const currentView = viewRef.current;
      if (currentView.phase === "deleting") {
        const queuedId = queuedAuthorizedBatchRef.current?.batchId ?? 0;
        const floor = Math.max(highestBatchIdRef.current, queuedId);
        if (batch.batchId > floor) {
          queuedAuthorizedBatchRef.current = batch;
        }
        return;
      }

      if (batch.batchId <= highestBatchIdRef.current) {
        return;
      }

      highestBatchIdRef.current = batch.batchId;
      batchEpochRef.current += 1;
      const epoch = batchEpochRef.current;

      if (activeScanJobIdRef.current) {
        const previousScanId = activeScanJobIdRef.current;
        activeScanJobIdRef.current = null;
        void cancelJob(previousScanId).catch(() => {});
      }

      if (revocationRef.current !== null) {
        setNotice(null);
        requestRevokeGrants(
          batch.batchId,
          {
            tone: "info",
            descriptor: { kind: "oldBatchRevoked" },
          },
          {
            switchToRevokingView: true,
            reasonKey: "supersededBatch",
          },
        );
        return;
      }

      const jobId = createJobId();
      activeScanJobIdRef.current = jobId;
      setNotice(null);

      updateView({
        phase: "scanning",
        batchId: batch.batchId,
        jobId,
        paths: batch.paths,
        progress: null,
        cancelling: false,
      });

      scanTargets(jobId, batch.batchId, batch.paths, (event) => {
        if (
          !mountedRef.current ||
          epoch !== batchEpochRef.current ||
          activeScanJobIdRef.current !== jobId
        ) {
          return;
        }
        if (event.event === "progress") {
          updateView((prev) =>
            prev.phase === "scanning" && prev.jobId === jobId
              ? { ...prev, progress: event.data }
              : prev,
          );
        }
      })
        .then((summary) => {
          if (
            !mountedRef.current ||
            epoch !== batchEpochRef.current ||
            activeScanJobIdRef.current !== jobId
          ) {
            return;
          }
          activeScanJobIdRef.current = null;

          if (summary.cancelled) {
            requestRevokeGrants(
              batch.batchId,
              { tone: "info", descriptor: { kind: "scanCancelled" } },
              {
                switchToRevokingView: true,
                reasonKey: "scanCancelled",
              },
            );
            return;
          }

          updateView({
            phase: "confirm",
            batchId: batch.batchId,
            summary,
          });
        })
        .catch((error: unknown) => {
          if (
            !mountedRef.current ||
            epoch !== batchEpochRef.current ||
            activeScanJobIdRef.current !== jobId
          ) {
            return;
          }
          activeScanJobIdRef.current = null;
          requestRevokeGrants(
            batch.batchId,
            {
              tone: "danger",
              descriptor: {
                kind: "scanFailed",
                rawError: extractRawErrorMessage(error),
              },
            },
            {
              switchToRevokingView: true,
              reasonKey: "scanFailed",
            },
          );
        });
    },
    [requestRevokeGrants, updateView],
  );

  const handleConfirmDelete = useCallback(() => {
    const currentView = viewRef.current;
    if (
      currentView.phase !== "confirm" ||
      revocationRef.current !== null ||
      currentView.summary.targets.length === 0
    ) {
      return;
    }

    const { batchId, summary } = currentView;
    const paths = summary.targets.map((target) => target.normalizedPath);
    const sourceRejected = summary.rejected;
    const totalEstimate = summary.totalItems;
    const epoch = batchEpochRef.current;
    const jobId = createJobId();

    activeDeleteJobIdRef.current = jobId;
    queuedAuthorizedBatchRef.current = null;
    setNotice(null);

    updateView({
      phase: "deleting",
      batchId,
      jobId,
      paths,
      totalEstimate,
      progress: null,
      cancelling: false,
    });

    deleteTargets(jobId, batchId, paths, (event) => {
      if (
        !mountedRef.current ||
        epoch !== batchEpochRef.current ||
        activeDeleteJobIdRef.current !== jobId
      ) {
        return;
      }
      if (event.event === "progress") {
        updateView((prev) =>
          prev.phase === "deleting" && prev.jobId === jobId
            ? { ...prev, progress: event.data }
            : prev,
        );
      }
    })
      .then((deleteSummary) => {
        if (
          !mountedRef.current ||
          epoch !== batchEpochRef.current ||
          activeDeleteJobIdRef.current !== jobId
        ) {
          return;
        }
        activeDeleteJobIdRef.current = null;

        const queued = queuedAuthorizedBatchRef.current;
        if (queued) {
          queuedAuthorizedBatchRef.current = null;
          updateView({ phase: "idle" });
          startScan(queued);
          return;
        }

        updateView({
          phase: "result",
          batchId,
          summary: deleteSummary,
          sourceRejected,
        });
      })
      .catch((error: unknown) => {
        if (
          !mountedRef.current ||
          epoch !== batchEpochRef.current ||
          activeDeleteJobIdRef.current !== jobId
        ) {
          return;
        }
        activeDeleteJobIdRef.current = null;

        const queued = queuedAuthorizedBatchRef.current;
        if (queued) {
          queuedAuthorizedBatchRef.current = null;
          updateView({ phase: "idle" });
          startScan(queued);
          return;
        }

        requestRevokeGrants(
          batchId,
          {
            tone: "danger",
            descriptor: {
              kind: "deleteFailed",
              rawError: extractRawErrorMessage(error),
            },
          },
          {
            switchToRevokingView: true,
            reasonKey: "deleteFailed",
          },
        );
      });
  }, [requestRevokeGrants, startScan, updateView]);

  const handleCancelActiveJob = useCallback(() => {
    const currentView = viewRef.current;
    if (
      (currentView.phase !== "scanning" && currentView.phase !== "deleting") ||
      currentView.cancelling
    ) {
      return;
    }

    const { phase, jobId } = currentView;
    updateView((prev) =>
      prev.phase === phase && prev.jobId === jobId
        ? { ...prev, cancelling: true }
        : prev,
    );

    cancelJob(jobId)
      .then((accepted) => {
        if (!mountedRef.current) {
          return;
        }
        const latest = viewRef.current;
        if (latest.phase !== phase || latest.jobId !== jobId) {
          return;
        }
        if (!accepted) {
          updateView((prev) =>
            prev.phase === phase && prev.jobId === jobId
              ? { ...prev, cancelling: false }
              : prev,
          );
          setNotice({
            tone: "warning",
            descriptor: { kind: "cancelNotMatched" },
          });
        }
      })
      .catch((error: unknown) => {
        if (!mountedRef.current) {
          return;
        }
        const latest = viewRef.current;
        if (latest.phase !== phase || latest.jobId !== jobId) {
          return;
        }
        updateView((prev) =>
          prev.phase === phase && prev.jobId === jobId
            ? { ...prev, cancelling: false }
            : prev,
        );
        setNotice({
          tone: "danger",
          descriptor: {
            kind: "cancelFailed",
            rawError: extractRawErrorMessage(error),
          },
        });
      });
  }, [updateView]);

  const handleCancelConfirm = useCallback(() => {
    const currentView = viewRef.current;
    if (currentView.phase !== "confirm" || revocationRef.current !== null) {
      return;
    }
    requestRevokeGrants(currentView.batchId, null);
  }, [requestRevokeGrants]);

  const handleContinueFromResult = useCallback(() => {
    const currentView = viewRef.current;
    if (currentView.phase !== "result" || revocationRef.current !== null) {
      return;
    }
    requestRevokeGrants(currentView.batchId, null);
  }, [requestRevokeGrants]);

  const handleRetryRevoke = useCallback(() => {
    const currentRevocation = revocationRef.current;
    if (!currentRevocation || currentRevocation.status !== "failed") {
      return;
    }
    requestRevokeGrants(
      currentRevocation.batchId,
      currentRevocation.successNotice,
      {
        switchToRevokingView: viewRef.current.phase === "revoking",
        reasonKey: currentRevocation.reasonKey,
      },
    );
  }, [requestRevokeGrants]);

  const handleCloseWindow = useCallback(() => {
    closeMainWindow().catch((error: unknown) => {
      if (!mountedRef.current) {
        return;
      }
      setNotice({
        tone: "danger",
        descriptor: {
          kind: "closeWindowFailed",
          rawError: extractRawErrorMessage(error),
        },
      });
    });
  }, []);

  const handleDragHover = useCallback((event: DragHoverEvent) => {
    if (event.type === "enter") {
      setIsDragging(true);
      setDraggedCount(event.count);
      return;
    }
    if (event.type === "over") {
      setIsDragging(true);
      return;
    }
    setIsDragging(false);
    setDraggedCount(null);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let disposed = false;
    const unlisteners: UnlistenFn[] = [];
    let revealCoordinationTimer: ReturnType<typeof setTimeout> | null = null;
    let revealFallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let revealRafId: number | null = null;

    const triggerRevealOnce = () => {
      if (disposed || mainWindowShown) {
        return;
      }
      if (revealFallbackTimer !== null) {
        clearTimeout(revealFallbackTimer);
        revealFallbackTimer = null;
      }
      if (
        revealRafId !== null &&
        typeof cancelAnimationFrame === "function"
      ) {
        cancelAnimationFrame(revealRafId);
        revealRafId = null;
      }
      mainWindowShown = true;
      void showMainWindow().catch(() => {});
    };

    const scheduleRevealAfterPaint = () => {
      if (disposed || mainWindowShown) {
        return;
      }
      revealFallbackTimer = setTimeout(() => {
        revealFallbackTimer = null;
        triggerRevealOnce();
      }, RAF_REVEAL_FALLBACK_MS);

      if (typeof requestAnimationFrame === "function") {
        revealRafId = requestAnimationFrame(() => {
          revealRafId = null;
          triggerRevealOnce();
        });
      } else {
        triggerRevealOnce();
      }
    };

    let resolvePendingSettled: (() => void) | null = null;
    const pendingSettledPromise = new Promise<void>((resolve) => {
      resolvePendingSettled = resolve;
    });
    const markPendingSettled = () => {
      if (resolvePendingSettled) {
        const resolve = resolvePendingSettled;
        resolvePendingSettled = null;
        resolve();
      }
    };

    const startOpenedPathsFlow = async () => {
      try {
        const unlisten = await subscribeOpenedPaths((batch) => {
          if (!disposed) {
            startScan(batch);
          }
        });
        if (disposed) {
          safeUnlisten(unlisten);
          markPendingSettled();
          return;
        }
        unlisteners.push(unlisten);
      } catch (error: unknown) {
        markPendingSettled();
        if (!disposed) {
          setNotice({
            tone: "danger",
            descriptor: {
              kind: "initOpenedPathsFailed",
              rawError: extractRawErrorMessage(error),
            },
          });
        }
        return;
      }

      try {
        const pending = await takePendingPathsOnce();
        if (!disposed && pending) {
          startScan(pending);
        }
      } catch (error: unknown) {
        if (!disposed) {
          setNotice({
            tone: "danger",
            descriptor: {
              kind: "readPendingFailed",
              rawError: extractRawErrorMessage(error),
            },
          });
        }
      } finally {
        markPendingSettled();
      }
    };

    const startDragDropListener = async () => {
      try {
        const unlisten = await subscribeDragDrop((event) => {
          if (!disposed) {
            handleDragHover(event);
          }
        });
        if (disposed) {
          safeUnlisten(unlisten);
          return;
        }
        unlisteners.push(unlisten);
      } catch {
        // Drag hover feedback is progressive enhancement; keep opened-paths flow intact.
      }
    };

    const startCloseBlockedListener = async () => {
      try {
        const unlisten = await subscribeCloseBlocked(() => {
          if (!disposed) {
            setNotice({
              tone: "warning",
              descriptor: { kind: "closeBlockedDuringDelete" },
            });
          }
        });
        if (disposed) {
          safeUnlisten(unlisten);
          return;
        }
        unlisteners.push(unlisten);
      } catch {
        // Optional close-blocked notification must never block cold-start drop handoff.
      }
    };

    void startOpenedPathsFlow();
    void startDragDropListener();
    void startCloseBlockedListener();

    if (!mainWindowShown) {
      let coordinationDone = false;
      const onCoordinationDone = () => {
        if (coordinationDone || disposed) {
          return;
        }
        coordinationDone = true;
        if (revealCoordinationTimer !== null) {
          clearTimeout(revealCoordinationTimer);
          revealCoordinationTimer = null;
        }
        scheduleRevealAfterPaint();
      };

      revealCoordinationTimer = setTimeout(
        onCoordinationDone,
        PENDING_REVEAL_COORDINATION_MS,
      );
      void pendingSettledPromise.then(onCoordinationDone);
    }

    return () => {
      disposed = true;
      mountedRef.current = false;
      markPendingSettled();
      if (revealCoordinationTimer !== null) {
        clearTimeout(revealCoordinationTimer);
        revealCoordinationTimer = null;
      }
      if (revealFallbackTimer !== null) {
        clearTimeout(revealFallbackTimer);
        revealFallbackTimer = null;
      }
      if (
        revealRafId !== null &&
        typeof cancelAnimationFrame === "function"
      ) {
        cancelAnimationFrame(revealRafId);
        revealRafId = null;
      }
      while (unlisteners.length > 0) {
        safeUnlisten(unlisteners.pop());
      }
    };
  }, [handleDragHover, startScan]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }

      if (event.key === "Enter") {
        const currentView = viewRef.current;
        if (
          currentView.phase !== "confirm" ||
          revocationRef.current !== null ||
          currentView.summary.targets.length === 0
        ) {
          return;
        }
        if (
          isInteractiveFocusTarget(event.target) ||
          isInteractiveFocusTarget(document.activeElement)
        ) {
          return;
        }
        event.preventDefault();
        handleConfirmDelete();
        return;
      }

      if (event.key === "Escape") {
        if (revocationRef.current !== null) {
          return;
        }
        const currentView = viewRef.current;
        if (currentView.phase === "confirm") {
          event.preventDefault();
          handleCancelConfirm();
          return;
        }
        if (
          currentView.phase === "scanning" ||
          currentView.phase === "deleting"
        ) {
          event.preventDefault();
          handleCancelActiveJob();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [handleCancelActiveJob, handleCancelConfirm, handleConfirmDelete]);

  const statusPill = getStatusPill(view, revocation, t.titlebar.status);
  const appendable = isAppendableState(view, revocation);
  const revocationStatus = revocation?.status ?? null;

  const showRevocationAlert = revocation?.status === "failed";
  const activeBanner: {
    tone: NoticeTone;
    text: string;
    role: "alert" | "status";
    dismissible: boolean;
  } | null = showRevocationAlert
    ? {
        tone: "danger",
        text: t.notice.revocationFailed(
          revocation.rawError
            ? formatErrorMessage(revocation.rawError, locale)
            : t.notice.revocationRetryFallback,
        ),
        role: "alert",
        dismissible: false,
      }
    : notice
      ? {
          tone: notice.tone,
          text: formatNoticeText(notice.descriptor, locale),
          role: notice.tone === "danger" ? "alert" : "status",
          dismissible: true,
        }
      : null;

  let overlayBusy = false;
  let overlayTitle = "";
  let overlaySubtitle = "";
  if (isDragging && view.phase !== "idle") {
    if (view.phase === "deleting") {
      overlayBusy = true;
      overlayTitle = t.overlay.deletingTitle;
      overlaySubtitle = t.overlay.deletingSubtitle;
    } else if (revocation !== null) {
      overlayBusy = true;
      overlayTitle = t.overlay.revokingTitle;
      overlaySubtitle = t.overlay.revokingSubtitle;
    } else if (appendable) {
      overlayTitle = t.overlay.appendTitle(draggedCount);
      overlaySubtitle = t.overlay.appendSubtitle;
    } else {
      overlayTitle = t.overlay.newListTitle(draggedCount);
      overlaySubtitle = t.overlay.newListSubtitle;
    }
  }

  return (
    <div className="app-shell">
      <header className="titlebar" data-tauri-drag-region>
        <div
          className="titlebar-spacer"
          data-tauri-drag-region
          aria-hidden="true"
        />
        <h1 className="titlebar-title" data-tauri-drag-region>
          ZapDrop
        </h1>
        <div className="titlebar-right" data-tauri-drag-region>
          {statusPill && (
            <span
              className={`status-pill ${statusPill.tone}`}
              data-tauri-drag-region
            >
              {statusPill.label}
            </span>
          )}
          <button
            type="button"
            className="lang-toggle"
            aria-label={t.titlebar.switchLanguageLabel}
            title={t.titlebar.switchLanguageTitle}
            onClick={toggleLocale}
          >
            <span
              lang="zh-CN"
              className={locale === "zh-CN" ? "is-active" : undefined}
            >
              中
            </span>
            <span className="lang-toggle-sep" aria-hidden="true">
              /
            </span>
            <span
              lang="en"
              className={locale === "en" ? "is-active" : undefined}
            >
              EN
            </span>
          </button>
        </div>
      </header>

      <main className="app-main">
        {activeBanner && (
          <div
            className={`notice-banner tone-${activeBanner.tone}`}
            role={activeBanner.role}
          >
            <span className="notice-text">{activeBanner.text}</span>
            {activeBanner.dismissible && (
              <button
                type="button"
                className="notice-dismiss"
                aria-label={t.notice.dismissLabel}
                onClick={() => setNotice(null)}
              >
                <CloseIcon className="notice-dismiss-icon" />
              </button>
            )}
          </div>
        )}

        {view.phase === "idle" && (
          <DropzoneView isDragging={isDragging} draggedCount={draggedCount} />
        )}

        {view.phase === "scanning" && (
          <ScanningView
            pathCount={view.paths.length}
            progress={view.progress}
            cancelling={view.cancelling}
            onCancel={handleCancelActiveJob}
          />
        )}

        {view.phase === "confirm" && (
          <ConfirmView
            summary={view.summary}
            revocationStatus={revocationStatus}
            onConfirmDelete={handleConfirmDelete}
            onCancel={handleCancelConfirm}
            onRetryRevoke={handleRetryRevoke}
            onCloseWindow={handleCloseWindow}
          />
        )}

        {view.phase === "deleting" && (
          <DeletingView
            totalEstimate={view.totalEstimate}
            progress={view.progress}
            cancelling={view.cancelling}
            onCancel={handleCancelActiveJob}
          />
        )}

        {view.phase === "result" && (
          <ResultView
            summary={view.summary}
            sourceRejected={view.sourceRejected}
            revocationStatus={revocationStatus}
            onContinue={handleContinueFromResult}
            onRetryRevoke={handleRetryRevoke}
            onCloseWindow={handleCloseWindow}
          />
        )}

        {view.phase === "revoking" && (
          <RevokingView
            status={revocation?.status ?? "pending"}
            reasonKey={revocation?.reasonKey ?? view.reasonKey}
            rawError={revocation?.rawError ?? null}
            onRetryRevoke={handleRetryRevoke}
            onCloseWindow={handleCloseWindow}
          />
        )}
      </main>

      {isDragging && view.phase !== "idle" && (
        <div
          className={`drag-overlay${overlayBusy ? " is-busy" : ""}`}
          aria-hidden="true"
        >
          <div className="drag-overlay-card">
            {overlayBusy ? (
              <WarningIcon className="drag-overlay-icon" />
            ) : (
              <DropTargetIcon className="drag-overlay-icon" />
            )}
            <p className="drag-overlay-title">{overlayTitle}</p>
            <p className="drag-overlay-subtitle">{overlaySubtitle}</p>
          </div>
        </div>
      )}
    </div>
  );
}

export function App() {
  return (
    <I18nProvider>
      <AppContent />
    </I18nProvider>
  );
}

export default App;
