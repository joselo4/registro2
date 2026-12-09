import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migrations = await Promise.all(['002_almacenes_y_kardex.sql','003_compras_y_produccion.sql','005_creditos_y_cobranzas.sql']
  .map(file => readFile(new URL(`../migrations/${file}`,import.meta.url),'utf8')));

test('credit keeps exact PEN cents, enforces limit and arrears, and records or rejects payments atomically', async t => {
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
  const actor = randomUUID(), account = randomUUID(), first = randomUUID(), second = randomUUID();
  const sql = (name,args) => db.query(`SELECT public.friozo_${name}(${args.map((_,i) => `$${i+1}`).join(',')})`,args);
  const charge = (id,ref,value) => sql('open_receivable',[id,account,ref,'2020-01-02','2020-02-01',value,actor]);
  const pay = (id,ref,value) => sql('apply_credit_payment',[id,first,ref,value,'Yape','2020-01-10',actor]);
  const limit = (id,value) => sql('change_credit_limit',[id,account,value,'Manager approval',actor]);
  await db.exec('SET ROLE anon');
  await assert.rejects(db.query('SELECT * FROM public.friozo_credit_balances'), { code:'42501' });
  await assert.rejects(charge(first,'B-1',10), { code:'42501' });
  await db.exec('SET ROLE service_role');
  await db.query("INSERT INTO public.friozo_credit_accounts(id,code,name,limit_cents,created_by) VALUES ($1,'C-1','Client',10000,$2)",[account,actor]);
  await charge(first,'B-1',7550);
  await charge(first,'B-1',7550);
  await assert.rejects(charge(randomUUID(),'B-1',500), { code:'23505' });
  await assert.rejects(charge(second,'B-2',2500), { code:'22023' });
  let balance = (await db.query('SELECT outstanding_cents,overdue_cents FROM public.friozo_credit_balances')).rows[0];
  assert.deepEqual(balance,{ outstanding_cents:7550,overdue_cents:7550 });
  const receipt = randomUUID();
  await pay(receipt,'APP-1',2500);
  await pay(receipt,'APP-1',2500);
  await assert.rejects(pay(receipt,'APP-1',2400), { code:'23505' });
  await assert.rejects(pay(randomUUID(),'APP-2',5051), { code:'22023' });
  await assert.rejects(sql('void_receivable',[first,'Corrección',actor]), { code:'22023' });
  await assert.rejects(limit(randomUUID(),5049), { code:'22023' });
  await charge(second,'B-2',2500);
  await sql('void_receivable',[second,'Unpaid duplicate',actor]);
  await sql('void_receivable',[second,'Unpaid duplicate',actor]);
  await limit(randomUUID(),5050);
  await pay(randomUUID(),'APP-2',5050);
  balance = (await db.query('SELECT outstanding_cents,overdue_cents FROM public.friozo_credit_balances')).rows[0];
  assert.deepEqual(balance,{ outstanding_cents:0,overdue_cents:0 });
  assert.equal((await db.query('SELECT count(*)::int AS total FROM public.friozo_credit_payments')).rows[0].total,2);
  await assert.rejects(db.query('DELETE FROM public.friozo_credit_payments'), { code:'42501' });
});
