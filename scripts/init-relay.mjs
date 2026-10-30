import { mkdir, writeFile, access } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { RelayClient } from '../src/relay-client.mjs';

const [output,url,portText,budgetText,...options]=process.argv.slice(2),managed=options.includes('--managed-local');
const port=Number(portText),maxDeliveries=Number(budgetText);
if(!output||!url||options.some(value=>value!=='--managed-local')||!Number.isInteger(port)||port<1||port>65535||!Number.isInteger(maxDeliveries)||maxDeliveries<0||maxDeliveries>1000)throw new Error('Usage: node scripts/init-relay.mjs <private output directory> <https relay URL> <listen port> <per-owner delivery limit, 0 for no messages> [--managed-local]');
// Validate network policy before writing any credentials. The constructor does
// not connect, change the desktop, install a plugin or start a model.
new RelayClient({url,token:'validation-only',requestTimeoutMs:20000});
const endpoint=new URL(url);
if(managed&&(endpoint.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(endpoint.hostname)||Number(endpoint.port)!==port))throw Error('MANAGED_RELAY_MUST_BE_LOCAL');
const directory=resolve(output),paths=['relay.json','owner-a.json','owner-b.json'].map(name=>join(directory,name));
for(const path of paths) {try{await access(path);throw new Error('REFUSE_TO_OVERWRITE_EXISTING_CONFIGURATION');}catch(error){if(error.code!=='ENOENT')throw error;}}
await mkdir(directory,{recursive:true,mode:0o700});
const owners=['a','b'].map(id=>({id,token:randomBytes(32).toString('base64url')}));
await writeFile(paths[0],JSON.stringify({storagePath:'./relay.sqlite',host:managed?endpoint.hostname.replaceAll(/[\[\]]/g,''):'127.0.0.1',port,owners},null,2),{flag:'wx',mode:0o600});
for(let i=0;i<2;i++)await writeFile(paths[i+1],JSON.stringify({relayUrl:url,ownerToken:owners[i].token,maxDeliveries,requestTimeoutMs:20000,...(managed?{managedRelay:paths[0]}:{})},null,2),{flag:'wx',mode:0o600});
console.log(JSON.stringify({created:paths,installed:false,networkStarted:false,modelTurns:0}));
