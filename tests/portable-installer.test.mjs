import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,cp,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {installPanel,verifyBundle} from '../scripts/install-panel.mjs';

const exec=promisify(execFile),digest=value=>createHash('sha256').update(value).digest('hex');
async function temporary(t){
  const directory=await mkdtemp(join(tmpdir(),'bridge portable 目录 '));
  assert.equal(dirname(directory),tmpdir());
  t.after(()=>rm(directory,{recursive:true,force:true}));return directory;
}
async function fixture(t){
  const directory=await temporary(t),bundle=join(directory,'安装 来源'),payload=join(bundle,'plugins/codex-bridge');
  const home=join(directory,'private home'),owner=join(home,'codex-bridge/owner.json');
  const contents={
    '.codex-plugin/plugin.json':JSON.stringify({name:'codex-bridge',version:'test',mcpServers:'./.mcp.json',skills:'./skills/',requires_local_executor:true}),
    '.mcp.json':JSON.stringify({mcpServers:{'codex-bridge':{command:'node',args:['src/run-panel.mjs'],cwd:'.'}}}),
    'skills/codex-bridge/SKILL.md':'---\nname: codex-bridge\n---\nSynthetic fixture.\n',
    'scripts/setup-owner.mjs':'throw Error("synthetic importer is never executed by these unit checks");',
  };
  for(const [name,value] of Object.entries(contents)){await mkdir(dirname(join(payload,name)),{recursive:true});await writeFile(join(payload,name),value);}
  await mkdir(join(bundle,'.agents/plugins'),{recursive:true});
  await writeFile(join(bundle,'.agents/plugins/marketplace.json'),JSON.stringify({name:'codex-bridge-local-panel',plugins:[{name:'codex-bridge',source:{source:'local',path:'./plugins/codex-bridge'}}]}));
  const files=Object.entries(contents).map(([name,value])=>[name,digest(value)]);
  const manifest={version:'test',files,bundleSha256:digest(JSON.stringify(files))};
  await writeFile(join(bundle,'bundle-integrity.json'),JSON.stringify(manifest));
  return {directory,bundle,payload,home,owner,manifest};
}

test('portable verification accepts relocated Unicode paths without a CLI call or user configuration writes',async t=>{
  const value=await fixture(t);
  const result=await installPanel({bundle:value.bundle,verifyOnly:true,env:{CODEX_HOME:value.home},run(){throw Error('must not invoke external commands');}});
  assert.equal(result.verified,true);assert.equal(result.installed,false);assert.equal(result.modelTurns,0);
  await assert.rejects(readdir(value.home),{code:'ENOENT'});
});

test('portable installer rejects changed and undeclared files before installation can mutate a user home',async t=>{
  const value=await fixture(t);let calls=0;
  const install=()=>installPanel({bundle:value.bundle,installOnly:true,env:{CODEX_HOME:value.home},run(){calls++;}});
  const skill=join(value.payload,'skills/codex-bridge/SKILL.md'),original=await readFile(skill);
  await writeFile(skill,'corrupt');await assert.rejects(install(),/BUNDLE_FILE_MISMATCH/);
  await writeFile(skill,original);await writeFile(join(value.payload,'unregistered.json'),'synthetic state');
  await assert.rejects(install(),/BUNDLE_FILE_MISMATCH/);assert.equal(calls,0);
  await assert.rejects(readdir(value.home),{code:'ENOENT'});
});

test('portable manifest rejects traversal, duplicate entries and private launch profiles',async t=>{
  const value=await fixture(t),path=join(value.bundle,'bundle-integrity.json');
  for(const files of [[['../../outside.txt','a'.repeat(64)]],[...value.manifest.files,value.manifest.files[0]]]){
    await writeFile(path,JSON.stringify({...value.manifest,files,bundleSha256:undefined}));
    await assert.rejects(verifyBundle(value.bundle),/INVALID_BUNDLE_MANIFEST/);
  }
  await writeFile(path,JSON.stringify({...value.manifest,installedRoot:'/private/machine/cache'}));
  await assert.rejects(verifyBundle(value.bundle),/INVALID_BUNDLE_MANIFEST/);
});

test('portable verification refuses payload directory links rather than reading another directory',async t=>{
  const value=await fixture(t),outside=join(value.directory,'outside');await mkdir(outside);await writeFile(join(outside,'keep.txt'),'keep');
  await symlink(outside,join(value.payload,'linked'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(verifyBundle(value.bundle),/BUNDLE_SYMLINK_OR_SPECIAL_FILE/);
  assert.equal(await readFile(join(outside,'keep.txt'),'utf8'),'keep');
});

test('install-only registers the bundled Skill and plugin without creating or replacing owner credentials',async t=>{
  const value=await fixture(t);await mkdir(dirname(value.owner),{recursive:true});await writeFile(value.owner,'private existing configuration');
  const calls=[];
  const result=await installPanel({bundle:value.bundle,installOnly:true,env:{CODEX_HOME:value.home},run:async(command,args)=>{calls.push({command,args});return {stdout:JSON.stringify({version:'test'})};}});
  assert.equal(result.installed,true);assert.equal(result.ownerConfigImported,false);assert.equal(result.nativeDesktopVerified,false);
  assert.equal(await readFile(value.owner,'utf8'),'private existing configuration');
  assert.equal(calls.length,3);assert.equal(calls.some(call=>call.args.some(arg=>arg.endsWith('setup-owner.mjs'))),false);
  assert.deepEqual(calls[2].args,['plugin','add','codex-bridge@codex-bridge-local-panel','--json']);
});

test('a missing CLI fails before an owner import or marketplace change',async t=>{
  const value=await fixture(t);let calls=0;
  await assert.rejects(installPanel({bundle:value.bundle,ownerConfigPath:join(value.directory,'private.json'),run:async()=>{calls++;throw Error('private host error');}}),/CODEX_CLI_UNAVAILABLE/);
  assert.equal(calls,1);await assert.rejects(readdir(value.home),{code:'ENOENT'});
});

test('owner import refusal stops before plugin registration and does not expose the underlying error',async t=>{
  const value=await fixture(t);let calls=0;
  await assert.rejects(installPanel({bundle:value.bundle,ownerConfigPath:join(value.directory,'private.json'),run:async()=>{if(++calls===2)throw Error('sensitive internal text');return {stdout:'version'};}}),error=>error.message==='OWNER_CONFIG_NOT_IMPORTED');
  assert.equal(calls,2);
});

test('portable CLI requires one explicit installation mode and keeps invalid argument values out of errors',async t=>{
  const value=await fixture(t),script=resolve('scripts/install-panel.mjs');
  const verified=await exec(process.execPath,[script,'--bundle',value.bundle,'--verify-only']);assert.equal(JSON.parse(verified.stdout).installed,false);
  await assert.rejects(exec(process.execPath,[script,'--bundle',value.bundle,'--owner-config','synthetic-private-value','--bad-option']),error=>!error.stderr.includes('synthetic-private-value')&&error.stderr.includes('INVALID_INSTALL_OPTION'));
  await assert.rejects(installPanel({bundle:value.bundle,installOnly:true,ownerConfigPath:'own.json'}),/CHOOSE_VERIFY_INSTALL_ONLY_OR_OWNER_CONFIG/);
});

test('fresh and reused dependency builds omit npm executable links while preserving runtime modules',async t=>{
  const directory=await temporary(t),project=join(directory,'source project');await mkdir(join(project,'scripts'),{recursive:true});
  for(const name of ['src','plugins/collaboration-panel','.agents/skills/codex-bridge'])await cp(resolve(name),join(project,name),{recursive:true});
  for(const name of ['scripts/package-panel.mjs','scripts/install-panel.mjs','scripts/setup-owner.mjs','scripts/init-relay.mjs','scripts/init-lan-relay.mjs','scripts/run-relay.mjs','package-lock.json','docs/distribution.md','docs/macos-installation.md','docs/network-setup.md']){
    await mkdir(dirname(join(project,name)),{recursive:true});await cp(resolve(name),join(project,name));
  }
  await mkdir(join(project,'node_modules/example'),{recursive:true});await writeFile(join(project,'node_modules/example/index.js'),'export const fixture = true;');
  const binaries=join(directory,'npm binary links');await mkdir(binaries);await writeFile(join(binaries,'fake-bin'),'never shipped');
  await symlink(binaries,join(project,'node_modules/.bin'),process.platform==='win32'?'junction':'dir');
  for(const reuse of [false,true]){
    const output=join(directory,reuse?'reused bundle':'fresh bundle');
    await exec(process.execPath,[join(project,'scripts/package-panel.mjs'),'--output',output,...(reuse?['--reuse-dependencies']:[])]);
    const result=await verifyBundle(output);assert.equal(result.version,JSON.parse(await readFile('package.json','utf8')).version);
    const files=JSON.parse(await readFile(join(output,'bundle-integrity.json'),'utf8')).files;
    assert.equal(files.some(([name])=>name.includes('/.bin/')),false);assert.equal(files.some(([name])=>name==='node_modules/example/index.js'),true);
    assert.deepEqual(await readdir(join(output,'plugins/codex-bridge/node_modules')),['example']);
    for(const name of ['README.md','macos-installation.md','network-setup.md']){
      const document=await readFile(join(output,name),'utf8');
      for(const match of document.matchAll(/\]\(([^)]+)\)/g))if(!match[1].includes('://')&&!match[1].startsWith('#'))await readFile(join(output,match[1].split('#')[0]));
    }
    assert.equal(await readFile(join(binaries,'fake-bin'),'utf8'),'never shipped');
  }
});
