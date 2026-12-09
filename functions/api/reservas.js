import { createAdminClient, fail, json, sameOriginRequest, tooManyRequests } from './_security.js';
import { businessBody, uuid } from './_business.js';
import { bookingInput } from './_bookingInput.js';

export async function onRequestGet({ request, env }, makeClient = createAdminClient) {
  if (!sameOriginRequest(request)) return fail(403,'origin','Origen no permitido.');
  try {
    const client = await makeClient(env);
    const { data,error } = await client.from('friozo_event_resources').select('id,name,capacity')
      .eq('public_enabled',true).order('name').limit(200);
    if (error) return fail(503,'read','Las reservas no están disponibles en este momento.');
    return json({ ok:true,resources:data });
  } catch {
    return fail(503,'read','Las reservas no están disponibles en este momento.');
  }
}

export async function onRequestPost({ request, env }, makeClient = createAdminClient) {
  if (!sameOriginRequest(request)) return fail(403,'origin','Origen no permitido.');
  if (tooManyRequests(request,'public-event-request',12,60 * 60 * 1000)) {
    return fail(429,'rate','Se recibieron varias solicitudes desde esta conexión. Intenta más tarde.');
  }
  const body = await businessBody(request,4000);
  if (body instanceof Response) return body;
  const id = uuid(body.id), input = bookingInput(body);
  if (!id || !input || body.contactAllowed !== true) return fail(400,'input','Completa tus datos y autoriza el contacto sobre tu solicitud.');
  try {
    const client = await makeClient(env);
    const { data,error } = await client.rpc('friozo_create_booking',{ ...input,p_id:id,p_actor:null });
    if (error?.code === '22023') return fail(422,'input',error.message);
    if (error?.code === '23505') return fail(409,'conflict','El identificador de esta solicitud ya se utilizó.');
    if (error || data !== id) return fail(503,'write','La tienda no pudo confirmar la solicitud. Reintenta para recuperar el mismo registro.');
    return json({ ok:true,id,status:'requested' },201);
  } catch {
    return fail(503,'write','La tienda no pudo confirmar la solicitud. Reintenta para recuperar el mismo registro.');
  }
}
