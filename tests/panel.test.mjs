import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { FixtureBridge } from '../src/bridge.mjs';
import { createPanelService } from '../src/panel-service.mjs';
import { createPanelServer, panelUri } from '../src/panel-mcp.mjs';

test('runtime diagnostics distinguish configured adapters from an available service',async()=>{
  const service={...createPanelService(),runtimeStatus:()=>({desktopConnected:true,relayConfigured:true,executorContextAvailable:true})};
  const server=createPanelServer(service),client=new Client({name:'health-check',version:'1'}),[left,right]=InMemoryTransport.createLinkedPair();
  try{await server.connect(left);await client.connect(right);const result=JSON.parse((await client.callTool({name:'bridge_runtime_status',arguments:{}})).content[0].text);assert.equal(result.relayConfigured,true);assert.equal(result.serviceAvailable,false);assert.equal(result.version,'0.4.3');assert.equal(result.connectionState,'idle');}
  finally{await client.close();await server.close();}
});

const catalogs={a:[{id:'a1',title:'我的核对'},{id:'a2',title:'我的证据'}],b:[{id:'b1',title:'对方核对'},{id:'b2',title:'对方证据'}]};
const execute=(service,command,id=crypto.randomUUID(),snapshot=service.snapshot())=>service.mutate({bootId:snapshot.bootId,revision:snapshot.revision,operationId:id,command});
function setup(){const bridge=new FixtureBridge(catalogs);return {bridge,a:createPanelService(bridge.forOwner('a'),{fixture:true}),b:createPanelService(bridge.forOwner('b'),{fixture:true})};}
function connect(){const f=setup(),invite=execute(f.a,{action:'invite',sessions:['a1']});execute(f.b,{action:'join',code:invite.invitation.code,sessions:['b1']});return f;}

test('panel bootstrap is unavailable without an explicit trusted endpoint',()=>{
  const service=createPanelService(),s=service.snapshot();assert.equal(s.available,false);assert.deepEqual(s.catalog,[]);
  assert.throws(()=>execute(service,{action:'invite',sessions:['a1']}),/ADAPTER_UNAVAILABLE/);
});
test('inviter discovers redemption and independent session changes on refresh',()=>{
  const {a,b}=connect();assert.equal(a.snapshot().connection.state,'connected');
  execute(a,{action:'add',sessions:['a2']});assert.equal(b.snapshot().connection.peer.length,2);
  execute(b,{action:'remove',session:'b1'});assert.equal(a.snapshot().connection.peer.length,0);
  execute(b,{action:'add',sessions:['b2']});assert.deepEqual(a.snapshot().connection.peer.map(s=>s.id),['b2']);
  execute(a,{action:'disconnect'});assert.equal(b.snapshot().connection.state,'disconnected');
  assert.throws(()=>execute(b,{action:'add',sessions:['b1']}),/DISCONNECTED/);
});
test('UI input cannot choose an owner, foreign session or connection',()=>{
  const {a,b}=connect();assert.throws(()=>execute(a,{action:'add',sessions:['b2']}),/NOT_OWN_SESSION/);
  assert.throws(()=>execute(a,{action:'remove',session:'b1'}),/NOT_AUTHORIZED/);
  assert.throws(()=>execute(a,{action:'add',sessions:['a2'],owner:'b'}),/INVALID_INPUT/);
  const s=a.snapshot();assert.throws(()=>a.mutate({bootId:s.bootId,revision:s.revision,operationId:crypto.randomUUID(),owner:'b',command:{action:'disconnect'}}),/INVALID_INPUT/);
  assert.equal(b.snapshot().connection.state,'connected');
});
test('duplicate operations recover their result without replacing the code; conflicts rejected',()=>{
  const {a}=setup(),id=crypto.randomUUID(),s=a.snapshot(),command={action:'invite',sessions:['a1']};
  const first=execute(a,command,id,s),again=execute(a,command,id,s);
  assert.equal(first.invitation.code,again.invitation.code);assert.equal(again.operationStatus,'applied');
  assert.throws(()=>execute(a,{action:'invite',sessions:['a2']},id),/ID_CONFLICT/);
  assert.equal(a.snapshot(crypto.randomUUID()).operationStatus,'unknown');
});
test('a stale pane cannot mutate after another pane or its peer changed the state',()=>{
  const {a,b}=connect(),old=a.snapshot();execute(b,{action:'remove',session:'b1'});
  assert.throws(()=>execute(a,{action:'disconnect'},crypto.randomUUID(),old),/STALE_STATE/);
  assert.equal(b.snapshot().connection.state,'connected');
});
test('restart rejects old operations and does not restore old authorizations',()=>{
  const {a}=setup(),s=a.snapshot(),newService=createPanelService();
  assert.throws(()=>execute(newService,{action:'invite',sessions:['a1']},crypto.randomUUID(),s),/SERVICE_RESTARTED/);
  assert.equal(newService.snapshot().connection,null);assert.equal(newService.snapshot().invitation,null);
});
test('revoked invitations cannot be consumed; invitation status is owner bound',()=>{
  const {a,b,bridge}=setup(),invite=execute(a,{action:'invite',sessions:['a1']});
  assert.throws(()=>bridge.forOwner('b').invitation(invite.invitation.code),/NOT_YOUR_INVITE/);
  execute(a,{action:'cancel'});assert.throws(()=>execute(b,{action:'join',code:invite.invitation.code,sessions:['b1']}),/CODE_REVOKED/);
  assert.equal(b.snapshot().connection,null);
});
test('panel removal uses core revocation to cancel queued messages',()=>{
  const {a,b,bridge}=connect(),id=a.snapshot().connection.id,body={id:crypto.randomUUID(),issue:'fixture',source:'a1',target:'b1',question:'核对',facts:[],evidence:[],pending:[]};
  bridge.forOwner('a').send(id,body);execute(b,{action:'remove',session:'b1'});
  assert.equal(bridge.forOwner('a').receipt(id,body.id).state,'cancelled');
  execute(b,{action:'add',sessions:['b1']});assert.equal(bridge.forOwner('b').inbox(id,'b1').length,0);
});
test('MCP panel keeps invitation and session data in component-only metadata',async()=>{
  const {a}=setup(),server=createPanelServer(a),client=new Client({name:'panel-check',version:'0.1.0'}),[left,right]=InMemoryTransport.createLinkedPair();
  await server.connect(left);await client.connect(right);
  try{
    const list=await client.listTools();assert.equal(list.tools.length,4);assert.deepEqual(list.tools.find(t=>t.name==='bridge_panel_action')._meta.ui.visibility,['app']);
    const open=list.tools.find(t=>t.name==='bridge_panel_open');assert.deepEqual(open._meta['openai/ui'].entrypoints,[{type:'global'},{type:'thread'}]);assert.equal(open.annotations.readOnlyHint,true);
    const resource=await client.readResource({uri:panelUri});assert.equal(resource.contents[0].mimeType,'text/html;profile=mcp-app');
    const s=(await client.callTool({name:'bridge_panel_open',arguments:{}}))._meta.panel;
    const result=await client.callTool({name:'bridge_panel_action',arguments:{bootId:s.bootId,revision:s.revision,operationId:crypto.randomUUID(),command:{action:'invite',sessions:['a1']}}});
    const publicFields=JSON.stringify([result.content,result.structuredContent]);
    assert.equal(publicFields.includes(result._meta.panel.invitation.code),false);assert.equal(publicFields.includes('a1'),false);
    const denied=await client.callTool({name:'bridge_panel_action',arguments:{bootId:s.bootId,revision:s.revision,operationId:crypto.randomUUID(),command:{action:'add',sessions:['b1'],owner:'b'}}});assert.equal(denied.isError,true);
  }finally{await client.close();await server.close();}
});
