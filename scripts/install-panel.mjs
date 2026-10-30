import {readFile,readdir,lstat,realpath} from 'node:fs/promises';
import {resolve,join,relative,isAbsolute,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const execute=promisify(execFile),pluginId='codex-bridge@codex-bridge-local-panel';
const inside=(root,path)=>{const name=relative(root,path);return name!==''&&!isAbsolute(name)&&name!=='..'&&!name.startsWith('..'+sep);};
async function rootFile(root,name){
  const path=join(root,name);
  if(!(await lstat(path)).isFile()||!inside(root,await realpath(path)))throw Error('INVALID_BUNDLE_ENTRY');
  return readFile(path,'utf8');
}

export async function verifyBundle(bundle){
  const root=await realpath(resolve(bundle)),payload=join(root,'plugins/codex-bridge');
  if(!(await lstat(payload)).isDirectory()||await realpath(payload)!==payload)throw Error('INVALID_PAYLOAD_DIRECTORY');
  const integrity=JSON.parse(await rootFile(root,'bundle-integrity.json'));
  if(typeof integrity.version!=='string'||!Array.isArray(integrity.files)||!integrity.files.length||integrity.installedRoot)throw Error('INVALID_BUNDLE_MANIFEST');
  const expected=new Map();
  for(const entry of integrity.files){
    if(!Array.isArray(entry)||entry.length!==2)throw Error('INVALID_BUNDLE_MANIFEST');
    const [name,hash]=entry;
    if(typeof name!=='string'||name.includes('\\')||name.includes('\0')||/^[A-Za-z]:/.test(name)||name.split('/').some(part=>!part||part==='.'||part==='..')||!inside(payload,resolve(payload,name))||expected.has(name)||typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw Error('INVALID_BUNDLE_MANIFEST');
    expected.set(name,hash);
  }
  if(integrity.bundleSha256&&createHash('sha256').update(JSON.stringify(integrity.files)).digest('hex')!==integrity.bundleSha256)throw Error('BUNDLE_DIGEST_MISMATCH');
  let count=0;
  async function walk(directory,prefix=''){
    for(const entry of await readdir(directory,{withFileTypes:true})){
      const name=prefix+entry.name,path=join(directory,entry.name);
      if(entry.isDirectory())await walk(path,name+'/');
      else if(entry.isFile()){
        if(!expected.has(name)||createHash('sha256').update(await readFile(path)).digest('hex')!==expected.get(name))throw Error('BUNDLE_FILE_MISMATCH');
        count++;
      }else throw Error('BUNDLE_SYMLINK_OR_SPECIAL_FILE');
    }
  }
  await walk(payload);
  if(count!==expected.size)throw Error('BUNDLE_FILE_MISMATCH');
  for(const required of ['.codex-plugin/plugin.json','.mcp.json','skills/codex-bridge/SKILL.md'])if(!expected.has(required))throw Error('INCOMPLETE_PLUGIN');
  const manifest=JSON.parse(await readFile(join(payload,'.codex-plugin/plugin.json'),'utf8'));
  const launch=JSON.parse(await readFile(join(payload,'.mcp.json'),'utf8')).mcpServers?.['codex-bridge'];
  if(manifest.name!=='codex-bridge'||manifest.version!==integrity.version||manifest.mcpServers!=='./.mcp.json'||manifest.skills!=='./skills/'||manifest.requires_local_executor!==true||launch?.command!=='node'||launch.cwd!=='.'||JSON.stringify(launch.args)!==JSON.stringify(['src/run-panel.mjs'])||launch.env)throw Error('NOT_A_PORTABLE_BUNDLE');
  const catalog=JSON.parse(await rootFile(root,'.agents/plugins/marketplace.json'));
  if(catalog.name!=='codex-bridge-local-panel'||catalog.plugins?.length!==1||catalog.plugins[0].name!=='codex-bridge'||catalog.plugins[0].source?.source!=='local'||catalog.plugins[0].source.path!=='./plugins/codex-bridge')throw Error('INVALID_MARKETPLACE');
  return {root,payload,version:integrity.version,files:count};
}

export async function installPanel({bundle,verifyOnly=false,installOnly=false,ownerConfigPath,replaceOwnerConfig=false,cliEntry,env=process.env,run=execute}){
  if((verifyOnly?1:0)+(installOnly?1:0)+(ownerConfigPath?1:0)!==1||replaceOwnerConfig&&!ownerConfigPath)throw Error('CHOOSE_VERIFY_INSTALL_ONLY_OR_OWNER_CONFIG');
  const verified=await verifyBundle(bundle);
  if(verifyOnly)return {verified:true,version:verified.version,files:verified.files,installed:false,modelTurns:0};
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(major<22||major===22&&minor<13)throw Error('NODE_22_13_REQUIRED');
  await import('node:sqlite');
  const command=cliEntry?process.execPath:'codex',prefix=cliEntry?[resolve(cliEntry)]:[];
  const options={cwd:verified.root,env,windowsHide:true,timeout:120000,maxBuffer:1024*1024};
  const call=async(stage,executable,args)=>{
    try{return await run(executable,args,options);}catch{throw Error(stage);}
  };
  await call('CODEX_CLI_UNAVAILABLE',command,[...prefix,'--version']);
  if(ownerConfigPath){
    if(!JSON.parse(await rootFile(verified.root,'bundle-integrity.json')).files.some(([name])=>name==='scripts/setup-owner.mjs'))throw Error('OWNER_IMPORTER_MISSING');
    await call('OWNER_CONFIG_NOT_IMPORTED',process.execPath,[join(verified.payload,'scripts/setup-owner.mjs'),resolve(ownerConfigPath),...(replaceOwnerConfig?['--replace']:[])]);
  }
  await call('MARKETPLACE_REGISTRATION_FAILED',command,[...prefix,'plugin','marketplace','add',verified.root]);
  const installed=await call('PLUGIN_INSTALLATION_FAILED',command,[...prefix,'plugin','add',pluginId,'--json']);
  let result;try{result=JSON.parse(installed.stdout);}catch{throw Error('INVALID_INSTALLATION_RESULT');}
  if(result.version!==verified.version)throw Error('INSTALLED_VERSION_MISMATCH');
  return {verified:true,version:verified.version,files:verified.files,installed:true,ownerConfigImported:Boolean(ownerConfigPath),restartRequired:true,nativeDesktopVerified:false,modelTurns:0};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2),options={bundle:fileURLToPath(new URL('./',import.meta.url))};
  if(args.length===1&&args[0]==='--help')console.log('node install-panel.mjs [--bundle <marketplace directory>] (--verify-only | --install-only | --owner-config <own JSON>) [--replace-owner-config] [--cli-entry <Codex CLI JS>]');
  else try{
    const seen=new Set();
    for(let index=0;index<args.length;index++){
      const arg=args[index];if(seen.has(arg))throw Error('INVALID_INSTALL_OPTION');seen.add(arg);
      const flag={'--verify-only':'verifyOnly','--install-only':'installOnly','--replace-owner-config':'replaceOwnerConfig'}[arg];
      const value={'--bundle':'bundle','--owner-config':'ownerConfigPath','--cli-entry':'cliEntry'}[arg];
      if(flag)options[flag]=true;
      else if(value&&args[index+1]&&!args[index+1].startsWith('--'))options[value]=args[++index];
      else throw Error('INVALID_INSTALL_OPTION');
    }
    console.log(JSON.stringify(await installPanel(options)));
    if(!options.verifyOnly)console.log('安装完成。请在合适时机重开客户端；本人协作配置、Mac 客户端现场和双机连接仍需分别核对。');
  }catch(error){
    const known=['INVALID_BUNDLE_ENTRY','INVALID_PAYLOAD_DIRECTORY','INVALID_BUNDLE_MANIFEST','BUNDLE_DIGEST_MISMATCH','BUNDLE_FILE_MISMATCH','BUNDLE_SYMLINK_OR_SPECIAL_FILE','INCOMPLETE_PLUGIN','NOT_A_PORTABLE_BUNDLE','INVALID_MARKETPLACE','CHOOSE_VERIFY_INSTALL_ONLY_OR_OWNER_CONFIG','NODE_22_13_REQUIRED','CODEX_CLI_UNAVAILABLE','OWNER_IMPORTER_MISSING','OWNER_CONFIG_NOT_IMPORTED','MARKETPLACE_REGISTRATION_FAILED','PLUGIN_INSTALLATION_FAILED','INVALID_INSTALLATION_RESULT','INSTALLED_VERSION_MISMATCH','INVALID_INSTALL_OPTION'];
    console.error('安装未完成：'+(known.includes(error.message)?error.message:'检查目录、文件权限、Node.js 与 Codex CLI。'));process.exitCode=1;
  }
}
