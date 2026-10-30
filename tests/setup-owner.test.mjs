import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,writeFile,rm,readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setupOwner } from '../scripts/setup-owner.mjs';
import { parseOwnerConfig } from '../src/runtime-config.mjs';
import {createRelayFiles} from '../scripts/init-relay.mjs';
import {prepareLanRelay} from '../scripts/init-lan-relay.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

test('owner import validates before writing, refuses overwrite and explicitly backs up replacement',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bridge-owner-')),home=join(directory,'home'),source=join(directory,'own config.json');
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const config={relayUrl:'http://127.0.0.1:4444',ownerToken:'x'.repeat(43),maxDeliveries:0,requestTimeoutMs:1000};
  await writeFile(source,JSON.stringify({...config,maxDeliveries:-1}));await assert.rejects(setupOwner({source,home}));await assert.rejects(readdir(home),{code:'ENOENT'});
  await writeFile(source,JSON.stringify(config));const first=await setupOwner({source,home});assert.equal(first.maxDeliveries,0);assert.equal(JSON.stringify(first).includes(config.ownerToken),false);
  await assert.rejects(setupOwner({source,home}),{code:'EEXIST'});
  const next={...config,ownerToken:'y'.repeat(43)};await writeFile(source,JSON.stringify(next));const second=await setupOwner({source,home,replace:true});
  assert.deepEqual(JSON.parse(await readFile(second.backup,'utf8')),config);assert.deepEqual(JSON.parse(await readFile(second.destination,'utf8')),next);
});

test('owner setup rejects routing profiles, insecure remote relays and nonlocal automatic starts',()=>{
  const base={relayUrl:'https://relay.example.com',ownerToken:'x'.repeat(43),maxDeliveries:3,requestTimeoutMs:1000};
  assert.doesNotThrow(()=>parseOwnerConfig(base));
  assert.throws(()=>parseOwnerConfig({...base,relayUrl:'http://relay.example.com'}),/TLS_REQUIRED/);
  assert.throws(()=>parseOwnerConfig({...base,managedRelay:join(tmpdir(),'relay.json')}),/MANAGED_RELAY_MUST_BE_LOCAL/);
  assert.throws(()=>parseOwnerConfig({schemaVersion:1,chatProfiles:{}}));
  assert.throws(()=>parseOwnerConfig({...base,owner:'peer'}));
  assert.doesNotThrow(()=>parseOwnerConfig({...base,relayCaCertificate:join(tmpdir(),'public-relay-ca.pem')}));
  assert.throws(()=>parseOwnerConfig({...base,relayUrl:'http://127.0.0.1:8443',relayCaCertificate:join(tmpdir(),'public-relay-ca.pem')}),/CUSTOM_CA_REQUIRES_HTTPS/);
});

test('LAN and internet setup use explicit HTTPS endpoints, independent credentials and no automatic service start',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bridge network setup '));t.after(()=>rm(directory,{recursive:true,force:true}));
  for(const [name,url] of [['LAN','https://192.0.2.10:8443'],['internet','https://bridge.example.com']]){
    const output=join(directory,name),result=await createRelayFiles({output,url,port:8443,maxDeliveries:0});
    const a=JSON.parse(await readFile(join(output,'owner-a.json'),'utf8')),b=JSON.parse(await readFile(join(output,'owner-b.json'),'utf8'));
    assert.equal(a.relayUrl,url);assert.equal(b.relayUrl,url);assert.notEqual(a.ownerToken,b.ownerToken);assert.equal(result.networkStarted,false);assert.equal(result.modelTurns,0);
    assert.equal(JSON.stringify(result).includes(a.ownerToken),false);
    await assert.rejects(createRelayFiles({output,url,port:8443,maxDeliveries:0}),/REFUSE_TO_OVERWRITE/);
    assert.equal(JSON.parse(await readFile(join(output,'owner-a.json'),'utf8')).ownerToken,a.ownerToken);
  }
});

test('network setup rejects insecure listeners and incomplete TLS before writing owner files',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bridge network invalid ')),output=join(directory,'not-created');t.after(()=>rm(directory,{recursive:true,force:true}));
  const base={output,url:'https://bridge.example.com',port:8443,maxDeliveries:0};
  await assert.rejects(createRelayFiles({...base,host:'0.0.0.0'}),/NONLOCAL_LISTENER_REQUIRES_TLS/);
  await assert.rejects(createRelayFiles({...base,tlsCert:'missing-cert.pem'}),/TLS_CERTIFICATE_AND_KEY_REQUIRED/);
  await assert.rejects(createRelayFiles({...base,url:'http://192.0.2.10'}),/TLS_REQUIRED/);
  await assert.rejects(prepareLanRelay({...base,host:'invalid,host',openssl:'must-not-run'}),/INVALID_LAN_HOST/);
  await assert.rejects(readdir(output),{code:'ENOENT'});
});

test('invalid imported relay certificates leave owner state untouched',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bridge cert invalid ')),home=join(directory,'home'),source=join(directory,'owner.json');t.after(()=>rm(directory,{recursive:true,force:true}));
  await writeFile(join(directory,'relay-ca.pem'),'not a certificate');
  await writeFile(source,JSON.stringify({relayUrl:'https://bridge.example.com',ownerToken:'x'.repeat(43),maxDeliveries:0,requestTimeoutMs:1000,relayCaCertificate:'./relay-ca.pem'}));
  await assert.rejects(setupOwner({source,home}));await assert.rejects(readdir(home),{code:'ENOENT'});
});

test('setup CLI accepts relocated paths with spaces and local setup generates independent zero-message credentials',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bridge setup 目录 ')),privateDirectory=join(directory,'private config'),home=join(directory,'Codex home');
  t.after(()=>rm(directory,{recursive:true,force:true}));const exec=promisify(execFile);
  const initialized=await exec(process.execPath,['scripts/init-relay.mjs',privateDirectory,'http://127.0.0.1:45678','45678','0','--managed-local']);
  const a=parseOwnerConfig(JSON.parse(await readFile(join(privateDirectory,'owner-a.json'),'utf8'))),b=parseOwnerConfig(JSON.parse(await readFile(join(privateDirectory,'owner-b.json'),'utf8')));
  assert.notEqual(a.ownerToken,b.ownerToken);assert.equal(a.managedRelay,join(privateDirectory,'relay.json'));assert.equal(a.maxDeliveries,0);assert.equal(initialized.stdout.includes(a.ownerToken),false);
  const imported=await exec(process.execPath,['scripts/setup-owner.mjs',join(privateDirectory,'owner-a.json'),'--home',home]);
  assert.equal(imported.stdout.includes(a.ownerToken),false);assert.deepEqual(JSON.parse(await readFile(join(home,'codex-bridge','owner.json'),'utf8')),a);
  await assert.rejects(exec(process.execPath,['scripts/init-relay.mjs',privateDirectory,'http://127.0.0.1:45678','45678','0','--managed-local']));
});
