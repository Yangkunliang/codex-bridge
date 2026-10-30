import { z } from 'zod';

const selection = z.array(z.string().min(1)).min(1);
const mutation = z.discriminatedUnion('action', [
  z.object({action:z.literal('invite'),sessions:selection}).strict(),
  z.object({action:z.literal('join'),code:z.string().trim().min(1),sessions:selection}).strict(),
  z.object({action:z.literal('cancel')}).strict(),
  z.object({action:z.literal('add'),sessions:selection}).strict(),
  z.object({action:z.literal('remove'),session:z.string().min(1)}).strict(),
  z.object({action:z.literal('disconnect')}).strict(),
]);
export const panelMutationSchema = z.object({bootId:z.string().uuid(),revision:z.number().int().nonnegative(),operationId:z.string().uuid(),command:mutation}).strict();

// Only a trusted local bootstrap may supply an owner-bound endpoint. Neither
// the UI nor tool arguments can choose an owner, catalog or connection ID.
export function createPanelService(endpoint = null, {fixture = false} = {}) {
  const bootId = crypto.randomUUID(), operations = new Map();
  let code = null, connectionId = null, revision = 0, previous = '';
  function snapshot(operationId) {
    let invitation = null, connection = null;
    if(endpoint && code) {
      const state = endpoint.invitation(code);
      if(state.state === 'used') { connectionId = state.connectionId; code = null; }
      else if(state.state === 'pending') invitation = {code,sessions:state.sessions};
      else code = null;
    }
    if(endpoint && connectionId) connection = endpoint.status(connectionId);
    const state = {available:Boolean(endpoint),fixture,catalog:endpoint?endpoint.catalog():[],invitation,connection};
    const serialized = JSON.stringify(state);
    if(previous && serialized !== previous) revision++;
    previous = serialized;
    return structuredClone({...state,bootId,revision,operationStatus:operationId?(operations.has(operationId)?'applied':'unknown'):null});
  }
  function mutate(input) {
    const parsed = panelMutationSchema.safeParse(input);
    if(!parsed.success) throw new Error('INVALID_INPUT');
    const {operationId,command} = parsed.data;
    if(input.bootId !== bootId) throw new Error('SERVICE_RESTARTED');
    const signature = JSON.stringify(command), existing = operations.get(operationId);
    if(existing) {
      if(existing !== signature) throw new Error('ID_CONFLICT');
      return snapshot(operationId);
    }
    const current = snapshot();
    if(!endpoint) throw new Error('ADAPTER_UNAVAILABLE');
    if(input.revision !== current.revision) throw new Error('STALE_STATE');
    const active = current.connection?.state === 'connected';
    if(['invite','join'].includes(command.action) && active) throw new Error('ALREADY_CONNECTED');
    if(['add','remove','disconnect'].includes(command.action) && !active) throw new Error('DISCONNECTED');
    switch(command.action) {
      case 'invite': code = endpoint.invite(command.sessions).code; connectionId = null; break;
      case 'join': {
        const joined = endpoint.redeem(command.code,command.sessions);
        if(code) endpoint.revokeInvite(code);
        code = null; connectionId = joined.id; break;
      }
      case 'cancel': if(!code) throw new Error('CODE_UNAVAILABLE'); endpoint.revokeInvite(code); code = null; break;
      case 'add': endpoint.add(connectionId,command.sessions); break;
      case 'remove': endpoint.remove(connectionId,command.session); break;
      case 'disconnect': endpoint.disconnect(connectionId); code = null; break;
    }
    operations.set(operationId,signature);
    return snapshot(operationId);
  }
  return Object.freeze({snapshot,mutate});
}
