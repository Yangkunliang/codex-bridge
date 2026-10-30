import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { CodexRpc } from '../src/codex-rpc.mjs';
// Child startup shares the machine with packaging/browser checks. Only the
// intentional no-response request below uses a short deadline.
const create = () => new CodexRpc({command:process.execPath,args:[fileURLToPath(new URL('./fixtures/fake-codex.mjs',import.meta.url))],requestTimeoutMs:5000});
test('JSONL client pairs concurrent results and never approves server-side requests',async()=>{
  const rpc=create();try {
    assert.equal((await rpc.initialize()).userAgent,'test-runtime');
    assert.deepEqual(await Promise.all([rpc.request('test/echo',{a:1}),rpc.request('test/echo',{a:2})]),[{a:1},{a:2}]);
    const answer=once(rpc,'notification');await rpc.request('test/request');
    assert.equal((await answer)[0].params.error.code,-32601);
  } finally {rpc.close();}
});
test('a native timeout is returned once without resending or falling back',async()=>{
  const rpc=create();try {await rpc.initialize();rpc.requestTimeoutMs=50;await assert.rejects(rpc.request('test/timeout'),/RPC_TIMEOUT/);rpc.requestTimeoutMs=5000;assert.deepEqual(await rpc.request('test/echo',{alive:true}),{alive:true});}finally{rpc.close();}
});
test('closing a client cannot silently kill a model turn it owns',async()=>{
  const rpc=create();try {
    await rpc.initialize();await rpc.request('test/start');
    assert.throws(()=>rpc.close(),/ACTIVE_TURN_MUST_BE_STOPPED_EXPLICITLY/);
    await rpc.request('test/finish');
  }finally{rpc.close();}
});
