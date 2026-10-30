import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,writeFile,readFile,rm,access,unlink } from 'node:fs/promises';
import { watch } from 'node:fs';
import { join,dirname,basename } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { createServer as httpServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { ensureManagedRelay } from '../src/managed-relay.mjs';
import { RelayClient } from '../src/relay-client.mjs';

function removed(path){return new Promise((resolve,reject)=>{
  const done=error=>{clearTimeout(timer);watcher.close();error?reject(error):resolve();};
  const inspect=()=>access(path).catch(error=>{if(error.code==='ENOENT')done();else done(error);});
  const watcher=watch(dirname(path),(_event,name)=>{if(String(name)===basename(path))void inspect();});
  const timer=setTimeout(()=>done(Error('Test helper did not stop')),10000);void inspect();
});}
async function fixture(t){
  const directory=await mkdtemp(join(tmpdir(),'bridge-managed-')),path=join(directory,'relay.json');
  const reservation=createServer();await new Promise(resolve=>reservation.listen(0,'127.0.0.1',resolve));const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve));
  const owners=['a','b'].map(id=>({id,token:randomBytes(32).toString('base64url')}));
  await writeFile(path,JSON.stringify({storagePath:'./relay.sqlite',host:'127.0.0.1',port,owners}));
  const configs=owners.map(owner=>({relayUrl:'http://127.0.0.1:'+port,ownerToken:owner.token,requestTimeoutMs:8000,maxDeliveries:0,managedRelay:path}));
  t.after(async()=>{
    try{const state=JSON.parse(await readFile(path+'.lock','utf8'));let live=true;try{process.kill(state.pid,0);}catch{live=false;}
      if(live){const stopped=removed(path+'.lock');await writeFile(path+'.stop','stop');await stopped;}
    }catch(error){if(error.code!=='ENOENT')throw error;}
    await rm(directory,{recursive:true,force:true});
  });
  return {directory,path,configs,client:i=>new RelayClient({url:configs[i].relayUrl,token:configs[i].ownerToken,requestTimeoutMs:8000})};
}
const run=path=>new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,['tests/fixtures/ensure-local-relay.mjs',path],{windowsHide:true});let output='';
  child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',()=>{});child.on('error',reject);child.on('exit',code=>code===0?resolve(output.trim()):reject(Error('ensure process failed')));
});

test('concurrent independent processes start one local relay and preserve its original invitation',async t=>{
  const f=await fixture(t),paths=await Promise.all(f.configs.map(async(value,i)=>{const path=join(f.directory,i+'.json');await writeFile(path,JSON.stringify(value));return path;}));
  assert.deepEqual(await Promise.all(paths.map(run)),['ready','ready']);
  const a=f.client(0),b=f.client(1);t.after(async()=>{await a.close();await b.close();});
  const first=await a.state();assert.equal((await b.state()).bootId,first.bootId);
  const id=crypto.randomUUID(),invited=await a.action({bootId:first.bootId,revision:first.revision,operationId:crypto.randomUUID(),command:{action:'invite',sessions:[{id,title:'Synthetic selected chat'}]}});
  await ensureManagedRelay(f.configs[0]);assert.equal((await a.state()).invitation.code,invited.invitation.code);
});

test('a stopped helper can recover on next open without replacing storage or consuming a new grant',async t=>{
  const f=await fixture(t);await ensureManagedRelay(f.configs[0]);const a=f.client(0);t.after(()=>a.close());
  const before=await a.state();const invited=await a.action({bootId:before.bootId,revision:before.revision,operationId:crypto.randomUUID(),command:{action:'invite',sessions:[{id:crypto.randomUUID(),title:'Synthetic restart'}]}});
  const stopped=removed(f.path+'.lock');await writeFile(f.path+'.stop','stop');await stopped;
  await assert.rejects(ensureManagedRelay(f.configs[0]),/LOCAL_RELAY_STOPPED/);
  await unlink(f.path+'.stop');await ensureManagedRelay(f.configs[0]);
  const after=await a.state();assert.notEqual(after.bootId,before.bootId);assert.equal(after.invitation.code,invited.invitation.code);assert.equal(after.authorizationOperationId,invited.authorizationOperationId);
});

test('managed startup fails closed for wrong credentials, remote addresses and explicit stop markers',async t=>{
  const f=await fixture(t);
  await assert.rejects(ensureManagedRelay({...f.configs[0],ownerToken:'x'.repeat(43)}),/CONFIG_MISMATCH/);
  await assert.rejects(ensureManagedRelay({...f.configs[0],relayUrl:'https://example.com'}),/CONFIG_MISMATCH/);
  await writeFile(join(f.directory,'.stop'),'stop');await assert.rejects(ensureManagedRelay(f.configs[0]),/LOCAL_RELAY_STOPPED/);
  await assert.rejects(access(f.path+'.lock'),{code:'ENOENT'});
});

test('a concurrent caller cannot bypass managed endpoint validation or forward credentials elsewhere',async t=>{
  const f=await fixture(t);let entered,release,foreignRequests=0;
  const observed=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);
  const configured=httpServer(async(_req,res)=>{entered();await gate;res.setHeader('Content-Type','application/json');res.end('{}');});
  const foreign=httpServer((_req,res)=>{foreignRequests++;res.setHeader('Content-Type','application/json');res.end('{}');});
  for(const server of [configured,foreign]){await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));}
  const saved=JSON.parse(await readFile(f.path,'utf8'));saved.port=configured.address().port;await writeFile(f.path,JSON.stringify(saved));
  const own={...f.configs[0],relayUrl:'http://127.0.0.1:'+saved.port};
  const first=ensureManagedRelay(own);await observed;
  const second=ensureManagedRelay({...own,relayUrl:'http://127.0.0.1:'+foreign.address().port});
  const completed=Promise.allSettled([first,second]);release();const [valid,invalid]=await completed;
  assert.equal(valid.status,'fulfilled');assert.equal(invalid.status,'rejected');
  assert.match(invalid.reason.message,/CONFIG_MISMATCH/);assert.equal(foreignRequests,0);
});

test('a stop marker created during a healthy service probe prevents a successful open',async t=>{
  const f=await fixture(t);let entered,release;
  const observed=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);
  const server=httpServer(async(_req,res)=>{entered();await gate;res.setHeader('Content-Type','application/json');res.end('{}');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  const saved=JSON.parse(await readFile(f.path,'utf8'));saved.port=server.address().port;await writeFile(f.path,JSON.stringify(saved));
  const opening=ensureManagedRelay({...f.configs[0],relayUrl:'http://127.0.0.1:'+saved.port});
  await observed;await writeFile(f.path+'.stop','stop');const rejected=assert.rejects(opening,/LOCAL_RELAY_STOPPED/);release();await rejected;
});

test('an abrupt helper crash and simultaneous recovery preserve the persisted operation',async t=>{
  const f=await fixture(t);await ensureManagedRelay(f.configs[0]);const a=f.client(0);t.after(()=>a.close());
  const before=await a.state(),operationId=crypto.randomUUID();
  const invited=await a.action({bootId:before.bootId,revision:before.revision,operationId,command:{action:'invite',sessions:[{id:crypto.randomUUID(),title:'Synthetic crash recovery'}]}});
  let lost;const disconnected=new Promise(resolve=>lost=resolve);await a.connect(()=>{},lost);
  const helper=JSON.parse(await readFile(f.path+'.lock','utf8'));assert.equal(helper.ready,true);
  // This PID belongs to the isolated helper created by this test, never a
  // desktop task, external service, or a process discovered by name.
  process.kill(helper.pid,'SIGKILL');await disconnected;
  const paths=await Promise.all(f.configs.map(async(value,i)=>{const path=join(f.directory,'recovery-'+i+'.json');await writeFile(path,JSON.stringify(value));return path;}));
  await Promise.all(paths.map(run));
  const after=await a.state(operationId);assert.notEqual(after.bootId,before.bootId);assert.equal(after.invitation.code,invited.invitation.code);assert.equal(after.operationStatus,'applied');
});
