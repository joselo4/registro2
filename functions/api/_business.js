import { fail, isTrustedAdmin, sameOriginRequest } from './_security.js';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const BUSINESS_CODE = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;
export const clean = (value) => typeof value === 'string' ? value.trim() : '';
export const uuid = (value) => typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null;
export const text = (value, max) => {
  const result = clean(value);
  return result.length <= max && !/\p{Cc}/u.test(result) ? result : '';
};

export function cents(value, allowZero = false) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(String(value).trim())) return null;
  const [whole, fraction = ''] = String(value).trim().split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2,'0'));
  return amount <= 10000000000 && (allowZero || amount > 0) ? amount : null;
}

export function civilDate(value) {
  if (typeof value !== 'string' || !/^[12]\d{3}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === value ? value : null;
}

export async function businessAccess(context, authenticate) {
  if (!sameOriginRequest(context.request)) return fail(403, 'origin', 'Origen no permitido.');
  const { user, adminClient, error } = await authenticate(context.request, context.env);
  if (error || !user) return fail(401, 'auth', 'Inicia sesión para gestionar esta operación.');
  if (!adminClient || !isTrustedAdmin(user) || !uuid(user.id)) return fail(403, 'auth', 'Se necesita una cuenta administradora activa.');
  return { user, client: adminClient };
}

export function businessError(error, migration) {
  if (['42P01', 'PGRST202', 'PGRST205'].includes(error?.code)) return fail(503, 'storage', `Aplica la migración de ${migration} en este entorno.`);
  if (error?.code === '22023') return fail(422, 'input', error.message);
  if (['23503', '23514', '22003', '22P02'].includes(error?.code)) return fail(422, 'input', 'Comprueba los datos y referencias de la operación.');
  if (error?.code === '23505') return fail(409, 'conflict', 'Ya existe un registro con esa referencia, código o identificador.');
  if (['40001', '40P01'].includes(error?.code)) return fail(409, 'conflict', 'Hubo un cambio simultáneo. Reintenta la misma operación.');
  console.error('business storage error:', error?.code || error?.name || 'unknown');
  return fail(503, 'storage', 'No se pudo consultar o guardar la operación. Reintenta.');
}

export async function businessBody(request, limit = 16000) {
  const type = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return fail(415, 'input', 'La solicitud debe estar en formato JSON.');
  if (Number(request.headers.get('Content-Length')) > limit) return fail(413, 'input', 'Solicitud demasiado grande.');
  const reader = request.body?.getReader();
  if (!reader) return fail(400, 'input', 'Solicitud inválida.');
  const textDecoder = new TextDecoder();
  let size = 0;
  let raw = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return fail(413, 'input', 'Solicitud demasiado grande.');
      }
      raw += textDecoder.decode(value, { stream: true });
    }
    const body = JSON.parse(raw + textDecoder.decode());
    return body && typeof body === 'object' && !Array.isArray(body)
      ? body : fail(400, 'input', 'Solicitud inválida.');
  } catch {
    return fail(400, 'input', 'Solicitud inválida.');
  } finally {
    reader.releaseLock();
  }
}

export async function listChoices(client, table, fields, sort) {
  const rows = [];
  const batch = 500;
  let cursor = '';
  for (;;) {
    let query = client.from(table).select(fields).order(sort).limit(batch);
    if (cursor) query = query.gt(sort, cursor);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...data);
    if (data.length < batch) return rows;
    cursor = data.at(-1)[sort];
  }
}

export async function insertBusinessRecord(client, table, record, compare = Object.keys(record)) {
  const { data, error } = await client.from(table).insert(record).select('id').single();
  if (error?.code === '23505') {
    const previous = await client.from(table).select(compare.join(',')).eq('id',record.id).maybeSingle();
    if (previous.data && compare.every(field => previous.data[field] === record[field])) return { data:{ id:record.id } };
  }
  return { data,error };
}
