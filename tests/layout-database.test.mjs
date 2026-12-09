import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { normalizeStoreLayout } from '../src/utils/storeLayout.js';

const migrations=await Promise.all(['001_catalogo_publico.sql','002_almacenes_y_kardex.sql','003_compras_y_produccion.sql','009_editor_tienda.sql']
  .map(file=>readFile(new URL(`../migrations/${file}`,import.meta.url),'utf8')));

test('layout drafts stay private while versioned publishing and restoration update the public projection',async t=>{
  const db=await PGlite.create();t.after(()=>db.close());
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'service_role'::text $$;
    CREATE FUNCTION public.current_app_role() RETURNS text LANGUAGE sql AS $$ SELECT ''::text $$;
    CREATE TABLE public.helados_sync(key text PRIMARY KEY,value jsonb,updated_at timestamptz DEFAULT now());
    ALTER TABLE public.helados_sync ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON public.helados_sync TO anon,authenticated,service_role;`);
  for (const sql of migrations) await db.exec(sql);
  const staff=randomUUID(),version1=randomUUID(),version2=randomUUID(),restore=randomUUID();
  const one=normalizeStoreLayout({title:'Primera versión',sections:['catalog'],hidden:['catalog','benefits']});
  const two=normalizeStoreLayout({title:'Nueva portada',reservations:true});
  const save=(revision,base,value,restoreFrom=null)=>db.query('SELECT public.friozo_publish_layout($1,$2,$3::jsonb,$4,$5)',
    [revision,base,value ? JSON.stringify(value):null,restoreFrom,staff]);
  await db.exec('SET ROLE service_role');
  await db.query('SELECT public.friozo_save_layout_draft($1::jsonb,$2)',[JSON.stringify(two),staff]);
  await db.exec('SET ROLE anon');
  await assert.rejects(db.query('SELECT * FROM public.friozo_layout_drafts'),{code:'42501'});
  assert.deepEqual((await db.query("SELECT * FROM public.friozo_public_catalog WHERE key='store_layout'")).rows,[]);
  await assert.rejects(save(version1,null,one),{code:'42501'});
  await db.exec('SET ROLE service_role');
  await save(version1,null,one);
  await save(version1,null,one);
  await assert.rejects(save(version2,null,two),{code:'40001'});
  await assert.rejects(save(version2,version1,{...two,hidden:['catalog']}),{code:'22023'});
  await save(version2,version1,two);
  await save(restore,version2,null,version1);
  await assert.rejects(save(restore,version2,null,version2),{code:'23505'});
  await db.exec('SET ROLE anon');
  const {rows:[live]}=await db.query("SELECT value FROM public.friozo_public_catalog WHERE key='store_layout'");
  assert.deepEqual(live.value,one);
  assert.equal(live.value.sections[0],'catalog');
});
