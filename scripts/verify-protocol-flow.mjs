import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes,randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { startRelay } from '../src/relay-service.mjs';
import { RelayClient } from '../src/relay-client.mjs';
import { LocalAuthority } from '../src/local-authority.mjs';
import { createLivePanelService } from '../src/live-panel-service.mjs';
import { createPanelServer } from '../src/panel-mcp.mjs';

// Only synthetic catalogs and deterministic receivers exist in this driver.
// The real confirmation gate is exercised by a simulated MCP host, never by
// clicking a desktop approval or borrowing the current chat's authority.
const directory=await mkdtemp(join(tmpdir(),'bridge-protocol-flow-'));
const ids={a:randomUUID(),b:randomUUID()},owners=['a','b'].map(id=>({id,token:randomBytes(32).toString('base64url')}));
const relay=await startRelay({storagePath:join(directory,'relay.sqlite'),owners});
const services={},clients={},servers={},authorities={},waiters=new Map(),calls=[],checks=[];
let nextDecision='accept',confirmations=0;
async function build(owner){
  const side=owner.id,authority=new LocalAuthority(join(directory,side+'.sqlite'));
  authorities[side]=authority;
  const network=new RelayClient({url:relay.url,token:owner.token,requestTimeoutMs:10000});
  const finish=network.finish.bind(network);
  network.finish=async(...args)=>{const result=await finish(...args);waiters.get(args[0])?.();return result;};
  const desktop={
    async catalog(){return [{id:ids[side],title:'Synthetic protocol '+side}];},
    async deliver(body){
      const lease=services[side].leaseFor(body);
      if(!lease?.valid()||!lease.reserve(body.id))return {state:'blocked'};
      assert.equal(body.target,ids[side]);calls.push({side,body});return {state:'accepted'};
    },async close(){},
  };
  services[side]=createLivePanelService({desktop,relay:network,authority,callerThreadId:ids[side],maxDeliveries:1});
  await services[side].start();
  servers[side]=createPanelServer(services[side]);
  clients[side]=new Client({name:'simulated-unattended-host',version:'1'},{capabilities:{elicitation:{form:{}}}});
  clients[side].setRequestHandler(ElicitRequestSchema,async()=>{
    confirmations++;return nextDecision==='accept'?{action:'accept',content:{confirm:true}}:{action:'decline'};
  });
  const [left,right]=InMemoryTransport.createLinkedPair();await servers[side].connect(left);await clients[side].connect(right);
}
const call=(side,name,args={})=>clients[side].callTool({name,arguments:args});
const snapshot=async side=>(await call(side,'bridge_panel_open'))._meta.panel;
async function action(side,command){const state=await snapshot(side);return call(side,'bridge_panel_action',{bootId:state.bootId,revision:state.revision,operationId:randomUUID(),command});}
const receipt=async(side,id)=>JSON.parse((await call(side,'bridge_receipt',{messageId:id})).content[0].text);
function finished(id){
  let timer;
  const promise=new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(Error('PROTOCOL_FIXTURE_DEADLINE')),10000);waiters.set(id,resolve);});
  return promise.finally(()=>{clearTimeout(timer);waiters.delete(id);});
}
const packet=(target,replyTo)=>({id:randomUUID(),target,issue:'synthetic-unattended-roundtrip',question:replyTo?'Synthetic B received and checked the fixture':'Synthetic bounded question',facts:['Synthetic data only'],evidence:[],pending:[],...(replyTo?{replyTo}:{})});
try{
  for(const owner of owners)await build(owner);
  nextDecision='decline';const declined=await action('a',{action:'invite',sessions:[ids.a]});
  assert.equal(declined.isError,true);assert.deepEqual(authorities.a.read().allowed,[]);checks.push('simulated host refusal creates no grant');
  nextDecision='accept';
  const foreign=await action('a',{action:'invite',sessions:[ids.b]});assert.equal(foreign.isError,true);assert.deepEqual(authorities.a.read().allowed,[]);checks.push('one owner cannot select the other catalog');
  const invited=await action('a',{action:'invite',sessions:[ids.a]});assert.equal(invited.isError,undefined);
  const code=invited._meta.panel.invitation.code;
  const joined=await action('b',{action:'join',code,sessions:[ids.b]});assert.equal(joined.isError,undefined);
  const connected=await snapshot('a');assert.equal(connected.connection.state,'connected');checks.push('MCP invite and join require separate synthetic host confirmations');
  for(const side of ['b','a']){await clients[side].close();await servers[side].close();await services[side].close();}
  for(const owner of owners)await build(owner);
  const reopened=await snapshot('a');assert.equal(reopened.connection.id,connected.connection.id);assert.deepEqual(reopened.connection.mine,connected.connection.mine);checks.push('reopening services retains confirmed grants and connection');
  const first=packet(ids.b),outbound=finished(first.id);assert.equal((await call('a','bridge_handoff',first)).isError,undefined);await outbound;
  assert.equal((await receipt('a',first.id)).state,'submitted');assert.equal(calls[0].body.id,first.id);checks.push('A handoff reaches synthetic B through actual authenticated relay');
  await call('b','bridge_ack',{messageId:first.id});assert.equal((await receipt('a',first.id)).state,'delivered');checks.push('B acknowledgment changes submitted to delivered');
  const reply=packet(ids.a,first.id),inbound=finished(reply.id);assert.equal((await call('b','bridge_handoff',reply)).isError,undefined);await inbound;
  assert.equal(calls[1].body.replyTo,first.id);await call('a','bridge_ack',{messageId:reply.id});assert.equal((await receipt('b',reply.id)).state,'delivered');checks.push('B replies once and A acknowledges the correlated reply');
  await call('a','bridge_handoff',first);assert.equal(calls.length,2);checks.push('duplicate handoff preserves receipt without redelivery');
  const overBudget=packet(ids.b),blocked=finished(overBudget.id);await call('a','bridge_handoff',overBudget);await blocked;
  assert.equal((await receipt('a',overBudget.id)).state,'unknown');assert.equal(calls.length,2);checks.push('exhausted recipient budget prevents another synthetic dispatch');
  const removed=await action('b',{action:'remove',session:ids.b});assert.equal(removed.isError,undefined);
  assert.equal((await snapshot('a')).connection.peer.length,0);assert.equal((await call('a','bridge_handoff',packet(ids.b))).isError,true);checks.push('B revocation updates A and rejects a new handoff');
  await action('b',{action:'add',sessions:[ids.b]});assert.equal((await snapshot('a')).connection.peer.length,1);
  assert.equal(authorities.b.db.prepare('SELECT count(*) AS count FROM attempts').get().count,1);checks.push('readding a grant does not reset the spent attempt');
  await action('a',{action:'disconnect'});assert.equal((await snapshot('b')).connection.state,'disconnected');checks.push('disconnect is visible to the other owner');
  const reused=await action('b',{action:'join',code,sessions:[ids.b]});assert.equal(reused.isError,true);checks.push('used invitation cannot reconnect');
  const report={at:new Date().toISOString(),scope:'real MCP SDK, persistent local authority and authenticated loopback relay; simulated confirmation host and deterministic desktop receivers',checks,confirmations,syntheticDispatches:calls.length,modelTurns:0,realHumanConfirmation:false,realDesktopDelivery:false};
  await mkdir('.cache/evidence',{recursive:true});await writeFile('.cache/evidence/protocol-flow-report.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify({checks:checks.length,syntheticDispatches:calls.length,modelTurns:0}));
}finally{
  for(const side of ['b','a']){await clients[side]?.close().catch(()=>{});await servers[side]?.close().catch(()=>{});await services[side]?.close().catch(()=>{});}
  await relay.close();await rm(directory,{recursive:true,force:true});
}
