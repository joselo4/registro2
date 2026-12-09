import { fail, getAuthenticatedUser, json } from './_security.js';
import { businessAccess, businessBody, businessError, BUSINESS_CODE, clean, insertBusinessRecord, listChoices, text, uuid } from './_business.js';
import { bookingInput, limaTime, positiveInteger } from './_bookingInput.js';

const PAGE = 20;
const ASSET_FIELDS = 'id,code,name,kind,serial,state,location,custodian';
const RESOURCE_FIELDS = 'id,code,name,capacity,asset_id,public_enabled';
const BOOKING_STATES = new Set(['requested','confirmed','cancelled','completed']);
const ASSET_ACTIONS = new Set(['assign','return','maintenance','release']);
const agendaError = (error) => businessError(error, 'reservas y equipos');

export async function onRequestGet(context, authenticate = getAuthenticatedUser) {
  try {
    const access = await businessAccess(context, authenticate);
    if (access instanceof Response) return access;
    const { client } = access;
    const params = new URL(context.request.url).searchParams;
    const view = params.get('view') || 'setup';
    if (view === 'setup') {
      const [assets, resources] = await Promise.all([
        listChoices(client, 'friozo_assets', ASSET_FIELDS, 'code'),
        listChoices(client, 'friozo_event_resources', RESOURCE_FIELDS, 'code'),
      ]);
      return json({ ok: true, assets, resources });
    }
    const page = Number(params.get('page') || '0');
    if (!Number.isInteger(page) || page < 0 || page > 100000) return fail(400, 'input', 'Página inválida.');
    let query;
    if (view === 'bookings') {
      query = client.from('friozo_event_bookings')
        .select('id,title,contact_name,contact_phone,guests,starts_at,ends_at,state,created_by,resource:friozo_event_resources(id,name)')
        .order('starts_at');
      if (params.get('day')) {
        const start = limaTime(`${params.get('day')}T00:00`);
        if (!start) return fail(400, 'input', 'Fecha inválida.');
        const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
        query = query.lt('starts_at',end.toISOString()).gt('ends_at',start.toISOString());
      }
      const state = params.get('state');
      if (state) {
        if (!BOOKING_STATES.has(state)) return fail(400, 'input', 'Estado inválido.');
        query = query.eq('state',state);
      }
    } else if (view === 'assetEvents' || view === 'bookingEvents') {
      const id = uuid(params.get('id'));
      if (!id) return fail(400, 'input', 'Selecciona un registro válido.');
      query = view === 'assetEvents'
        ? client.from('friozo_asset_events').select('id,action,resulting_state,location,custodian,note,created_by,created_at').eq('asset_id',id)
        : client.from('friozo_booking_events').select('id,state,note,created_by,created_at').eq('booking_id',id);
      query = query.order('created_at',{ ascending:false });
    } else {
      return fail(400, 'input', 'Consulta inválida.');
    }
    const { data, error } = await query.order('id').range(page * PAGE, (page + 1) * PAGE);
    if (error) return agendaError(error);
    return json({ ok: true, rows: data.slice(0,PAGE), more: data.length > PAGE });
  } catch (error) {
    return agendaError(error);
  }
}

async function insertMaster(client, table, record) {
  const compare = table === 'friozo_assets' ? ['id','code','name','kind','serial','created_by'] : Object.keys(record);
  const { data, error } = await insertBusinessRecord(client,table,record,compare);
  if (error) return agendaError(error);
  return json({ ok:true,id:data.id },201);
}

export async function onRequestPost(context, authenticate = getAuthenticatedUser) {
  try {
    const access = await businessAccess(context, authenticate);
    if (access instanceof Response) return access;
    const { client, user } = access;
    const body = await businessBody(context.request,6000);
    if (body instanceof Response) return body;
    const id = uuid(body.id);
    if (!id) return fail(400,'input','Identificador inválido.');

    if (body.action === 'asset' || body.action === 'resource') {
      const code = clean(body.code).toUpperCase();
      const name = text(body.name,120);
      if (!BUSINESS_CODE.test(code) || !name) return fail(400,'input','Indica un código y nombre válidos.');
      const fields = { id,code,name,created_by:user.id };
      if (body.action === 'asset') {
        const serial = text(body.serial,80);
        const location = text(body.location,160);
        if (!['congeladora','carrito'].includes(body.kind) || !location || (clean(body.serial) && !serial)) {
          return fail(400,'input','Completa tipo, ubicación y serie del equipo.');
        }
        return await insertMaster(client,'friozo_assets',{ ...fields,kind:body.kind,serial:serial || null,location });
      }
      const capacity = positiveInteger(body.capacity,10000);
      const asset = uuid(body.asset);
      if (!capacity || (clean(body.asset) && !asset)) return fail(400,'input','Completa el aforo y selecciona un equipo válido.');
      return await insertMaster(client,'friozo_event_resources',{ ...fields,capacity,asset_id:asset });
    }

    let operation;
    let args;
    if (body.action === 'moveAsset') {
      const asset = uuid(body.asset), location = text(body.location,160), note = text(body.note,240);
      const custodian = text(body.custodian,120);
      if (!asset || !ASSET_ACTIONS.has(body.operation) || !location || !note
          || (body.operation === 'assign' ? !custodian : Boolean(clean(body.custodian)))) {
        return fail(400,'input','Completa equipo, movimiento, ubicación, responsable y motivo.');
      }
      operation = 'friozo_transition_asset';
      args = { p_asset:asset,p_action:body.operation,p_location:location,p_custodian:custodian || null,p_note:note };
    } else if (body.action === 'book') {
      args = bookingInput(body);
      if (!args) {
        return fail(400,'input','Completa las fechas, el recurso, el aforo y los datos de contacto.');
      }
      operation = 'friozo_create_booking';
    } else if (body.action === 'bookingState') {
      const booking = uuid(body.booking), note = text(body.note,240);
      if (!booking || !note || !['confirmed','cancelled','completed'].includes(body.state)) {
        return fail(400,'input','Selecciona el estado de la reserva e indica el motivo.');
      }
      operation = 'friozo_transition_booking';
      args = { p_booking:booking,p_state:body.state,p_note:note };
    } else if (body.action === 'visibility') {
      if (typeof body.enabled !== 'boolean') return fail(400,'input','Selecciona la visibilidad del recurso.');
      const { data,error } = await client.rpc('friozo_set_event_visibility',{ p_resource:id,p_public:body.enabled,p_actor:user.id });
      return error ? agendaError(error) : json({ ok:true,id:data });
    } else return fail(400,'input','Acción inválida.');

    const { data,error } = await client.rpc(operation,{ ...args,p_id:id,p_actor:user.id });
    if (error) return agendaError(error);
    return json({ ok:true,id:data });
  } catch (error) {
    return agendaError(error);
  }
}
