<div align="center">
  <img src="src-tauri/icons/icon.png" width="120" alt="ZapDrop 应用图标" />
  <h1>ZapDrop</h1>
  <p><strong>把要删的东西拖到 Dock 图标，松手、看清、确认，然后高速删掉。</strong></p>
  <p>macOS Dock 拖放高速直接删除工具 · Tauri v2（Rust + React / TypeScript）</p>
  <p>
    <img alt="Platform" src="https://img.shields.io/badge/platform-macOS-000000" />
    <img alt="Tauri" src="https://img.shields.io/badge/Tauri-v2-24C8DB" />
    <img alt="Rust" src="https://img.shields.io/badge/Rust-edition%202024-DEA584" />
    <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB" />
    <a href="https://github.com/summershine115/zap-drop/releases/tag/v0.1.0"><img alt="Release v0.1.0" src="https://img.shields.io/badge/release-v0.1.0-blue" /></a>
    <a href="LICENSE"><img alt="License: MITNC-1.0" src="https://img.shields.io/badge/License-MITNC--1.0-red.svg" /></a>
  </p>
  <p>中文 | <a href="README.en.md">English</a></p>
</div>

---

## 下载 v0.1.0（Apple Silicon）

**[下载 ZapDrop-0.1.0-macos-arm64.zip](https://github.com/summershine115/zap-drop/releases/download/v0.1.0/ZapDrop-0.1.0-macos-arm64.zip)** · **[v0.1.0 发布页](https://github.com/summershine115/zap-drop/releases/tag/v0.1.0)**

- **适用平台**：仅支持 **Apple Silicon（arm64）**；当前包为 ad-hoc 签名、**未经 Apple 公证**。
- **安装**：解压后将 `ZapDrop.app` 拖入 `/Applications`。首次打开若被 Gatekeeper 拦截，请在 Finder 中右键点击 `ZapDrop.app` 并选择「打开」；若仍被隔离，可执行：

  ```bash
  xattr -dr com.apple.quarantine /Applications/ZapDrop.app
  ```

- **SHA-256**：`4ac624d19d9062bd4746355d4c39a89d30700735813093831d19377edae7653f`

---

清掉一个 `node_modules` 或几十 GB 的构建缓存时，把它们移进废纸篓既慢又占空间。ZapDrop 把这件事变成一次拖放：

把文件或文件夹拖到**应用窗口**，或者直接拖到 Dock 里的 **ZapDrop 图标**；它会先校验路径、并发清点数量与体积，把不该删的路径硬性拦下；只有你在确认页按下确认，才绕过废纸篓并发删除。

> [!WARNING]
> ZapDrop 直接调用 `unlinkat` 取消链接，**删除不可恢复**，也不做 SSD 覆写。只把它用在你确定要删的文件上。

> [!NOTE]
> 不需要 Full Disk Access，不遍历无关目录，只处理你显式拖入的路径；先只读扫描、再经你二次确认后才执行删除；关键目录与系统路径硬性拦截；删除全程不跟随符号链接。

## 界面预览

| 拖入 | 确认 |
| :---: | :---: |
| <img src="docs/assets/ui-dropzone.png" width="360" alt="拖放页面：把文件或文件夹拖到此处" /> | <img src="docs/assets/ui-confirm.png" width="360" alt="确认页面：待删项数、逻辑体积、符号链接提示与待删除目标列表" /> |
| **拖放**：拖到窗口，或拖到 Dock 图标 | **确认**：项数、体积与被拦截路径一目了然 |
| <img src="docs/assets/ui-deleting.png" width="360" alt="删除中页面：进度条、已删除项数、实时速度与已用时" /> | <img src="docs/assets/ui-result.png" width="360" alt="结果页面：已删除项数、已处理体积、失败项数与总耗时" /> |
| **并发删除**：阶段、进度、速率与已处理体积（逻辑）实时更新 | **结果**：成功、失败、取消都有汇总和明细 |

<sub>截图由真实界面组件搭配示例数据渲染。</sub>

<details>
<summary>扫描页（只读清点中）</summary>

<img src="docs/assets/ui-scanning.png" width="360" alt="扫描页面：已扫描项数、逻辑体积与只读说明" />

</details>

## 它是怎么工作的

![ZapDrop 架构草图](docs/assets/architecture.png)

> 结构草图用 Excalidraw 绘制：可编辑源文件见 [`docs/assets/architecture.excalidraw`](docs/assets/architecture.excalidraw)，矢量版见 [`docs/assets/architecture.svg`](docs/assets/architecture.svg)。

一次删除会经过六个阶段：**拖入 → 校验与授权 → 并发扫描 → 用户确认 → 并发删除 → 结果汇总**。

**Rust 后端（`src-tauri/src`）**

- `app.rs`：注册 Tauri 命令、管理授权批次与窗口生命周期。窗口拖放（`DragDropEvent::Drop`）和 Dock 打开事件（`RunEvent::Opened`，含冷启动）都从这里进入；删除进行中会阻止窗口关闭。
- `paths.rs`：路径规范化与安全校验，硬性拦截关键目录，按 `(dev, ino)` 记录目标身份，并负责去重与嵌套折叠。
- `engine.rs`：基于 Rayon 与 `rustix` 的并发扫描 / 删除引擎；文件操作经由目录 fd 完成，不跟随符号链接。
- `model.rs`：前后端共享的 IPC 数据结构。

**React 前端（`src`）**

- `App.tsx`：视图状态机（`idle → scanning → confirm → deleting → result`，取消或撤销时进入 `revoking`）、批次累加与快捷键。
- `services/zapdrop.ts`：封装 `invoke` 命令、Tauri 事件监听与 `Channel` 进度接收。
- `components/`：`DropzoneView`、`ScanningView`、`ConfirmView`、`DeletingView`、`ResultView`、`RevokingView`。
- `i18n/`：零依赖类型安全的中英双语词典（`zh-CN` / `en`）、系统语言检测、`localStorage` 持久化与实时切换。
- `utils/` 与 `types/ipc.ts`：格式化、错误码本地化、键盘交互工具，以及与 Rust 侧对齐的 IPC 类型。

**IPC**：前端通过 `invoke` 调用 `take_pending_paths`、`validate_paths`、`scan_targets`、`delete_targets`、`cancel_job`、`clear_grants`、`show_main_window`；后端通过 `Channel` 回传扫描 / 删除进度，用 `zapdrop://opened-paths` 与 `zapdrop://close-blocked` 事件通知前端。

## 核心特性

- **窗口与 Dock 双入口，冷启动也能接住**
  文件可以拖进应用窗口，也可以拖到 Dock 图标；应用未运行时直接拖到 Dock 图标也能唤起。确认前可以分批继续拖入，新目标会校验后并入同一待删列表。
- **先校验，再确认；扫描全程只读**
  扫描阶段异步统计文件、文件夹、软链接的数量与逻辑体积，并列出被拦截的路径与原因。只有你确认之后才真正执行删除。
- **为「删得快」设计的并发引擎**
  基于 Rayon 与 `rustix` 并发调用 `unlinkat` / `AT_REMOVEDIR`：先并行删除文件与软链接，再自底向上移除目录；实时反馈阶段、进度、速率与已处理体积。
- **随时可以取消，结果有交代**
  扫描与删除任务都支持取消。结果页汇总删除数量、已处理体积（逻辑）与失败项：失败明细最多保留 200 条，同时报告失败总数；体积按文件逻辑大小统计，可能与物理释放空间存在差异。
- **每次拖入都是独立授权批次**
  只处理显式拖入、且 `(dev, ino)` 与授权时一致的路径。删除进行中禁止关闭窗口；其他状态下关闭窗口会取消运行中的扫描并清空授权。
- **键盘顺手**
  确认页按 `Enter` 确认删除、按 `Escape` 取消并撤销授权；扫描或删除中按 `Escape` 取消当前任务。
- **中英双语切换（默认跟随系统语言）**
  界面文案、提示与后端错误原因支持 `zh-CN` / `en` 双语，默认跟随系统语言（`zh*` → 中文，其余 → 英文）；点击标题栏右上角 `中 / EN` 可即时切换且不丢失当前批次状态，手动选择会通过 `localStorage` 持久化。

## 安全底线

ZapDrop 的删除不走废纸篓，所以「该拦的必须拦住」写在引擎前面。

**只操作用户显式拖入的路径**

- 无需 Full Disk Access，不遍历无关目录。
- 拒绝相对路径、包含 `..` 的路径、空路径或含空字符的路径，以及 FIFO / Socket / 设备等特殊文件对象。
- 重复路径或已被接受目录包含的子路径只处理一次（去重 + 嵌套折叠）。

**硬性拦截关键目录**

- **系统关键路径**：`/`、`/Applications`、`/Library`、`/Users`、`/Volumes`、`/tmp`、`/private`、`/var`、`/home`、`/opt` 等禁止删除；`/System`、`/bin`、`/sbin`、`/usr`、`/etc`、`/dev`、`/cores`、`/Network` 等整棵子树禁止删除。
- **用户目录**：用户主目录本身禁止删除；顶层关键目录 `Desktop`、`Documents`、`Downloads`、`Library`、`Pictures`、`Movies`、`Music`、`Public`、`Applications`、`.Trash`、`.ssh`、`.gnupg`、`.config` 禁止删除。
- **匹配方式**：macOS 下按大小写不敏感匹配，并解析父目录，覆盖符号链接 / 固件链接（firmlink）路径。
- **完整规则**：见 [`src-tauri/src/paths.rs`](src-tauri/src/paths.rs)。

**删除时的硬约束**

- **严禁跟随符号链接**：顶层软链接只移除链接本身；目录内的软链接也仅删除链接条目，绝不进入它指向的位置。
- **不跨文件系统**：扫描与删除限定在同一 `st_dev`；遇到跨文件系统挂载点会跳过并记录错误。
- **高速 unlink，不做 SSD 覆写**：操作不可恢复，也不会通过覆写来「安全擦除」。
- **删除前再次复核**：删除每个条目之前复核 `(dev, ino)`，防止拖入后被替换（TOCTOU）。

> [!NOTE]
> 体积按文件逻辑大小统计，硬链接或 APFS 克隆场景下可能与物理释放空间存在差异；实际结果以逐项报告为准。

## 实测性能对比

**测试环境（2026-12-21 实测）**

- 设备：MacBook Air（Mac17,4），Apple M5（10 核：4 Super + 6 Efficiency），16 GB 内存
- 系统：macOS 27.2.1（26B131），Darwin 27.2.0
- 文件系统：APFS（`/tmp` 指向 `/private/tmp`，位于 `/System/Volumes/Data`）
- 工具链：Rust / Cargo 1.100.1，Python 3.9.6
- 命令：`bash scripts/bench.sh`（默认 30,000 个文件 / 100 个目录；脚本会为 ZapDrop 与 `/bin/rm -rf` 各生成一份独立的基准数据）

| 指标 | ZapDrop（`zapdrop-bench`） | `/bin/rm -rf` |
| --- | ---: | ---: |
| 脚本端到端耗时（`Summary`） | 1.303 s | 1.246 s |
| 引擎耗时（`engine_ms`） | 1.225 s | 未单独统计 |
| 处理项数 | 30,101（30,000 文件 + 101 目录） | 目录树全部移除 |
| 已处理体积（逻辑） | 390,000 B | 未单独统计 |
| 失败项 / 残留 | 0 失败 / `remaining=0` | `rm_remaining=False` |
| 吞吐（引擎统计） | 约 24,546 项/秒 | 未单独统计 |

以下为脚本关键输出节选：

```text
Generating 30000 files across 100 directories in each /tmp bench root...
target=/private/tmp/zapdrop-bench-zap-Nt71cp deleted_items=30101 files=30000 dirs=101 symlinks=0 failed=0 freed_bytes=390000 engine_ms=1225 wall_ms=1226.29 items_per_sec=24546 remaining=0
Summary: zapdrop_wall=1.303s rm_rf_wall=1.246s zap_remaining=False rm_remaining=False
```

以上为单次实测结果，耗时随硬件与系统负载波动。在此小文件场景下，ZapDrop 与 `/bin/rm -rf` 处于同一量级；ZapDrop 在删除前会再次复核 `(dev, ino)` 等安全条件。体积按文件逻辑大小统计，可能与物理释放空间存在差异；未实测 Finder 移入废纸篓的耗时。

## 环境要求

- macOS（开发与验证环境为 Apple Silicon macOS；依赖 macOS 文件系统语义与 Dock 打开事件）
- Rust / Cargo（`edition = "2024"`，需 Rust 1.85+；已验证 `rustc 1.100.1`）
- Node.js 与 pnpm（已验证 Node.js `24.18.0`、pnpm `12.29.0`）
- Xcode Command Line Tools（Tauri macOS 构建依赖）

## 构建与运行

```bash
# 安装前端依赖
pnpm install

# 开发模式：启动 Vite（1420 端口）并拉起 Tauri 应用
pnpm tauri dev

# 构建并导出 release/ZapDrop.app（校验 Info.plist 与可执行文件）
pnpm release

# 前端类型检查与生产构建（tsc --noEmit && vite build）
pnpm build
```

`pnpm release` 会把可直接运行的 `ZapDrop.app` 放到 `release/` 目录，把它拖进 `/Applications` 即可使用。

## 测试与性能基准

| 命令 | 用途 |
| --- | --- |
| `pnpm test` | 前端测试（Vitest + Testing Library + jsdom） |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Rust 测试 |
| `bash scripts/bench.sh` | 在 `/tmp` 下为 ZapDrop 与 `/bin/rm -rf` 各生成一份 30000 个文件 / 100 个目录的独立基准数据，并对比耗时 |
| `bash scripts/bench.sh <COUNT> <DIRS>` | 自定义基准的文件数与目录数 |

## 目录概览

```text
.
├── src/                           # React + TypeScript 前端
│   ├── App.tsx                    # 视图状态机、拖入批次、IPC 事件与快捷键
│   ├── components/                # 拖放、扫描、确认、删除、结果、撤销等视图
│   ├── i18n/                      # 中英双语词典（zh-CN / en）与语言切换上下文
│   ├── services/zapdrop.ts        # Tauri invoke / event / Channel 封装
│   ├── types/ipc.ts               # 前后端 IPC 数据结构
│   ├── utils/                     # 格式化、错误码本地化与键盘交互工具
│   ├── styles/app.css             # 界面样式
│   └── __tests__/                 # Vitest 前端回归测试
├── src-tauri/                     # Tauri v2 + Rust 后端
│   ├── src/app.rs                 # 命令注册、授权批次、窗口生命周期与拖放事件
│   ├── src/paths.rs               # 路径规范化、保护规则、去重与嵌套折叠
│   ├── src/engine.rs              # 并发扫描与删除引擎（unlinkat / AT_REMOVEDIR）
│   ├── src/model.rs               # IPC 模型与事件结构
│   ├── src/tests.rs               # Rust 测试
│   ├── src/bin/zapdrop-bench.rs   # 内置性能基准二进制
│   ├── capabilities/              # Tauri 权限能力配置
│   └── tauri.conf.json            # 应用窗口、CSP 与打包配置
├── scripts/
│   ├── release.sh                 # 构建并导出 release/ZapDrop.app
│   └── bench.sh                   # 生成 /tmp 基准数据并对比 rm -rf
├── docs/assets/                   # README 配图（Excalidraw 源文件与界面截图）
└── docs/agents/                   # 项目协作与议题跟踪约定
```

## 许可协议

本项目采用 [MITNC-1.0（MIT + NO CLAUDE License）](LICENSE)：以 MIT 式条款授予任何人使用、复制、修改、合并、发布、分发、再许可和出售本项目的权利，但明确排除 **Anthropic, PBC** 及其关联方、代表其行事的个人 / 承包商，以及其爬虫、训练与评估流程、产品和内部研究模型，并保留全部文本与数据挖掘权利。

该协议属于 source-available，并非 OSI 认可的开源协议；它仅适用于本项目拥有版权的原创内容，第三方依赖仍遵循各自许可证。协议定义与原文说明见 [the-shop/mitnc](https://github.com/the-shop/mitnc)。
