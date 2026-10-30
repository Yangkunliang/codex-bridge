# 协作面板安装记录

## 0.3.1 更新（2026-10-20）

沿用已有安装授权及用户对 V3 实施的确认，通过公开 CLI 更新同一插件，没有修改兼容性探针或其他项目。0.3.1 已安装启用，3835 个文件逐一匹配，差异为 0；SHA-256 为 `a5d55811c9bb590ec7cdd59b778c27691d058ed4a946ee1d63a4114e6052bde5`。

新版包含 V3 无内部侧栏界面、互斥邀请/加入、会话弹窗、主题和更多菜单，以及 global/thread 入口元数据。适配已安装的官方 codex-app-tools 0.1.6；全局调用缺少真实聊天元数据时不继承启动聊天身份。

已安装包独立只读 MCP 检查确认版本 0.3.1、真实桌面目录与本机服务接通，仅包含当前获准测试聊天，fixture=false，模型轮次为 0。现有聊天原生工具仍未接通，客户端尚未确认重新加载新版；不把文件安装或独立 MCP 当成页面显示、本人窗口或固定入口验收。没有自动退出客户端、停止其他任务、发送消息或部署远程服务。

首次构建尚未完成时安装遇到文件占用，之后等待并改用逐文件摘要验证后的依赖复用完成构建，再安装成功。详见 [V3 完整记录](ui-v3-implementation-2026-10-20.md)。恢复命令仍为本文件下方的公开 remove 命令，不手工删除活动缓存。

## 0.2.0 更新（2026-10-19）

沿用用户此前正式面板安装授权及“继续完整实现”的指令，通过公开 CLI 更新同一插件；没有重复请求相同安装许可，没有修改探针或其他项目。更新命令：

```powershell
codex plugin add codex-bridge@codex-bridge-local-panel --json
```

CLI 返回 0.2.0，安装到 `C:\Users\Haini\.codex\plugins\cache\codex-bridge-local-panel\codex-bridge\0.2.0`。配置中该插件 enabled=true。3834 个安装文件逐一匹配构建清单，差异为 0；SHA-256 为 `b02dc36abf2a83df8a87348bfcaae5ed35a1ef977ac8e23e2c37de29a3995c6f`。包已包含核心 Skill 及引用资源。

直接启动安装缓存内 stdio 服务，四个当前可用工具、HTML 资源和实际桌面适配均加载通过，读取本机目录 54 条，fixture=false、未启动模型。未配置 owner 时 relayConfigured=false、邀请/加入禁用符合预期。该诊断 SDK 未声明本人表单能力，不能把其 humanConfirmationAvailable=false 当作真实桌面宿主的结论。

当前聊天原生工具清单仍仅暴露旧入口；已展开正式面板 DOM 仍显示旧的“真实会话连接尚未配置”提示。**尚未确认当前客户端加载 0.2.0**。安装完成不等于桌面重新加载，不反复重装，不自动结束其他聊天。已请用户在任务方便时完全退出并重开客户端，之后继续核对版本、原生确认能力和面板操作。没有写入全局 owner 配置，也没有部署远程服务。

随后用户选择“稍后重启”，客户端自动刷新插件工具清单，新增 bridge_runtime_status。**现在已确认 0.2.0 实际加载，无需重启**：真实宿主返回 desktopConnected=true、executorContextAvailable=true、humanConfirmationAvailable=true、relayConfigured=false；重新打开的正式面板 DOM 显示“协作服务尚未配置。桌面聊天目录已接通”。这证明接入与能力声明，尚不证明本人确认窗口实际操作通过。证据：native-panel-capability-0.2.0.json。

独立的本机原生接收测试已实际送达 A 并确认，测试连接随后关闭；不是通过新版正式面板新增的授权，也不代表两个 Codex 自主往返。原有两次测试上限保守用完，不追加发送。详见 [真实接入记录](native-integration-2026-10-19.md)。

本次变更涉及状态、权限、通信和 UI，已执行 68/68 自动业务检查、17 项原面板与 6 项持久面板模拟检查、22 项原型和 13 项探针回归、4 项独立进程 HTTPS 检查。Skill 的 UTF-8、frontmatter、名称和描述限制、占位与引用检查通过；官方 quick_validate.py 因本机缺少 PyYAML 未能运行，未为此安装新依赖。

本地忽略证据：panel-installed-integrity-0.2.0.json、panel-runtime-0.2.0-package.json、live-panel-ui-report.json、relay-tls-report.json。恢复命令沿用下文；不要直接删除活动缓存。恢复旧版时先保留明确的旧构建，再通过公开 marketplace 重新安装。

## 0.1.0 历史记录

2026-10-16：用户先重新打开旧兼容性探针，截图仍是两条测试会话；随后明确回复“允许”，授权安装新的独立协作面板。现已安装并启用 0.1.0，实际配置加载已通过；当前聊天工具清单尚未出现新面板，桌面显示待客户端重新加载后验收。

## 本次可安装的内容

- 本机包：`.cache/panel-marketplace/`，插件 `codex-bridge@codex-bridge-local-panel`，版本 0.1.0。
- 包摘要：`4556cb1887dd6b53aa17ea15fe067e151949c868cc6371a4b8d15e1673053492`，3823 个文件，精确列表见构建目录 `bundle-integrity.json`。
- 安装会新增一个本地 marketplace 注册、该插件缓存及启用配置；保留原有兼容性探针。
- 默认真实适配器未配置。安装后可验收正式面板布局和展开方式，但邀请/加入保持禁用，不会显示虚构目录冒充真实会话。完整本地演练只在此前测试宿主中提供。
- 不读取真实历史、不发送会话消息、不启动跨电脑连接或收费调用。客户端由用户选择合适时机重新加载，不自动重启。

## 按用户授权已执行

```powershell
codex plugin marketplace add E:/haini/skills/codex-bridge/.cache/panel-marketplace
codex plugin add codex-bridge@codex-bridge-local-panel --json
```

公开 CLI 返回插件 0.1.0，安装根目录为 `C:\Users\Haini\.codex\plugins\cache\codex-bridge-local-panel\codex-bridge\0.1.0`，与构建预期一致。3823 个安装文件逐一匹配准备包，合并摘要不变。

独立 CLI app-server 使用实际用户配置、不覆盖 MCP 参数，确认 installed/enabled、本机版本 0.1.0；`codex-bridge` 服务的三工具及 HTML 资源成功读取，资源内容与源码摘要一致。另直接运行安装缓存的 stdio 服务，确认默认真实适配器不可用、没有虚构目录回退。检查没有读取会话目录或历史，没有启动模型轮次。

当前聊天目录尚未暴露 `bridge_panel_open`，所以尚不能在本轮中通过新面板工具打开页面。未重复安装或自动重启；不能将实际配置读取成功当作桌面渲染通过。客户端重新加载后应打开“Codex Bridge 协作面板”，不再把旧“兼容性探针”标签当成新界面。真实会话未接入时邀请/加入禁用属于预期状态。

本地忽略证据：`.cache/evidence/panel-install-preflight-2026-10-16.json`、`panel-installed-integrity-2026-10-16.json`、`panel-installed-config-2026-10-16.json`、`panel-installed-direct-2026-10-16.json`。本轮未修改运行代码，按安装范围验证缓存、MCP 与资源，不重复运行此前已通过的全量行为测试。

## 恢复

```powershell
codex plugin remove codex-bridge@codex-bridge-local-panel
codex plugin marketplace remove codex-bridge-local-panel
```

只恢复本次新增插件和目录注册，不删除其他配置或手工清理活动缓存。重新打开旧探针不会自动安装此包。

项目 [AGENTS.md](../AGENTS.md) 明确规定：“未经明确授权，不安装插件、启动远程协作、发出交接或进行收费模型调用。”此前授权针对兼容性探针，本次用户回复“允许”明确授权新增协作面板；该授权不扩大为真实历史读取、会话发送、远程连接或自动重启。此前实现和测试结果见 [协作面板首版](collaboration-panel.md)。
