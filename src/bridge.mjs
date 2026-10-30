// Transport-independent authorization core. Only a trusted bootstrap may select
// owners/catalogs. Network authentication, durability and human consent belong
// to the enclosing service; never expose forOwner/checkpoint to a remote peer.
const copy = value => structuredClone(value);
const fail = code => { throw new Error(code); };
const text = value => typeof value === 'string' && value.trim() ? value.trim() : fail('INVALID_INPUT');
const normalizeCode = value => text(value).replaceAll('-', '').toUpperCase();

export class BridgeCore {
  #catalogs; #invites = new Map(); #connections = new Map(); #endpoints = new Map();
  constructor(catalogs) {
    this.#catalogs = new Map(Object.entries(copy(catalogs)).map(([owner, items]) => [owner, new Map(items.map(item => [text(item.id), { id: item.id, title: text(item.title) }]))]));
  }
  forOwner(owner) {
    if (!this.#catalogs.has(owner)) fail('UNKNOWN_OWNER');
    if (!this.#endpoints.has(owner)) this.#endpoints.set(owner, Object.freeze({
      catalog: () => copy([...this.#catalogs.get(owner).values()]),
      invite: sessions => this.#invite(owner, sessions),
      revokeInvite: code => this.#revokeInvite(owner, code),
      invitation: code => this.#invitation(owner, code),
      redeem: (code, sessions) => this.#redeem(owner, code, sessions),
      status: id => this.#status(owner, id),
      add: (id, sessions) => this.#add(owner, id, sessions),
      remove: (id, session) => this.#remove(owner, id, session),
      disconnect: id => this.#disconnect(owner, id),
      send: (id, message) => this.#send(owner, id, message),
      inbox: (id, session) => this.#inbox(owner, id, session),
      deliver: (id, messageId, adapter) => this.#deliver(owner, id, messageId, adapter),
      receipt: (id, messageId) => this.#receipt(owner, id, messageId),
      originalReceipt: messageId => {
        for(const c of this.#connections.values())if(c.grants.has(owner)&&c.messages.has(messageId))return this.#receipt(owner,c.id,messageId);
        fail('NOT_YOUR_MESSAGE');
      },
      closeIssue: (id, issue) => this.#closeIssue(owner, id, issue),
      claim: (id, messageId) => this.#claim(owner,id,messageId),
      finish: (id, messageId, claimId, delivered) => this.#finish(owner,id,messageId,claimId,delivered),
      acknowledge: (id,messageId,session) => this.#acknowledge(owner,id,messageId,session),
    }));
    return this.#endpoints.get(owner);
  }
  updateCatalog(owner,items) {
    const catalog=this.#catalogs.get(owner);if(!catalog)fail('UNKNOWN_OWNER');
    // Refresh titles and discovered sessions without implicitly revoking an
    // existing grant when a recent-only native directory omits an older chat.
    for(const item of items)catalog.set(text(item.id),{id:text(item.id),title:text(item.title)});
  }
  checkpoint() {
    return copy({version:1,catalogs:[...this.#catalogs].map(([owner,items])=>[owner,[...items.values()]]),invites:[...this.#invites],
      connections:[...this.#connections].map(([id,c])=>[id,{...c,grants:[...c.grants].map(([owner,g])=>[owner,[...g]]),closed:[...c.closed],
        messages:[...c.messages].map(([key,{controller,...m}])=>[key,m])}])});
  }
  static restore(state) {
    if(state?.version!==1 || !Array.isArray(state.catalogs) || !Array.isArray(state.invites) || !Array.isArray(state.connections))fail('INVALID_CHECKPOINT');
    const core=new BridgeCore(Object.fromEntries(state.catalogs));
    core.#invites=new Map(copy(state.invites));
    core.#connections=new Map(copy(state.connections).map(([id,c])=>[id,{...c,grants:new Map(c.grants.map(([owner,g])=>[owner,new Map(g)])),closed:new Set(c.closed),
      messages:new Map(c.messages.map(([key,m])=>[key,{...m,state:m.state==='delivering'?'unknown':m.state,controller:new AbortController()}]))}]));
    // A partial or inconsistent local checkpoint must fail shut, not grant an
    // unknown owner or recreate a queue with different authorization versions.
    for(const [id,c] of core.#connections) {
      if(id!==c.id || typeof c.active!=='boolean' || c.grants.size!==2 || [...c.grants.keys()].some(owner=>!core.#catalogs.has(owner)))fail('INVALID_CHECKPOINT');
      for(const [owner,grants] of c.grants)for(const [session,version] of grants)if(!core.#catalogs.get(owner).has(session)||typeof version!=='string')fail('INVALID_CHECKPOINT');
      for(const [key,m]of c.messages){
        if(!c.grants.has(m.owner)||!c.grants.has(m.peer)||m.owner===m.peer||!m.sourceGrant||!m.targetGrant||!['queued','delivering','submitted','delivered','unknown','cancelled'].includes(m.state))fail('INVALID_CHECKPOINT');
        if(core.#message(m.body).id!==key)fail('INVALID_CHECKPOINT');
      }
      core.#cancelInvalid(c);
    }
    for(const invite of core.#invites.values())if(!core.#catalogs.has(invite.owner)||!['pending','revoked','used'].includes(invite.state)||!Array.isArray(invite.sessions)||invite.sessions.some(id=>!core.#catalogs.get(invite.owner).has(id)))fail('INVALID_CHECKPOINT');
    return core;
  }
  #selection(owner, sessions) {
    if (!Array.isArray(sessions) || !sessions.length) fail('SELECT_SESSIONS');
    const ids = [...new Set(sessions.map(text))];
    if (ids.some(id => !this.#catalogs.get(owner).has(id))) fail('NOT_OWN_SESSION');
    return ids;
  }
  #invite(owner, sessions) {
    const ids = this.#selection(owner, sessions);
    for (const invitation of this.#invites.values()) if (invitation.owner === owner && invitation.state === 'pending') invitation.state = 'revoked';
    const code = crypto.randomUUID().replaceAll('-', '').toUpperCase();
    this.#invites.set(code, { owner, sessions: ids, state: 'pending' });
    return { code, sessions: ids, state: 'pending' };
  }
  #revokeInvite(owner, code) {
    const invite = this.#invites.get(normalizeCode(code));
    if (!invite || invite.owner !== owner) fail('NOT_YOUR_INVITE');
    if (invite.state !== 'pending') fail('CODE_UNAVAILABLE');
    invite.state = 'revoked'; return { state: 'revoked' };
  }
  #invitation(owner, code) {
    const invite = this.#invites.get(normalizeCode(code));
    if (!invite || invite.owner !== owner) fail('NOT_YOUR_INVITE');
    return copy({ state: invite.state, sessions: invite.sessions, connectionId: invite.connectionId || null });
  }
  #redeem(owner, code, sessions) {
    const invite = this.#invites.get(normalizeCode(code));
    if (!invite) fail('INVALID_CODE');
    if (invite.state !== 'pending') fail(invite.state === 'used' ? 'CODE_USED' : 'CODE_REVOKED');
    if (invite.owner === owner) fail('OWN_CODE');
    const ids = this.#selection(owner, sessions);
    // No await between checking and consuming: redemption is atomic in this process.
    invite.state = 'used';
    const id = crypto.randomUUID();
    invite.connectionId = id;
    const grants = new Map([[invite.owner, new Map(invite.sessions.map(s => [s, crypto.randomUUID()]))], [owner, new Map(ids.map(s => [s, crypto.randomUUID()]))]]);
    this.#connections.set(id, { id, active: true, grants, messages: new Map(), closed: new Set() });
    return this.#status(owner, id);
  }
  #connection(owner, id, active = true) {
    const connection = this.#connections.get(id);
    if (!connection?.grants.has(owner)) fail('NOT_YOUR_CONNECTION');
    if (active && !connection.active) fail('DISCONNECTED');
    return connection;
  }
  #status(owner, id) {
    const c = this.#connection(owner, id, false);
    const describe = other => [...c.grants.get(other).keys()].map(s => this.#catalogs.get(other).get(s));
    const peer = [...c.grants.keys()].find(other => other !== owner);
    return copy({ id, state: c.active ? 'connected' : 'disconnected', mine: describe(owner), peer: describe(peer) });
  }
  #add(owner, id, sessions) {
    const c = this.#connection(owner, id);
    for (const session of this.#selection(owner, sessions)) if (!c.grants.get(owner).has(session)) c.grants.get(owner).set(session, crypto.randomUUID());
    return this.#status(owner, id);
  }
  #remove(owner, id, session) {
    const c = this.#connection(owner, id);
    if (!c.grants.get(owner).delete(session)) fail('NOT_AUTHORIZED');
    this.#cancelInvalid(c); return this.#status(owner, id);
  }
  #valid(c, m) {
    return c.active && Boolean(m.sourceGrant&&m.targetGrant) && !c.closed.has(m.body.issue) && c.grants.get(m.owner).get(m.body.source) === m.sourceGrant && c.grants.get(m.peer).get(m.body.target) === m.targetGrant;
  }
  #cancelInvalid(c) {
    for (const m of c.messages.values()) if (!this.#valid(c, m)) {
      if (m.state === 'queued') m.state = 'cancelled';
      if (m.state === 'delivering') { m.state = 'unknown'; m.controller.abort(); }
      if (m.state === 'submitted') m.state='unknown';
    }
  }
  #disconnect(owner, id) {
    const c = this.#connection(owner, id, false); c.active = false; this.#cancelInvalid(c);
    return this.#status(owner, id);
  }
  #message(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_INPUT');
    if (Object.keys(input).some(key => !['id','issue','source','target','question','facts','evidence','pending','replyTo'].includes(key))) fail('INVALID_INPUT');
    const strings = key => {
      if (!Array.isArray(input[key]) || input[key].some(x => typeof x !== 'string' || !x.trim())) fail('INVALID_INPUT');
      return input[key].map(x => x.trim());
    };
    return { id: text(input.id), issue: text(input.issue), source: text(input.source), target: text(input.target), question: text(input.question), facts: strings('facts'), evidence: strings('evidence'), pending: strings('pending'), replyTo: input.replyTo == null ? null : text(input.replyTo) };
  }
  #send(owner, id, input) {
    const c = this.#connection(owner, id), body = this.#message(input);
    for(const prior of this.#connections.values())if(prior.id!==id&&prior.messages.has(body.id))fail('ID_CONFLICT');
    const existing = c.messages.get(body.id);
    if (existing) {
      if (existing.owner !== owner || JSON.stringify(existing.body) !== JSON.stringify(body)) fail('ID_CONFLICT');
      return this.#receipt(owner, id, body.id);
    }
    const peer = [...c.grants.keys()].find(x => x !== owner);
    const sourceGrant = c.grants.get(owner).get(body.source), targetGrant = c.grants.get(peer).get(body.target);
    if (!sourceGrant || !targetGrant) fail('NOT_AUTHORIZED');
    if (c.closed.has(body.issue)) fail('ISSUE_CLOSED');
    if (body.replyTo) {
      const parent = c.messages.get(body.replyTo);
      if (!parent || parent.peer !== owner || parent.state !== 'delivered' || parent.body.issue !== body.issue || parent.body.target !== body.source || parent.body.source !== body.target) fail('INVALID_REPLY');
      if ([...c.messages.values()].some(m => m.body.replyTo === body.replyTo)) fail('ALREADY_REPLIED');
      const content = m => JSON.stringify([m.question, m.facts, m.evidence, m.pending]);
      let ancestor = parent;
      while (ancestor) {
        if (content(ancestor.body) === content(body)) fail('REPLY_LOOP');
        ancestor = c.messages.get(ancestor.body.replyTo);
      }
    }
    c.messages.set(body.id, { owner, peer, body, sourceGrant, targetGrant, state: 'queued', controller: new AbortController() });
    return this.#receipt(owner, id, body.id);
  }
  #inbox(owner, id, session) {
    const c = this.#connection(owner, id);
    if (!c.grants.get(owner).has(session)) fail('NOT_AUTHORIZED');
    return copy([...c.messages.values()].filter(m => m.peer === owner && m.body.target === session && m.state === 'queued' && this.#valid(c, m)).map(m => m.body));
  }
  async #deliver(owner, id, messageId, adapter) {
    const c = this.#connection(owner, id), m = c.messages.get(messageId);
    if (!m || m.peer !== owner) fail('NOT_YOUR_MESSAGE');
    if (m.state !== 'queued') return this.#receipt(owner, id, messageId);
    if (!this.#valid(c, m)) { m.state = 'cancelled'; return this.#receipt(owner, id, messageId); }
    if (typeof adapter !== 'function') fail('INVALID_ADAPTER');
    m.state = 'delivering';
    try {
      const result = await adapter(copy(m.body), { signal: m.controller.signal });
      // A timeout, lost receipt or revocation after dispatch is never safe to retry.
      m.state = this.#valid(c, m) && result?.delivered === true ? 'delivered' : 'unknown';
    } catch { m.state = 'unknown'; }
    return this.#receipt(owner, id, messageId);
  }
  #claim(owner,id,messageId) {
    const c=this.#connection(owner,id),m=c.messages.get(messageId);
    if(!m || m.peer!==owner)fail('NOT_YOUR_MESSAGE');
    if(m.state!=='queued')return {receipt:this.#receipt(owner,id,messageId)};
    if(!this.#valid(c,m)){m.state='cancelled';return {receipt:this.#receipt(owner,id,messageId)};}
    m.state='delivering';m.claimId=crypto.randomUUID();
    return copy({claimId:m.claimId,body:m.body,scope:[id,m.sourceGrant,m.targetGrant].join('/'),receipt:this.#receipt(owner,id,messageId)});
  }
  #finish(owner,id,messageId,claimId,delivered) {
    const c=this.#connection(owner,id,false),m=c.messages.get(messageId);
    if(!m || m.peer!==owner || m.claimId!==claimId)fail('NOT_YOUR_MESSAGE');
    if(typeof delivered!=='boolean'&&delivered!=='submitted')fail('INVALID_INPUT');
    if(m.completion!==undefined && m.completion!==delivered)fail('ID_CONFLICT');
    if(m.state==='delivering')m.state=this.#valid(c,m)&&delivered?(delivered==='submitted'?'submitted':'delivered'):'unknown';
    m.completion=delivered;return this.#receipt(owner,id,messageId);
  }
  #acknowledge(owner,id,messageId,session) {
    const c=this.#connection(owner,id),m=c.messages.get(messageId);
    if(!m||m.peer!==owner||m.body.target!==session||!c.grants.get(owner).has(session))fail('NOT_YOUR_MESSAGE');
    if(m.state==='delivered')return this.#receipt(owner,id,messageId);
    if(!['delivering','submitted'].includes(m.state)||!this.#valid(c,m))fail('NOT_AUTHORIZED');
    m.state='delivered';return this.#receipt(owner,id,messageId);
  }
  #receipt(owner, id, messageId) {
    const c = this.#connection(owner, id, false), m = c.messages.get(messageId);
    if (!m || (m.owner !== owner && m.peer !== owner)) fail('NOT_YOUR_MESSAGE');
    // Receipts remain readable after revocation; no revoked message body is returned.
    return { id: m.body.id, state: m.state };
  }
  #closeIssue(owner, id, issue) {
    const c = this.#connection(owner, id); c.closed.add(text(issue)); this.#cancelInvalid(c);
    return { state: 'closed' };
  }
}
// Explicit name retained for synthetic harnesses and the existing prototype.
export const FixtureBridge = BridgeCore;
