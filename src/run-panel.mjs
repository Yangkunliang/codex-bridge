import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createPanelServer } from './panel-mcp.mjs';
import { createRuntime } from './runtime-bootstrap.mjs';

const runtime=await createRuntime();
const server = createPanelServer(runtime.service);
await server.connect(new StdioServerTransport());
const previousClose=server.server.onclose;
server.server.onclose=()=>{previousClose?.();runtime.close().catch(()=>{});};
