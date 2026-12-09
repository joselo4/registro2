import { fail, getAuthenticatedUser, json } from './_security.js';
import { businessAccess, businessBody, businessError, BUSINESS_CODE, clean, insertBusinessRecord, text, uuid } from './_business.js';
import { peruDay } from '../../src/utils/operations.js';

const PAGE = 20;
const creditError = (error) => businessError(error,'créditos y cobranzas');
const methods = new Set(['Efectivo','Yape','Plin','Transferencia','Tarjeta','Otro']);
const date = (value) => {
  if (typeof value !== 'string' || !/^[12]\d{3}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === value ? value : null;
};

function cents(value, allowZero = false) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(String(value).trim())) return null;
  const [whole, fraction = ''] = String(value).trim().split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2,'0'));
  return amount <= 10000000000 && (allowZero || amount > 0) ? amount : null;
}

export async function onRequestGet(context, authenticate = getAuthenticatedUser) {
  try {
    const access = await businessAccess(context,authenticate);
    if (access instanceof Response) return access;
    const { client } = access;
    const params = new URL(context.request.url).searchParams;
    const view = params.get('view') || 'accounts';
    const page = Number(params.get('page') || '0');
    if (!Number.isInteger(page) || page < 0 || page > 100000) return fail(400,'input','Página inválida.');
    let query;
    if (view === 'accounts') {
      query = client.from('friozo_credit_balances').select('id,code,name,phone,limit_cents,outstanding_cents,overdue_cents').order('code');
      const search = clean(params.get('code')).toUpperCase();
      if (search) {
        if (!BUSINESS_CODE.test(search)) return fail(400,'input','Filtra usando el código alfanumérico de la cuenta.');
        query = query.like('code',`${search.replaceAll('_','\\_')}%`);
      }
      if (params.get('late') === '1') query = query.gt('overdue_cents',0);
    } else {
      const id = uuid(params.get('id'));
      if (!id) return fail(400,'input','Selecciona una cuenta o deuda.');
      if (view === 'receivables') {
        query = client.from('friozo_receivables').select('id,reference,issued_on,due_on,amount_cents,paid_cents,balance_cents,voided_at,void_reason')
          .eq('account_id',id).order('due_on');
        if (params.get('late') === '1') query = query.lt('due_on',peruDay(Date.now())).gt('balance_cents',0);
      } else if (view === 'payments') {
        query = client.from('friozo_credit_payments').select('id,reference,amount_cents,method,received_on,created_by')
          .eq('receivable_id',id).order('received_on',{ ascending:false });
      } else if (view === 'limits') {
        query = client.from('friozo_credit_limit_events').select('id,previous_cents,next_cents,reason,created_by,created_at')
          .eq('account_id',id).order('created_at',{ ascending:false });
      } else return fail(400,'input','Consulta inválida.');
    }
    const { data,error } = await query.order('id').range(page * PAGE,(page + 1) * PAGE);
    if (error) return creditError(error);
    return json({ ok:true,rows:data.slice(0,PAGE),more:data.length > PAGE });
  } catch (error) { return creditError(error); }
}

function creditCommand(body, id) {
  const account = uuid(body.account);
  const reference = text(body.reference,80).toUpperCase();
  const note = text(body.note,180);
  switch (body.action) {
    case 'charge': {
      const issued = date(body.issued), due = date(body.due), amount = cents(body.amount);
      if (!account || !reference || !issued || !due || due < issued || amount === null) return null;
      return ['friozo_open_receivable',{ p_id:id,p_account:account,p_reference:reference,p_issued:issued,p_due:due,p_amount:amount }];
    }
    case 'payment': {
      const receivable = uuid(body.receivable), received = date(body.received), amount = cents(body.amount);
      if (!receivable || !reference || !received || amount === null || !methods.has(body.method)) return null;
      return ['friozo_apply_credit_payment',{ p_id:id,p_receivable:receivable,p_reference:reference,p_amount:amount,p_method:body.method,p_received:received }];
    }
    case 'limit': {
      const limit = cents(body.limit,true);
      if (!account || !note || limit === null) return null;
      return ['friozo_change_credit_limit',{ p_id:id,p_account:account,p_note:note,p_limit:limit }];
    }
    case 'void':
      return note ? ['friozo_void_receivable',{ p_id:id,p_note:note }] : null;
    default:
      return null;
  }
}

export async function onRequestPost(context, authenticate = getAuthenticatedUser) {
  try {
    const access = await businessAccess(context,authenticate);
    if (access instanceof Response) return access;
    const { client,user } = access;
    const body = await businessBody(context.request,6000);
    if (body instanceof Response) return body;
    const id = uuid(body.id);
    if (!id) return fail(400,'input','Identificador inválido.');
    if (body.action === 'account') {
      const code = clean(body.code).toUpperCase(), name = text(body.name,120), limit = cents(body.limit,true);
      const phone = clean(body.phone).replace(/[ ()-]/g,'');
      if (!BUSINESS_CODE.test(code) || !name || limit === null || (phone && !/^\+?\d{7,15}$/.test(phone))) {
        return fail(400,'input','Completa el código, cliente y límite autorizado.');
      }
      const { data,error } = await insertBusinessRecord(client,'friozo_credit_accounts',
        { id,code,name,phone:phone || null,limit_cents:limit,created_by:user.id },['id','code','name','phone','created_by']);
      if (error) return creditError(error);
      return json({ ok:true,id:data.id },201);
    }
    const command = creditCommand(body,id);
    if (!command) return fail(400,'input','Revisa el importe, la fecha y la referencia.');
    const [name,args] = command;
    const { data,error } = await client.rpc(name,{ ...args,p_actor:user.id });
    if (error) return creditError(error);
    return json({ ok:true,id:data });
  } catch (error) { return creditError(error); }
}
