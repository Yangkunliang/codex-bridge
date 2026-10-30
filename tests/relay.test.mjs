import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startRelay } from '../src/relay-service.mjs';
import { RelayClient } from '../src/relay-client.mjs';

const ids={a:crypto.randomUUID(),a2:crypto.randomUUID(),b:crypto.randomUUID(),b2:crypto.randomUUID()};
const selection=id=>[{id,title:'虚构 '+id.slice(0,4)}];
const packet=(extra={})=>({id:crypto.randomUUID(),issue:'relay-test',source:ids.a,target:ids.b,question:'核对虚构资料',facts:[],evidence:[],pending:[],...extra});
async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),'bridge-relay-')),storagePath=join(dir,'relay.sqlite');
  const owners=[{id:'a',token:randomBytes(32).toString('base64url')},{id:'b',token:randomBytes(32).toString('base64url')}];
  let relay=await startRelay({storagePath,owners}),clients=[];
  const make=(owner='a')=>{const client=new RelayClient({url:relay.url,token:owners.find(x=>x.id===owner).token,requestTimeoutMs:2000});clients.push(client);return client;};
  const a=make('a'),b=make('b');
  t.after(async()=>{for(const client of clients)await client.close();await relay.close();await rm(dir,{recursive:true,force:true});});
  const apply=async(client,command)=>{const state=await client.state();return client.action({bootId:state.bootId,revision:state.revision,operationId:crypto.randomUUID(),command});};
  const connect=async()=>{const invited=await apply(a,{action:'invite',sessions:selection(ids.a)});await apply(b,{action:'join',sessions:selection(ids.b),code:invited.invitation.code});return invited.invitation.code;};
  return {a,b,make,apply,connect,owners,storagePath,get url(){return relay.url;},async restart(){for(const c of clients)await c.close();await relay.close();relay=await startRelay({storagePath,owners});clients=[];return {a:make('a'),b:make('b')};}};
}
test('relay authenticates independent owners, rejects browser origins and owner injection',async t=>{
  const f=await setup(t);assert.equal((await fetch(f.url+'/state')).status,403);
  assert.equal((await fetch(f.url+'/state',{headers:{Authorization:'Bearer '+f.owners[0].token,Origin:'https://evil.invalid'}})).status,403);
  const s=await f.a.state();await assert.rejects(f.a.action({...s,operationId:crypto.randomUUID(),owner:'b',command:{action:'invite',sessions:selection(ids.a)}}));
  assert.equal((await f.b.state()).invitation,null);
});

test('an occupied-port launch cannot rewrite the running relay durable revision',async t=>{
  const f=await setup(t),before=await f.a.state();
  await assert.rejects(startRelay({storagePath:f.storagePath,owners:f.owners,host:'127.0.0.1',port:Number(new URL(f.url).port)}),{code:'EADDRINUSE'});
  const after=await f.apply(f.a,{action:'invite',sessions:selection(ids.a)});assert.equal(after.bootId,before.bootId);assert.ok(after.invitation);
});
test('relay one-use invitations, independent grants, duplicate operations and stale views',async t=>{
  const f=await setup(t),s=await f.a.state(),input={bootId:s.bootId,revision:s.revision,operationId:crypto.randomUUID(),command:{action:'invite',sessions:selection(ids.a)}};
  const first=await f.a.action(input);assert.equal((await f.a.action(input)).invitation.code,first.invitation.code);
  await assert.rejects(f.a.action({...input,command:{action:'invite',sessions:selection(ids.a2)}}),/ID_CONFLICT/);
  await f.apply(f.b,{action:'join',code:first.invitation.code,sessions:selection(ids.b)});
  await assert.rejects(f.a.action({...input,operationId:crypto.randomUUID()}),/STALE_STATE/);
  await f.apply(f.a,{action:'add',sessions:selection(ids.a2)});assert.equal((await f.b.state()).connection.peer.length,2);
  await f.apply(f.b,{action:'disconnect'});await assert.rejects(f.apply(f.b,{action:'join',code:first.invitation.code,sessions:selection(ids.b)}),/CODE_USED/);
});
test('relay durable claim has one winner and only the recipient can finish it',async t=>{
  const f=await setup(t);await f.connect();const b2=f.make('b');await f.b.connect(()=>{});await b2.connect(()=>{});
  const body=packet();await f.a.send(body);const claims=await Promise.all([f.b.claim(body.id),b2.claim(body.id)]);
  assert.equal(claims.filter(c=>c.body).length,1);const winner=claims[0].body?f.b:b2,claim=claims.find(c=>c.body);
  await f.a.connect(()=>{});await assert.rejects(f.a.finish(body.id,claim.claimId,true),/NOT_YOUR_MESSAGE/);
  await winner.finish(body.id,claim.claimId,true);assert.equal((await f.a.receipt(body.id)).state,'delivered');
  await f.a.send(body);assert.equal((await f.b.inbox()).length,0);
  await assert.rejects(f.a.send({...body,question:'changed'}),/ID_CONFLICT/);
});
test('relay revocation cancels queued messages and invalidates an in-flight claim',async t=>{
  const f=await setup(t);await f.connect();await f.b.connect(()=>{});
  const queued=packet(),inflight=packet();await f.a.send(queued);await f.a.send(inflight);const claim=await f.b.claim(inflight.id);
  await f.apply(f.b,{action:'remove',session:ids.b});assert.equal((await f.a.receipt(queued.id)).state,'cancelled');
  assert.equal((await f.a.receipt(inflight.id)).state,'unknown');
  assert.equal((await f.b.finish(inflight.id,claim.claimId,true)).state,'unknown');
  await f.apply(f.b,{action:'add',sessions:selection(ids.b)});assert.equal((await f.b.inbox()).length,0);
});
test('relay worker disconnect publishes an unknown receipt without redelivery',async t=>{
  const f=await setup(t);await f.connect();let received;const notice=new Promise(resolve=>received=resolve);
  await f.a.connect(event=>{if(event.type==='receipt')received();});await f.b.connect(()=>{});
  const body=packet();await f.a.send(body);await f.b.claim(body.id);await f.b.close();await notice;
  assert.equal((await f.a.receipt(body.id)).state,'unknown');await f.b.connect(()=>{});assert.equal((await f.b.inbox()).length,0);
});
test('native submission is not delivery until the exact receiving chat acknowledges it',async t=>{
  const f=await setup(t);await f.connect();await f.b.connect(()=>{});const body=packet();await f.a.send(body);const claim=await f.b.claim(body.id);
  await f.b.finish(body.id,claim.claimId,'submitted');assert.equal((await f.a.receipt(body.id)).state,'submitted');
  await assert.rejects(f.b.acknowledge(body.id,ids.b2),/NOT_YOUR_MESSAGE/);
  await assert.rejects(f.a.acknowledge(body.id,ids.a),/NOT_YOUR_MESSAGE/);
  assert.equal((await f.b.acknowledge(body.id,ids.b)).state,'delivered');
  const reply=packet({id:crypto.randomUUID(),source:ids.b,target:ids.a,question:'新的核对事实',replyTo:body.id});assert.equal((await f.b.send(reply)).state,'queued');
});
test('native submissions survive restart without replay and cannot be acknowledged after revocation',async t=>{
  const f=await setup(t);await f.connect();await f.b.connect(()=>{});const body=packet();await f.a.send(body);const claim=await f.b.claim(body.id);await f.b.finish(body.id,claim.claimId,'submitted');
  const next=await f.restart();assert.equal((await next.b.inbox()).length,0);assert.equal((await next.a.receipt(body.id)).state,'submitted');
  await f.apply(next.b,{action:'remove',session:ids.b});assert.equal((await next.a.receipt(body.id)).state,'unknown');await assert.rejects(next.b.acknowledge(body.id,ids.b),/NOT_YOUR_MESSAGE/);
});
test('relay restart preserves grants, cancelled states and original operation results',async t=>{
  const f=await setup(t);await f.connect();const body=packet();await f.a.send(body);
  const before=await f.a.state(),next=await f.restart();assert.equal((await next.a.state()).connection.state,'connected');
  assert.equal((await next.b.inbox()).length,1);
  await assert.rejects(next.a.action({bootId:before.bootId,revision:before.revision,operationId:crypto.randomUUID(),command:{action:'disconnect'}}),/SERVICE_RESTARTED/);
});
test('relay client refuses cleartext remote endpoints and credential-bearing URLs',()=>{
  assert.throws(()=>new RelayClient({url:'http://example.com',token:'x',requestTimeoutMs:1}),/TLS_REQUIRED/);
  assert.throws(()=>new RelayClient({url:'https://user:pass@example.com',token:'x',requestTimeoutMs:1}),/INVALID_RELAY_URL/);
  for(const url of ['https://192.0.2.10:8443','https://bridge.example.com'])assert.doesNotThrow(()=>new RelayClient({url,token:'synthetic',requestTimeoutMs:1000}));
  assert.throws(()=>new RelayClient({url:'http://127.0.0.1:8443',token:'x',requestTimeoutMs:1000,ca:'synthetic'}),/INVALID_RELAY_CA/);
  assert.throws(()=>new RelayClient({url:'https://bridge.example.com',token:'x',requestTimeoutMs:1000,ca:{}}),/INVALID_RELAY_CA/);
});

test('original receipts remain readable after replacement connection without exposing bodies or reusing identities',async t=>{
  const f=await setup(t);await f.connect();const body=packet();await f.a.send(body);
  await f.apply(f.b,{action:'disconnect'});await f.connect();
  assert.deepEqual(await f.a.receipt(body.id),{id:body.id,state:'cancelled'});
  assert.deepEqual(await f.b.receipt(body.id),{id:body.id,state:'cancelled'});
  await assert.rejects(f.a.send(body),/ID_CONFLICT/);
  await assert.rejects(f.b.receipt(crypto.randomUUID()),/NOT_YOUR_MESSAGE/);
  const next=await f.restart();assert.equal((await next.a.receipt(body.id)).state,'cancelled');
});
