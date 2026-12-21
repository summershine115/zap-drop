# ZapDrop

ZapDrop 是一款基于 Tauri v2（Rust + React / TypeScript）的 macOS Dock 拖放高速直接删除工具。将文件或文件夹拖到 Dock 图标或应用窗口，经过安全校验与二次确认后，绕过废纸篓并发删除目标。

## 核心特性

- **窗口与 Dock 双入口**：支持拖入应用窗口或 Dock 图标；支持冷启动拖入（应用未运行时拖到 Dock 图标），并可在确认前分批持续拖入以累加目标。
- **先校验、再确认**：扫描阶段异步统计文件、文件夹与软链接数量及逻辑体积，展示被拦截路径与原因；只有用户确认后才执行删除。
- **并发高速删除**：基于 Rayon 与 `rustix` 并发调用 `unlinkat` / `AT_REMOVEDIR`，先并行删除文件与软链接，再自底向上移除目录；实时反馈阶段、进度、速率与释放空间。
- **可取消与结果汇总**：扫描与删除任务均支持取消；结果页汇总删除数量、释放空间与失败项（失败明细最多保留 200 条，同时报告失败总数）。
- **授权批次与关闭保护**：每次拖入生成独立授权批次，仅处理显式拖入且 `(dev, ino)` 与授权时一致的路径；删除进行中阻止关闭窗口，其余状态下关闭窗口会取消运行中的扫描并清空授权。
- **键盘操作**：确认页按 `Enter` 确认删除、按 `Escape` 取消并撤销授权；扫描或删除中按 `Escape` 取消当前任务。

## 安全底线

- **只操作用户显式拖入的路径**：无需 Full Disk Access，不遍历无关目录；拒绝相对路径、包含 `..` 的路径、空路径或含空字符的路径，以及 FIFO / Socket / 设备等特殊文件对象。
- **硬性拦截关键目录**：系统关键路径（如 `/`、`/Applications`、`/Library`、`/Users`、`/System`、`/usr`、`/etc` 等）、用户主目录及用户顶层关键目录（如 `Desktop`、`Documents`、`Downloads`、`Library`、`Pictures`、`Movies`、`Music`、`Public`、`Applications`、`.Trash`、`.ssh`、`.gnupg`、`.config`）均禁止删除。macOS 下按大小写不敏感匹配，并解析父目录以覆盖符号链接/固件链接路径；完整规则见 `src-tauri/src/paths.rs`。
- **严禁跟随符号链接**：顶层软链接只移除链接本身，目录内的软链接也仅删除链接条目，绝不进入其指向位置。
- **不跨文件系统**：扫描与删除限定在同一 `st_dev`；遇到跨文件系统挂载点会跳过并记录错误。
- **高速 unlink，不做 SSD 覆写**：删除绕过废纸篓直接取消链接，操作不可恢复；删除每个条目之前复核 `(dev, ino)` 以防止 TOCTOU 替换。
- **重复与嵌套折叠**：重复路径或已被接受目录包含的子路径只处理一次。

## 环境要求

- macOS（开发与验证环境为 Apple Silicon macOS；依赖 macOS 文件系统语义与 Dock 打开事件）
- Rust / Cargo（`edition = "2024"`，需 Rust 1.85+；已验证 `rustc 1.100.1`）
- Node.js 与 pnpm（已验证 Node.js `24.18.0`、pnpm `12.29.0`）
- Xcode Command Line Tools（Tauri macOS 构建依赖）

## 常用命令

```bash
# 安装前端依赖
pnpm install

# 开发模式（启动 Vite 1420 端口并拉起 Tauri 应用）
pnpm tauri dev

# 前端测试（Vitest + Testing Library + jsdom）
pnpm test

# Rust 测试
cargo test --manifest-path src-tauri/Cargo.toml

# 前端类型检查与构建（tsc --noEmit && vite build）
pnpm build

# 构建并导出 release/ZapDrop.app（校验 Info.plist 与可执行文件）
pnpm release

# 性能基准：在 /tmp 下生成 30000 个文件 / 100 个目录，对比 ZapDrop 与 /bin/rm -rf
bash scripts/bench.sh
# 可自定义数量与目录数：bash scripts/bench.sh <COUNT> <DIRS>
```

## 目录概览

```text
.
├── src/                         # React + TypeScript 前端
│   ├── App.tsx                  # 视图状态机、拖入批次、IPC 事件与快捷键
│   ├── components/              # 拖放、扫描、确认、删除、结果、撤销等视图
│   ├── services/zapdrop.ts      # Tauri invoke / event / Channel 封装
│   ├── types/ipc.ts             # 前后端 IPC 数据结构
│   ├── utils/                   # 格式化与键盘交互工具
│   ├── styles/app.css           # 界面样式
│   └── __tests__/               # Vitest 前端回归测试
├── src-tauri/                   # Tauri v2 + Rust 后端
│   ├── src/app.rs               # 命令注册、授权批次、窗口生命周期与拖放事件
│   ├── src/paths.rs             # 路径规范化、保护规则、去重与嵌套折叠
│   ├── src/engine.rs            # 并发扫描与删除引擎（unlinkat / AT_REMOVEDIR）
│   ├── src/model.rs             # IPC 模型与事件结构
│   ├── src/tests.rs             # Rust 测试
│   ├── src/bin/zapdrop-bench.rs # 内置性能基准二进制
│   ├── capabilities/            # Tauri 权限能力配置
│   └── tauri.conf.json          # 应用窗口、CSP 与打包配置
├── scripts/
│   ├── release.sh               # 构建并导出 release/ZapDrop.app
│   └── bench.sh                 # 生成 /tmp 基准数据并对比 rm -rf
└── docs/agents/                 # 项目协作与议题跟踪约定
```
