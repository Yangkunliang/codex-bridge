import { AsyncLocalStorage } from 'node:async_hooks';
import { executorThread } from './executor-context.mjs';
import { createPanelService } from './panel-service.mjs';

// Local acceptance profiles are selected only from executor metadata and a
// private operator-written map. Tool arguments/UI input cannot choose an owner.
export function createRoutedRuntime({profiles,create}) {
  const contexts=new AsyncLocalStorage(),instances=new Map(),inactive=createPanelService();
  const selected=()=>contexts.getStore();
  const invoke=(name,...args)=>{
    const service=selected()?.service;
    if(typeof service?.[name]!=='function')throw new Error('ADAPTER_UNAVAILABLE');
    return service[name](...args);
  };
  const service={
    snapshot:(...args)=>selected()?invoke('snapshot',...args):{...inactive.snapshot(),notice:'请在参与协作的聊天中打开面板。本次本机验收仅在两条指定测试聊天中启用。'},
    mutate:(...args)=>invoke('mutate',...args),send:(...args)=>invoke('send',...args),receipt:(...args)=>invoke('receipt',...args),
    acknowledge:(...args)=>invoke('acknowledge',...args),closeIssue:(...args)=>invoke('closeIssue',...args),stop:(...args)=>invoke('stop',...args),
    get callerThreadId(){return selected()?.service.callerThreadId;},
    runtimeStatus:()=>selected()?.service.runtimeStatus()||{desktopConnected:false,relayConfigured:false,executorContextAvailable:false},
    async withContext(extra,callback){
      // Global sidebar calls may have no conversation. Never inherit the MCP
      // process's startup chat as the owner of an unbound app invocation.
      const id=executorThread(extra),path=id&&Object.hasOwn(profiles,id)?profiles[id]:null;
      if(!path)return contexts.run(null,callback);
      if(!instances.has(path))instances.set(path,Promise.resolve().then(()=>create(path,id)));
      const instance=await instances.get(path);
      return contexts.run(instance,()=>instance.service.withContext(extra,callback));
    },
  };
  return {service:Object.freeze(service),async close(){for(const value of instances.values()){const instance=await value.catch(()=>null);await instance?.close();}}};
}
