import { mkdir, writeFile } from 'node:fs/promises';
import { CodexRpc } from '../src/codex-rpc.mjs';
import { CodexSessions } from '../src/codex-sessions.mjs';

// Metadata-only compatibility probe. Never resume a session: the observed
// desktop runtime may automatically consume existing queued input on resume.
const [command, threadId, ...unexpected] = process.argv.slice(2);
if (!command || !threadId || unexpected.length) throw new Error('Usage: node scripts/probe-desktop-session.mjs <codex executable> <thread ID>');
const rpc = new CodexRpc({command,requestTimeoutMs:20000});
const report = {observedAt:new Date().toISOString(),scope:'selected desktop thread',historyRetained:false,turnStarted:false};
try {
  await rpc.initialize();
  const session=await new CodexSessions({rpc}).describe(threadId);
  report.title = session.title; report.metadataReadable = session.id === threadId;
  const queue = await rpc.request('thread/queue/list',{threadId});
  report.queueCount = queue.data.length;
} catch (error) {
  report.error = error.message.slice(0,300);
} finally {
  rpc.close();
  await mkdir('.cache/evidence',{recursive:true});
  await writeFile('.cache/evidence/desktop-session-metadata-2026-10-19.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
}
