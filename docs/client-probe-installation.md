# 客户端探针安装评审

更新：2026-10-15。当前本机探针已更新安装为 0.1.3，新增宿主固定悬浮/展开请求与紧凑入口；运行中的当前聊天仍调用旧版服务，新版固定位置尚未验收。0.1.2 的用户截图只证明当时聊天内组件和初始化通过。过程见 [当日记录](acceptance-2026-10-15.md)。下方 0.1.0 与 0.1.2 摘要保留为历史快照。

## 精确包

- 源码：`plugins/compatibility-probe/`。
- 运行 `npm ci`、`npm run build:probe` 后，自包含测试目录：`.cache/probe-marketplace/`，含锁定版本依赖。
- 插件：`codex-bridge-compatibility-probe@codex-bridge-local-probe`。
- 生成的 `checksums.json` 标识清单、工具、UI 与依赖锁；`bundle-integrity.json` 给出完整运行包逐文件 SHA-256 和合并摘要，覆盖实际复制的依赖内容。后续安装前重新核对。
- 入口：stdio MCP。源码采用官方 `${PLUGIN_ROOT}` 模板；当前本机包会将 Node、`server.mjs` 和工作目录编译为已核对的本机绝对路径。只提供 `bridge_probe_open` 和 `bridge_probe_select`，两者只操作虚构数据；UI 声明对话侧入口与 inline/pip/fullscreen 显示能力，没有全局侧栏入口、安装钩子、模型调用或真实会话接口。

本次初始包 SHA-256：

| 文件 | SHA-256 |
| --- | --- |
| `.codex-plugin/plugin.json` | `8d08f090b3d4b0eaa44d2b34606683c49e0192d26b4be71a80e4f8be78eba467` |
| `.mcp.json` | `fefad970cbe9841eac2a1158866345e89fd8bfa9bfa0b83668a31a0ad1464fc5` |
| `server.mjs` | `978352ea046063f31d270958812f8b984e16a9d986be71fd6c6bf63a1c498001` |
| `panel.html` | `0585f6f0373bf480b547f1f8265090262c5adc1c20452b3458ae067ad96f987b` |
| `dependency-lock.json` | `c7baa2cb49971f5d3d39b331e7434772d37112d1ded5ec20a0c8481c26fda470` |

完整运行包 3820 个文件的合并摘要：`34515f1d8032b1adfb0132e6c6c24041d7af63ad767c87ddf0a9da145da5390e`（逐文件明细见生成的 `bundle-integrity.json`；摘要对排序后的 `[相对路径, SHA-256]` 数组 JSON 求 SHA-256）。

## 历史本机测试包 0.1.2

运行 `npm run build:probe` 默认生成本机解析包；安装器回读的路径必须与 `machine-launch-profile.json` 一致，再核对已安装文件。此包不能直接复制到其他电脑使用；`npm run build:probe -- --template` 在独立目录生成未解析模板，当前兼容格式的模板路径仍未验证通过。

已安装根目录：`C:\Users\Haini\.codex\plugins\cache\codex-bridge-local-probe\codex-bridge-compatibility-probe\0.1.2`。

| 文件 | 当前 SHA-256 |
| --- | --- |
| `.codex-plugin/plugin.json` | `1a5534a4558d4568242fe62af01394c4ad4405195ad21bce59c18efbb41b55b8` |
| `.mcp.json`（本机解析后） | `c5ea9055dad53a9bc21c9cb05ed48ef843c56ef27ef6c3089f8d9fbe5bdf873f` |
| `server.mjs` | `c2ab5f69ba62f1dbfae271d237b24caa81a8d69151a77a75a21346b51de3f343` |
| `panel.html` | `4420abdf55c94140903bebe1f168da7d864c206e8004505f5af0ab65e0cd5d7b` |
| `dependency-lock.json` | `c7baa2cb49971f5d3d39b331e7434772d37112d1ded5ec20a0c8481c26fda470` |

当前 3820 个文件合并摘要：`22667971212a2abcbdaddac533327323f2ac163bc6c59a3011b48629b362e2a8`。已安装缓存逐文件匹配；没有把初始失败的 0.1.0 或模板启动失败的 0.1.1 标为通过。

## 安装影响与恢复

当前安装为 0.1.3，根目录 `C:\Users\Haini\.codex\plugins\cache\codex-bridge-local-probe\codex-bridge-compatibility-probe\0.1.3`。3820 个文件逐一校验一致，完整包摘要 `c5ebc1f376c49ad63703517a7561657c5f78828a4afc510e24e008f3f469fbf8`，精确逐文件摘要见 `.cache/probe-marketplace/bundle-integrity.json`。相关 MCP 检查和 13 项模拟宿主检查通过；当前聊天服务尚未重新加载，新版真实位置仍待验证。

本次已按用户授权执行以下公开 CLI 命令，没有手改全局配置：

```powershell
codex plugin marketplace add E:/haini/skills/codex-bridge/.cache/probe-marketplace
codex plugin add codex-bridge-compatibility-probe@codex-bridge-local-probe
```

这会新增一个本地 marketplace 配置、插件安装缓存和 enabled 状态，属于本端客户端配置变更。保留现有插件与会话，不主动重启客户端；如果需要重启，由用户在合适时机操作。依赖 `node` 在客户端 PATH 中可用；无法解析时先报告，不修改系统 PATH。

恢复使用：

```powershell
codex plugin remove codex-bridge-compatibility-probe@codex-bridge-local-probe
codex plugin marketplace remove codex-bridge-local-probe
```

只移除本探针及其目录注册；不覆盖整份配置，不删除活动锁或其他插件。项目源码与 `.cache` 构建包可保留复核。

## 必须在实际客户端观察的项目

1. 当前 Codex 对话旁出现本插件入口；记录客户端关于页面中的版本号。
2. 通过入口或调用 `bridge_probe_open` 出现探针，并完成 `ui/initialize`，记录经过白名单筛选的宿主能力键。
3. 多选两条虚构会话，通过按钮取得 `bridge_probe_select` 回传；取消勾选后再次确认实际列表。
4. 探针未提供真实会话列表，所以此处通过也不证明 Codex 会话读取、授权确认或投递能力。
5. 不为测试自动新建聊天、不发送真实交接，不把浏览器里的 HTML 作为通过证据。

当前工具无法自动操作 Codex 插件界面：Computer Use 的 [guidance.md](C:/Users/Haini/.codex/plugins/cache/openai-bundled/computer-use/26.1002.52244/docs/guidance.md) 明确禁止 “Do not automate the ChatGPT desktop app UI or Codex CLI or Codex extensions within Windows apps.”；内置屏幕上下文仅适用于进行中的语音聊天。本任务是文本聊天，因此不使用该接口。安装完成后仍需用户操作或新的受支持面板观察接口，不绕过这些限制。

官方依据：[插件包与本地目录](https://developers.openai.com/plugins/build/plugins)、[面板入口声明](https://developers.openai.com/plugins/build/extensions)、[MCP Apps UI](https://developers.openai.com/plugins/build/chatgpt-ui)。

本机启动路径修复依据：[官方本地 stdio 插件配置](https://developers.openai.com/plugins/deploy/desktop-only)。官方模板可作为源码参考，不替代目标客户端兼容格式的实际启动证据。
