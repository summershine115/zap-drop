import type { Translations } from "./types";

const formatZhCount = (value: number): string => {
  if (!Number.isFinite(value) || value <= 0) {
    return "0";
  }
  return Math.round(value).toLocaleString("zh-CN");
};

export const zhCN: Translations = {
  titlebar: {
    switchLanguageLabel: "切换界面语言为英文",
    switchLanguageTitle: "Switch to English",
    status: {
      revokeFailed: "撤销失败",
      revoking: "撤销中",
      scanning: "扫描中",
      confirm: "待确认",
      blocked: "已拦截",
      deleting: "删除中",
      cancelled: "已取消",
      partialFailed: "部分失败",
      completed: "已完成",
    },
  },
  notice: {
    dismissLabel: "关闭提示",
    revocationFailed: (detail) => `撤销授权失败：${detail}`,
    revocationRetryFallback: "请重试撤销授权",
    dropIgnoredDuringDelete: (count) =>
      count > 0
        ? `删除任务正在进行中，已忽略本次新拖入的 ${formatZhCount(count)} 个项目`
        : "删除任务正在进行中，已忽略本次新拖入",
    oldBatchRevoked: "旧批次授权已撤销，请重新拖入需要删除的项目",
    scanCancelled: "已取消扫描，未删除任何文件",
    scanFailed: (detail) => `扫描失败：${detail}`,
    deleteFailed: (detail) => `删除失败：${detail}`,
    cancelNotMatched: "后端未匹配到运行中任务或任务即将结束",
    cancelFailed: (detail) => `取消任务失败：${detail}`,
    closeWindowFailed: (detail) => `关闭窗口失败：${detail}`,
    initOpenedPathsFailed: (detail) => `初始化拖入监听失败：${detail}`,
    readPendingFailed: (detail) => `读取冷启动拖入队列失败：${detail}`,
    closeBlockedDuringDelete: "删除任务正在进行中，请先取消或等待完成后再关闭窗口",
  },
  overlay: {
    deletingTitle: "删除任务正在进行中",
    deletingSubtitle: "当前无法追加或替换待删列表，请等待完成或先取消任务",
    revokingTitle: "请先完成旧批次授权撤销",
    revokingSubtitle:
      "旧授权撤销确认前无法加入新目标，请等待或点击重试撤销后再重新拖入",
    appendTitle: (count) =>
      count && count > 0
        ? `松开鼠标以追加 ${formatZhCount(count)} 个项目`
        : "松开鼠标以追加到待删列表",
    appendSubtitle: "将合并到当前待删列表并重新执行安全校验",
    newListTitle: (count) =>
      count && count > 0
        ? `松开鼠标以扫描 ${formatZhCount(count)} 个新项目`
        : "松开鼠标以扫描新项目",
    newListSubtitle: "将开始新的待删列表并执行安全校验",
  },
  dropzone: {
    ariaLabel: "拖放待删除项目",
    headlineIdleStrong1: "拖放",
    headlineIdleMiddle: "文件或文件夹",
    headlineIdleStrong2: "到此处",
    headlineDragStrong: "松开鼠标",
    headlineDragCountSuffix: (count) => `以扫描 ${formatZhCount(count)} 个项目`,
    headlineDragDefaultSuffix: "以开始安全校验",
    subtitleDragging: "松手后将先校验路径与统计体积，确认后再执行删除",
    subtitleIdle: "支持分批持续拖入 · 也可拖到 Dock 图标高速直删",
  },
  scanning: {
    ariaLabel: "正在扫描目标",
    title: "正在安全校验与清点目标…",
    subtitle: (pathCount) =>
      `不跟随符号链接 · 正在统计 ${formatZhCount(pathCount)} 个待检路径`,
    metricScanned: "已扫描项数",
    metricTopLevel: (pathCount) => `共 ${formatZhCount(pathCount)} 个顶层输入`,
    metricSize: "逻辑体积（估算）",
    metricElapsed: (duration) => `已用时 ${duration}`,
    readOnlyNote:
      "扫描过程保持只读，不会修改或删除任何文件；可继续拖入更多项目自动合并。",
    footerNote: "按 Esc 可随时中止扫描",
    cancelling: "正在取消…",
    cancel: "取消扫描",
  },
  confirm: {
    ariaLabel: "确认删除目标",
    titleConfirm: "确认永久删除",
    titleEmpty: "无可删除目标",
    subtitleRevoking: "正在撤销本次拖入授权，请稍候…",
    subtitleRevokeFailed:
      "撤销授权失败，请先点击下方「重试撤销授权」完成清理后再重新拖入",
    subtitleValid: "文件将绕过废纸篓直接删除且无法撤销；可继续拖入更多项目",
    subtitleAllRejected: "本次拖入的所有路径均未通过安全校验，无法执行删除",
    metricItems: "待删项数",
    metricSize: "逻辑体积（估算）",
    metricTopLevel: (count) => `共 ${formatZhCount(count)} 个顶层目标`,
    symlinkCallout:
      "包含符号链接：ZapDrop 仅删除链接本身，绝不跟随删除目标文件或目录。",
    targetsTitle: "待删除目标",
    rejectedTitle: "已安全拦截或忽略",
    itemCount: (count) => `${formatZhCount(count)} 项`,
    scanErrorsSummary: (count) =>
      `扫描期间遇到 ${formatZhCount(count)} 项读取异常`,
    closeWindow: "关闭窗口",
    deletePermanently: "永久删除",
    retryRevoke: "重试撤销授权",
    revoking: "正在撤销…",
    cancel: "取消",
    backToDropzone: "返回拖放区",
  },
  deleting: {
    ariaLabel: "正在永久删除",
    progressAriaLabel: "删除进度",
    title: "正在永久删除…",
    progressItems: (deleted, total) => `${deleted} / ${total} 项`,
    progressPreparing: "正在准备并发删除队列…",
    metricDeleted: "已删除项数",
    metricSize: "已处理体积（逻辑）",
    metricSpeed: "实时速度",
    metricElapsed: "已用时间",
    logicSizeNote:
      "体积按文件逻辑大小统计，硬链接或 APFS 克隆场景下可能与物理释放空间存在差异。",
    liveFailureNote: (count) =>
      `已有 ${formatZhCount(count)} 项删除失败，其余项目将继续处理，结束后汇总失败明细。`,
    footerNote: "删除任务运行中，请勿强制退出",
    cancelling: "正在取消…",
    cancel: "取消任务",
  },
  result: {
    ariaLabel: "删除结果摘要",
    titleCancelled: "删除已取消",
    titlePartialFailed: "删除完成（部分失败）",
    titleFailed: "删除失败",
    titleNoneDeleted: "未删除任何项目",
    titleCompleted: "删除完成",
    subtitleRevoking: "正在清理本次批次状态，请稍候…",
    subtitleRevokeFailed: "撤销授权失败，请点击下方「重试撤销授权」后再继续操作",
    subtitleCancelled: "已中止后续删除；此前已删除的项目无法恢复",
    subtitleFailed: "其余项目已永久删除，以下列出未能删除的项目及原因",
    subtitleNoneDeleted: "目标路径均被安全拦截或已失效，未执行实际删除",
    subtitleCompleted: "所选项目已绕过废纸篓永久删除",
    metricDeleted: "已删除项数",
    metricSize: "已处理体积（逻辑）",
    metricFailed: "失败项数",
    metricElapsed: "总耗时",
    avgSpeed: (speed) => `均速 ${speed}`,
    logicSizeNote:
      "体积按文件逻辑大小统计，硬链接或 APFS 克隆场景下可能与物理释放空间存在差异。",
    rejectedTitle: "已拦截或未授权路径",
    itemCount: (count) => `${formatZhCount(count)} 项`,
    failedDetailsSummary: (shown, total) =>
      `失败明细（展示 ${shown} / ${total} 项）`,
    truncationNote: (shown, omitted) =>
      `仅展示前 ${shown} 条失败记录，其余 ${omitted} 条已折叠以保持响应流畅。`,
    closeWindow: "关闭窗口",
    retryRevoke: "重试撤销授权",
    cleaningUp: "正在清理…",
    continueDrop: "继续拖入",
  },
  revoking: {
    ariaLabel: "撤销拖入授权",
    progressAriaLabel: "正在撤销拖入授权",
    titlePending: "正在撤销拖入授权…",
    titleFailed: "撤销拖入授权失败",
    subtitleFailed:
      "旧批次授权尚未确认撤销，当前无法进入新的删除确认。请重试撤销授权后再重新拖入项目。",
    reasons: {
      default: "正在通知后端撤销本次拖入授权，请稍候…",
      supersededBatch: "检测到更新的累加批次，正在先撤销旧批次授权…",
      scanCancelled: "扫描已取消，正在撤销本次拖入授权…",
      scanFailed: "扫描异常中止，正在撤销本次拖入授权…",
      deleteFailed: "删除任务未能完成，正在撤销本次拖入授权…",
    },
    closeWindow: "关闭窗口",
    revoking: "撤销中…",
    retryRevoke: "重试撤销授权",
  },
  format: {
    deletePhase: {
      scanning: "正在复核路径与清点内容…",
      deleting_files: "正在并发删除文件与符号链接…",
      removing_dirs: "正在自底向上移除空目录…",
      done: "正在汇总删除结果…",
    },
    rejectionCode: {
      PROTECTED_PATH: "受保护路径",
      NOT_FOUND: "路径不存在",
      INVALID_PATH: "无效或已变更",
      DUPLICATE_OR_NESTED: "重复或已包含",
    },
    targetKind: {
      file: "文件",
      directory: "文件夹",
      symlink: "软链接",
    },
    itemErrorCode: {
      PROTECTED_PATH: "受保护路径",
      NOT_FOUND: "路径不存在",
      INVALID_PATH: "无效或已变更",
      DUPLICATE_OR_NESTED: "重复或已包含",
      PERMISSION_DENIED: "权限不足",
      TOCTOU_MISMATCH: "状态已变更",
      CROSS_DEVICE: "跨文件系统",
      DIR_NOT_EMPTY: "目录非空",
      IS_A_DIRECTORY: "目标为目录",
      IO_ERROR: "I/O 错误",
    },
    breakdownFile: (count) => `${formatZhCount(count)} 文件`,
    breakdownDir: (count) => `${formatZhCount(count)} 文件夹`,
    breakdownSymlink: (count) => `${formatZhCount(count)} 软链接`,
    breakdownEmpty: "0 项",
  },
  errors: {
    unknown: "发生未知错误",
    rejectedReasons: {
      EMPTY_OR_NULL_PATH: "路径为空或包含非法空字符",
      RELATIVE_PATH: "仅支持绝对路径，请从 Finder 或 Dock 拖入项目",
      PARENT_DIR_TRAVERSAL: "包含 '..' 的路径已被安全策略拒绝，请直接拖入目标",
      UNSUPPORTED_PREFIX: "不支持的路径前缀格式",
      PROTECTED_SYSTEM_EXACT: "系统关键目录，已硬性禁止删除",
      PROTECTED_SYSTEM_SUBTREE: "受保护的系统目录或其子项，已硬性禁止删除",
      PROTECTED_USER_HOME: "用户主目录，已硬性禁止删除",
      PROTECTED_USER_TOP_DIR: "用户顶层关键目录，已硬性禁止删除",
      NOT_FOUND: "目标不存在或已被移动/删除",
      METADATA_PERMISSION_DENIED: "没有权限读取目标元数据",
      METADATA_UNREADABLE: "无法读取目标元数据",
      SPECIAL_FILE_UNSUPPORTED: "不支持直接删除该特殊文件系统对象",
      DUPLICATE_PATH: "重复的路径，已合并处理",
      NESTED_IN_PARENT: "已被父目录包含，将随父目录一并处理",
      TARGET_CHANGED_AFTER_DROP: "目标在拖入后已被替换或修改，请重新拖入",
      UNAUTHORIZED_PATH: "该路径未获得当前批次的拖入授权",
    },
    itemErrorReasons: {
      OPEN_PARENT_FAILED: "无法打开父目录",
      TOCTOU_FILE_CHANGED: "文件在拖入后已发生变化",
      TOCTOU_SYMLINK_CHANGED: "符号链接在拖入后已发生变化",
      TOCTOU_DIR_CHANGED: "目录在拖入后已发生变化",
      TOCTOU_TARGET_REPLACED: "目标在拖入后已被替换或修改",
      TOCTOU_DIR_REPLACED: "目录在拖入后已被替换或修改",
      TOCTOU_PARENT_CHANGED: "父目录在删除前已发生变化，已跳过删除",
      TOCTOU_ROOT_PARENT_CHANGED: "根父目录在删除前已发生变化",
      TOCTOU_DIR_CHAIN_REPLACED: "目录链在删除前已被替换",
      TOCTOU_FILE_REPLACED: "文件在删除前已被替换，已跳过删除",
      CROSS_DEVICE: "检测到跨文件系统挂载点，已安全跳过",
      EMPTY_DIR_CHAIN: "目录链为空",
      PERMISSION_DENIED: "没有足够权限操作此项目",
      NOT_FOUND: "项目不存在或已被移动",
      DIR_NOT_EMPTY: "目录非空（可能存在未能删除的子项）",
      IS_A_DIRECTORY: "目标是目录而非文件",
      INVALID_PATH: "无效的路径参数",
      IO_ERROR: "文件系统操作失败",
    },
    backendCommandErrors: {
      LOCK_UNAVAILABLE: "内部状态锁不可用",
      REVOKE_BLOCKED_BY_DELETE: "删除任务正在进行，无法撤销当前批次",
      REVOKE_STALE_BATCH: (detail) =>
        detail
          ? `撤销请求已过期：当前活跃批次为 ${detail}`
          : "撤销请求已过期，请刷新后重试",
      DELETE_IN_PROGRESS: "已有删除任务正在进行",
      BATCH_EXPIRED: "批次已过期或未授权，请重新拖入目标",
      JOB_ID_EXISTS: "任务 ID 已存在，请重试",
      SCAN_TASK_FAILED: (detail) =>
        detail ? `扫描任务执行失败：${detail}` : "扫描任务执行失败",
      DELETE_TASK_FAILED: (detail) =>
        detail ? `删除任务执行失败：${detail}` : "删除任务执行失败",
    },
  },
};
