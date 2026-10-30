import { z } from 'zod';
import {request as httpsRequest} from 'node:https';
import {Readable} from 'node:stream';

export class RelayClient {
  #url; #token; #timeout; #controller; #eventsTask; #workerId=null; #beforeConnect; #ca;
  constructor({url,token,requestTimeoutMs,beforeConnect,ca}) {
    const endpoint=new URL(url);
    if(endpoint.username||endpoint.password||endpoint.search||endpoint.hash||endpoint.pathname!=='/')throw new Error('INVALID_RELAY_URL');
    if(endpoint.protocol!=='https:' && !(endpoint.protocol==='http:'&&['127.0.0.1','[::1]'].includes(endpoint.hostname)))throw new Error('TLS_REQUIRED');
    if(ca!==undefined&&(endpoint.protocol!=='https:'||!(typeof ca==='string'||Buffer.isBuffer(ca))||!ca.length))throw new Error('INVALID_RELAY_CA');
    if(!token||!Number.isFinite(requestTimeoutMs)||requestTimeoutMs<=0)throw new Error('INVALID_RELAY_CONFIG');
    this.#url=endpoint.origin;this.#token=token;this.#timeout=requestTimeoutMs;this.#beforeConnect=beforeConnect;this.#ca=ca;
  }
  get connected(){return this.#workerId!==null;}
  async #fetch(path,options){
    if(this.#ca===undefined)return fetch(this.#url+path,{...options,redirect:'error'});
    // Trust is scoped to this explicitly configured relay. Node still checks
    // certificate validity and the requested host; redirects are not followed.
    return new Promise((resolve,reject)=>{
      const request=httpsRequest(this.#url+path,{method:options.method||'GET',headers:options.headers,signal:options.signal,ca:this.#ca,rejectUnauthorized:true},response=>{
        try{
          const empty=[204,205,304].includes(response.statusCode);if(empty)response.resume();
          resolve(new Response(empty?null:Readable.toWeb(response),{status:response.statusCode,headers:response.headers}));
        }catch(error){response.destroy();reject(error);}
      });
      request.on('error',reject);request.end(options.body);
    });
  }
  async #request(path,body,signal) {
    const response=await this.#fetch(path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+this.#token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(this.#timeout)]):AbortSignal.timeout(this.#timeout)});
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
        const response=await this.#fetch('/events',{headers:{Authorization:'Bearer '+this.#token},signal:this.#controller.signal});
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
