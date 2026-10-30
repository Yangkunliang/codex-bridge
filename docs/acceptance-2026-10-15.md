# 2026-10-15 客户端探针安装与加载验证

用户明确回复“同意执行下一步”，授权进入此前列明的本机探针安装及兼容性调试。工作目录仍为 `E:\haini\skills\codex-bridge`；未修改旧项目或 star-create，未创建执行对话、发送真实交接或调用付费模型。助手没有重启客户端；后续用户自行重启并提供截图，仍反馈未看到入口。

## 当前结果

| 项目 | 结果与证据层级 |
| --- | --- |
| 本机安装 | `codex plugin add ... --json` 返回 0.1.2 与缓存安装路径；`plugin/read`、`codex plugin list` 回读 installed/enabled |
| 安装完整性 | 3820 个缓存文件逐一匹配当前包 SHA-256；完整性摘要见安装评审 |
| 实际用户配置加载 | 独立 CLI app-server 使用真实用户配置，不覆盖 MCP 启动参数、不切换隔离 CODEX_HOME；成功读取 HTML 资源并列出两工具及 UI 元数据 |
| 已安装文件的直接运行 | `BRIDGE_PROBE_SERVER` 指向 0.1.2 安装缓存，针对性 MCP 测试 1/1 通过，包括资源、两项虚构选择和无效 ID 拒绝 |
| 浏览器探针回归 | 模拟宿主 + 真实 MCP 工具，5/5 通过；仍是模拟宿主，不是 Codex 原生 UI |
| 桌面入口与内嵌显示 | 用户最新截图已显示真实聊天内组件及两条测试会话；这是工具调用后的聊天内呈现，常驻侧栏入口仍未验证 |
| 宿主初始化 | 用户截图可见“宿主初始化通过”；组件展示的 hostInfo 为 chatgpt / 26.1002.52244，此处是宿主自报信息，不作为整个 Codex 产品版本号 |
| 真实按钮回传 | 待用户选择两条虚构会话并点击验证；不能用先前模拟宿主的 5 项检查替代 |
| 当前聊天工具目录 | 重启后的真实聊天已暴露 `mcp__bridge_probe__bridge_probe_open`；本次实际调用成功返回两条虚构会话，工具接入层通过 |
| 当前聊天组件枚举 | `Codex MCP Apps` provider 的 tab 列表为空。其文档明确只枚举已展开到侧栏的组件，聊天内 inline 组件不在列表中；此前将空枚举解释为未渲染的判断已被用户截图纠正 |
| 真实会话/双机 | 未执行；需要先通过桌面界面测试并由用户指定测试会话 |

`thread/list` 只查询本项目目录、`useStateDbOnly: true`，本次返回 1 条元数据。未读取其历史正文，未将该条自动授权为测试会话，不把数量变化推导为桌面与会话 API 的映射已完成。

## 用户重启后的当前聊天验证

用户提供的截图中打开的是聊天菜单和右侧架构 Markdown 预览，未显示协作探针。重启后的工具目录已包含探针，助手直接调用 `bridge_probe_open` 成功取得两条虚构会话；没有再次安装、重启、打开外部 App 或向真实会话发消息。

随后枚举浏览器可访问表面，当前会话的 `Codex MCP Apps` provider 没有 tab。用户进一步提供截图，已清晰显示聊天内 inline 组件、两条复选框、验证按钮及“宿主初始化通过”。这构成实际渲染和初始化证据，真实按钮回传尚未验证。

浏览器控制接口文档说明：它只控制当前任务中已展开到侧栏的 MCP Apps，inline 组件不出现在 tab 列表。由此纠正此前过早的空枚举判断，不再把“没有可操作 tab”当作“没有渲染”。助手不能通过此接口直接点击当前 inline 组件，已指导用户勾选两项并验证，或待组件展开侧栏后再操作；未改用其他注入或桌面自动化绕过。

重新核对官方 [MCP 与 UI quickstart](https://developers.openai.com/plugins/build/app-quickstart) 及 [故障排查](https://developers.openai.com/plugins/deploy/troubleshooting)：文档分别描述 ChatGPT/Codex 的工具接入和 ChatGPT 的可选 UI；故障排查明确区分工具发现与 ChatGPT UI 检查。它们不足以证明当前 Codex 能渲染此本地 stdio 面板，也不足以排除其他受支持的 Codex UI 路径。

当前已经验证真实聊天内组件呈现及初始化，明确缺口收敛为真实按钮回传、侧栏/常驻入口和会话适配。不再要求用户重启试错，不盲加元数据别名、改写客户端或把浏览器演示改称真实投递。

## 安装中发现并修复的问题

1. 0.1.0 原配置使用了未验证的 `${CODEX_PLUGIN_ROOT}`。安装成功且可直接运行缓存文件，但真实插件加载返回 `connection closed: initialize response`，工具清单为空。原先的隔离 MCP 覆盖测试没有验证这条启动配置，不能作为实际安装通过的证据。
2. 根据 [官方本地 stdio 配置](https://developers.openai.com/plugins/deploy/desktop-only)，0.1.1 将源码改成 `${PLUGIN_ROOT}` 并显式设置工作目录；当前 CLI 0.144.1 的兼容包加载返回 `目录名称无效。 (os error 267)`。仅记录该客户端/格式/配置组合的失败，不声称所有客户端都不支持官方模板。
3. 0.1.2 采用本机解析构建：把已验证的 Node 路径及 CLI 缓存目录解析为绝对命令、脚本和 cwd。安装器实际返回路径与构建预期相同，完整缓存校验通过，实际配置下资源读取及两工具清单均成功。源码保留官方模板，生成的本机包不是跨电脑发行包。

安装后的工作目录问题定位只使用公开 CLI、公开 app-server 接口、项目文件和本探针缓存。未修改 Codex 安装文件、私有数据库或活动写入锁。

## 诊断与构建改动

- `scripts/package-probe.mjs` 默认生成本机解析包；`--template` 输出到独立目录，不覆盖已注册本机目录；没有增加钩子、网络中转或真实会话权限。
- `scripts/probe-client.mjs --installed-probe` 新增实际配置下的安装状态、资源读取与工具清单验证。失败信息只针对本探针，敏感标签过滤；不输出配置正文或凭据。
- 诊断脚本修正了服务退出/超时后仍提交请求导致未完成 await 的问题。15 秒只用于有界诊断，不是桥接轮询或重试策略；不对已经明确失败的连接无界重试。
- `tests/probe.test.mjs` 可通过 `BRIDGE_PROBE_SERVER` 验证已安装缓存，默认仍测试源码。

测试范围：本次改动是探针启动、构建和诊断，没有修改授权核心，运行相关 MCP 测试与探针浏览器回归，无需重跑无关授权与原型全量检查。

## 文件与复核

运行状态与证据留在被忽略的 `.cache/`：

- `client-install-2026-10-15/preflight.json`：安装前配置存在性和摘要，没有导出配置正文。
- `client-install-2026-10-15/initial-0.1.0-startup.json`：第一次实际加载失败。
- `client-install-2026-10-15/template-0.1.1-startup.json`：官方模板组合在当前兼容入口的失败。
- `client-install-2026-10-15/installed-integrity.json`：当前 0.1.2 缓存完整性。
- `evidence/client-installed-probe.json`：实际用户配置下 0.1.2 安装状态、资源读取与两工具清单。
- `evidence/current-chat-probe-2026-10-15.json`：用户重启后当前聊天的真实工具调用及空组件枚举摘要。
- `evidence/desktop-restarted-no-entry-2026-10-15.png`：用户提供的重启后截图，仅留本地忽略目录。
- `evidence/desktop-inline-initialized-2026-10-15.png`：用户后续截图，证明聊天内组件与宿主初始化已通过。
- `probe-marketplace/machine-launch-profile.json`、`checksums.json`、`bundle-integrity.json`：本机路径与当前精确包。

复核命令：

```powershell
codex plugin list
node scripts/probe-client.mjs C:/Users/Haini/AppData/Roaming/npm/node_modules/@openai/codex/bin/codex.js --installed-probe
```

## 下一步与恢复

用户进一步明确“我不要这个样式，我要固定在页面的某个位置的”。聊天内呈现只保留为兼容性证据，不作为产品形态验收通过；优先目标为右侧常驻协作面板，滚动聊天仍可见。

已重新核对官方 [Plugin Extensions](https://developers.openai.com/plugins/build/extensions)：`openai/ui.entrypoints` 的 `thread` 声明对应对话旁面板，当前源码已经声明。官方文档描述不能代替当前客户端实际支持证据，也不能据此保证插件可以任意控制原生页面位置。

用户截图中组件标题旁可见展开图标。下一步先由用户触发该原生控件，确认实际展示位置，再滚动聊天验证面板是否保持可见。尚未点击或取得展开后截图，不声称该图标已实现右侧固定。若出现侧栏组件，再通过 MCP Apps 控制接口读取实际状态并验证虚构会话按钮；单独核对常驻入口与重新打开行为。

不通过修改 iframe 内 CSS 冒充宿主固定面板，不创建测试聊天。固定形态验证前暂停扩展正式 UI 与真实会话适配。

## 固定显示改造 0.1.3

用户追问“还没开始改造吗？”后，已执行探针代码改造及本机更新，不再只记录需求。此前 0.1.2 的用户截图证据保留，不能用于证明新版本通过。

- 资源和初始化声明支持 inline、pip、fullscreen；保留已声明的 thread 入口。依据官方 [UI reference](https://developers.openai.com/plugins/reference) 和锁定 SDK 的 `ui/request-display-mode` 类型实现，不增加依赖或真实会话接口。
- 聊天内为紧凑入口，诊断折叠；宿主确认 pip/fullscreen 后显示测试表单。只在宿主声明 pip 能力时自动请求一次；不自动重试拒绝结果。
- “固定悬浮”和“展开面板”按钮按宿主能力启用。采用宿主实际返回模式，不能把请求 pip 后被改为 fullscreen 宣称为固定悬浮；不保证 fullscreen 在当前 Codex 一定等于右侧面板。
- 接收宿主模式和能力变化；较新通知优先于延迟的请求结果。回到 inline 后隐藏表单，保留紧凑入口，不把 iframe 内固定定位作为实现。
- 诊断只增加白名单模式值，继续不输出宿主不透明上下文或凭据。选择提交期间阻止重复提交。

验证：针对已安装 0.1.3 文件的 MCP 测试 1/1 通过；模拟宿主浏览器检查 13 项通过，包括固定请求、模拟滚动可见、实际工具回传、320px 深色、显式展开、动态能力撤回、拒绝、不支持、模式转换和延迟响应。截图仅为模拟宿主，不是 Codex 固定显示证据。只修改探针、相关检查与文档，授权核心未变，因此未执行无关全量测试。

构建与安装：3820 个文件合并摘要 `c5ebc1f376c49ad63703517a7561657c5f78828a4afc510e24e008f3f469fbf8`；公开 `codex plugin add ... --json` 返回 0.1.3，安装路径与构建匹配，所有文件摘要一致。实际用户配置下 `plugin/read` 返回 installed/enabled、localVersion 0.1.3；资源读取和两工具加载成功。诊断 stderr 中其他初始化/超时关键词不作为本探针失败归因，当前探针资源与清单均已返回成功。

当前聊天再调用探针仍返回没有 `probeVersion` 的旧结构；新版本返回 `probeVersion: 0.1.3`。因此运行中服务尚未重新加载，不能声称新版组件已显示或固定。没有自动重启客户端、强行终止服务或改写安装缓存。待客户端重新加载后，以实际版本、模式返回和滚动效果继续验收。

新增本地忽略证据：`evidence/installed-integrity-0.1.3.json`、`evidence/probe-ui-report.json`、`evidence/probe-simulated-fixed-320-dark.png`、`evidence/probe-simulated-panel-1280.png`。`evidence/client-installed-probe.json` 已刷新为 0.1.3 实际配置加载结果。

若仍无入口，保留失败现象，核对桌面宿主对本地 stdio MCP Apps/对话入口的支持；不要把浏览器演示改成最终独立 App，也不继续扩展未获验证的真实会话适配器。

按 [安装评审](client-probe-installation.md) 的两条移除命令可恢复，仅移除本探针及其 marketplace 配置，不覆盖其他配置，不手工递归清理运行缓存。
