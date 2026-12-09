import { fail, getAuthenticatedUser, json } from './_security.js';
import { businessAccess, businessBody, businessError, cents, clean, insertBusinessRecord, text, uuid } from './_business.js';

const PAGE=20;
const errorResponse=error=>businessError(error,'fidelización y referidos');
const positive=(value,max,min=1) => {
  const string=typeof value==='number' ? String(value) : clean(value);
  return /^\d{1,8}$/.test(string) && Number(string)>=min && Number(string)<=max ? Number(string) : null;
};
const orderCode=code => /^(PED|FIS|ORD)-[A-Z0-9-]{3,40}$/.test(code);

export async function onRequestGet(context,authenticate=getAuthenticatedUser) {
  try {
    const access=await businessAccess(context,authenticate);
    if (access instanceof Response) return access;
    const { client }=access;
    const params=new URL(context.request.url).searchParams;
    const view=params.get('view') || 'setup';
    if (view==='setup') {
      const { data,error }=await client.from('friozo_growth_rules')
        .select('id,points_per_sol,expiry_days,redeem_points,reward_cents,referral_bps,created_at')
        .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1).maybeSingle();
      return error ? errorResponse(error) : json({ok:true,rule:data});
    }
    const page=Number(params.get('page') || '0');
    if (!Number.isInteger(page) || page<0 || page>100000) return fail(400,'input','Página inválida.');
    let query;
    if (view==='members') {
      const phone=clean(params.get('phone'));
      if (phone && !/^\d{9}$/.test(phone)) return fail(400,'input','Indica un celular peruano de nueve dígitos.');
      query=client.from('friozo_growth_member_summary').select('id,name,phone_key,referral_code,points_balance,commission_balance,created_at')
        .order('created_at',{ascending:false});
      if (phone) query=query.eq('phone_key',phone);
    } else {
      const id=uuid(params.get('id'));
      if (!id) return fail(400,'input','Selecciona un socio.');
      if (view==='earnings') {
        query=client.from('friozo_growth_earnings').select('order_id,base_cents,points,expires_on,reversed_at,reverse_note,commission_cents,created_at')
          .eq('member_id',id).order('created_at',{ascending:false});
      } else if (view==='commissions') {
        query=client.from('friozo_growth_earnings').select('order_id,base_cents,commission_cents,reversed_at,reverse_note,created_at')
          .eq('referrer_id',id).order('created_at',{ascending:false});
      } else if (view==='redemptions') {
        query=client.from('friozo_growth_redemptions').select('id,coupon_code,reward_cents,points,expires_on,used_order,created_at')
          .eq('member_id',id).order('created_at',{ascending:false});
      } else if (view==='payouts') {
        query=client.from('friozo_growth_payouts').select('id,reference,amount_cents,created_at')
          .eq('member_id',id).order('created_at',{ascending:false});
      } else return fail(400,'input','Consulta inválida.');
    }
    const key=['earnings','commissions'].includes(view) ? 'order_id' : 'id';
    const { data,error }=await query.order(key).range(page*PAGE,(page+1)*PAGE);
    return error ? errorResponse(error) : json({ok:true,rows:data.slice(0,PAGE),more:data.length>PAGE});
  } catch (error) { return errorResponse(error); }
}

function command(body) {
  const id=uuid(body.id), member=uuid(body.member), order=clean(body.order).toUpperCase();
  switch(body.action) {
    case 'enroll': {
      const digits=clean(body.phone).replace(/[ ()+-]/g,'');
      const phone=/^(?:51)?\d{9}$/.test(digits) ? digits.slice(-9) : null;
      const name=text(body.name,120), referral=clean(body.referral).toUpperCase(), consent=text(body.consent,180);
      if (!id || !phone || !name || !consent || (referral && !/^[A-Z0-9]{16}$/.test(referral))) return null;
      return ['friozo_enroll_member',{p_id:id,p_phone:phone,p_name:name,p_referrer:referral || null,p_consent:consent}];
    }
    case 'accrue':
      return orderCode(order) ? ['friozo_accrue_growth',{p_order:order}] : null;
    case 'reverse': {
      const note=text(body.note,180);
      return orderCode(order) && note ? ['friozo_reverse_growth',{p_order:order,p_note:note}] : null;
    }
    case 'redeem':
      return id && member ? ['friozo_redeem_growth',{p_id:id,p_member:member}] : null;
    case 'settle': {
      const amount=cents(body.amount), reference=text(body.reference,80);
      return id && member && amount && reference ? ['friozo_settle_growth',{p_id:id,p_member:member,p_amount:amount,p_reference:reference}] : null;
    }
    default: return null;
  }
}

export async function onRequestPost(context,authenticate=getAuthenticatedUser) {
  try {
    const access=await businessAccess(context,authenticate);
    if (access instanceof Response) return access;
    const { client,user }=access;
    const body=await businessBody(context.request,6000);
    if (body instanceof Response) return body;
    if (body.action==='rule') {
      const record={ id:uuid(body.id),points_per_sol:positive(body.rate,100),expiry_days:positive(body.days,1095),
        redeem_points:positive(body.points,10000000),reward_cents:cents(body.reward),referral_bps:positive(body.bps,10000,0),created_by:user.id };
      if (Object.values(record).includes(null) || record.reward_cents>100000) return fail(400,'input','Revisa la configuración del programa.');
      const { data,error }=await insertBusinessRecord(client,'friozo_growth_rules',record);
      return error ? errorResponse(error) : json({ok:true,id:data.id},201);
    }
    const operation=command(body);
    if (!operation) return fail(400,'input','Revisa el celular, pedido, importe o referencia.');
    const [name,args]=operation;
    const { data,error }=await client.rpc(name,{...args,p_actor:user.id});
    return error ? errorResponse(error) : json({ok:true,result:data});
  } catch (error) { return errorResponse(error); }
}
