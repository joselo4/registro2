import { fail, getAuthenticatedUser, json } from './_security.js';
import { businessAccess, businessBody, businessError, cents, civilDate, clean, insertBusinessRecord, listChoices, text, uuid } from './_business.js';
import { peruDay } from '../../src/utils/operations.js';

const PAGE = 25;
const channels = new Set(['minorista','mayorista']);
const payments = new Set(['Efectivo','Yape','Plin','Transferencia','Tarjeta','Crédito']);
const errorResponse = error => businessError(error,'ventas y caja');
const quantity = value => {
  const string = typeof value === 'number' ? String(value) : clean(value);
  return /^\d{1,10}(?:\.\d{1,3})?$/.test(string) && Number(string)>0 && Number(string)<=1e9 ? string : null;
};
const shiftFields = 'id,warehouse_id,warehouse_code,warehouse_name,opened_at,closed_at,opening_cents,counted_cents,cash_expected_cents,sold_cents,cost_cents,credit_cents,paid_cents,recovered_cents';

async function dailyMargin(client, now) {
  const since = `${peruDay(now)}T00:00:00-05:00`;
  const until = new Date(now).toISOString();
  const pageSize = 500;
  let cursor;
  let count = 0;
  let grossCents = 0;
  for (;;) {
    let query = client.from('friozo_stock_sales').select('id,total_cents,cost_cents')
      .gte('created_at', since).lte('created_at', until).order('id').limit(pageSize);
    if (cursor) query = query.gt('id', cursor);
    const { data, error } = await query;
    if (error) return errorResponse(error);
    count += data.length;
    for (const sale of data) grossCents += Number(sale.total_cents) - Number(sale.cost_cents);
    if (data.length < pageSize) return json({ ok: true, count, grossCents });
    cursor = data.at(-1).id;
  }
}

export async function onRequestGet(context, authenticate = getAuthenticatedUser) {
  try {
    const access = await businessAccess(context,authenticate);
    if (access instanceof Response) return access;
    const { client } = access;
    const params = new URL(context.request.url).searchParams;
    const view = params.get('view') || 'setup';
    if (view === 'margin_today') return await dailyMargin(client, Date.now());
    if (view === 'setup') {
      const [warehouses,items,accounts,shifts] = await Promise.all([
        listChoices(client,'friozo_warehouses','id,code,name','code'),
        listChoices(client,'friozo_stock_items','id,sku,name,unit','sku'),
        listChoices(client,'friozo_credit_accounts','id,code,name','code'),
        client.from('friozo_pos_shift_summary').select(shiftFields).is('closed_at',null).order('warehouse_code'),
      ]);
      if (shifts.error) return errorResponse(shifts.error);
      return json({ ok:true,warehouses,items,accounts,shifts:shifts.data });
    }
    const page = Number(params.get('page') || '0');
    if (!Number.isInteger(page) || page < 0 || page > 100000) return fail(400,'input','Página inválida.');
    let query;
    if (view === 'prices') {
      query = client.from('friozo_current_sale_prices').select('id,item_id,channel,min_quantity,price_cents,enabled')
        .order('item_id').order('channel').order('min_quantity');
    } else if (view === 'shifts') {
      query = client.from('friozo_pos_shift_summary').select(shiftFields).order('opened_at',{ ascending:false });
    } else if (view === 'sales') {
      query = client.from('friozo_stock_sales').select(
        'id,reference,total_cents,cost_cents,method,channel,created_at,receipt:friozo_receivables(reference,balance_cents),lines:friozo_stock_sale_lines(quantity,price_cents,total_cents,item:friozo_stock_items(sku,name,unit))',
      ).order('created_at',{ ascending:false });
      const channel = params.get('channel');
      if (channel) {
        if (!channels.has(channel)) return fail(400,'input','Canal inválido.');
        query = query.eq('channel',channel);
      }
      const from = params.get('from'), to = params.get('to');
      if ((from && !civilDate(from)) || (to && !civilDate(to)) || (from && to && from>to)) return fail(400,'input','Revisa el rango de fechas.');
      if (from) query = query.gte('created_at',`${from}T00:00:00-05:00`);
      if (to) query = query.lt('created_at',new Date(Date.parse(`${to}T00:00:00-05:00`)+86400000).toISOString());
    } else if (view === 'debts') {
      const account = uuid(params.get('account'));
      if (!account) return fail(400,'input','Selecciona una cuenta de crédito.');
      query = client.from('friozo_receivables').select('id,reference,balance_cents,due_on')
        .eq('account_id',account).gt('balance_cents',0).order('due_on');
    } else return fail(400,'input','Consulta inválida.');
    const { data,error } = await query.order('id').range(page * PAGE,(page + 1) * PAGE);
    if (error) return errorResponse(error);
    return json({ ok:true,rows:data.slice(0,PAGE),more:data.length>PAGE });
  } catch (error) { return errorResponse(error); }
}

function saleLines(input) {
  if (!Array.isArray(input) || !input.length || input.length>40) return null;
  const lines = input.map(row => ({ item_id:uuid(row?.item),quantity:quantity(row?.quantity) }));
  if (lines.some(row => !row.item_id || !row.quantity) || new Set(lines.map(row => row.item_id)).size!==lines.length) return null;
  return lines;
}

function command(body,id) {
  switch (body.action) {
    case 'price': {
      const item = uuid(body.item), min = quantity(body.minimum), price = cents(body.price);
      if (!item || !min || price === null || !channels.has(body.channel) || typeof body.enabled !== 'boolean') return null;
      return ['friozo_record_sale_price',{ p_id:id,p_item:item,p_channel:body.channel,p_min:min,p_price:price,p_enabled:body.enabled }];
    }
    case 'sell': {
      const shift = uuid(body.shift), channel = body.channel, method = body.method, reference = text(body.reference,100);
      const account = uuid(body.account), due = civilDate(body.due), lines = saleLines(body.lines);
      if (!shift || !channels.has(channel) || !payments.has(method) || !reference || !lines
        || (method==='Crédito' ? (!account || !due) : Boolean(clean(body.account) || clean(body.due)))) return null;
      return ['friozo_sell_stock',{ p_id:id,p_shift:shift,p_channel:channel,p_method:method,p_account:account,p_due:due,p_reference:reference,p_lines:lines }];
    }
    case 'collect': {
      const shift = uuid(body.shift), receivable = uuid(body.receivable), amount = cents(body.amount), reference = text(body.reference,80);
      if (!shift || !receivable || amount === null || !reference || !payments.has(body.method) || body.method==='Crédito') return null;
      return ['friozo_collect_at_pos',{ p_id:id,p_shift:shift,p_receivable:receivable,p_reference:reference,p_amount:amount,p_method:body.method }];
    }
    case 'close': {
      const counted = cents(body.counted,true), note = text(body.note,180);
      return counted===null || !note ? null : ['friozo_close_pos',{ p_id:id,p_counted:counted,p_note:note }];
    }
    default: return null;
  }
}

export async function onRequestPost(context, authenticate = getAuthenticatedUser) {
  try {
    const access = await businessAccess(context,authenticate);
    if (access instanceof Response) return access;
    const { client,user } = access;
    const body = await businessBody(context.request);
    if (body instanceof Response) return body;
    const id = uuid(body.id);
    if (!id) return fail(400,'input','Identificador inválido.');
    if (body.action === 'open') {
      const warehouse = uuid(body.warehouse), opening = cents(body.opening,true);
      if (!warehouse || opening===null) return fail(400,'input','Selecciona el almacén e indica el fondo inicial.');
      const { data,error } = await insertBusinessRecord(client,'friozo_pos_shifts',
        { id,warehouse_id:warehouse,opened_by:user.id,opening_cents:opening });
      if (error?.code==='23505') return fail(409,'conflict','Ya existe un turno abierto en este almacén.');
      return error ? errorResponse(error) : json({ ok:true,id:data.id },201);
    }
    const operation = command(body,id);
    if (!operation) return fail(400,'input','Revisa la cantidad, tarifa, turno o referencia según la operación.');
    const [name,args] = operation;
    const { data,error } = await client.rpc(name,{ ...args,p_actor:user.id });
    return error ? errorResponse(error) : json({ ok:true,id:data });
  } catch (error) { return errorResponse(error); }
}
