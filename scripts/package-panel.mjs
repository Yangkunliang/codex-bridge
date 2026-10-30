import { cp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve, basename } from 'node:path';
import { homedir } from 'node:os';

const root=new URL('../',import.meta.url),outputIndex=process.argv.indexOf('--output');
if(outputIndex!==-1&&!process.argv[outputIndex+1])throw Error('OUTPUT_DIRECTORY_REQUIRED');
const {pathToFileURL}=await import('node:url');
const output=outputIndex===-1?new URL('../.cache/panel-marketplace/',import.meta.url):pathToFileURL(resolve(process.argv[outputIndex+1])+'/');
const target=new URL('plugins/codex-bridge/',output);
await mkdir(target,{recursive:true});
for(const name of ['.codex-plugin','.mcp.json'])await cp(new URL(`plugins/collaboration-panel/${name}`,root),new URL(name,target),{recursive:true});
await mkdir(new URL('src/',target),{recursive:true});
for(const name of ['bridge.mjs','panel-service.mjs','panel-mcp.mjs','run-panel.mjs','codex-sessions.mjs','desktop-sessions.mjs','delivery-journal.mjs','relay-client.mjs','local-authority.mjs','live-panel-service.mjs','runtime-bootstrap.mjs','runtime-router.mjs','executor-context.mjs','runtime-config.mjs','managed-relay.mjs','run-managed-relay.mjs','relay-service.mjs'])await cp(new URL(`src/${name}`,root),new URL(`src/${name}`,target));
await mkdir(new URL('scripts/',target),{recursive:true});
for(const name of ['setup-owner.mjs','init-relay.mjs','init-lan-relay.mjs','run-relay.mjs'])await cp(new URL('scripts/'+name,root),new URL('scripts/'+name,target));
await mkdir(new URL('plugins/collaboration-panel/',target),{recursive:true});
await cp(new URL('plugins/collaboration-panel/panel.html',root),new URL('plugins/collaboration-panel/panel.html',target));
await cp(new URL('.agents/skills/codex-bridge/',root),new URL('skills/codex-bridge/',target),{recursive:true});
if(process.argv.includes('--reuse-dependencies')){
  // Reuse only byte-identical files. No lock/version assumption substitutes for
  // checking the actual source and prepared dependency trees.
  const sourceFiles=await inventory(new URL('node_modules/',root),true);
  const targetFiles=await inventory(new URL('node_modules/',target)).catch(()=>[]);
  const sourceMap=new Map(sourceFiles),targetMap=new Map(targetFiles);
  if(targetFiles.some(([name])=>!sourceMap.has(name)))throw new Error('PREPARED_DEPENDENCIES_HAVE_EXTRA_FILES');
  for(const [name,hash] of sourceFiles)if(targetMap.get(name)!==hash){
    const destination=new URL('node_modules/'+name,target);
    await mkdir(new URL('./',destination),{recursive:true});
    await cp(new URL('node_modules/'+name,root),destination);
  }
  const verified=await inventory(new URL('node_modules/',target));
  if(JSON.stringify(sourceFiles)!==JSON.stringify(verified))throw new Error('PREPARED_DEPENDENCIES_MISMATCH');
  console.log('Verified and reused '+verified.length+' dependency files.');
}else await cp(new URL('node_modules/',root),new URL('node_modules/',target),{recursive:true,filter:source=>basename(source)!=='.bin'});
await cp(new URL('package-lock.json',root),new URL('dependency-lock.json',target));
const manifest=JSON.parse(await readFile(new URL('.codex-plugin/plugin.json',target),'utf8'));
const installedRoot=join(process.env.CODEX_HOME||join(homedir(),'.codex'),'plugins','cache','codex-bridge-local-panel',manifest.name,manifest.version);
const configIndex=process.argv.indexOf('--local-acceptance-config');
let configPath;
if(configIndex!==-1){if(!process.argv[configIndex+1])throw new Error('ACCEPTANCE_CONFIG_PATH_REQUIRED');configPath=resolve(process.argv[configIndex+1]);const value=JSON.parse(await readFile(configPath,'utf8'));if(value.schemaVersion!==1||Object.keys(value.chatProfiles||{}).length!==2)throw new Error('INVALID_LOCAL_PROFILES');}
await writeFile(new URL('.mcp.json',target),JSON.stringify({mcpServers:{'codex-bridge':{command:'node',args:['src/run-panel.mjs'],cwd:'.',...(configPath?{env:{CODEX_BRIDGE_CONFIG_PATH:configPath}}:{}),env_vars:['CODEX_APP_TOOLS_PIPE_PATH','CODEX_THREAD_ID','CODEX_HOME',...(!configPath?['CODEX_BRIDGE_CONFIG_PATH']:[])]}}},null,2));
await mkdir(new URL('.agents/plugins/',output),{recursive:true});
await writeFile(new URL('.agents/plugins/marketplace.json',output),JSON.stringify({name:'codex-bridge-local-panel',plugins:[{name:manifest.name,source:{source:'local',path:'./plugins/codex-bridge'},policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'},category:'Productivity'}]},null,2));
async function paths(directory,prefix='',skipBin=false){
  const files=[];
  for(const entry of (await readdir(directory,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
    // npm creates platform-specific .bin symlinks on macOS. Runtime modules
    // are loaded by Node directly; their command-line wrappers are not needed.
    if(skipBin&&entry.name==='.bin')continue;
    const path=prefix+entry.name,location=new URL(entry.name+(entry.isDirectory()?'/':''),directory);
    if(entry.isDirectory())files.push(...await paths(location,path+'/',skipBin));
    else if(entry.isFile())files.push([path,location]);
    else throw new Error('Unsupported package entry');
  }return files;
}
async function inventory(directory,skipBin=false){
  const files=await paths(directory,'',skipBin),result=[];
  // Bound open files while allowing independent reads to progress together.
  for(let i=0;i<files.length;i+=16)result.push(...await Promise.all(files.slice(i,i+16).map(async([name,path])=>[name,createHash('sha256').update(await readFile(path)).digest('hex')])));
  return result;
}
const files=await inventory(target),bundleSha256=createHash('sha256').update(JSON.stringify(files)).digest('hex');
await writeFile(new URL('bundle-integrity.json',output),JSON.stringify({version:manifest.version,...(configPath?{installedRoot}:{}),bundleSha256,files},null,2));
await cp(new URL('scripts/install-panel.mjs',root),new URL('install-panel.mjs',output));
for(const [source,name] of [['distribution.md','README.md'],['macos-installation.md','macos-installation.md'],['network-setup.md','network-setup.md']]){
  const text=(await readFile(new URL('docs/'+source,root),'utf8')).replaceAll('../.agents/skills/codex-bridge/references/usage-guide.md','plugins/codex-bridge/skills/codex-bridge/references/usage-guide.md').replaceAll('(distribution.md)','(README.md)');
  await writeFile(new URL(name,output),text);
}
console.log(`Panel prepared only, NOT installed. ${files.length} files; SHA-256 ${bundleSha256}`);
