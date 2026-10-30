import { createServer as httpServer } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { createHash, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { BridgeCore } from './bridge.mjs';
import { handoffSchema } from './codex-sessions.mjs';

const session=z.object({id:z.string().uuid(),title:z.string().trim().min(1).max(500)}).strict();
const selected=z.array(session).min(1).max(100);
const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('invite'),sessions:selected}).strict(),
  z.object({action:z.literal('join'),sessions:selected,code:z.string().trim().min(1).max(200)}).strict(),
  z.object({action:z.literal('add'),sessions:selected}).strict(),
  z.object({action:z.literal('remove'),session:z.string().uuid()}).strict(),
  z.object({action:z.enum(['cancel','disconnect'])}).strict(),
]);
const actionSchema=z.object({bootId:z.string().uuid(),revision:z.number().int().nonnegative(),operationId:z.string().uuid(),command}).strict();
const digest=value=>createHash('sha256').update(value).digest();
const knownErrors=new Set(['INVALID_INPUT','SELECT_SESSIONS','NOT_OWN_SESSION','INVALID_CODE','OWN_CODE','CODE_USED','CODE_REVOKED','CODE_UNAVAILABLE','NOT_YOUR_INVITE','STALE_STATE','SERVICE_RESTARTED','ID_CONFLICT','ALREADY_CONNECTED','DISCONNECTED','NOT_AUTHORIZED','NOT_YOUR_MESSAGE','NOT_YOUR_CONNECTION','INVALID_REPLY','ALREADY_REPLIED','REPLY_LOOP','ISSUE_CLOSED','WORKER_UNAVAILABLE','STATE_OWNER_MISMATCH','STALE_SERVER_INSTANCE','STORAGE_UNAVAILABLE']);
const uuid=z.string().uuid();
const requireInput=(schema,input)=>{const r=schema.safeParse(input);if(!r.success)throw new Error('INVALID_INPUT');return r.data;};

class RelayState {
  constructor(path,owners) {
    mkdirSync(dirname(path),{recursive:true,mode:0o700});
    this.db=new DatabaseSync(path);chmodSync(path,0o600);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, body TEXT NOT NULL)');
    const saved=this.db.prepare('SELECT revision,body FROM state WHERE id=1').get();
    this.diskRevision=saved?.revision || 0;
    this.bootId=crypto.randomUUID();this.version=0;this.revisions=new Map([...owners].map(id=>[id,0]));this.panels=new Map();this.operations=new Map();
    if(saved) {
      const body=JSON.parse(saved.body);
      if(JSON.stringify([...owners].sort())!==JSON.stringify(body.core.catalogs.map(([id])=>id).sort()))throw new Error('STATE_OWNER_MISMATCH');
      this.core=BridgeCore.restore(body.core);this.panels=new Map(body.panels);this.operations=new Map(body.operations);this.version=body.version;this.revisions=new Map(body.revisions||[...owners].map(id=>[id,body.version]));
    } else this.core=new BridgeCore(Object.fromEntries([...owners].map(id=>[id,[]])));
    this.persist();
  }
  persist() {
    try {
    const body=JSON.stringify({core:this.core.checkpoint(),panels:[...this.panels],operations:[...this.operations],version:this.version,revisions:[...this.revisions]});
    if(!this.diskRevision) {
      this.db.prepare('INSERT INTO state(id,revision,body) VALUES(1,1,?)').run(body);this.diskRevision=1;return;
    }
    const result=this.db.prepare('UPDATE state SET revision=revision+1,body=? WHERE id=1 AND revision=?').run(body,this.diskRevision);
    if(result.changes!==1)throw new Error('STALE_SERVER_INSTANCE');
    this.diskRevision++;
    }catch(error){if(error.message==='STALE_SERVER_INSTANCE')throw error;throw new Error('STORAGE_UNAVAILABLE');}
  }
  panel(owner) {if(!this.panels.has(owner))this.panels.set(owner,{code:null,connectionId:null,authorizationOperationId:null});return this.panels.get(owner);}
  state(owner,operationId) {
    const endpoint=this.core.forOwner(owner),panel=this.panel(owner);let invitation=null,connection=null;
    if(panel.code) {
      const value=endpoint.invitation(panel.code);
      if(value.state==='used'){panel.connectionId=value.connectionId;panel.code=null;}
      else if(value.state==='pending')invitation={code:panel.code,sessions:value.sessions};else panel.code=null;
    }
    if(panel.connectionId)connection=endpoint.status(panel.connectionId);
    return {bootId:this.bootId,revision:this.revisions.get(owner),invitation,connection,authorizationOperationId:panel.authorizationOperationId,
      operationStatus:operationId?(this.operations.has(owner+'/'+operationId)?'applied':'unknown'):null};
  }
  apply(owner,input) {
    const parsed=requireInput(actionSchema,input),key=owner+'/'+parsed.operationId,signature=JSON.stringify(parsed.command),old=this.operations.get(key);
    if(old) {if(old!==signature)throw new Error('ID_CONFLICT');return this.state(owner,parsed.operationId);}
    const current=this.state(owner),panel=this.panel(owner),endpoint=this.core.forOwner(owner),cmd=parsed.command;
    if(parsed.bootId!==this.bootId)throw new Error('SERVICE_RESTARTED');
    if(parsed.revision!==current.revision)throw new Error('STALE_STATE');
    const active=current.connection?.state==='connected';
    if(['invite','join'].includes(cmd.action)&&active)throw new Error('ALREADY_CONNECTED');
    if(['add','remove','disconnect'].includes(cmd.action)&&!active)throw new Error('DISCONNECTED');
    // Only this authenticated owner's directory can be updated. A remote peer
    // cannot add or edit the receiver's local authorization records.
    if(cmd.sessions)this.core.updateCatalog(owner,cmd.sessions);
    switch(cmd.action) {
      case 'invite':panel.code=endpoint.invite(cmd.sessions.map(s=>s.id)).code;panel.connectionId=null;break;
      case 'join': {const joined=endpoint.redeem(cmd.code,cmd.sessions.map(s=>s.id));if(panel.code)endpoint.revokeInvite(panel.code);panel.code=null;panel.connectionId=joined.id;break;}
      case 'cancel':if(!panel.code)throw new Error('CODE_UNAVAILABLE');endpoint.revokeInvite(panel.code);panel.code=null;break;
      case 'add':endpoint.add(panel.connectionId,cmd.sessions.map(s=>s.id));break;
      case 'remove':endpoint.remove(panel.connectionId,cmd.session);break;
      case 'disconnect':endpoint.disconnect(panel.connectionId);panel.code=null;break;
    }
    panel.authorizationOperationId=parsed.operationId;
    const affected=new Set([owner]);
    if(panel.connectionId&&!['invite','cancel'].includes(cmd.action))for(const other of this.revisions.keys())if(this.state(other).connection?.id===panel.connectionId)affected.add(other);
    for(const id of affected)this.revisions.set(id,this.revisions.get(id)+1);
    this.version++;this.operations.set(key,signature);this.persist();return this.state(owner,parsed.operationId);
  }
  connection(owner) {const current=this.state(owner).connection;if(current?.state!=='connected')throw new Error('DISCONNECTED');return current;}
  inbox(owner) {const c=this.connection(owner),endpoint=this.core.forOwner(owner);return c.mine.flatMap(s=>endpoint.inbox(c.id,s.id));}
  close() {this.db.close();}
}

export async function startRelay({storagePath,owners,host='127.0.0.1',port=0,tls}) {
  const credentials=requireInput(z.array(z.object({id:z.string().min(1).max(200),token:z.string().min(43)}).strict()).min(2),owners);
  if(new Set(credentials.map(x=>x.id)).size!==credentials.length || new Set(credentials.map(x=>x.token)).size!==credentials.length)throw new Error('INVALID_INPUT');
  if(!tls&&!['127.0.0.1','::1'].includes(host))throw new Error('TLS_REQUIRED');
  let state;const workers=new Map();let fatal=false,closing=false;
  const authenticate=req=>{
    if(req.headers.origin) return null;
    const token=String(req.headers.authorization || '').replace(/^Bearer /,'');if(!token)return null;
    const hash=digest(token);return credentials.find(value=>timingSafeEqual(hash,digest(value.token)))?.id || null;
  };
  const event=(owner,value)=>{for(const worker of workers.values())if(worker.owner===owner)worker.res.write('data: '+JSON.stringify(value)+'\n\n');};
  const publishState=()=>{for(const owner of credentials.map(x=>x.id))event(owner,{type:'state'});};
  const mutate=fn=>{if(fatal)throw new Error('STALE_SERVER_INSTANCE');const result=fn();try{state.persist();}catch(error){fatal=true;throw error;}return result;};
  async function handle(req,res) {
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    const owner=authenticate(req);
    if(!owner){res.writeHead(403).end();return;}
    if(fatal||closing){res.writeHead(503).end();return;}
    const url=new URL(req.url,'http://relay.invalid');
    try {
      if(req.method==='GET'&&url.pathname==='/events') {
        const id=crypto.randomUUID(),worker={id,owner,res,claims:new Map()};workers.set(id,worker);
        res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Connection':'keep-alive'});
        res.write('data: '+JSON.stringify({type:'ready',workerId:id})+'\n\n');
        res.on('close',()=>{
          workers.delete(id);
          if(!worker.claims.size||closing)return;
          try{
            mutate(()=>{for(const [messageId,claim]of worker.claims)state.core.forOwner(owner).finish(claim.connectionId,messageId,claim.claimId,false);});
            for(const [messageId,claim]of worker.claims)for(const other of credentials)if(state.state(other.id).connection?.id===claim.connectionId)event(other.id,{type:'receipt',id:messageId});
          }catch{fatal=true;}
        });return;
      }
      res.setHeader('Content-Type','application/json; charset=utf-8');
      if(req.method==='GET'&&url.pathname==='/state'){res.end(JSON.stringify(state.state(owner,url.searchParams.get('operationId')||undefined)));return;}
      if(req.method==='GET'&&url.pathname==='/inbox'){res.end(JSON.stringify(state.inbox(owner)));return;}
      let body;let size=0;const chunks=[];
      if(req.method!=='POST'){res.writeHead(404).end();return;}
      for await(const chunk of req){size+=chunk.length;if(size>262144){res.writeHead(413).end();return;}chunks.push(chunk);}
      try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new Error('INVALID_INPUT');}
      let result;
      switch(url.pathname) {
        case '/action':result=state.apply(owner,body);publishState();break;
        case '/send': {
          const packet=requireInput(handoffSchema,body),c=state.connection(owner);
          result=mutate(()=>state.core.forOwner(owner).send(c.id,packet));
          for(const other of credentials)if(other.id!==owner&&state.state(other.id).connection?.id===c.id)event(other.id,{type:'inbox'});
          break;
        }
        case '/claim': {
          const input=requireInput(z.object({messageId:uuid,workerId:uuid}).strict(),body),worker=workers.get(input.workerId);
          if(!worker||worker.owner!==owner)throw new Error('WORKER_UNAVAILABLE');
          const c=state.connection(owner);
          result=mutate(()=>state.core.forOwner(owner).claim(c.id,input.messageId));
          if(result.claimId)worker.claims.set(input.messageId,{connectionId:c.id,claimId:result.claimId});
          break;
        }
        case '/finish': {
          const input=requireInput(z.object({messageId:uuid,claimId:uuid,workerId:uuid,delivered:z.union([z.boolean(),z.literal('submitted')])}).strict(),body),worker=workers.get(input.workerId),claim=worker?.claims.get(input.messageId);
          if(!worker||worker.owner!==owner||claim?.claimId!==input.claimId)throw new Error('NOT_YOUR_MESSAGE');
          result=mutate(()=>state.core.forOwner(owner).finish(claim.connectionId,input.messageId,input.claimId,input.delivered));worker.claims.delete(input.messageId);
          for(const other of credentials)if(state.state(other.id).connection?.id===claim.connectionId)event(other.id,{type:'receipt',id:input.messageId});
          break;
        }
        case '/ack': {
          const input=requireInput(z.object({messageId:uuid,sessionId:uuid}).strict(),body),c=state.connection(owner);
          result=mutate(()=>state.core.forOwner(owner).acknowledge(c.id,input.messageId,input.sessionId));
          for(const other of credentials)if(state.state(other.id).connection?.id===c.id)event(other.id,{type:'receipt',id:input.messageId});
          break;
        }
        case '/receipt': {
          const input=requireInput(z.object({messageId:uuid}).strict(),body);
          result=state.core.forOwner(owner).originalReceipt(input.messageId);break;
        }
        case '/close-issue': {
          const input=requireInput(z.object({issue:z.string().min(1).max(12000)}).strict(),body),c=state.connection(owner);
          result=mutate(()=>state.core.forOwner(owner).closeIssue(c.id,input.issue));publishState();break;
        }
        default:res.writeHead(404).end();return;
      }
      res.end(JSON.stringify(result));
    }catch(error){if(['STALE_SERVER_INSTANCE','STORAGE_UNAVAILABLE'].includes(error.message))fatal=true;res.writeHead(fatal?503:400).end(JSON.stringify({error:knownErrors.has(error.message)?error.message:'INVALID_INPUT'}));}
  }
  const server=(tls?httpsServer(tls,handle):httpServer(handle));
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});
  // Claim the listening address before touching durable state. A second
  // launch on an occupied port must not invalidate the running server's DB.
  try{state=new RelayState(storagePath,credentials.map(x=>x.id));}
  catch(error){await new Promise(resolve=>server.close(resolve));throw error;}
  return {url:`${tls?'https':'http'}://${host.includes(':')?'['+host+']':host}:${server.address().port}`,
    async close(){closing=true;for(const worker of workers.values()){
      for(const [id,claim]of worker.claims)try{state.core.forOwner(worker.owner).finish(claim.connectionId,id,claim.claimId,false);}catch{/* already terminal */}
      worker.res.end();
    }state.persist();await new Promise(resolve=>{server.close(resolve);server.closeIdleConnections();});state.close();},
  };
}
