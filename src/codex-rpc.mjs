import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';

// Public app-server JSONL only. No private databases, process injection, config
// overrides, approval bypasses or automatic retries. The local bootstrap chooses
// the executable; a peer or tool call must never supply a command or arguments.
export class CodexRpc extends EventEmitter {
  #process; #lines; #pending = new Map(); #id = 0; #closed = false; #active = new Set();
  constructor({command, args = ['app-server', '--listen', 'stdio://'], cwd, requestTimeoutMs}) {
    super();
    if (!command || !Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0) throw new Error('INVALID_RPC_CONFIG');
    this.requestTimeoutMs = requestTimeoutMs;
    this.#process = spawn(command, args, {cwd, windowsHide:true, stdio:['pipe','pipe','pipe']});
    // Runtime logs may contain user data. Do not forward them to the panel/model.
    this.#process.stderr.resume();
    this.#lines = createInterface({input:this.#process.stdout});
    this.#lines.on('line', line => this.#receive(line));
    this.#process.on('error', () => this.#finish());
    this.#process.on('exit', () => this.#finish());
    this.#process.stdin.on('error', () => this.#finish());
  }
  async initialize() {
    const result = await this.request('initialize', {clientInfo:{name:'codex_bridge',version:'0.1.0'},capabilities:{experimentalApi:true}});
    this.#write({method:'initialized'});
    return result;
  }
  #write(message) {
    if (this.#closed) throw new Error('RPC_CLOSED');
    this.#process.stdin.write(JSON.stringify(message) + '\n');
  }
  #receive(line) {
    if (this.#closed) return;
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method) {
      if (message.id !== undefined) {
        // Never approve commands, patches, elicitation or tool calls on behalf of
        // a human. An integration needing these must supply a real user channel.
        this.#write({id:message.id,error:{code:-32601,message:'Bridge does not handle interactive server requests'}});
        this.emit('interactionRequired', {method:message.method});
      } else {
        if (message.method === 'turn/started') this.#active.add(message.params?.turn?.id);
        if (message.method === 'turn/completed') this.#active.delete(message.params?.turn?.id);
        this.emit('notification', message);
      }
      return;
    }
    const entry = this.#pending.get(message.id);
    if (!entry) return;
    clearTimeout(entry.timer); this.#pending.delete(message.id);
    if (message.error) {
      const error = new Error(message.error.message || 'RPC_REJECTED');
      error.code = 'RPC_REJECTED'; error.rpcCode = message.error.code;
      entry.reject(error);
    } else entry.resolve(message.result);
  }
  request(method, params = {}) {
    if (this.#closed) return Promise.reject(new Error('RPC_CLOSED'));
    return new Promise((resolve,reject) => {
      const id = ++this.#id;
      const timer = setTimeout(() => {
        this.#pending.delete(id); reject(new Error('RPC_TIMEOUT'));
      }, this.requestTimeoutMs);
      this.#pending.set(id, {resolve,reject,timer});
      try { this.#write({id,method,params}); }
      catch (error) { clearTimeout(timer); this.#pending.delete(id); reject(error); }
    });
  }
  #finish() {
    if (this.#closed) return;
    this.#closed = true;
    for (const entry of this.#pending.values()) {clearTimeout(entry.timer); entry.reject(new Error('RPC_CLOSED'));}
    this.#pending.clear(); this.emit('closed');
  }
  close() {
    // A diagnostic/caller must not interrupt a live model merely to close its
    // pipe. Keep the owning runtime alive until completion or explicit stop.
    if (this.#active.size && !this.#closed) throw new Error('ACTIVE_TURN_MUST_BE_STOPPED_EXPLICITLY');
    this.#finish(); this.#lines.close(); this.#process.stdin.end(); this.#process.kill();
  }
}
