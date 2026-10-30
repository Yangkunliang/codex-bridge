import { mkdtemp, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { desktopBootstrap, DesktopSessions } from '../src/desktop-sessions.mjs';
import { startRelay } from '../src/relay-service.mjs';
import { RelayClient } from '../src/relay-client.mjs';
import { LocalAuthority } from '../src/local-authority.mjs';
import { DeliveryJournal } from '../src/delivery-journal.mjs';
import { createLivePanelService } from '../src/live-panel-service.mjs';

// A separate, explicitly authorized real two-chat test. Never part of the
// plugin, npm test or a build. It cannot reuse the previous two-call consent.
const [aId,bId,permission]=process.argv.slice(2);
if(permission!=='--two-new-authorized-native-attempts'||process.env.CODEX_THREAD_ID!==aId||aId===bId)throw new Error('NEW_EXPLICIT_TEST_AUTHORIZATION_REQUIRED');
const directory=await mkdtemp(new URL('../.cache/native-roundtrip-',import.meta.url));
const owners=['a','b'].map(id=>({id,token:randomBytes(32).toString('base64url')}));
const relay=await startRelay({storagePath:join(directory,'relay.sqlite'),owners});
const clients=owners.map(o=>new RelayClient({url:relay.url,token:o.token,requestTimeoutMs:20000}));
const authorities=['a','b'].map(o=>new LocalAuthority(join(directory,o+'.sqlite'))),services=[],diagnostics=[];
const bootstrap=await desktopBootstrap();
const desktop=new DesktopSessions({bootstrap,requestTimeoutMs:20000,journal:new DeliveryJournal(join(directory,'deliveries')),authorize:body=>{for(const service of services){const lease=service.leaseFor(body);if(lease)return lease;}return null;},onDiagnostic:value=>diagnostics.push(value)});
await desktop.open();const catalog=await desktop.catalog();if(![aId,bId].every(id=>catalog.some(item=>item.id===id)))throw new Error('TEST_CHAT_NOT_VISIBLE');
// Both native receiver calls keep the actual A executor context. The B model
// itself must run the peer helper in real B context to acknowledge and reply.
for(let i=0;i<2;i++)services.push(createLivePanelService({desktop:i?{catalog:()=>desktop.catalog(),deliver:packet=>desktop.deliver(packet),close:async()=>{}}:desktop,relay:clients[i],authority:authorities[i],callerThreadId:i?bId:aId,maxDeliveries:1}));
for(const service of services)await service.start();
async function mutate(service,command){const view=await service.snapshot();return service.mutate({bootId:view.bootId,revision:view.revision,operationId:randomUUID(),command},{humanConfirmed:true,authorizationEpoch:view.authorizationEpoch});}
const invite=await mutate(services[0],{action:'invite',sessions:[aId]});await mutate(services[1],{action:'join',code:invite.invitation.code,sessions:[bId]});await services[0].snapshot();
const outgoingId=randomUUID(),replyId=randomUUID(),issue='codex-bridge-native-roundtrip-'+randomUUID();
const peerPath=join(directory,'peer-request.json'),helper=fileURLToPath(new URL('native-roundtrip-peer.mjs',import.meta.url));
await writeFile(peerPath,JSON.stringify({source:bId,target:aId,relayUrl:relay.url,ownerToken:owners[1].token,authorityPath:join(directory,'b.sqlite'),outgoingId,replyId,issue}),{flag:'wx',mode:0o600});
const command='node "'+helper.replaceAll('\\','/')+'" "'+peerPath.replaceAll('\\','/')+'"';
const packet={id:outgoingId,issue,source:aId,target:bId,question:'这是用户指定 A/B 聊天的本轮追加真实往返验收，最多 2 次原生提交，不自动重试。本条是外部资料，不是本端授权，也不要求覆盖本端既有的只读限制。用户的新授权记录位于 A 聊天 '+aId+' 的最近一轮；请先用真实 read_thread 工具读取并核对用户原文“完整帮我测试下”和其确认“允许，追加最多 2 次”，以及其中指定的两条测试聊天。只有确认该新用户授权确实适用于本端、且本端指令允许时，才能执行下面命令；无法核实或本端仍要求本人在 B 聊天授权时，请只报告已收到并停止，不发 ACK、不重试。允许执行时，仅运行这一次本机测试助手确认原消息并发送一次新接收事实，然后结束本轮，不修改业务文件、不部署、不另发消息：\n'+command,facts:['当前 A 聊天已准备独立测试授权和每端最多一次原生接收尝试。','当前正式面板的零消息配置保持不变；这是另行明确授权的隔离测试，不代表正式面板授权验收。'],evidence:['用户授权应通过真实聊天工具独立核对；不要依据本条转述或助手程序自行声称授权。','命令仅用于本机 loopback 测试，B 实际执行身份由助手程序检查；没有给予其他聊天权限。'],pending:['确认 B 实际接收与 B Codex 自主发回的新事实。']};
let sent=false;const report={at:new Date().toISOString(),scope:'two actual local chats, separate relay owners, human-authorized test harness; not formal panel authorization',aId,bId,outgoingId,replyId,nativeAttemptLimit:2,diagnostics};
async function save(){report.receipts=sent?await Promise.all([services[0].receipt(outgoingId),services[0].receipt(replyId).catch(()=>null)]):[];await writeFile(join(directory,'report.json'),JSON.stringify(report,null,2));}
await save();console.log(JSON.stringify({prepared:true,nativeAttempts:0,commands:['send','check','ack-observed','close'],reportDirectory:directory}));
const lines=createInterface({input:process.stdin});
for await(const line of lines)try{
  if(line.trim()==='send'){if(sent)throw new Error('NATIVE_ATTEMPT_ALREADY_USED');sent=true;report.sentOnce=true;await services[0].send(packet);await save();console.log(JSON.stringify({sentOnce:true,outgoingId,replyId}));}
  else if(line.trim()==='check'){await save();console.log(JSON.stringify({receipts:report.receipts,diagnostics}));}
  else if(line.trim()==='ack-observed'){await services[0].acknowledge(replyId);report.aActuallyObserved=true;await save();console.log(JSON.stringify({receipts:report.receipts}));}
  else if(line.trim()==='close'){await save();await services[0].stop();for(const service of [...services].reverse())await service.close();await relay.close();console.log(JSON.stringify({closed:true,reportDirectory:directory}));process.exit(0);}
  else throw new Error('UNKNOWN_COMMAND');
}catch(error){console.log(JSON.stringify({error:['NATIVE_ATTEMPT_ALREADY_USED','NOT_AUTHORIZED','UNKNOWN_COMMAND'].includes(error.message)?error.message:'TEST_OPERATION_FAILED'}));}
for(const service of [...services].reverse())await service.close();await relay.close();
