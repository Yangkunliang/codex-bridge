import { cp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
const root = new URL('../', import.meta.url);
const templateOnly=process.argv.includes('--template');
const output = new URL(templateOnly?'../.cache/probe-template-marketplace/':'../.cache/probe-marketplace/', import.meta.url);
const target = new URL('plugins/compatibility-probe/', output);
await mkdir(new URL('.agents/plugins/', output), { recursive: true });
await cp(new URL('plugins/compatibility-probe/', root), target, { recursive: true });
await cp(new URL('node_modules/', root), new URL('node_modules/', target), { recursive: true });
await cp(new URL('package-lock.json', root), new URL('dependency-lock.json', target));
if(!templateOnly) {
  const manifest=JSON.parse(await readFile(new URL('.codex-plugin/plugin.json',target),'utf8'));
  const installedRoot=join(process.env.CODEX_HOME || join(homedir(),'.codex'),'plugins','cache','codex-bridge-local-probe',manifest.name,manifest.version);
  // Local debugging profile for the observed CLI cache layout. The installer
  // output and installed bytes must be verified before claiming this path works.
  const config={mcpServers:{'bridge-probe':{command:process.execPath,args:[join(installedRoot,'server.mjs')],cwd:installedRoot}}};
  await writeFile(new URL('.mcp.json',target),JSON.stringify(config,null,2));
  await writeFile(new URL('machine-launch-profile.json',output),JSON.stringify({machineResolved:true,version:manifest.version,expectedInstalledRoot:installedRoot,command:process.execPath},null,2));
}
await writeFile(new URL('.agents/plugins/marketplace.json', output), JSON.stringify({ name: 'codex-bridge-local-probe', plugins: [{ name: 'codex-bridge-compatibility-probe', source: { source: 'local', path: './plugins/compatibility-probe' }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' }] }, null, 2));
const files = ['.codex-plugin/plugin.json', '.mcp.json', 'server.mjs', 'panel.html', 'dependency-lock.json'];
const checksums = Object.fromEntries(await Promise.all(files.map(async path => [path, createHash('sha256').update(await readFile(new URL(path,target))).digest('hex')])));
await writeFile(new URL('checksums.json', output), JSON.stringify(checksums, null, 2));
async function inventory(directory, prefix='') {
  const entries=await readdir(directory,{withFileTypes:true}), files=[];
  for(const entry of entries.sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
    const relative=prefix+entry.name, location=new URL(entry.name+(entry.isDirectory()?'/':''),directory);
    if(entry.isDirectory()) files.push(...await inventory(location,relative+'/'));
    else if(entry.isFile()) files.push([relative,createHash('sha256').update(await readFile(location)).digest('hex')]);
    else throw new Error('Unexpected symlink or device in probe package');
  }
  return files;
}
const integrity=await inventory(target), bundleSha256=createHash('sha256').update(JSON.stringify(integrity)).digest('hex');
await writeFile(new URL('bundle-integrity.json',output),JSON.stringify({bundleSha256,files:integrity},null,2));
console.log(`Bundle integrity: ${bundleSha256} (${integrity.length} files)`);
console.log(`Prepared only (not installed): ${fileURLToPath(output)}`);
