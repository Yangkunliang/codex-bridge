import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeliveryJournal } from '../src/delivery-journal.mjs';
import { CodexSessions } from '../src/codex-sessions.mjs';
import { confirmPanelAction } from '../src/panel-mcp.mjs';

const packet = () => ({id:crypto.randomUUID(),issue:'native-test',source:crypto.randomUUID(),target:crypto.randomUUID(),question:'核对指定问题',facts:[],evidence:[],pending:[]});
const lease = () => ({scope:'owner-a/connection-b/grant-v1',valid:()=>true,signal:new AbortController().signal});
async function setup(t,handler,authorize=lease) {
  const directory=await mkdtemp(join(tmpdir(),'bridge-native-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const calls=[],journal=new DeliveryJournal(directory);
  const rpc={request:async(method,params)=>{
    calls.push({method,params});
    if(handler) return handler(method,params);
    if(method==='thread/read') return {thread:{id:params.threadId,status:{type:'idle'}}};
    if(method==='thread/queue/list') return {data:[]};
    if(method==='turn/start') return {turn:{id:'native-turn'}};
    throw new Error('UNEXPECTED_METHOD');
  }};
  return {directory,journal,calls,adapter:new CodexSessions({rpc,journal,authorize})};
}
test('native adapter requires an owner-bound grant before any native access',async t=>{
  const f=await setup(t,null,()=>null);
  await assert.rejects(f.adapter.deliver(packet()),/NOT_AUTHORIZED/);assert.equal(f.calls.length,0);
});
test('metadata catalog omits preview, paths and history, follows cursors',async t=>{
  const a=crypto.randomUUID(),b=crypto.randomUUID();
  const f=await setup(t,async(method,params)=>{
    assert.equal(method,'thread/list');assert.equal(params.useStateDbOnly,true);
    return {data:params.cursor?[{id:b,name:'乙'}]:[{id:a,name:'甲',preview:'PRIVATE',path:'PRIVATE',turns:['PRIVATE']}],nextCursor:params.cursor?null:'page2'};
  });
  assert.deepEqual(await f.adapter.catalog(),[{id:a,title:'甲'},{id:b,title:'乙'}]);assert.equal(f.calls.length,2);
});
test('native send uses one message identity and no configuration or permissions override',async t=>{
  const f=await setup(t),body=packet();
  assert.deepEqual(await f.adapter.deliver(body),{id:body.id,state:'accepted',turnId:'native-turn'});
  const call=f.calls.find(c=>c.method==='turn/start');
  assert.deepEqual(Object.keys(call.params).sort(),['clientUserMessageId','input','threadId']);
  assert.equal(call.params.threadId,body.target);assert.equal(call.params.clientUserMessageId,body.id);
  const restarted=new CodexSessions({rpc:{request:()=>assert.fail('must not resend')},journal:new DeliveryJournal(f.directory),authorize:lease});
  assert.equal((await restarted.deliver(body)).state,'accepted');
  await assert.rejects(restarted.deliver({...body,question:'changed'}),/ID_CONFLICT/);
});
test('native response loss is unknown across restart and is never retried',async t=>{
  const f=await setup(t,async(method,p)=>{
    if(method==='thread/read')return {thread:{id:p.threadId,status:{type:'idle'}}};
    if(method==='thread/queue/list')return {data:[]};
    throw new Error('lost response after write');
  }),body=packet();
  assert.equal((await f.adapter.deliver(body)).state,'unknown');
  assert.equal((await f.adapter.deliver(body)).state,'unknown');assert.equal(f.calls.filter(c=>c.method==='turn/start').length,1);
});
test('unloaded and active targets never trigger resume, queue or a model turn',async t=>{
  for(const type of ['notLoaded','active']) {
    const f=await setup(t,async(method,p)=>({thread:{id:p.threadId,status:{type}}}));
    assert.equal((await f.adapter.deliver(packet())).state,'blocked');assert.deepEqual(f.calls.map(c=>c.method),['thread/read']);
  }
});
test('pending native user input is preserved and blocks bridge dispatch',async t=>{
  const f=await setup(t,async(method,p)=>method==='thread/read'?{thread:{id:p.threadId,status:{type:'idle'}}}:{data:[{id:'human-input'}]});
  assert.equal((await f.adapter.deliver(packet())).state,'blocked');
  assert.deepEqual(f.calls.map(c=>c.method),['thread/read','thread/queue/list']);
});
test('revocation while checking native state prevents a model turn',async t=>{
  let authorized=true;
  const f=await setup(t,async(method,p)=>{
    if(method==='thread/read') return {thread:{id:p.threadId,status:{type:'idle'}}};
    authorized=false;return {data:[]};
  },()=>({scope:'owner/grant',valid:()=>authorized,signal:new AbortController().signal}));
  assert.equal((await f.adapter.deliver(packet())).state,'cancelled');assert.equal(f.calls.some(c=>c.method==='turn/start'),false);
});
test('revoking an accepted dispatch interrupts only its exact native turn once',async t=>{
  const controller=new AbortController();
  const f=await setup(t,null,()=>({scope:'owner/grant',valid:()=>!controller.signal.aborted,signal:controller.signal}));
  const body=packet();assert.equal((await f.adapter.deliver(body)).state,'accepted');
  controller.abort();controller.abort();
  const interrupts=f.calls.filter(c=>c.method==='turn/interrupt');
  assert.equal(interrupts.length,1);assert.deepEqual(interrupts[0].params,{threadId:body.target,turnId:'native-turn'});
});
test('exclusive durable reservation prevents parallel and crash-recovery resends',async t=>{
  const f=await setup(t),input={id:crypto.randomUUID(),scope:'owner/grant',hash:'a'.repeat(64)};
  const claims=await Promise.all([f.journal.claim(input),new DeliveryJournal(f.directory).claim(input)]);
  assert.equal(claims.filter(c=>c.fresh).length,1);assert.equal(claims.find(c=>!c.fresh).receipt.state,'unknown');
  const recovered=await new DeliveryJournal(f.directory).claim(input);assert.equal(recovered.fresh,false);
  const corrupt={...input,id:crypto.randomUUID()};await writeFile(join(f.directory,corrupt.id+'.json'),'{partial');
  assert.equal((await f.journal.claim(corrupt)).receipt.state,'unknown');
});
test('invalid packet fields cannot route arbitrary native configuration or paths',async t=>{
  const f=await setup(t);
  for(const extra of [{owner:'other'},{model:'other'},{target:'../../file'},{permissions:'danger-full-access'}]) await assert.rejects(f.adapter.deliver({...packet(),...extra}));
  assert.equal(f.calls.length,0);
});
const realSnapshot={available:true,fixture:false,catalog:[{id:'a1',title:'本人会话'}]};
test('real grants fail closed without a native human confirmation capability',async()=>{
  await assert.rejects(confirmPanelAction({getClientCapabilities:()=>({})},{command:{action:'invite',sessions:['a1']}},realSnapshot),/HUMAN_CONFIRMATION_UNAVAILABLE/);
});
test('native acceptance must explicitly confirm exact operation and sessions',async()=>{
  let prompt;
  const server={getClientCapabilities:()=>({elicitation:{form:{}}}),elicitInput:async p=>{prompt=p;return {action:'accept',content:{confirm:true}};}};
  await confirmPanelAction(server,{command:{action:'invite',sessions:['a1']}},realSnapshot);
  assert.match(prompt.message,/邀请协作/);assert.match(prompt.message,/本人会话 \[a1\]/);assert.equal(prompt.requestedSchema.properties.confirm.default,false);
  for(const [answer,code] of [[{action:'decline'},'NOT_GRANTED'],[{action:'accept',content:{confirm:'true'}},'INCOMPLETE'],[{action:'accept',content:{confirm:false}},'INCOMPLETE']]) {
    await assert.rejects(confirmPanelAction({...server,elicitInput:async()=>answer},{command:{action:'invite',sessions:['a1']}},realSnapshot),new RegExp('HUMAN_CONFIRMATION_'+code));
  }
});
