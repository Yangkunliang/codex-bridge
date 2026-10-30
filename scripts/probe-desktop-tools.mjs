import { mkdir, writeFile } from 'node:fs/promises';
import { DesktopSessions, desktopBootstrap } from '../src/desktop-sessions.mjs';
const selected=process.argv.slice(2);
const desktop=new DesktopSessions({bootstrap:await desktopBootstrap(),requestTimeoutMs:20000});
try {
  await desktop.open();const items=await desktop.catalog();
  const report={at:new Date().toISOString(),scope:'installed official App Tools MCP, metadata only',catalogCount:items.length,
    selected:selected.map(id=>({id,session:items.find(item=>item.id===id)||null})),modelTurns:0};
  await mkdir('.cache/evidence',{recursive:true});
  await writeFile('.cache/evidence/desktop-tools-adapter.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
} finally {await desktop.close();}
