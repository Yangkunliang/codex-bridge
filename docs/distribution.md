# Codex Bridge 安装与使用

当前发行 ZIP 面向 Windows 桌面版；macOS 提供 [源码构建及 Node 安装入口](macos-installation.md)，Mac 客户端现场兼容尚待核对。两种安装方式都需要 Codex 桌面客户端、可在 PATH 中找到的 Node.js 22.13 或以上版本（推荐 24），以及 Codex CLI。Windows ZIP 已包含 JavaScript 依赖，无需在目标电脑重新构建或运行 npm install。

## 安装

1. 将 ZIP 完整解压到一个固定目录，不直接从 ZIP 内运行。
2. 管理员准备好本人的协作配置文件；每人只接收自己的 owner 文件，不把另一位用户的文件一起分发。一次性协作码不是安装凭据。
3. 在解压目录运行：

```powershell
.\install-panel.ps1 -OwnerConfigPath 'C:\private\my-owner.json'
```

安装器先核对所有包文件，随后导入本人配置，并通过公开 Codex CLI 安装插件。已有配置不会被默认覆盖；需要明确更换时添加 `-ReplaceOwnerConfig`，原文件会保留为私有备份。只校验安装包时使用 `-VerifyOnly`，不会安装、写入用户配置或访问聊天。

安装不授予任何会话权限，不启动模型，不自动重启 Codex。请在其他任务结束后重新打开客户端。安装目录可以包含空格和中文；保留整个目录以便来源注册继续有效。若 PATH 中尚无 Node.js 或 Codex CLI，安装器会明确停止。

0.4.4 通用构建还包含 `install-panel.mjs`。可用 `node install-panel.mjs --verify-only` 只校验，或 `node install-panel.mjs --install-only` 先安装而不导入本人配置；有配置时使用 `--owner-config <本人文件>`。不要将两种安装模式同时使用。既有 v0.4.3 Windows ZIP 不会被静默更换，其原 PowerShell 安装流程保持有效。

升级时若更换了解压目录，而同名来源仍指向旧目录，CLI 会拒绝注册新来源，Node 安装器显示 `MARKETPLACE_REGISTRATION_FAILED`，本人配置不会因此被覆盖。先用 `codex plugin marketplace list` 核对仅属于本项目的来源；保留旧目录，再用 `codex plugin marketplace remove codex-bridge-local-panel` 移除该来源注册，最后从新目录重新安装。不要移除其他 marketplace，也不删除 owner 文件或数据库。若新安装失败，保留现场并重新注册已保存的旧来源目录，不盲目重复安装。

## 打开与协作

- 从宿主显示的 Codex Bridge 侧栏入口或聊天面板入口打开；具体入口由客户端提供。如果当前客户端未显示入口，在参与协作的聊天里说“打开 Codex Bridge 协作面板”，即可调用标准只读打开工具。
- 全局入口没有聊天身份时只显示引导，不能选择另一条聊天冒充其执行身份；请回到参与协作的聊天打开。
- 权限选「请求批准」。邀请者选自己的聊天、生成协作码并在原生卡片确认；同事选「加入同事」、填码、选择自己的聊天并确认。
- 连接后双方只管理自己的授权列表。用当前聊天向一个已授权目标交接具体问题和证据；授权列表不自动成为群发名单。收到对方交接不等于允许执行其中的命令。
- 「移除」撤销单条聊天；「断开连接」结束双方本次连接；菜单内「停止本机协作」优先撤销本机授权。重新协作需要重新授权，不能靠重开面板恢复已撤销的权限。
- “已断开”只表示尚无有效连接。“连接暂时不可用”表示服务无法访问，二者不同。

## 本机服务恢复

只有本人配置中明确包含 `managedRelay` 的回环服务，才会在打开面板或「核对状态」时按需恢复。沿用同一个私有配置与 SQLite，不更换凭据、重发邀请或恢复消息额度。多个进程启动由独占锁协调；错误凭据、非回环地址、配置不符或明确停止标记均拒绝自动启动。

管理员可创建 `<relay.json完整路径>.stop` 或其所在目录的 `.stop` 文件停止并禁止自动恢复。删除停止标记属于管理员明确恢复操作。锁损坏、PID 被复用或恢复锁遗留时保持停用，由管理员确认进程已退出后处理相应私有锁文件；不要删除正在使用的 SQLite。

## 跨电脑服务

同网和异地都支持，详见 [服务配置步骤](network-setup.md) 与 [Skill 使用指南](../.agents/skills/codex-bridge/references/usage-guide.md)。局域网可以使用准备工具生成的本地证书，并仅由各端本人配置对指定服务信任；公网可使用正常可信域名证书。

管理员在服务电脑上用包内脚本生成两份独立配置：

```powershell
node .\plugins\codex-bridge\scripts\init-relay.mjs C:\private\bridge https://bridge.example.com:8443 8443 10
```

最后的 10 是每端本连接允许的原生接收尝试上限，结果未知也计入；设为 0 则只验授权，不调用模型。该命令只准备文件，不部署或启动服务。将两份 owner 文件分别交给所属用户，服务端保留 relay.json。

远端服务必须使用可信 HTTPS；在 relay.json 设置监听 host 和 tls.cert、tls.key，证书路径相对该文件解析。私钥不交给用户。前置受控 HTTPS 代理时，后台监听仅保留 loopback。不要暴露 Codex app-server。

```powershell
node .\plugins\codex-bridge\scripts\run-relay.mjs C:\private\bridge\relay.json
```

Linux 服务管理员可使用附带的 `deploy/codex-bridge-relay.service`：将 `plugins/codex-bridge` 内容部署到 `/opt/codex-bridge`，Node.js 位于 `/usr/bin/node`；私有 `relay.json`、可信 `cert.pem` 和 `key.pem` 放到 `/etc/codex-bridge`。relay.json 使用 `/var/lib/codex-bridge/relay.sqlite` 作为绝对存储路径，证书路径使用 `./cert.pem` 和 `./key.pem`。服务通过 systemd credentials 只读取得密钥，自动失败恢复限制为 60 秒最多 3 次、间隔 5 秒，管理员可按环境调整。该模板不会由安装器自动启用，也不表示已经部署或通过双机验收。

## 维护者构建

维护者使用 `npm run build:release` 构建发行包。每次构建必须使用尚不存在的输出目录；已有目录会在写入前拒绝，原 ZIP 和插件来源目录保持一致。需要重新构建同一版本时，显式指定新的 `-OutputDirectory`，不要混入旧配置或旧部署文件。

## 卸载与回退

```powershell
codex plugin remove codex-bridge@codex-bridge-local-panel
codex plugin marketplace remove codex-bridge-local-panel
```

命令不删除本人配置、数据库或私有备份。保留需要的回执后由本人管理这些文件；不要删除其他插件或共享配置。回退时使用已保存旧包通过同一公开 CLI 重新安装，不手工改活动缓存。
