import { FixtureBridge } from '../src/bridge.mjs';

const catalogs = {
  a: [{id:'a-review',title:'产品 · 问题核对'},{id:'a-evidence',title:'产品 · 证据整理'},{id:'a-acceptance',title:'产品 · 验收记录'}],
  b: [{id:'b-api',title:'接口 · 请求排查'},{id:'b-config',title:'接口 · 配置核对'},{id:'b-regression',title:'接口 · 回归检查'}],
};
const bridge = new FixtureBridge(catalogs), ends = {a:bridge.forOwner('a'), b:bridge.forOwner('b')};
const root = document.querySelector('#codex-bridge-prototype'), screen = root.querySelector('[data-screen]');
const escape = value => String(value).replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const errors = {SELECT_SESSIONS:'请至少选择一条本人会话。',INVALID_CODE:'授权码不正确，请核对后重试。',CODE_USED:'这个授权码已使用，请生成新的授权码。',CODE_REVOKED:'这个授权码已撤销，请生成新的授权码。',OWN_CODE:'这是你生成的授权码，请由同事输入。',NOT_AUTHORIZED:'会话授权已移除，禁止继续参与。',DISCONNECTED:'连接已断开，禁止继续参与。',NOT_OWN_SESSION:'只能管理本人的会话。'};
let side = 'a', invitation = null, connection = null, clipboard = '', last = null;
const views = {a:{view:'home',selected:[],code:'',source:'',target:'',notice:'',error:''},b:{view:'home',selected:[],code:'',source:'',target:'',notice:'',error:''}};
const activity = [];
const receiptLabel = state => ({queued:'已排队，尚未送达',delivering:'正在传递',delivered:'已送达',cancelled:'已取消',unknown:'结果未知'}[state] || '待核对');
const peer = () => side === 'a' ? 'b' : 'a';
const button = (action, label, extra='') => `<button type="button" class="cc-button" data-action="${action}" ${extra}>${label}</button>`;
const checkboxes = (items, selected=[], name='session') => `<fieldset class="cc-sessions"><legend>${name === 'add-session' ? '选择要加入的本人会话' : '选择本人的授权会话'}</legend>${items.map(x=>`<label class="cc-choice"><input type="checkbox" name="${name}" value="${escape(x.id)}" ${selected.includes(x.id)?'checked':''}><span>${escape(x.title)}</span></label>`).join('')}</fieldset>`;
const message = current => `${current.error?`<p class="cc-message" data-error="true" role="alert">${escape(current.error)}</p>`:''}${current.notice?`<p class="cc-message" role="status">${escape(current.notice)}</p>`:''}`;
function options(items, value) { return `<option value="">请选择会话</option>${items.map(x=>`<option value="${escape(x.id)}" ${x.id===value?'selected':''}>${escape(x.title)}</option>`).join('')}`; }
function formMarkup(current) {
  const join = current.view === 'join';
  return `<div class="cc-content">${button('home','← 返回')}<h1>${join?'加入协作':'邀请同事协作'}</h1><p class="cc-title-sub">${join?'输入同事的授权码，再选择自己的会话。':'选择允许参与本次协作的会话。'}</p>
  <form class="cc-form" data-form="${join?'join':'invite'}">${join?`<label class="cc-field"><span class="cc-label">一次性授权码</span><input class="cc-input" name="code" autocomplete="off" spellcheck="false" value="${escape(current.code)}" required></label>`:''}
  ${checkboxes(ends[side].catalog(),current.selected)}<p class="cc-field-note">${join?'确认连接，即授权所选会话加入协作。':'生成授权码，即授权所选会话参与协作。'}</p>
  <button class="cc-button cc-primary" type="submit">${join?'确认连接':'生成一次性授权码'}</button>${message(current)}</form></div>`;
}
function connectedMarkup(current) {
  const state = ends[side].status(connection), unselected = ends[side].catalog().filter(x=>!state.mine.some(s=>s.id===x.id));
  if(!state.mine.some(x=>x.id===current.source)) current.source='';
  if(!state.peer.some(x=>x.id===current.target)) current.target='';
  return `<div class="cc-connected"><span class="cc-connected-tag">● 已连接</span><h1>一起推进当前问题</h1><p class="cc-title-sub">双方各自管理自己的会话，选定来源与目标后协作。</p>
  <div class="cc-grants"><section class="cc-session"><h2>我的授权会话 <span>${state.mine.length}</span></h2><ul>${state.mine.map(x=>`<li><span>${escape(x.title)}</span>${button('remove','移除',`data-session="${escape(x.id)}" aria-label="移除 ${escape(x.title)}"`)}</li>`).join('') || '<li>尚无授权会话</li>'}</ul>
  ${unselected.length?`<details><summary>添加本人会话</summary><form data-form="add">${checkboxes(unselected,[],'add-session')}<button class="cc-button" type="submit">加入所选会话</button></form></details>`:'<p class="cc-field-note">本人会话已全部加入</p>'}</section>
  <section class="cc-session"><h2>对方授权会话 <span>${state.peer.length}</span></h2><ul>${state.peer.map(x=>`<li>${escape(x.title)}</li>`).join('') || '<li>对方尚无授权会话</li>'}</ul><p class="cc-field-note">由对方本人管理</p></section></div>
  <section class="cc-route"><h2>当前协作</h2><p>共同问题：请求结果不一致，请核对两端证据。</p><div class="cc-route-fields"><label class="cc-field"><span class="cc-label">来源 · 我的会话</span><select class="cc-select" name="source">${options(state.mine,current.source)}</select></label><label class="cc-field"><span class="cc-label">目标 · 对方会话</span><select class="cc-select" name="target">${options(state.peer,current.target)}</select></label></div><p class="cc-field-note">授权列表中的其他会话不会自动收到交接。</p></section>
  <div class="cc-activity" aria-label="模拟协作记录">${activity.length?activity.map(x=>`<p>${escape(x)}</p>`).join(''):'尚无模拟交接。'}</div>${message(current)}${button('disconnect','断开连接')}</div>`;
}
function render(focus) {
  const current = views[side];
  const connected = connection ? connectedMarkup(current) : null;
  root.querySelectorAll('[data-computer]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.computer===side)));
  root.querySelector('[data-status]').textContent = connection?'已连接':invitation?.owner===side?'等待同事':'未连接';
  root.querySelector('[data-status]').dataset.connected = String(Boolean(connection));
  root.querySelector('[data-demo-exchange]').disabled = !connection || !current.source || !current.target;
  root.querySelector('[data-demo-receive]').disabled = !connection;
  root.querySelector('[data-demo-retry]').disabled = !last;
  root.querySelector('[data-demo-paste]').disabled = !clipboard || current.view !== 'join' || Boolean(connection);
  if(connection) screen.innerHTML = connected;
  else if(invitation?.owner===side) screen.innerHTML = `<div class="cc-content"><h1>把授权码发给同事</h1><p class="cc-title-sub">同事确认连接后即可协作。</p><div class="cc-code-panel"><span>一次性授权码</span><div class="cc-code" data-code>${escape(invitation.code)}</div>${button('copy',current.notice?'再次复制授权码':'复制授权码')}<p class="cc-field-note">仅授权：${invitation.sessions.map(id=>escape(catalogs[side].find(x=>x.id===id).title)).join('、')}</p></div><p class="cc-wait">等待同事连接 · 使用后失效</p>${button('cancel','撤销授权')}${message(current)}</div>`;
  else if(current.view==='invite' || current.view==='join') screen.innerHTML=formMarkup(current);
  else screen.innerHTML=`<div class="cc-home"><div class="cc-home-intro"><h1>让两个 Codex，一起解决问题</h1><p class="cc-title-sub">各自选择会话，用一次性授权码连接。</p></div><div class="cc-entry-grid"><button type="button" class="cc-entry" data-action="invite" aria-label="邀请协作"><span class="cc-entry-icon" aria-hidden="true">＋</span><span class="cc-entry-name">邀请协作</span><span class="cc-entry-desc">选择我的会话，生成授权码</span></button><button type="button" class="cc-entry" data-action="join" aria-label="输入授权码"><span class="cc-entry-icon" aria-hidden="true">↔</span><span class="cc-entry-name">输入授权码</span><span class="cc-entry-desc">选择我的会话，确认连接</span></button></div><p class="cc-home-hint">授权只覆盖本人明确选择的会话。</p>${message(current)}</div>`;
  if(focus) screen.querySelector(focus)?.focus();
}
function run(action, focus) {
  views[side].error=''; views[side].notice='';
  try { action(); } catch(error) { views[side].error=errors[error.message] || error.message; }
  render(focus);
}
root.addEventListener('submit', event => {
  event.preventDefault(); const form = event.target, data = new FormData(form), current = views[side];
  run(() => {
    if(form.dataset.form==='add') ends[side].add(connection,data.getAll('add-session'));
    else {
      current.selected=data.getAll('session');
      if(form.dataset.form==='invite') invitation={...ends[side].invite(current.selected),owner:side};
      else {current.code=String(data.get('code'));const result=ends[side].redeem(current.code,current.selected);connection=result.id;invitation=null;activity.length=0;}
    }
  }, 'h1');
});
root.addEventListener('change', event => {
  if(['source','target'].includes(event.target.name)) {views[side][event.target.name]=event.target.value;render(`[name="${event.target.name}"]`);}
});
root.addEventListener('click', async event => {
  const switcher=event.target.closest('[data-computer]');
  if(switcher){side=switcher.dataset.computer;render();return;}
  if(event.target.closest('[data-demo-paste]')){views[side].code=clipboard;render('[name="code"]');return;}
  if(event.target.closest('[data-demo-exchange]')){run(()=>{
    const current=views[side], body={id:crypto.randomUUID(),issue:'fixture-question',source:current.source,target:current.target,question:'请求结果不一致，请核对两端证据。',facts:['本端模拟观察，尚无真实现场验证。'],evidence:['fixture://request/1'],pending:['请对方核对本端请求。']};
    last={owner:side,connection,body};const result=ends[side].send(connection,body);activity.push(`模拟交接已排队：${catalogs[side].find(x=>x.id===body.source).title} → ${catalogs[peer()].find(x=>x.id===body.target).title}（未送达）`);current.notice=receiptLabel(result.state);
  });return;}
  if(event.target.closest('[data-demo-retry]')){run(()=>{const result=ends[last.owner].send(last.connection,{...last.body,id:crypto.randomUUID()});views[side].notice=`模拟重新参与：${receiptLabel(result.state)}`;});return;}
  if(event.target.closest('[data-demo-receive]')){
    const currentSide=side, currentConnection=connection; let delivered=0;
    try {
      for(const session of ends[currentSide].status(currentConnection).mine) for(const item of ends[currentSide].inbox(currentConnection,session.id)) {
        const result=await ends[currentSide].deliver(currentConnection,item.id,async()=>({delivered:true}));if(result.state==='delivered')delivered++;
      }
      views[currentSide].notice=`模拟接收 ${delivered} 条。未投递到真实 Codex。`;
      if(delivered) activity.push(`模拟接收完成：${delivered} 条虚构交接已送达。`);
    }catch(error){views[currentSide].error=errors[error.message]||error.message;}
    render();return;
  }
  const target=event.target.closest('[data-action]');if(!target)return;
  run(()=>{
    const current=views[side];
    switch(target.dataset.action){
      case 'invite':case 'join':current.view=target.dataset.action;current.selected=[];break;
      case 'home':current.view='home';break;
      case 'copy':clipboard=invitation.code;current.notice='已复制到演示剪贴板；在演示工具区切换电脑后填入。';break;
      case 'cancel':ends[side].revokeInvite(invitation.code);invitation=null;current.view='home';current.notice='授权已撤销。';break;
      case 'remove':ends[side].remove(connection,target.dataset.session);current.notice='该会话已退出协作；旧交接不会因重新加入而恢复。';break;
      case 'disconnect':ends[side].disconnect(connection);connection=null;invitation=null;Object.values(views).forEach(v=>{v.view='home';v.source='';v.target='';v.notice='连接已断开。再次协作请使用新授权码。';});break;
    }
  });
});
render();
