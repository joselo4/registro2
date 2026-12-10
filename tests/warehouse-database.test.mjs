import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const files = await Promise.all(['001_catalogo_publico.sql', '002_almacenes_y_kardex.sql']
  .map(name => readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8')));

async function fixture(t) {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    GRANT USAGE ON SCHEMA auth TO service_role;
    CREATE FUNCTION auth.role() RETURNS text
      LANGUAGE sql AS $$ SELECT current_setting('request.jwt.claim.role', true) $$;
    CREATE FUNCTION public.current_app_role() RETURNS text
      LANGUAGE sql AS $$ SELECT current_setting('test.app_role', true) $$;
    CREATE TABLE public.helados_sync(key text PRIMARY KEY, value jsonb);
    ALTER TABLE public.helados_sync ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.helados_sync TO anon, authenticated;
    CREATE POLICY base_selection ON public.helados_sync TO anon, authenticated USING (true) WITH CHECK (true);
  `);
  for (const sql of files) await db.exec(sql);
  return db;
}

test('RLS publishes the projected catalog and keeps the original row for active staff', async t => {
  const db = await fixture(t);
  await db.exec(`INSERT INTO public.helados_sync VALUES
    ('flavors', '[{"id":"sample","price":2,"cost":1,"items":[{"name":"A","supplierId":"private","unitCost":2}]}]'),
    ('staff_users', '[{"email":"fixture@example.invalid"}]');
  `);
  await db.exec('SET ROLE anon');
  assert.deepEqual((await db.query('SELECT * FROM public.helados_sync')).rows, []);
  await assert.rejects(db.query("INSERT INTO public.helados_sync VALUES ('store_name', '\"Cambio no permitido\"')"), { code: '42501' });
  assert.deepEqual((await db.query('SELECT * FROM public.friozo_public_catalog')).rows, [
    { key: 'flavors', value: [{ id: 'sample', price: 2, items: [{ name: 'A' }] }] },
  ]);
  await db.exec('SET ROLE authenticated');
  assert.deepEqual((await db.query('SELECT * FROM public.helados_sync')).rows, []);
  await db.exec("SET test.app_role = 'cajero'");
  assert.equal((await db.query("SELECT value FROM public.helados_sync WHERE key = 'flavors'")).rows[0].value[0].cost, 1);
  await assert.rejects(db.query("INSERT INTO public.helados_sync VALUES ('order_PED-test', '{}')"), { code: '42501' });
  await db.query("INSERT INTO public.helados_sync VALUES ('order_call_Mesa_12', '{}')");
  await db.exec("SET test.app_role = 'administrador'");
  await db.query("INSERT INTO public.helados_sync VALUES ('order_PED-test', '{}')");
});

test('inventory movements enforce grants, idempotency, Lima expiry and atomic balances', async t => {
  const db = await fixture(t);
  const actor = randomUUID();
  const warehouses = await db.query(`INSERT INTO public.friozo_warehouses(code,name,created_by)
    VALUES ('A','A',$1),('B','B',$1) RETURNING id`, [actor]);
  const [first, second] = warehouses.rows.map(row => row.id);
  const { rows: [{ id: item }] } = await db.query(`INSERT INTO public.friozo_stock_items(sku,name,unit,created_by)
    VALUES ('P','Prueba','und',$1) RETURNING id`, [actor]);
  const move = ({ id = randomUUID(), kind = 'entrada', lot = 'L1', expiry = '2099-01-01',
    source = null, destination = first, qty = 8, reason = 'Prueba', actorId = actor } = {}) => db.query(
    'SELECT * FROM public.friozo_record_stock_movement($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [id, kind, item, lot, expiry, source, destination, qty, reason, actorId],
  );

  await db.exec('SET ROLE anon');
  await assert.rejects(db.query('SELECT * FROM public.friozo_stock_availability'), { code: '42501' });
  await assert.rejects(move(), { code: '42501' });
  await db.exec('SET ROLE authenticated');
  await assert.rejects(move(), { code: '42501' });
  await db.exec("SET ROLE service_role; SET request.jwt.claim.role = 'service_role'");
  await assert.rejects(db.query('UPDATE public.friozo_stock_balances SET quantity = 1'), { code: '42501' });
  await assert.rejects(move({ qty: 0.5 }), { code: '22023' });
  const receipt = randomUUID();
  await move({ id: receipt });
  await move({ id: receipt });
  await assert.rejects(move({ id: receipt, qty: 7 }), { code: '23505' });
  await assert.rejects(move({ id: receipt, actorId: randomUUID() }), { code: '23505' });
  await assert.rejects(move({ expiry: '2099-01-02' }), { code: '22023' });
  await assert.rejects(move({ kind: 'traslado', source: first, destination: randomUUID(), qty: 4 }), { code: '23503' });
  await move({ kind: 'traslado', source: first, destination: second, qty: 5 });
  await assert.rejects(move({ kind: 'traslado', source: first, destination: second, qty: 4 }), { code: '22023' });
  await move({ kind: 'merma', source: first, destination: null, qty: 2 });
  await move({ lot: 'OLD', expiry: '2000-01-01', qty: 3 });
  await assert.rejects(move({ kind: 'salida', lot: 'OLD', source: first, destination: null, qty: 1 }), { code: '22023' });
  await move({ kind: 'merma', lot: 'OLD', source: first, destination: null, qty: 3 });
  const { rows } = await db.query('SELECT warehouse_id, code, quantity FROM public.friozo_stock_availability WHERE quantity > 0 ORDER BY quantity');
  assert.deepEqual(rows, [
    { warehouse_id: first, code: 'L1', quantity: '1.000' },
    { warehouse_id: second, code: 'L1', quantity: '5.000' },
  ]);
  const log = await db.query('SELECT count(*)::integer AS count FROM public.friozo_stock_movements');
  assert.equal(log.rows[0].count, 5);
});

test('public map exposes only active coordinate projections while staff retains the operational row', async t => {
  const db = await fixture(t);
  const migration = await readFile(new URL('../migrations/011_privacidad_mapa_publico.sql', import.meta.url), 'utf8');
  const raw = { carts: [
    { email: 'staff@example.invalid', id: 'private-id', label: 'Centro', active: true, lat: -13, lng: '-73.2', accuracy: 32 },
    { label: 'Cerrado', active: false, lat: -13, lng: -73 },
    { label: 'Inválido', active: true, lat: 'sin datos', lng: 1 },
  ] };
  await db.query("INSERT INTO public.helados_sync VALUES ('cart_locations', $1)", [JSON.stringify(raw)]);
  await db.exec(migration);
  await db.exec(migration);
  const select = table => db.query(`SELECT value FROM public.${table} WHERE key = 'cart_locations'`);
  await db.exec('SET ROLE anon');
  assert.deepEqual((await select('helados_sync')).rows, []);
  assert.deepEqual((await select('friozo_public_catalog')).rows, [{ value: {
    updatedAt: null, carts: [{ label: 'Centro', active: true, lat: -13, lng: -73.2, updatedAt: null }],
  } }]);
  await db.exec('SET ROLE authenticated');
  assert.deepEqual((await select('helados_sync')).rows, []);
  await db.exec("SET test.app_role = 'vendedor'");
  assert.deepEqual((await select('helados_sync')).rows, [{ value: raw }]);
  await db.query("UPDATE public.helados_sync SET value = value WHERE key = 'cart_locations'");
});
