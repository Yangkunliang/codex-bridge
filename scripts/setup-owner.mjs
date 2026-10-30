import { readFile,mkdir,writeFile,copyFile,rename,unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve,join,dirname,isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID,X509Certificate } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseOwnerConfig } from '../src/runtime-config.mjs';

export async function setupOwner({source,home=process.env.CODEX_HOME||join(homedir(),'.codex'),replace=false}){
  const value=JSON.parse(await readFile(source,'utf8'));
  if(typeof value.relayCaCertificate==='string'&&!isAbsolute(value.relayCaCertificate))value.relayCaCertificate=resolve(dirname(resolve(source)),value.relayCaCertificate);
  const config=parseOwnerConfig(value);
  if(config.relayCaCertificate)new X509Certificate(await readFile(config.relayCaCertificate));
  const directory=join(resolve(home),'codex-bridge'),destination=join(directory,'owner.json');
  await mkdir(directory,{recursive:true,mode:0o700});
  let backup;
  if(replace){
    try{backup=destination+'.backup-'+randomUUID();await copyFile(destination,backup,constants.COPYFILE_EXCL);}catch(error){if(error.code!=='ENOENT')throw error;backup=undefined;}
  }
  // An explicit operator imports credentials; the model and panel never see
  // the token. Replacing one owner's config does not grant any conversation.
  const text=JSON.stringify(config,null,2)+'\n';
  if(replace){
    const temporary=destination+'.tmp-'+randomUUID();
    try{await writeFile(temporary,text,{encoding:'utf8',mode:0o600,flag:'wx'});await rename(temporary,destination);}
    finally{await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}
  }else await writeFile(destination,text,{encoding:'utf8',mode:0o600,flag:'wx'});
  return {configured:true,destination,...(backup?{backup}:{}),maxDeliveries:config.maxDeliveries,modelTurns:0};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2),source=args.shift();let replace=false,home;
  for(let i=0;i<args.length;i++){if(args[i]==='--replace')replace=true;else if(args[i]==='--home'&&args[i+1])home=args[++i];else throw Error('INVALID_SETUP_OPTION');}
  if(!source)throw Error('Usage: node setup-owner.mjs <own config JSON> [--home <Codex home>] [--replace]');
  try{console.log(JSON.stringify(await setupOwner({source:resolve(source),...(home?{home}:{}),replace})));}
  catch(error){console.error(error.code==='EEXIST'?'已有协作配置，未覆盖。需要更换时显式使用 --replace，原配置会备份。':'配置未导入。请使用本人的有效配置文件，确认路径和文件权限。');process.exitCode=1;}
}
