import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migrations = await Promise.all([
  '002_almacenes_y_kardex.sql','003_compras_y_produccion.sql','005_creditos_y_cobranzas.sql','006_ventas_caja.sql',
].map(file => readFile(new URL(`../migrations/${file}`,import.meta.url),'utf8')));

test('stock POS tiers, lot costs, grants, debt and cash closure share transaction boundaries',async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'service_role'::text $$;`);
  for (const migration of migrations) await db.exec(migration);
  const actor=randomUUID(),warehouse=randomUUID(),item=randomUUID(),supplier=randomUUID(),account=randomUUID(),shift=randomUUID();
  await db.query("INSERT INTO public.friozo_warehouses(id,code,name,created_by) VALUES ($1,'W','Test',$2)",[warehouse,actor]);
  await db.query("INSERT INTO public.friozo_stock_items(id,sku,name,unit,created_by) VALUES ($1,'I','Test','und',$2)",[item,actor]);
  await db.query("INSERT INTO public.friozo_suppliers(id,code,name,created_by) VALUES ($1,'S','Test',$2)",[supplier,actor]);
  await db.query("INSERT INTO public.friozo_credit_accounts(id,code,name,limit_cents,created_by) VALUES ($1,'C','Test',10000,$2)",[account,actor]);
  const rpc=(name,params)=>db.query(`SELECT public.friozo_${name}(${params.map((_,i)=>`$${i+1}`).join(',')})`,params);
  const purchase=randomUUID();
  const makeSale=(id,channel,method,qty,client=null,due=null)=>rpc('sell_stock',[id,shift,channel,method,client,due,'REF-'+id,JSON.stringify([{item_id:item,quantity:qty}]),actor]);
  await db.exec('SET ROLE authenticated');
  await assert.rejects(makeSale(randomUUID(),'minorista','Efectivo',1),{code:'42501'});
  await db.exec('SET ROLE service_role');
  await rpc('create_purchase',[purchase,supplier,warehouse,'PO-1',JSON.stringify([{item_id:item,quantity:12,unit_cost:2.5}]),actor]);
  const line=(await db.query('SELECT id FROM public.friozo_purchase_lines')).rows[0].id;
  await rpc('receive_purchase',[randomUUID(),line,'STOCK','2099-01-01',12,'DOC-1',actor]);
  await rpc('record_sale_price',[randomUUID(),item,'minorista',1,500,true,actor]);
  await rpc('record_sale_price',[randomUUID(),item,'mayorista',5,400,true,actor]);
  await rpc('record_sale_price',[randomUUID(),item,'mayorista',10,375,false,actor]);
  await db.query('INSERT INTO public.friozo_pos_shifts(id,warehouse_id,opened_by,opening_cents) VALUES ($1,$2,$3,1000)',[shift,warehouse,actor]);
  await assert.rejects(makeSale(randomUUID(),'mayorista','Efectivo',3),{code:'22023'});
  const paid=randomUUID(),credit=randomUUID();
  await makeSale(paid,'minorista','Efectivo',2);
  await makeSale(paid,'minorista','Efectivo',2);
  await makeSale(credit,'mayorista','Crédito',5,account,'2099-01-01');
  const available=()=>db.query("SELECT quantity FROM public.friozo_stock_availability WHERE code='STOCK'");
  assert.equal((await available()).rows[0].quantity,'5.000');
  await assert.rejects(makeSale(randomUUID(),'minorista','Yape',6),{code:'22023'});
  assert.equal((await available()).rows[0].quantity,'5.000');
  await assert.rejects(rpc('void_receivable',[credit,'Correction',actor]),{code:'22023'});
  const payment=randomUUID();
  await rpc('collect_at_pos',[payment,shift,credit,'DEP',700,'Efectivo',actor]);
  assert.deepEqual((await db.query(
    'SELECT sold_cents,cost_cents,cash_expected_cents,recovered_cents,credit_cents FROM public.friozo_pos_shift_summary',
  )).rows,[{sold_cents:3000,cost_cents:1750,cash_expected_cents:2700,recovered_cents:700,credit_cents:2000}]);
  await rpc('close_pos',[shift,2695,'Count',actor]);
  await rpc('collect_at_pos',[payment,shift,credit,'DEP',700,'Efectivo',actor]);
  await assert.rejects(makeSale(randomUUID(),'minorista','Efectivo',1),{code:'22023'});
  assert.equal((await db.query('SELECT balance_cents FROM public.friozo_receivables WHERE id=$1',[credit])).rows[0].balance_cents,1300);
});
