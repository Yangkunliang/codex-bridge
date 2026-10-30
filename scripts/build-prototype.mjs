import { readFile, writeFile } from 'node:fs/promises';
const root = new URL('../',import.meta.url);
const fragment = await readFile(new URL('prototypes/codex-bridge-prototype.html',root),'utf8');
const core = (await readFile(new URL('src/bridge.mjs',root),'utf8')).replaceAll('export ','');
const ui = (await readFile(new URL('prototypes/bridge-ui.mjs',root),'utf8')).replace("import { FixtureBridge } from '../src/bridge.mjs';",'');
const body = fragment.replace('<script type="module" src="./bridge-ui.mjs"></script>',`<script type="module">\n${core}\n${ui}\n</script>`);
await writeFile(new URL('prototypes/codex-bridge-ui.html',root),`<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>Codex Bridge · 多会话协作原型</title><style>:root{color-scheme:light dark}body{margin:0;padding:24px;max-width:1040px;margin-inline:auto;background:light-dark(#f5f6f8,#11151c)}@media(max-width:560px){body{padding:10px}}</style></head><body>${body}</body></html>\n`,'utf8');
console.log('Built standalone prototype from fragment, UI and shared fixture core.');
