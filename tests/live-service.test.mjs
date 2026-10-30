import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { startRelay } from '../src/relay-service.mjs';
import { RelayClient } from '../src/relay-client.mjs';
import { LocalAuthority } from '../src/local-authority.mjs';
import { createLivePanelService } from '../src/live-panel-service.mjs';

async function fixture(t,maxDeliveries=1) {
  const dir=await mkdtemp(join(tmpdir(),'bridge-live-')),owners=['a','b'].map(id=>({id,token:randomBytes(32).toString('base64url')}));
  const relay=await startRelay({storagePath:join(dir,'relay.sqlite'),owners}),ids={a:crypto.randomUUID(),a2:crypto.randomUUID(),b:crypto.randomUUID()};
  const clients={},services={},authorities={},nativeCalls=[],waiters=new Map();
  const onReceipt=event=>{if(event.type==='receipt')waiters.get(event.id)?.();};
  const observer=new RelayClient({url:relay.url,token:owners[0].token,requestTimeoutMs:3000});await observer.connect(onReceipt);
  function build(owner){
    const key=owner.id,authority=new LocalAuthority(join(dir,key+'.sqlite'));authorities[key]=authority;
    clients[key]=new RelayClient({url:relay.url,token:owner.token,requestTimeoutMs:3000});
    const desktop={async catalog(){return (key==='a'?[ids.a,ids.a2]:[ids.b]).map(id=>({id,title:'虚构 '+key}));},async deliver(body){
      const lease=services[key].leaseFor(body);if(!lease?.valid())throw new Error('NOT_AUTHORIZED');
      if(!lease.reserve(body.id))return {state:'blocked'};nativeCalls.push(body);return {state:'delivered'};
    },async close(){}};
    services[key]=createLivePanelService({desktop,relay:clients[key],authority,callerThreadId:ids[key],maxDeliveries,fixture:true});
  }
  for(const owner of owners)build(owner);
  await services.a.start();await services.b.start();
  t.after(async()=>{await observer.close();await services.a.close();await services.b.close();await relay.close();await rm(dir,{recursive:true,force:true});});
  const mutate=async(key,command)=>{const s=await services[key].snapshot();return services[key].mutate({bootId:s.bootId,revision:s.revision,operationId:crypto.randomUUID(),command},{humanConfirmed:true,authorizationEpoch:s.authorizationEpoch});};
  const connect=async()=>{const invited=await mutate('a',{action:'invite',sessions:[ids.a]});await mutate('b',{action:'join',code:invited.invitation.code,sessions:[ids.b]});await services.a.snapshot();};
  const body=()=>({id:crypto.randomUUID(),source:ids.a,target:ids.b,issue:'live-test',question:'仅核对虚构数据',facts:[],evidence:[],pending:[]});
  const sendAndWait=async packet=>{const promise=new Promise(resolve=>waiters.set(packet.id,resolve));await services.a.send(packet);await promise;return services.a.receipt(packet.id);};
  return {services,clients,authorities,ids,nativeCalls,mutate,connect,body,sendAndWait,async restart(key){await services[key].close();build(owners.find(owner=>owner.id===key));await services[key].start();}};
}
test('live owner services authorize separately, dispatch once and enforce local native quota',async t=>{
  const f=await fixture(t);await f.connect();const first=f.body();assert.equal((await f.sendAndWait(first)).state,'delivered');
  assert.equal(f.nativeCalls.length,1);assert.equal(f.nativeCalls[0].target,f.ids.b);
  const second=f.body();assert.equal((await f.sendAndWait(second)).state,'unknown');assert.equal(f.nativeCalls.length,1);
  await f.services.a.send(first);assert.equal(f.nativeCalls.length,1);
});
test('live sender cannot impersonate another selected source or send to an ungranted target',async t=>{
  const f=await fixture(t);await f.connect();await f.mutate('a',{action:'add',sessions:[f.ids.a2]});
  await assert.rejects(f.services.a.send({...f.body(),source:f.ids.a2}),/NOT_AUTHORIZED/);
  await assert.rejects(f.services.a.send({...f.body(),target:crypto.randomUUID()}),/NOT_AUTHORIZED/);assert.equal(f.nativeCalls.length,0);
});
test('live local stop blocks late relay state and disconnects the peer when reachable',async t=>{
  const f=await fixture(t);await f.connect();await f.services.b.stop();
  const s=await f.services.b.snapshot();assert.equal(s.connection.state,'disconnected');assert.equal(f.authorities.b.read().active,false);
  assert.equal((await f.clients.a.state()).connection.state,'disconnected');await assert.rejects(f.services.a.send(f.body()),/NOT_AUTHORIZED|DISCONNECTED/);assert.equal(f.nativeCalls.length,0);
});
test('a local stop during an asynchronous human confirmation invalidates the old epoch',async t=>{
  const f=await fixture(t);await f.connect();const s=await f.services.a.snapshot();
  f.authorities.a.stop();
  await assert.rejects(f.services.a.mutate({bootId:s.bootId,revision:s.revision,operationId:crypto.randomUUID(),command:{action:'add',sessions:[f.ids.a2]}},{humanConfirmed:true,authorizationEpoch:s.authorizationEpoch}),/STALE_STATE/);
  assert.equal(f.authorities.a.read().active,false);
});

test('panel-only acceptance permits independent grants but never sends, claims or invokes the desktop',async t=>{
  const f=await fixture(t,0);await f.connect();assert.equal((await f.services.a.snapshot()).connection.state,'connected');
  await assert.rejects(f.services.a.send(f.body()),/DELIVERY_DISABLED/);assert.equal(f.services.b.leaseFor(f.body()),null);
  await f.clients.a.send(f.body());await f.services.b.start();
  assert.equal((await f.clients.b.inbox()).length,1);assert.equal(f.nativeCalls.length,0);
  await f.mutate('a',{action:'remove',session:f.ids.a});await f.mutate('a',{action:'add',sessions:[f.ids.a]});
  await f.services.a.stop();assert.equal((await f.services.b.snapshot()).connection.state,'disconnected');
});

test('connected service reopen retains only confirmed chats and keeps the spent delivery budget',async t=>{
  const f=await fixture(t);await f.connect();const first=f.body();assert.equal((await f.sendAndWait(first)).state,'delivered');
  const before=await f.services.b.snapshot();await f.restart('b');const after=await f.services.b.snapshot();
  assert.equal(after.connection.id,before.connection.id);assert.deepEqual(after.connection.mine,before.connection.mine);assert.deepEqual(after.connection.peer,before.connection.peer);
  assert.equal((await f.sendAndWait(f.body())).state,'unknown');assert.equal(f.nativeCalls.length,1);
  await f.services.a.stop();assert.equal((await f.services.b.snapshot()).connection.state,'disconnected');
});
