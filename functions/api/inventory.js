import { fail, getAuthenticatedUser, isTrustedAdmin, json, sameOriginRequest } from './_security.js';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const CODE = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;
const UNITS = new Set(['und', 'kg', 'l']);
const KINDS = new Set(['entrada', 'salida', 'traslado', 'merma']);
const PAGE_SIZE = 40;
const clean = value => typeof value === 'string' ? value.trim() : '';
const goodDate = (value) => {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

async function inventoryClient(context, authenticate) {
  if (!sameOriginRequest(context.request)) return fail(403, 'origin', 'Origen no permitido.');
  const { user, adminClient, error } = await authenticate(context.request, context.env);
  if (error || !user) return fail(401, 'auth', 'Inicia sesión para gestionar almacenes.');
  if (!isTrustedAdmin(user) || !UUID.test(user.id)) return fail(403, 'auth', 'Este módulo requiere una cuenta administradora activa.');
  return { user, client: adminClient };
}

function storageError(error) {
  if (['42P01', 'PGRST202', 'PGRST205'].includes(error?.code)) {
    return fail(503, 'migration', 'No está disponible el esquema de almacenes.');
  }
  if (error?.code === '23505') return fail(409, 'conflict', 'El código o identificador ya está en uso.');
  if (error?.code === '22023') return fail(422, 'validation', error.message);
  if (error?.code === '23503') return fail(422, 'validation', 'Comprueba el almacén y el artículo seleccionados.');
  console.error('inventory storage error:', error?.code || error?.name || 'unknown');
  return fail(503, 'storage', 'No se pudo consultar o guardar el inventario. Inténtalo nuevamente.');
}

export async function onRequestGet(context, authenticate = getAuthenticatedUser) {
  try {
    const auth = await inventoryClient(context, authenticate);
    if (auth instanceof Response) return auth;
    const { client } = auth;
    const params = new URL(context.request.url).searchParams;
    const view = params.get('view') || 'setup';
    if (view === 'setup') {
      const [warehouses, items] = await Promise.all([
        client.from('friozo_warehouses').select('id,code,name').order('code').limit(1000),
        client.from('friozo_stock_items').select('id,sku,name,unit').order('sku').limit(1000),
      ]);
      if (warehouses.error || items.error) return storageError(warehouses.error || items.error);
      return json({ ok: true, warehouses: warehouses.data, items: items.data });
    }
    const warehouse = params.get('warehouse') || '';
    const page = Number(params.get('page') || 0);
    if (!UUID.test(warehouse) || !Number.isInteger(page) || page < 0 || page > 100000 || !['balances', 'ledger'].includes(view)) {
      return fail(400, 'input', 'Selecciona un almacén y una página válidos.');
    }
    const lot = 'lot:friozo_stock_lots(code,expires_on,item:friozo_stock_items(sku,name,unit))';
    const query = view === 'balances'
      ? client.from('friozo_stock_availability').select('lot_id,quantity,code,expires_on,sku,name,unit')
        .eq('warehouse_id', warehouse).gt('quantity', 0)
        .order('expires_on', { ascending: true, nullsFirst: false }).order('lot_id')
      : client.from('friozo_stock_movements').select(`id,kind,source_id,destination_id,quantity,reason,created_at,created_by,${lot}`)
        .or(`source_id.eq.${warehouse},destination_id.eq.${warehouse}`)
        .order('created_at', { ascending: false }).order('id');
    const { data, error } = await query.range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    if (error) return storageError(error);
    return json({ ok: true, rows: data.slice(0, PAGE_SIZE), more: data.length > PAGE_SIZE });
  } catch (error) {
    return storageError(error);
  }
}

function movementInput(body, actor) {
  const kind = clean(body.kind);
  const id = clean(body.id);
  const item = clean(body.item);
  const lot = clean(body.lot).toUpperCase();
  const expiry = clean(body.expiry);
  const source = clean(body.source);
  const destination = clean(body.destination);
  const quantity = String(body.quantity ?? '').trim();
  const reason = clean(body.reason);
  if (!KINDS.has(kind) || !UUID.test(id) || !UUID.test(item) || !CODE.test(lot)
    || (expiry && !goodDate(expiry))
    || !/^\d{1,10}(?:\.\d{1,3})?$/.test(quantity) || Number(quantity) <= 0 || Number(quantity) > 1e9
    || !reason || reason.length > 240
    || (kind === 'entrada' ? Boolean(source) : !UUID.test(source))
    || (['entrada', 'traslado'].includes(kind) ? !UUID.test(destination) : Boolean(destination))
    || (source && destination && source.toLowerCase() === destination.toLowerCase())) return null;
  return {
    p_id: id, p_kind: kind, p_item: item, p_lot: lot, p_expiry: expiry || null,
    p_source: source || null, p_destination: destination || null, p_quantity: quantity,
    p_reason: reason, p_actor: actor,
  };
}

export async function onRequestPost(context, authenticate = getAuthenticatedUser) {
  try {
    const auth = await inventoryClient(context, authenticate);
    if (auth instanceof Response) return auth;
    const { client, user } = auth;
    let body;
    try {
      const type = context.request.headers.get('Content-Type')?.split(';')[0].trim();
      if (type !== 'application/json') return fail(415, 'input', 'La solicitud debe estar en formato JSON.');
      const raw = await context.request.text();
      if (raw.length > 3000) return fail(413, 'input', 'Solicitud demasiado grande.');
      body = JSON.parse(raw);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid input');
    } catch {
      return fail(400, 'input', 'Solicitud inválida.');
    }

    if (body.action === 'movement') {
      const input = movementInput(body, user.id);
      if (!input) return fail(400, 'input', 'Revisa cantidad, lote, artículo, fecha, almacenes y motivo.');
      const { data, error } = await client.rpc('friozo_record_stock_movement', input);
      if (error) return storageError(error);
      return json({ ok: true, movement: data }, 201);
    }

    if (body.action !== 'warehouse' && body.action !== 'item') return fail(400, 'input', 'Acción de inventario inválida.');
    const isItem = body.action === 'item';
    const code = clean(body.code).toUpperCase();
    const name = clean(body.name);
    if (!CODE.test(code) || !name || name.length > 120 || (isItem && !UNITS.has(body.unit))) {
      return fail(400, 'input', 'Indica un código, nombre y unidad válidos.');
    }
    const table = isItem ? 'friozo_stock_items' : 'friozo_warehouses';
    const record = isItem ? { sku: code, name, unit: body.unit } : { code, name };
    const { data, error } = await client.from(table).insert({ ...record, created_by: user.id }).select('id').single();
    if (error) return storageError(error);
    return json({ ok: true, id: data.id }, 201);
  } catch (error) {
    return storageError(error);
  }
}
