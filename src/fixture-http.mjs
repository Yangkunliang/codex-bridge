import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
// Local synthetic-session transport only. No real Codex adapter is reachable here.
export async function startFixtureEndpoint(endpoint) {
  const secret = randomBytes(32).toString('base64url');
  const operations = new Set(['catalog','invite','revokeInvite','redeem','status','add','remove','disconnect','send','inbox','receipt','closeIssue']);
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    const credential = Buffer.from(req.headers.authorization || ''), expected = Buffer.from(`Bearer ${secret}`);
    if (req.headers.origin || req.method !== 'POST' || credential.length !== expected.length || !timingSafeEqual(credential, expected)) {
      res.writeHead(403).end(JSON.stringify({ error: 'FORBIDDEN' })); return;
    }
    const method = req.url.slice(1);
    if (!operations.has(method)) { res.writeHead(404).end(JSON.stringify({ error: 'UNKNOWN_OPERATION' })); return; }
    try {
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const args = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!Array.isArray(args)) throw new Error('INVALID_ARGUMENTS');
      const result = endpoint[method](...args);
      res.end(JSON.stringify(result));
    } catch (error) { res.writeHead(400).end(JSON.stringify({ error: error.message })); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    async call(method, ...args) {
      const response = await fetch(`${this.url}/${method}`, { method: 'POST', headers: {Authorization:`Bearer ${secret}`}, body:JSON.stringify(args) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error); return result;
    },
    close: () => new Promise(resolve => { server.close(resolve); server.closeIdleConnections(); }),
  };
}
