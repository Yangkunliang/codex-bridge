import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { desktopBootstrap, DesktopSessions } from '../src/desktop-sessions.mjs';
import { startRelay } from '../src/relay-service.mjs';
import { RelayClient } from '../src/relay-client.mjs';
import { LocalAuthority } from '../src/local-authority.mjs';
import { DeliveryJournal } from '../src/delivery-journal.mjs';
import { createLivePanelService } from '../src/live-panel-service.mjs';

// Explicitly invoked acceptance harness, never loaded by the plugin. Its source
// packet represents the human-authorized test fixture, not a B model response.
// No model is started until the operator types "send"; exactly one attempt.
const [source,target,consent]=process.argv.slice(2);
if(consent!=='--one-authorized-native-attempt'||process.env.CODEX_THREAD_ID!==target)throw new Error('EXPLICIT_TEST_CONTEXT_REQUIRED');
const bootstrap=await desktopBootstrap(),directory=await mkdtemp(new URL('../.cache/native-local-',import.meta.url));
const diagnostics=[],owners=['a','b'].map(id=>({id,token:randomBytes(32).toString('base64url')}));
const relay=await startRelay({storagePath:join(directory,'relay.sqlite'),owners});
const netA=new RelayClient({url:relay.url,token:owners[0].token,requestTimeoutMs:20000});
const netB=new RelayClient({url:relay.url,token:owners[1].token,requestTimeoutMs:20000});
const authorityA=new LocalAuthority(join(directory,'a.sqlite')),authorityB=new LocalAuthority(join(directory,'b.sqlite'));
let a,b,body,sent=false;
const desktop=new DesktopSessions({bootstrap,requestTimeoutMs:20000,journal:new DeliveryJournal(join(directory,'deliveries')),authorize:packet=>a?.leaseFor(packet)||null,onDiagnostic:value=>diagnostics.push(value)});
await desktop.open();
const catalog=await desktop.catalog();
if(![source,target].every(id=>catalog.some(item=>item.id===id)))throw new Error('TEST_CHAT_NOT_VISIBLE');
a=createLivePanelService({desktop,relay:netA,authority:authorityA,callerThreadId:target,maxDeliveries:1});
b=createLivePanelService({desktop:{catalog:()=>desktop.catalog(),deliver:async()=>{throw new Error('REVERSE_DIRECTION_NOT_AUTHORIZED');},close:async()=>{}},relay:netB,authority:authorityB,callerThreadId:source,maxDeliveries:1});
await a.start();await b.start();
async function mutate(service,command){const s=await service.snapshot();return service.mutate({bootId:s.bootId,revision:s.revision,operationId:randomUUID(),command},{humanConfirmed:true,authorizationEpoch:s.authorizationEpoch});}
const invite=await mutate(a,{action:'invite',sessions:[target]});
await mutate(b,{action:'join',code:invite.invitation.code,sessions:[source]});
await a.snapshot();
const report={date:new Date().toISOString(),scope:'single-computer native recipient, human-authorized harness source',source,target,nativeAttemptLimit:1,nativeAttempts:0,receipt:null,diagnostics};
async function persist(){await writeFile(join(directory,'report.json'),JSON.stringify(report,null,2));}
await persist();
console.log(JSON.stringify({prepared:true,selectedChatsFound:true,nativeAttempts:0,commands:['send','check','ack-observed','close'],reportDirectory:directory}));
const lines=createInterface({input:process.stdin});
for await(const line of lines){
  try{
    switch(line.trim()){
      case 'send':{
        if(sent)throw new Error('NATIVE_ATTEMPT_ALREADY_USED');sent=true;report.nativeAttempts=1;await persist();
        body={id:randomUUID(),issue:'codex-bridge-local-native-acceptance',source,target,question:'BRIDGE-A-ACK：这是用户已批准的一次 B → A 接收验收，来源包由本机测试程序构造。请只确认实际收到本条，不执行命令、不更改当前开发任务、不另发交接、不启动其他聊天。',facts:['最多一次原生发送，不自动重试。'],evidence:['本机测试程序已分别保存两端所选聊天授权，非 B 端模型回复。'],pending:[]};
        report.messageId=body.id;await persist();report.receipt=await b.send(body);await persist();
        console.log(JSON.stringify({sentOnce:true,messageId:body.id,receipt:report.receipt}));break;
      }
      case 'check':{
        report.receipt=body?await b.receipt(body.id):null;await persist();console.log(JSON.stringify({nativeAttempts:report.nativeAttempts,messageId:body?.id,receipt:report.receipt,diagnostics}));break;
      }
      case 'ack-observed':{
        if(!body)throw new Error('NOT_SENT');report.receipt=await a.acknowledge(body.id);report.recipientObserved=true;await persist();console.log(JSON.stringify({receipt:report.receipt}));break;
      }
      case 'close':{
        if(body)report.receipt=await b.receipt(body.id);await a.stop();await persist();await b.close();await a.close();await relay.close();lines.close();console.log(JSON.stringify({closed:true,reportDirectory:directory}));process.exit(0);break;
      }
      default:throw new Error('UNKNOWN_COMMAND');
    }
  }catch(error){console.log(JSON.stringify({error:['NATIVE_ATTEMPT_ALREADY_USED','NOT_SENT','NOT_AUTHORIZED','UNKNOWN_COMMAND'].includes(error.message)?error.message:'TEST_OPERATION_FAILED'}));}
}
await b.close();await a.close();await relay.close();
