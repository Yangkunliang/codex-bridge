import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';

const identity = z.object({id:z.string().uuid(),scope:z.string().min(1).max(300),hash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
// An exclusive file reserves a dispatch across processes before any native
// write. Crash/partial write/lost response => unknown, never a new dispatch.
// Files contain identity hashes and receipts, never message bodies or codes.
export class DeliveryJournal {
  constructor(directory) {this.directory = resolve(directory);}
  async claim(input) {
    const value = identity.parse(input), path = join(this.directory,value.id+'.json');
    await mkdir(this.directory,{recursive:true,mode:0o700});
    let handle;
    try {handle = await open(path,'wx',0o600);}
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let record;
      try {record = JSON.parse(await readFile(path,'utf8'));} catch {return {fresh:false,receipt:{id:value.id,state:'unknown'}};}
      if (record.scope !== value.scope || record.hash !== value.hash) throw new Error('ID_CONFLICT');
      return {fresh:false,receipt:record.receipt || {id:value.id,state:'unknown'}};
    }
    const record = {...value,receipt:{id:value.id,state:'unknown'}};
    try {await handle.writeFile(JSON.stringify(record)); await handle.sync();}
    finally {await handle.close();}
    let committed = false;
    return {fresh:true,receipt:record.receipt,commit:async receipt => {
      if (committed) throw new Error('RECEIPT_ALREADY_COMMITTED');
      const clean = z.object({id:z.literal(value.id),state:z.enum(['accepted','blocked','cancelled','unknown']),turnId:z.string().optional(),reason:z.enum(['TARGET_NOT_IDLE','TARGET_HAS_PENDING_INPUT','TARGET_NOT_VISIBLE','NATIVE_UNAVAILABLE','BUDGET_EXHAUSTED']).optional()}).strict().parse(receipt);
      const temporary = join(this.directory,value.id+'.'+crypto.randomUUID()+'.tmp');
      const file = await open(temporary,'wx',0o600);
      try {await file.writeFile(JSON.stringify({...record,receipt:clean})); await file.sync();}
      finally {await file.close();}
      try {await rename(temporary,path); committed = true;}
      catch (error) {await unlink(temporary).catch(()=>{}); throw error;}
      return clean;
    }};
  }
}
