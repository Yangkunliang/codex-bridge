import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

test('MCP SDK client initializes real stdio probe, reads UI and verifies selection',async()=>{
  const transport=new StdioClientTransport({command:process.execPath,args:[process.env.BRIDGE_PROBE_SERVER || fileURLToPath(new URL('../plugins/compatibility-probe/server.mjs',import.meta.url))],stderr:'pipe'});
  const client=new Client({name:'bridge-local-fixture',version:'0.1.0'});
  try {
    await client.connect(transport);
    const {tools}=await client.listTools();assert.equal(tools.length,2);
    const render=tools.find(x=>x.name==='bridge_probe_open');assert.equal(render._meta.ui.resourceUri,'ui://codex-bridge/compatibility-probe.html');
    assert.deepEqual(render._meta['openai/ui'].entrypoints,[{type:'thread'}]);
    const resource=await client.readResource({uri:render._meta.ui.resourceUri});assert.equal(resource.contents[0].mimeType,'text/html;profile=mcp-app');
    assert.deepEqual(resource.contents[0]._meta['openai/ui'].availableDisplayModes,['inline','pip','fullscreen']);
    const opened=await client.callTool({name:render.name,arguments:{}});assert.equal(opened.structuredContent.sessions.length,2);
    const selected=await client.callTool({name:'bridge_probe_select',arguments:{sessions:['fixture-review','fixture-evidence']}});assert.equal(selected.structuredContent.selected.length,2);
    const denied=await client.callTool({name:'bridge_probe_select',arguments:{sessions:['real-thread-id']}});assert.equal(denied.isError,true);
  } finally {await client.close();}
});
