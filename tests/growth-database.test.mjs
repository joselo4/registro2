import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migrations = await Promise.all(['002_almacenes_y_kardex.sql','003_compras_y_produccion.sql','007_fidelizacion_y_referidos.sql']
  .map(file=>readFile(new URL(`../migrations/${file}`,import.meta.url),'utf8')));

test('loyalty credits a verified sale once, enforces its holder and records referral reversal',async t=>{
  const db=await PGlite.create();
  t.after(()=>db.close());
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'service_role'::text $$;
    CREATE TABLE public.helados_sync(key text PRIMARY KEY,value jsonb,updated_at timestamptz DEFAULT now());
    GRANT SELECT,INSERT,UPDATE ON public.helados_sync TO service_role;
  `);
  for (const migration of migrations) await db.exec(migration);
  const actor=randomUUID(),referrer=randomUUID(),member=randomUUID();
  const rpc=(name,args)=>db.query(`SELECT public.friozo_${name}(${args.map((_,i)=>`$${i+1}`).join(',')}) AS result`,args);
  await db.exec('SET ROLE authenticated');
  await assert.rejects(rpc('enroll_member',[referrer,'999000004','Partner',null,'Reference',actor]),{code:'42501'});
  await db.exec('SET ROLE service_role');
  await rpc('enroll_member',[referrer,'999000004','Partner',null,'Reference',actor]);
  const code=(await db.query('SELECT referral_code FROM public.friozo_members WHERE id=$1',[referrer])).rows[0].referral_code;
  await rpc('enroll_member',[member,'999000005','Client',code,'Reference',actor]);
  await rpc('enroll_member',[member,'999000005','Client',code,'Reference',actor]);
  await assert.rejects(rpc('enroll_member',[randomUUID(),'999000004','Partner',code,'Reference',actor]),{code:'22023'});
  await db.query(`INSERT INTO public.friozo_growth_rules(id,points_per_sol,expiry_days,redeem_points,reward_cents,referral_bps,created_by)
    VALUES ($1,1,60,50,500,500,$2)`,[randomUUID(),actor]);
  await db.exec(`INSERT INTO public.helados_sync(key,value) VALUES ('coupons','[{"code":"COMERCIAL"}]')`);
  const order=(id,paid)=>db.query(`INSERT INTO public.helados_sync(key,value) VALUES ('order_'||$1,
    jsonb_build_object('id',$1::text,'status','Entregado','paymentVerified',$2::boolean,'paymentVerifiedAt',now(),
    'deliveredAt',now(),'grandTotal',105,'deliveryFee',5,'customer',jsonb_build_object('phone','+51 999000005')))`,[id,paid]);
  await order('PED-INVALID',false);
  await assert.rejects(rpc('accrue_growth',['PED-INVALID',actor]),{code:'22023'});
  await order('PED-TEST1',true);
  await rpc('accrue_growth',['PED-TEST1',actor]);
  await rpc('accrue_growth',['PED-TEST1',actor]);
  const stats=async id=>(await db.query('SELECT points_balance,commission_balance FROM public.friozo_growth_member_summary WHERE id=$1',[id])).rows[0];
  assert.deepEqual(await stats(member),{points_balance:100,commission_balance:0});
  assert.deepEqual(await stats(referrer),{points_balance:0,commission_balance:500});
  const rewardId=randomUUID(),reward=(await rpc('redeem_growth',[rewardId,member,actor])).rows[0].result;
  assert.match(reward,/^FID-[A-Z0-9]{36}$/);
  assert.equal((await rpc('redeem_growth',[rewardId,member,actor])).rows[0].result,reward);
  await db.exec(`UPDATE public.helados_sync SET value='[{"code":"COMERCIAL"},{"code":"OTRO"}]' WHERE key='coupons'`);
  const coupons=async()=> (await db.query("SELECT value FROM public.helados_sync WHERE key='coupons'")).rows[0].value.map(row=>row.code);
  assert.deepEqual(await coupons(),['COMERCIAL','OTRO',reward]);
  const use=(id,phone,discount)=>db.query(`INSERT INTO public.helados_sync(key,value) VALUES ('order_'||$1,
    jsonb_build_object('couponCode',$2::text,'total',25,'discount',$3::numeric,'customer',jsonb_build_object('phone',$4::text)))`,[id,reward,discount,phone]);
  await assert.rejects(use('PED-OTHER1','999000006',5),{code:'22023'});
  await assert.rejects(use('PED-OTHER2','999000005',6),{code:'22023'});
  await use('PED-VALID1','999000005',5);
  await assert.rejects(use('PED-VALID2','999000005',5),{code:'22023'});
  await db.exec(`UPDATE public.helados_sync SET value=value WHERE key='coupons'`);
  assert.deepEqual(await coupons(),['COMERCIAL','OTRO']);
  await rpc('settle_growth',[randomUUID(),referrer,500,'DEP-1',actor]);
  await rpc('reverse_growth',['PED-TEST1','Refund',actor]);
  assert.deepEqual(await stats(referrer),{points_balance:0,commission_balance:-500});
  assert.deepEqual(await stats(member),{points_balance:-50,commission_balance:0});
  await assert.rejects(rpc('redeem_growth',[randomUUID(),member,actor]),{code:'22023'});
});
