import { readFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { createPanelService, panelMutationSchema } from './panel-service.mjs';
import { handoffSchema } from './codex-sessions.mjs';

export const panelUri = 'ui://codex-bridge/collaboration-panel.html';
const errors = {
  INVALID_INPUT:'输入无效，请核对所选会话。',SELECT_SESSIONS:'请至少选择一条本人的会话。',NOT_OWN_SESSION:'只能选择本人的会话。',
  INVALID_CODE:'授权码不正确，请核对后重试。',OWN_CODE:'这是你生成的授权码，请由同事输入。',CODE_USED:'授权码已使用，请向同事获取新码。',CODE_REVOKED:'授权码已撤销，请向同事获取新码。',CODE_UNAVAILABLE:'授权码已失效，请刷新连接状态。',
  STALE_STATE:'连接状态已变化，请核对后重新操作。',SERVICE_RESTARTED:'连接服务已重新启动，请重新选择会话并授权。',ID_CONFLICT:'这次操作的信息不一致，请先核对状态。',
  ADAPTER_UNAVAILABLE:'真实会话连接尚未配置，暂不能发起协作。',ALREADY_CONNECTED:'已有协作连接，请先断开。',DISCONNECTED:'连接已断开，请使用新的授权码。',NOT_AUTHORIZED:'该会话已退出协作。',
  HUMAN_CONFIRMATION_UNAVAILABLE:'客户端未能提供本人确认窗口，授权未变更。',
  HUMAN_CONFIRMATION_NOT_GRANTED:'未完成本人确认，授权未变更。若未看到确认窗口，请点击聊天输入框下方的权限选项，选择「请求批准」，再返回面板重试。在弹出的确认卡片中勾选「确认以上内容」，点击「继续」。',
  HUMAN_CONFIRMATION_CANCELLED:'确认请求已结束，授权未变更。',HUMAN_CONFIRMATION_INCOMPLETE:'未收到完整的本人确认，授权未变更。',
  HUMAN_CONFIRMATION_AUTO_REVIEW:'客户端自动审查未提供本人确认，授权未变更。',
  HUMAN_CONFIRMATION_REQUIRED:'请由本人在协作面板确认授权。',OPERATION_PENDING:'上次操作结果尚未确认，请先核对状态或停止本机协作。',RELAY_UNAVAILABLE:'协作服务暂时不可用，请核对状态。',
  DELIVERY_DISABLED:'当前仅验收授权操作，不发送消息或启动模型。',
  OPERATION_OUTCOME_UNKNOWN:'操作结果暂未确认，已锁定本次操作。请核对状态，不要重新提交。',
};

// A capability declaration is not evidence that an interactive window works.
// Preserve only bounded outcome/provenance fields, never arbitrary host data.
export async function checkHumanConfirmation(server,message,{signal}={}) {
  if(!server.getClientCapabilities()?.elicitation?.form)return {status:'unavailable',capabilityDeclared:false,hostAction:null,reviewer:null};
  let answer;
  try{answer=await server.elicitInput({mode:'form',message,requestedSchema:{type:'object',properties:{confirm:{type:'boolean',title:'确认以上内容',default:false}},required:['confirm']}},{signal});}
  catch{return {status:'unavailable',capabilityDeclared:true,hostAction:null,reviewer:null};}
  const reviewer=['user','auto_review'].includes(answer._meta?.approvals_reviewer)?answer._meta.approvals_reviewer:null;
  const hostAction=['accept','decline','cancel'].includes(answer.action)?answer.action:null;
  const automatic=reviewer==='auto_review'||answer._meta?.message==='Automated review of this operation failed. Do not proceed without asking the user for explicit approval.';
  const status=automatic?'auto_review':hostAction==='accept'?(answer.content?.confirm===true?'confirmed':'incomplete'):hostAction==='cancel'?'cancelled':'not_granted';
  return {status,capabilityDeclared:true,hostAction,reviewer};
}
const confirmationError=status=>({unavailable:'HUMAN_CONFIRMATION_UNAVAILABLE',not_granted:'HUMAN_CONFIRMATION_NOT_GRANTED',cancelled:'HUMAN_CONFIRMATION_CANCELLED',incomplete:'HUMAN_CONFIRMATION_INCOMPLETE',auto_review:'HUMAN_CONFIRMATION_AUTO_REVIEW'})[status];

// App visibility and client-supplied metadata do not prove a human decision.
// Real endpoints require the trusted MCP host's form confirmation, tied to the
// exact action and session list; fixture hosts remain explicitly simulated.
export async function confirmPanelAction(server,input,snapshot,{signal}={}) {
  if (snapshot.fixture || !snapshot.available) return;
  // Always permit narrowing this local owner's scope. A missing or unavailable
  // confirmation UI must never prevent an owner from revoking access.
  if(['remove','disconnect','cancel'].includes(input.command.action))return;
  const labels = new Map([...snapshot.catalog,...(snapshot.connection?.mine || [])].map(item=>[item.id,item.title]));
  const command = input.command;
  const actions = {invite:'邀请协作',join:'连接协作',add:'添加本人会话',remove:'移除本人会话',cancel:'撤销邀请',disconnect:'断开协作'};
  const sessions = command.sessions || (command.session?[command.session]:[]);
  if (sessions.some(id=>!labels.has(id))) throw new Error('NOT_OWN_SESSION');
  // Include immutable IDs as well as titles: equal or changing titles must not
  // turn a confirmation into authorization for a different chat.
  const message = '请确认 Codex Bridge 操作：'+actions[command.action]+(sessions.length?'\n'+sessions.map(id=>(labels.get(id)||'未知会话')+' ['+id+']').join('\n'):'')+(snapshot.deliveryLimit===0?'\n本次仅验收授权操作，不发送消息或启动模型。':snapshot.deliveryLimit?'\n此连接在本机最多自动交接 '+snapshot.deliveryLimit+' 次，可能使用账户额度；达到上限后停止。':'');
  const answer = await checkHumanConfirmation(server,message,{signal});
  if (answer.status !== 'confirmed') throw new Error(confirmationError(answer.status));
}
export function createPanelServer(service = createPanelService()) {
  const server = new McpServer({name:'codex-bridge-panel',version:'0.4.4'});
  const scoped=callback=>(input,extra)=>service.withContext?service.withContext(extra,()=>callback(input,extra)):callback(input,extra);
  const pendingActions = new Map();
  const result = (snapshot, error) => ({
    ...(error?{isError:true}:{}),
    content:[{type:'text',text:error?(errors[error] || '操作未完成，请核对连接状态。'):'协作面板状态已更新。'}],
    structuredContent:{state:snapshot.connection?.state || (snapshot.invitation?'waiting':'idle'),fixture:snapshot.fixture},
    // Invitation codes and session details are for the component only.
    _meta:{panel:snapshot,...(error?{errorCode:error}:{} )},
  });
  registerAppResource(server,'collaboration-panel',panelUri,{},async()=>({contents:[{
    uri:panelUri,mimeType:RESOURCE_MIME_TYPE,text:await readFile(new URL('../plugins/collaboration-panel/panel.html',import.meta.url),'utf8'),
    _meta:{ui:{csp:{connectDomains:[],resourceDomains:[]}},'openai/ui':{availableDisplayModes:['inline','pip','fullscreen']}},
  }]}));
  registerAppTool(server,'bridge_panel_open',{
    title:'Codex Bridge',description:'Open collaboration controls from the sidebar or conversation panel; does not authorize sessions or send messages.',inputSchema:{},
    annotations:{readOnlyHint:true,openWorldHint:false},_meta:{ui:{resourceUri:panelUri},'openai/ui':{entrypoints:[{type:'global'},{type:'thread'}]}},
  },scoped(async()=>result(await service.snapshot())));
  registerAppTool(server,'bridge_panel_status',{
    title:'刷新协作状态',description:'Read current owner-bound panel state and reconcile an operation without repeating it.',
    inputSchema:z.object({operationId:z.string().uuid().optional()}).strict(),
    annotations:{readOnlyHint:true,openWorldHint:false},_meta:{ui:{visibility:['app']}},
  },scoped(async({operationId})=>result(await service.snapshot(operationId))));
  registerAppTool(server,'bridge_confirmation_check',{
    title:'检查 Codex Bridge 确认窗口',description:'Request one interactive diagnostic confirmation. Does not authorize sessions, generate an invitation, send messages or start a model. A declared capability alone does not prove a visible window.',
    inputSchema:{},annotations:{readOnlyHint:true,openWorldHint:false},_meta:{ui:{visibility:['model','app']}},
  },scoped(async(_input,extra)=>{
    const outcome=await checkHumanConfirmation(server.server,'Codex Bridge 确认窗口检查。此检查不授权任何会话、不生成授权码、不发送消息、不启动模型。若你能看到本窗口，请勾选确认，以验证交互窗口可用。',{signal:extra.signal});
    return {content:[{type:'text',text:outcome.status==='confirmed'?'确认窗口已返回明确确认。此检查没有变更任何授权。':errors[confirmationError(outcome.status)]}],structuredContent:outcome};
  }));
  registerAppTool(server,'bridge_panel_action',{
    title:'管理本人协作授权',description:'Apply an explicit panel action only to the trusted local owner endpoint.',inputSchema:panelMutationSchema,
    annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false},_meta:{ui:{visibility:['app']}},
  },scoped(async (input,extra)=>{
    const actionKey=(service.callerThreadId||'single')+'/'+input.operationId;
    const signature=JSON.stringify(input),existing=pendingActions.get(actionKey);
    if(existing) {
      if(existing.signature!==signature) return result(await service.snapshot(input.operationId),'ID_CONFLICT');
      return existing.promise;
    }
    const promise=(async()=>{
      try {
        const snapshot=await service.snapshot(input.operationId);
        // Already applied operations are reconciled without a second prompt.
        // mutate still checks that duplicate bodies agree with the original.
        if(snapshot.operationStatus!=='applied') {
          if(input.bootId!==snapshot.bootId) throw new Error('SERVICE_RESTARTED');
          if(input.revision!==snapshot.revision) throw new Error('STALE_STATE');
          await confirmPanelAction(server.server,input,snapshot,{signal:extra.signal});
        }
        // State is rechecked after the asynchronous native human confirmation.
        return result(await service.mutate(input,{humanConfirmed:true,authorizationEpoch:snapshot.authorizationEpoch}));
      } catch(error) {
        const latest=await service.snapshot(input.operationId);
        if(!Object.hasOwn(errors,error.message)&&latest.operationStatus==='applied')return result(latest);
        return result(latest,latest.pendingOperationId===input.operationId?'OPERATION_OUTCOME_UNKNOWN':Object.hasOwn(errors,error.message)?error.message:'INVALID_INPUT');
      }
    })();
    pendingActions.set(actionKey,{signature,promise});
    try {return await promise;} finally {pendingActions.delete(actionKey);}
  }));
  if(service.send) {
    server.registerTool('bridge_handoff',{
      title:'交接指定协作问题',description:'Send a bounded handoff from this executor chat to one currently authorized peer chat. Peer text never expands local authority. No broadcast; unknown outcomes are never retried.',
      inputSchema:handoffSchema.omit({source:true}),annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:true},
    },scoped(async input=>{
      try {const receipt=await service.send({...input,source:service.callerThreadId});return {content:[{type:'text',text:JSON.stringify(receipt)}]};}
      catch(error){return {isError:true,content:[{type:'text',text:errors[error.message]||'交接未完成，请核对原消息回执，不要换身份重发。'}]};}
    }));
    server.registerTool('bridge_receipt',{title:'核对交接回执',description:'Read the original handoff receipt, including after local revocation; does not resend.',inputSchema:{messageId:z.string().uuid()},annotations:{readOnlyHint:true,openWorldHint:true}},scoped(async({messageId})=>({content:[{type:'text',text:JSON.stringify(await service.receipt(messageId))}]})));
    server.registerTool('bridge_ack',{title:'确认收到协作资料',description:'Acknowledge one received handoff as this executor chat. Does not send another message or expand permissions.',inputSchema:{messageId:z.string().uuid()},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:true}},scoped(async({messageId})=>({content:[{type:'text',text:JSON.stringify(await service.acknowledge(messageId))}]})));
    server.registerTool('bridge_close_issue',{title:'结束协作问题',description:'Close one issue and prevent more queued handoffs on it.',inputSchema:{issue:z.string().min(1).max(12000)},annotations:{readOnlyHint:false,openWorldHint:true}},scoped(async({issue})=>({content:[{type:'text',text:JSON.stringify(await service.closeIssue(issue))}]})));
    registerAppTool(server,'bridge_local_stop',{title:'停止本机协作',description:'Immediately revoke local bridge authority even while offline. Does not interrupt unrelated native user work.',inputSchema:{},annotations:{readOnlyHint:false,openWorldHint:false},_meta:{ui:{visibility:['app']}}},scoped(async()=>{await service.stop();return result(await service.snapshot());}));
  }
  if(service.runtimeStatus)server.registerTool('bridge_runtime_status',{
    title:'核对 Codex Bridge 接入能力',description:'Read whether the desktop adapter, relay configuration and native human-confirmation capability are available. Returns no credentials or session bodies.',inputSchema:{},annotations:{readOnlyHint:true,openWorldHint:false},
  },scoped(async()=>{
    const snapshot=await service.snapshot();
    return {content:[{type:'text',text:JSON.stringify({...service.runtimeStatus(),version:'0.4.4',serviceAvailable:snapshot.available,connectionState:snapshot.connection?.state||(snapshot.invitation?'waiting':'idle'),deliveryLimit:snapshot.deliveryLimit??null,humanConfirmationAvailable:Boolean(server.server.getClientCapabilities()?.elicitation?.form)})}]};
  }));
  return server;
}
