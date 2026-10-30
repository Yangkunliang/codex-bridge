import {mkdir,writeFile,access,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomBytes,createHash,X509Certificate,createPrivateKey} from 'node:crypto';
import {isIP} from 'node:net';
import {createSecureContext} from 'node:tls';
import {fileURLToPath} from 'node:url';
import {RelayClient} from '../src/relay-client.mjs';

export async function createRelayFiles({output,url,port,maxDeliveries,managed=false,host,tlsCert,tlsKey,clientCa}){
  if(!output||!url||!Number.isInteger(port)||port<1||port>65535||!Number.isInteger(maxDeliveries)||maxDeliveries<0||maxDeliveries>1000)throw Error('INVALID_RELAY_SETUP');
  new RelayClient({url,token:'validation-only',requestTimeoutMs:20000});
  const endpoint=new URL(url),hostname=endpoint.hostname.replaceAll(/[\[\]]/g,''),loopback=['127.0.0.1','::1','localhost'];
  if(managed&&(endpoint.protocol!=='http:'||!['127.0.0.1','::1'].includes(hostname)||Number(endpoint.port)!==port||tlsCert||tlsKey||clientCa||host&&host!==hostname))throw Error('MANAGED_RELAY_MUST_BE_LOCAL');
  const listenHost=host||(managed?hostname:'127.0.0.1');
  if(!isIP(listenHost)&&listenHost!=='localhost')throw Error('INVALID_LISTEN_HOST');
  if(Boolean(tlsCert)!==Boolean(tlsKey))throw Error('TLS_CERTIFICATE_AND_KEY_REQUIRED');
  if(!loopback.includes(listenHost)&&!tlsCert)throw Error('NONLOCAL_LISTENER_REQUIRES_TLS');
  let tls,ca;
  if(tlsCert){
    if(endpoint.protocol!=='https:')throw Error('TLS_ENDPOINT_REQUIRES_HTTPS');
    const cert=await readFile(resolve(tlsCert)),key=await readFile(resolve(tlsKey)),identity=new X509Certificate(cert);
    createSecureContext({cert,key});
    if(!identity.checkPrivateKey(createPrivateKey(key)))throw Error('TLS_KEY_MISMATCH');
    if(!(isIP(hostname)?identity.checkIP(hostname):identity.checkHost(hostname)))throw Error('TLS_CERTIFICATE_HOST_MISMATCH');
    tls={cert:resolve(tlsCert),key:resolve(tlsKey)};
  }
  if(clientCa){
    if(endpoint.protocol!=='https:')throw Error('CUSTOM_CA_REQUIRES_HTTPS');
    ca=await readFile(resolve(clientCa));new X509Certificate(ca);
  }
  const directory=resolve(output),paths=['relay.json','owner-a.json','owner-b.json',...(ca?['relay-ca.pem']:[])].map(name=>join(directory,name));
  for(const path of paths){try{await access(path);throw Error('REFUSE_TO_OVERWRITE_EXISTING_CONFIGURATION');}catch(error){if(error.code!=='ENOENT')throw error;}}
  await mkdir(directory,{recursive:true,mode:0o700});
  const owners=['a','b'].map(id=>({id,token:randomBytes(32).toString('base64url')}));
  await writeFile(paths[0],JSON.stringify({storagePath:'./relay.sqlite',host:listenHost,port,owners,...(tls?{tls}:{})},null,2),{flag:'wx',mode:0o600});
  if(ca)await writeFile(paths[3],ca,{flag:'wx',mode:0o600});
  for(let index=0;index<2;index++)await writeFile(paths[index+1],JSON.stringify({relayUrl:url,ownerToken:owners[index].token,maxDeliveries,requestTimeoutMs:20000,...(managed?{managedRelay:paths[0]}:{}),...(ca?{relayCaCertificate:'./relay-ca.pem'}:{})},null,2),{flag:'wx',mode:0o600});
  return {created:paths,installed:false,networkStarted:false,modelTurns:0,...(ca?{relayCertificateSha256:createHash('sha256').update(ca).digest('hex')}:{})};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [output,url,portText,budgetText,...args]=process.argv.slice(2);
  try{
    const options={output,url,port:Number(portText),maxDeliveries:Number(budgetText)},seen=new Set();
    for(let index=0;index<args.length;index++){
      const arg=args[index];if(seen.has(arg))throw Error('INVALID_SETUP_OPTION');seen.add(arg);
      const key={'--host':'host','--tls-cert':'tlsCert','--tls-key':'tlsKey','--client-ca':'clientCa'}[arg];
      if(arg==='--managed-local')options.managed=true;
      else if(key&&args[index+1]&&!args[index+1].startsWith('--'))options[key]=args[++index];
      else throw Error('INVALID_SETUP_OPTION');
    }
    console.log(JSON.stringify(await createRelayFiles(options)));
  }catch(error){
    const known=['INVALID_RELAY_SETUP','INVALID_SETUP_OPTION','MANAGED_RELAY_MUST_BE_LOCAL','INVALID_LISTEN_HOST','TLS_CERTIFICATE_AND_KEY_REQUIRED','NONLOCAL_LISTENER_REQUIRES_TLS','TLS_ENDPOINT_REQUIRES_HTTPS','TLS_KEY_MISMATCH','TLS_CERTIFICATE_HOST_MISMATCH','CUSTOM_CA_REQUIRES_HTTPS','REFUSE_TO_OVERWRITE_EXISTING_CONFIGURATION','TLS_REQUIRED','INVALID_RELAY_URL'];
    console.error('协作服务配置未生成：'+(known.includes(error.message)?error.message:'检查证书、私钥、文件路径和权限。'));process.exitCode=1;
  }
}
