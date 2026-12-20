## Agent skills

### Issue tracker

在 Linear 的 Zap Drop 项目中跟踪议题。详见 [议题跟踪](docs/agents/issue-tracker.md)。

### Triage labels

使用五个默认 triage 标签。详见 [分诊标签](docs/agents/triage-labels.md)。

### Domain docs

采用单一领域，术语表位于仓库根目录，架构决策记录位于 `docs/adr/`。详见 [领域文档](docs/agents/domain.md)。

## 交付构建

每次代码改动通过验收后，必须完成以下构建与同步步骤后再交付给用户：

1. 将已通过验收的改动合并至主工作区的 `main` 分支（确保工作区干净）。
2. 在主工作区执行 `pnpm release` 构建并导出最新的 `release/ZapDrop.app`，验证应用包内可执行文件与 `Contents/Info.plist`。
3. 若 `/Applications/ZapDrop.app` 已安装，先检查 `ZapDrop` 进程状态；若应用正在运行，先温和关闭再使用 `ditto` 同步替换为刚构建的新版本。
