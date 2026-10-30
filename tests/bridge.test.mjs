import test from 'node:test';
import assert from 'node:assert/strict';
import { FixtureBridge } from '../src/bridge.mjs';
import { startFixtureEndpoint } from '../src/fixture-http.mjs';
const catalogs = {a:[{id:'a1',title:'A 一'},{id:'a2',title:'A 二'}],b:[{id:'b1',title:'B 一'},{id:'b2',title:'B 二'}],c:[{id:'c1',title:'C 一'}]};
function setup() {const bridge=new FixtureBridge(catalogs),a=bridge.forOwner('a'),b=bridge.forOwner('b'),c=bridge.forOwner('c');const invitation=a.invite(['a1']);const connection=b.redeem(invitation.code,['b1']);return {a,b,c,id:connection.id,code:invitation.code};}
const message = overrides => ({id:crypto.randomUUID(),issue:'problem-1',source:'a1',target:'b1',question:'核对请求',facts:['本端观察'],evidence:['fixture://request/1'],pending:['核对接口'],...overrides});
const delivered = async () => ({delivered:true});

test('owners independently select and increment grants; no cross-owner grant',()=>{
  const {a,b,c,id}=setup();assert.deepEqual(a.status(id).peer.map(s=>s.id),['b1']);
  assert.throws(()=>a.add(id,['b2']),/NOT_OWN_SESSION/);assert.throws(()=>c.status(id),/NOT_YOUR_CONNECTION/);
  b.add(id,['b2']);assert.deepEqual(a.status(id).peer.map(s=>s.id),['b1','b2']);
  a.add(id,['a2']);assert.equal(b.status(id).peer.length,2);
  const state=a.status(id);state.mine.length=0;assert.equal(a.status(id).mine.length,2);
});
test('empty, foreign, self, invalid, used and revoked invitation handling',()=>{
  const bridge=new FixtureBridge(catalogs),a=bridge.forOwner('a'),b=bridge.forOwner('b');
  assert.throws(()=>a.invite([]),/SELECT_SESSIONS/);assert.throws(()=>a.invite(['b1']),/NOT_OWN_SESSION/);
  const i=a.invite(['a1']);assert.throws(()=>a.redeem(i.code,['a1']),/OWN_CODE/);
  assert.throws(()=>b.redeem('wrong',['b1']),/INVALID_CODE/);assert.throws(()=>b.redeem(i.code,[]),/SELECT_SESSIONS/);
  b.redeem(i.code,['b1']);assert.throws(()=>b.redeem(i.code,['b1']),/CODE_USED/);
  const j=a.invite(['a2']);assert.throws(()=>b.revokeInvite(j.code),/NOT_YOUR_INVITE/);a.revokeInvite(j.code);
  assert.throws(()=>b.redeem(j.code,['b1']),/CODE_REVOKED/);
});
test('new invitation revokes only the owner previous code',()=>{
  const bridge=new FixtureBridge(catalogs),a=bridge.forOwner('a'),b=bridge.forOwner('b'),c=bridge.forOwner('c');
  const old=a.invite(['a1']),other=b.invite(['b1']);a.invite(['a2']);
  assert.throws(()=>c.redeem(old.code,['c1']),/CODE_REVOKED/);assert.equal(c.redeem(other.code,['c1']).state,'connected');
});
test('one redemption winner for competing local callers',async()=>{
  const bridge=new FixtureBridge(catalogs),a=bridge.forOwner('a'),b=bridge.forOwner('b'),c=bridge.forOwner('c'),i=a.invite(['a1']);
  const results=await Promise.allSettled([Promise.resolve().then(()=>b.redeem(i.code,['b1'])),Promise.resolve().then(()=>c.redeem(i.code,['c1']))]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.match(results.find(x=>x.status==='rejected').reason.message,/CODE_USED/);
});
test('explicit route never broadcasts to other authorized sessions',()=>{
  const {a,b,id}=setup();b.add(id,['b2']);const m=message();assert.equal(a.send(id,m).state,'queued');
  assert.equal(b.inbox(id,'b1').length,1);assert.equal(b.inbox(id,'b2').length,0);
  assert.throws(()=>a.send(id,message({source:'a2'})),/NOT_AUTHORIZED/);
  assert.throws(()=>a.inbox(id,'b1'),/NOT_AUTHORIZED/);
});
test('revocation cancels queued deliveries, re-add cannot revive them',async()=>{
  const {a,b,id}=setup(),m=message();a.send(id,m);b.remove(id,'b1');
  assert.equal(a.receipt(id,m.id).state,'cancelled');assert.throws(()=>b.inbox(id,'b1'),/NOT_AUTHORIZED/);
  b.add(id,['b1']);let calls=0;await b.deliver(id,m.id,async()=>{calls++;return {delivered:true};});
  assert.equal(calls,0);assert.equal(b.inbox(id,'b1').length,0);
  assert.equal(a.send(id,message()).state,'queued');
});
test('source revocation and disconnect from either end stop new participation',()=>{
  for(const side of ['a','b']) {const f=setup(),m=message();f.a.send(f.id,m);f[side].disconnect(f.id);
    assert.equal(f.a.receipt(f.id,m.id).state,'cancelled');assert.equal(f.b.status(f.id).state,'disconnected');
    assert.throws(()=>f.a.send(f.id,message()),/DISCONNECTED/);assert.throws(()=>f.b.inbox(f.id,'b1'),/DISCONNECTED/);
  }
  const {a,b,id}=setup(),m=message();a.send(id,m);a.remove(id,'a1');assert.equal(b.inbox(id,'b1').length,0);
});
test('idempotency rejects payload conflicts and cannot redeliver same message',async()=>{
  const {a,b,id}=setup(),m=message();a.send(id,m);assert.equal(a.send(id,m).state,'queued');assert.equal(b.inbox(id,'b1').length,1);
  assert.throws(()=>a.send(id,{...m,question:'changed'}),/ID_CONFLICT/);
  let calls=0;const adapter=async()=>{calls++;return {delivered:true};};await b.deliver(id,m.id,adapter);await b.deliver(id,m.id,adapter);
  assert.equal(calls,1);assert.equal(a.send(id,m).state,'delivered');
});
test('lost receipt is unknown and repeated calls do not repeat the side effect',async()=>{
  const {a,b,id}=setup(),m=message();a.send(id,m);let calls=0;
  await b.deliver(id,m.id,async()=>{calls++;throw new Error('receipt lost');});
  assert.equal(a.receipt(id,m.id).state,'unknown');await b.deliver(id,m.id,async()=>{calls++;return {delivered:true};});
  assert.equal(a.send(id,m).state,'unknown');assert.equal(calls,1);
});
test('in-flight revocation aborts and does not report delivery success',async()=>{
  const {a,b,id}=setup(),m=message();a.send(id,m);let finish,signal;
  const pending=b.deliver(id,m.id,async(_body,context)=>{signal=context.signal;return await new Promise(resolve=>{finish=resolve;});});
  a.remove(id,'a1');assert.equal(signal.aborted,true);finish({delivered:true});
  assert.equal((await pending).state,'unknown');assert.equal(a.receipt(id,m.id).state,'unknown');
});
test('simultaneous delivery calls reserve one side effect before await',async()=>{
  const {a,b,id}=setup(),m=message();a.send(id,m);let finish,calls=0;
  const pending=b.deliver(id,m.id,async()=>{calls++;return await new Promise(resolve=>{finish=resolve;});});
  assert.equal((await b.deliver(id,m.id,delivered)).state,'delivering');finish({delivered:true});await pending;assert.equal(calls,1);
});
test('reply ancestry, scope and duplicate response guards prevent reflection loops',async()=>{
  const {a,b,id}=setup(),m=message();a.send(id,m);await b.deliver(id,m.id,delivered);
  const reply=message({source:'b1',target:'a1',replyTo:m.id,question:'接口核对结果'});
  assert.throws(()=>b.send(id,{...reply,issue:'other'}),/INVALID_REPLY/);
  assert.throws(()=>b.send(id,{...reply,question:m.question}),/REPLY_LOOP/);
  b.send(id,reply);assert.throws(()=>b.send(id,{...reply,id:crypto.randomUUID()}),/ALREADY_REPLIED/);
  await a.deliver(id,reply.id,delivered);
  assert.throws(()=>a.send(id,message({replyTo:reply.id})),/REPLY_LOOP/);
});
test('stop a resolved issue cancels queued messages and blocks fresh messages',()=>{
  const {a,b,id}=setup(),m=message();a.send(id,m);b.closeIssue(id,m.issue);
  assert.equal(a.receipt(id,m.id).state,'cancelled');assert.throws(()=>a.send(id,message()),/ISSUE_CLOSED/);
});
test('structured payload validation rejects unknown authorization-like fields',()=>{
  const {a,id}=setup();assert.throws(()=>a.send(id,message({facts:'not-array'})),/INVALID_INPUT/);
  assert.throws(()=>a.send(id,message({owner:'b'})),/INVALID_INPUT/);
});
test('real loopback HTTP endpoints bind owners and exchange only synthetic data',async()=>{
  const bridge=new FixtureBridge(catalogs),a=await startFixtureEndpoint(bridge.forOwner('a')),b=await startFixtureEndpoint(bridge.forOwner('b'));
  try {
    const response=await fetch(`${a.url}/catalog`,{method:'POST',body:'[]'});assert.equal(response.status,403);
    const i=await a.call('invite',['a1']),c=await b.call('redeem',i.code,['b1']);
    assert.equal((await a.call('status',c.id)).peer[0].id,'b1');
    await assert.rejects(a.call('add',c.id,['b2']),/NOT_OWN_SESSION/);
    const m=message();await a.call('send',c.id,m);assert.equal((await b.call('inbox',c.id,'b1')).length,1);
    await b.call('remove',c.id,'b1');assert.equal((await a.call('receipt',c.id,m.id)).state,'cancelled');
  } finally {await Promise.all([a.close(),b.close()]);}
});
