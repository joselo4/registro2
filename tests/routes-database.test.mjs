import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const sql=await Promise.all(['002_almacenes_y_kardex.sql','003_compras_y_produccion.sql','004_reservas_y_equipos.sql','008_rutas_y_carritos.sql']
 .map(file=>readFile(new URL(`../migrations/${file}`,import.meta.url),'utf8')));

test('route revisions protect assigned stops, custody and the event schedule',async t=>{
  const db=await PGlite.create(); t.after(()=>db.close());
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
   CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'service_role'::text $$;
   CREATE TABLE public.helados_sync(key text PRIMARY KEY,value jsonb,updated_at timestamptz DEFAULT now());
   GRANT SELECT,INSERT,UPDATE ON public.helados_sync TO service_role;`);
  for(const migration of sql) await db.exec(migration);
  const actor=randomUUID(),driver=randomUUID(),cart=randomUUID(),route=randomUUID(),email='test@example.invalid';
  const {rows:[{today}]}=await db.query("SELECT ((now() AT TIME ZONE 'America/Lima')::date)::text AS today");
  const rpc=(name,args)=>db.query(`SELECT public.friozo_${name}(${args.map((_,idx)=>`$${idx+1}`).join(',')})`,args);
  await db.query("INSERT INTO public.helados_sync(key,value) VALUES ('staff_users',$1::jsonb),('cart_locations',$2::jsonb)",
    [JSON.stringify([{id:driver,email,role:'Repartidor',name:'Test Driver'}]),JSON.stringify({carts:[{id:'LEGACY-CART',active:true}]})]);
  await db.query("INSERT INTO public.friozo_assets(id,code,name,kind,created_by) VALUES ($1,'C','Cart','carrito',$2)",[cart,actor]);
  for(const id of ['PED-TEST1','PED-TEST2','PED-TEST3']) {
    await db.query("INSERT INTO public.helados_sync(key,value) VALUES ($1,$2::jsonb)",['order_'+id,
      JSON.stringify({id,status:'Preparando',customer:{orderType:'Delivery'},assignedDriver:{id:id.endsWith('3')?actor:driver,email:id.endsWith('3')?'other@example.invalid':email}})]);
  }
  const plan=(id,orders)=>rpc('plan_route',[id,'R',today,driver,cart,orders,actor]);
  const change=(state,who,role='driver',request=randomUUID())=>rpc('transition_route',[request,route,state,'Reason',role,who===driver?email:'other@example.invalid',who]);
  await db.exec('SET ROLE authenticated');
  await assert.rejects(plan(route,['PED-TEST2']),{code:'42501'});
  await db.exec('SET ROLE service_role');
  await assert.rejects(plan(route,['PED-TEST3']),{code:'22023'});
  await plan(route,['PED-TEST2','PED-TEST1']);
  await plan(route,['PED-TEST2','PED-TEST1']);
  assert.deepEqual((await db.query('SELECT order_id FROM public.friozo_route_stops ORDER BY position')).rows.map(row=>row.order_id),['PED-TEST2','PED-TEST1']);
  await assert.rejects(plan(randomUUID(),['PED-TEST1']),{code:'23505'});
  await assert.rejects(rpc('transition_asset',[randomUUID(),cart,'maintenance','Depot',null,'Repair',actor]),{code:'22023'});
  await assert.rejects(rpc('link_cart',[cart,'DOES-NOT-EXIST',actor]),{code:'22023'});
  await rpc('link_cart',[cart,'LEGACY-CART',actor]);
  await assert.rejects(change('started',actor),{code:'42501'});
  await change('started',driver);
  await assert.rejects(change('completed',driver),{code:'22023'});
  await db.exec("UPDATE public.helados_sync SET value=jsonb_set(value,'{status}','\"Entregado\"') WHERE key IN ('order_PED-TEST1','order_PED-TEST2')");
  await change('completed',driver);
  assert.equal((await db.query('SELECT state FROM public.friozo_routes')).rows[0].state,'completed');
  assert.equal((await db.query('SELECT count(*)::int AS total FROM public.friozo_route_stops WHERE released_at IS NOT NULL')).rows[0].total,2);
});
