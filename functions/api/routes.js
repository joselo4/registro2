import { fail, getAuthenticatedUser, isTrustedAdmin, json, sameOriginRequest } from './_security.js';
import { readStaffPermissions, staffCanOpen } from './_orderAccess.js';
import { businessBody, businessError, civilDate, clean, listChoices, text, uuid } from './_business.js';

const PAGE=20;
const deliveryCode=/^(PED|FIS|ORD)-[A-Z0-9-]{3,40}$/;
const routeFields='id,name,service_on,driver_key,driver_name,state,created_at,asset:friozo_assets(code,name),stops:friozo_route_stops(position,order_id)';
const routeError=error => error?.code==='42501' ? fail(403,'auth','No tienes acceso a esta ruta.') : businessError(error,'rutas y carritos');

async function routeAccess(context,authenticate) {
  if (!sameOriginRequest(context.request)) return fail(403,'origin','Origen no permitido.');
  const {user,adminClient:client,error}=await authenticate(context.request,context.env);
  if (error || !user || !client || !uuid(user.id)) return fail(401,'auth','Inicia sesión para consultar rutas.');
  if (isTrustedAdmin(user)) return {user,client,admin:true};
  const permissions=await readStaffPermissions(client);
  if (!staffCanOpen(user,'driver_panel',permissions)) return fail(403,'auth','Necesitas acceso a reparto.');
  return {user,client,admin:false};
}

export async function onRequestGet(context,authenticate=getAuthenticatedUser) {
  try {
    const access=await routeAccess(context,authenticate);
    if (access instanceof Response) return access;
    const {client,user,admin}=access;
    const params=new URL(context.request.url).searchParams;
    const view=params.get('view') || 'routes';
    if (!admin) {
      if (view!=='routes') return fail(403,'auth','Esta consulta requiere una cuenta administradora.');
      const assigned=key=>client.from('friozo_routes').select(routeFields).in('state',['planned','started'])
        .eq(key,key==='driver_key' ? user.id : clean(user.email).toLowerCase())
        .order('service_on').order('id').limit(100);
      const [byId,byEmail]=await Promise.all([assigned('driver_key'),assigned('driver_email')]);
      if (byId.error || byEmail.error) return routeError(byId.error || byEmail.error);
      const rows=[...new Map([...byId.data,...byEmail.data].map(route=>[route.id,route])).values()]
        .sort((a,b)=>a.service_on.localeCompare(b.service_on));
      return json({ok:true,rows,more:false});
    }
    if (view==='setup') {
      const [assets,links,sync]=await Promise.all([
        listChoices(client,'friozo_assets','id,code,name,kind,state','code'),
        listChoices(client,'friozo_cart_map_links','asset_id,map_key','asset_id'),
        client.from('helados_sync').select('key,value').in('key',['staff_users','cart_locations']),
      ]);
      if (sync.error) return routeError(sync.error);
      const staff=sync.data.find(row=>row.key==='staff_users')?.value;
      const cartMap=sync.data.find(row=>row.key==='cart_locations')?.value;
      const carts=Array.isArray(cartMap) ? cartMap : cartMap?.carts;
      return json({ok:true,assets:assets.filter(asset=>asset.kind==='carrito'),links,
        drivers:(Array.isArray(staff) ? staff : []).filter(row=>/^repartidor$/i.test(row?.role) && /^activo$/i.test(row.status || 'Activo') && row.email)
          .map(row=>({id:String(row.id || row.email.toLowerCase()),name:row.name || row.email,email:row.email})),
        map:(Array.isArray(carts) ? carts : []).filter(row=>row?.id || row?.email).map(row=>({
          id:String(row.id || row.email),name:row.label || 'Carrito',active:row.active===true,
          lat:typeof row.lat==='number' && Math.abs(row.lat)<=90 ? row.lat : null,
          lng:typeof row.lng==='number' && Math.abs(row.lng)<=180 ? row.lng : null,
        })),
      });
    }
    const page=Number(params.get('page') || '0');
    if (!Number.isInteger(page) || page<0 || page>100000) return fail(400,'input','Página inválida.');
    let query;
    if (view==='routes') query=client.from('friozo_routes').select(routeFields).order('service_on',{ascending:false}).order('created_at',{ascending:false});
    else if (view==='events') {
      const id=uuid(params.get('id'));
      if (!id) return fail(400,'input','Selecciona una ruta.');
      query=client.from('friozo_route_events').select('id,state,note,created_at,created_by').eq('route_id',id).order('created_at',{ascending:false});
    } else return fail(400,'input','Consulta inválida.');
    const {data,error}=await query.order('id').range(page*PAGE,(page+1)*PAGE);
    return error ? routeError(error) : json({ok:true,rows:data.slice(0,PAGE),more:data.length>PAGE});
  } catch (error) { return routeError(error); }
}

export async function onRequestPost(context,authenticate=getAuthenticatedUser) {
  try {
    const access=await routeAccess(context,authenticate);
    if (access instanceof Response) return access;
    const {client,user,admin}=access;
    const body=await businessBody(context.request,8000);
    if (body instanceof Response) return body;
    let operation;
    let args;
    const id=uuid(body.id);
    if (!id) return fail(400,'input','Identificador inválido.');
    if (!admin && body.action!=='state') return fail(403,'auth','Solo una cuenta administradora puede planificar rutas.');
    if (body.action==='plan') {
      const name=text(body.name,120),on=civilDate(body.day),driver=text(body.driver,160),asset=uuid(body.asset);
      const stops=Array.isArray(body.stops) ? body.stops.map(stop=>clean(stop).toUpperCase()) : [];
      if (!name || !on || !driver || (clean(body.asset) && !asset) || !stops.length || stops.length>25 ||
         stops.some(stop=>!deliveryCode.test(stop)) || new Set(stops).size!==stops.length) {
        return fail(400,'input','Comprueba fecha, repartidor y paradas de la ruta.');
      }
      operation='friozo_plan_route';
      args={p_id:id,p_name:name,p_on:on,p_driver:driver,p_asset:asset,p_stops:stops};
    } else if (body.action==='state') {
      const route=uuid(body.route),state=body.state,note=text(body.note,180);
      if (!route || !['started','completed','cancelled'].includes(state) || !note) return fail(400,'input','Revisa la transición y el motivo.');
      operation='friozo_transition_route';
      args={p_id:id,p_route:route,p_state:state,p_note:note,p_role:admin?'admin':'driver',p_email:clean(user.email)};
    } else if (body.action==='link') {
      const asset=uuid(body.asset),key=text(body.map,254);
      if (!asset || !key) return fail(400,'input','Selecciona el carrito físico y su registro en el mapa.');
      operation='friozo_link_cart';
      args={p_asset:asset,p_key:key};
    } else return fail(400,'input','Acción inválida.');
    const {data,error}=await client.rpc(operation,{...args,p_actor:user.id});
    return error ? routeError(error) : json({ok:true,id:data});
  } catch (error) { return routeError(error); }
}
