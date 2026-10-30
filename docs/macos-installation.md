# macOS 安装与现场核对（预览）

已提供不依赖 PowerShell 的 Node 安装入口，插件内包含 codex-bridge Skill。当前维护机是 Windows：安装器、打包和隔离 CLI 检查可以在这里验证，Mac 客户端的面板、本人确认及会话收发仍需在 Mac 上核对，不能将这些本地检查当作 Mac 已通过。

## 准备

- 使用有权访问 [私有仓库](https://github.com/Yangkunliang/codex-bridge) 的 GitHub 账号。
- 本机具有 Codex 桌面客户端、Codex CLI，以及可在 PATH 中找到的 Node.js 22.13 或以上版本，推荐 24。
- 使用仓库 `main` 分支。既有 `v0.4.3` 标签和 Windows ZIP 不包含本次新增的 Node 安装器。
- 不在 Mac 执行 `.ps1` 文件，不复制 Windows 的用户目录、owner 配置或聊天身份。

## 安装

在合适的固定目录克隆仓库；已有目录先检查当前 Git 状态，不覆盖已有文件。以下示例目录不存在时执行：

```bash
git clone https://github.com/Yangkunliang/codex-bridge.git "$HOME/Developer/codex-bridge"
cd "$HOME/Developer/codex-bridge"
npm ci
node scripts/package-panel.mjs --output .cache/macos-marketplace
node scripts/install-panel.mjs --bundle .cache/macos-marketplace --verify-only
node scripts/install-panel.mjs --bundle .cache/macos-marketplace --install-only
```

构建使用新的输出目录；若此前已使用 `.cache/macos-marketplace`，选择另一个新目录，并在后续命令中使用同一目录。不把新构建混入其他安装来源。安装器逐一核对插件文件，拒绝损坏文件、额外文件、路径越界和 payload 内的符号链接。npm 在 `.bin` 中生成的命令行链接不属于插件运行依赖，构建时不分发它们。

`--install-only` 仅注册本地 marketplace 并安装插件，不新建、导入或替换本人协作配置。它不建立连接，不启动模型、不重启客户端。保留整个来源目录，插件内的 Skill 无需另装一份。

如果已经取得属于这台 Mac 的 owner 配置，可用以下命令安装并导入配置，文件路径需换为本人的实际路径：

```bash
node scripts/install-panel.mjs --bundle .cache/macos-marketplace --owner-config "/private/path/my-owner.json"
```

已有配置默认拒绝覆盖。本人明确更换时可加 `--replace-owner-config`，原配置会备份。先确认 Node 和 Codex CLI 可用，再导入本人配置；失败时不自动重试或替换凭据。需要指定已有官方 Codex CLI 的 JavaScript 入口时，可使用 `--cli-entry <绝对路径>`；不下载或猜测其他可执行文件。

## Mac 客户端现场核对

本地来源注册沿用 [官方插件安装方式](https://developers.openai.com/plugins/build/plugins)。在其他任务结束后重开桌面客户端，在参与测试的聊天中打开 Codex Bridge；不要自动退出用户正在工作的客户端。

1. 核对安装版本、启用状态及内置 Skill 文件。
2. 从真实聊天调用只读 `bridge_runtime_status`，再调用 `bridge_panel_open`。报告是否接通桌面、执行聊天上下文和协作服务，且不输出配置内容或授权码。
3. 暂无 owner 配置时，服务未配置是预期结果；它不等同于 Skill 或插件没有安装。
4. 普通终端启动的独立探测进程不一定有真实宿主上下文，不能用其结果直接判定 Mac 插件不兼容。
5. 若桌面适配未接通，只读核对已安装官方 `codex-app-tools` 的版本及宿主是否提供执行上下文。0.4.4 兼容 26.1021.31345、0.1.6、0.1.5；当前版本的真实只读接口验证来自 Windows，Mac 接口仍需现场核对。遇到不同接口时报告差异，不伪造上下文、不放宽来源校验。
6. 若终端可找到 Node，而桌面启动报找不到命令，记录两者启动环境差异；不要自行修改活动插件缓存。该项仍属于 Mac 现场核对。

初次安装只做只读核验，不生成协作码、不新增聊天授权、不投递交接、不调用收费模型。Windows 与 Mac 真正连接仍需双方可访问的可信 HTTPS 服务及各自独立配置，真实双机验收另外记录。

安装后接入服务见 [同网与异地配置](network-setup.md)，正式任务及两端本人授权示例见 [Skill 使用指南](../.agents/skills/codex-bridge/references/usage-guide.md)。

## 当前验证记录

2026-10-30，Windows 维护机上的 9 项新增安装与打包检查通过；完整无人值守回归 9 个阶段通过，其中业务检查为 111/111，无跳过、无取消，真实模型调用为 0。另用新的 Node 安装器和官方 Codex CLI，在隔离 HOME 中实际验证了无配置安装、本人配置导入、默认拒绝覆盖、显式替换前备份、插件启用、资源加载及 global/thread 入口声明。

上述验证使用 `win32` 环境，不冒充 Mac 现场。Mac 上的桌面工具版本、宿主上下文、Node 启动环境、面板、本人确认，以及 Windows↔Mac 实际往返仍待验收。`npm run test:acceptance` 当前包含 Windows 专用发行阶段，不能直接把它在 Mac 上的前置条件拒绝解释为插件不可安装；Mac 可先运行 `node --test tests/portable-installer.test.mjs tests/setup-owner.test.mjs`，再按上节做真实宿主只读核对。

## 可直接交给 Mac 上 Codex 的安装指令

```text
这台电脑是 macOS。请从私有仓库 https://github.com/Yangkunliang/codex-bridge 的 main 分支，按 docs/macos-installation.md 安装 Codex Bridge，包含内置 Skill 和面板插件。

使用已有 GitHub 登录，先检查 Node.js >=22.13 和 Codex CLI。不要执行 PowerShell 安装器，也不要下载 Windows ZIP。将源码放在新的固定目录，使用 npm ci 和 Node 脚本构建新的本地 marketplace，先校验完整性，再以 --install-only 安装；不要重复安装独立同名 Skill。

本次仅授权安装和只读核验，不导入或伪造协作配置，不发送消息、不生成授权码、不启动远程服务、不做收费测试，不自动关闭客户端。已有文件和配置保持原样；缺少 GitHub 登录或本机依赖时说明具体缺项。

完成后报告 Git 提交、安装版本、目录、启用状态，以及是否需要重开客户端。新版加载后，只读调用 bridge_runtime_status 和 bridge_panel_open，核对 Mac 真实宿主接口；若接口不同请报告差异，不绕过校验。区分安装完成、Mac 面板可用和双机连接可用。
```
