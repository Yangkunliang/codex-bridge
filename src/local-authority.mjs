import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';

// Local human decisions are an independent boundary: a relay, including a
// compromised relay, cannot add a target to this machine's approved sessions.
export class LocalAuthority {
  constructor(path) {
    mkdirSync(dirname(path),{recursive:true,mode:0o700});this.db=new DatabaseSync(path);chmodSync(path,0o600);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS authority(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS decisions(id TEXT PRIMARY KEY, command TEXT NOT NULL, state TEXT NOT NULL); CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY, connection TEXT NOT NULL)');
    this.db.prepare('INSERT OR IGNORE INTO authority(id,body) VALUES(1,?)').run(JSON.stringify({allowed:[],connectionId:null,active:false,waiting:false,epoch:crypto.randomUUID(),confirmedOperationId:null,pending:null}));
  }
  read(){return JSON.parse(this.db.prepare('SELECT body FROM authority WHERE id=1').get().body);}
  #write(value){this.db.prepare('UPDATE authority SET body=? WHERE id=1').run(JSON.stringify(value));}
  #transaction(callback) {
    this.db.exec('BEGIN IMMEDIATE');
    try{const result=callback();this.db.exec('COMMIT');return result;}catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  decision(id){return this.db.prepare('SELECT command,state FROM decisions WHERE id=?').get(id);}
  stage(operationId,command,{humanConfirmed=false}={}) {
    const expansion=['invite','join','add'].includes(command.action);
    if(expansion&&!humanConfirmed)throw new Error('HUMAN_CONFIRMATION_REQUIRED');
    return this.#transaction(()=>{
      const signature=JSON.stringify(command),old=this.decision(operationId);
      if(old){if(old.command!==signature)throw new Error('ID_CONFLICT');return {duplicate:true,state:old.state};}
      const state=this.read();
      if(state.pending)throw new Error('OPERATION_PENDING');
      const before=structuredClone(state);
      switch(command.action) {
        case 'invite':case 'join':state.allowed=[...new Set(command.sessions)];state.connectionId=null;state.active=false;state.waiting=true;break;
        case 'add':state.allowed=[...new Set([...state.allowed,...command.sessions])];break;
        case 'remove':state.allowed=state.allowed.filter(id=>id!==command.session);break;
        case 'disconnect':case 'cancel':state.allowed=[];state.active=false;state.waiting=false;state.connectionId=null;break;
        default:throw new Error('INVALID_INPUT');
      }
      state.epoch=crypto.randomUUID();state.pending={operationId,before,action:command.action};
      this.db.prepare('INSERT INTO decisions VALUES(?,?,?)').run(operationId,signature,'pending');this.#write(state);
      return {duplicate:false};
    });
  }
  reject(operationId) {
    this.#transaction(()=>{
      const state=this.read();if(!state.pending||state.pending.operationId!==operationId)return;
      const restrict=['remove','disconnect','cancel'].includes(state.pending.action);
      const next=restrict?{...state,pending:null}:{...state.pending.before,epoch:crypto.randomUUID()};
      if(restrict){next.active=false;next.waiting=false;next.connectionId=null;}
      this.#write(next);this.db.prepare('UPDATE decisions SET state=? WHERE id=?').run('rejected',operationId);
    });
  }
  reconcile(remote,operationId) {
    return this.#transaction(()=>{
      const state=this.read();
      if(state.pending && operationId && state.pending.operationId===operationId && remote.operationStatus==='applied') {
        state.pending=null;state.confirmedOperationId=operationId;
        this.db.prepare('UPDATE decisions SET state=? WHERE id=?').run('applied',operationId);
      }
      if(!state.pending && state.confirmedOperationId===remote.authorizationOperationId) {
        const c=remote.connection;
        if(c?.state==='connected' && (state.waiting || state.connectionId===c.id)) {
          // The relay may publish fewer sessions, never more than this local
          // human decision. A mismatch disables dispatch until reconciled.
          if(c.mine.some(item=>!state.allowed.includes(item.id)))state.active=false;
          else{state.allowed=state.allowed.filter(id=>c.mine.some(item=>item.id===id));state.connectionId=c.id;state.active=true;state.waiting=false;}
        } else if(c?.state==='disconnected') {state.active=false;state.connectionId=null;state.waiting=false;}
      } else state.active=false;
      this.#write(state);return state;
    });
  }
  stop() {
    this.#transaction(()=>{
      const state=this.read();
      if(state.pending)this.db.prepare('UPDATE decisions SET state=? WHERE id=?').run('superseded',state.pending.operationId);
      this.#write({allowed:[],connectionId:null,active:false,waiting:false,epoch:crypto.randomUUID(),confirmedOperationId:null,pending:null});
    });
  }
  valid(connectionId,sessionId,epoch) {
    const state=this.read();return state.active&&!state.pending&&state.connectionId===connectionId&&state.allowed.includes(sessionId)&&(!epoch||state.epoch===epoch);
  }
  reserve(connectionId,sessionId,epoch,messageId,limit) {
    if(!Number.isInteger(limit)||limit<0)throw new Error('DELIVERY_BUDGET_REQUIRED');
    return this.#transaction(()=>{
      if(!this.valid(connectionId,sessionId,epoch))return false;
      if(this.db.prepare('SELECT id FROM attempts WHERE id=?').get(messageId))return false;
      const {count}=this.db.prepare('SELECT count(*) AS count FROM attempts WHERE connection=?').get(connectionId);
      if(count>=limit)return false;
      this.db.prepare('INSERT INTO attempts VALUES(?,?)').run(messageId,connectionId);return true;
    });
  }
  close(){this.db.close();}
}
