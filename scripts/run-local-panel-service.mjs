import { mkdir, writeFile, access,readFile } from 'node:fs/promises';
import { watch } from 'node:fs';
import { resolve, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { startRelay } from '../src/relay-service.mjs';
import { ensureManagedRelay } from '../src/managed-relay.mjs';
import { parseOwnerConfig } from '../src/runtime-config.mjs';

const [path,a,b,...rest]=process.argv.slice(2);
if(!path||rest.length>1||rest.some(option=>!['--resume','--prepare-only'].includes(option))||a===b||![a,b].every(id=>z.string().uuid().safeParse(id).success))throw new Error('Usage: node scripts/run-local-panel-service.mjs <private directory> <A chat UUID> <B chat UUID> [--prepare-only | --resume]');
const directory=resolve(path),names=['owner-a.json','owner-b.json','profiles.json','service-info.json','relay.json'];
if(rest.includes('--resume')){
  const route=JSON.parse(await readFile(join(directory,'profiles.json'),'utf8'));
  for(const id of [a,b]){
    if(route.chatProfiles?.[id]!==join(directory,id===a?names[0]:names[1]))throw Error('INVALID_LOCAL_PROFILES');
    const owner=parseOwnerConfig(JSON.parse(await readFile(route.chatProfiles[id],'utf8')));
    if(owner.maxDeliveries!==0||owner.allowedSessionIds?.length!==1||owner.allowedSessionIds[0]!==id||owner.managedRelay!==join(directory,'relay.json'))throw Error('INVALID_LOCAL_ACCEPTANCE_SCOPE');
    await ensureManagedRelay(owner);
  }
  console.log(JSON.stringify({ready:true,resumed:true,maxDeliveries:0,modelTurns:0}));
  process.exit(0);
}
await mkdir(directory,{recursive:true,mode:0o700});
for(const name of names)try{await access(join(directory,name));throw new Error('EXISTING_LOCAL_SETUP_NOT_OVERWRITTEN');}catch(error){if(error.code!=='ENOENT')throw error;}
const owners=['a','b'].map(id=>({id,token:randomBytes(32).toString('base64url')}));
const relay=await startRelay({storagePath:join(directory,'relay.sqlite'),owners});
try{
  const managedRelay=join(directory,'relay.json');
  await writeFile(managedRelay,JSON.stringify({storagePath:'./relay.sqlite',host:'127.0.0.1',port:Number(new URL(relay.url).port),owners},null,2),{flag:'wx',mode:0o600});
  for(let i=0;i<2;i++)await writeFile(join(directory,names[i]),JSON.stringify({relayUrl:relay.url,ownerToken:owners[i].token,maxDeliveries:0,requestTimeoutMs:20000,stateDirectory:join(directory,'state-'+owners[i].id),allowedSessionIds:[i?b:a],managedRelay},null,2),{flag:'wx',mode:0o600});
  await writeFile(join(directory,'profiles.json'),JSON.stringify({schemaVersion:1,chatProfiles:{[a]:join(directory,names[0]),[b]:join(directory,names[1])}},null,2),{flag:'wx',mode:0o600});
  const information={pid:process.pid,ready:!rest.includes('--prepare-only'),managed:true,relayUrl:relay.url,configPath:join(directory,'profiles.json'),maxDeliveries:0};
  await writeFile(join(directory,'service-info.json'),JSON.stringify(information,null,2),{flag:'wx',mode:0o600});
  console.log(JSON.stringify({ready:information.ready,prepared:true,configPath:information.configPath,maxDeliveries:0}));
}catch(error){await relay.close();throw error;}
if(rest.includes('--prepare-only')){await relay.close();console.log('Prepared only. The panel will start the local service on demand; no model calls.');process.exit(0);}
let stopping=false;const watcher=watch(directory,(_event,name)=>{if(String(name)==='.stop')void stop();});
async function stop(){if(stopping)return;stopping=true;watcher.close();await relay.close();console.log('Local panel acceptance service stopped.');}
process.on('SIGINT',()=>void stop());process.on('SIGTERM',()=>void stop());
