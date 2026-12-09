import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { onRequestPost } from '../functions/api/supply.js';

const migrations = await Promise.all([
  '002_almacenes_y_kardex.sql','003_compras_y_produccion.sql','010_cuentas_por_pagar.sql',
].map(file => readFile(new URL(`../migrations/${file}`,import.meta.url),'utf8')));

test('supplier invoices bind actual receipts, require approval of differences and settle without overpayments',async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'service_role'::text $$;`);
  for (const migration of migrations) await db.exec(migration);
  const actor=randomUUID(), warehouse=randomUUID(), item=randomUUID(), supplier=randomUUID();
  await db.query("INSERT INTO public.friozo_warehouses(id,code,name,created_by) VALUES ($1,'W','Test',$2)",[warehouse,actor]);
  await db.query("INSERT INTO public.friozo_stock_items(id,sku,name,unit,created_by) VALUES ($1,'I','Test','und',$2)",[item,actor]);
  await db.query("INSERT INTO public.friozo_suppliers(id,code,name,created_by) VALUES ($1,'S','Test',$2)",[supplier,actor]);
  const rpc=(name,params)=>db.query(`SELECT public.${name}(${params.map((_,i)=>`$${i+1}`).join(',')})`,params);
  const purchase=randomUUID(), receipt=randomUUID(), invoice=randomUUID();
  const doc={action:'invoice',id:invoice,purchase,reference:'DOC-1',issued:'2026-01-01',due:'2026-02-01',amount:'30.00',receipts:[receipt]};
  const auth=async()=>({user:{id:actor,app_metadata:{role:'admin'}},adminClient:{rpc:async(name,args)=>{
    try { await rpc(name,Object.values(args)); return {data:args.p_id}; } catch(error) { return {error}; }
  }}});
  const send=body=>onRequestPost({request:new Request('https://example.com/api/supply',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})},auth);
  await db.exec('SET ROLE authenticated');
  await assert.rejects(db.query('SELECT * FROM public.friozo_supplier_invoices'),{code:'42501'});
  await db.exec('SET ROLE service_role');
  await rpc('friozo_create_purchase',[purchase,supplier,warehouse,'PO-1',JSON.stringify([{item_id:item,quantity:12,unit_cost:2.5}]),actor]);
  const line=(await db.query('SELECT id FROM public.friozo_purchase_lines')).rows[0].id;
  await rpc('friozo_receive_purchase',[receipt,line,'STOCK','2099-01-01',10,'R-1',actor]);
  assert.equal((await send({...doc,receipts:[receipt,receipt]})).status,400);
  assert.equal((await send(doc)).status,200);
  assert.equal((await send(doc)).status,200);
  assert.equal((await send({...doc,id:randomUUID(),reference:'DOC-2'})).status,422);
  assert.equal((await db.query('SELECT count(*)::int AS pending FROM public.friozo_unbilled_receipts')).rows[0].pending,0);
  const payment={action:'supplierPayment',id:randomUUID(),invoice,reference:'TRANSFER-1',method:'Transferencia',paid:'2026-01-02',amount:'11.20'};
  assert.equal((await send(payment)).status,422);
  assert.equal((await send({action:'approveDifference',id:invoice,note:'Flete registrado en el documento'})).status,200);
  assert.equal((await send({...payment,amount:'30.01'})).status,422);
  assert.equal((await send(payment)).status,200);
  assert.equal((await send(payment)).status,200);
  assert.equal((await send({...payment,id:randomUUID(),reference:'TRANSFER-2',amount:'18.80'})).status,200);
  assert.deepEqual((await db.query('SELECT expected_cents,amount_cents,paid_cents,balance_cents FROM public.friozo_supplier_invoices')).rows,[
    {expected_cents:2500,amount_cents:3000,paid_cents:3000,balance_cents:0},
  ]);
});
