import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type {
  CloseBlockedPayload,
  DeleteEvent,
  DeleteSummary,
  DropBatch,
  ScanEvent,
  ScanSummary,
  ValidationResult,
} from "../types/ipc";

export const OPENED_PATHS_EVENT = "zapdrop://opened-paths";
export const CLOSE_BLOCKED_EVENT = "zapdrop://close-blocked";

export type UnlistenFn = () => void | Promise<void>;

export type DragHoverEvent =
  | { type: "enter"; count: number | null }
  | { type: "over" }
  | { type: "drop" }
  | { type: "leave" };

let fallbackJobCounter = 0;

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function createJobId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  fallbackJobCounter += 1;
  return `job-${Date.now()}-${fallbackJobCounter}`;
}

export function safeUnlisten(unlisten: UnlistenFn | null | undefined): void {
  if (!unlisten) {
    return;
  }
  try {
    void Promise.resolve(unlisten()).catch(() => {});
  } catch {
    // Ignore synchronous unlisten failures during unmount or late cleanup.
  }
}

function normalizeDropBatch(raw: unknown): DropBatch | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const candidate = raw as { batchId?: unknown; paths?: unknown };
  if (
    typeof candidate.batchId !== "number" ||
    !Number.isFinite(candidate.batchId) ||
    candidate.batchId < 0 ||
    !Array.isArray(candidate.paths)
  ) {
    return null;
  }
  const paths = candidate.paths.filter(
    (entry): entry is string => typeof entry === "string" && entry.length > 0,
  );
  if (paths.length === 0) {
    return null;
  }
  return {
    batchId: candidate.batchId,
    paths,
  };
}

export async function takePendingPaths(): Promise<DropBatch | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const raw = await invoke<DropBatch | null>("take_pending_paths");
  return normalizeDropBatch(raw);
}

export async function validatePaths(paths: string[]): Promise<ValidationResult> {
  return invoke<ValidationResult>("validate_paths", { paths });
}

export async function scanTargets(
  jobId: string,
  batchId: number,
  paths: string[],
  onEvent: (event: ScanEvent) => void,
): Promise<ScanSummary> {
  const channel = new Channel<ScanEvent>();
  channel.onmessage = onEvent;
  return invoke<ScanSummary>("scan_targets", {
    jobId,
    batchId,
    paths,
    onEvent: channel,
  });
}

export async function deleteTargets(
  jobId: string,
  batchId: number,
  paths: string[],
  onEvent: (event: DeleteEvent) => void,
): Promise<DeleteSummary> {
  const channel = new Channel<DeleteEvent>();
  channel.onmessage = onEvent;
  return invoke<DeleteSummary>("delete_targets", {
    jobId,
    batchId,
    paths,
    onEvent: channel,
  });
}

export async function cancelJob(jobId: string): Promise<boolean> {
  return invoke<boolean>("cancel_job", { jobId });
}

export async function clearGrants(batchId: number): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke<void>("clear_grants", { batchId });
}

export async function showMainWindow(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke<void>("show_main_window");
}

export async function closeMainWindow(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await getCurrentWindow().close();
}

export async function subscribeOpenedPaths(
  handler: (batch: DropBatch) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<DropBatch>(OPENED_PATHS_EVENT, (event) => {
    const batch = normalizeDropBatch(event.payload);
    if (batch) {
      handler(batch);
    }
  });
}

export async function subscribeCloseBlocked(
  handler: (payload: CloseBlockedPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<CloseBlockedPayload>(CLOSE_BLOCKED_EVENT, (event) => {
    handler(event.payload ?? { reason: "deleting" });
  });
}

export async function subscribeDragDrop(
  handler: (event: DragHoverEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return getCurrentWindow().onDragDropEvent((event) => {
    const payload = event.payload;
    if (payload.type === "enter") {
      handler({
        type: "enter",
        count: payload.paths.length > 0 ? payload.paths.length : null,
      });
      return;
    }
    if (payload.type === "over") {
      handler({ type: "over" });
      return;
    }
    if (payload.type === "drop") {
      handler({ type: "drop" });
      return;
    }
    handler({ type: "leave" });
  });
}
