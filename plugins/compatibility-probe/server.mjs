import { readFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';

// A compatibility probe, deliberately disconnected from real session APIs.
const server = new McpServer({ name: 'codex-bridge-compatibility-probe', version: '0.1.3' });
const uri = 'ui://codex-bridge/compatibility-probe.html';
const sessions = [{ id: 'fixture-review', title: '测试会话 · 问题核对' }, { id: 'fixture-evidence', title: '测试会话 · 证据整理' }];
registerAppResource(server, 'bridge-probe-panel', uri, {}, async () => ({ contents: [{
  uri, mimeType: RESOURCE_MIME_TYPE,
  text: await readFile(new URL('./panel.html', import.meta.url), 'utf8'),
  _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } }, 'openai/ui': { availableDisplayModes: ['inline', 'pip', 'fullscreen'] } },
}] }));
registerAppTool(server, 'bridge_probe_open', {
  title: '打开 Codex Bridge 兼容性探针', description: 'Show a local embedded panel with fictional sessions. No real history or messages.',
  inputSchema: {}, annotations: { readOnlyHint: true, openWorldHint: false },
  _meta: { ui: { resourceUri: uri }, 'openai/ui': { entrypoints: [{ type: 'thread' }] } },
}, async () => ({ content: [{ type: 'text', text: '兼容性探针：仅虚构会话，尚不代表真实 Codex 会话授权。' }], structuredContent: { probeVersion: '0.1.3', sessions } }));
registerAppTool(server, 'bridge_probe_select', {
  title: '验证按钮和多选回传', description: 'Validate fictional session selection without saving or sending messages.',
  inputSchema: { sessions: z.array(z.enum(['fixture-review', 'fixture-evidence'])).min(1) },
  annotations: { readOnlyHint: true, openWorldHint: false }, _meta: { ui: { visibility: ['app'] } },
}, async ({ sessions: ids }) => ({ content: [{ type: 'text', text: '虚构会话选择已回传。' }], structuredContent: { selected: [...new Set(ids)], verified: 'tool-roundtrip-only' } }));
await server.connect(new StdioServerTransport());
