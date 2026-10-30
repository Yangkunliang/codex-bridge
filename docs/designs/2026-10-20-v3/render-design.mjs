import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

// Isolated design export. No plugin installation, authorization or model calls.
const dependencies=createRequire('C:/Users/Haini/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json');
const {chromium}=dependencies('playwright');
const icons=dependencies('lucide');
const root=dirname(fileURLToPath(import.meta.url));
const previous=join(root,'../2026-10-20-v2');
const workspace=join(root,'../../..');
const protectedFiles=['src/panel-mcp.mjs','plugins/collaboration-panel/panel.html','package.json','plugins/collaboration-panel/.codex-plugin/plugin.json'];
async function hashes(){const result={};for(const file of protectedFiles)result[file]=createHash('sha256').update(await readFile(join(workspace,file))).digest('hex');return result;}
function icon(name,size=18){return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name].map(([tag,attrs])=>`<${tag} ${Object.entries(attrs).map(([key,value])=>`${key}="${value}"`).join(' ')}/>`).join('')}</svg>`;}
const before=await hashes();
await mkdir(root,{recursive:true});
await copyFile(join(previous,'connection-background-light.svg'),join(root,'connection-background-light.svg'));
await copyFile(join(previous,'connection-background-light.png'),join(root,'connection-background-light.png'));

const css=`
.artboard{width:100%;max-width:1360px;margin:auto;min-height:910px;padding:36px clamp(20px,7.35vw,100px) 24px}
.client{width:100%;height:740px;border-radius:6px;display:block}
.main{width:100%;height:100%;overflow:auto}.toolbar{height:73px;padding:0 40px;border-bottom:1px solid #eef0f3}
.toolbar>.brand{font-size:18px;font-weight:600;color:#2c323a;letter-spacing:-.3px}
.toolbar-right{gap:24px}.toolbar .icon-button{width:36px;height:36px}
.main-body{padding:30px 64px 0;max-width:1120px;margin:auto;min-height:570px}
.mode-switch{display:inline-flex;gap:4px;padding:4px;background:#f3f4f6;border:1px solid #e2e5e9;border-radius:7px;margin-bottom:27px}
.mode-button{display:flex;gap:9px;align-items:center;justify-content:center;min-width:138px;min-height:40px;padding:0 20px;border:0;border-radius:4px;background:transparent;font-size:14px;color:#596471}
.mode-button[aria-current=page]{background:#fff;color:#aa4723;font-weight:600;box-shadow:0 1px 4px #1f293714}
.mode-button:hover{background:#e9edf0}.mode-button[aria-current=page]:hover{background:#fff8f3}
.mode-heading{margin:0 0 29px}.mode-heading h1{font-size:23px;font-weight:400}.mode-heading p{font-size:13px;margin-top:10px;line-height:1.6}
.form-content{width:560px;max-width:100%}.form-content>label{margin-bottom:10px;color:#535e6b}.select-field{height:46px}
.invitation-code{margin-top:26px}.code-placeholder{font-size:28px;margin-top:10px;color:#65717f}.invitation-code>span{color:#596471}
.form-content>.primary{margin-top:23px;height:43px;min-width:166px}.field-note{font-size:12px;line-height:1.7;margin-top:13px;color:#626e7c}
.bottom-tip,.join-form+.bottom-tip,.connected-actions+.bottom-tip{position:static;max-width:760px;margin-top:32px;font-size:12px;line-height:1.75;color:#626e7c}
.main-footer{left:64px;right:40px;bottom:22px;padding-top:14px;color:#626e7c}
.background-art{width:425px;right:-24px;bottom:38px;opacity:.45}
.join-form>.primary{margin-top:28px}.join-form .next-field{margin-top:25px}
.grants{max-width:950px}.connected-heading{margin-bottom:31px}.connected-heading h1{font-size:24px}.connected-heading p{max-width:950px}
.connected-actions{margin-top:25px}.connected-actions+.bottom-tip{margin-top:25px}.section-heading>span,.session-name small,.scope-summary{color:#626e7c}
.peer-heading{margin-top:27px}.session-row{min-height:72px}.grant-state{color:#34754c}.grant-state>i{background:#34754c}.green-dot{background:#34754c}
.modal{width:480px;max-width:calc(100% - 32px)}.review-footer{gap:20px;line-height:1.6}
@media(max-width:800px){.artboard{padding:24px;min-height:850px}.client{height:740px}.toolbar{padding:0 28px}.main-body{padding:28px 32px 0}.main-footer{left:32px;right:28px}.background-art{width:350px;opacity:.23}.review-title strong{font-size:16px}.review-title>span{font-size:11px}}
@media(max-width:520px){.artboard{padding:16px;min-height:850px}.review-title{align-items:flex-start;gap:12px}.review-title>span{max-width:108px;text-align:right}.review-title strong{font-size:14px}.toolbar{padding:0 16px;height:64px}.toolbar>.brand{font-size:16px}.toolbar-right{gap:10px}.main-body{padding:24px 20px 0}.mode-switch{display:flex;width:100%;margin-bottom:24px}.mode-button{min-width:0;flex:1;padding:0 6px;gap:7px;font-size:13px}.mode-heading h1{font-size:21px}.select-field{padding:0 10px;gap:8px}.select-field>span{gap:6px}.select-field .select-meta{font-size:11px;gap:4px}.select-field>span>span{font-size:12px}.background-art{display:none}.main-footer{left:20px;right:20px;font-size:10px}.main-footer>span{gap:4px}.review-footer{font-size:10px;gap:16px;align-items:flex-start}.review-footer>span{max-width:50%}.field-note{gap:5px;font-size:11px}.table-header{grid-template-columns:minmax(0,1fr) 58px 36px;padding:0 9px}.session-row{grid-template-columns:minmax(0,1fr) 58px 36px;padding:12px 9px;gap:5px}.session-name{gap:7px}.session-name strong{font-size:12px;line-height:1.6;overflow-wrap:anywhere}.session-name>svg{width:16px}.grant-state{font-size:10px;gap:3px}.remove-button{font-size:11px}.section-heading h2{font-size:15px}.section-heading>span{font-size:10px}.scope-summary{font-size:10px}.connected-heading p{font-size:11px;gap:5px}.peer-heading{margin-top:24px}.modal-body{padding:18px 16px}.modal footer{padding:16px}.modal .primary{min-width:125px;font-size:12px}.modal footer>span{font-size:11px}}
`;

const screens=[
  {source:'05-invite-light',name:'01-invite',mode:'invite',title:'默认 · 邀请同事'},
  {source:'06-join-light',name:'02-join',mode:'join',title:'切换 · 加入同事'},
  {source:'07-connected-light',name:'03-connected',mode:'connected',title:'连接后的授权会话'},
  {source:'08-session-picker-light',name:'04-session-picker',mode:'invite',title:'选择参与会话'}
];
const browser=await chromium.launch({headless:true});
const checks=[];
try{
  const page=await browser.newPage({viewport:{width:1360,height:910},deviceScaleFactor:1.5});
  await page.emulateMedia({reducedMotion:'reduce'});
  for(const item of screens){
    await page.goto(pathToFileURL(join(previous,item.source+'.html')).href);
    await page.addStyleTag({content:css});
    await page.evaluate(({mode,title,inviteIcon,joinIcon})=>{
      document.querySelector('.sidebar').remove();
      document.querySelector('title').textContent='Codex Bridge V3 '+title;
      document.querySelector('.review-title strong').textContent='Codex Bridge · '+title;
      document.querySelector('.review-title>span').textContent='V3 设计稿 · 无侧边栏 · 待确认';
      document.querySelector('.review-footer>span').textContent='默认邀请同事 · 两个按钮切换 · 一次只显示一种操作';
      document.querySelector('.review-footer>span:last-child').textContent='虚构会话 · 尚未修改插件';
      const brand=document.querySelector('.toolbar>span');brand.className='brand';brand.textContent='Codex Bridge';
      if(mode!=='connected'){
        const nav=document.createElement('nav');nav.className='mode-switch';nav.setAttribute('aria-label','协作方式');
        nav.innerHTML=`<button class="mode-button" data-mode="invite" ${mode==='invite'?'aria-current="page"':''}>${inviteIcon}邀请同事</button><button class="mode-button" data-mode="join" ${mode==='join'?'aria-current="page"':''}>${joinIcon}加入同事</button>`;
        document.querySelector('.main-body').prepend(nav);
        document.querySelector('.mode-heading h1').textContent=mode==='invite'?'发起一次协作':'连接同事的 Codex';
        document.querySelector('.mode-heading p').textContent=mode==='invite'?'选择本人的会话，生成一次性协作码。':'粘贴同事发来的协作码，再选择本人的会话。';
      }
    },{...item,inviteIcon:icon('ArrowUpFromLine',17),joinIcon:icon('LogIn',17)});
    // Navigation is confined to local review files; form controls never call tools.
    const script=await page.addScriptTag({content:`window.addEventListener('DOMContentLoaded',()=>{document.querySelectorAll('.mode-button').forEach(button=>button.addEventListener('click',()=>{location.href=button.dataset.mode==='join'?'02-join.html':'01-invite.html';}));});`});
    // Serialize handlers as a script for the saved review HTML.
    await script.evaluate(el=>el.dataset.designOnly='true');
    await page.evaluate(()=>document.fonts.ready);
    await writeFile(join(root,item.name+'.html'),await page.content(),'utf8');
    await page.goto(pathToFileURL(join(root,item.name+'.html')).href);
    await page.evaluate(()=>document.fonts.ready);
    const layout=await page.evaluate(()=>({
      width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight,
      sidebarCount:document.querySelectorAll('.sidebar').length,
      selectedMode:document.querySelector('.mode-button[aria-current=page]')?.dataset.mode??'connected',
      forms:document.querySelectorAll('.form-content').length,
      backgroundLoaded:document.querySelector('img').complete&&document.querySelector('img').naturalWidth>0,
      overflow:[...document.querySelectorAll('h1,h2,p,button,label,.session-name,.select-field')].filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+3).map(el=>el.textContent.slice(0,60)),
      contentBottom:document.querySelector('.main-body').getBoundingClientRect().bottom,
      footerTop:document.querySelector('.main-footer').getBoundingClientRect().top
    }));
    if(layout.sidebarCount||layout.overflow.length||!layout.backgroundLoaded||layout.contentBottom>layout.footerTop)throw Error(JSON.stringify(layout));
    await page.screenshot({path:join(root,item.name+'.png'),fullPage:true});
    checks.push({screen:item.name,...layout});
  }
  // Check the local mode switch preserves exclusivity. No host or backend exists here.
  await page.goto(pathToFileURL(join(root,'01-invite.html')).href);
  await page.getByRole('button',{name:'加入同事',exact:true}).click();
  await page.waitForURL('**/02-join.html');
  if(await page.locator('.mode-button[aria-current=page]').getAttribute('data-mode')!=='join'||await page.locator('.form-content').count()!==1)throw Error('MODE_SWITCH_FAILED');
  await page.getByRole('button',{name:'邀请同事',exact:true}).click();
  await page.waitForURL('**/01-invite.html');
  if(await page.locator('.mode-button[aria-current=page]').getAttribute('data-mode')!=='invite')throw Error('RETURN_MODE_FAILED');
  // Only responsive layout checks, not product or native plugin acceptance.
  for(const width of [780,375]){
    await page.setViewportSize({width,height:910});
    for(const file of ['01-invite','02-join','03-connected']){
      await page.goto(pathToFileURL(join(root,file+'.html')).href);
      const result=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('h1,h2,p,button,label,.session-name,.select-field')].filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+3).map(el=>el.textContent.slice(0,60))}));
      if(result.scrollWidth>width||result.overflow.length)throw Error(JSON.stringify({file,...result}));
      checks.push({screen:file,kind:'responsive',...result});
    }
  }
}finally{await browser.close();}
const after=await hashes();
if(JSON.stringify(before)!==JSON.stringify(after))throw Error('PRODUCT_FILES_CHANGED');
const baseline=JSON.parse(await readFile(join(previous,'light-design-review.json'),'utf8'));
if(JSON.stringify(after)!==JSON.stringify(baseline.productFileHashes))throw Error('PRODUCT_FILES_DIFFER_FROM_V2');
await writeFile(join(root,'design-review.json'),JSON.stringify({at:new Date().toISOString(),kind:'isolated design only',defaultMode:'invite',modeSelection:'two adjacent buttons, one form at a time',sidebar:false,checks,localModeSwitch:true,productFilesUnchanged:true,productFilesMatchV2Baseline:true,productFileHashes:after,approval:'pending'},null,2)+'\n','utf8');
console.log(JSON.stringify({checks,localModeSwitch:true,productFilesUnchanged:true,productFilesMatchV2Baseline:true}));
