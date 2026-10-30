import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const {chromium}=createRequire(import.meta.url)(process.argv[2] || 'playwright');
const client=new Client({name:'local-browser-test-host',version:'0.1.0'});
const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../plugins/compatibility-probe/server.mjs',import.meta.url))],stderr:'pipe'});
await client.connect(transport);
// This host deliberately simulates placement. Its screenshots do NOT prove Codex placement.
const host=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Simulated MCP Apps host</title>
<style>body{margin:0;font:14px system-ui;background:#edf0f5}main{height:2400px;padding:20px}iframe{border:1px solid #ccd3df;width:100%;height:680px;background:white}.placed{position:fixed;right:8px;top:100px;width:min(360px,calc(100vw - 16px));height:calc(100vh - 112px)}</style>
<main><p>模拟宿主 · 非 Codex</p><button id="revoke">收回显示能力</button><iframe title="探针" src="/panel"></iframe></main><script>
const frame=document.querySelector('iframe'),scenario=new URLSearchParams(location.search).get('scenario');
let requests=0;
const notify=params=>frame.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/host-context-changed',params},location.origin);
const place=mode=>{frame.classList.toggle('placed',mode!=='inline');};
document.querySelector('#revoke').onclick=()=>{place('inline');notify({displayMode:'inline',availableDisplayModes:['inline']});};
addEventListener('message',async event=>{
 if(event.source!==frame.contentWindow || event.data?.jsonrpc!=='2.0')return;
 const {id,method,params}=event.data;if(id==null)return;
 let result,error;
 try{
 if(method==='ui/initialize'){
   const modes=scenario==='inline'?['inline']:scenario==='expand'?['inline','fullscreen']:['inline','pip','fullscreen'];
   result={protocolVersion:'2026-01-26',hostInfo:{name:'local-test-host',version:'0.1.0'},hostCapabilities:{},hostContext:{displayMode:'inline',availableDisplayModes:modes,opaqueCredential:'MUST_NOT_APPEAR'}};
 }else if(method==='ui/request-display-mode'){
   document.body.dataset.requests=String(++requests);
   if(scenario==='deny')throw new Error('Rejected by simulated host');
   if(scenario==='unknown'){result={};}
   else if(scenario==='race'){place('fullscreen');notify({displayMode:'fullscreen'});result={mode:'pip'};}
   else{const mode=scenario==='coerce'?'fullscreen':params.mode;place(mode);result={mode};}
 }else if(method==='tools/call'){
   const response=await fetch('/tool',{method:'POST',body:JSON.stringify(params)});result=await response.json();
 }else throw new Error('Unsupported test-host method');
 }catch(e){error={code:-32603,message:e.message};}
 frame.contentWindow.postMessage({jsonrpc:'2.0',id,...(error?{error}:{result})},location.origin);
});</script></html>`;
const server=createServer(async(req,res)=>{
  try {
    if(req.url.startsWith('/host')){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(host);}
    else if(req.url==='/panel'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(await readFile(new URL('../plugins/compatibility-probe/panel.html',import.meta.url)));}
    else if(req.url==='/tool' && req.method==='POST'){
      const chunks=[];for await(const c of req)chunks.push(c);const params=JSON.parse(Buffer.concat(chunks).toString());
      if(params.name!=='bridge_probe_select')throw new Error('Tool outside test scope');
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await client.callTool(params)));
    }else res.writeHead(404).end();
  }catch(error){res.writeHead(400).end(JSON.stringify({isError:true,content:[{type:'text',text:error.message}]}));}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
  browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:380,height:800}});
  const errors=[],checks=[];page.on('pageerror',e=>errors.push(e.message));
  const panel=page.frameLocator('iframe'),status=panel.locator('#status'),placement=panel.locator('#placement');
  const visit=async scenario=>{await page.goto(`http://127.0.0.1:${server.address().port}/host?scenario=${scenario}`);await status.filter({hasText:'宿主初始化通过'}).waitFor();};
  await visit('pip');await placement.filter({hasText:'客户端已返回固定悬浮模式'}).waitFor();
  assert.equal(await page.locator('body').getAttribute('data-requests'),'1');checks.push('advertised PiP automatically requested once');
  assert.equal((await panel.locator('#context').textContent()).includes('MUST_NOT_APPEAR'),false);checks.push('opaque host context values withheld');
  const before=await page.locator('iframe').boundingBox();await page.evaluate(()=>scrollTo(0,1000));
  assert.equal((await page.locator('iframe').boundingBox()).y,before.y);checks.push('simulated host placement stays visible on scroll');
  const choices=panel.getByRole('checkbox'),button=panel.getByRole('button',{name:'验证选择回传'});
  assert.equal(await button.isDisabled(),true);
  await choices.nth(0).focus();await choices.nth(0).press('Space');await choices.nth(1).check();await button.click();
  await status.filter({hasText:'工具回传通过：2 条'}).waitFor();checks.push('keyboard and two selections through real MCP');
  await choices.nth(1).uncheck();await button.click();await status.filter({hasText:'工具回传通过：1 条'}).waitFor();
  await choices.nth(0).uncheck();assert.equal(await button.isDisabled(),true);checks.push('selection updates and empty selection blocked');
  await page.setViewportSize({width:320,height:800});await page.emulateMedia({colorScheme:'dark'});
  assert.equal(await panel.locator('body').evaluate(el=>el.scrollWidth<=document.documentElement.clientWidth),true);
  await mkdir('.cache/evidence',{recursive:true});await page.screenshot({path:'.cache/evidence/probe-simulated-fixed-320-dark.png',fullPage:false});checks.push('320px dark mode without horizontal overflow');
  await page.setViewportSize({width:1280,height:800});await page.emulateMedia({colorScheme:'light'});
  await visit('expand');assert.equal(await panel.locator('#workspace').isVisible(),false);assert.equal(await panel.locator('#pin').isDisabled(),true);
  await panel.getByRole('button',{name:'展开面板',exact:true}).click();await placement.filter({hasText:'客户端已展开面板'}).waitFor();
  await page.screenshot({path:'.cache/evidence/probe-simulated-panel-1280.png',fullPage:false});checks.push('fullscreen-only host uses explicit expand action');
  await page.getByRole('button',{name:'收回显示能力'}).click();await panel.locator('#mode').filter({hasText:'聊天内入口'}).waitFor();
  assert.equal(await panel.locator('#workspace').isVisible(),false);assert.equal(await panel.locator('#expand').isDisabled(),true);checks.push('host mode/capability changes hide workspace and disable controls');
  await visit('inline');await placement.filter({hasText:'客户端未提供固定或展开模式'}).waitFor();
  assert.equal(await panel.locator('#workspace').isVisible(),false);assert.equal(await panel.locator('#pin').isDisabled(),true);
  assert.equal(await page.locator('body').getAttribute('data-requests'),null);checks.push('unsupported host remains compact without sending mode requests');
  await visit('deny');await placement.filter({hasText:'客户端未完成位置切换'}).waitFor();assert.equal(await panel.locator('#workspace').isVisible(),false);
  assert.equal(await page.locator('body').getAttribute('data-requests'),'1');checks.push('rejection reported without automatic retry or false success');
  await visit('coerce');await panel.locator('#mode').filter({hasText:'展开面板'}).waitFor();assert.equal(await placement.textContent(), '客户端已展开面板；具体位置由客户端决定，请核对是否位于右侧并持续可见。');checks.push('host actual mode wins over requested PiP');
  await visit('race');await panel.locator('#pin:enabled').waitFor();assert.equal(await panel.locator('#mode').textContent(),'展开面板');checks.push('new host context wins over stale request result');
  await visit('unknown');await panel.locator('#pin:enabled').waitFor();assert.equal(await panel.locator('#workspace').isVisible(),false);checks.push('missing result mode never claims placement success');
  assert.deepEqual(errors,[]);
  await writeFile('.cache/evidence/probe-ui-report.json',JSON.stringify({observedAt:new Date().toISOString(),kind:'simulated browser host placement + real stdio MCP tools; NOT Codex placement evidence',checks,browserVersion:browser.version(),errors},null,2));
  console.log(`Probe UI: ${checks.length} checks passed in simulated host. Real Codex fixed placement remains unverified.`);
} finally {await browser?.close();await client.close();await new Promise(resolve=>server.close(resolve));}
