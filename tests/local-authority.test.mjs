import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalAuthority } from '../src/local-authority.mjs';
import { executorThread } from '../src/executor-context.mjs';
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'bridge-authority-')),path=join(dir,'authority.sqlite'),a=new LocalAuthority(path);
  t.after(async()=>{a.close();await rm(dir,{recursive:true,force:true});});
  const id=crypto.randomUUID(),connectionId=crypto.randomUUID(),operationId=crypto.randomUUID();
  const remote={operationStatus:'applied',authorizationOperationId:operationId,connection:{id:connectionId,state:'connected',mine:[{id}]}};
  const activate=()=>{a.stage(operationId,{action:'invite',sessions:[id]},{humanConfirmed:true});a.reconcile(remote,operationId);};
  return {a,path,id,connectionId,operationId,remote,activate};
}
test('local decisions require human consent and a relay alone cannot grant native access',async t=>{
  const f=await fixture(t);assert.throws(()=>f.a.stage(f.operationId,{action:'invite',sessions:[f.id]}),/HUMAN_CONFIRMATION_REQUIRED/);
  f.a.reconcile(f.remote);assert.equal(f.a.valid(f.connectionId,f.id),false);
});
test('pending unknown decisions stay locked across independent local connections',async t=>{
  const f=await fixture(t);f.a.stage(f.operationId,{action:'invite',sessions:[f.id]},{humanConfirmed:true});
  const b=new LocalAuthority(f.path);try{
    assert.equal(b.read().pending.operationId,f.operationId);assert.equal(b.valid(f.connectionId,f.id),false);
    assert.throws(()=>b.stage(crypto.randomUUID(),{action:'invite',sessions:[f.id]},{humanConfirmed:true}),/OPERATION_PENDING/);
    b.reconcile(f.remote,f.operationId);assert.equal(f.a.valid(f.connectionId,f.id),true);
  }finally{b.close();}
});
test('relay grant expansion and late responses after local stop cannot restore access',async t=>{
  const f=await fixture(t);f.activate();assert.equal(f.a.valid(f.connectionId,f.id),true);
  f.a.reconcile({...f.remote,connection:{...f.remote.connection,mine:[{id:f.id},{id:crypto.randomUUID()}]}});assert.equal(f.a.valid(f.connectionId,f.id),false);
  f.a.stop();f.a.reconcile(f.remote,f.operationId);assert.equal(f.a.valid(f.connectionId,f.id),false);assert.deepEqual(f.a.read().allowed,[]);
});
test('local quota counts attempts atomically and cannot be reset by another panel',async t=>{
  const f=await fixture(t);f.activate();const epoch=f.a.read().epoch,b=new LocalAuthority(f.path);try{
    const id=crypto.randomUUID();assert.equal(f.a.reserve(f.connectionId,f.id,epoch,id,1),true);
    assert.equal(b.reserve(f.connectionId,f.id,epoch,crypto.randomUUID(),1),false);assert.equal(b.reserve(f.connectionId,f.id,epoch,id,1),false);
    assert.equal(f.a.decision(f.operationId).state,'applied');
  }finally{b.close();}
});
test('failed additions keep previous grants but do not revive an older native lease',async t=>{
  const f=await fixture(t);f.activate();const epoch=f.a.read().epoch,op=crypto.randomUUID();
  f.a.stage(op,{action:'add',sessions:[crypto.randomUUID()]},{humanConfirmed:true});assert.equal(f.a.valid(f.connectionId,f.id),false);
  f.a.reject(op);assert.equal(f.a.valid(f.connectionId,f.id),true);assert.equal(f.a.valid(f.connectionId,f.id,epoch),false);
});
test('executor context follows trusted MCP metadata and ignores correlation and arguments',()=>{
  const a=crypto.randomUUID(),b=crypto.randomUUID();
  assert.equal(executorThread({_meta:{'openai/threadId':a}},b),a);
  assert.equal(executorThread({_meta:{'x-codex-turn-metadata':JSON.stringify({thread_id:b})}},a),b);
  assert.equal(executorThread({_meta:{'openai/session':a},arguments:{threadId:a}}),null);
});

test('zero-delivery acceptance cannot reserve native attempts even with a valid human grant',async t=>{
  const f=await fixture(t);f.activate();assert.equal(f.a.reserve(f.connectionId,f.id,f.a.read().epoch,crypto.randomUUID(),0),false);
  assert.equal(f.a.db.prepare('SELECT count(*) AS count FROM attempts').get().count,0);
});
