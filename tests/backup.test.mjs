import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp,readFile,rm,stat,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { connectionSpec,decryptBackup,encryptBackup } from '../scripts/backup-friozo.mjs';

test('backup authentication protects the origin, nonce, contents and tag before restoration',async t => {
  const folder=await mkdtemp(join(tmpdir(),'friozo-test-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const input=join(folder,'input'), sealed=join(folder,'sealed'), second=join(folder,'sealed-2'), output=join(folder,'output');
  const data=randomBytes(66001), key=randomBytes(32), source=connectionSpec('postgresql://qa@localhost:5432/source');
  await writeFile(input,data);
  await encryptBackup(input,sealed,key,source.fingerprint);
  await encryptBackup(input,second,key,source.fingerprint);
  assert.notDeepEqual(await readFile(sealed),await readFile(second));
  assert.deepEqual(await decryptBackup(sealed,output,key),source.fingerprint);
  assert.deepEqual(await readFile(output),data);
  await assert.rejects(decryptBackup(sealed,output,key),{code:'EEXIST'});
  for (const index of [15,25,100,-1]) {
    const modified=await readFile(sealed);
    modified[index<0?modified.length+index:index]^=1;
    const changed=join(folder,`changed-${index}`);
    const rejected=join(folder,`rejected-${index}`);
    await writeFile(changed,modified);
    await assert.rejects(decryptBackup(changed,rejected,key),/authentic|autenticarse/);
    await assert.rejects(stat(rejected),{code:'ENOENT'});
  }
});

test('backup connections remove credentials from arguments and restrict local recovery targets',()=>{
  const source=connectionSpec('postgresql://qa:se%21cret@example.com/db?sslmode=disable');
  assert.equal(source.uri,'postgresql://qa@example.com/db?sslmode=verify-full');
  assert.equal(source.password,'se!cret');
  assert.throws(()=>connectionSpec('postgresql://qa@example.com/db',true),/PostgreSQL local/);
  assert.throws(()=>connectionSpec('postgresql://qa@127.0.0.1/db?hostaddr=example.com',true),/explícitamente/);
  assert.deepEqual(connectionSpec('postgresql://qa@localhost/db',true).fingerprint,
    connectionSpec('postgresql://qa@127.0.0.1:5432/db',true).fingerprint);
});
