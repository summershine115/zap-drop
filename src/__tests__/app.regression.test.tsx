import { StrictMode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import indexHtmlRaw from "../../index.html?raw";
import capabilitiesJsonRaw from "../../src-tauri/capabilities/main.json?raw";
import appCssRaw from "../styles/app.css?raw";
import type {
  CloseBlockedPayload,
  DeleteEvent,
  DeleteSummary,
  DropBatch,
  RejectedTarget,
  ScanEvent,
  ScanSummary,
  ValidatedTarget,
} from "../types/ipc";
import {
  formatBreakdown,
  formatBytes,
  formatDeletePhase,
  formatDuration,
  formatRejectionCode,
  formatSpeed,
  formatTargetKind,
} from "../utils/format";

type OpenedPathsHandler = (event: { payload: DropBatch }) => void;
type CloseBlockedHandler = (event: { payload: CloseBlockedPayload }) => void;
type DragEventHandler = (event: {
  payload:
    | { type: "enter"; paths: string[] }
    | { type: "over" }
    | { type: "drop"; paths: string[] }
    | { type: "leave" };
}) => void;

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  onDragDropEvent: vi.fn(),
  closeWindow: vi.fn(),
  openedPathsHandler: null as OpenedPathsHandler | null,
  closeBlockedHandler: null as CloseBlockedHandler | null,
  dragDropHandler: null as DragEventHandler | null,
  callOrder: [] as string[],
}));

vi.mock("@tauri-apps/api/core", () => {
  class MockChannel<T> {
    onmessage: ((message: T) => void) | null = null;
  }

  return {
    Channel: MockChannel,
    invoke: (...args: unknown[]) => mocks.invoke(...args),
  };
});

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => mocks.listen(...args),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onDragDropEvent: (...args: unknown[]) => mocks.onDragDropEvent(...args),
    close: (...args: unknown[]) => mocks.closeWindow(...args),
  }),
}));

import { App, resetBootstrapStateForTests } from "../App";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeTargetsFromPaths(paths: string[]): ValidatedTarget[] {
  return paths.map((p) => ({
    originalPath: p,
    normalizedPath: p,
    name: p.split("/").filter(Boolean).pop() ?? p,
    kind: p.endsWith(".link") ? "symlink" : p.includes(".") ? "file" : "directory",
  }));
}

function makeScanSummary(
  jobId: string,
  paths: string[],
  overrides: Partial<ScanSummary> = {},
): ScanSummary {
  const targets = overrides.targets ?? makeTargetsFromPaths(paths);
  const symlinks = targets.filter((t) => t.kind === "symlink").length;
  const dirs = targets.filter((t) => t.kind === "directory").length;
  const files = targets.length - symlinks - dirs;
  return {
    jobId,
    targets,
    rejected: [],
    totalItems: targets.length,
    totalFiles: files,
    totalDirs: dirs,
    totalSymlinks: symlinks,
    totalBytes: targets.length * 1024,
    scanErrors: [],
    scanErrorCount: 0,
    cancelled: false,
    elapsedMs: 12,
    ...overrides,
  };
}

function makeDeleteSummary(
  jobId: string,
  overrides: Partial<DeleteSummary> = {},
): DeleteSummary {
  return {
    jobId,
    deletedItems: 1,
    deletedFiles: 1,
    deletedDirs: 0,
    deletedSymlinks: 0,
    totalItems: 1,
    freedBytes: 1024,
    failedCount: 0,
    failedItems: [],
    failedItemsTruncated: false,
    rejected: [],
    cancelled: false,
    elapsedMs: 18,
    avgFilesPerSec: 55,
    ...overrides,
  };
}

function emitOpenedBatch(batch: DropBatch): void {
  act(() => {
    mocks.openedPathsHandler?.({ payload: batch });
  });
}

function emitCloseBlocked(payload: CloseBlockedPayload = { reason: "deleting" }): void {
  act(() => {
    mocks.closeBlockedHandler?.({ payload });
  });
}

function emitDragEvent(
  payload:
    | { type: "enter"; paths: string[] }
    | { type: "over" }
    | { type: "drop"; paths: string[] }
    | { type: "leave" },
): void {
  act(() => {
    mocks.dragDropHandler?.({ payload });
  });
}

function parseHexColor(hex: string): [number, number, number] {
  const normalized = hex.trim().replace(/^#/, "");
  const r = Number.parseInt(normalized.slice(0, 2), 16);
  const g = Number.parseInt(normalized.slice(2, 4), 16);
  const b = Number.parseInt(normalized.slice(4, 6), 16);
  return [r, g, b];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexColor(hex).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.03928
      ? srgb / 12.92
      : Math.pow((srgb + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("ZapDrop frontend regression suite", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("zapdrop.locale", "zh-CN");
    (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__ = {};
    resetBootstrapStateForTests();

    mocks.openedPathsHandler = null;
    mocks.closeBlockedHandler = null;
    mocks.dragDropHandler = null;
    mocks.callOrder = [];

    mocks.listen.mockImplementation(
      async (event: string, handler: unknown) => {
        mocks.callOrder.push(`listen:${event}`);
        if (event === "zapdrop://opened-paths") {
          mocks.openedPathsHandler = handler as OpenedPathsHandler;
        } else if (event === "zapdrop://close-blocked") {
          mocks.closeBlockedHandler = handler as CloseBlockedHandler;
        }
        return () => {};
      },
    );

    mocks.onDragDropEvent.mockImplementation(async (handler: DragEventHandler) => {
      mocks.callOrder.push("onDragDropEvent");
      mocks.dragDropHandler = handler;
      return () => {};
    });

    mocks.closeWindow.mockResolvedValue(undefined);

    mocks.invoke.mockImplementation(
      async (cmd: string, args?: Record<string, unknown>) => {
        mocks.callOrder.push(`invoke:${cmd}`);
        switch (cmd) {
          case "take_pending_paths":
            return null;
          case "show_main_window":
            return undefined;
          case "clear_grants":
            return undefined;
          case "cancel_job":
            return true;
          case "scan_targets": {
            const jobId = String(args?.jobId ?? "scan-1");
            const paths = (args?.paths as string[]) ?? [];
            return makeScanSummary(jobId, paths);
          }
          case "delete_targets": {
            const jobId = String(args?.jobId ?? "del-1");
            const paths = (args?.paths as string[]) ?? [];
            return makeDeleteSummary(jobId, {
              deletedItems: paths.length,
              deletedFiles: paths.length,
              totalItems: paths.length,
            });
          }
          default:
            return undefined;
        }
      },
    );
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    window.localStorage.clear();
    delete (window as unknown as { __TAURI_INTERNALS__?: object })
      .__TAURI_INTERNALS__;
  });

  describe("Startup rendering, inline HTML background, and bootstrap sequencing (LEDA-11)", () => {
    it("declares light/dark color-scheme and inline background colors in index.html without external resources", () => {
      const html = indexHtmlRaw;
      expect(html).toContain('<meta name="color-scheme" content="light dark"');
      expect(html).toContain("color-scheme: light dark");
      expect(html).toContain("margin: 0");
      expect(html).toContain("background: #ffffff");
      expect(html).toContain("prefers-color-scheme: dark");
      expect(html).toContain("background: #1e1e20");
      expect(html).not.toMatch(/https?:\/\//i);
    });

    it("registers opened-paths listener before take_pending_paths without waiting for drag-drop or close-blocked", async () => {
      const dragDeferred = createDeferred<() => void>();
      const closeDeferred = createDeferred<() => void>();
      const pendingBatch: DropBatch = {
        batchId: 1,
        paths: ["/tmp/cold-start.txt"],
      };

      mocks.onDragDropEvent.mockImplementation(() => dragDeferred.promise);
      mocks.listen.mockImplementation(
        async (event: string, handler: unknown) => {
          mocks.callOrder.push(`listen:${event}`);
          if (event === "zapdrop://opened-paths") {
            mocks.openedPathsHandler = handler as OpenedPathsHandler;
            return () => {};
          }
          if (event === "zapdrop://close-blocked") {
            return closeDeferred.promise;
          }
          return () => {};
        },
      );
      mocks.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
        mocks.callOrder.push(`invoke:${cmd}`);
        if (cmd === "take_pending_paths") return pendingBatch;
        if (cmd === "scan_targets") {
          return makeScanSummary(String(args?.jobId), (args?.paths as string[]) ?? []);
        }
        return undefined;
      });

      render(<App />);

      await waitFor(() => {
        expect(screen.getByText("确认永久删除")).toBeTruthy();
      });

      const listenIndex = mocks.callOrder.indexOf("listen:zapdrop://opened-paths");
      const takeIndex = mocks.callOrder.indexOf("invoke:take_pending_paths");
      expect(listenIndex).toBeGreaterThanOrEqual(0);
      expect(takeIndex).toBeGreaterThan(listenIndex);
      expect(screen.getByText("cold-start.txt")).toBeTruthy();
    });

    it("reveals main window once via rAF and deduplicates across React StrictMode", async () => {
      render(
        <StrictMode>
          <App />
        </StrictMode>,
      );

      await waitFor(() => {
        const calls = mocks.invoke.mock.calls.filter(
          ([cmd]) => cmd === "show_main_window",
        );
        expect(calls).toHaveLength(1);
      });
    });

    it("falls back to 48ms timer to reveal window when requestAnimationFrame is paused", async () => {
      vi.useFakeTimers();
      vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
      vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

      render(<App />);

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(
        mocks.invoke.mock.calls.filter(([cmd]) => cmd === "show_main_window"),
      ).toHaveLength(0);

      await act(async () => {
        vi.advanceTimersByTime(60);
        await Promise.resolve();
      });

      expect(
        mocks.invoke.mock.calls.filter(([cmd]) => cmd === "show_main_window"),
      ).toHaveLength(1);
    });

    it("coordinates cold-start Dock path within 80ms before showing main window and reveals after 80ms if pending stalls", async () => {
      vi.useFakeTimers();
      const pendingDeferred = createDeferred<DropBatch | null>();
      const scanDeferred = createDeferred<ScanSummary>();
      const rafCallbacks: FrameRequestCallback[] = [];
      vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
        rafCallbacks.push(cb);
        return rafCallbacks.length;
      });
      vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

      mocks.invoke.mockImplementation((cmd: string) => {
        if (cmd === "take_pending_paths") return pendingDeferred.promise;
        if (cmd === "scan_targets") return scanDeferred.promise;
        return Promise.resolve(undefined);
      });

      render(<App />);

      await act(async () => {
        vi.advanceTimersByTime(30);
        await Promise.resolve();
      });
      expect(
        mocks.invoke.mock.calls.filter(([cmd]) => cmd === "show_main_window"),
      ).toHaveLength(0);

      await act(async () => {
        pendingDeferred.resolve({ batchId: 1, paths: ["/tmp/dock-cold.txt"] });
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(screen.getByText("正在安全校验与清点目标…")).toBeTruthy();

      await act(async () => {
        while (rafCallbacks.length > 0) {
          rafCallbacks.shift()?.(performance.now());
        }
        await Promise.resolve();
      });

      expect(
        mocks.invoke.mock.calls.filter(([cmd]) => cmd === "show_main_window"),
      ).toHaveLength(1);

      cleanup();
      resetBootstrapStateForTests();
      mocks.invoke.mockClear();

      const stalledPending = createDeferred<DropBatch | null>();
      mocks.invoke.mockImplementation((cmd: string) => {
        if (cmd === "take_pending_paths") return stalledPending.promise;
        return Promise.resolve(undefined);
      });

      render(<App />);
      await act(async () => {
        vi.advanceTimersByTime(140);
        await Promise.resolve();
      });

      expect(
        mocks.invoke.mock.calls.filter(([cmd]) => cmd === "show_main_window"),
      ).toHaveLength(1);
    });

    it("silently swallows show_main_window errors and is a no-op outside Tauri runtime", async () => {
      const unhandled: unknown[] = [];
      const onUnhandled = (event: PromiseRejectionEvent) => {
        unhandled.push(event.reason);
      };
      window.addEventListener("unhandledrejection", onUnhandled);

      mocks.invoke.mockImplementation(async (cmd: string) => {
        if (cmd === "show_main_window") {
          throw new Error("window show failed");
        }
        return null;
      });

      try {
        render(<App />);
        await waitFor(() => {
          expect(
            mocks.invoke.mock.calls.filter(([cmd]) => cmd === "show_main_window"),
          ).toHaveLength(1);
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 0));
        });
        expect(unhandled).toHaveLength(0);
      } finally {
        window.removeEventListener("unhandledrejection", onUnhandled);
      }

      cleanup();
      resetBootstrapStateForTests();
      mocks.invoke.mockClear();
      delete (window as unknown as { __TAURI_INTERNALS__?: object })
        .__TAURI_INTERNALS__;

      render(<App />);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 120));
      });
      expect(mocks.invoke).not.toHaveBeenCalled();
    });
  });

  describe("AppCleaner UI, integrated titlebar, compact 420x340 layout, and WCAG AA contrast (LEDA-10)", () => {
    it("renders single 44px drag-region titlebar with ZapDrop title, no hide button, and hides status pill in idle", async () => {
      const { container } = render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      const header = container.querySelector("header.titlebar");
      expect(header).not.toBeNull();
      expect(header?.hasAttribute("data-tauri-drag-region")).toBe(true);
      expect(screen.getByRole("heading", { level: 1, name: "ZapDrop" })).toBeTruthy();
      expect(screen.queryByLabelText("隐藏窗口")).toBeNull();
      expect(container.querySelector(".status-pill")).toBeNull();

      const langToggle = container.querySelector("button.lang-toggle");
      expect(langToggle).not.toBeNull();
      expect(langToggle?.hasAttribute("data-tauri-drag-region")).toBe(false);
      expect(
        langToggle?.querySelectorAll("[data-tauri-drag-region]").length ?? 0,
      ).toBe(0);

      // Minimal DropzoneView with 96x96 well, folder+arrow icon, .scroll-panel, and drag highlight
      expect(container.querySelector(".dropzone-view .scroll-panel")).not.toBeNull();
      const well = container.querySelector(".dropzone-well");
      expect(well).not.toBeNull();
      const icon = well?.querySelector("svg.dropzone-well-icon");
      expect(icon).not.toBeNull();
      expect(icon?.querySelectorAll("path")).toHaveLength(2);
      expect(screen.getByRole("heading", { level: 2 })).toBeTruthy();

      emitDragEvent({ type: "enter", paths: ["/tmp/a.txt", "/tmp/b.txt"] });
      expect(well?.classList.contains("is-dragging")).toBe(true);
      expect(screen.getByText(/松开鼠标/)).toBeTruthy();

      emitDragEvent({ type: "leave" });
      expect(well?.classList.contains("is-dragging")).toBe(false);

      // Non-idle state shows status pill
      emitOpenedBatch({ batchId: 1, paths: ["/tmp/a.txt"] });
      await waitFor(() => {
        expect(container.querySelector(".status-pill")?.textContent).toBe("待确认");
      });
    });

    it("unifies scrollable content panel and non-shrinking footer across compact views and meets WCAG AA contrast", async () => {
      const css = appCssRaw;

      // Layout invariants for 420x340
      expect(css).toMatch(/\.scroll-panel\s*\{[^}]*min-height:\s*0/s);
      expect(css).toMatch(/\.scroll-panel\s*\{[^}]*overflow-y:\s*auto/s);
      expect(css).toMatch(/\.scroll-panel\s*\{[^}]*overscroll-behavior:\s*contain/s);
      expect(css).toMatch(/\.scroll-panel\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0/s);
      expect(css).toMatch(/\.view-footer\s*\{[^}]*flex-shrink:\s*0/s);
      expect(css).not.toContain(".icon-btn");
      expect(css).not.toContain(".native-switch");
      expect(css).not.toContain(".switch-row");

      // Original LEDA-11 visual alignment invariants
      expect(css).toMatch(
        /\.titlebar\s*\{[^}]*height:\s*44px[^}]*border-bottom:\s*1px solid var\(--border\)[^}]*background:\s*var\(--titlebar-bg\)/s,
      );
      expect(css).toMatch(
        /\.dropzone-well\s*\{[^}]*width:\s*96px[^}]*height:\s*96px[^}]*border-radius:\s*24px[^}]*border:\s*2px dashed var\(--border-strong\)[^}]*background:\s*transparent/s,
      );
      expect(css).toMatch(
        /\.dropzone-well\.is-dragging\s*\{[^}]*border-color:\s*var\(--accent\)[^}]*background:\s*var\(--accent-soft\)/s,
      );
      expect(css).toMatch(
        /\.dropzone-headline\s*\{[^}]*font-size:\s*19px[^}]*font-weight:\s*300[^}]*color:\s*var\(--text-secondary\)/s,
      );
      expect(css).toMatch(
        /\.dropzone-headline strong\s*\{[^}]*font-weight:\s*600[^}]*color:\s*var\(--text-primary\)/s,
      );
      expect(css).toMatch(
        /\.dropzone-subtitle\s*\{[^}]*font-size:\s*12px[^}]*color:\s*var\(--text-muted\)/s,
      );

      // WCAG AA contrast checks for light & dark solid buttons, titlebar, and dropzone typography
      const extractVar = (name: string): string => {
        const match = css.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
        expect(match, `Missing CSS token ${name}`).not.toBeNull();
        return match![1];
      };

      const lightCanvas = extractVar("--bg-light");
      const lightTitlebar = extractVar("--titlebar-bg-light");
      const darkTitlebar = extractVar("--titlebar-bg-dark");
      const lightTextPrimary = extractVar("--text-primary-light");
      const lightTextSecondary = extractVar("--text-secondary-light");
      const lightTextMuted = extractVar("--text-muted-light");
      const darkTextPrimary = extractVar("--text-primary-dark");
      const darkTextSecondary = extractVar("--text-secondary-dark");
      const darkTextMuted = extractVar("--text-muted-dark");
      const lightPrimary = extractVar("--btn-primary-bg-light");
      const lightPrimaryHover = extractVar("--btn-primary-bg-hover-light");
      const lightDanger = extractVar("--btn-danger-bg-light");
      const lightDangerHover = extractVar("--btn-danger-bg-hover-light");
      const darkPrimary = extractVar("--btn-primary-bg-dark");
      const darkPrimaryHover = extractVar("--btn-primary-bg-hover-dark");
      const darkDanger = extractVar("--btn-danger-bg-dark");
      const darkDangerHover = extractVar("--btn-danger-bg-hover-dark");
      const darkCanvas = extractVar("--bg-dark");

      expect(lightTitlebar).not.toBe(lightCanvas);
      expect(darkTitlebar).not.toBe(darkCanvas);
      expect(contrastRatio(lightTextPrimary, lightTitlebar)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(darkTextPrimary, darkTitlebar)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(lightTextSecondary, lightCanvas)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(darkTextSecondary, darkCanvas)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(lightTextMuted, lightCanvas)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(darkTextMuted, darkCanvas)).toBeGreaterThanOrEqual(4.5);

      for (const fill of [
        lightPrimary,
        lightPrimaryHover,
        lightDanger,
        lightDangerHover,
        darkPrimary,
        darkPrimaryHover,
        darkDanger,
        darkDangerHover,
      ]) {
        expect(contrastRatio("#ffffff", fill)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(darkPrimary, darkCanvas)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(darkDanger, darkCanvas)).toBeGreaterThanOrEqual(3.0);

      // Tauri capabilities check
      const cap = JSON.parse(capabilitiesJsonRaw) as { permissions: string[] };
      expect(cap.permissions).toContain("core:window:allow-close");
      expect(cap.permissions).toContain("core:window:allow-start-dragging");
      expect(cap.permissions).toContain(
        "core:window:allow-internal-toggle-maximize",
      );
      expect(cap.permissions).not.toContain("core:window:allow-hide");
    });

    it("keeps DeletingView failure note inside .scroll-panel and cancel button clickable in footer alongside close-blocked banner", async () => {
      const deleteDeferred = createDeferred<DeleteSummary>();
      let deleteChannel: { onmessage: ((ev: DeleteEvent) => void) | null } | null =
        null;

      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") return null;
          if (cmd === "scan_targets") {
            return makeScanSummary(String(args?.jobId), (args?.paths as string[]) ?? []);
          }
          if (cmd === "delete_targets") {
            deleteChannel = args?.onEvent as {
              onmessage: ((ev: DeleteEvent) => void) | null;
            };
            return deleteDeferred.promise;
          }
          if (cmd === "cancel_job") return true;
          return undefined;
        },
      );

      const { container } = render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/file-a.txt"] });
      await waitFor(() => expect(screen.getByText("确认永久删除")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /永久删除/ }));
      await waitFor(() => expect(screen.getByText("正在永久删除…")).toBeTruthy());

      act(() => {
        deleteChannel?.onmessage?.({
          event: "progress",
          data: {
            jobId: "del-1",
            phase: "deleting_files",
            deletedItems: 2,
            totalItems: 10,
            failedCount: 1,
            freedBytes: 4096,
            filesPerSec: 1200,
            elapsedMs: 120,
          },
        });
      });
      emitCloseBlocked({ reason: "deleting" });

      const scrollPanel = container.querySelector(".deleting-view .scroll-panel");
      const footer = container.querySelector(".deleting-view footer.view-footer");
      expect(scrollPanel).not.toBeNull();
      expect(footer).not.toBeNull();
      expect(scrollPanel?.contains(footer!)).toBe(false);
      expect(scrollPanel?.querySelector(".live-failure-note")).not.toBeNull();
      expect(
        screen.getByText(/删除任务正在进行中，请先取消或等待完成后再关闭窗口/),
      ).toBeTruthy();

      const cancelBtn = within(footer as HTMLElement).getByRole("button", {
        name: /取消任务/,
      });
      fireEvent.click(cancelBtn);
      await waitFor(() => {
        expect(
          mocks.invoke.mock.calls.some(([cmd]) => cmd === "cancel_job"),
        ).toBe(true);
      });
    });

    it("keeps ResultView rejected/failed details inside .scroll-panel and retry/close buttons clickable when revocation fails", async () => {
      const rejected: RejectedTarget[] = [
        {
          originalPath: "/System",
          normalizedPath: "/System",
          code: "PROTECTED_PATH",
          reason: "系统保护目录禁止删除",
        },
      ];
      let clearCalls = 0;

      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") return null;
          if (cmd === "scan_targets") {
            return makeScanSummary(String(args?.jobId), ["/tmp/ok.txt"], {
              rejected,
            });
          }
          if (cmd === "delete_targets") {
            return makeDeleteSummary(String(args?.jobId), {
              deletedItems: 0,
              deletedFiles: 0,
              failedCount: 205,
              failedItems: [
                {
                  path: "/tmp/locked.txt",
                  code: "PERMISSION_DENIED",
                  message: "Operation not permitted",
                },
              ],
              failedItemsTruncated: true,
              rejected,
            });
          }
          if (cmd === "clear_grants") {
            clearCalls += 1;
            if (clearCalls === 1) {
              throw new Error("IPC timeout");
            }
            return undefined;
          }
          return undefined;
        },
      );

      const { container } = render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/ok.txt", "/System"] });
      await waitFor(() => expect(screen.getByText("确认永久删除")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /永久删除/ }));
      await waitFor(() => expect(screen.getByText("删除失败")).toBeTruthy());

      // Trigger revocation failure from ResultView
      fireEvent.click(screen.getByRole("button", { name: "继续拖入" }));
      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain("撤销授权失败");
      });

      const scrollPanel = container.querySelector(".result-view .scroll-panel");
      const footer = container.querySelector(".result-view footer.view-footer");
      expect(scrollPanel).not.toBeNull();
      expect(footer).not.toBeNull();
      expect(scrollPanel?.contains(footer!)).toBe(false);
      expect(scrollPanel?.textContent).toContain("系统保护目录禁止删除");
      expect(scrollPanel?.textContent).toContain("仅展示前 1 条失败记录");

      fireEvent.click(
        within(footer as HTMLElement).getByRole("button", { name: "关闭窗口" }),
      );
      expect(mocks.closeWindow).toHaveBeenCalledTimes(1);

      fireEvent.click(
        within(footer as HTMLElement).getByRole("button", {
          name: "重试撤销授权",
        }),
      );
      await waitFor(() => {
        expect(screen.getByText(/文件或文件夹/)).toBeTruthy();
      });
    });
  });

  describe("No Dry Run contract, keyboard shortcuts, and cancel error handling (LEDA-6 & LEDA-11)", () => {
    it("removes all Dry Run UI and calls delete_targets without dryRun parameter", async () => {
      render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/target.txt", "/tmp/my.link"] });
      await waitFor(() => expect(screen.getByText("确认永久删除")).toBeTruthy());

      expect(screen.queryByRole("switch")).toBeNull();
      expect(document.body.textContent).not.toContain("演练");
      expect(screen.getByText(/仅删除链接本身/)).toBeTruthy();

      // Focusing Cancel button and pressing Enter must NOT trigger delete_targets
      const cancelButton = screen.getByRole("button", { name: /取消/ });
      cancelButton.focus();
      fireEvent.keyDown(cancelButton, { key: "Enter" });
      expect(
        mocks.invoke.mock.calls.filter(([cmd]) => cmd === "delete_targets"),
      ).toHaveLength(0);

      // Pressing Enter on non-interactive area triggers permanent deletion without dryRun
      cancelButton.blur();
      fireEvent.keyDown(document.body, { key: "Enter" });

      await waitFor(() => {
        const deleteCall = mocks.invoke.mock.calls.find(
          ([cmd]) => cmd === "delete_targets",
        );
        expect(deleteCall).toBeDefined();
        const payload = deleteCall?.[1] as Record<string, unknown>;
        expect(payload.batchId).toBe(1);
        expect(payload.paths).toEqual(["/tmp/target.txt", "/tmp/my.link"]);
        expect("dryRun" in payload).toBe(false);
        expect("dry_run" in payload).toBe(false);
      });

      await waitFor(() => expect(screen.getByText("删除完成")).toBeTruthy());
      expect(document.body.textContent).not.toContain("演练");
      expect(screen.getByText("已处理体积（逻辑）")).toBeTruthy();
    });

    it("does not trigger delete_targets on Enter when all targets are rejected", async () => {
      mocks.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === "take_pending_paths") return null;
        if (cmd === "scan_targets") {
          return makeScanSummary(String(args?.jobId), [], {
            targets: [],
            rejected: [
              {
                originalPath: "/System",
                normalizedPath: "/System",
                code: "PROTECTED_PATH",
                reason: "禁止删除系统目录",
              },
            ],
          });
        }
        return undefined;
      });

      render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/System"] });
      await waitFor(() => expect(screen.getByText("无可删除目标")).toBeTruthy());

      fireEvent.keyDown(document.body, { key: "Enter" });
      expect(
        mocks.invoke.mock.calls.filter(([cmd]) => cmd === "delete_targets"),
      ).toHaveLength(0);
    });

    it("restores cancel button and alerts when cancel_job returns false or rejects", async () => {
      const scanDeferred = createDeferred<ScanSummary>();
      let cancelAttempt = 0;

      mocks.invoke.mockImplementation(async (cmd: string) => {
        if (cmd === "take_pending_paths") return null;
        if (cmd === "scan_targets") return scanDeferred.promise;
        if (cmd === "cancel_job") {
          cancelAttempt += 1;
          if (cancelAttempt === 1) return false;
          if (cancelAttempt === 2) throw new Error("IPC channel closed");
          return true;
        }
        return undefined;
      });

      render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/big-dir"] });
      await waitFor(() => expect(screen.getByText("正在安全校验与清点目标…")).toBeTruthy());

      // Attempt 1: returns false -> restores button & warning status
      fireEvent.click(screen.getByRole("button", { name: /取消扫描/ }));
      await waitFor(() => {
        expect(screen.getByRole("status").textContent).toContain(
          "后端未匹配到运行中任务或任务即将结束",
        );
      });
      expect(
        (screen.getByRole("button", { name: /取消扫描/ }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);

      // Attempt 2: rejects -> restores button & alert
      fireEvent.click(screen.getByRole("button", { name: /取消扫描/ }));
      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain(
          "取消任务失败：IPC channel closed",
        );
      });
      expect(
        (screen.getByRole("button", { name: /取消扫描/ }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);

      // Attempt 3: returns true -> stays disabled "正在取消…"
      fireEvent.click(screen.getByRole("button", { name: /取消扫描/ }));
      await waitFor(() => {
        const btn = screen.getByRole("button", {
          name: /正在取消/,
        }) as HTMLButtonElement;
        expect(btn.disabled).toBe(true);
      });
    });
  });

  describe("Continuous drop accumulation, settling window, and cold-start dedupe (LEDA-7)", () => {
    it("accumulates multiple drops across confirm and scanning states and deletes full accumulated batch", async () => {
      const scan1 = createDeferred<ScanSummary>();
      const scan2 = createDeferred<ScanSummary>();
      let scanCalls = 0;

      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") return null;
          if (cmd === "scan_targets") {
            scanCalls += 1;
            if (scanCalls === 1) return scan1.promise;
            if (scanCalls === 2) return scan2.promise;
            return makeScanSummary(String(args?.jobId), (args?.paths as string[]) ?? []);
          }
          if (cmd === "delete_targets") {
            const paths = (args?.paths as string[]) ?? [];
            return makeDeleteSummary(String(args?.jobId), {
              deletedItems: paths.length,
              deletedFiles: paths.length,
              totalItems: paths.length,
            });
          }
          return true;
        },
      );

      render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      // Drop 1 starts scanning
      emitOpenedBatch({ batchId: 1, paths: ["/tmp/a.txt"] });
      await waitFor(() => expect(screen.getByText("正在安全校验与清点目标…")).toBeTruthy());

      // Hover during scanning shows append copy
      emitDragEvent({ type: "enter", paths: ["/tmp/b.txt"] });
      expect(screen.getByText("松开鼠标以追加 1 个项目")).toBeTruthy();
      expect(
        screen.getByText("将合并到当前待删列表并重新执行安全校验"),
      ).toBeTruthy();
      // Native window drop event only clears hover, does NOT directly scan
      emitDragEvent({ type: "drop", paths: ["/tmp/b.txt"] });
      expect(scanCalls).toBe(1);

      // Rust emits accumulated batch 2 while scan 1 is in flight -> cancels scan 1, scans [a, b]
      emitOpenedBatch({ batchId: 2, paths: ["/tmp/a.txt", "/tmp/b.txt"] });
      await waitFor(() => expect(scanCalls).toBe(2));
      expect(
        mocks.invoke.mock.calls.some(([cmd]) => cmd === "cancel_job"),
      ).toBe(true);

      await act(async () => {
        scan2.resolve(
          makeScanSummary("scan-2", ["/tmp/a.txt", "/tmp/b.txt"]),
        );
      });

      await waitFor(() => {
        expect(screen.getByText("确认永久删除")).toBeTruthy();
        expect(screen.getByText("a.txt")).toBeTruthy();
        expect(screen.getByText("b.txt")).toBeTruthy();
      });

      // Hover on ConfirmView shows append copy
      emitDragEvent({ type: "enter", paths: ["/tmp/c.txt"] });
      expect(screen.getByText("松开鼠标以追加 1 个项目")).toBeTruthy();
      emitDragEvent({ type: "leave" });

      // Delete sends batchId=2 and full accumulated paths
      fireEvent.click(screen.getByRole("button", { name: /永久删除/ }));
      await waitFor(() => expect(screen.getByText("删除完成")).toBeTruthy());

      const deleteCall = mocks.invoke.mock.calls.find(
        ([cmd]) => cmd === "delete_targets",
      );
      expect(deleteCall?.[1]).toMatchObject({
        batchId: 2,
        paths: ["/tmp/a.txt", "/tmp/b.txt"],
      });

      // Hover on ResultView shows new-list copy (not append, not replace)
      emitDragEvent({ type: "enter", paths: ["/tmp/new.txt"] });
      expect(screen.getByText("松开鼠标以扫描 1 个新项目")).toBeTruthy();
      expect(screen.getByText("将开始新的待删列表并执行安全校验")).toBeTruthy();
    });

    it("deduplicates same batchId across opened-paths event and take_pending_paths in both arrival orders", async () => {
      const pendingDeferred = createDeferred<DropBatch | null>();
      let scanCount = 0;

      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") return pendingDeferred.promise;
          if (cmd === "scan_targets") {
            scanCount += 1;
            return makeScanSummary(String(args?.jobId), ["/tmp/a.txt", "/tmp/b.txt"], {
              rejected: [
                {
                  originalPath: "/System",
                  normalizedPath: "/System",
                  code: "PROTECTED_PATH",
                  reason: "受保护目录",
                },
              ],
            });
          }
          return undefined;
        },
      );

      render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      // Order 1: event arrives before take_pending_paths resolves with same batchId
      emitOpenedBatch({ batchId: 1, paths: ["/tmp/a.txt", "/System", "/tmp/b.txt"] });
      await act(async () => {
        pendingDeferred.resolve({
          batchId: 1,
          paths: ["/tmp/a.txt", "/System", "/tmp/b.txt"],
        });
      });

      await waitFor(() => expect(screen.getByText("确认永久删除")).toBeTruthy());
      expect(scanCount).toBe(1);
      expect(screen.getAllByText("/System")).toHaveLength(1);
    });

    it("queues latest positive batch during deleting settling window and ignores batchId=0 non-blockingly", async () => {
      const deleteDeferred = createDeferred<DeleteSummary>();

      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") return null;
          if (cmd === "scan_targets") {
            return makeScanSummary(String(args?.jobId), (args?.paths as string[]) ?? []);
          }
          if (cmd === "delete_targets") {
            return deleteDeferred.promise;
          }
          return undefined;
        },
      );

      render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/first.txt"] });
      await waitFor(() => expect(screen.getByText("确认永久删除")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /永久删除/ }));
      await waitFor(() => expect(screen.getByText("正在永久删除…")).toBeTruthy());

      // batchId=0 shows non-blocking warning
      emitOpenedBatch({ batchId: 0, paths: ["/tmp/ignored.txt"] });
      expect(screen.getByRole("status").textContent).toContain("已忽略");

      // Settling window receives 2 -> 3 -> 2 -> 1; only 3 should be scanned once delete settles
      emitOpenedBatch({ batchId: 2, paths: ["/tmp/second.txt"] });
      emitOpenedBatch({ batchId: 3, paths: ["/tmp/third.txt"] });
      emitOpenedBatch({ batchId: 2, paths: ["/tmp/stale.txt"] });
      emitOpenedBatch({ batchId: 1, paths: ["/tmp/older.txt"] });

      await act(async () => {
        deleteDeferred.resolve(makeDeleteSummary("del-1"));
      });

      await waitFor(() => {
        expect(screen.getByText("确认永久删除")).toBeTruthy();
        expect(screen.getByText("third.txt")).toBeTruthy();
      });

      const scanCalls = mocks.invoke.mock.calls.filter(
        ([cmd]) => cmd === "scan_targets",
      );
      expect(scanCalls.map(([, a]) => (a as { batchId: number }).batchId)).toEqual([
        1, 3,
      ]);
      expect(
        mocks.invoke.mock.calls.filter(([cmd]) => cmd === "clear_grants"),
      ).toHaveLength(0);

      // Cancelling batch 3 calls clear_grants(3)
      fireEvent.click(screen.getByRole("button", { name: /取消/ }));
      await waitFor(() => {
        expect(mocks.invoke).toHaveBeenCalledWith("clear_grants", { batchId: 3 });
      });
    });

    it("also consumes queued positive batch when delete_targets rejects during settling window", async () => {
      const deleteDeferred = createDeferred<DeleteSummary>();

      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") return null;
          if (cmd === "scan_targets") {
            return makeScanSummary(String(args?.jobId), (args?.paths as string[]) ?? []);
          }
          if (cmd === "delete_targets") return deleteDeferred.promise;
          return undefined;
        },
      );

      render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/a.txt"] });
      await waitFor(() => expect(screen.getByText("确认永久删除")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /永久删除/ }));
      await waitFor(() => expect(screen.getByText("正在永久删除…")).toBeTruthy());

      emitOpenedBatch({ batchId: 2, paths: ["/tmp/b.txt"] });

      await act(async () => {
        deleteDeferred.reject(new Error("delete error"));
      });

      await waitFor(() => {
        expect(screen.getByText("确认永久删除")).toBeTruthy();
        expect(screen.getByText("b.txt")).toBeTruthy();
      });
      expect(
        mocks.invoke.mock.calls.filter(([cmd]) => cmd === "clear_grants"),
      ).toHaveLength(0);
    });
  });

  describe("Revocation failure, retry, and superseded batch blocking (LEDA-6 & LEDA-7)", () => {
    it("blocks idle return and deletion when clear_grants fails, switches subtitle guidance, and retries with original batchId", async () => {
      const clearDeferred = createDeferred<void>();
      let clearCalls = 0;

      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") return null;
          if (cmd === "scan_targets") {
            return makeScanSummary(String(args?.jobId), (args?.paths as string[]) ?? []);
          }
          if (cmd === "clear_grants") {
            clearCalls += 1;
            if (clearCalls === 1) return clearDeferred.promise;
            return undefined;
          }
          return undefined;
        },
      );

      render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/a.txt"] });
      await waitFor(() => expect(screen.getByText("确认永久删除")).toBeTruthy());

      // Click cancel -> pending state updates subtitle and disables actions
      fireEvent.click(screen.getByRole("button", { name: /取消/ }));
      expect(screen.getByText("正在撤销本次拖入授权，请稍候…")).toBeTruthy();
      expect(document.body.textContent).not.toContain("可继续拖入更多项目");
      expect(
        (screen.getByRole("button", { name: /永久删除/ }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);

      // Fail clear_grants(1)
      await act(async () => {
        clearDeferred.reject(new Error("revoke error"));
      });

      await waitFor(() => {
        expect(screen.getAllByRole("alert")).toHaveLength(1);
        expect(screen.getByRole("alert").textContent).toContain(
          "撤销授权失败：revoke error",
        );
      });
      expect(document.body.textContent).not.toContain("可继续拖入更多项目");
      expect(
        (screen.getByRole("button", { name: /永久删除/ }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);

      // Enter & Esc cannot bypass failed revocation
      fireEvent.keyDown(document.body, { key: "Enter" });
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(
        mocks.invoke.mock.calls.filter(([cmd]) => cmd === "delete_targets"),
      ).toHaveLength(0);
      expect(screen.getByText("确认永久删除")).toBeTruthy();

      // Hover during revocation is busy
      emitDragEvent({ type: "enter", paths: ["/tmp/b.txt"] });
      expect(screen.getByText("请先完成旧批次授权撤销")).toBeTruthy();
      emitDragEvent({ type: "leave" });

      // Retry carries original batchId=1 and succeeds -> idle
      fireEvent.click(screen.getByRole("button", { name: "重试撤销授权" }));
      await waitFor(() => {
        expect(screen.getByText(/文件或文件夹/)).toBeTruthy();
      });
      expect(mocks.invoke).toHaveBeenLastCalledWith("clear_grants", {
        batchId: 1,
      });
    });

    it("handles reverse order: clear_grants(1) rejects before batch 2 arrives, blocks scan of batch 2, and revokes batch 2", async () => {
      const clear1 = createDeferred<void>();
      const clear2 = createDeferred<void>();
      let scanCalls = 0;

      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") return null;
          if (cmd === "scan_targets") {
            scanCalls += 1;
            return makeScanSummary(String(args?.jobId), (args?.paths as string[]) ?? []);
          }
          if (cmd === "clear_grants") {
            if (args?.batchId === 1) return clear1.promise;
            if (args?.batchId === 2) return clear2.promise;
          }
          return undefined;
        },
      );

      render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/a.txt"] });
      await waitFor(() => expect(screen.getByText("确认永久删除")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /取消/ }));

      // Stale clear_grants(1) rejects BEFORE batch 2 event arrives
      await act(async () => {
        clear1.reject(new Error("已有更新的待删批次，旧批次撤销未生效"));
      });
      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain("已有更新的待删批次");
      });

      // Now batch 2 ([a, b]) arrives -> must NOT scan batch 2, must auto-revoke batch 2
      emitOpenedBatch({ batchId: 2, paths: ["/tmp/a.txt", "/tmp/b.txt"] });
      await waitFor(() => {
        expect(mocks.invoke).toHaveBeenCalledWith("clear_grants", { batchId: 2 });
      });
      expect(scanCalls).toBe(1);
      expect(screen.getByText("正在撤销拖入授权…")).toBeTruthy();

      await act(async () => {
        clear2.resolve(undefined);
      });

      await waitFor(() => {
        expect(screen.getByText(/文件或文件夹/)).toBeTruthy();
        expect(screen.getByRole("status").textContent).toContain("请重新拖入");
      });
    });

    it("isolates late clear_grants(1) settlement when batch 2 arrives while revocation is pending", async () => {
      const clear1 = createDeferred<void>();
      const clear2 = createDeferred<void>();
      let scanCalls = 0;

      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") return null;
          if (cmd === "scan_targets") {
            scanCalls += 1;
            return makeScanSummary(String(args?.jobId), (args?.paths as string[]) ?? []);
          }
          if (cmd === "clear_grants") {
            if (args?.batchId === 1) return clear1.promise;
            if (args?.batchId === 2) return clear2.promise;
          }
          return undefined;
        },
      );

      render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/a.txt"] });
      await waitFor(() => expect(screen.getByText("确认永久删除")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /取消/ }));

      // Batch 2 arrives while clear_grants(1) is still pending
      emitOpenedBatch({ batchId: 2, paths: ["/tmp/a.txt", "/tmp/b.txt"] });
      await waitFor(() => {
        expect(mocks.invoke).toHaveBeenCalledWith("clear_grants", { batchId: 2 });
      });
      expect(scanCalls).toBe(1);

      // Late resolution of clear_grants(1) must be ignored
      await act(async () => {
        clear1.resolve(undefined);
      });
      expect(screen.getByText("正在撤销拖入授权…")).toBeTruthy();

      // Resolving clear_grants(2) returns to idle
      await act(async () => {
        clear2.resolve(undefined);
      });
      await waitFor(() => expect(screen.getByText(/文件或文件夹/)).toBeTruthy());
    });

    it("enters RevokingView retry state when clear_grants fails after scan cancel, scan error, or delete error", async () => {
      let clearFailOnce = true;

      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") return null;
          if (cmd === "scan_targets") {
            throw new Error("scan crashed");
          }
          if (cmd === "clear_grants") {
            if (clearFailOnce) {
              clearFailOnce = false;
              throw new Error("revoke after scan error failed");
            }
            return undefined;
          }
          return undefined;
        },
      );

      render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/fail.txt"] });
      await waitFor(() => {
        expect(screen.getByText("撤销拖入授权失败")).toBeTruthy();
        expect(screen.getByRole("alert").textContent).toContain(
          "revoke after scan error failed",
        );
      });

      fireEvent.click(screen.getByRole("button", { name: "重试撤销授权" }));
      await waitFor(() => {
        expect(screen.getByText(/文件或文件夹/)).toBeTruthy();
        expect(screen.getByRole("alert").textContent).toContain(
          "扫描失败：scan crashed",
        );
      });
    });
  });

  describe("Window close guard, non-blocking close-blocked listener, and safeUnlisten (LEDA-8)", () => {
    it("calls close() from empty ConfirmView and shows dismissible alert on close error", async () => {
      mocks.closeWindow.mockRejectedValueOnce(new Error("close denied"));
      mocks.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === "take_pending_paths") return null;
        if (cmd === "scan_targets") {
          return makeScanSummary(String(args?.jobId), [], {
            targets: [],
            rejected: [
              {
                originalPath: "/System",
                normalizedPath: "/System",
                code: "PROTECTED_PATH",
                reason: "系统目录受保护",
              },
            ],
          });
        }
        return undefined;
      });

      render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/System"] });
      await waitFor(() => expect(screen.getByText("无可删除目标")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: "关闭窗口" }));
      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain(
          "关闭窗口失败：close denied",
        );
      });

      fireEvent.click(screen.getByRole("button", { name: "关闭提示" }));
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("does not block take_pending_paths or subsequent opened-paths when close-blocked listen rejects", async () => {
      const unhandledRejections: unknown[] = [];
      const onUnhandledRejection = (event: PromiseRejectionEvent) => {
        unhandledRejections.push(event.reason);
      };
      window.addEventListener("unhandledrejection", onUnhandledRejection);

      mocks.listen.mockImplementation(
        async (event: string, handler: unknown) => {
          if (event === "zapdrop://opened-paths") {
            mocks.openedPathsHandler = handler as OpenedPathsHandler;
            return () => {};
          }
          if (event === "zapdrop://close-blocked") {
            throw new Error("close-blocked listen rejected");
          }
          return () => {};
        },
      );
      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") {
            return { batchId: 1, paths: ["/tmp/cold.txt"] };
          }
          if (cmd === "scan_targets") {
            return makeScanSummary(String(args?.jobId), (args?.paths as string[]) ?? []);
          }
          return undefined;
        },
      );

      try {
        render(<App />);
        await waitFor(() => expect(screen.getByText("cold.txt")).toBeTruthy());

        emitOpenedBatch({ batchId: 2, paths: ["/tmp/cold.txt", "/tmp/hot.txt"] });
        await waitFor(() => expect(screen.getByText("hot.txt")).toBeTruthy());

        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(unhandledRejections).toHaveLength(0);
      } finally {
        window.removeEventListener("unhandledrejection", onUnhandledRejection);
      }
    });

    it("handles async unlisten rejection on normal unmount without unhandledrejection", async () => {
      const unhandledRejections: unknown[] = [];
      const onUnhandledRejection = (event: PromiseRejectionEvent) => {
        unhandledRejections.push(event.reason);
      };
      window.addEventListener("unhandledrejection", onUnhandledRejection);

      const recordUnlisten = vi.fn();
      const rejectUnlisten = async () => {
        recordUnlisten();
        throw new Error("close-blocked unlisten failed");
      };

      try {
        mocks.listen.mockImplementation(
          async (event: string, handler: unknown) => {
            if (event === "zapdrop://opened-paths") {
              mocks.openedPathsHandler = handler as OpenedPathsHandler;
              return () => {};
            }
            if (event === "zapdrop://close-blocked") {
              mocks.closeBlockedHandler = handler as CloseBlockedHandler;
              return rejectUnlisten;
            }
            return () => {};
          },
        );

        const { unmount } = render(<App />);
        await waitFor(() => {
          expect(mocks.closeBlockedHandler).not.toBeNull();
        });

        unmount();

        expect(recordUnlisten).toHaveBeenCalledTimes(1);
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(unhandledRejections).toHaveLength(0);
      } finally {
        window.removeEventListener("unhandledrejection", onUnhandledRejection);
      }
    });

    it("handles async unlisten rejection when close-blocked subscription resolves after unmount", async () => {
      const unhandledRejections: unknown[] = [];
      const onUnhandledRejection = (event: PromiseRejectionEvent) => {
        unhandledRejections.push(event.reason);
      };
      window.addEventListener("unhandledrejection", onUnhandledRejection);

      const closeBlockedDeferred = createDeferred<() => Promise<void>>();
      const recordUnlisten = vi.fn();
      const rejectUnlisten = async () => {
        recordUnlisten();
        throw new Error("late close-blocked unlisten failed");
      };

      try {
        mocks.listen.mockImplementation(
          async (event: string, handler: unknown) => {
            if (event === "zapdrop://opened-paths") {
              mocks.openedPathsHandler = handler as OpenedPathsHandler;
              return () => {};
            }
            if (event === "zapdrop://close-blocked") {
              mocks.closeBlockedHandler = handler as CloseBlockedHandler;
              return closeBlockedDeferred.promise;
            }
            return () => {};
          },
        );

        const { unmount } = render(<App />);
        await waitFor(() => {
          expect(mocks.openedPathsHandler).not.toBeNull();
        });

        unmount();
        expect(recordUnlisten).not.toHaveBeenCalled();

        await act(async () => {
          closeBlockedDeferred.resolve(rejectUnlisten);
          await new Promise((resolve) => setTimeout(resolve, 0));
        });

        expect(recordUnlisten).toHaveBeenCalledTimes(1);
        expect(unhandledRejections).toHaveLength(0);
      } finally {
        window.removeEventListener("unhandledrejection", onUnhandledRejection);
      }
    });
  });

  describe("Additional lifecycle, scan/delete progress, and formatter coverage", () => {
    it("deduplicates same batchId when take_pending_paths resolves before opened-paths event arrives", async () => {
      let scanCount = 0;
      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") {
            return { batchId: 1, paths: ["/tmp/early.txt"] };
          }
          if (cmd === "scan_targets") {
            scanCount += 1;
            return makeScanSummary(String(args?.jobId), (args?.paths as string[]) ?? []);
          }
          return undefined;
        },
      );

      render(<App />);
      await waitFor(() => expect(screen.getByText("early.txt")).toBeTruthy());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/early.txt"] });
      await act(async () => {
        await Promise.resolve();
      });
      expect(scanCount).toBe(1);
    });

    it("streams scan and delete progress metrics and enforces ScanningView/RevokingView footer separation", async () => {
      const scanDeferred = createDeferred<ScanSummary>();
      const deleteDeferred = createDeferred<DeleteSummary>();
      let scanChannel: { onmessage: ((ev: ScanEvent) => void) | null } | null = null;
      let deleteChannel: { onmessage: ((ev: DeleteEvent) => void) | null } | null = null;

      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") return null;
          if (cmd === "scan_targets") {
            scanChannel = args?.onEvent as {
              onmessage: ((ev: ScanEvent) => void) | null;
            };
            return scanDeferred.promise;
          }
          if (cmd === "delete_targets") {
            deleteChannel = args?.onEvent as {
              onmessage: ((ev: DeleteEvent) => void) | null;
            };
            return deleteDeferred.promise;
          }
          return true;
        },
      );

      const { container } = render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/folder"] });
      await waitFor(() => expect(screen.getByText("正在安全校验与清点目标…")).toBeTruthy());

      const scanScroll = container.querySelector(".scanning-view .scroll-panel");
      const scanFooter = container.querySelector(".scanning-view footer.view-footer");
      expect(scanScroll).not.toBeNull();
      expect(scanFooter).not.toBeNull();
      expect(scanScroll?.contains(scanFooter!)).toBe(false);

      act(() => {
        scanChannel?.onmessage?.({
          event: "progress",
          data: {
            jobId: "s1",
            scannedItems: 42,
            scannedFiles: 40,
            scannedDirs: 1,
            scannedSymlinks: 1,
            totalBytes: 2048,
            elapsedMs: 95,
          },
        });
      });
      expect(screen.getByText("42")).toBeTruthy();
      expect(screen.getByText("2.00 KB")).toBeTruthy();

      await act(async () => {
        scanDeferred.resolve(makeScanSummary("s1", ["/tmp/folder"]));
      });
      await waitFor(() => expect(screen.getByText("确认永久删除")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /永久删除/ }));
      await waitFor(() => expect(screen.getByText("正在永久删除…")).toBeTruthy());

      act(() => {
        deleteChannel?.onmessage?.({
          event: "progress",
          data: {
            jobId: "d1",
            phase: "removing_dirs",
            deletedItems: 40,
            totalItems: 42,
            failedCount: 0,
            freedBytes: 4096,
            filesPerSec: 15000,
            elapsedMs: 120,
          },
        });
      });
      expect(screen.getByText("正在自底向上移除空目录…")).toBeTruthy();
      expect(screen.getByText("15,000 files/s")).toBeTruthy();

      // Esc triggers cancel_job during deletion
      fireEvent.keyDown(document.body, { key: "Escape" });
      await waitFor(() => {
        expect(mocks.invoke).toHaveBeenCalledWith(
          "cancel_job",
          expect.objectContaining({ jobId: expect.any(String) }),
        );
      });

      await act(async () => {
        deleteDeferred.resolve(
          makeDeleteSummary("d1", {
            cancelled: true,
            deletedItems: 40,
            totalItems: 42,
          }),
        );
      });
      await waitFor(() => expect(screen.getByText("删除已取消")).toBeTruthy());
    });

    it("enters RevokingView on scan cancelled and delete error, supports close() and retries against latest superseded batchId", async () => {
      let clearAttempt = 0;

      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") return null;
          if (cmd === "scan_targets") {
            return makeScanSummary(String(args?.jobId), ["/tmp/a.txt"], {
              cancelled: true,
            });
          }
          if (cmd === "clear_grants") {
            clearAttempt += 1;
            if (clearAttempt <= 2) {
              throw new Error(`clear failed #${clearAttempt}`);
            }
            return undefined;
          }
          return undefined;
        },
      );

      const { container } = render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/a.txt"] });
      await waitFor(() => expect(screen.getByText("撤销拖入授权失败")).toBeTruthy());

      const revokingScroll = container.querySelector(".revoking-view .scroll-panel");
      const revokingFooter = container.querySelector(".revoking-view footer.view-footer");
      expect(revokingScroll).not.toBeNull();
      expect(revokingFooter).not.toBeNull();
      expect(revokingScroll?.contains(revokingFooter!)).toBe(false);

      fireEvent.click(screen.getByRole("button", { name: "关闭窗口" }));
      expect(mocks.closeWindow).toHaveBeenCalledTimes(1);

      // Newer batch 2 arrives -> revokes batch 2, which also fails once (#2)
      emitOpenedBatch({ batchId: 2, paths: ["/tmp/a.txt", "/tmp/b.txt"] });
      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain("clear failed #2");
      });

      // Retry must carry latest batchId=2 (not 1)
      fireEvent.click(screen.getByRole("button", { name: "重试撤销授权" }));
      await waitFor(() => {
        expect(screen.getByText(/文件或文件夹/)).toBeTruthy();
      });
      expect(mocks.invoke).toHaveBeenLastCalledWith("clear_grants", { batchId: 2 });
    });

    it("handles delete_targets rejection without queued batch by revoking batch grants", async () => {
      mocks.invoke.mockImplementation(
        async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "take_pending_paths") return null;
          if (cmd === "scan_targets") {
            return makeScanSummary(String(args?.jobId), (args?.paths as string[]) ?? []);
          }
          if (cmd === "delete_targets") {
            throw new Error("delete startup error");
          }
          if (cmd === "clear_grants") return undefined;
          return undefined;
        },
      );

      render(<App />);
      await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

      emitOpenedBatch({ batchId: 1, paths: ["/tmp/x.txt"] });
      await waitFor(() => expect(screen.getByText("确认永久删除")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /永久删除/ }));
      await waitFor(() => {
        expect(mocks.invoke).toHaveBeenCalledWith("clear_grants", { batchId: 1 });
        expect(screen.getByText(/文件或文件夹/)).toBeTruthy();
        expect(screen.getByRole("alert").textContent).toContain(
          "删除失败：delete startup error",
        );
      });
    });

    it("formats bytes, durations, speeds, phases, codes, kinds, and breakdowns accurately", () => {
      expect(formatBytes(0)).toBe("0 B");
      expect(formatBytes(512)).toBe("512 B");
      expect(formatBytes(1024)).toBe("1.00 KB");
      expect(formatBytes(15 * 1024 * 1024)).toBe("15.0 MB");
      expect(formatDuration(85)).toBe("85 ms");
      expect(formatDuration(1250)).toBe("1.25 s");
      expect(formatDuration(65_000)).toBe("1m 5.0s");
      expect(formatSpeed(28_400)).toBe("28,400 files/s");
      expect(formatDeletePhase("scanning")).toContain("复核");
      expect(formatDeletePhase("deleting_files")).toContain("并发删除");
      expect(formatDeletePhase("removing_dirs")).toContain("空目录");
      expect(formatDeletePhase("done")).toContain("汇总");
      expect(formatRejectionCode("PROTECTED_PATH")).toBe("受保护路径");
      expect(formatRejectionCode("NOT_FOUND")).toBe("路径不存在");
      expect(formatRejectionCode("INVALID_PATH")).toBe("无效或已变更");
      expect(formatRejectionCode("DUPLICATE_OR_NESTED")).toBe("重复或已包含");
      expect(formatTargetKind("file")).toBe("文件");
      expect(formatTargetKind("directory")).toBe("文件夹");
      expect(formatTargetKind("symlink")).toBe("软链接");
      expect(formatBreakdown(2, 1, 1)).toBe("2 文件 · 1 文件夹 · 1 软链接");
      expect(formatBreakdown(0, 0, 0)).toBe("0 项");
    });
  });
});
