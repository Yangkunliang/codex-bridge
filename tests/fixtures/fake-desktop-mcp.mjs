import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { appendFile } from 'node:fs/promises';
const server=new McpServer({name:'simulated-desktop-tools',version:'1'});
server.registerTool('list_threads',{inputSchema:{limit:z.number().max(50).optional()}},async()=>({content:[{type:'text',text:JSON.stringify({pinnedThreads:[{threadId:process.env.BRIDGE_TEST_TARGET,title:'虚构接收会话',kind:'codex',hostId:'local',preview:'PRIVATE'},{threadId:crypto.randomUUID(),title:'不可选择的远端会话',kind:'codex',hostId:'remote'}],threads:[]})}]}));
server.registerTool('send_message_to_thread',{inputSchema:z.object({threadId:z.string(),prompt:z.string(),hostId:z.literal('local')}).strict()},async(args,extra)=>{
  await appendFile(process.env.BRIDGE_TEST_LOG,JSON.stringify({args,meta:extra._meta})+'\n');
  if(process.env.BRIDGE_TEST_LOST==='1')process.exit(0);
  return {content:[{type:'text',text:JSON.stringify({threadId:args.threadId,queued:true})}]};
});
server.registerTool('wait_threads',{inputSchema:{targets:z.array(z.object({threadId:z.string(),hostId:z.string(),afterCursor:z.string().optional()})),timeoutMs:z.number()}},async()=>({content:[{type:'text',text:JSON.stringify({targets:[]})}]}));
await server.connect(new StdioServerTransport());
