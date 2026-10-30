import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
// Use the actual installed CLI entry point supplied explicitly by the operator.
// Never read auth files, private databases, history bodies, or start any model turn.
const bin = process.argv[2];
if (!bin) throw new Error('Usage: node scripts/probe-client.mjs /absolute/path/to/codex.js');
const mcpProbe = process.argv.includes('--mcp-probe');
const installedProbe = process.argv.includes('--installed-probe');
if(mcpProbe && installedProbe) throw new Error('Choose isolated or installed probe, not both');
if(mcpProbe) await mkdir(new URL('../.cache/probe-cli-home',import.meta.url),{recursive:true});
const args = [bin, 'app-server', '--stdio'];
if(mcpProbe) args.push('-c', 'mcp_servers.bridge_probe.command="node"', '-c', `mcp_servers.bridge_probe.args=${JSON.stringify([fileURLToPath(new URL('../plugins/compatibility-probe/server.mjs',import.meta.url))])}`);
const proc = spawn(process.execPath, args, {stdio:['pipe','pipe','pipe'], env: mcpProbe ? {...process.env,CODEX_HOME:fileURLToPath(new URL('../.cache/probe-cli-home',import.meta.url))} : process.env});
let stderrText = '';
proc.stderr.on('data',chunk=>{stderrText+=chunk.toString();});
const pending = new Map(); let nextId=0;
const startup=[];let closed=false;
const errorFlags=value=>({moduleNotFound:/Cannot find module|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND/i.test(value),unexpandedPluginRoot:/\$\{(?:CODEX_)?PLUGIN_ROOT\}/.test(value),executableNotFound:/os error 2\b|ENOENT|program not found/i.test(value),directoryInvalid:/os error 267\b|目录名称无效|directory name is invalid/i.test(value),handshakeFailed:/handshake|initialize response/i.test(value),timeout:/timed out|timeout/i.test(value)});
const safeProbeError=message=>/\b(token|cookie|password|secret|authorization|api[-_]?key|bearer)\b/i.test(message)?'Error details withheld because they contain credential-related labels':message;
const lines = createInterface({input:proc.stdout});
lines.on('line',line=>{try{
  const m=JSON.parse(line),p=pending.get(m.id);
  if(p){pending.delete(m.id);m.error?p.reject(new Error(m.error.message)):p.resolve(m.result);}
  if(m.method==='mcpServer/startupStatus/updated' && /codex.bridge.*probe|bridge.probe/i.test(m.params?.name || '')) {
    startup.push({name:m.params.name,status:m.params.status,errorPresent:Boolean(m.params.error),failureReason:m.params.failureReason,errorFlags:errorFlags(m.params.error || '')});
  }
}catch{/* ignore non-RPC startup text */}});
const rejectPending=error=>{for(const p of pending.values())p.reject(error);pending.clear();};
proc.on('exit',()=>{closed=true;rejectPending(new Error('App server exited'));});
proc.on('error',error=>{closed=true;rejectPending(error);});
proc.stdin.on('error',error=>{closed=true;rejectPending(error);});
const request=(method,params)=>new Promise((resolve,reject)=>{if(closed){reject(new Error('App server closed'));return;}const id=++nextId;pending.set(id,{resolve,reject});proc.stdin.write(JSON.stringify({id,method,params})+'\n');});
// Bounded diagnostic deadline only; not a bridge polling/retry policy.
const deadline=setTimeout(()=>{closed=true;rejectPending(new Error('Diagnostic timeout'));proc.kill();},15000);
try {
  const initialized=await request('initialize',{clientInfo:{name:'codex_bridge_readonly_probe',version:'0.1.0'},capabilities:{experimentalApi:true}});
  proc.stdin.write(JSON.stringify({method:'initialized',params:{}})+'\n');
  const list=await request('thread/list',{cwd:process.cwd(),useStateDbOnly:true});
  const result={observedAt:new Date().toISOString(),scope:'installed CLI app-server; not desktop panel rendering',initializeKeys:Object.keys(initialized),userAgent:initialized.userAgent,threadList:{cwd:process.cwd(),count:list.data?.length ?? null,responseKeys:Object.keys(list),itemKeys:list.data?.[0]?Object.keys(list.data[0]):[]},historyRead:false,turnStarted:false};
  if(mcpProbe) {
    const inventory=await request('mcpServerStatus/list',{detail:'full'});
    const probe=inventory.data.find(x=>x.name==='bridge_probe');
    result.mcp={isolatedHome:true,registered:Boolean(probe),toolNames:Object.keys(probe?.tools||{}),tools:Object.values(probe?.tools||{}).map(t=>({name:t.name,meta:t._meta})),resources:probe?.resources?.map(r=>({uri:r.uri,mimeType:r.mimeType}))};
    const plugin=await request('plugin/read',{pluginName:'codex-bridge-compatibility-probe',marketplacePath:fileURLToPath(new URL('../.cache/probe-marketplace/.agents/plugins/marketplace.json',import.meta.url))});
    result.localPluginRead={responseKeys:Object.keys(plugin),pluginKeys:Object.keys(plugin.plugin || {}),mcpServers:plugin.plugin?.mcpServers};
  }
  if(installedProbe) {
    const plugin=await request('plugin/read',{pluginName:'codex-bridge-compatibility-probe',marketplacePath:fileURLToPath(new URL('../.cache/probe-marketplace/.agents/plugins/marketplace.json',import.meta.url))});
    // Only the prepared probe's public package metadata; no client config contents.
    result.installedPlugin={summary:plugin.plugin?.summary,mcpServers:plugin.plugin?.mcpServers};
    const effective=await request('config/read',{cwd:process.cwd(),includeLayers:false});
    const config=effective.config?.mcp_servers?.['bridge-probe'];
    result.probeConfiguration={visible:Boolean(config),nodeCommand:config?.command==='node',unexpandedRoot:config?.args?.some(x=>x.includes('${CODEX_PLUGIN_ROOT}')),serverScriptArgument:config?.args?.some(x=>x.endsWith('server.mjs'))};
    let resourceRead;
    try {
      const resource=await request('mcpServer/resource/read',{server:'bridge-probe',uri:'ui://codex-bridge/compatibility-probe.html'});
      resourceRead={ok:true,responseKeys:Object.keys(resource)};
    }catch(error){resourceRead={ok:false,error:safeProbeError(error.message),diagnosticTimeout:error.message==='Diagnostic timeout',errorFlags:errorFlags(error.message)};}
    let candidates=[];
    if(!closed){const inventory=await request('mcpServerStatus/list',{detail:'full'});candidates=inventory.data.filter(x=>/codex.bridge.*probe|bridge.probe/i.test(x.name));}
    result.installedMcp={isolatedHome:false,configurationOverrides:false,resourceRead,startup,stderrFlags:errorFlags(stderrText),servers:candidates.map(server=>({name:server.name,authStatus:server.authStatus,toolNames:Object.keys(server.tools||{}),tools:Object.values(server.tools||{}).map(t=>({name:t.name,meta:t._meta})),resources:server.resources?.map(r=>({uri:r.uri,mimeType:r.mimeType}))}))};
  }
  await mkdir('.cache/evidence',{recursive:true});await writeFile(`.cache/evidence/${installedProbe?'client-installed-probe':mcpProbe?'client-mcp-probe':'client-probe'}.json`,JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
} finally {clearTimeout(deadline);lines.close();proc.stdin.end();proc.kill();}
