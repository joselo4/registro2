import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { appendFile, copyFile, constants, mkdtemp, open, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';

const magic=Buffer.from('FRIOZO-PG-1\n');
const nonceLength=12;
const sealLength=16;
const hashLength=32;
const headerLength=magic.length+nonceLength+hashLength;

export function connectionSpec(value, recovery=false) {
  let uri;
  try { uri=new URL(value); } catch { throw new Error('Configura una URI PostgreSQL válida en la variable de conexión.'); }
  if (!['postgresql:','postgres:'].includes(uri.protocol) || !uri.hostname || !uri.username ||
      !/^\/[A-Za-z0-9_.-]+$/.test(uri.pathname) || [...uri.searchParams.keys()].some(key=>key!=='sslmode') || uri.hash) {
    throw new Error('La conexión debe identificar explícitamente host, usuario y base de datos.');
  }
  const local=['localhost','127.0.0.1','[::1]'].includes(uri.hostname.toLowerCase());
  if (recovery && !local) throw new Error('El destino de recuperación debe ser PostgreSQL local.');
  if (!local) uri.searchParams.set('sslmode','verify-full');
  const fingerprint=createHash('sha256').update(`${local?'loopback':uri.hostname.toLowerCase()}:${uri.port || 5432}${uri.pathname}`).digest();
  let password;
  try { password=decodeURIComponent(uri.password); } catch { throw new Error('La contraseña codificada de la conexión es inválida.'); }
  uri.password='';
  return { uri:uri.toString(), password, fingerprint };
}

export async function encryptBackup(input,output,key,fingerprint) {
  const nonce=randomBytes(nonceLength);
  const header=Buffer.concat([magic,nonce,fingerprint]);
  if (header.length!==headerLength) throw new Error('Identificador de origen inválido.');
  const cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(header);
  await writeFile(output,header,{mode:0o600,flag:'wx'});
  try {
    await pipeline(createReadStream(input),cipher,createWriteStream(output,{flags:'a'}));
    await appendFile(output,cipher.getAuthTag());
  } catch(error) {
    await rm(output,{force:true});
    throw error;
  }
}

export async function decryptBackup(input,output,key) {
  const descriptor=await open(input,'r');
  const header=Buffer.alloc(headerLength);
  const seal=Buffer.alloc(sealLength);
  let size;
  try {
    size=(await descriptor.stat()).size;
    if (size<=headerLength+sealLength) throw new Error('La copia está incompleta.');
    const first=await descriptor.read(header,0,header.length,0);
    const last=await descriptor.read(seal,0,seal.length,size-sealLength);
    if (first.bytesRead!==headerLength || last.bytesRead!==sealLength || !header.subarray(0,magic.length).equals(magic)) {
      throw new Error('El archivo tiene un formato desconocido.');
    }
  } finally { await descriptor.close(); }
  const decipher=createDecipheriv('aes-256-gcm',key,header.subarray(magic.length,magic.length+nonceLength));
  decipher.setAAD(header);
  decipher.setAuthTag(seal);
  // Abre la salida en exclusivo. Una recuperación fallida solo retira el archivo que creó.
  await writeFile(output,'',{mode:0o600,flag:'wx'});
  try {
    await pipeline(createReadStream(input,{start:headerLength,end:size-sealLength-1}),decipher,createWriteStream(output,{flags:'a'}));
  } catch {
    await rm(output,{force:true});
    throw new Error('La copia no pudo autenticarse con esa clave o su contenido está dañado.');
  }
  return header.subarray(magic.length+nonceLength);
}

function run(binary,args,{connection,rootCert,readOutput=false}={}) {
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(PG|FRIOZO_(BACKUP|RESTORE)_)/i.test(name)));
  // La contraseña viaja en el entorno del proceso. Se omite de los argumentos y de los mensajes.
  if (connection?.password) env.PGPASSWORD=connection.password;
  if (rootCert) env.PGSSLROOTCERT=rootCert;
  return new Promise((resolveProcess,reject)=>{
    const child=spawn(binary,args,{env,windowsHide:true,stdio:['ignore',readOutput?'pipe':'ignore','ignore']});
    let result='';
    if (readOutput) child.stdout.setEncoding('utf8').on('data',chunk=>{result=(result+chunk).slice(-4096);});
    child.on('error',()=>reject(new Error('Falta una utilidad PostgreSQL o no se pudo iniciar.')));
    child.on('close',code=>code===0?resolveProcess(result.trim()):reject(new Error(`La utilidad PostgreSQL terminó con estado ${code}. Comprueba versión, conexión y permisos.`)));
  });
}

export async function backupCommand(action,file,env=process.env) {
  if (!['crear','verificar','restaurar'].includes(action) || !file) {
    throw new Error('Uso: npm run respaldo -- crear|verificar|restaurar ARCHIVO');
  }
  const keyText=env.FRIOZO_BACKUP_KEY || '';
  if (!/^[0-9a-f]{64}$/i.test(keyText)) throw new Error('Configura FRIOZO_BACKUP_KEY como una clave de 32 bytes en hexadecimal.');
  const key=Buffer.from(keyText,'hex');
  const target=action==='restaurar'?connectionSpec(env.FRIOZO_RESTORE_TARGET,true):null;
  const source=action==='crear'?connectionSpec(env.FRIOZO_BACKUP_SOURCE):null;
  const location=resolve(file);
  const working=await mkdtemp(join(tmpdir(),'friozo-respaldo-'));
  const archive=join(working,'database.dump');
  const sealed=join(working,'database.encrypted');
  const dump=env.FRIOZO_PG_DUMP || 'pg_dump';
  const restore=env.FRIOZO_PG_RESTORE || 'pg_restore';
  try {
    if (source) {
      await run(dump,['--format=custom','--no-password','--file',archive,'--dbname',source.uri],
        {connection:source,rootCert:env.FRIOZO_PG_SSL_ROOT_CERT});
      await run(restore,['--list',archive]);
      await encryptBackup(archive,sealed,key,source.fingerprint);
      await copyFile(sealed,location,constants.COPYFILE_EXCL);
      return 'Copia cifrada creada y estructura del archivo verificada.';
    }
    const fingerprint=await decryptBackup(location,archive,key);
    await run(restore,['--list',archive]);
    if (!target) return 'Copia autenticada y estructura PostgreSQL verificada.';
    if (timingSafeEqual(fingerprint,target.fingerprint)) throw new Error('El destino coincide con la base de origen.');
    const probe=env.FRIOZO_PSQL || 'psql';
    const inspection=`SELECT (
      SELECT count(*) FROM pg_namespace WHERE nspname <> 'public' AND nspname <> 'information_schema' AND nspname NOT LIKE 'pg_%'
    ) + (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public')
      + (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public');`;
    const empty=await run(probe,['-X','--no-password','--tuples-only','--no-align','--dbname',target.uri,'--command',inspection],
      {connection:target,readOutput:true});
    if (empty!=='0') throw new Error('El destino ya contiene objetos. Crea una base local vacía para el ensayo de recuperación.');
    await run(restore,['--exit-on-error','--single-transaction','--no-owner','--no-password','--dbname',target.uri,archive],{connection:target});
    return 'Copia restaurada en el destino local.';
  } finally {
    await Promise.all([rm(archive,{force:true}),rm(sealed,{force:true})]);
    await rmdir(working);
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  try {
    console.log(await backupCommand(process.argv[2],process.argv[3]));
  } catch(error) { console.error(error.message); process.exitCode=1; }
}
