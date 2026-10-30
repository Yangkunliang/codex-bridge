import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { startRelay } from '../src/relay-service.mjs';
const path=process.argv[2];if(!path)throw new Error('Usage: node scripts/run-relay.mjs <private relay config JSON>');
const config=JSON.parse(await readFile(path,'utf8')),base=dirname(resolve(path));
const tls=config.tls?{cert:await readFile(resolve(base,config.tls.cert)),key:await readFile(resolve(base,config.tls.key))}:undefined;
const relay=await startRelay({...config,storagePath:resolve(base,config.storagePath),tls});
console.log('Codex Bridge relay listening at '+relay.url+'; credentials are not logged.');
let stopping=false;const stop=async()=>{if(stopping)return;stopping=true;await relay.close();};process.on('SIGINT',()=>stop().then(()=>process.exit()));process.on('SIGTERM',()=>stop().then(()=>process.exit()));
