import { z } from 'zod';
const valid=value=>z.string().uuid().safeParse(value).success?value:null;
// Only executor-provided MCP metadata and the inherited local bootstrap are
// considered. An anonymized openai/session correlation ID is not authority.
export function executorThread(extra={},fallback) {
  const meta=extra._meta||{};
  for(const key of ['openai/threadId','openai/thread_id','codexThreadId','codex_thread_id','threadId','thread_id'])if(valid(meta[key]))return meta[key];
  let turn=meta['x-codex-turn-metadata'];
  if(typeof turn==='string')try{turn=JSON.parse(turn);}catch{turn=null;}
  return valid(turn?.thread_id)||valid(meta.thread?.id)||valid(fallback);
}
