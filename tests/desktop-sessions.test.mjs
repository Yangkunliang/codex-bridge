import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DesktopSessions, desktopBootstrap } from '../src/desktop-sessions.mjs';
import { DeliveryJournal } from '../src/delivery-journal.mjs';
const packet=()=>({id:crypto.randomUUID(),source:crypto.randomUUID(),target:crypto.randomUUID(),issue:'test',question:'核对',facts:[],evidence:[],pending:[]});
async function fixture(t,{lost=false,budget=1}={}) {
  const dir=await mkdtemp(join(tmpdir(),'bridge-desktop-')),body=packet(),controller=new AbortController(),caller=crypto.randomUUID();let count=0;
  const log=join(dir,'calls.jsonl'),desktop=new DesktopSessions({
    bootstrap:{command:process.execPath,args:[fileURLToPath(new URL('./fixtures/fake-desktop-mcp.mjs',import.meta.url))],env:{BRIDGE_TEST_TARGET:body.target,BRIDGE_TEST_LOG:log,BRIDGE_TEST_LOST:lost?'1':'0'},callerThreadId:caller},
    requestTimeoutMs:2000,journal:new DeliveryJournal(join(dir,'journal')),
    authorize:()=>({scope:'owner/grant',signal:controller.signal,valid:()=>!controller.signal.aborted,reserve:()=>count++<budget}),
  });
  await desktop.open();t.after(async()=>{await desktop.close();await rm(dir,{recursive:true,force:true});});
  const calls=async()=>{try{return (await readFile(log,'utf8')).trim().split('\n').filter(Boolean).map(s=>JSON.parse(s));}catch{return [];}};
  return {desktop,body,controller,caller,calls};
}
test('desktop metadata uses official-shaped MCP results and excludes remote hosts and preview',async t=>{
  const f=await fixture(t);assert.deepEqual(await f.desktop.catalog(),[{id:f.body.target,title:'虚构接收会话'}]);assert.equal((await f.calls()).length,0);
});
test('desktop delivery preserves executor identity, fixed target and native model settings',async t=>{
  const f=await fixture(t);assert.equal((await f.desktop.deliver(f.body)).state,'accepted');
  assert.equal((await f.desktop.deliver(f.body)).state,'accepted');const calls=await f.calls();assert.equal(calls.length,1);
  assert.equal(calls[0].meta['openai/threadId'],f.caller);assert.notEqual(f.caller,f.body.source);
  assert.deepEqual(Object.keys(calls[0].args).sort(),['hostId','prompt','threadId']);assert.equal(calls[0].args.threadId,f.body.target);
});
test('desktop lost response does not cause a second send',async t=>{
  const f=await fixture(t,{lost:true});assert.equal((await f.desktop.deliver(f.body)).state,'unknown');
  assert.equal((await f.desktop.deliver(f.body)).state,'unknown');assert.equal((await f.calls()).length,1);
});
test('desktop quota, unknown target and revocation prevent native writes',async t=>{
  const f=await fixture(t,{budget:0});assert.equal((await f.desktop.deliver(f.body)).reason,'BUDGET_EXHAUSTED');
  assert.equal((await f.desktop.deliver({...packet(),target:crypto.randomUUID()})).reason,'TARGET_NOT_VISIBLE');
  f.controller.abort();await assert.rejects(f.desktop.deliver(packet()),/NOT_AUTHORIZED/);assert.equal((await f.calls()).length,0);
});
test('desktop bootstrap does not guess a pipe or impersonate an executor when context is missing',async()=>{
  await assert.rejects(desktopBootstrap({}),/DESKTOP_CONTEXT_UNAVAILABLE/);
});

test('desktop bootstrap accepts supported official package upgrades and rejects an unverified manifest',async t=>{
  const home=await mkdtemp(join(tmpdir(),'bridge-official-version-'));t.after(()=>rm(home,{recursive:true,force:true}));
  const create=async(version,author='OpenAI')=>{const root=join(home,'plugins','cache','openai-bundled','codex-app-tools',version);await mkdir(join(root,'.codex-plugin'),{recursive:true});await writeFile(join(root,'.codex-plugin','plugin.json'),JSON.stringify({name:'codex-app-tools',version,author:{name:author}}));await writeFile(join(root,'server.mjs'),'// Fixture path only; never executed.');return root;};
  const env={CODEX_HOME:home,CODEX_APP_TOOLS_PIPE_PATH:'fixture-pipe',CODEX_THREAD_ID:crypto.randomUUID()};
  const legacy=await create('0.1.5');assert.equal((await desktopBootstrap(env)).cwd,legacy);
  const upgraded=await create('0.1.6');assert.equal((await desktopBootstrap(env)).cwd,upgraded);
  await create('0.1.6','Unverified');await assert.rejects(desktopBootstrap(env),/DESKTOP_PACKAGE_UNVERIFIED/);
  await create('0.1.6');const current=await create('26.1021.31345');
  const supported=await desktopBootstrap({...env,CODEX_CLI_PATH:'trusted-cli',UNRELATED_SECRET:'not-forwarded'});
  assert.equal(supported.cwd,current);assert.equal(supported.env.CODEX_APP_TOOLS_DEFERRED,'0');assert.equal(supported.env.CODEX_CLI_PATH,'trusted-cli');assert.equal(supported.env.UNRELATED_SECRET,undefined);
  await create('26.1021.31345','Unverified');await assert.rejects(desktopBootstrap(env),/DESKTOP_PACKAGE_UNVERIFIED/);
});
