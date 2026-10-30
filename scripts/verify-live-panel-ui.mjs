import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startRelay } from '../src/relay-service.mjs';
import { RelayClient } from '../src/relay-client.mjs';
import { LocalAuthority } from '../src/local-authority.mjs';
import { createLivePanelService } from '../src/live-panel-service.mjs';
import { createPanelServer } from '../src/panel-mcp.mjs';
import {menu,selectSessions,refresh} from './panel-ui-helpers.mjs';
const {chromium}=createRequire(import.meta.url)(process.argv[2]||'playwright');
const directory=await mkdtemp(join(tmpdir(),'bridge-live-ui-')),owners=['a','b','unknown'].map(id=>({id,token:randomBytes(32).toString('base64url')}));
const relay=await startRelay({storagePath:join(directory,'relay.sqlite'),owners}),services={},clients={},servers=[],nativeCalls=[],checks=[];
const panelOnly=process.argv.includes('--panel-only');
for(const owner of owners) {
  const id=crypto.randomUUID(),network=new RelayClient({url:relay.url,token:owner.token,requestTimeoutMs:5000});
  if(owner.id==='unknown') {const action=network.action.bind(network);let lost=false;network.action=input=>{if(!lost){lost=true;throw new Error('Simulated request lost before dispatch');}return action(input);};}
  const desktop={async catalog(){return [{id,title:'虚构会话 '+owner.id}];},async deliver(){nativeCalls.push(owner.id);throw new Error('No model is allowed in this UI check');},async close(){}};
  const service=createLivePanelService({desktop,relay:network,authority:new LocalAuthority(join(directory,owner.id+'.sqlite')),callerThreadId:id,maxDeliveries:panelOnly?0:1,fixture:true});
  await service.start();services[owner.id]=service;
  const server=createPanelServer(service),client=new Client({name:'simulated-live-panel-host',version:'0.2.0'}),[left,right]=InMemoryTransport.createLinkedPair();
  await server.connect(left);await client.connect(right);servers.push(server);clients[owner.id]=client;
}
const shell=side=>`<!doctype html><meta charset="utf-8"><title>本地演练 · 非客户端现场</title><style>body{margin:0}iframe{border:0;width:100%;height:100vh}</style><iframe title="协作面板" src="/panel"></iframe><script>
const frame=document.querySelector('iframe');addEventListener('message',async e=>{if(e.source!==frame.contentWindow||e.data?.jsonrpc!=='2.0'||e.data.id==null)return;const{id,method,params}=e.data;let result,error;try{if(method==='ui/initialize')result={hostContext:{displayMode:'fullscreen',availableDisplayModes:['fullscreen']}};else if(method==='tools/call')result=await(await fetch('/call/${side}',{method:'POST',body:JSON.stringify(params)})).json();else throw Error();}catch{error={code:-32603,message:'Test host error'};}frame.contentWindow.postMessage({jsonrpc:'2.0',id,...(error?{error}:{result})},location.origin);});</script>`;
const http=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://localhost').pathname,side=path.split('/')[2];
    res.setHeader('Cache-Control','no-store');
    if(path.startsWith('/host/')){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(shell(side));}
    else if(path==='/panel'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(await readFile(new URL('../plugins/collaboration-panel/panel.html',import.meta.url)));}
    else if(path.startsWith('/call/')&&clients[side]){const chunks=[];for await(const chunk of req)chunks.push(chunk);const input=JSON.parse(Buffer.concat(chunks));if(!['bridge_panel_status','bridge_panel_action','bridge_local_stop'].includes(input.name))throw Error();res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await clients[side].callTool(input)));}
    else res.writeHead(404).end();
  }catch{res.writeHead(400).end(JSON.stringify({isError:true}));}
});
await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));let browser;
try{
  browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1100,height:850}}),origin=`http://127.0.0.1:${http.address().port}`,errors=[];
  async function open(side){const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(origin+'/host/'+side);return {page,ui:page.frameLocator('iframe')};}
  const a=await open('a'),b=await open('b');await a.ui.getByText('连接状态已更新。',{exact:true}).waitFor();
  await selectSessions(a.ui,['虚构会话 a']);await a.ui.getByRole('button',{name:'生成协作码',exact:true}).click();await a.ui.getByRole('heading',{name:'把协作码分享给同事'}).waitFor();
  const code=await a.ui.locator('[data-code]').innerText();await b.ui.getByRole('button',{name:'加入同事',exact:true}).click();await b.ui.getByRole('textbox').fill(code);await selectSessions(b.ui,['虚构会话 b']);await b.ui.getByRole('button',{name:'连接同事',exact:true}).click();await b.ui.getByRole('heading',{name:'本次协作',exact:true}).waitFor();await refresh(a.ui);await a.ui.getByRole('heading',{name:'本次协作',exact:true}).waitFor();checks.push('V3 browser grants flow through persistent local authority and authenticated relay');
  await a.ui.getByText(panelOnly?'面板验收 · 仅授权操作 · 不发送消息或启动模型':'本机最多自动交接 1 次，可能使用账户额度；达到上限后停止。',{exact:true}).waitFor();checks.push('delivery budget remains visible and unchanged');
  await mkdir('.cache/evidence',{recursive:true});await a.page.screenshot({path:'.cache/evidence/live-panel-v3-simulated-connected.png'});
  await menu(b.ui);await b.ui.getByRole('button',{name:'停止本机协作',exact:true}).click();await b.ui.getByText('本机协作已停止。重新参与需要本人重新授权。',{exact:true}).waitFor();await menu(b.ui,false);await refresh(a.ui);await a.ui.getByText('已断开',{exact:true}).waitFor();checks.push('more-menu local stop revokes authority and disconnects reachable peer');
  const u=await open('unknown');await u.ui.getByText('连接状态已更新。',{exact:true}).waitFor();await selectSessions(u.ui,['虚构会话 unknown']);await u.ui.getByRole('button',{name:'生成协作码',exact:true}).click();await u.ui.getByText('操作结果暂未确认，已锁定本次操作。请核对状态，不要重新提交。',{exact:true}).waitFor();
  await u.page.reload();await u.ui.getByText('上次操作结果尚未确认；可核对状态或停止本机协作。',{exact:true}).waitFor();assert.equal(await u.ui.getByRole('button',{name:'邀请同事',exact:true}).isDisabled(),true);await menu(u.ui);assert.equal(await u.ui.getByRole('button',{name:'停止本机协作',exact:true}).isEnabled(),true);checks.push('unknown intent remains locked after reload; emergency stop remains available in menu');
  await u.ui.getByRole('button',{name:'停止本机协作',exact:true}).click();await u.ui.getByText('本机协作已停止。重新参与需要本人重新授权。',{exact:true}).waitFor();assert.equal(await u.ui.getByRole('button',{name:'邀请同事',exact:true}).isEnabled(),true);assert.equal((await services.unknown.snapshot()).pendingOperationId,null);checks.push('local stop clears unconfirmed intent without replay');
  await u.page.setViewportSize({width:320,height:850});await u.ui.getByLabel('外观主题').selectOption('dark');await menu(u.ui,false);assert.equal(await u.ui.locator('body').evaluate(el=>el.scrollWidth<=document.documentElement.clientWidth),true);checks.push('320px dark viewport fits all live controls');
  assert.deepEqual(nativeCalls,[]);assert.deepEqual(errors,[]);
  await writeFile('.cache/evidence/live-panel-ui-report'+(panelOnly?'-no-messages':'')+'.json',JSON.stringify({at:new Date().toISOString(),scope:'browser simulated host + real MCP SDK + local persistent grants and authenticated relay; no real desktop or model turns',checks,errors,modelTurns:0},null,2));console.log('Live panel: '+checks.length+' checks passed; simulated desktop only.');
}finally{await browser?.close();for(const client of Object.values(clients))await client.close();for(const server of servers)await server.close();for(const service of Object.values(services))await service.close();await new Promise(resolve=>http.close(resolve));await relay.close();await rm(directory,{recursive:true,force:true});}
