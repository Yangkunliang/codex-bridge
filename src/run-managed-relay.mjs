import { open,readFile,unlink } from 'node:fs/promises';
import { watch } from 'node:fs';
import { dirname,basename,isAbsolute } from 'node:path';
import { createHash,randomUUID } from 'node:crypto';
import { readManagedRelay,assertRelayNotStopped } from './managed-relay.mjs';
import { startRelay } from './relay-service.mjs';

const path=process.argv[2],nonce=randomUUID();let lock,relay,watcher,stopping=false;
const report=value=>{if(process.connected)process.send(value);};
const alive=pid=>{try{process.kill(pid,0);return true;}catch(error){return error.code!=='ESRCH';}};
async function release(){
  if(!lock)return;
  await lock.close();
  try{const current=JSON.parse(await readFile(path+'.lock','utf8'));if(current.nonce===nonce)await unlink(path+'.lock');}catch{/* Leave an ambiguous lock for operator review. */}
}
async function stop(){if(stopping)return;stopping=true;watcher?.close();await relay?.close();await release();process.exitCode=0;}
try{
  if(!path||!isAbsolute(path)||process.argv.length!==3)throw Error('INVALID_MANAGED_RELAY_PATH');
  await assertRelayNotStopped(path);const config=await readManagedRelay(path);
  const fingerprint=createHash('sha256').update(await readFile(path)).digest('hex');
  try{lock=await open(path+'.lock','wx',0o600);}catch(error){
    if(error.code!=='EEXIST')throw error;
    let previous;try{previous=JSON.parse(await readFile(path+'.lock','utf8'));}catch(error){if(!(error instanceof SyntaxError))throw error;report({busy:true});}
    if(previous){
    if(!Number.isInteger(previous.pid)||previous.pid<1||previous.fingerprint!==fingerprint||typeof previous.nonce!=='string')throw Error('MANAGED_RELAY_LOCK_INVALID');
    if(alive(previous.pid)){report({busy:true});process.exitCode=0;}
    else{
      let recovery;
      try{recovery=await open(path+'.recovery','wx',0o600);}catch(error){if(error.code!=='EEXIST')throw error;report({busy:true});}
      if(recovery)try{
        const latest=JSON.parse(await readFile(path+'.lock','utf8'));
        if(latest.nonce!==previous.nonce||alive(latest.pid))throw Error('MANAGED_RELAY_LOCK_CHANGED');
        await unlink(path+'.lock');
        try{lock=await open(path+'.lock','wx',0o600);}catch(error){if(error.code!=='EEXIST')throw error;report({busy:true});}
      }finally{await recovery.close();await unlink(path+'.recovery');}
    }
    }
  }
  if(lock){
    const publish=async ready=>{await lock.truncate(0);await lock.write(JSON.stringify({pid:process.pid,nonce,fingerprint,ready}),0,'utf8');await lock.sync();};
    await publish(false);await assertRelayNotStopped(path);
    relay=await startRelay(config);
    watcher=watch(dirname(path),(_event,name)=>{if([basename(path)+'.stop','.stop'].includes(String(name)))void assertRelayNotStopped(path).catch(()=>stop());});
    process.on('SIGINT',()=>void stop());process.on('SIGTERM',()=>void stop());
    await assertRelayNotStopped(path);await publish(true);report({ready:true});
  }
}catch(error){report({error:error.message==='LOCAL_RELAY_STOPPED'?'LOCAL_RELAY_STOPPED':'MANAGED_RELAY_START_FAILED'});await relay?.close().catch(()=>{});watcher?.close();await release();process.exitCode=1;}
