import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { startRelay } from '../src/relay-service.mjs';
import {prepareLanRelay} from './init-lan-relay.mjs';
import {setupOwner} from './setup-owner.mjs';
import {parseOwnerConfig} from '../src/runtime-config.mjs';
import {RelayClient} from '../src/relay-client.mjs';
import {createServer as httpsServer} from 'node:https';
const openssl=process.argv[2];if(!openssl)throw new Error('Usage: node scripts/verify-relay-tls.mjs <existing OpenSSL executable>');
if(process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw new Error('TLS_VERIFICATION_MUST_BE_ENABLED');
await mkdir('.cache',{recursive:true});const directory=await mkdtemp(resolve('.cache/relay-tls-')),cert=join(directory,'cert.pem'),key=join(directory,'key.pem'),peers=[];
let relay;
function peer(trusted=true) {
  const env={...process.env};delete env.NODE_EXTRA_CA_CERTS;if(trusted)env.NODE_EXTRA_CA_CERTS=cert;
  const processPeer=spawn(process.execPath,[fileURLToPath(new URL('../tests/fixtures/relay-peer.mjs',import.meta.url))],{windowsHide:true,stdio:['pipe','pipe','ignore'],env});
  const pending=new Map();let id=0;const lines=createInterface({input:processPeer.stdout});
  lines.on('line',line=>{const m=JSON.parse(line),entry=pending.get(m.id);if(!entry)return;clearTimeout(entry.timer);pending.delete(m.id);m.error?entry.reject(new Error(m.error)):entry.resolve(m.result);});
  const child={call(method,args){return new Promise((resolve,reject)=>{const n=++id,timer=setTimeout(()=>{pending.delete(n);reject(new Error('TLS_DIAGNOSTIC_TIMEOUT'));},10000);pending.set(n,{resolve,reject,timer});processPeer.stdin.write(JSON.stringify({id:n,method,args})+'\n');});},async close(){await child.call('close',[]).catch(()=>{});lines.close();processPeer.stdin.end();processPeer.kill();}};
  peers.push(child);return child;
}
try {
  execFileSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore',windowsHide:true});
  const owners=['a','b'].map(id=>({id,token:randomBytes(32).toString('base64url')}));
  relay=await startRelay({storagePath:join(directory,'relay.sqlite'),owners,tls:{cert:await readFile(cert),key:await readFile(key)}});
  const a=peer(),b=peer(),untrusted=peer(false),pinned=peer(false);
  for(const [client,index]of [[a,0],[b,1],[untrusted,0]])await client.call('init',{url:relay.url,token:owners[index].token,requestTimeoutMs:5000});
  await assert.rejects(untrusted.call('state',[]));
  await pinned.call('init',{url:relay.url,token:owners[0].token,requestTimeoutMs:5000,ca:await readFile(cert,'utf8')});
  assert.equal((await pinned.call('state',[])).connection,null);
  await pinned.call('connect',[]);
  await a.call('connect',[]);await b.call('connect',[]);
  const source=crypto.randomUUID(),target=crypto.randomUUID();
  async function apply(client,command){const s=await client.call('state',[]);return client.call('action',[{bootId:s.bootId,revision:s.revision,operationId:crypto.randomUUID(),command}]);}
  const invite=await apply(a,{action:'invite',sessions:[{id:source,title:'TLS 虚构 A'}]});
  await apply(b,{action:'join',code:invite.invitation.code,sessions:[{id:target,title:'TLS 虚构 B'}]});
  const body={id:crypto.randomUUID(),source,target,issue:'tls-only',question:'不连接真实 Codex',facts:[],evidence:[],pending:[]};
  await a.call('send',[body]);const claim=await b.call('claim',[body.id]);assert.equal(Boolean(claim.body),true);
  await assert.rejects(a.call('claim',[body.id]),/NOT_YOUR_MESSAGE/);
  await b.call('finish',[body.id,claim.claimId,'submitted']);assert.equal((await a.call('receipt',[body.id])).state,'submitted');
  await b.call('acknowledge',[body.id,target]);assert.equal((await a.call('receipt',[body.id])).state,'delivered');
  const lanDirectory=join(directory,'LAN setup');
  const prepared=await prepareLanRelay({output:lanDirectory,host:'127.0.0.1',port:8443,maxDeliveries:0,openssl});
  assert.equal(prepared.networkStarted,false);assert.equal(prepared.modelTurns,0);
  const ownerSource=join(lanDirectory,'owner-a.json'),home=join(directory,'isolated home');
  await setupOwner({source:ownerSource,home});
  const imported=parseOwnerConfig(JSON.parse(await readFile(join(home,'codex-bridge/owner.json'),'utf8')));
  assert.equal(imported.relayCaCertificate,join(lanDirectory,'relay-ca.pem'));
  const lanConfig=JSON.parse(await readFile(join(lanDirectory,'relay.json'),'utf8'));
  const lan=await startRelay({...lanConfig,host:'127.0.0.1',port:0,storagePath:join(lanDirectory,'relay.sqlite'),tls:{cert:await readFile(lanConfig.tls.cert),key:await readFile(lanConfig.tls.key)}});
  let runtimeClient;
  try{
    const localTrust=peer(false),wrongHost=peer(false);
    await localTrust.call('init',{url:lan.url,token:imported.ownerToken,requestTimeoutMs:5000,ca:await readFile(imported.relayCaCertificate,'utf8')});
    assert.equal((await localTrust.call('state',[])).connection,null);
    runtimeClient=new RelayClient({url:lan.url,token:imported.ownerToken,requestTimeoutMs:5000,ca:await readFile(imported.relayCaCertificate)});
    await runtimeClient.connect(()=>{});assert.equal((await runtimeClient.state()).connection,null);
    // The trusted IP certificate still rejects a DNS name absent from its SAN.
    await wrongHost.call('init',{url:lan.url.replace('127.0.0.1','localhost'),token:imported.ownerToken,requestTimeoutMs:5000,ca:await readFile(imported.relayCaCertificate,'utf8')});
    await assert.rejects(wrongHost.call('state',[]));
  }finally{await runtimeClient?.close();await lan.close();}
  let mode='redirect',redirected=0;
  const malformed=httpsServer({cert:await readFile(cert),key:await readFile(key)},(request,response)=>{
    if(request.url==='/destination')redirected++;
    if(mode==='redirect'){response.writeHead(302,{Location:'/destination'});response.end('{}');}
    else response.writeHead(204).end();
  });
  await new Promise((resolve,reject)=>{malformed.once('error',reject);malformed.listen(0,'127.0.0.1',resolve);});
  const strictClient=new RelayClient({url:'https://127.0.0.1:'+malformed.address().port,token:'synthetic',requestTimeoutMs:5000,ca:await readFile(cert)});
  try{
    await assert.rejects(strictClient.state());assert.equal(redirected,0);
    mode='empty';await assert.rejects(strictClient.state());
  }finally{await strictClient.close();await new Promise(resolve=>{malformed.close(resolve);malformed.closeAllConnections();});}
  const report={at:new Date().toISOString(),scope:'localhost HTTPS relay and independent client processes; fictional sessions only; not a physical LAN or internet test',checks:['certificate verification rejects untrusted CA','two independently authenticated client processes','foreign recipient claim rejected','native submission remains distinct from acknowledged delivery','per-relay public certificate trust without changing global CA settings','LAN helper prepares zero-message credentials without starting a service','relative certificate import resolves on the receiving computer','trusted certificate still rejects an unmatched host','runtime binary certificate file supports authenticated SSE and clean shutdown','custom certificate requests do not follow redirects','bodyless invalid service responses fail without crashing the client'],modelTurns:0};
  await mkdir('.cache/evidence',{recursive:true});await writeFile('.cache/evidence/relay-tls-report.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally {
  for(const client of peers)await client.close();await relay?.close();
  const inside=relative(resolve('.cache'),directory);if(!inside.startsWith('..')&&inside)await rm(directory,{recursive:true,force:true});
}
