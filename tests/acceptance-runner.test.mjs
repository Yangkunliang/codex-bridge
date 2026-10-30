import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {isolatedEnvironment,runAcceptanceStep,executeAcceptancePlan} from '../scripts/verify-acceptance.mjs';

test('unattended children cannot inherit a real desktop pipe, executor or owner file',()=>{
  const parent={CODEX_HOME:'actual-home',CODEX_APP_TOOLS_PIPE_PATH:'actual-pipe',CODEX_THREAD_ID:'actual-executor',CODEX_BRIDGE_CONFIG_PATH:'actual-owner',PATH:'keep-path'};
  const isolated=isolatedEnvironment('test-home',parent);assert.equal(isolated.CODEX_HOME,'test-home');assert.equal(isolated.PATH,'keep-path');
  for(const name of ['CODEX_APP_TOOLS_PIPE_PATH','CODEX_THREAD_ID','CODEX_BRIDGE_CONFIG_PATH'])assert.equal(isolated[name],'');assert.equal(parent.CODEX_HOME,'actual-home');
});

test('a failed stage is recorded once, dependent stages stay blocked and independent checks continue',async()=>{
  const calls=[];
  const results=await executeAcceptancePlan([{id:'build'},{id:'install',dependsOn:['build']},{id:'independent'}],async step=>{calls.push(step.id);return {id:step.id,status:step.id==='build'?'failed':'passed'};});
  assert.deepEqual(calls,['build','independent']);assert.equal(results[1].status,'blocked');assert.equal(results[1].errorCode,'DEPENDENCY_FAILED');
});

test('child failures retain logs and never trigger an automatic retry',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bridge runner '));t.after(()=>rm(directory,{recursive:true,force:true}));const counter=join(directory,'counter');await mkdir(join(directory,'logs'));
  const result=await runAcceptanceStep({id:'fails-once',title:'fixture',command:process.execPath,args:['-e',"require('node:fs').appendFileSync(process.argv[1],'1');console.log('fixture output');process.exitCode=7;",counter]},{cwd:directory,env:isolatedEnvironment(join(directory,'home')),logDirectory:join(directory,'logs'),timeoutMs:10000});
  assert.equal(result.status,'failed');assert.equal(result.errorCode,'NONZERO_EXIT');assert.equal(await readFile(counter,'utf8'),'1');assert.match(await readFile(result.log,'utf8'),/fixture output/);
});
