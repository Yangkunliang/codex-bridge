import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { RelayClient } from './relay-client.mjs';

export const ownerConfigSchema=z.object({
  relayUrl:z.string().url(),ownerToken:z.string().min(43),
  stateDirectory:z.string().refine(isAbsolute).optional(),
  maxDeliveries:z.number().int().min(0).max(1000),
  requestTimeoutMs:z.number().int().min(1).max(60000),
  allowedSessionIds:z.array(z.string().uuid()).min(1).optional(),
  managedRelay:z.string().refine(isAbsolute).optional(),
  relayCaCertificate:z.string().refine(isAbsolute).optional(),
}).strict();

export function parseOwnerConfig(value){
  const config=ownerConfigSchema.parse(value);
  new RelayClient({url:config.relayUrl,token:config.ownerToken,requestTimeoutMs:config.requestTimeoutMs});
  if(config.relayCaCertificate&&new URL(config.relayUrl).protocol!=='https:')throw Error('CUSTOM_CA_REQUIRES_HTTPS');
  if(config.managedRelay){
    const url=new URL(config.relayUrl);
    if(url.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(url.hostname)||!url.port)throw Error('MANAGED_RELAY_MUST_BE_LOCAL');
  }
  return config;
}
