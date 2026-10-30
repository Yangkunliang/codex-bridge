import { panelMutationSchema } from './panel-service.mjs';

export function createLivePanelService({desktop,relay,authority,callerThreadId,maxDeliveries,fixture=false}) {
  if(!Number.isInteger(maxDeliveries)||maxDeliveries<0)throw new Error('DELIVERY_BUDGET_REQUIRED');
  const leases=new Map(),fallbackBootId=crypto.randomUUID();let view=null,catalog=[],working=null,closed=false,eventsPromise=null,drainAgain=false;
  const abortLeases=()=>{for(const controller of leases.values())controller.abort();leases.clear();};
  const caller=()=>typeof callerThreadId==='function'?callerThreadId():callerThreadId;
  const synchronize=async operationId=>{
    const requestedOperation=operationId || authority.read().pending?.operationId;
    const remote=await relay.state(requestedOperation);
    if(closed)return remote;
    if(view?.bootId===remote.bootId&&view.revision>remote.revision)return view;
    authority.reconcile(remote,requestedOperation);view=remote;
    return remote;
  };
  const leaseFor=body=>{
    if(maxDeliveries===0)return null;
    const local=authority.read(),connection=view?.connection;
    if(!relay.connected||!connection||connection.state!=='connected'||!authority.valid(connection.id,body.target))return null;
    if(!connection.peer.some(item=>item.id===body.source)||!connection.mine.some(item=>item.id===body.target))return null;
    const key=body.id,controller=new AbortController();leases.set(key,controller);
    return {scope:[connection.id,local.epoch].join('/'),signal:controller.signal,
      reserve:id=>authority.reserve(connection.id,body.target,local.epoch,id,maxDeliveries),
      valid:()=>relay.connected&&authority.valid(connection.id,body.target,local.epoch)&&!controller.signal.aborted};
  };
  async function drain() {
    if(working){drainAgain=true;return working;}
    working=(async()=>{
      do {
      drainAgain=false;
      if(maxDeliveries===0||!relay.connected||!authority.read().active||!caller())return;
      for(const body of await relay.inbox()) {
        if(closed||!relay.connected)break;
        const claim=await relay.claim(body.id);if(!claim.body)continue;
        let delivered=false;
        try {
          // The desktop adapter obtains an independent local lease. A relay
          // cannot authorize this machine by returning a forged grant list.
          const receipt=await desktop.deliver(claim.body);delivered=receipt.state==='delivered'?true:receipt.state==='accepted'?'submitted':false;
        }catch{/* preserve an unknown receipt; never retry native dispatch */}
        try{await relay.finish(body.id,claim.claimId,delivered);}catch{/* connection loss is unknown */}
        leases.delete(body.id);
      }
      }while(drainAgain&&!closed&&relay.connected);
    })();
    try{return await working;}finally{working=null;}
  }
  async function connect() {
    if(closed)throw new Error('SERVICE_STOPPED');
    if(relay.connected)return;
    if(eventsPromise)return eventsPromise;
    eventsPromise=relay.connect(event=>{
      if(closed)return;
      if(event.type==='state'){
        abortLeases();synchronize().then(()=>drain()).catch(()=>abortLeases());
      }else if(event.type==='inbox')drain().catch(()=>abortLeases());
    },()=>{abortLeases();view=null;}).finally(()=>{eventsPromise=null;});
    await eventsPromise;
  }
  async function snapshot(operationId) {
    let remote;
    try{catalog=await desktop.catalog();await connect();remote=await synchronize(operationId);}
    catch{return {available:false,fixture,catalog,bootId:view?.bootId||fallbackBootId,revision:view?.revision||0,connection:null,invitation:null,operationStatus:operationId?'unknown':null,pendingOperationId:authority.read().pending?.operationId||null,hasLocalAuthorization:authority.read().allowed.length>0,localStopAvailable:true,notice:'连接暂时不可用，本机未新增授权。可核对状态或停止本机协作。',deliveryLimit:maxDeliveries,authorizationEpoch:authority.read().epoch};}
    const local=authority.read();
    const connection=remote.connection?.state==='disconnected'?{...remote.connection,mine:[],peer:[]}:remote.connection&&local.active?{...remote.connection,mine:remote.connection.mine.filter(item=>local.allowed.includes(item.id))}:null;
    // Only a previously confirmed local invite may be displayed/redeemed.
    const invitation=!local.pending&&local.waiting&&local.confirmedOperationId===remote.authorizationOperationId?remote.invitation:null;
    return {...remote,available:true,fixture,catalog,connection,invitation,pendingOperationId:local.pending?.operationId||null,hasLocalAuthorization:local.allowed.length>0,localStopAvailable:true,deliveryLimit:maxDeliveries,authorizationEpoch:local.epoch};
  }
  async function mutate(input,{humanConfirmed=false,authorizationEpoch}={}) {
    const value=panelMutationSchema.parse(input),known=authority.decision(value.operationId);
    if(known) {
      if(known.command!==JSON.stringify(value.command))throw new Error('ID_CONFLICT');
      // An already staged unknown operation is reconciled, never submitted twice.
      return snapshot(value.operationId);
    }
    const current=await snapshot(),cmd=value.command;
    if(!current.available)throw new Error('RELAY_UNAVAILABLE');
    if(value.bootId!==current.bootId)throw new Error('SERVICE_RESTARTED');
    if(value.revision!==current.revision)throw new Error('STALE_STATE');
    if(authorizationEpoch!==authority.read().epoch)throw new Error('STALE_STATE');
    const items=new Map(catalog.map(item=>[item.id,item]));
    if(cmd.sessions?.some(id=>!items.has(id)))throw new Error('NOT_OWN_SESSION');
    authority.stage(value.operationId,cmd,{humanConfirmed});abortLeases();
    const remoteCommand={...cmd,...(cmd.sessions?{sessions:cmd.sessions.map(id=>items.get(id))}:{})};
    try {
      const remote=await relay.action({...value,command:remoteCommand});authority.reconcile(remote,value.operationId);view=remote;
    }catch(error) {
      // Explicit protocol rejections have not applied; transport failures keep
      // the local operation locked for readback. Never automatically resubmit.
      if(['INVALID_INPUT','INVALID_CODE','OWN_CODE','CODE_USED','CODE_REVOKED','CODE_UNAVAILABLE','STALE_STATE','SERVICE_RESTARTED','ALREADY_CONNECTED','DISCONNECTED','NOT_AUTHORIZED','NOT_OWN_SESSION'].includes(error.message))authority.reject(value.operationId);
      throw error;
    }
    await drain();return snapshot(value.operationId);
  }
  async function send(packet) {
    if(maxDeliveries===0)throw new Error('DELIVERY_DISABLED');
    await synchronize();const local=authority.read(),c=view?.connection;
    if(!relay.connected||!c||!authority.valid(c.id,caller())||packet.source!==caller())throw new Error('NOT_AUTHORIZED');
    if(!c.peer.some(item=>item.id===packet.target))throw new Error('NOT_AUTHORIZED');
    return relay.send(packet);
  }
  return Object.freeze({snapshot,mutate,send,leaseFor,get callerThreadId(){return caller();},
    async receipt(messageId){return relay.receipt(messageId);},
    async acknowledge(messageId){await synchronize();if(!authority.valid(view?.connection?.id,caller()))throw new Error('NOT_AUTHORIZED');return relay.acknowledge(messageId,caller());},
    async closeIssue(issue){await synchronize();if(!authority.valid(view?.connection?.id,caller()))throw new Error('NOT_AUTHORIZED');return relay.closeIssue(issue);},
    async stop(){
      authority.stop();abortLeases();
      try{const remote=await relay.state();if(remote.connection?.state==='connected'||remote.invitation){await relay.action({bootId:remote.bootId,revision:remote.revision,operationId:crypto.randomUUID(),command:{action:remote.connection?.state==='connected'?'disconnect':'cancel'}});}}
      catch{/* local authority is already stopped; never pretend the peer acknowledged */}
      return {state:'stopped'};
    },
    async start(){await connect();await synchronize();await drain();},
    async close(){closed=true;abortLeases();await relay.close();await working;await desktop.close();authority.close();},
  });
}
