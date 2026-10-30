import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoutedRuntime } from '../src/runtime-router.mjs';
import { createRuntime } from '../src/runtime-bootstrap.mjs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const a=crypto.randomUUID(),b=crypto.randomUUID(),c=crypto.randomUUID();
function setup(){
  const calls=[],closed=[];
  const runtime=createRoutedRuntime({profiles:{[a]:'private-a',[b]:'private-b'},fallbackThreadId:a,create:async(path,id)=>{
    calls.push({path,id});const service={callerThreadId:id,withContext:(_extra,cb)=>cb(),snapshot:async()=>({owner:path,catalog:[{id}]}),mutate:async input=>({owner:path,input}),runtimeStatus:()=>({owner:path})};
    return {service,close:async()=>closed.push(path)};
  }});
  const call=(id,cb)=>runtime.service.withContext({_meta:{'openai/threadId':id}},cb);
  return {runtime,calls,closed,call};
}
test('local profiles follow genuine executor metadata, never tool arguments or a peer identity',async()=>{
  const f=setup();try{
    const result=await f.call(a,()=>f.runtime.service.mutate({owner:'private-b',threadId:b}));assert.equal(result.owner,'private-a');
    assert.deepEqual(f.calls,[{path:'private-a',id:a}]);
    await f.call(b,async()=>{assert.equal(f.runtime.service.callerThreadId,b);assert.equal((await f.runtime.service.snapshot()).owner,'private-b');});
  }finally{await f.runtime.close();}
  assert.deepEqual(f.closed,['private-a','private-b']);
});
test('unknown chats cannot fall through to another local owner or create a runtime',async()=>{
  const f=setup();try{
    await f.call(c,async()=>{assert.equal((await f.runtime.service.snapshot()).available,false);assert.equal(f.runtime.service.callerThreadId,undefined);await assert.rejects(async()=>f.runtime.service.mutate({}),/ADAPTER_UNAVAILABLE/);});
    assert.equal(f.calls.length,0);
  }finally{await f.runtime.close();}
});

test('a global app without executor metadata cannot inherit the process startup chat',async()=>{
  const f=setup();try{
    await f.runtime.service.withContext({},async()=>{
      const snapshot=await f.runtime.service.snapshot();assert.equal(snapshot.available,false);assert.deepEqual(snapshot.catalog,[]);
      assert.equal(f.runtime.service.callerThreadId,undefined);
      await assert.rejects(async()=>f.runtime.service.mutate({}),/ADAPTER_UNAVAILABLE/);
      await assert.rejects(async()=>f.runtime.service.stop(),/ADAPTER_UNAVAILABLE/);
    });
    assert.equal(f.calls.length,0);
    await f.call(a,async()=>assert.equal((await f.runtime.service.snapshot()).owner,'private-a'));
    assert.equal(f.calls.length,1);
  }finally{await f.runtime.close();}
});

test('single-owner bootstrap also refuses an unbound global invocation',async()=>{
  const runtime=await createRuntime({CODEX_THREAD_ID:a});try{
    await runtime.service.withContext({},async()=>{
      assert.equal((await runtime.service.snapshot()).available,false);
      assert.equal(runtime.service.runtimeStatus().executorContextAvailable,false);
      await assert.rejects(async()=>runtime.service.mutate({}),/ADAPTER_UNAVAILABLE/);
    });
    await runtime.service.withContext({_meta:{'openai/threadId':a}},async()=>assert.equal(runtime.service.runtimeStatus().executorContextAvailable,true));
  }finally{await runtime.close();}
});
test('concurrent local profiles keep their own runtime across asynchronous operations',async()=>{
  const f=setup();let release,ready;const opened=new Promise(r=>ready=r),wait=new Promise(r=>release=r);
  try{
    const first=f.call(a,async()=>{ready();await wait;assert.equal((await f.runtime.service.snapshot()).owner,'private-a');});
    await opened;await f.call(b,async()=>{assert.equal((await f.runtime.service.snapshot()).owner,'private-b');release();});await first;
    await f.call(a,()=>f.runtime.service.snapshot());assert.equal(f.calls.length,2);
  }finally{await f.runtime.close();}
});

test('real profile bootstrap rejects a native budget or a foreign session before desktop access',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bridge-profile-scope-')),routing=join(directory,'profiles.json'),first=join(directory,'a.json'),second=join(directory,'b.json');
  t.after(()=>rm(directory,{recursive:true,force:true}));
  await writeFile(routing,JSON.stringify({schemaVersion:1,chatProfiles:{[a]:first,[b]:second}}));
  for(const override of [{maxDeliveries:1,allowedSessionIds:[a]},{maxDeliveries:0,allowedSessionIds:[b]}]){
    await writeFile(first,JSON.stringify({relayUrl:'http://127.0.0.1:1',ownerToken:'x'.repeat(43),requestTimeoutMs:1000,...override}));
    const runtime=await createRuntime({CODEX_BRIDGE_CONFIG_PATH:routing,CODEX_THREAD_ID:a});
    try{await assert.rejects(runtime.service.withContext({_meta:{'openai/threadId':a}},()=>runtime.service.snapshot()),/INVALID_LOCAL_ACCEPTANCE_SCOPE/);}finally{await runtime.close();}
  }
});
