// Shared browser actions for the real panel HTML under simulated MCP hosts.
export async function menu(ui,open=true){
  const current=await ui.locator('#more').evaluate(el=>el.open);
  if(current!==open)await ui.getByLabel('更多操作',{exact:true}).click();
}
export async function selectSessions(ui,names,{add=false}={}){
  await ui.locator(add?'[data-action=add-sessions]':'[data-action=choose-sessions]').click();
  const dialog=ui.getByRole('dialog');
  for(const name of names)await dialog.getByRole('checkbox',{name,exact:true}).check();
  await dialog.getByRole('button',{name:add?'加入所选会话':'使用所选会话',exact:true}).click();
}
export async function refresh(ui){
  if(await ui.locator('[data-action=refresh]').count())await ui.locator('[data-action=refresh]').click();
  else{await menu(ui);await ui.locator('#refresh').click();await menu(ui,false);}
}
