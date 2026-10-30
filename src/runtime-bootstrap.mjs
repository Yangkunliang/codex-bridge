import { readFile, mkdir } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { DesktopSessions, desktopBootstrap } from './desktop-sessions.mjs';
import { DeliveryJournal } from './delivery-journal.mjs';
import { LocalAuthority } from './local-authority.mjs';
import { RelayClient } from './relay-client.mjs';
import { createLivePanelService } from './live-panel-service.mjs';
import { createPanelService } from './panel-service.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { executorThread } from './executor-context.mjs';
import { createRoutedRuntime } from './runtime-router.mjs';
import { parseOwnerConfig } from './runtime-config.mjs';
import { ensureManagedRelay } from './managed-relay.mjs';

async function createOwnerRuntime(env=process.env) {
  let desktop,service,config,authority,relay;
  const contexts=new AsyncLocalStorage();let backgroundCaller=executorThread({},env.CODEX_THREAD_ID),activated=false;
  const caller=()=>contexts.getStore()?contexts.getStore().threadId:backgroundCaller;
  const runtime={desktopConnected:false,relayConfigured:false};
  try {
    const bootstrap=await desktopBootstrap(env);
    bootstrap.callerThreadId=caller;
    const home=env.CODEX_HOME || join(homedir(),'.codex');
    const configPath=env.CODEX_BRIDGE_CONFIG_PATH || join(home,'codex-bridge','owner.json');
    try{config=parseOwnerConfig(JSON.parse(await readFile(configPath,'utf8')));}catch(error){if(env.CODEX_BRIDGE_CONFIG_PATH||error.code!=='ENOENT')throw error;}
    let directory;
    if(config) {
      // Keep separate owners/relays independent even if the operator chose one
      // common state directory. No plaintext token is used in a filename.
      const namespace=createHash('sha256').update(config.relayUrl+'\0'+config.ownerToken).digest('hex').slice(0,32);
      directory=join(config.stateDirectory || join(home,'codex-bridge','state'),namespace);await mkdir(directory,{recursive:true,mode:0o700});
      authority=new LocalAuthority(join(directory,'authority.sqlite'));
      relay=new RelayClient({url:config.relayUrl,token:config.ownerToken,requestTimeoutMs:config.requestTimeoutMs,beforeConnect:config.managedRelay?()=>ensureManagedRelay(config):undefined,...(config.relayCaCertificate?{ca:await readFile(config.relayCaCertificate)}:{})});runtime.relayConfigured=true;
    }
    desktop=new DesktopSessions({bootstrap,requestTimeoutMs:config?.requestTimeoutMs||20000,
      journal:directory?new DeliveryJournal(join(directory,'deliveries')):undefined,authorize:body=>service?.leaseFor?.(body)||null});
    await desktop.open();runtime.desktopConnected=true;
    if(config?.allowedSessionIds){const catalog=desktop.catalog.bind(desktop),allowed=new Set(config.allowedSessionIds);desktop.catalog=async()=> (await catalog()).filter(item=>allowed.has(item.id));}
    if(config) {
      service=createLivePanelService({desktop,relay,authority,callerThreadId:caller,maxDeliveries:config.maxDeliveries});
      // Network unavailability is reported by the panel. It never restores a
      // local grant merely because a remote service claims one exists.
      await service.start().catch(()=>{});
    } else {
      const inactive=createPanelService();
      service={async snapshot(){return {...inactive.snapshot(),catalog:await desktop.catalog(),notice:'协作服务尚未配置。桌面聊天目录已接通，暂不能发起协作。'};},mutate:input=>inactive.mutate(input),async close(){await desktop.close();}};
    }
  } catch {
    await desktop?.close().catch(()=>{});await relay?.close().catch(()=>{});authority?.close();
    service=createPanelService();
  }
  const inactive=createPanelService();
  const bound=()=>!contexts.getStore()||Boolean(caller());
  const exposed=Object.defineProperties(Object.create(service),Object.fromEntries(Object.entries({
    snapshot:(...args)=>bound()?service.snapshot(...args):{...inactive.snapshot(),notice:'请在参与协作的聊天中打开面板，以确认本人的会话身份。'},
    runtimeStatus:()=>({...runtime,executorContextAvailable:Boolean(caller())}),
    withContext(extra,callback){
      const threadId=executorThread(extra);
      if(threadId&&!backgroundCaller)backgroundCaller=threadId;
      return contexts.run({threadId},async()=>{
        if(!activated&&threadId&&service.start){activated=true;await service.start().catch(()=>{});}
        return callback();
      });
    },
  }).map(([name,value])=>[name,{value,writable:true,enumerable:true}])));
  for(const name of ['mutate','send','receipt','acknowledge','closeIssue','stop'])if(typeof service[name]==='function')Object.defineProperty(exposed,name,{value:(...args)=>{
    if(!bound())throw new Error('ADAPTER_UNAVAILABLE');
    return service[name](...args);
  },enumerable:true});
  return {service:Object.freeze(exposed),async close(){await service.close?.();}};
}

export async function createRuntime(env=process.env) {
  const path=env.CODEX_BRIDGE_CONFIG_PATH||join(env.CODEX_HOME||join(homedir(),'.codex'),'codex-bridge','owner.json');
  let value;try{value=JSON.parse(await readFile(path,'utf8'));}catch{return createOwnerRuntime(env);}
  if(!Object.hasOwn(value,'chatProfiles'))return createOwnerRuntime(env);
  const route=z.object({schemaVersion:z.literal(1),chatProfiles:z.record(z.string().uuid(),z.string().refine(isAbsolute))}).strict().parse(value);
  if(Object.keys(route.chatProfiles).length!==2||new Set(Object.values(route.chatProfiles)).size!==2)throw new Error('INVALID_LOCAL_PROFILES');
  return createRoutedRuntime({profiles:route.chatProfiles,create:async(configPath,actualExecutorId)=>{
    const config=parseOwnerConfig(JSON.parse(await readFile(configPath,'utf8')));
    // This map exists only for no-message, same-computer panel acceptance.
    // It cannot be used to restore the consumed model-test budget.
    if(config.maxDeliveries!==0||config.allowedSessionIds?.length!==1||config.allowedSessionIds[0]!==actualExecutorId)throw new Error('INVALID_LOCAL_ACCEPTANCE_SCOPE');
    return createOwnerRuntime({...env,CODEX_BRIDGE_CONFIG_PATH:configPath,CODEX_THREAD_ID:actualExecutorId});
  }});
}
