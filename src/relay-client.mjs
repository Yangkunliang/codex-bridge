import { z } from 'zod';

export class RelayClient {
  #url; #token; #timeout; #controller; #eventsTask; #workerId=null; #beforeConnect;
  constructor({url,token,requestTimeoutMs,beforeConnect}) {
    const endpoint=new URL(url);
    if(endpoint.username||endpoint.password||endpoint.search||endpoint.hash||endpoint.pathname!=='/')throw new Error('INVALID_RELAY_URL');
    if(endpoint.protocol!=='https:' && !(endpoint.protocol==='http:'&&['127.0.0.1','[::1]'].includes(endpoint.hostname)))throw new Error('TLS_REQUIRED');
    if(!token||!Number.isFinite(requestTimeoutMs)||requestTimeoutMs<=0)throw new Error('INVALID_RELAY_CONFIG');
    this.#url=endpoint.origin;this.#token=token;this.#timeout=requestTimeoutMs;this.#beforeConnect=beforeConnect;
  }
  get connected(){return this.#workerId!==null;}
  async #request(path,body,signal) {
    const response=await fetch(this.#url+path,{method:body===undefined?'GET':'POST',redirect:'error',headers:{Authorization:'Bearer '+this.#token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(this.#timeout)]):AbortSignal.timeout(this.#timeout)});
    if(!response.ok){let code='RELAY_UNAVAILABLE';try{code=(await response.json()).error||code;}catch{}throw new Error(code);}
    return response.json();
  }
  state(operationId){return this.#request('/state'+(operationId?'?operationId='+encodeURIComponent(operationId):''));}
  action(input){return this.#request('/action',input);}
  send(packet){return this.#request('/send',packet);}
  inbox(){return this.#request('/inbox');}
  claim(messageId){if(!this.#workerId)throw new Error('WORKER_UNAVAILABLE');return this.#request('/claim',{messageId,workerId:this.#workerId});}
  finish(messageId,claimId,delivered){if(!this.#workerId)throw new Error('WORKER_UNAVAILABLE');return this.#request('/finish',{messageId,claimId,delivered,workerId:this.#workerId});}
  receipt(messageId){return this.#request('/receipt',{messageId});}
  acknowledge(messageId,sessionId){return this.#request('/ack',{messageId,sessionId});}
  closeIssue(issue){return this.#request('/close-issue',{issue});}
  async connect(onEvent,onDisconnect=()=>{}) {
    if(this.#workerId)return;
    await this.#beforeConnect?.();
    this.#controller=new AbortController();
    let readyResolve,readyReject;
    const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
    const timer=setTimeout(()=>{readyReject(new Error('RELAY_CONNECTION_TIMEOUT'));this.#controller.abort();},this.#timeout);
    this.#eventsTask=(async()=>{
      try {
        const response=await fetch(this.#url+'/events',{redirect:'error',headers:{Authorization:'Bearer '+this.#token},signal:this.#controller.signal});
        if(!response.ok||!response.body)throw new Error('RELAY_UNAVAILABLE');
        const decoder=new TextDecoder();let buffer='';
        for await(const chunk of response.body) {
          buffer+=decoder.decode(chunk,{stream:true});if(buffer.length>262144)throw new Error('INVALID_RELAY_EVENT');
          let end;
          while((end=buffer.indexOf('\n\n'))!==-1) {
            const frame=buffer.slice(0,end);buffer=buffer.slice(end+2);
            if(!frame.startsWith('data: '))continue;
            const event=JSON.parse(frame.slice(6));
            if(event.type==='ready') {
              this.#workerId=z.string().uuid().parse(event.workerId);clearTimeout(timer);readyResolve();
            } else if(['state','inbox','receipt'].includes(event.type))onEvent(event);
          }
        }
      }catch(error){readyReject(error);}
      finally{clearTimeout(timer);this.#workerId=null;onDisconnect();}
    })();
    await ready;
  }
  async close(){this.#controller?.abort();await this.#eventsTask;}
}
