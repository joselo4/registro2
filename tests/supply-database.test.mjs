import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migrations = await Promise.all(['002_almacenes_y_kardex.sql', '003_compras_y_produccion.sql']
  .map(name => readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8')));

test('purchases, recipes and production preserve costs, balances and traceability on retry and rollback', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text
      LANGUAGE sql AS $$ SELECT current_setting('request.jwt.claim.role', true) $$;
  `);
  for (const migration of migrations) await db.exec(migration);
  const operator = randomUUID(), warehouse = randomUUID(), supplier = randomUUID();
  const input = randomUUID(), output = randomUUID(), otherInput = randomUUID();
  await db.query("INSERT INTO public.friozo_warehouses(id,code,name,created_by) VALUES ($1,'W','Warehouse',$2)", [warehouse, operator]);
  await db.query("INSERT INTO public.friozo_suppliers(id,code,name,created_by) VALUES ($1,'S','Supplier',$2)", [supplier, operator]);
  await db.query(`INSERT INTO public.friozo_stock_items (id,sku,name,unit,created_by)
    VALUES ($1,'MAT','Material','kg',$4),($2,'FIN','Product','l',$4),($3,'NEED','Other','und',$4)`, [input, output, otherInput, operator]);
  const rpc = (name, args) => db.query(
    `SELECT public.friozo_${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS id`,
    args,
  );
  const purchase = randomUUID();
  const purchaseArgs = [purchase, supplier, warehouse, 'PC-1', JSON.stringify([{ item_id: input, quantity: 10, unit_cost: 4 }]), operator];
  await db.exec('SET ROLE authenticated');
  await assert.rejects(db.query('SELECT * FROM public.friozo_lot_costs'), { code: '42501' });
  await assert.rejects(rpc('create_purchase', purchaseArgs), { code: '42501' });
  await db.exec("SET ROLE service_role; SET request.jwt.claim.role = 'service_role'");
  await rpc('create_purchase', purchaseArgs);
  await rpc('create_purchase', purchaseArgs);
  await assert.rejects(db.query('UPDATE public.friozo_purchase_lines SET received = 1'), { code: '42501' });
  const getLine = async id => (await db.query('SELECT id FROM public.friozo_purchase_lines WHERE purchase_id=$1', [id])).rows[0].id;
  const line = await getLine(purchase);
  const receive = (lot, exp, qty, lineId = line) => [randomUUID(), lineId, lot, exp, qty, 'D-1', operator];
  const firstReceipt = receive('L-EARLY','2099-09-30',3);
  await rpc('receive_purchase', firstReceipt);
  await rpc('receive_purchase', firstReceipt);
  await rpc('receive_purchase', receive('L-LATE','2099-10-30',6));
  await assert.rejects(rpc('receive_purchase', receive('EXCESS','2099-10-30',2)), { code: '22023' });
  const expensive = randomUUID();
  await rpc('create_purchase', [expensive,supplier,warehouse,'PC-2',JSON.stringify([{item_id:input,quantity:4,unit_cost:8}]),operator]);
  const expensiveLine = await getLine(expensive);
  await assert.rejects(rpc('receive_purchase', receive('L-LATE','2099-10-30',1,expensiveLine)), { code: '22023' });
  await rpc('receive_purchase', receive('L-MID','2099-10-10',1,expensiveLine));
  await rpc('cancel_purchase', [expensive,operator]);
  await assert.rejects(rpc('receive_purchase', receive('CLOSED','2099-10-30',1,expensiveLine)), { code: '22023' });
  const balances = () => db.query("SELECT code, quantity FROM public.friozo_stock_availability WHERE warehouse_id=$1 ORDER BY code", [warehouse]);

  const recipe = randomUUID(), later = randomUUID(), invalid = randomUUID();
  const recipeArgs = (id, rows) => [id,output,'Recipe',4,JSON.stringify(rows),operator];
  await rpc('create_recipe', recipeArgs(recipe,[{item_id:input,quantity:5}]));
  await rpc('create_recipe', recipeArgs(recipe,[{item_id:input,quantity:5}]));
  await rpc('create_recipe', recipeArgs(later,[{item_id:input,quantity:6}]));
  await assert.rejects(rpc('create_recipe', recipeArgs(invalid,[{item_id:otherInput,quantity:0.5}])), {code:'22023'});
  assert.deepEqual((await db.query('SELECT version FROM public.friozo_recipes ORDER BY version')).rows.map(row => row.version), [1,2]);

  const production = randomUUID();
  await rpc('plan_production', [production,recipe,warehouse,1,operator]);
  const finish = [production,'OUT-1','2099-11-30',4,4,operator];
  await rpc('complete_production', finish);
  await rpc('complete_production', finish);
  assert.deepEqual((await balances()).rows, [
    {code:'L-EARLY',quantity:'0.000'}, {code:'L-LATE',quantity:'5.000'},
    {code:'L-MID',quantity:'0.000'}, {code:'OUT-1',quantity:'4.000'},
  ]);
  const { rows: [result] } = await db.query('SELECT state,materials_cost,additional_cost,unit_cost FROM public.friozo_production_orders WHERE id=$1', [production]);
  assert.deepEqual(result, {state:'completed',materials_cost:'24.000000',additional_cost:'4.0000',unit_cost:'7.000000'});
  assert.equal((await db.query('SELECT count(*) AS n FROM public.friozo_production_consumptions')).rows[0].n, 3);

  const second = randomUUID();
  await rpc('plan_production', [second,later,warehouse,1,operator]);
  const before = (await balances()).rows;
  await assert.rejects(rpc('complete_production', [second,'OUT-2','2099-11-30',4,0,operator]), { code: '22023' });
  assert.deepEqual((await balances()).rows,before);
  await rpc('cancel_production', [second,operator]);
});
