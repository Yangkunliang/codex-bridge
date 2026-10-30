import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
const page = new URL('../prototypes/codex-bridge-ui.html',import.meta.url);
const server=createServer(async(req,res)=>{
  if(req.method!=='GET' || req.url!=='/'){res.writeHead(404).end();return;}
  res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Cache-Control','no-store');
  res.end(await readFile(page));
});
server.listen(0,'127.0.0.1',()=>console.log(`Prototype only: http://127.0.0.1:${server.address().port}/`));
