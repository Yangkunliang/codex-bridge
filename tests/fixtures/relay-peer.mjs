import { createInterface } from 'node:readline';
import { RelayClient } from '../../src/relay-client.mjs';
let client;
createInterface({input:process.stdin}).on('line',async line=>{
  const {id,method,args}=JSON.parse(line);
  try {
    let result;
    if(method==='init'){client=new RelayClient(args);result={ready:true};}
    else if(method==='connect'){await client.connect(()=>{});result={connected:true};}
    else if(method==='close'){await client?.close();result={closed:true};}
    else if(['state','action','send','claim','finish','receipt','acknowledge','inbox'].includes(method))result=await client[method](...args);
    else throw new Error('INVALID_TEST_METHOD');
    process.stdout.write(JSON.stringify({id,result})+'\n');
  }catch(error){process.stdout.write(JSON.stringify({id,error:error.message})+'\n');}
}).on('close',()=>client?.close().then(()=>process.exit()));
