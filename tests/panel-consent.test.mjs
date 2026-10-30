import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { FixtureBridge } from '../src/bridge.mjs';
import { createPanelService } from '../src/panel-service.mjs';
import { createPanelServer } from '../src/panel-mcp.mjs';
import { confirmPanelAction,checkHumanConfirmation } from '../src/panel-mcp.mjs';

async function host(t,handler,capabilities={elicitation:{form:{}}}) {
  // A simulated native host and synthetic catalog, intentionally exercising
  // the non-fixture authorization gate. This is not desktop elicitation proof.
  const bridge=new FixtureBridge({a:[{id:'a1',title:'测试甲'},{id:'a2',title:'测试乙'}]});
  const service=createPanelService(bridge.forOwner('a'));
  const server=createPanelServer(service),client=new Client({name:'simulated-native-host',version:'1'},{capabilities});
  if(handler)client.setRequestHandler(ElicitRequestSchema,handler);
  const [left,right]=InMemoryTransport.createLinkedPair();await server.connect(left);await client.connect(right);
  t.after(async()=>{await client.close();await server.close();});
  const snapshot=service.snapshot();
  const input={bootId:snapshot.bootId,revision:snapshot.revision,operationId:crypto.randomUUID(),command:{action:'invite',sessions:['a1']}};
  const call=(value=input)=>client.callTool({name:'bridge_panel_action',arguments:value});
  return {service,call,input,check:()=>client.callTool({name:'bridge_confirmation_check',arguments:{}})};
}
test('MCP real-mode gate rejects unsupported and declined confirmations without a grant',async t=>{
  const unavailable=await host(t,null,{});const a=await unavailable.call();assert.equal(a._meta.errorCode,'HUMAN_CONFIRMATION_UNAVAILABLE');assert.equal(unavailable.service.snapshot().invitation,null);
  const declined=await host(t,async()=>({action:'decline'}));const b=await declined.call();assert.equal(b._meta.errorCode,'HUMAN_CONFIRMATION_NOT_GRANTED');assert.equal(declined.service.snapshot().invitation,null);
});
test('native confirmation is not replayed on an applied duplicate operation',async t=>{
  let prompts=0;const f=await host(t,async()=>{prompts++;return {action:'accept',content:{confirm:true}};});
  const first=await f.call(),again=await f.call();assert.equal(prompts,1);assert.equal(first._meta.panel.invitation.code,again._meta.panel.invitation.code);
  const conflict=await f.call({...f.input,command:{action:'invite',sessions:['a2']}});assert.equal(conflict._meta.errorCode,'ID_CONFLICT');assert.equal(prompts,1);
});
test('state changes during a native human confirmation invalidate the old action',async t=>{
  let answer,opened;const visible=new Promise(r=>opened=r);
  const f=await host(t,async()=>{opened();return new Promise(r=>answer=r);});
  const pending=f.call();await visible;
  const s=f.service.snapshot();f.service.mutate({bootId:s.bootId,revision:s.revision,operationId:crypto.randomUUID(),command:{action:'invite',sessions:['a2']}});
  answer({action:'accept',content:{confirm:true}});
  const result=await pending;assert.equal(result._meta.errorCode,'STALE_STATE');assert.deepEqual(f.service.snapshot().invitation.sessions,['a2']);
});

test('zero-delivery panel acceptance still requires exact native human consent',async()=>{
  const snapshot={fixture:false,available:true,catalog:[{id:'a1',title:'测试甲'}],deliveryLimit:0};let requested;
  const server={getClientCapabilities:()=>({elicitation:{form:{}}}),elicitInput:async input=>{requested=input;return {action:'decline'};}};
  await assert.rejects(confirmPanelAction(server,{command:{action:'invite',sessions:['a1']}},snapshot),/HUMAN_CONFIRMATION_NOT_GRANTED/);
  assert.ok(requested.message.includes('测试甲 [a1]'));assert.ok(requested.message.includes('不发送消息或启动模型'));
});

test('diagnostic confirmation never creates a grant, including accepted, canceled and automatically reviewed answers',async t=>{
  for(const [answer,status] of [[{action:'accept',content:{confirm:true}},'confirmed'],[{action:'decline'},'not_granted'],[{action:'cancel'},'cancelled'],[{action:'accept'},'incomplete'],[{action:'accept',content:{confirm:true},_meta:{approvals_reviewer:'auto_review'}},'auto_review']]){
    let prompts=0;const f=await host(t,async()=>{prompts++;return answer;});const before=f.service.snapshot(),result=await f.check();
    assert.equal(prompts,1);assert.equal(result.structuredContent.status,status);assert.deepEqual(f.service.snapshot(),before);
    assert.equal(JSON.stringify(result).includes('a1'),false);assert.equal(JSON.stringify(result).includes('测试甲'),false);
  }
});

test('decline without decision provenance is not attributed to the user and cannot change a grant',async t=>{
  const f=await host(t,async()=>({action:'decline'})),before=f.service.snapshot();const result=await f.call();
  assert.equal(result._meta.errorCode,'HUMAN_CONFIRMATION_NOT_GRANTED');assert.match(result.content[0].text,/权限选项/);assert.equal(result.content[0].text.includes('你没有'),false);assert.deepEqual(f.service.snapshot(),before);
});

test('automatic review cannot substitute for a human grant',async t=>{
  const f=await host(t,async()=>({action:'accept',content:{confirm:true},_meta:{approvals_reviewer:'auto_review'}}));
  const result=await f.call();assert.equal(result._meta.errorCode,'HUMAN_CONFIRMATION_AUTO_REVIEW');assert.equal(f.service.snapshot().invitation,null);
});

test('window diagnostic requires a nonempty unchecked form and returns no raw host metadata',async()=>{
  let requested;const server={getClientCapabilities:()=>({elicitation:{form:{}}}),elicitInput:async input=>{requested=input;return {action:'decline',_meta:{secret:'hidden',message:'not a known review message'},content:{secret:'hidden'}};}};
  const result=await checkHumanConfirmation(server,'diagnostic');assert.equal(result.status,'not_granted');assert.deepEqual(requested.requestedSchema.required,['confirm']);assert.equal(requested.requestedSchema.properties.confirm.default,false);assert.equal(JSON.stringify(result).includes('hidden'),false);
  assert.equal((await checkHumanConfirmation({...server,elicitInput:async()=>{throw Error('private detail');}},'diagnostic')).status,'unavailable');
});
