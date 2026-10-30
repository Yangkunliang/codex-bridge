import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {access,mkdir,mkdtemp,open,readFile,readdir,writeFile,unlink} from 'node:fs/promises';
import {resolve,join,dirname,delimiter,relative,isAbsolute} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';

const root=fileURLToPath(new URL('../',import.meta.url)),cache=join(root,'.cache'),evidence=join(cache,'evidence');
const exec=promisify(execFile),require=createRequire(import.meta.url);
export function isolatedEnvironment(home,base=process.env){return {...base,CI:'1',GIT_TERMINAL_PROMPT:'0',CODEX_HOME:home,CODEX_THREAD_ID:'',CODEX_APP_TOOLS_PIPE_PATH:'',CODEX_BRIDGE_CONFIG_PATH:''};}
export async function runAcceptanceStep(step,{cwd,env,logDirectory,timeoutMs}){
  const started=Date.now(),log=join(logDirectory,step.id+'.log');let output='',status='passed',errorCode=null;
  try{const result=await exec(step.command,step.args,{cwd,env,windowsHide:true,timeout:timeoutMs,maxBuffer:8*1024*1024});output=result.stdout+'\n'+result.stderr;}
  catch(error){status='failed';errorCode=error.killed?'DEADLINE_EXCEEDED':typeof error.code==='string'?error.code:'NONZERO_EXIT';output=(error.stdout||'')+'\n'+(error.stderr||'');}
  await writeFile(log,output);return {id:step.id,title:step.title,status,errorCode,durationMs:Date.now()-started,log,output};
}
export async function executeAcceptancePlan(steps,run){
  const results=[];
  for(const step of steps){
    const dependency=step.dependsOn?.find(id=>results.find(result=>result.id===id)?.status!=='passed');
    const result=dependency?{id:step.id,title:step.title,status:'blocked',errorCode:'DEPENDENCY_FAILED',dependency,durationMs:0}:await run(step);
    results.push(result);
  }
  return results;
}
async function exists(path){try{await access(path);return true;}catch{return false;}}
async function executable(name){
  for(const folder of (process.env.PATH||'').split(delimiter))for(const extension of process.platform==='win32'?['.exe','.cmd','']:['']){
    const path=join(folder.replace(/^"|"$/g,''),name+extension);if(await exists(path))return path;
  }
}
async function dependencies(options){
  let playwright=options.playwright||process.env.CODEX_BRIDGE_PLAYWRIGHT_MODULE;
  if(!playwright){try{playwright=require.resolve('playwright');}catch{playwright=join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}}
  if(!await exists(playwright))throw Error('PLAYWRIGHT_NOT_INSTALLED');
  let openssl=options.openssl||await executable('openssl');
  if(!openssl){const git=await executable('git');if(git)openssl=resolve(dirname(git),'../usr/bin/openssl.exe');}
  if(!openssl||!await exists(openssl))throw Error('OPENSSL_NOT_INSTALLED');
  const cli=options.cli||join(process.env.APPDATA||join(homedir(),'AppData/Roaming'),'npm/node_modules/@openai/codex/bin/codex.js');
  if(!await exists(cli))throw Error('CODEX_CLI_NOT_INSTALLED');
  if(process.platform!=='win32')throw Error('WINDOWS_INSTALLER_TEST_REQUIRES_WINDOWS');
  return {playwright,openssl,cli};
}
async function packageIntegrity(release,unpacked,version){
  const manifest=JSON.parse(await readFile(join(unpacked,'bundle-integrity.json'),'utf8')),payload=join(unpacked,'plugins/codex-bridge');
  if(manifest.version!==version||manifest.installedRoot)throw Error('NOT_PORTABLE');
  const seen=new Set();
  for(const [name,expected] of manifest.files){
    const path=resolve(payload,name),inside=relative(payload,path);
    if(!inside||inside.startsWith('..')||isAbsolute(inside)||seen.has(name))throw Error('INVALID_PACKAGE_PATH');seen.add(name);
    if(createHash('sha256').update(await readFile(path)).digest('hex')!==expected)throw Error('UNPACKED_FILE_MISMATCH');
  }
  const walk=async directory=>{let count=0;for(const item of await readdir(directory,{withFileTypes:true})){if(item.isDirectory())count+=await walk(join(directory,item.name));else if(item.isFile())count++;else throw Error('UNSUPPORTED_PACKAGE_ENTRY');}return count;};
  if(await walk(payload)!==manifest.files.length)throw Error('EXTRA_PACKAGE_FILES');
  const launch=JSON.parse(await readFile(join(payload,'.mcp.json'),'utf8')).mcpServers['codex-bridge'];
  if(launch.env||launch.cwd!=='.')throw Error('PRIVATE_LAUNCH_CONFIGURATION');
  if(!(await readFile(join(unpacked,'install-panel.ps1'))).equals(await readFile(join(root,'scripts/install-panel.ps1'))))throw Error('STALE_INSTALLER');
  const archive=join(release,`codex-bridge-${version}-windows.zip`),sha256=createHash('sha256').update(await readFile(archive)).digest('hex');
  if(!(await readFile(archive+'.sha256','utf8')).startsWith(sha256+'  '))throw Error('ZIP_DIGEST_MISMATCH');
  return {payloadFiles:manifest.files.length,zipSha256:sha256,unpackedFilesMatch:true,portable:true};
}
export async function runAcceptance(options={}){
  await mkdir(cache,{recursive:true});const lockPath=join(cache,'acceptance-runner.lock'),lock=await open(lockPath,'wx',0o600);
  let directory,report;
  try{
    await lock.writeFile(JSON.stringify({pid:process.pid}));
    directory=await mkdtemp(join(cache,'acceptance-run-'));await mkdir(join(directory,'logs'));await mkdir(join(directory,'evidence'));await mkdir(join(directory,'private-home'));
    const {version}=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
    report={startedAt:new Date().toISOString(),version,scope:'unattended isolated regression; simulated human confirmations and synthetic desktop receivers',modelTurns:0,realHumanConfirmation:false,realDesktopMessageDelivery:false,realTwoComputerTest:false,completeRealDesktopAcceptance:false,steps:[]};
    let found;try{found=await dependencies(options);}catch(error){report.steps=[{id:'prerequisites',title:'本机测试依赖',status:'failed',errorCode:error.message}];}
    if(found){
      const env=isolatedEnvironment(join(directory,'private-home'));
      if(env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw Error('TLS_VERIFICATION_MUST_BE_ENABLED');
      const release=join(directory,'release'),unpacked=join(directory,'中文 解压验收');
      const node=(id,title,script,args=[],reportFile)=>({id,title,command:process.execPath,args:[join(root,'scripts',script),...args],reportFile});
      const tests=(await readdir(join(root,'tests'))).filter(name=>name.endsWith('.test.mjs')).sort().map(name=>join(root,'tests',name));
      const steps=[
        {id:'business',title:'全量业务与权限检查',command:process.execPath,args:['--test','--test-reporter=tap',...tests]},
        node('protocol','模拟宿主下完整 MCP 往返','verify-protocol-flow.mjs',[],'protocol-flow-report.json'),
        node('panel','模拟面板操作和视口','verify-panel-ui.mjs',[found.playwright],'collaboration-panel-ui-report.json'),
        node('persistent-zero','持久授权零消息面板','verify-live-panel-ui.mjs',[found.playwright,'--panel-only'],'live-panel-ui-report-no-messages.json'),
        node('persistent-budget','持久授权额度与异常面板','verify-live-panel-ui.mjs',[found.playwright],'live-panel-ui-report.json'),
        node('https','独立进程 HTTPS 与证书验证','verify-relay-tls.mjs',[found.openssl],'relay-tls-report.json'),
        {id:'package',title:'发行 ZIP 构建及中文路径解压',command:'powershell.exe',args:['-NoProfile','-NonInteractive','-File',join(root,'scripts/package-release.ps1'),'-OutputDirectory',release,'-ExtractDirectory',unpacked]},
        {...node('distribution','隔离安装、覆盖保护、备份与官方 CLI 加载','verify-distribution.mjs',[unpacked,found.cli],`distribution-${version}.json`),dependsOn:['package']},
        {id:'integrity',title:'解压内容和 ZIP 摘要',dependsOn:['package']},
      ];
      report.steps=await executeAcceptancePlan(steps,async step=>{
        console.log('开始：'+step.title);
        let result;
        if(step.id==='integrity'){const started=Date.now();try{const details=await packageIntegrity(release,unpacked,version);result={id:step.id,title:step.title,status:'passed',durationMs:Date.now()-started,details};}catch(error){result={id:step.id,title:step.title,status:'failed',durationMs:Date.now()-started,errorCode:error.message};}}
        else{
          result=await runAcceptanceStep(step,{cwd:root,env,logDirectory:join(directory,'logs'),timeoutMs:options.timeoutMs||180000});
          if(step.id==='business'&&result.status==='passed'){
            const count=name=>Number(result.output.match(new RegExp('^# '+name+' (\\d+)','m'))?.[1]);result.details={tests:count('tests'),passed:count('pass'),failed:count('fail'),cancelled:count('cancelled'),skipped:count('skipped')};
            if(!result.details.tests||result.details.passed!==result.details.tests||result.details.failed||result.details.cancelled||result.details.skipped){result.status='failed';result.errorCode='INCOMPLETE_BUSINESS_RUN';}
          }
          delete result.output;
          if(step.reportFile&&result.status==='passed')try{
            const bytes=await readFile(join(evidence,step.reportFile)),value=JSON.parse(bytes);
            if(step.id!=='panel'&&value.modelTurns!==0)throw Error('UNEXPECTED_MODEL_USAGE');
            if(step.id==='distribution'&&(!value.installerChecks?.freshInstall||!value.installerChecks.explicitReplacementBackedUp||!value.resourceMatches))throw Error('INCOMPLETE_INSTALLATION_CHECK');
            const path=join(directory,'evidence',step.reportFile);await writeFile(path,bytes);result.evidence=path;
            if(value.checks)result.details={checks:value.checks.length};
          }catch{result.status='failed';result.errorCode='MISSING_OR_INVALID_EVIDENCE';}
        }
        console.log((result.status==='passed'?'通过：':'失败：')+step.title);return result;
      });
    }
    report.finishedAt=new Date().toISOString();report.status=report.steps.every(step=>step.status==='passed')?'passed':'failed';
    report.pendingRealChecks=['真实客户端的本人确认窗口','真实 Codex 聊天授权和模型收发','宿主固定入口、布局和主题现场','真正两台电脑的连接'];
    const markdown=['# 无人值守回归报告','',`版本：${report.version}；结果：${report.status}。本轮真实模型运行次数为 0。`,'','这是隔离自动回归；本人确认和桌面接收均为模拟，不等于真实客户端完整验收。','','| 检查 | 结果 |','| --- | --- |',...report.steps.map(step=>`| ${step.title} | ${step.status}${step.errorCode?' / '+step.errorCode:''} |`),'','真实待验收项：',...report.pendingRealChecks.map(item=>'- '+item),''].join('\n');
    await writeFile(join(directory,'report.json'),JSON.stringify(report,null,2));await writeFile(join(directory,'report.md'),markdown);
    await writeFile(join(cache,'acceptance-latest.json'),JSON.stringify({directory,status:report.status,report:join(directory,'report.json')},null,2));
    console.log('报告：'+join(directory,'report.md'));return {...report,directory};
  }finally{await lock.close();await unlink(lockPath);}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2),options={};
  if(args.includes('--help')){console.log('node scripts/verify-acceptance.mjs [--playwright <existing module>] [--openssl <existing executable>] [--cli <Codex CLI JS>] [--timeout-ms <per-step deadline>]');}
  else try{
    for(let i=0;i<args.length;i++){const name={'--playwright':'playwright','--openssl':'openssl','--cli':'cli','--timeout-ms':'timeoutMs'}[args[i]];if(!name||!args[i+1])throw Error('INVALID_ACCEPTANCE_OPTION');options[name]=args[++i];}
    if(options.timeoutMs!==undefined){options.timeoutMs=Number(options.timeoutMs);if(!Number.isInteger(options.timeoutMs)||options.timeoutMs<1000||options.timeoutMs>600000)throw Error('INVALID_STAGE_DEADLINE');}
    const report=await runAcceptance(options);if(report.status!=='passed')process.exitCode=1;
  }catch(error){console.error('验收未完成：'+(error.code==='EEXIST'?'已有验收占用运行锁，请先核对已有进程。':error.message));process.exitCode=1;}
}
