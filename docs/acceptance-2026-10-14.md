# 2026-10-14 执行与分层验收

日期：2026-10-14，Asia/Shanghai。开发目录为 `E:\haini\skills\codex-bridge`。现场为已初始化、无 HEAD 的 `main`；没有创建 worktree、重建仓库或提交初始文件。没有修改 star-create、旧 codex-bridge 或其他项目。

用户在执行中明确要求：“你可以先全部开发好，再告诉我，统一时间调试安装”。本轮完成可独立开发与本地验证的范围；真实客户端安装与现场调试留待统一安排，不将缺失的客户端证据写为通过。

## 交付

- 升级双方多会话 HTML，支持本人多选、一次性授权、确认即连接、连接中增减本人会话、明确来源/目标、撤权和断开。电脑切换与模拟发送放在独立演示区。
- 原型与 Node 测试复用 `src/bridge.mjs` 的授权状态机。新增 `src/fixture-http.mjs` 运行单进程、共享内存状态的两个真实 loopback HTTP 端点，仅传递虚构会话。
- 准备 `plugins/compatibility-probe/` 的真实 stdio MCP 服务、MCP Apps HTML 资源及 `thread` 入口。构建自包含包、依赖锁与完整性清单，不安装到真实客户端。
- 更新仓库内 Skill、协作契约、UI 元数据，以及 README、需求和实现边界。未另行执行 Skill 或正式插件安装。

## 证据层级

| 层级 | 实际结果 | 不能据此推导 |
| --- | --- | --- |
| Skill 结构 | skill-creator `quick_validate.py` 返回 `Skill is valid!`；UTF-8、引用及内容边界另行核对 | 真实双端执行行为通过 |
| 授权/状态 | `npm test` 16/16，通过独立本人列表、码状态、并发兑换、撤权、重加、定向交接、去重、未知结果和停止检查 | 生产身份/权限隔离、耐久恢复或多进程事务通过 |
| 本地 HTTP | 两个带独立随机凭据的端点真实处理 HTTP 请求，错误身份会话被拒绝，撤权取消队列 | 跨电脑网络或不同账户通过；两端是同一进程共享状态 |
| 原型浏览器 | Chromium 151.0.7922.34，22 项点击/键盘/状态/布局检查通过；1280/360/320 像素及深色窄窗口，无页面异常 | 已安装插件、真实会话或 Codex 内嵌通过 |
| 探针 UI | 模拟浏览器宿主连接真实 stdio MCP 工具，5 项初始化、多选、取消与按钮回传通过 | 真实 Codex 宿主支持同样行为 |
| 实际 CLI 协议 | 已安装 CLI 0.144.1 生成本机 JSON Schema；实际 `initialize`、`thread/list` 响应成功 | 桌面当前聊天能被读写 |
| CLI MCP 接入 | 隔离 `CODEX_HOME` 的 app-server 实际加载两工具与 HTML 资源，保留 `ui.resourceUri`、`openai/ui.entrypoints`、`ui.visibility` | 桌面已显示入口或 UI 已渲染 |
| 真实桌面侧面板 | 未验证，真实客户端插件未安装 | 不能断言支持或不支持 |
| 真实 Codex 会话投递 | 未执行，没有创建测试对话或给现有对话发送消息 | 不能报告单机真实会话验收 |
| 真实不同电脑/用户 | 未执行 | 不能报告双机可用 |

## 客户端观察

只读探针由公开的 `codex app-server` 启动并初始化；`thread/list` 限定当前项目并使用公开参数 `useStateDbOnly: true`，没有直接读取私有数据库、历史正文或凭据。首次在当前本机 CLI 环境查询项目目录，返回 0 条；不推断桌面不存在聊天，也不扩大查询到其他项目。

另一次 MCP 接入测试使用 `.cache/probe-cli-home/` 隔离目录，配置通过子进程参数提供，只加载虚构会话探针。公开 CLI 的 marketplace 发现也在这个隔离目录验证，结果为 `not installed`；公开 `plugin/read` 成功解析生成包，返回 `mcpServers: ["bridge-probe"]`。这不是向真实客户端安装插件，不改变真实用户的全局目录配置。

app-server 的响应 `userAgent` 自报 `Codex Desktop/0.144.1`。这是该独立 CLI 进程的响应，不能当作当前桌面产品界面版本号。真实桌面版本与渲染能力留待现场记录。

## 复核命令

```powershell
npm test
npm run build:prototype
node scripts/verify-ui.mjs C:/Users/Haini/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright
node scripts/verify-probe-ui.mjs C:/Users/Haini/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright
node scripts/probe-client.mjs C:/Users/Haini/AppData/Roaming/npm/node_modules/@openai/codex/bin/codex.js
node scripts/probe-client.mjs C:/Users/Haini/AppData/Roaming/npm/node_modules/@openai/codex/bin/codex.js --mcp-probe
npm run build:probe
```

Skill 结构校验使用本机 skill-creator 的 `scripts/quick_validate.py`，Python `-X utf8`，PyYAML 来自已有忽略缓存 `.cache/skill-validation`。未安装全局 Python 依赖。另对 29 个项目文本文件检查 UTF-8、相对 Markdown 链接与行尾空白，全部通过；所有 `.mjs` 通过 `node --check`。

全量测试评估：项目首版涉及状态、权限及幂等，因此运行本项目全部 16 项自动测试，加原型与探针受影响的浏览器流程；没有运行其他项目测试。文档和 Skill 采用结构、引用、UTF-8 与内容检查。依赖锁定为 MCP SDK 1.32.1、MCP Apps helpers 2.0.3、Zod 4.6.7；本次安装审计结果为 0 个已知漏洞，不代表安全审计结论。

## 留在本机的证据

生成物在被忽略的 `.cache/`，不提交运行状态、凭据或生成的授权码：

- `client-schema/`：CLI 0.144.1 真实导出的协议。
- `evidence/client-probe.json`：只读接口响应摘要，不含历史内容或会话正文。
- `evidence/client-mcp-probe.json`：隔离 CLI 的工具、资源与元数据摘要。
- `evidence/ui-report.json`：22 项原型检查，及 `ui-*.png` 截图。授权码区域截图已遮挡。
- `evidence/probe-ui-report.json`、`probe-simulated-host-380.png`：模拟宿主的 5 项探针 UI 检查。
- `probe-marketplace/`：自包含探针与 SHA-256 清单，详见安装评审。

## 剩余范围

1. 按 [安装评审](client-probe-installation.md) 统一安排真实客户端安装、面板入口、宿主初始化与按钮测试。不主动重启用户客户端。
2. 确认桌面聊天与公开会话接口的映射、本人授权事件、最小历史读取与活动写入者行为；当前不以提示词替代可信权限边界。
3. 据实际接口接入真实本端会话适配器，再完成安全的跨电脑身份、传递、撤权传播与耐久恢复。当前核心与 HTTP 都是本地虚构夹具，没有冒充生产实现。
4. 使用用户指定且授权的专用会话进行本机与真实双机验收，不自动创建执行对话或向既有工作聊天发测试消息。

Windows Computer Use 的 [SKILL.md](C:/Users/Haini/.codex/plugins/cache/openai-bundled/computer-use/26.1002.52244/skills/computer-use/SKILL.md) 要求遵守其 guidance；其中明确禁止 “Do not automate the ChatGPT desktop app UI or Codex CLI or Codex extensions within Windows apps.”。因此不通过该工具点击 Codex 安装或观察界面；这不是关于客户端是否支持 UI 的产品结论。当前文本聊天也不调用仅限语音的屏幕上下文接口。

## 官方来源

- [插件打包与本地 marketplace](https://developers.openai.com/plugins/build/plugins)：本地包、目录、安装及发现。
- [Plugin Extensions](https://developers.openai.com/plugins/build/extensions)：对话侧 `thread` 入口声明；页面本身不证明当前 Codex 支持。
- [MCP Apps UI](https://developers.openai.com/plugins/build/chatgpt-ui)：标准桥接与按能力检测。
- [MCP 与 UI quickstart](https://developers.openai.com/plugins/build/app-quickstart)：SDK 注册与 UI 初始化示例。
- [Codex App Server](https://learn.chatgpt.com/docs/app-server)：公开协议与按本机版本生成 Schema。
