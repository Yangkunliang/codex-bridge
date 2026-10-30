# 运行配置与本机验收

更新：2026-10-30，0.4.4。已提供同网和异地配置方式，见 [服务配置](network-setup.md)；尚未部署真实远程或生产服务。通用 ZIP 和安装器见 [安装与分发](distribution.md)；下述管理员步骤不表示已经部署或完成真实双机验收。

## 必需条件

- Codex 桌面客户端向插件继承实际 MCP 上下文。适配器只验证并组合本机已安装的官方 codex-app-tools **26.1021.31345 / 0.1.6 / 0.1.5**；其他版本未验证，不能手工伪造 pipe、聊天身份或关闭校验。
- Node.js >=22.13，本机使用 24.19.0。
- 新增授权要求真实宿主支持 MCP form elicitation。SDK 模拟确认不能证明桌面窗口可用，bridge_runtime_status 可只读查看宿主声明。

## 通信配置

在私有目录生成双方独立配置，凭据不输出终端。此命令只生成文件，不安装、不联网、不启动模型；替换参数后执行：

```powershell
node scripts/init-relay.mjs <私有目录> <通信服务URL> <监听端口> <每方本连接的原生接收尝试上限>
```

生成 relay.json、owner-a.json、owner-b.json，拒绝覆盖已有文件。每位用户只取得自己的 owner 文件，邀请授权码不是通信凭据。结果未知也计一次尝试。

同机可用 http://127.0.0.1:<端口>。远端必须 HTTPS，拒绝明文远端、URL 内凭据与重定向。直接 TLS 时在 relay.json 添加 tls.cert、tls.key 文件路径，并显式设置监听地址；证书须受信，不关闭校验。私钥不随 owner 文件分发。也可由受控 HTTPS 代理转发到 loopback 服务，不能暴露本机 Codex app-server。

```powershell
node scripts/run-relay.mjs <私有目录>/relay.json
```

数据库相对 relay 配置目录解析，一次运行一个实例，持久版本冲突时拒绝继续。数据库含授权码和必要交接内容，必须保护私有目录。Windows 依赖账号 ACL，POSIX mode 不构成额外 Windows ACL 保证。

## 本机插件配置

各端将自己的 owner 文件放到 $CODEX_HOME/codex-bridge/owner.json，默认 CODEX_HOME 为用户 .codex；或由受信环境设置绝对路径 CODEX_BRIDGE_CONFIG_PATH。

| 字段 | 含义 |
| --- | --- |
| relayUrl | loopback 或受信 HTTPS 服务根地址 |
| ownerToken | 生成的本端独立凭据，不向对方分享 |
| maxDeliveries | 本连接在本机允许的原生接收尝试次数，0–1000；0 仅验授权、不发送消息，其余须本人确认 |
| requestTimeoutMs | 显式请求超时，1–60000ms，不是重试间隔 |
| stateDirectory | 可选，本机私有状态绝对目录，内部按 owner/relay 分隔 |
| managedRelay | 可选，明确允许按需启动的本机 relay.json 绝对路径；仅支持配置与凭据匹配的 HTTP loopback 地址，不用于启动远程服务器 |
| relayCaCertificate | 可选，本人认可的协作服务公开证书绝对路径，仅用于该服务 HTTPS 请求；导入器可将来源文件中的相对路径转换为当前电脑的绝对路径 |

同一 Windows 账号的插件默认共用一份 owner 配置，所以两条聊天不自动成为两个独立 owner。本机分端测试需两个受信实例各自注入配置；产品界面不允许任意切换 owner。跨电脑时每台安装各自配置与包。

0.2.1 增加零消息面板验收：maxDeliveries=0 时可以操作授权，但禁止发出交接和原生接收。私有 profiles.json 可将两条指定聊天分别映射到不同 owner 文件；仅从执行上下文选择，且强制每个配置预算为 0、会话列表恰好是该聊天。该映射不是产品 UI 的 owner 切换开关，也不能用来增加付费测试次数。构建时显式使用 --local-acceptance-config <profiles.json绝对路径>，通过 MCP env 传入路径；凭据不打包。

0.4.2 通用包使用 cwd 为 `.`、入口为 `src/run-panel.mjs` 的插件相对路径；0.4.1 已在全新隔离 CODEX_HOME 的官方 CLI 中验证该路径，补丁版继续实测。当前 CLI 未展开新文档中的 `${PLUGIN_ROOT}` 工作目录，因此不依赖该占位符。包已包含 Skill 与依赖，可分发到其他 Windows 电脑，不需要在那里重新构建。通过安装器导入该用户自己的配置，再使用公开 CLI 安装 codex-bridge@codex-bridge-local-panel。不要分发含 --local-acceptance-config 的专用本机验收构建。

本机管理员可在 init-relay.mjs 后添加 --managed-local（URL 必须为给定端口的 HTTP loopback），生成明确允许按需启动的配置。服务退出后，下一次面板打开或核对状态会认证探测并恢复，使用独占锁与文件事件协调，不固定轮询，不重发授权、交接或未知操作，不重置额度。配置旁的 relay.json.stop 或目录中的 .stop 均阻止恢复。普通插件关闭不会停止其他聊天共用的服务；本人在 UI 停止协作仍只撤销本人授权。

安装不自动重启 Codex，旧标签可能仍连接旧进程。缓存核对完成后由用户选择时间重开客户端与正式面板，重复打开旧“兼容性探针”不会加载新版协作面板。

## 用户操作与撤销

邀请者选本人聊天并确认，分享一次性码；另一端输入码、选本人聊天并确认。连接后分别管理本人列表，每次交接仍有明确目标。本人可随时移除或停止本机协作，不依赖网络恢复或新增授权窗口。

通信未配置则邀请/加入禁用；缺少本人确认窗口则拒绝新增；结果未知只核对原状态；预算用完不自动建连接恢复次数。已提交原生工作不能保证撤回。

卸载：codex plugin remove codex-bridge@codex-bridge-local-panel。停止自己运行的通信进程，保留必要回执后由本人管理私有配置，不删除其他插件、共享配置或无关进程。版本回退先保留明确构建，再通过同一 marketplace 安装，不手工改活动缓存。

## 本轮专用验收

用户选定 A、B 两条聊天，允许总计最多两次模型测试。首次 A → B 中断。第二次由测试程序构造 B 来源资料，真实桌面工具送达 A，观察到原消息后确认 delivered。原生接收通过，双 Codex 自主往返未通过。测试连接已停止，临时服务已关闭，未写入全局 owner 配置。

随后用户明确追加两次，并在 B 聊天直接授权一次受限助手，完成真实 A → B → A 往返。B 实际执行身份检查通过，原消息和回程均 delivered，每端原生接收尝试各 1、诊断错误为 0，测试服务随后关闭。B 最初遵守原有只读约束，只在本人直接授权后回传，权限边界符合预期。这里的独立授权由测试程序建立，正式面板本人确认流程与真实双机尚待验收；不复用已经消耗的测试额度。

scripts/run-local-acceptance.mjs 是明确授权后单独启动的程序，不打入插件。默认只准备，操作者显式 send 才尝试一次；进程与 SQLite 上限均为 1；源端不启动模型。ack-observed 只能在确实观察到原消息后使用。它不替代正式宿主本人确认，不授权任意聊天发送。
