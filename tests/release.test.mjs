import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,writeFile,readFile,rm,readdir,mkdir,copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,dirname,delimiter } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';

test('release rebuild refuses an existing output before changing its archive or marketplace',{skip:process.platform!=='win32'},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bridge release 目录 '));t.after(()=>rm(directory,{recursive:true,force:true}));
  const {version}=JSON.parse(await readFile('package.json','utf8'));
  const archive=join(directory,`codex-bridge-${version}-windows.zip`),marketplace=join(directory,'marketplace');
  await mkdir(marketplace);await writeFile(archive,'original archive');await writeFile(join(marketplace,'README.md'),'original marketplace');
  await assert.rejects(promisify(execFile)('powershell.exe',['-NoProfile','-File','scripts/package-release.ps1','-OutputDirectory',directory]));
  assert.equal(await readFile(archive,'utf8'),'original archive');assert.equal(await readFile(join(marketplace,'README.md'),'utf8'),'original marketplace');
  assert.deepEqual(await readdir(marketplace),['README.md']);
});

test('release refuses a nonempty directory even without a ZIP so stale files cannot enter a new archive',{skip:process.platform!=='win32'},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bridge release stale '));t.after(()=>rm(directory,{recursive:true,force:true}));
  await writeFile(join(directory,'private-state.json'),'synthetic stale configuration');
  await assert.rejects(promisify(execFile)('powershell.exe',['-NoProfile','-File','scripts/package-release.ps1','-OutputDirectory',directory]));
  assert.deepEqual(await readdir(directory),['private-state.json']);
});

test('release refuses an occupied extraction target before starting a build',{skip:process.platform!=='win32'},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bridge extraction '));t.after(()=>rm(directory,{recursive:true,force:true}));
  const release=join(directory,'new-release'),extracted=join(directory,'existing');await mkdir(extracted);await writeFile(join(extracted,'keep.txt'),'original');
  await assert.rejects(promisify(execFile)('powershell.exe',['-NoProfile','-File','scripts/package-release.ps1','-OutputDirectory',release,'-ExtractDirectory',extracted]));
  await assert.rejects(readdir(release),{code:'ENOENT'});assert.equal(await readFile(join(extracted,'keep.txt'),'utf8'),'original');
});

test('standalone PowerShell installer verifies bytes and refuses corruption or extra files before any user setup',{skip:process.platform!=='win32'},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bridge installer 目录 '));t.after(()=>rm(directory,{recursive:true,force:true}));
  const payload=join(directory,'plugins/codex-bridge'),home=join(directory,'untouched-home'),body='synthetic payload';
  await mkdir(payload,{recursive:true});await copyFile('scripts/install-panel.ps1',join(directory,'install-panel.ps1'));
  await writeFile(join(payload,'sample.txt'),body);await writeFile(join(directory,'bundle-integrity.json'),JSON.stringify({version:'test',files:[['sample.txt',createHash('sha256').update(body).digest('hex')]]}));
  const verify=()=>promisify(execFile)('powershell.exe',['-NoProfile','-File',join(directory,'install-panel.ps1'),'-VerifyOnly'],{env:{...process.env,CODEX_HOME:home},windowsHide:true});
  await verify();await assert.rejects(readdir(home),{code:'ENOENT'});
  await writeFile(join(payload,'sample.txt'),'tampered bytes');await assert.rejects(verify());
  await writeFile(join(payload,'sample.txt'),body);await writeFile(join(payload,'unexpected.txt'),'extra');await assert.rejects(verify());
  await assert.rejects(readdir(home),{code:'ENOENT'});
});

test('Windows PowerShell passes the Node and SQLite check before invoking configuration import',{skip:process.platform!=='win32'},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bridge install runtime '));t.after(()=>rm(directory,{recursive:true,force:true}));
  const payload=join(directory,'plugins/codex-bridge'),home=join(directory,'untouched-home'),marker=join(directory,'import attempted.txt');
  await mkdir(join(payload,'scripts'),{recursive:true});await copyFile('scripts/install-panel.ps1',join(directory,'install-panel.ps1'));
  // A failing synthetic importer proves that the real Node preflight ran. The
  // fake CLI is only discoverable; no plugin or account configuration is used.
  const body="import {writeFileSync} from 'node:fs';writeFileSync(process.argv[2],'runtime checked');process.exitCode=1;";
  await writeFile(join(payload,'scripts/setup-owner.mjs'),body);await writeFile(join(directory,'codex.cmd'),'@exit /b 99\r\n');
  await writeFile(join(directory,'bundle-integrity.json'),JSON.stringify({version:'test',files:[['scripts/setup-owner.mjs',createHash('sha256').update(body).digest('hex')]]}));
  const env={...process.env,CODEX_HOME:home,CODEX_APP_TOOLS_PIPE_PATH:'',CODEX_THREAD_ID:'',PATH:[dirname(process.execPath),directory,process.env.PATH].join(delimiter)};
  await assert.rejects(promisify(execFile)('powershell.exe',['-NoProfile','-File',join(directory,'install-panel.ps1'),'-OwnerConfigPath',marker],{env,windowsHide:true}));
  assert.equal(await readFile(marker,'utf8'),'runtime checked');await assert.rejects(readdir(home),{code:'ENOENT'});
});
