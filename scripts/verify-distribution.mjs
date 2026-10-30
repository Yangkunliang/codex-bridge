import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createInterface} from 'node:readline';
import {mkdtemp,mkdir,writeFile,readFile,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';

const [source,cliPath,...extra]=process.argv.slice(2);
if(!source||!cliPath||extra.some(arg=>arg!=='--portable-installer')||extra.length>1)throw Error('Usage: node scripts/verify-distribution.mjs <unpacked marketplace> <installed Codex CLI JavaScript entry> [--portable-installer]');
const portableInstaller=extra.includes('--portable-installer');
const marketplace=resolve(source),cli=resolve(cliPath),payload=join(marketplace,'plugins/codex-bridge');
const manifest=JSON.parse(await readFile(join(payload,'.codex-plugin/plugin.json'),'utf8'));
const launch=JSON.parse(await readFile(join(payload,'.mcp.json'),'utf8')).mcpServers?.['codex-bridge'];
if(launch?.command!=='node'||launch.cwd!=='.'||JSON.stringify(launch.args)!==JSON.stringify(['src/run-panel.mjs'])||launch.env)throw Error('NOT_A_PORTABLE_RELEASE');
await mkdir('.cache',{recursive:true});const home=await mkdtemp(resolve('.cache/distribution-check-'));
// Never inherit the actual desktop pipe, executor, owner file or account home.
// This diagnostic installs only inside its fresh private test home, opens no
// conversation, calls no model, and never accepts server approval requests.
const env={...process.env,CODEX_HOME:home,CODEX_APP_TOOLS_PIPE_PATH:'',CODEX_THREAD_ID:'',CODEX_BRIDGE_CONFIG_PATH:''};
const exec=promisify(execFile);
let installerChecks=null;
if(process.platform==='win32'||portableInstaller){
  const ownerPath=join(home,'synthetic owner.json'),destination=join(home,'codex-bridge/owner.json');
  const config={relayUrl:'http://127.0.0.1:1',ownerToken:randomBytes(32).toString('base64url'),maxDeliveries:0,requestTimeoutMs:1000};
  await writeFile(ownerPath,JSON.stringify(config),{mode:0o600});
  const installArgs=portableInstaller?[join(marketplace,'install-panel.mjs'),'--bundle',marketplace,'--cli-entry',cli,'--owner-config',ownerPath]:['-NoProfile','-File',join(marketplace,'install-panel.ps1'),'-OwnerConfigPath',ownerPath];
  const install=extra=>exec(portableInstaller?process.execPath:'powershell.exe',[...installArgs,...extra],{env,cwd:marketplace,windowsHide:true,timeout:120000});
  if(portableInstaller){
    await exec(process.execPath,[join(marketplace,'install-panel.mjs'),'--bundle',marketplace,'--cli-entry',cli,'--install-only'],{env,cwd:marketplace,windowsHide:true,timeout:120000});
    let imported=false;try{await readFile(destination);imported=true;}catch(error){if(error.code!=='ENOENT')throw error;}
    if(imported)throw Error('INSTALL_ONLY_CREATED_OWNER_CONFIG');
  }
  await install([]);
  const original=await readFile(destination,'utf8');
  if(JSON.stringify(JSON.parse(original))!==JSON.stringify(config))throw Error('INSTALLER_CONFIG_IMPORT_FAILED');
  let refused=false;try{await install([]);}catch{refused=true;}
  if(!refused||await readFile(destination,'utf8')!==original)throw Error('INSTALLER_OVERWROTE_WITHOUT_EXPLICIT_REPLACE');
  const replacement={...config,ownerToken:randomBytes(32).toString('base64url')};await writeFile(ownerPath,JSON.stringify(replacement),{mode:0o600});
  await install([portableInstaller?'--replace-owner-config':'-ReplaceOwnerConfig']);
  const backups=(await readdir(join(home,'codex-bridge'))).filter(name=>name.startsWith('owner.json.backup-'));
  if(backups.length!==1||await readFile(join(home,'codex-bridge',backups[0]),'utf8')!==original||JSON.stringify(JSON.parse(await readFile(destination,'utf8')))!==JSON.stringify(replacement))throw Error('INSTALLER_REPLACEMENT_BACKUP_FAILED');
  installerChecks={freshInstall:true,implicitOverwriteRefused:true,explicitReplacementBackedUp:true,...(portableInstaller?{installOnlyPreservesMissingConfiguration:true}: {})};
}
await exec(process.execPath,[cli,'plugin','marketplace','add',marketplace,'--json'],{env,cwd:marketplace,windowsHide:true});
const installed=JSON.parse((await exec(process.execPath,[cli,'plugin','add','codex-bridge@codex-bridge-local-panel','--json'],{env,cwd:marketplace,windowsHide:true})).stdout);
const proc=spawn(process.execPath,[cli,'app-server','--stdio'],{env,cwd:marketplace,windowsHide:true,stdio:['pipe','pipe','ignore']});
let next=0;const pending=new Map(),lines=createInterface({input:proc.stdout});
const fail=error=>{for(const item of pending.values()){clearTimeout(item.timer);item.reject(error);}pending.clear();};
proc.on('error',fail);proc.on('exit',()=>fail(Error('ISOLATED_SERVER_CLOSED')));
lines.on('line',line=>{
  let message;try{message=JSON.parse(line);}catch{return;}
  const item=pending.get(message.id);
  if(item){clearTimeout(item.timer);pending.delete(message.id);message.error?item.reject(Error('DIAGNOSTIC_RPC_'+message.error.code)):item.resolve(message.result);}
  else if(message.id!=null&&message.method)proc.stdin.write(JSON.stringify({id:message.id,error:{code:-32601,message:'Diagnostic does not approve server requests'}})+'\n');
});
function request(method,params){return new Promise((resolve,reject)=>{
  const id=++next,timer=setTimeout(()=>{pending.delete(id);reject(Error('ISOLATED_DIAGNOSTIC_TIMEOUT'));},45000);
  pending.set(id,{resolve,reject,timer});proc.stdin.write(JSON.stringify({id,method,params})+'\n');
});}
try{
  await request('initialize',{clientInfo:{name:'isolated_plugin_release_check',version:'1'},capabilities:{experimentalApi:true}});
  proc.stdin.write(JSON.stringify({method:'initialized',params:{}})+'\n');
  const plugin=await request('plugin/read',{pluginName:'codex-bridge',marketplacePath:join(marketplace,'.agents/plugins/marketplace.json')});
  // Reading a resource waits for MCP startup. An initial inventory alone may
  // legitimately arrive before its asynchronous initialization completes.
  const resource=await request('mcpServer/resource/read',{server:'codex-bridge',uri:'ui://codex-bridge/collaboration-panel.html'});
  const inventory=await request('mcpServerStatus/list',{detail:'full'});
  const server=inventory.data?.find(item=>Object.values(item.tools||{}).some(tool=>tool.name==='bridge_panel_open'));
  if(!server)throw Error('MCP_NOT_LOADED_FROM_PORTABLE_CONFIG');
  const open=Object.values(server.tools).find(tool=>tool.name==='bridge_panel_open'),entrypoints=open._meta?.['openai/ui']?.entrypoints;
  if(JSON.stringify(entrypoints)!==JSON.stringify([{type:'global'},{type:'thread'}]))throw Error('ENTRYPOINTS_NOT_REGISTERED');
  const text=resource.contents?.find(item=>item.mimeType==='text/html;profile=mcp-app')?.text;
  const expected=await readFile(join(payload,'plugins/collaboration-panel/panel.html'),'utf8'),hash=value=>createHash('sha256').update(value).digest('hex');
  if(hash(text||'')!==hash(expected))throw Error('PORTABLE_RESOURCE_MISMATCH');
  const summary=plugin.plugin?.summary;
  if(installed.version!==manifest.version||summary?.localVersion!==manifest.version||!summary?.installed||!summary?.enabled||server.serverInfo?.version!==manifest.version)throw Error('PLUGIN_VERSION_OR_STATE_MISMATCH');
  const report={at:new Date().toISOString(),version:manifest.version,platform:process.platform,installer:portableInstaller?'node':'powershell',isolatedCodexHome:true,portableRelativePathsResolvedByOfficialCLI:true,installed:true,enabled:true,installerChecks,tools:Object.keys(server.tools).length,entrypoints,resourceMatches:true,desktopUIObserved:false,realChatAccess:false,modelTurns:0};
  await mkdir('.cache/evidence',{recursive:true});await writeFile('.cache/evidence/distribution-'+manifest.version+(portableInstaller?'-portable':'')+'.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{fail(Error('Diagnostic closed'));lines.close();proc.stdin.end();proc.kill();}
