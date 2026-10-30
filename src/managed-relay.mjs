import { readFile,access } from 'node:fs/promises';
import { watch } from 'node:fs';
import { dirname,basename,resolve,join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { RelayClient } from './relay-client.mjs';

const active=new Map();
const localConfig=z.object({storagePath:z.string().min(1),host:z.enum(['127.0.0.1','::1']),port:z.number().int().min(1).max(65535),owners:z.array(z.object({id:z.string().min(1),token:z.string().min(43)}).strict()).min(2)}).strict();
export async function readManagedRelay(path){
  const config=localConfig.parse(JSON.parse(await readFile(path,'utf8')));
  return {...config,storagePath:resolve(dirname(path),config.storagePath)};
}
export async function assertRelayNotStopped(path){
  for(const stopFile of [path+'.stop',join(dirname(path),'.stop')]){
    try{await access(stopFile);}catch(error){if(error.code==='ENOENT')continue;throw error;}
    throw Error('LOCAL_RELAY_STOPPED');
  }
}
function refused(error){return Boolean(error&&(error.code==='ECONNREFUSED'||refused(error.cause)||error.errors?.some(refused)));}
async function probe(options){
  const client=new RelayClient({url:options.relayUrl,token:options.ownerToken,requestTimeoutMs:options.requestTimeoutMs});
  try{await client.state();return true;}catch(error){if(refused(error))return false;throw Error('MANAGED_RELAY_NOT_AUTHENTICATED');}finally{await client.close();}
}
// Wait for a concrete startup notification, not a polling/retry loop. A
// competing process owns the same exclusive lock and publishes readiness.
function waitReady(path,options){
  return new Promise((resolve,reject)=>{
    let busy=false,again=false,done=false;
    const finish=error=>{if(done)return;done=true;clearTimeout(timer);watcher.close();error?reject(error):resolve();};
    const inspect=async()=>{
      if(done)return;if(busy){again=true;return;}busy=true;
      try{
        await assertRelayNotStopped(path);
        const lock=JSON.parse(await readFile(path+'.lock','utf8'));
        if(lock.ready&&await probe(options))finish();
      }catch(error){if(error.message==='LOCAL_RELAY_STOPPED')finish(error);else if(!['ENOENT'].includes(error.code)&&!(error instanceof SyntaxError))finish(error);}
      finally{busy=false;if(again){again=false;void inspect();}}
    };
    const watcher=watch(dirname(path),(_event,name)=>{if([basename(path)+'.lock',basename(path)+'.stop','.stop'].includes(String(name)))void inspect();});
    const timer=setTimeout(()=>finish(Error('MANAGED_RELAY_START_TIMEOUT')),options.requestTimeoutMs);
    void inspect();
  });
}
async function validate(path,options){
  await assertRelayNotStopped(path);
  const config=await readManagedRelay(path),url=new URL(options.relayUrl);
  if(url.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(url.hostname)||url.pathname!=='/'||url.username||url.password||url.search||url.hash||Number(url.port)!==config.port||url.hostname.replaceAll(/[\[\]]/g,'')!==config.host||!config.owners.some(owner=>owner.token===options.ownerToken))throw Error('MANAGED_RELAY_CONFIG_MISMATCH');
}
async function start(path,options){
  if(await probe(options))return;
  const child=spawn(process.execPath,[fileURLToPath(new URL('./run-managed-relay.mjs',import.meta.url)),path],{detached:true,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
  try{
    const outcome=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>finish(Error('MANAGED_RELAY_START_TIMEOUT')),options.requestTimeoutMs);
      const finish=(error,result)=>{clearTimeout(timer);child.removeListener('message',message);child.removeListener('error',errorHandler);child.removeListener('exit',exit);error?reject(error):resolve(result);};
      const message=value=>value?.ready?finish(null,'ready'):value?.busy?finish(null,'busy'):finish(Error(value?.error==='LOCAL_RELAY_STOPPED'?'LOCAL_RELAY_STOPPED':'MANAGED_RELAY_START_FAILED'));
      const errorHandler=()=>finish(Error('MANAGED_RELAY_START_FAILED')),exit=()=>finish(Error('MANAGED_RELAY_START_FAILED'));
      child.once('message',message);child.once('error',errorHandler);child.once('exit',exit);
    });
    if(outcome==='busy')await waitReady(path,options);
    if(!await probe(options))throw Error('MANAGED_RELAY_START_FAILED');
  }finally{if(child.connected)child.disconnect();child.unref();}
}
export async function ensureManagedRelay(options){
  const path=options.managedRelay;
  if(!path)throw Error('MANAGED_RELAY_CONFIG_REQUIRED');
  // Validate every caller before sharing startup, including the endpoint that
  // will receive its credentials. A concurrent caller cannot borrow validation.
  await validate(path,options);
  let promise=active.get(path);const shared=Boolean(promise);
  if(!promise){promise=start(path,options).finally(()=>active.delete(path));active.set(path,promise);}
  await promise;
  await assertRelayNotStopped(path);
  if(shared&&!await probe(options))throw Error('MANAGED_RELAY_START_FAILED');
  // A stop requested while awaiting authentication takes priority over opening.
  await assertRelayNotStopped(path);
}
