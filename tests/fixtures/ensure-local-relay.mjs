import { readFile } from 'node:fs/promises';
import { ensureManagedRelay } from '../../src/managed-relay.mjs';
try{await ensureManagedRelay(JSON.parse(await readFile(process.argv[2],'utf8')));console.log('ready');}
catch(error){console.error(error.message);process.exitCode=1;}
