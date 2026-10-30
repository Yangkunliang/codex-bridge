import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { FixtureBridge } from '../src/bridge.mjs';
import { createPanelService } from '../src/panel-service.mjs';
import { createPanelServer } from '../src/panel-mcp.mjs';
import {menu,selectSessions,refresh} from './panel-ui-helpers.mjs';

const {chromium}=createRequire(import.meta.url)(process.argv[2]||'playwright');
const catalogs={a:[{id:'a1',title:'产品 · 问题核对'},{id:'a2',title:'产品 · 证据整理'},{id:'a3',title:'产品 · 验收记录'}],b:[{id:'b1',title:'接口 · 请求排查'},{id:'b2',title:'接口 · 配置核对'}],lost:[{id:'l1',title:'<img src=x onerror=alert(1)> 安全文本'}],unknown:[{id:'u1',title:'结果核对'}],consent:[{id:'c1',title:'虚构确认检查'}]};
const core=new FixtureBridge(catalogs),clients={},servers=[],services={};
for(const side of [...Object.keys(catalogs),'unavailable']){
  const service=createPanelService(side==='unavailable'?null:core.forOwner(side),{fixture:!['unavailable','consent'].includes(side)});services[side]=service;
  const server=createPanelServer(service),client=new Client({name:`local-panel-test-${side}`,version:'0.1.0'},{capabilities:side==='consent'?{elicitation:{form:{}}}:{}}),[left,right]=InMemoryTransport.createLinkedPair();
  if(side==='consent')client.setRequestHandler(ElicitRequestSchema,async()=>({action:'decline'}));
  await server.connect(left);await client.connect(right);servers.push(server);clients[side]=client;
}
const host=side=>`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>本地演练 · 模拟宿主</title><style>body{margin:0;font:12px system-ui}p{margin:0;padding:6px;background:#e9edf3;color:#36435b}iframe{border:0;width:100%;height:calc(100vh - 34px)}</style><p>模拟宿主 · 仅虚构会话 · 非 Codex 现场</p><iframe title="协作面板" src="/panel"></iframe><script>
const frame=document.querySelector('iframe');let failed=false,actions=0;
addEventListener('message',async event=>{
 if(event.source!==frame.contentWindow||event.data?.jsonrpc!=='2.0')return;
 const {id,method,params}=event.data;if(id==null)return;let result,error;
 try{
  if(method==='ui/initialize')result={protocolVersion:'2026-01-26',hostInfo:{name:'local-simulated-host',version:'0.1.0'},hostCapabilities:{},hostContext:{theme:'light',displayMode:'fullscreen',availableDisplayModes:['inline','fullscreen','pip']}};
  else if(method==='ui/request-display-mode')result={mode:params.mode};
  else if(method==='tools/call'){
   if(params.name==='bridge_panel_action'){document.body.dataset.actions=String(++actions);if('${side}'==='unknown')throw new Error('Request never dispatched');}
   const response=await fetch('/call/${side}',{method:'POST',body:JSON.stringify(params)});result=await response.json();
   if('${side}'==='lost'&&params.name==='bridge_panel_action'&&!failed){failed=true;throw new Error('Simulated response lost after successful operation');}
  }else throw new Error('Unsupported host method');
 }catch{error={code:-32603,message:'Simulated transport error'};}
 frame.contentWindow.postMessage({jsonrpc:'2.0',id,...(error?{error}:{result})},location.origin);
});</script></html>`;
const http=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  try{
    const path=new URL(req.url,'http://localhost').pathname,side=path.split('/')[2];
    if(path.startsWith('/host/')&&clients[side]){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(host(side));}
    else if(path==='/panel'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(await readFile(new URL('../plugins/collaboration-panel/panel.html',import.meta.url)));}
    else if(path.startsWith('/call/')&&clients[side]&&req.method==='POST'){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);const params=JSON.parse(Buffer.concat(chunks).toString());
      if(!['bridge_panel_status','bridge_panel_action','bridge_confirmation_check'].includes(params.name))throw new Error('Outside test scope');
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await clients[side].callTool(params)));
    }else res.writeHead(404).end();
  }catch{res.writeHead(400).end(JSON.stringify({isError:true}));}
});
await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
let browser;
try{
  browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:980,height:900},permissions:['clipboard-read','clipboard-write']}),checks=[],errors=[];
  const origin=`http://127.0.0.1:${http.address().port}`;
  async function open(side){const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(`${origin}/host/${side}`);const ui=page.frameLocator('iframe');await ui.getByText('连接状态已更新。',{exact:true}).waitFor();return {page,ui};}
  const a=await open('a'),b=await open('b'),offline=await open('unavailable');
  await mkdir('.cache/evidence',{recursive:true});
  assert.equal(await offline.ui.getByRole('button',{name:'邀请同事',exact:true}).isDisabled(),true);checks.push('unconfigured adapter blocks authorization without synthetic fallback');
  assert.equal(await a.ui.locator('.sidebar').count(),0);assert.equal(await a.ui.getByRole('button',{name:'邀请同事',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await a.ui.getByRole('button',{name:'生成协作码',exact:true}).isDisabled(),true);assert.equal(await a.ui.getByRole('textbox').count(),0);
  await a.ui.getByRole('button',{name:'加入同事',exact:true}).click();assert.equal(await a.ui.locator('form').count(),1);await a.ui.getByRole('textbox',{name:'同事的协作码'}).fill('draft-only');
  await a.ui.getByRole('button',{name:'邀请同事',exact:true}).click();assert.equal(await a.ui.getByRole('textbox').count(),0);
  await a.ui.getByRole('button',{name:'加入同事',exact:true}).click();assert.equal(await a.ui.getByRole('textbox').inputValue(),'draft-only');await a.ui.getByRole('textbox').fill('');
  await a.ui.getByRole('button',{name:'邀请同事',exact:true}).click();assert.equal(await a.page.locator('body').getAttribute('data-actions'),null);checks.push('default invite, adjacent exclusive modes and draft preservation do not authorize anything');
  await a.ui.locator('[data-action=choose-sessions]').click();await a.ui.getByRole('checkbox',{name:'产品 · 问题核对',exact:true}).check();await a.page.keyboard.press('Escape');
  assert.equal(await a.ui.getByRole('dialog').isVisible(),false);assert.equal(await a.ui.getByRole('button',{name:'生成协作码',exact:true}).isDisabled(),true);
  await a.ui.locator('[data-action=choose-sessions]').click();assert.equal(await a.ui.getByRole('checkbox',{name:'产品 · 问题核对',exact:true}).isChecked(),false);await a.page.screenshot({path:'.cache/evidence/panel-v3-session-picker.png'});await a.ui.getByLabel('关闭会话选择').click();checks.push('dialog cancel discards changes and does not grant access');
  await a.page.screenshot({path:'.cache/evidence/panel-v3-invite-light.png'});
  await menu(a.ui);await a.ui.getByLabel('外观主题').selectOption('dark');assert.equal(await a.ui.locator('html').getAttribute('data-theme'),'dark');await menu(a.ui,false);
  await a.page.reload();await a.ui.getByText('连接状态已更新。',{exact:true}).waitFor();assert.equal(await a.ui.locator('html').getAttribute('data-theme'),'dark');
  await a.page.evaluate(()=>document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/host-context-changed',params:{theme:'light'}},location.origin));
  assert.equal(await a.ui.locator('html').getAttribute('data-theme'),'dark');await menu(a.ui);await a.ui.getByLabel('外观主题').selectOption('system');assert.equal(await a.ui.locator('html').getAttribute('data-theme'),'light');await menu(a.ui,false);
  await a.page.evaluate(()=>document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/host-context-changed',params:{theme:'dark'}},location.origin));
  await a.ui.locator('html[data-theme=dark]').waitFor();await a.page.screenshot({path:'.cache/evidence/panel-v3-invite-dark.png'});
  await a.page.evaluate(()=>document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/host-context-changed',params:{theme:'light'}},location.origin));
  await a.ui.locator('html[data-theme=light]').waitFor();checks.push('host theme changes, manual override and persisted preference are independent of authorization');
  const consent=await open('consent'),beforeConsent=services.consent.snapshot();await selectSessions(consent.ui,['虚构确认检查']);await consent.ui.getByRole('button',{name:'生成协作码',exact:true}).click();
  const noConfirmation='未完成本人确认，授权未变更。若未看到确认窗口，请点击聊天输入框下方的权限选项，选择「请求批准」，再返回面板重试。在弹出的确认卡片中勾选「确认以上内容」，点击「继续」。';
  await consent.ui.getByText(noConfirmation,{exact:true}).waitFor();await consent.page.setViewportSize({width:360,height:900});await consent.page.screenshot({path:'.cache/evidence/panel-v3-confirmation-guidance-360.png'});await consent.page.setViewportSize({width:980,height:900});
  await consent.ui.getByText(noConfirmation,{exact:true}).waitFor();assert.equal(await consent.ui.locator('.selection-title').innerText(),'虚构确认检查');assert.equal(await consent.ui.locator('[data-code]').count(),0);checks.push('native-host decline preserves draft selection without granting access');
  await menu(consent.ui);await consent.ui.getByRole('button',{name:'检查确认窗口',exact:true}).click();await consent.ui.getByText(noConfirmation,{exact:true}).waitFor();await consent.ui.locator('#confirmation-check:enabled').waitFor();await menu(consent.ui,false);
  assert.deepEqual(services.consent.snapshot(),beforeConsent);assert.equal(await consent.ui.locator('.selection-title').innerText(),'虚构确认检查');checks.push('diagnostic in more menu preserves the authorization draft');
  await selectSessions(a.ui,['产品 · 问题核对','产品 · 证据整理']);
  assert.equal(await a.page.locator('body').getAttribute('data-actions'),null);checks.push('saving a modal selection only prepares the draft');
  await a.ui.getByRole('button',{name:'生成协作码',exact:true}).click();await a.ui.getByRole('heading',{name:'把协作码分享给同事'}).waitFor();const code=await a.ui.locator('[data-code]').innerText();
  await a.ui.getByRole('button',{name:'复制协作码',exact:true}).click();await a.ui.getByText('协作码已复制。',{exact:true}).waitFor();assert.equal(await a.page.evaluate(()=>navigator.clipboard.readText()),code);checks.push('copy invitation to browser test clipboard');
  await a.page.reload();await a.ui.getByRole('heading',{name:'把协作码分享给同事'}).waitFor();assert.equal(await a.ui.locator('[data-code]').innerText(),code);checks.push('reload recovers pending invitation without regenerating it');
  await b.ui.getByRole('button',{name:'加入同事',exact:true}).click();await b.page.screenshot({path:'.cache/evidence/panel-v3-join-clean.png'});await b.ui.getByRole('textbox',{name:'同事的协作码'}).fill('wrong');await selectSessions(b.ui,['接口 · 请求排查']);await b.page.screenshot({path:'.cache/evidence/panel-v3-join-light.png'});await b.ui.getByRole('button',{name:'连接同事',exact:true}).click();
  await b.ui.getByText('授权码不正确，请核对后重试。',{exact:true}).waitFor();assert.equal(await b.ui.locator('.selection-title').innerText(),'接口 · 请求排查');checks.push('invalid code preserves selected sessions and join input');
  await b.ui.getByRole('textbox',{name:'同事的协作码'}).fill(code);await b.ui.getByRole('button',{name:'连接同事',exact:true}).click();await b.ui.getByRole('heading',{name:'本次协作',exact:true}).waitFor();await refresh(a.ui);await a.ui.getByRole('heading',{name:'本次协作',exact:true}).waitFor();checks.push('invite and join connect both independent owner panes');
  await a.page.reload();await a.ui.getByRole('heading',{name:'我的授权会话 · 2'}).waitFor();checks.push('connected reload preserves grants');
  await a.ui.getByRole('button',{name:'移除 产品 · 问题核对',exact:true}).click();await a.ui.getByRole('heading',{name:'我的授权会话 · 1'}).waitFor();await refresh(b.ui);await b.ui.getByRole('heading',{name:'对方授权会话 · 1'}).waitFor();checks.push('own removal is reflected in peer list');
  await selectSessions(a.ui,['产品 · 验收记录'],{add:true});await a.ui.getByRole('heading',{name:'我的授权会话 · 2'}).waitFor();await refresh(b.ui);await b.ui.getByRole('heading',{name:'对方授权会话 · 2'}).waitFor();checks.push('add dialog extends only own sessions');
  assert.equal(await b.ui.getByRole('button',{name:'移除 产品 · 验收记录',exact:true}).count(),0);checks.push('peer list has no owner mutation controls');
  await a.page.setViewportSize({width:320,height:900});await menu(a.ui);await a.ui.getByLabel('外观主题').selectOption('dark');await menu(a.ui,false);
  assert.equal(await a.ui.locator('body').evaluate(el=>el.scrollWidth<=document.documentElement.clientWidth),true);await a.page.screenshot({path:'.cache/evidence/panel-v3-connected-320-dark.png'});checks.push('320px dark connected view has no horizontal overflow');
  await a.page.setViewportSize({width:1280,height:900});await menu(a.ui);await a.ui.getByLabel('外观主题').selectOption('light');await menu(a.ui,false);await a.page.screenshot({path:'.cache/evidence/panel-v3-connected-light.png'});
  await b.ui.getByRole('button',{name:'移除 接口 · 请求排查',exact:true}).click();await b.ui.getByRole('heading',{name:'我的授权会话 · 0'}).waitFor();
  await a.ui.getByRole('button',{name:'断开连接',exact:true}).click();await a.ui.getByRole('button',{name:'确认断开',exact:true}).click();await a.ui.getByText('连接状态已变化，请核对后重新操作。',{exact:true}).waitFor();await a.ui.getByRole('heading',{name:'本次协作',exact:true}).waitFor();checks.push('stale mutation is rejected without retry');
  await a.ui.getByRole('button',{name:'断开连接',exact:true}).click();await a.ui.getByRole('button',{name:'保持连接',exact:true}).click();assert.equal(await a.ui.getByRole('heading',{name:'本次协作',exact:true}).isVisible(),true);
  await a.ui.getByRole('button',{name:'断开连接',exact:true}).click();await a.ui.getByRole('button',{name:'确认断开',exact:true}).click();await a.ui.getByText('连接已断开。再次协作请使用新协作码。',{exact:true}).waitFor();await refresh(b.ui);await b.ui.getByText('已断开',{exact:true}).waitFor();checks.push('normal disconnect confirmation and peer status');
  await b.ui.getByRole('button',{name:'加入同事',exact:true}).click();await b.ui.getByRole('textbox',{name:'同事的协作码'}).fill(code);await selectSessions(b.ui,['接口 · 请求排查']);await b.ui.getByRole('button',{name:'连接同事',exact:true}).click();await b.ui.getByText('授权码已使用，请向同事获取新码。',{exact:true}).waitFor();checks.push('used invitation cannot reconnect');
  await selectSessions(a.ui,['产品 · 问题核对']);await a.ui.getByRole('button',{name:'生成协作码',exact:true}).click();await a.ui.getByRole('heading',{name:'把协作码分享给同事'}).waitFor();const cancelled=await a.ui.locator('[data-code]').innerText();
  await a.ui.getByRole('button',{name:'撤销邀请',exact:true}).click();await a.ui.getByRole('heading',{name:'发起一次协作'}).waitFor();await b.ui.getByRole('textbox',{name:'同事的协作码'}).fill(cancelled);await b.ui.getByRole('button',{name:'连接同事',exact:true}).click();await b.ui.getByText('授权码已撤销，请向同事获取新码。',{exact:true}).waitFor();checks.push('cancelled invitation is rejected');
  const lost=await open('lost');await selectSessions(lost.ui,['<img src=x onerror=alert(1)> 安全文本']);assert.equal(await lost.ui.locator('img').count(),0);await lost.ui.getByRole('button',{name:'生成协作码',exact:true}).click();await lost.ui.getByText('操作结果暂未确认。请用“核对状态”查询，不要重新提交。',{exact:true}).waitFor();await refresh(lost.ui);await lost.ui.getByText('已核对，这次操作已完成。',{exact:true}).waitFor();assert.equal(await lost.page.locator('body').getAttribute('data-actions'),'1');checks.push('lost response reconciles without resubmission; titles are escaped');
  const unknown=await open('unknown');await selectSessions(unknown.ui,['结果核对']);await unknown.ui.getByRole('button',{name:'生成协作码',exact:true}).click();await unknown.ui.getByText('操作结果暂未确认。请用“核对状态”查询，不要重新提交。',{exact:true}).waitFor();await refresh(unknown.ui);
  await unknown.ui.getByText('这次操作的结果仍未确认；已保留当前状态，请勿重新提交。',{exact:true}).waitFor();assert.equal(await unknown.ui.getByRole('button',{name:'生成协作码',exact:true}).isDisabled(),true);assert.equal(await unknown.page.locator('body').getAttribute('data-actions'),'1');checks.push('unknown operation locks both modes and form without retry');
  await a.page.reload();await a.ui.getByText('连接状态已更新。',{exact:true}).waitFor();await a.page.screenshot({path:'.cache/evidence/panel-v3-home-final.png'});
  assert.deepEqual(errors,[]);
  await writeFile('.cache/evidence/collaboration-panel-ui-report.json',JSON.stringify({kind:'simulated host + real MCP SDK clients and owner-bound in-memory services; NOT real Codex panel acceptance',observedAt:new Date().toISOString(),checks,browserVersion:browser.version(),errors},null,2));
  console.log(`Collaboration panel: ${checks.length} checks passed. Synthetic local sessions only; no client installation or real history access.`);
}finally{await browser?.close();for(const client of Object.values(clients))await client.close();for(const server of servers)await server.close();await new Promise(resolve=>http.close(resolve));}
