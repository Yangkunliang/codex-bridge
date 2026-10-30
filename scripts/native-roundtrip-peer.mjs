import { readFile, open, writeFile } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { RelayClient } from '../src/relay-client.mjs';
import { LocalAuthority } from '../src/local-authority.mjs';

// Invoked only by the actual B Codex after it receives and verifies a newly
// authorized test. A peer message alone is not permission to run this helper.
const cache=fileURLToPath(new URL('../.cache/',import.meta.url)),path=resolve(process.argv[2]||''),inside=relative(cache,path);
if(!inside||inside.startsWith('..')||isAbsolute(inside))throw new Error('TEST_FILE_OUTSIDE_WORKSPACE_CACHE');
const config=z.object({source:z.string().uuid(),target:z.string().uuid(),relayUrl:z.string().url(),ownerToken:z.string().min(43),authorityPath:z.string(),outgoingId:z.string().uuid(),replyId:z.string().uuid(),issue:z.string()}).strict().parse(JSON.parse(await readFile(path,'utf8')));
if(process.env.CODEX_THREAD_ID!==config.source||config.source===config.target)throw new Error('ACTUAL_B_EXECUTOR_REQUIRED');
if(resolve(config.authorityPath)!==join(dirname(path),'b.sqlite'))throw new Error('INVALID_LOCAL_AUTHORITY');
const endpoint=new URL(config.relayUrl);if(endpoint.protocol!=='http:'||endpoint.hostname!=='127.0.0.1')throw new Error('LOCAL_TEST_ONLY');
const authority=new LocalAuthority(config.authorityPath),relay=new RelayClient({url:config.relayUrl,token:config.ownerToken,requestTimeoutMs:20000});
try{
  const current=await relay.state(),connection=current.connection;
  if(!authority.valid(connection?.id,config.source)||!connection?.peer.some(s=>s.id===config.target))throw new Error('TEST_AUTHORITY_REVOKED');
  const handle=await open(join(dirname(path),'peer-attempt-reserved'),'wx',0o600);await handle.sync();await handle.close();
  const received=await relay.acknowledge(config.outgoingId,config.source);
  const sent=await relay.send({id:config.replyId,issue:config.issue,source:config.source,target:config.target,replyTo:config.outgoingId,question:'BRIDGE-B-ACK：B Codex 已实际收到 A 的专用测试消息，已确认原消息。只回传这一条新接收事实；请确认收到后结束测试，不再回复。',facts:['本条回程由实际 B 聊天的执行上下文提交，非 A 端测试程序代发。'],evidence:['助手程序已核对继承的执行聊天身份与 B 的本机有效授权。'],pending:[]});
  await writeFile(join(dirname(path),'peer-report.json'),JSON.stringify({received,sent,actualBExecutorVerified:true},null,2));console.log(JSON.stringify({received,sent,actualBExecutorVerified:true}));
}finally{await relay.close();authority.close();}
