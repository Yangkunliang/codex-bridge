# 同网与异地协作服务配置

Windows 与 macOS 均连接同一个 HTTPS 协作服务，各端使用自己的 owner 文件；邀请和加入流程不因两台电脑是否同网而改变。本说明对应 0.4.4，代码和证书检查通过不等于真实 Windows↔Mac 或公网验收已通过。

## 选择接入方式

| 当前网络 | 协作服务放在哪里 | 两端使用的地址 |
| --- | --- | --- |
| 同一局域网 | 一台保持运行、另一端可以访问的服务机 | HTTPS 局域网 IP 或可解析主机名 |
| 同网或异地 | 双方均可访问的服务器 | HTTPS 公网域名，或受控网络中双方可达的 HTTPS 地址 |

两台电脑无需互相开放 Codex 接口，均主动连接协作服务。仅有一个局域网 IP 不会自动变成异地可访问地址；异地需管理员提供服务、DNS/路由及证书。更换网络导致原地址不可达时，先核对原消息状态，不自动改地址、换凭据或重发消息。

## 局域网直连

维护服务机需要 Node.js >=22.13 和已有 OpenSSL。下面命令在源码仓库根目录执行；从发行包运行时先进入 `plugins/codex-bridge`，并将输出目录改为插件目录之外的私有绝对路径。将地址、路径和端口换成实际值；私有输出目录必须是新的目录。最后的 `0` 表示仅验连接与授权，不允许原生模型接收尝试。

```text
node scripts/init-lan-relay.mjs ".cache/lan-connection" "<服务机实际局域网IP或主机名>" 8443 0 --openssl "<已有OpenSSL可执行文件路径>"
node scripts/run-relay.mjs ".cache/lan-connection/relay.json"
```

第一个命令只准备文件，不启动服务。它为指定地址生成默认 30 天的本地证书，检查证书与地址、私钥匹配，并创建双方独立配置；可用 `--days` 指定 1–365 天。第二个命令才启动服务。监听地址和防火墙策略应由服务机管理员确认；脚本不会修改防火墙、路由器或系统证书信任。

生成的文件分工如下：

| 文件 | 交给谁 |
| --- | --- |
| `relay.json`、`server-key.pem`、`server-cert.pem`、之后产生的数据库 | 仅留在服务机 |
| `owner-a.json` 和 `relay-ca.pem` | A 用户，放在同一个固定私有目录 |
| `owner-b.json` 和 `relay-ca.pem` | B 用户，放在同一个固定私有目录 |

`relay-ca.pem` 是公开证书，不包含私钥。管理员应通过受信渠道交付并核对生成命令输出的证书 SHA-256；不能从不明来源接受新的信任证书。客户端只在该 owner 配置的协作服务请求中使用这份证书，仍检查有效期和 IP/主机名，不修改系统信任，也不设置 `NODE_TLS_REJECT_UNAUTHORIZED=0`。相关底层行为见 [Node HTTPS](https://nodejs.org/api/https.html) 和 [X509 主机及私钥检查](https://nodejs.org/docs/latest-v22.x/api/crypto.html#class-x509certificate)。

文件交付通过本人认可的私密方式完成，不上传 Git、Issues 或聊天正文。服务私钥和包含双方凭据的 `relay.json` 不交给客户端。IP、主机名或证书变更需管理员重新准备并明确交付配置，不能通过关闭证书检查恢复连接。

## 公网或受控异地网络

使用双方可访问的 HTTPS 地址和该地址有效、受信的证书。直接由 Node 提供 TLS 时：

```text
node scripts/init-relay.mjs ".cache/internet-connection" "https://bridge.example.com:8443" 8443 0 --host "0.0.0.0" --tls-cert "<服务器证书路径>" --tls-key "<服务器私钥路径>"
node scripts/run-relay.mjs ".cache/internet-connection/relay.json"
```

`bridge.example.com` 是示例，必须替换。公开 CA 证书通常无需客户端额外信任文件；使用双方明确认可的私有 CA 时可加 `--client-ca <公开证书路径>`，与局域网相同地分别交付各端配置和 `relay-ca.pem`。脚本拒绝没有 TLS 的非回环监听，也会在写入凭据前校验证书的地址和私钥。

已有受控 HTTPS 代理时，可让 Node 后端只监听 loopback，省略 `--host`、`--tls-cert`、`--tls-key`，并将最终 HTTPS 地址写入配置；代理负责 TLS。代理需保留 Authorization、支持 SSE 持续连接、关闭事件流缓冲，并按任务需要配置空闲超时。不要直接将无 TLS 后端暴露给网络。Linux 长期运行可参考 `deploy/codex-bridge-relay.service`；模板不会自动安装或启用。

## 两端导入本人配置

先升级为通用 0.4.4 包或从 `main` 构建；Mac 见 [安装说明](macos-installation.md)，Windows 见 [安装与分发](distribution.md)。旧 Windows 本机验收专用包绑定了零消息测试配置，不能直接用来完成跨电脑正式连接。

在各端仓库目录，用自己取得的文件导入；A 仅使用 `owner-a.json`，B 仅使用 `owner-b.json`：

```text
node scripts/setup-owner.mjs "<本人owner文件的实际路径>"
```

已有本人配置默认拒绝覆盖。明确更换时加 `--replace`，原文件会备份。也可在 Node 安装器中使用 `--owner-config <本人文件>`。证书的相对路径按该 owner 文件所在目录解析，并在导入时转换为这台电脑的绝对路径；因此 Mac 不会继承 Windows 盘符。证书文件需保留在固定目录。不要复制另一端的用户配置目录或聊天身份。

两端在合适时机重开客户端后，从真实参与聊天只读调用 `bridge_runtime_status`。桌面接入、执行上下文和服务可用都正常后，才进行本人邀请和加入；安装状态、连通状态、有效授权和消息送达分别核对。

## 进入正式任务

面板选择本人的任务会话，邀请方生成一次性协作码；另一端输入码、选择自己的会话并在原生卡片确认。两端均显示已连接，并各自看到正确的本人及对方授权列表。

随后由两端用户分别说明本机可执行的任务、项目范围和交接额度。若之前使用 `maxDeliveries=0`，管理员按两端用户各自明确批准的上限修改各自文件后重新导入并重开；保留原 owner、服务和持久状态，不重置已用次数。没有额度授权时只验连接，不代发测试消息。

详尽使用流程、授权示例和常见问题见 [Skill 使用指南](../.agents/skills/codex-bridge/references/usage-guide.md)。同网实机、异地实机和模拟 HTTPS 的验证结论分别记录。
