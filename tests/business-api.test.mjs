import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { onRequestPost as supply } from '../functions/api/supply.js';
import { onRequestPost as agenda } from '../functions/api/agenda.js';
import { onRequestPost as credit } from '../functions/api/credit.js';
import { onRequestPost as publicReservations } from '../functions/api/reservas.js';
import { onRequestGet as posGet } from '../functions/api/pos.js';

const actor = randomUUID();
const request = (body, options = {}) => ({
  request: new Request('https://www.pideanda.com/api/operation', {
    method:'POST',headers:{ 'Content-Type':'application/json',...options.headers },body:JSON.stringify(body),
  }),
  env:{},
});
const auth = (rpc) => async () => ({ user:{ id:actor,app_metadata:{ role:'Administrador' } },adminClient:{ rpc } });

test('new business endpoints reject foreign origins, suspended sessions and oversized inputs', async () => {
  for (const endpoint of [supply,agenda,credit]) {
    assert.equal((await endpoint(request({}, { headers:{ Origin:'https://otra.example' } }),async () => assert.fail())).status,403);
    assert.equal((await endpoint(request({}),async () => ({ user:{ id:actor,app_metadata:{role:'Administrador',status:'Suspendido'} },adminClient:{} }))).status,403);
    assert.equal((await endpoint(request({ text:'é'.repeat(18000) }),auth(async () => assert.fail()))).status,413);
  }
});

test('POS margin uses recorded cents for the Lima business day and requires an administrator', async () => {
  const context = { request: new Request('https://www.pideanda.com/api/pos?view=margin_today'), env: {} };
  const denied = await posGet(context, async () => ({ user: { id: actor, app_metadata: { role: 'Vendedor' } }, adminClient: {} }));
  assert.equal(denied.status, 403);
  const query = {
    select() { return this; },
    gte(column, value) { assert.equal(column, 'created_at'); assert.match(value, /T00:00:00-05:00$/); return this; },
    lte(column, value) { assert.equal(column, 'created_at'); assert.ok(Number.isFinite(Date.parse(value))); return this; },
    order() { return this; },
    async limit() { return { data: [{ total_cents: 1250, cost_cents: 400 }, { total_cents: '700', cost_cents: '740' }] }; },
  };
  const response = await posGet(context, async () => ({ user: { id: actor, app_metadata: { role: 'Administrador' } }, adminClient: {
    from(table) { assert.equal(table, 'friozo_stock_sales'); return query; },
  } }));
  assert.deepEqual(await response.json(), { ok: true, count: 2, grossCents: 810 });
});

test('supply command uses selected units and rejects duplicated ingredients', async () => {
  const ingredient = randomUUID();
  const order = { action:'createRecipe',id:randomUUID(),item:randomUUID(),name:'Receta',quantity:'2.500',lines:[{ item:ingredient,quantity:'0.750' }] };
  const result = await supply(request(order),auth(async (name, args) => {
    assert.equal(name,'friozo_create_recipe');
    assert.equal(args.p_actor,actor);
    assert.deepEqual(args.p_materials,[{ item_id:ingredient,quantity:'0.750' }]);
    return {data:order.id};
  }));
  assert.equal(result.status,200);
  const duplicate = { ...order,lines:[...order.lines,...order.lines] };
  assert.equal((await supply(request(duplicate),auth(async () => assert.fail()))).status,400);
});

test('agenda interprets booking hours in Lima and rejects impossible calendar dates', async () => {
  const input = { action:'book',id:randomUUID(),resource:randomUUID(),title:'Evento',name:'Cliente',phone:'+51 999 123 999',
    guests:'15',start:'2099-12-03T22:30',end:'2099-12-03T23:50' };
  assert.equal((await agenda(request({ ...input,start:'2099-02-30T23:00' }),auth(async () => assert.fail()))).status,400);
  const result = await agenda(request(input),auth(async (name,args) => {
    assert.equal(name,'friozo_create_booking');
    assert.equal(args.p_start,'2099-12-04T03:30:00.000Z');
    assert.equal(args.p_phone,'+51999123999');
    assert.equal(args.p_actor,actor);
    return {data:input.id};
  }));
  assert.equal(result.status,200);
});

test('credit sends exact cents to the database and refuses sub-cent payments', async () => {
  const input = { action:'payment',id:randomUUID(),receivable:randomUUID(),reference:' pago-8 ',amount:'20.10',method:'Plin',received:'2026-12-01' };
  assert.equal((await credit(request({ ...input,amount:'0.001' }),auth(async () => assert.fail()))).status,400);
  const result = await credit(request(input),auth(async (name,args) => {
    assert.equal(name,'friozo_apply_credit_payment');
    assert.equal(args.p_amount,2010);
    assert.equal(args.p_reference,'PAGO-8');
    assert.equal(args.p_actor,actor);
    return {data:input.id};
  }));
  assert.equal(result.status,200);
});

test('public reservations require contact consent and never impersonate an operator', async () => {
  const input = { id:randomUUID(),resource:randomUUID(),title:'Evento',name:'Cliente',phone:'999123999',
    guests:'6',start:'2099-10-15T15:00',end:'2099-10-15T17:00' };
  const disabled = await publicReservations(request(input),async () => assert.fail());
  assert.equal(disabled.status,400);
  const result = await publicReservations(request({ ...input,contactAllowed:true,actor }),async () => ({
    rpc:async (name,args) => {
      assert.equal(name,'friozo_create_booking');
      assert.equal(args.p_actor,null);
      return { data:input.id };
    },
  }));
  assert.equal(result.status,201);
  assert.deepEqual(await result.json(),{ ok:true,id:input.id,status:'requested' });
});
