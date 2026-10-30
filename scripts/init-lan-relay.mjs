import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {isIP} from 'node:net';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {createRelayFiles} from './init-relay.mjs';

export async function prepareLanRelay({output,host,port,maxDeliveries,openssl='openssl',days=30}){
  if(!output||!host||!Number.isInteger(port)||port<1||port>65535||!Number.isInteger(maxDeliveries)||maxDeliveries<0||maxDeliveries>1000||!Number.isInteger(days)||days<1||days>365)throw Error('INVALID_LAN_SETUP');
  if(!isIP(host)&&(!host.split('.').every(label=>/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label))||host.length>253))throw Error('INVALID_LAN_HOST');
  const directory=resolve(output);await mkdir(dirname(directory),{recursive:true,mode:0o700});await mkdir(directory,{mode:0o700});
  const cert=join(directory,'server-cert.pem'),key=join(directory,'server-key.pem'),requestConfig=join(directory,'certificate-request.cnf');
  // A config file avoids requiring the newer OpenSSL -addext flag on macOS.
  await writeFile(requestConfig,'[req]\ndistinguished_name=dn\nx509_extensions=bridge\nprompt=no\n[dn]\nCN=Codex Bridge LAN\n[bridge]\nsubjectAltName='+(isIP(host)?'IP:':'DNS:')+host+'\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,digitalSignature,keyEncipherment,keyCertSign,cRLSign\nextendedKeyUsage=serverAuth\n',{flag:'wx',mode:0o600});
  try{await promisify(execFile)(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days',String(days),'-config',requestConfig],{windowsHide:true,timeout:30000,maxBuffer:1024*1024});}
  catch{throw Error('LOCAL_CERTIFICATE_NOT_CREATED');}
  const result=await createRelayFiles({output:directory,url:'https://'+(isIP(host)===6?'['+host+']':host)+':'+port,port,maxDeliveries,host:isIP(host)===6?'::':'0.0.0.0',tlsCert:cert,tlsKey:key,clientCa:cert});
  return {...result,scope:'LAN certificate preparation only; no service started'};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [output,host,port,budget,...args]=process.argv.slice(2),options={output,host,port:Number(port),maxDeliveries:Number(budget)};
  try{
    const seen=new Set();for(let index=0;index<args.length;index++){
      const key={'--openssl':'openssl','--days':'days'}[args[index]];
      if(!key||seen.has(key)||!args[index+1]||args[index+1].startsWith('--'))throw Error('INVALID_LAN_SETUP');seen.add(key);options[key]=key==='days'?Number(args[++index]):args[++index];
    }
    console.log(JSON.stringify(await prepareLanRelay(options)));
  }catch(error){
    const known=['INVALID_LAN_SETUP','INVALID_LAN_HOST','LOCAL_CERTIFICATE_NOT_CREATED'];
    console.error('局域网配置未生成：'+(error.code==='EEXIST'?'目录已存在，未覆盖。':known.includes(error.message)?error.message:'检查输出目录、OpenSSL 和证书。'));process.exitCode=1;
  }
}
