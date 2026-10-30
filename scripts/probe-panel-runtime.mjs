import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
const client=new Client({name:'bridge-runtime-readonly-check',version:'0.2.0'});
const env={};for(const key of ['CODEX_APP_TOOLS_PIPE_PATH','CODEX_THREAD_ID','CODEX_HOME','CODEX_BRIDGE_CONFIG_PATH'])if(process.env[key])env[key]=process.env[key];
const transport=new StdioClientTransport({command:process.execPath,args:[process.argv[2] || fileURLToPath(new URL('../src/run-panel.mjs',import.meta.url))],env,stderr:'ignore'});
try {
  await client.connect(transport);
  const list=await client.listTools(),status=await client.callTool({name:'bridge_runtime_status',arguments:{},_meta:{'openai/threadId':process.env.CODEX_THREAD_ID}});
  const opened=await client.callTool({name:'bridge_panel_open',arguments:{},_meta:{'openai/threadId':process.env.CODEX_THREAD_ID}});
  const version=client.getServerVersion()?.version||'unknown';
  const result={at:new Date().toISOString(),version,scope:(process.argv[2]?'selected package':'source')+' stdio MCP + installed desktop adapter, read-only; not desktop rendering',tools:list.tools.map(x=>x.name),runtime:JSON.parse(status.content[0].text),catalogCount:opened._meta.panel.catalog.length,available:opened._meta.panel.available,fixture:opened._meta.panel.fixture,modelTurns:0};
  const resource=await client.readResource({uri:'ui://codex-bridge/collaboration-panel.html'});if(!resource.contents[0]?.text?.includes('Codex Bridge'))throw new Error('PANEL_RESOURCE_UNAVAILABLE');
  await mkdir('.cache/evidence',{recursive:true});await writeFile('.cache/evidence/panel-runtime-'+version+(process.argv[2]?'-package':'')+'.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{await client.close();await transport.close();}
