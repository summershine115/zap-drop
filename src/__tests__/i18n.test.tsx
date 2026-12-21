import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOCALE_STORAGE_KEY,
  detectSystemLocale,
  en,
  resolveInitialLocale,
  zhCN,
} from "../i18n";
import type {
  ItemError,
  RejectedTarget,
  ScanSummary,
  DeleteSummary,
  DropBatch,
  CloseBlockedPayload,
  DeleteEvent,
  ScanEvent,
} from "../types/ipc";
import {
  formatBreakdown,
  formatDeletePhase,
  formatErrorMessage,
  formatItemErrorCode,
  formatItemErrorMessage,
  formatRejectedReason,
  formatRejectionCode,
  formatTargetKind,
} from "../utils/format";

type OpenedPathsHandler = (event: { payload: DropBatch }) => void;
type CloseBlockedHandler = (event: { payload: CloseBlockedPayload }) => void;

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  onDragDropEvent: vi.fn(),
  closeWindow: vi.fn(),
  openedPathsHandler: null as OpenedPathsHandler | null,
  closeBlockedHandler: null as CloseBlockedHandler | null,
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

function collectLeafKeys(obj: unknown, prefix = ""): string[] {
  if (obj === null || typeof obj !== "object") {
    return [prefix];
  }
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

function setNavigatorLanguages(languages: string[], language: string): void {
  Object.defineProperty(window.navigator, "languages", {
    configurable: true,
    value: languages,
  });
  Object.defineProperty(window.navigator, "language", {
    configurable: true,
    value: language,
  });
}

describe("ZapDrop i18n suite", () => {
  const originalLanguages = navigator.languages;
  const originalLanguage = navigator.language;

  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = "";
    (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__ = {};
    resetBootstrapStateForTests();

    mocks.openedPathsHandler = null;
    mocks.closeBlockedHandler = null;
    mocks.listen.mockImplementation(async (event: string, handler: unknown) => {
      if (event === "zapdrop://opened-paths") {
        mocks.openedPathsHandler = handler as OpenedPathsHandler;
      } else if (event === "zapdrop://close-blocked") {
        mocks.closeBlockedHandler = handler as CloseBlockedHandler;
      }
      return () => {};
    });
    mocks.onDragDropEvent.mockResolvedValue(() => {});
    mocks.closeWindow.mockResolvedValue(undefined);
    mocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "take_pending_paths") return null;
      if (cmd === "show_main_window") return undefined;
      if (cmd === "clear_grants") return undefined;
      if (cmd === "cancel_job") return true;
      return undefined;
    });
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    Object.defineProperty(window.navigator, "languages", {
      configurable: true,
      value: originalLanguages,
    });
    Object.defineProperty(window.navigator, "language", {
      configurable: true,
      value: originalLanguage,
    });
    delete (window as unknown as { __TAURI_INTERNALS__?: object })
      .__TAURI_INTERNALS__;
  });

  it("keeps zh-CN and en dictionary key sets strictly aligned", () => {
    expect(collectLeafKeys(en)).toEqual(collectLeafKeys(zhCN));
  });

  it("detects system locale from navigator.languages and falls back to navigator.language", () => {
    setNavigatorLanguages(["zh-Hans-CN", "en-US"], "en-US");
    expect(detectSystemLocale()).toBe("zh-CN");

    setNavigatorLanguages(["zh-TW"], "en-US");
    expect(detectSystemLocale()).toBe("zh-CN");

    setNavigatorLanguages(["en-US", "zh-CN"], "zh-CN");
    expect(detectSystemLocale()).toBe("en");

    setNavigatorLanguages([], "zh-CN");
    expect(detectSystemLocale()).toBe("zh-CN");

    setNavigatorLanguages([], "ja-JP");
    expect(detectSystemLocale()).toBe("en");
  });

  it("prioritizes valid localStorage preference and ignores invalid stored values", () => {
    setNavigatorLanguages(["en-US"], "en-US");
    expect(resolveInitialLocale()).toBe("en");

    window.localStorage.setItem(LOCALE_STORAGE_KEY, "zh-CN");
    expect(resolveInitialLocale()).toBe("zh-CN");

    window.localStorage.setItem(LOCALE_STORAGE_KEY, "fr-FR");
    expect(resolveInitialLocale()).toBe("en");
  });

  it("renders English by default in en-US, toggles live without losing state, persists, and syncs document lang", async () => {
    setNavigatorLanguages(["en-US"], "en-US");

    let scanResolve!: (summary: ScanSummary) => void;
    let scanChannel: { onmessage: ((ev: ScanEvent) => void) | null } | null = null;
    let deleteResolve!: (summary: DeleteSummary) => void;
    let deleteChannel: { onmessage: ((ev: DeleteEvent) => void) | null } | null = null;

    const confirmSummary: ScanSummary = {
      jobId: "scan-1",
      targets: [
        {
          originalPath: "/tmp/old-build",
          normalizedPath: "/tmp/old-build",
          name: "old-build",
          kind: "directory",
        },
        {
          originalPath: "/tmp/cache.link",
          normalizedPath: "/tmp/cache.link",
          name: "cache.link",
          kind: "symlink",
        },
      ],
      rejected: [
        {
          originalPath: "/System",
          normalizedPath: "/System",
          code: "PROTECTED_PATH",
          reasonCode: "PROTECTED_SYSTEM_SUBTREE",
          reason: "受保护的系统目录或其子项，已硬性禁止删除",
        },
      ],
      totalItems: 12,
      totalFiles: 10,
      totalDirs: 1,
      totalSymlinks: 1,
      totalBytes: 2048,
      scanErrors: [
        {
          path: "/tmp/unreadable",
          code: "PERMISSION_DENIED",
          reasonCode: "PERMISSION_DENIED",
          message: "没有足够权限操作此项目",
        },
      ],
      scanErrorCount: 1,
      cancelled: false,
      elapsedMs: 42,
    };

    mocks.invoke.mockImplementation(
      async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === "take_pending_paths") return null;
        if (cmd === "scan_targets") {
          scanChannel = args?.onEvent as {
            onmessage: ((ev: ScanEvent) => void) | null;
          };
          return new Promise<ScanSummary>((resolve) => {
            scanResolve = resolve;
          });
        }
        if (cmd === "delete_targets") {
          deleteChannel = args?.onEvent as {
            onmessage: ((ev: DeleteEvent) => void) | null;
          };
          return new Promise<DeleteSummary>((resolve) => {
            deleteResolve = resolve;
          });
        }
        if (cmd === "clear_grants") {
          throw new Error("ZAPDROP_ERR:REVOKE_STALE_BATCH:7");
        }
        return undefined;
      },
    );

    render(<App />);
    await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

    // Initial idle view in English
    expect(document.documentElement.lang).toBe("en");
    expect(screen.getByText(/files or folders/)).toBeTruthy();

    const toggleBtn = screen.getByRole("button", {
      name: "Switch language to Chinese",
    });
    expect(toggleBtn.hasAttribute("data-tauri-drag-region")).toBe(false);

    // Start scanning and toggle live mid-scan
    act(() => {
      mocks.openedPathsHandler?.({
        payload: { batchId: 1, paths: ["/tmp/old-build", "/tmp/cache.link"] },
      });
    });
    await waitFor(() =>
      expect(screen.getByText("Validating and counting targets…")).toBeTruthy(),
    );
    act(() => {
      scanChannel?.onmessage?.({
        event: "progress",
        data: {
          jobId: "scan-1",
          scannedItems: 5,
          scannedFiles: 4,
          scannedDirs: 1,
          scannedSymlinks: 0,
          totalBytes: 1024,
          elapsedMs: 12,
        },
      });
    });

    fireEvent.click(toggleBtn);
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("zh-CN");
    expect(screen.getByText("正在安全校验与清点目标…")).toBeTruthy();
    expect(screen.getByText("5")).toBeTruthy();

    // Finish scan -> ConfirmView in zh-CN, then switch back to English
    await act(async () => {
      scanResolve(confirmSummary);
    });
    await waitFor(() => expect(screen.getByText("确认永久删除")).toBeTruthy());
    expect(screen.getByText("受保护的系统目录或其子项，已硬性禁止删除")).toBeTruthy();

    const zhToggle = screen.getByRole("button", { name: "切换界面语言为英文" });
    zhToggle.focus();
    fireEvent.keyDown(zhToggle, { key: "Enter" });
    expect(
      mocks.invoke.mock.calls.filter(([cmd]) => cmd === "delete_targets"),
    ).toHaveLength(0);

    fireEvent.click(zhToggle);
    expect(document.documentElement.lang).toBe("en");
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("en");
    expect(screen.getByText("Confirm permanent deletion")).toBeTruthy();
    expect(screen.getByText("old-build")).toBeTruthy();
    expect(
      screen.getByText(
        "Protected system directory or its contents — deletion is hard-blocked",
      ),
    ).toBeTruthy();

    // Delete -> DeletingView + close-blocked notice live re-render
    fireEvent.click(screen.getByRole("button", { name: /Delete permanently/ }));
    await waitFor(() =>
      expect(screen.getByText("Deleting permanently…")).toBeTruthy(),
    );
    act(() => {
      deleteChannel?.onmessage?.({
        event: "progress",
        data: {
          jobId: "del-1",
          phase: "deleting_files",
          deletedItems: 6,
          totalItems: 12,
          failedCount: 0,
          freedBytes: 1024,
          filesPerSec: 1200,
          elapsedMs: 100,
        },
      });
      mocks.closeBlockedHandler?.({ payload: { reason: "deleting" } });
    });
    expect(screen.getByText("6 / 12 items")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(
      "Deletion is in progress.",
    );

    // Toggle to Chinese mid-delete -> progress and notice update immediately
    fireEvent.click(screen.getByRole("button", { name: "Switch language to Chinese" }));
    expect(screen.getByText("正在永久删除…")).toBeTruthy();
    expect(screen.getByText("6 / 12 项")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("删除任务正在进行中");

    // Toggle back to English -> ResultView with localized ItemError and rejected reason
    fireEvent.click(screen.getByRole("button", { name: "切换界面语言为英文" }));
    await act(async () => {
      deleteResolve({
        jobId: "del-1",
        deletedItems: 11,
        deletedFiles: 9,
        deletedDirs: 1,
        deletedSymlinks: 1,
        totalItems: 12,
        freedBytes: 1900,
        failedCount: 1,
        failedItems: [
          {
            path: "/tmp/locked.txt",
            code: "TOCTOU_MISMATCH",
            reasonCode: "TOCTOU_FILE_REPLACED",
            message: "文件在删除前已被替换，已跳过删除",
          },
        ],
        rejected: [],
        cancelled: false,
        elapsedMs: 80,
      });
    });
    await waitFor(() =>
      expect(screen.getByText("Completed with errors")).toBeTruthy(),
    );
    expect(
      screen.getByText("[Changed] File was replaced before deletion; skipped"),
    ).toBeTruthy();

    // Trigger clear_grants -> ZAPDROP_ERR:REVOKE_STALE_BATCH:7 re-renders in both locales
    fireEvent.click(screen.getByRole("button", { name: "Drop more" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Revocation request is stale: active batch is 7",
      );
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Switch language to Chinese" }),
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "撤销请求已过期：当前活跃批次为 7",
    );
  });

  it("localizes RevokingView reason and error text dynamically", async () => {
    setNavigatorLanguages(["en-US"], "en-US");
    mocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "take_pending_paths") return null;
      if (cmd === "scan_targets") {
        throw new Error("ZAPDROP_ERR:SCAN_TASK_FAILED:worker panicked");
      }
      if (cmd === "clear_grants") {
        throw new Error("ZAPDROP_ERR:LOCK_UNAVAILABLE");
      }
      return undefined;
    });

    render(<App />);
    await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());

    act(() => {
      mocks.openedPathsHandler?.({
        payload: { batchId: 1, paths: ["/tmp/a.txt"] },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("Failed to revoke authorization")).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toContain(
        "Internal state lock is unavailable",
      );
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Switch language to Chinese" }),
    );
    expect(screen.getByText("撤销拖入授权失败")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("内部状态锁不可用");
  });

  it("persists manual locale choice across remounts", async () => {
    setNavigatorLanguages(["en-US"], "en-US");
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "zh-CN");

    render(<App />);
    await waitFor(() => expect(mocks.openedPathsHandler).not.toBeNull());
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(screen.getByText(/文件或文件夹/)).toBeTruthy();
  });

  it("covers all 16 RejectedTarget reasonCodes, all 18 ItemError reasonCodes, and all 8 ZAPDROP_ERR:* codes", () => {
    const rejectedCodes = Object.keys(zhCN.errors.rejectedReasons);
    expect(rejectedCodes).toHaveLength(16);
    for (const reasonCode of rejectedCodes) {
      const item: Pick<RejectedTarget, "reasonCode" | "reason"> = {
        reasonCode,
        reason: "fallback reason",
      };
      expect(formatRejectedReason(item, "zh-CN")).not.toBe("fallback reason");
      expect(formatRejectedReason(item, "en")).not.toBe("fallback reason");
    }
    expect(formatRejectedReason({ reason: "custom reason" }, "en")).toBe(
      "custom reason",
    );

    const itemErrorCodes = Object.keys(zhCN.errors.itemErrorReasons);
    expect(itemErrorCodes).toHaveLength(18);
    for (const reasonCode of itemErrorCodes) {
      const err: Pick<ItemError, "reasonCode" | "code" | "message"> = {
        reasonCode,
        code: "IO_ERROR",
        message: "fallback message",
      };
      expect(formatItemErrorMessage(err, "zh-CN")).not.toBe("fallback message");
      expect(formatItemErrorMessage(err, "en")).not.toBe("fallback message");
    }
    // Passthrough of pre-rejected reasonCode into ItemError
    expect(
      formatItemErrorMessage(
        {
          reasonCode: "PROTECTED_USER_TOP_DIR",
          code: "PROTECTED_PATH",
          message: "fallback",
        },
        "en",
      ),
    ).toBe("Top-level user directory — deletion is hard-blocked");
    expect(
      formatItemErrorMessage(
        { code: "IO_ERROR", message: "raw msg" },
        "en",
      ),
    ).toBe("raw msg");
    expect(formatItemErrorCode("CROSS_DEVICE", "en")).toBe("Cross-device");
    expect(formatItemErrorCode("CUSTOM_CODE", "en")).toBe("CUSTOM_CODE");

    const commandCases: Array<[string, string, string]> = [
      [
        "ZAPDROP_ERR:LOCK_UNAVAILABLE",
        "内部状态锁不可用",
        "Internal state lock is unavailable",
      ],
      [
        "ZAPDROP_ERR:REVOKE_BLOCKED_BY_DELETE",
        "删除任务正在进行，无法撤销当前批次",
        "Cannot revoke the current batch while deletion is in progress",
      ],
      [
        "ZAPDROP_ERR:REVOKE_STALE_BATCH:12",
        "撤销请求已过期：当前活跃批次为 12",
        "Revocation request is stale: active batch is 12",
      ],
      [
        "ZAPDROP_ERR:DELETE_IN_PROGRESS",
        "已有删除任务正在进行",
        "A deletion task is already running",
      ],
      [
        "ZAPDROP_ERR:BATCH_EXPIRED",
        "批次已过期或未授权，请重新拖入目标",
        "Batch expired or is unauthorized. Please drop targets again.",
      ],
      [
        "ZAPDROP_ERR:JOB_ID_EXISTS",
        "任务 ID 已存在，请重试",
        "Job ID already exists. Please retry.",
      ],
      [
        "ZAPDROP_ERR:SCAN_TASK_FAILED:boom",
        "扫描任务执行失败：boom",
        "Scan task failed: boom",
      ],
      [
        "ZAPDROP_ERR:DELETE_TASK_FAILED:join error",
        "删除任务执行失败：join error",
        "Delete task failed: join error",
      ],
    ];
    for (const [raw, expectedZh, expectedEn] of commandCases) {
      expect(formatErrorMessage(raw, "zh-CN")).toBe(expectedZh);
      expect(formatErrorMessage(raw, "en")).toBe(expectedEn);
    }
    expect(formatErrorMessage("Plain error text", "en")).toBe(
      "Plain error text",
    );
    expect(formatErrorMessage("ZAPDROP_ERR:UNKNOWN_NEW_CODE", "en")).toBe(
      "ZAPDROP_ERR:UNKNOWN_NEW_CODE",
    );
    expect(formatErrorMessage(null, "en")).toBe("An unknown error occurred");
  });

  it("formats English singular/plural breakdowns, kinds, phases, and rejection codes", () => {
    expect(formatBreakdown(1, 1, 1, "en")).toBe(
      "1 file · 1 folder · 1 symlink",
    );
    expect(formatBreakdown(3, 2, 4, "en")).toBe(
      "3 files · 2 folders · 4 symlinks",
    );
    expect(formatBreakdown(0, 0, 0, "en")).toBe("0 items");
    expect(formatTargetKind("file", "en")).toBe("File");
    expect(formatTargetKind("directory", "en")).toBe("Folder");
    expect(formatTargetKind("symlink", "en")).toBe("Symlink");
    expect(formatRejectionCode("PROTECTED_PATH", "en")).toBe("Protected path");
    expect(formatDeletePhase("removing_dirs", "en")).toBe(
      "Removing empty directories bottom-up…",
    );
  });
});
