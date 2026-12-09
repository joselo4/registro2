import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migrations = await Promise.all(['002_almacenes_y_kardex.sql','003_compras_y_produccion.sql','004_reservas_y_equipos.sql']
  .map(file => readFile(new URL(`../migrations/${file}`,import.meta.url),'utf8')));

test('agenda prevents conflicting confirmations and enforces asset custody with an immutable trail', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'service_role'::text $$;
  `);
  for (const sql of migrations) await db.exec(sql);
  const actor = randomUUID(), asset = randomUUID(), resource = randomUUID();
  const exec = (name, args) => db.query(`SELECT public.friozo_${name}(${args.map((_,i) => `$${i+1}`).join(',')})`,args);
  const start = '2099-10-10T10:00:00-05:00';
  const end = '2099-10-10T12:00:00-05:00';
  const book = (id, from = start, to = end, guests = 8) => exec('create_booking',[id,resource,'Event','Contact','999999998',guests,from,to,actor]);
  const transition = (id,booking,state,note = 'Internal approval') => exec('transition_booking',[id,booking,state,note,actor]);
  const move = (id,type,who = null) => exec('transition_asset',[id,asset,type,'Depot',who,'Internal movement',actor]);

  await db.exec('SET ROLE authenticated');
  await assert.rejects(db.query('SELECT * FROM public.friozo_event_bookings'),{code:'42501'});
  await assert.rejects(move(randomUUID(),'maintenance'),{code:'42501'});
  await db.exec('SET ROLE service_role');
  await db.query("INSERT INTO public.friozo_assets (id,code,name,kind,location,created_by) VALUES ($1,'A','Cart','carrito','Warehouse',$2)",[asset,actor]);
  await db.query("INSERT INTO public.friozo_event_resources (id,code,name,capacity,asset_id,created_by) VALUES ($1,'R','Party service',10,$2,$3)",[resource,asset,actor]);
  await assert.rejects(db.query("UPDATE public.friozo_assets SET state='maintenance'"),{code:'42501'});
  await assert.rejects(book(randomUUID(),start,end,11),{code:'22023'});
  await assert.rejects(book(randomUUID(),end,start,4),{code:'22023'});
  const first = randomUUID(), overlap = randomUUID(), next = randomUUID();
  await book(first);
  await book(first);
  await book(overlap);
  await book(next,end,'2099-10-10T14:00:00-05:00');
  const repair = randomUUID();
  await move(repair,'maintenance');
  await move(repair,'maintenance');
  await assert.rejects(transition(randomUUID(),first,'confirmed'),{code:'22023'});
  await move(randomUUID(),'release');
  const confirm = randomUUID();
  await transition(confirm,first,'confirmed');
  await transition(confirm,first,'confirmed');
  await assert.rejects(transition(randomUUID(),overlap,'confirmed'),{code:'22023'});
  await transition(randomUUID(),next,'confirmed');
  await assert.rejects(move(randomUUID(),'assign','Another operator'),{code:'22023'});
  await assert.rejects(move(randomUUID(),'maintenance'),{code:'22023'});
  await transition(randomUUID(),first,'cancelled');
  await transition(randomUUID(),overlap,'confirmed');
  await transition(randomUUID(),overlap,'cancelled');
  await transition(randomUUID(),next,'cancelled');
  await move(randomUUID(),'assign','Operator');
  await assert.rejects(move(randomUUID(),'maintenance'),{code:'22023'});
  await move(randomUUID(),'return');
  assert.equal((await db.query('SELECT count(*)::int AS total FROM public.friozo_asset_events')).rows[0].total,4);
  assert.equal((await db.query('SELECT state FROM public.friozo_assets')).rows[0].state,'available');

  const publicBooking = (id,phone = '999999998') => exec('create_booking',[id,resource,'Public event','Contact',phone,4,start,end,null]);
  await assert.rejects(publicBooking(randomUUID()),{code:'22023'});
  await exec('set_event_visibility',[resource,true,actor]);
  const publicId = randomUUID();
  await publicBooking(publicId);
  await publicBooking(publicId);
  await publicBooking(randomUUID(),'+51999999998');
  await publicBooking(randomUUID());
  await publicBooking(randomUUID());
  await assert.rejects(publicBooking(randomUUID()),{code:'22023'});
  await exec('set_event_visibility',[resource,false,actor]);
  await publicBooking(publicId); // Una solicitud guardada se puede recuperar aunque se cierre el formulario.
  const count = await db.query("SELECT count(*)::int AS total FROM public.friozo_event_bookings WHERE created_by IS NULL AND state='requested'");
  assert.equal(count.rows[0].total,4);
});
